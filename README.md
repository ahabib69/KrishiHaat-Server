# KrishiHaat Server

Express + MongoDB API for **KrishiHaat**, a farm-to-home harvest pre-order platform.

> Assignment ID: Assignment-10_CAT_0008. The complete README (API list, seed data, credentials, deployment) is written in Phase 8.

## Tech

Node.js, Express 5, TypeScript, MongoDB, Mongoose, Zod, BetterAuth, JSON Web Token.

## Run locally

```bash
npm install
cp .env.example .env         # fill in MONGODB_URI, BETTER_AUTH_SECRET and JWT_SECRET (required)
npm run dev                  # http://localhost:5000
```

No MongoDB Atlas cluster yet? `npm run db:local` starts a local MongoDB on port 27017
(use `MONGODB_URI=mongodb://127.0.0.1:27017/krishihaat?replicaSet=rs0`).

Other commands: `npm test`, `npm run typecheck`, `npm run build`, `npm start`.

## Structure

```
src/
  app.ts            express app: cors, json, routes, error handlers
  server.ts         connects MongoDB, then starts listening
  config/           environment variables, database connection, BetterAuth setup
  constants/        the 64 districts of Bangladesh
  routes/           mounts every module router under /api
  modules/          crop, batch, order, payment, ai, user, stats
  middlewares/      auth (verifyToken, verifyUser, verifyOperator, verifyAdmin),
                    globalErrorHandler, notFound, validateRequest
  utils/            AppError, catchAsync, sendResponse
scripts/            local-db helper (seed script comes later)
tests/              vitest + supertest tests (run on a temporary in-memory MongoDB)
```

Health check: `GET /api/health`

## Authentication

- BetterAuth runs inside this server at `/api/auth/*` and stores accounts in the `users` collection.
  The frontend reaches it through the Next.js `/api` proxy, so the session cookie is first-party.
- `POST /api/auth/sign-up/email` - register (name, email, password, phone, district, role `user` or `operator`,
  farmName for operators). Any other role is rejected. New accounts always start with `isVerified: false`.
- `POST /api/auth/sign-in/email`, `POST /api/auth/sign-out`, `GET /api/auth/get-session`,
  `POST /api/auth/sign-in/social` (Google, when the credentials are set).
- `GET /api/users/token` - exchanges the session cookie for a 15-minute JWT signed with `JWT_SECRET`.
- Protected routes read `Authorization: Bearer <token>`:

| Middleware | Passes when | Otherwise |
| --- | --- | --- |
| `verifyToken` | token is valid and the account exists | 401 |
| `verifyUser` | role is `user` | 403 |
| `verifyOperator` | role is `operator` (write requests also need `isVerified: true`) | 403 |
| `verifyAdmin` | role is `admin` | 403 |

The role is always read from the database, never from the request or from the token.

Login attempts are rate limited per IP by BetterAuth in production (3 sign-in or sign-up attempts per 10 seconds).
Set `TRUST_PROXY_HOPS` to the number of reverse proxies in front of the server so the limit counts
real visitors and not the proxy. Keep it `0` for local development.

## Tests

```bash
npm test          # vitest + supertest against an in-memory MongoDB (no real database needed)
```

The tests cover the five schemas (required fields, defaults, enums, unique indexes), registration and login,
the JWT endpoint and the 401/403 behaviour of every middleware.
