import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import {
  API_PROXY_CLIENT_IP_HEADER,
  API_PROXY_SECRET_HEADER,
  createApiProxyGuard,
} from '../src/middlewares/apiProxyGuard';

const sharedSecret = 'test-only-proxy-secret-that-is-long-enough';

const makeRequest = (
  method: string,
  path: string,
  headers: Record<string, string> = {},
  remoteAddress = '10.0.0.8',
) => {
  const normalizedHeaders = Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]),
  );

  return {
    method,
    path,
    originalUrl: path,
    headers: normalizedHeaders,
    socket: { remoteAddress },
    get: (name: string) => normalizedHeaders[name.toLowerCase()],
  } as unknown as Request;
};

const makeResponse = () => {
  const response = {
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
  };

  return response as unknown as Response & typeof response;
};

describe('API proxy trust boundary', () => {
  it('allows direct production API requests but ignores forged forwarded IP headers', () => {
    const request = makeRequest('GET', '/api/users/token', {
      'x-forwarded-for': '203.0.113.99',
      'x-real-ip': '203.0.113.99',
      'x-vercel-forwarded-for': '203.0.113.99',
      forwarded: 'for=203.0.113.99',
      'x-client-ip': '203.0.113.99',
    });
    const response = makeResponse();
    const next = vi.fn();

    createApiProxyGuard({ nodeEnv: 'production', apiProxySharedSecret: sharedSecret })(
      request,
      response,
      next,
    );

    expect(next).toHaveBeenCalledOnce();
    expect(request.headers['x-client-ip']).toBe('10.0.0.8');
    expect(request.headers['x-forwarded-for']).toBeUndefined();
    expect(request.headers['x-real-ip']).toBeUndefined();
    expect(request.headers['x-vercel-forwarded-for']).toBeUndefined();
    expect(request.headers.forwarded).toBeUndefined();
  });

  it('rejects a supplied but mismatched proxy secret', () => {
    const request = makeRequest('GET', '/api/users/token', {
      [API_PROXY_SECRET_HEADER]: 'caller-forged-secret',
      [API_PROXY_CLIENT_IP_HEADER]: '203.0.113.99',
      'x-forwarded-for': '203.0.113.99',
    });
    const response = makeResponse();
    const next = vi.fn();

    createApiProxyGuard({ nodeEnv: 'production', apiProxySharedSecret: sharedSecret })(
      request,
      response,
      next,
    );

    expect(response.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it('uses the validated IP supplied by the authenticated Vercel proxy, not X-Forwarded-For', () => {
    const request = makeRequest('GET', '/api/users/token', {
      [API_PROXY_SECRET_HEADER]: sharedSecret,
      [API_PROXY_CLIENT_IP_HEADER]: '198.51.100.23',
      'x-forwarded-for': '203.0.113.99',
      'x-real-ip': '203.0.113.99',
      'x-client-ip': '203.0.113.99',
    });
    const response = makeResponse();
    const next = vi.fn();

    createApiProxyGuard({ nodeEnv: 'production', apiProxySharedSecret: sharedSecret })(
      request,
      response,
      next,
    );

    expect(next).toHaveBeenCalledOnce();
    expect(request.headers['x-client-ip']).toBe('198.51.100.23');
    expect(request.headers['x-forwarded-for']).toBeUndefined();
    expect(request.headers['x-real-ip']).toBeUndefined();
    expect(request.headers[API_PROXY_SECRET_HEADER]).toBeUndefined();
    expect(request.headers[API_PROXY_CLIENT_IP_HEADER]).toBeUndefined();
  });

  it('falls back to the socket peer when the proxy IP header is invalid', () => {
    const request = makeRequest(
      'GET',
      '/api/users/token',
      {
        [API_PROXY_SECRET_HEADER]: sharedSecret,
        [API_PROXY_CLIENT_IP_HEADER]: '203.0.113.1, 198.51.100.4',
        'x-forwarded-for': '203.0.113.99',
      },
      '10.0.0.14',
    );
    const response = makeResponse();
    const next = vi.fn();

    createApiProxyGuard({ nodeEnv: 'production', apiProxySharedSecret: sharedSecret })(
      request,
      response,
      next,
    );

    expect(next).toHaveBeenCalledOnce();
    expect(request.headers['x-client-ip']).toBe('10.0.0.14');
  });

  it.each([
    ['GET', '/api/health'],
    ['POST', '/api/payments/success'],
    ['POST', '/api/payments/fail'],
    ['POST', '/api/payments/cancel'],
    ['POST', '/api/payments/ipn'],
  ])('keeps the public %s %s endpoint reachable without trusting forwarded headers', (method, path) => {
    const request = makeRequest(method, path, {
      'x-forwarded-for': '203.0.113.99',
      'x-client-ip': '203.0.113.99',
    });
    const response = makeResponse();
    const next = vi.fn();

    createApiProxyGuard({ nodeEnv: 'production', apiProxySharedSecret: sharedSecret })(
      request,
      response,
      next,
    );

    expect(next).toHaveBeenCalledOnce();
    expect(request.headers['x-client-ip']).toBe('10.0.0.8');
    expect(request.headers['x-forwarded-for']).toBeUndefined();
  });

  it('ignores forwarded headers in development and uses the socket address', () => {
    const request = makeRequest('GET', '/api/users/token', {
      'x-forwarded-for': '203.0.113.99',
      'x-client-ip': '203.0.113.99',
    });
    const response = makeResponse();
    const next = vi.fn();

    createApiProxyGuard({ nodeEnv: 'development', apiProxySharedSecret: '' })(request, response, next);

    expect(next).toHaveBeenCalledOnce();
    expect(request.headers['x-client-ip']).toBe('10.0.0.8');
    expect(request.headers['x-forwarded-for']).toBeUndefined();
  });
});
