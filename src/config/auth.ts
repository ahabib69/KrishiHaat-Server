import { betterAuth } from 'better-auth';
import { mongodbAdapter } from 'better-auth/adapters/mongodb';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { MongoClient } from 'mongodb';
import { ZodType } from 'zod';
import { profileValidationSchema, registerValidationSchema } from '../modules/user/user.validation';
import config from './index';

// BetterAuth works with the native MongoDB driver. The client connects by itself on the first query.
export const authMongoClient = new MongoClient(config.mongodbUri);

const isGoogleConfigured = Boolean(config.googleClientId && config.googleClientSecret);

const validateBody = (schema: ZodType, body: unknown) => {
  const result = schema.safeParse(body);

  if (!result.success) {
    throw new APIError('BAD_REQUEST', { message: result.error.issues[0].message });
  }
};

const createAuth = (autoSignIn: boolean) => betterAuth({
  secret: config.betterAuthSecret,

  // The browser reaches these routes through the Next.js /api proxy, so the public
  // address of BetterAuth is the frontend URL. Google redirects back to
  // <CLIENT_URL>/api/auth/callback/google
  baseURL: config.clientUrls[0],
  trustedOrigins: config.clientUrls,

  database: mongodbAdapter(authMongoClient.db()),

  emailAndPassword: {
    enabled: true,
    minPasswordLength: 6,
    autoSignIn,
  },

  // Google login switches on as soon as both credentials are in .env
  socialProviders: isGoogleConfigured
    ? { google: { clientId: config.googleClientId, clientSecret: config.googleClientSecret } }
    : {},

  user: {
    modelName: 'users',
    additionalFields: {
      role: { type: 'string', defaultValue: 'user' },
      phone: { type: 'string', required: false, defaultValue: '' },
      district: { type: 'string', required: false, defaultValue: '' },
      address: { type: 'string', required: false, defaultValue: '' },
      farmName: { type: 'string', required: false, defaultValue: '' },
      // input: false means the client can never send this field
      isVerified: { type: 'boolean', defaultValue: false, input: false },
    },
  },

  hooks: {
    // Runs before BetterAuth handles a request: our Zod schemas check the body first
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/sign-up/email') {
        validateBody(registerValidationSchema, ctx.body);
      }

      if (ctx.path === '/update-user') {
        validateBody(profileValidationSchema, ctx.body);
      }
    }),
  },

  databaseHooks: {
    user: {
      create: {
        // Last safety net for every sign-up path (email form or Google):
        // a new account is a buyer or an operator, and it is never verified yet.
        before: async (user) => {
          const role = user.role === 'operator' ? 'operator' : 'user';

          return {
            data: {
              ...user,
              role,
              farmName: role === 'operator' ? user.farmName : '',
              isVerified: false,
            },
          };
        },
      },
    },
  },

  advanced: {
    // app.ts overwrites this only after validating the Vercel-to-Render proxy secret.
    // Direct Render requests use the socket peer, never forwarded headers.
    ipAddress: { ipAddressHeaders: ['x-client-ip'] },

    // Normal deployments keep BetterAuth's defaults (SameSite=Lax, Secure on https).
    // A preview shown inside an iframe on another domain needs SameSite=None cookies.
    defaultCookieAttributes: config.crossSiteCookies
      ? { sameSite: 'none', secure: true, partitioned: true }
      : undefined,
  },
});

export const auth = createAuth(true);
// The first-admin CLI uses the same BetterAuth adapter and hooks without creating an auto-login session.
export const createBootstrapAuth = () => createAuth(false);
