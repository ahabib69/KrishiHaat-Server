import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request, RequestHandler } from 'express';

export const API_PROXY_SECRET_HEADER = 'x-krishihaat-proxy-secret';
export const API_PROXY_CLIENT_IP_HEADER = 'x-krishihaat-client-ip';
const BETTER_AUTH_CLIENT_IP_HEADER = 'x-client-ip';

const matchesSecret = (received: string | undefined, expected: string) => {
  if (!received || !expected) {
    return false;
  }

  // Hash both values to a fixed-size digest so secret length does not short-circuit the comparison.
  const receivedDigest = createHash('sha256').update(received).digest();
  const expectedDigest = createHash('sha256').update(expected).digest();

  return timingSafeEqual(receivedDigest, expectedDigest);
};

const validSingleIp = (value: string | undefined) => {
  const ip = value?.trim();

  return ip && isIP(ip) ? ip : undefined;
};

const socketIp = (request: Request) => request.socket.remoteAddress || '';

export const createApiProxyGuard = (config: {
  nodeEnv: string;
  apiProxySharedSecret: string;
}): RequestHandler => {
  return (request, response, next) => {
    const remoteAddress = socketIp(request);
    const receivedSecret = request.get(API_PROXY_SECRET_HEADER);

    if (
      config.nodeEnv === 'production' &&
      receivedSecret &&
      !matchesSecret(receivedSecret, config.apiProxySharedSecret)
    ) {
      return response.status(403).json({ success: false, message: 'Invalid API proxy credentials.' });
    }

    const proxySecretIsValid = config.nodeEnv === 'production' && matchesSecret(receivedSecret, config.apiProxySharedSecret);
    const trustedProxyIp = proxySecretIsValid ? validSingleIp(request.get(API_PROXY_CLIENT_IP_HEADER)) : undefined;

    // Direct Render requests remain available, but they use the socket peer. Only a request
    // authenticated with the Vercel/Render shared secret may supply a client IP to BetterAuth.
    // Never use raw X-Forwarded-For, X-Real-IP, or a caller-supplied x-client-ip value.
    request.headers[BETTER_AUTH_CLIENT_IP_HEADER] = trustedProxyIp || remoteAddress;
    delete request.headers[API_PROXY_SECRET_HEADER];
    delete request.headers[API_PROXY_CLIENT_IP_HEADER];
    delete request.headers['x-forwarded-for'];
    delete request.headers['x-real-ip'];
    delete request.headers['x-vercel-forwarded-for'];
    delete request.headers.forwarded;

    return next();
  };
};