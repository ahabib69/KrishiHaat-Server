import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.join(process.cwd(), '.env'), quiet: true });

const nodeEnv = process.env.NODE_ENV || 'development';

// The server cannot work without these, so stop early with a clear message
const requiredVariables = ['MONGODB_URI', 'BETTER_AUTH_SECRET', 'JWT_SECRET'];

if (nodeEnv === 'production') {
  requiredVariables.push('API_PROXY_SHARED_SECRET');
}

const missingVariables = requiredVariables.filter((name) => !process.env[name]);

if (missingVariables.length > 0) {
  throw new Error(`Missing environment variables: ${missingVariables.join(', ')}. Add them to the server environment.`);
}

if (nodeEnv === 'production' && Buffer.byteLength((process.env.API_PROXY_SHARED_SECRET || '').trim()) < 32) {
  throw new Error('API_PROXY_SHARED_SECRET must be at least 32 bytes in production.');
}

const config = {
  nodeEnv,
  port: Number(process.env.PORT) || 5000,
  mongodbUri: process.env.MONGODB_URI as string,
  // CLIENT_URL can hold several origins separated by commas (e.g. localhost + the deployed site).
  // The first one is the main frontend URL.
  clientUrls: (process.env.CLIENT_URL || 'http://localhost:3000')
    .split(',')
    .map((url) => url.trim()),

  betterAuthSecret: process.env.BETTER_AUTH_SECRET as string,
  jwtSecret: process.env.JWT_SECRET as string,
  // Short-lived on purpose: the client asks for a new token with its session cookie when this one expires
  jwtExpiresIn: '15m' as const,

  googleClientId: process.env.GOOGLE_CLIENT_ID || '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '',

  // Only for previews that show the site inside an iframe on another domain
  crossSiteCookies: process.env.AUTH_CROSS_SITE_COOKIES === 'true',

  // Shared only with the Vercel server-side API proxy; never sent to the browser.
  apiProxySharedSecret: (process.env.API_PROXY_SHARED_SECRET || '').trim(),

  // Public address of this server. SSLCommerz sends the buyer back to it after a payment.
  serverUrl: (process.env.SERVER_URL || 'http://localhost:5000').replace(/\/$/, ''),

  // SSLCommerz store. Optional at start-up, so the rest of the API works without it,
  // but a payment cannot be started until both values are set.
  sslc: {
    storeId: process.env.SSLC_STORE_ID || '',
    storePasswd: process.env.SSLC_STORE_PASSWD || '',
    // false = sandbox (test money), true = real payments
    isLive: process.env.SSLC_IS_LIVE === 'true',
  },

  // Google Gemini, used by the Harvest Assistant. Optional at start-up like SSLCommerz:
  // without a key the assistant answers "not available" and the rest of the API still works.
  gemini: {
    apiKey: process.env.GEMINI_API_KEY || '',
    // "gemini-flash-latest" always points to Google's current Flash model
    model: process.env.GEMINI_MODEL || 'gemini-flash-latest',
  },
};

export default config;
