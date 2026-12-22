# KrishiHaat Server

The API of **KrishiHaat**, a farm-to-home harvest pre-order platform for Bangladesh.
Farm operators list a harvest batch before the harvest date, buyers pre-order a share of it in kg and pay online,
and an admin manages the crop catalog and verifies operators.

This repository is the backend only. The Next.js frontend lives in its own repository (`client/`) and has its own README.

> Assignment ID: `Assignment-10_CAT_0008`

## Contents

1. [What is verified and what is not](#1-what-is-verified-and-what-is-not)
2. [Tech stack and architecture](#2-tech-stack-and-architecture)
3. [Requirements and installation](#3-requirements-and-installation)
4. [Environment variables](#4-environment-variables)
5. [Running the server](#5-running-the-server)
6. [MongoDB and the database structure](#6-mongodb-and-the-database-structure)
7. [Authentication and the JWT flow](#7-authentication-and-the-jwt-flow)
8. [API reference](#8-api-reference)
9. [Workflows: crops, batches, orders, payments](#9-workflows-crops-batches-orders-payments)
10. [SSLCommerz sandbox setup and real testing](#10-sslcommerz-sandbox-setup-and-real-testing)
11. [Harvest Assistant (Gemini)](#11-harvest-assistant-gemini)
12. [Error responses](#12-error-responses)
13. [Troubleshooting](#13-troubleshooting)
14. [Seed data and development accounts](#14-seed-data-and-development-accounts)
15. [Tests, typecheck and production build](#15-tests-typecheck-and-production-build)
16. [Deployment](#16-deployment)
17. [Security notes](#17-security-notes)

## 1. What is verified and what is not

The application has automated local test coverage and is deployed to Render. The public health endpoint and Vercel API proxy were checked on 2026-12-22. Automated payment tests use an SSLCommerz stand-in and an ephemeral MongoMemoryServer database; a real provider-delivered Sandbox IPN has intentionally not been sent to Production.

| Part | How it was tested | Tested against the real service? |
| --- | --- | --- |
| Express API, validation, roles, ownership | 454 automated tests in 20 files + local health/API requests | Yes, nothing external is involved |
| MongoDB | Tests run on an ephemeral MongoMemoryServer database named krishihaat_test; the deployed API reports its Production database connected | Production Atlas connection is live; the test suite does not use Production DB |
| Email and password login (BetterAuth) | BetterAuth routes are mounted in this API; public login/register pages render in the live browser smoke test | A newly created live account sign-in was not part of this smoke test |
| Google login | The code switches it on when both Google credentials are set | **No.** There are no Google OAuth credentials yet, so the Google flow has never been run |
| SSLCommerz payments | Automated tests against tests/fakeSslcommerz.ts, including callback/IPN/idempotency and stock-deduction coverage on krishihaat_test | No live provider-delivered Sandbox IPN was run. Existing Sandbox configuration is present on the hosted service, but no checkout was attempted because the Production callback path can mutate live Order and Batch records |
| Gemini Harvest Assistant | Automated tests against tests/fakeGemini.ts | A successful real Gemini response was not verified as part of this release smoke test |
| Deployment | Render production deployment, live health endpoint and Vercel /api/health proxy | Yes. Live health returned HTTP 200 with the database connected on 2026-12-22 |

What still has to happen before the two integrations count as finished is written in
[section 10](#10-sslcommerz-sandbox-setup-and-real-testing) and [section 11](#11-harvest-assistant-gemini).

## 2. Tech stack and architecture

| Purpose | Package |
| --- | --- |
| Runtime and language | Node.js, TypeScript 5 |
| HTTP server | Express 5 with Helmet security headers |
| Database | MongoDB with Mongoose 9 (the native `mongodb` driver is used by BetterAuth) |
| Validation | Zod 4 |
| Login and sessions | BetterAuth with its MongoDB adapter |
| API access tokens | `jsonwebtoken` (HS256) |
| Payments | SSLCommerz, called with Node's built-in `fetch` (no SDK) |
| Invoices | PDFKit, rendered on the server from the saved order and verified payment |
| AI | Google Gemini API, called with Node's built-in `fetch` (no SDK) |
| Development and tests | `tsx`, Vitest, Supertest, `mongodb-memory-server` |

### Folder structure

```
src/
  server.ts         connects MongoDB, binds the host port, closes connections on shutdown
  app.ts            the Express app: CORS, proxy guard, BetterAuth, JSON body, routes, error handlers
  config/
    index.ts        reads .env and stops start-up when a required variable is missing
    db.ts           Mongoose connection
    auth.ts         BetterAuth setup (MongoDB adapter, extra user fields, hooks, cookies)
  cli/bootstrapAdmin.ts   manual, one-time first production administrator command
  constants/        the 64 districts of Bangladesh
  routes/index.ts   mounts every module router under /api
  modules/
    crop/           route, controller, service, model, interface, validation
    batch/          the same files + batch.constant.ts (9 per page, allowed status changes)
    order/          the same files + order.invoice.ts (PDF invoice)
    payment/        route, controller, service, model, interface + payment.gateway.ts (SSLCommerz)
    ai/             route, controller, service, validation, ai.constant.ts (rules), ai.gemini.ts (Gemini)
    user/           token/profile endpoints, admin user list, operator verification and guarded bootstrap
    stats/          buyer, operator and admin statistics (aggregation pipelines)
  middlewares/      apiProxyGuard.ts, auth.ts, validateRequest.ts, notFound.ts, globalErrorHandler.ts
  utils/            AppError, catchAsync, sendResponse, commonValidation, escapeRegex, serverBinding
  types/            adds `user` to the Express request type
scripts/            local-db.ts, seed.ts, seedData.ts, seedDatabase.ts, seedPolicy.ts
tests/              20 test files, helpers, fakeSslcommerz.ts, fakeGemini.ts
```

### How a request travels

```
route  ->  verifyToken  ->  role middleware  ->  validateRequest(zod schema)  ->  controller  ->  service  ->  model
```

- A **route** file only lists the path and its middlewares.
- A **controller** reads the request, calls one service function and answers with `sendResponse`.
- A **service** holds the business rules and talks to the models.
- Every thrown error ends up in `globalErrorHandler`, which is the only place that writes an error response.

`app.ts` mounts BetterAuth at `/api/auth/*` **before** `express.json()`, because BetterAuth reads the request body itself.

## 3. Requirements and installation

- **Node.js 20.19 or newer** (`engines` in `package.json`). The project was developed and tested with Node 22 and npm 10.
- **A MongoDB database**: a MongoDB Atlas connection string, or the local helper `npm run db:local` (nothing to install).
- Optional, each one only for its own feature: an SSLCommerz sandbox store, a Gemini API key, Google OAuth credentials.

```bash
npm install
cp .env.example .env
```

Then fill in at least `MONGODB_URI`, `BETTER_AUTH_SECRET` and `JWT_SECRET` in `.env` (next section).

## 4. Environment variables

All of them are read in one place, `src/config/index.ts`. `.env` is git-ignored. `.env.example` lists every name with an empty value.

| Variable | Required | Default | What it is for |
| --- | --- | --- | --- |
| `NODE_ENV` | no | `development` | `production` hides internal error details, enables the login rate limit, requires `API_PROXY_SHARED_SECRET` and disables the demo seed. |
| `PORT` | no | `5000` | Port the server listens on. |
| `MONGODB_URI` | **yes** | - | MongoDB connection string. The database name in the string is the database that is used. |
| `CLIENT_URL` | no | `http://localhost:3000` | Address of the frontend. Used for CORS, for BetterAuth (`baseURL` and trusted origins) and for sending the buyer back after a payment. Several origins can be given, separated by commas. **The first one must be the real frontend.** |
| `SERVER_URL` | no | `http://localhost:5000` | Public address of this server. SSLCommerz callbacks are built from it (`<SERVER_URL>/api/payments/...`). |
| `API_PROXY_SHARED_SECRET` | production only | empty | Random secret shared by the Vercel server-side API proxy and Render. It authenticates the Vercel-supplied client-IP header for rate limiting; it is not API authorization and must not reach the browser. |
| `BETTER_AUTH_SECRET` | **yes** | - | Secret BetterAuth signs its session cookies with. |
| `JWT_SECRET` | **yes** | - | Secret the 15-minute API access tokens are signed with. Use a different value than `BETTER_AUTH_SECRET`. |
| `GOOGLE_CLIENT_ID` | no | empty | Google OAuth client ID. Google login is on only when this and the secret are both set. |
| `GOOGLE_CLIENT_SECRET` | no | empty | Google OAuth client secret. |
| `AUTH_CROSS_SITE_COOKIES` | no | `false` | `true` makes the session cookie `SameSite=None; Secure; Partitioned`. Only for a preview that shows the site inside an iframe on another domain. Leave it `false` otherwise. |
| `SEED_PASSWORD` | local seed only | development password | Optional local override for demo accounts. The demo seed refuses to run in production. |
| `ALLOW_REMOTE_DEMO_SEED` | optional, non-production only | `false` | Must be explicitly `true` to seed a remote/staging database; never set it in production. Local loopback MongoDB needs no opt-in. |
| `SSLC_STORE_ID` | for ordering | empty | SSLCommerz store ID. |
| `SSLC_STORE_PASSWD` | for ordering | empty | SSLCommerz store password. |
| `SSLC_IS_LIVE` | no | `false` | `false` = sandbox (test money). `true` = real payments with a live store. |
| `GEMINI_API_KEY` | for the assistant | empty | Google Gemini API key. Server only. |
| `GEMINI_MODEL` | no | `gemini-flash-latest` | Gemini model code. |

When `MONGODB_URI`, `BETTER_AUTH_SECRET` or `JWT_SECRET` is missing the server refuses to start and names the missing variable.
Without the SSLCommerz or Gemini values the server starts normally: `POST /api/orders` and `POST /api/ai/chat` answer 503,
everything else works.

### A safe example

These are placeholders, not real values. Replace every `<...>` with your own.

```dotenv
NODE_ENV=development
PORT=5000

# Atlas:  mongodb+srv://<db-user>:<db-password>@<cluster-host>/krishihaat
# Local:  the address printed by `npm run db:local`
MONGODB_URI=mongodb://127.0.0.1:27017/krishihaat?replicaSet=rs0

CLIENT_URL=http://localhost:3000
SERVER_URL=http://localhost:5000
# Leave empty locally; production Vercel and Render must share a random value of at least 32 bytes.
API_PROXY_SHARED_SECRET=

BETTER_AUTH_SECRET=<output of: openssl rand -base64 32>
JWT_SECRET=<output of: openssl rand -base64 32, a second time>

GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
AUTH_CROSS_SITE_COOKIES=false

SEED_PASSWORD=
ALLOW_REMOTE_DEMO_SEED=false

SSLC_STORE_ID=<your-sandbox-store-id>
SSLC_STORE_PASSWD=<your-sandbox-store-password>
SSLC_IS_LIVE=false

GEMINI_API_KEY=<your-gemini-api-key>
GEMINI_MODEL=
```

Generate the two secrets with:

```bash
openssl rand -base64 32
```

## 5. Running the server

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the server with `tsx watch` and restarts it when a file changes. |
| `npm run db:local` | Starts a local MongoDB (single-node replica set `rs0`) on port 27017. Data is kept in `.local-db/`. Keep it running in its own terminal. |
| `npm run seed` | Fills the database with demo accounts, crops, batches, orders and payments. |
| `npm test` | Runs the automated tests. |
| `npm run typecheck` | `tsc --noEmit` over `src`, `scripts` and `tests`. |
| `npm run build` | Compiles `src/` to `dist/` (`tsconfig.build.json`). |
| `npm start` | Runs the compiled server: `node dist/server.js`. Run `npm run build` first. |

A first local run, without Atlas:

```bash
npm run db:local        # terminal 1, leave it open
npm run dev             # terminal 2
npm run seed            # terminal 3, once
```

`db:local` and the tests use `mongodb-memory-server`, which downloads a MongoDB binary the first time. That needs an internet connection once.

Check that it is up:

```bash
curl http://localhost:5000/api/health
```

```json
{
  "success": true,
  "message": "Server and database are healthy",
  "data": { "database": "connected", "environment": "development" }
}
```

The same route answers `503` with `"database": "disconnected"` when MongoDB cannot be reached.
`GET /` answers `{ "success": true, "message": "KrishiHaat API is running" }`.

On start-up the log shows `MongoDB connected: <database name>` and `KrishiHaat server is running on port 5000`.
On `SIGTERM` or `SIGINT` the server closes the HTTP server and both database connections before it exits.

## 6. MongoDB and the database structure

Two connections are opened with the same `MONGODB_URI`: Mongoose for the application models (`config/db.ts`)
and the native driver for BetterAuth (`config/auth.ts`). Both use the database named in the connection string.

The application uses exactly **five collections**. There is no sixth one: chat messages of the Harvest Assistant are not stored.

### `users`

Created by BetterAuth on sign-up and read by the rest of the API through the `User` model.

| Field | Type | Notes |
| --- | --- | --- |
| `name`, `email` | String | `email` is lowercase and unique (index `users_email_uidx`) |
| `emailVerified` | Boolean | BetterAuth field, not used by KrishiHaat |
| `image` | String | profile photo URL, may be empty |
| `role` | `user` \| `operator` \| `admin` | default `user`. Public sign-up can only create `user` and `operator` |
| `phone`, `district`, `address`, `farmName` | String | `farmName` is kept only for operators |
| `isVerified` | Boolean | default `false`. Only meaningful for operators. Only an admin can change it |
| `createdAt`, `updatedAt` | Date | |

Passwords are **not** in this collection. BetterAuth keeps the hashed password in its own `account` collection.

### `crops`

| Field | Type | Notes |
| --- | --- | --- |
| `name` | String | unique |
| `category` | String | one of `Fruit`, `Vegetable`, `Rice & Grain`, `Fish`, `Honey & Dairy`, `Spice` |
| `image`, `season`, `description` | String | |
| `isActive` | Boolean | default `true`. An inactive crop is hidden and cannot be used for a new batch |
| `createdAt` | Date | |

### `batches`

| Field | Type | Notes |
| --- | --- | --- |
| `cropId` | ObjectId -> `crops` | |
| `cropName`, `category` | String | copied from the crop, so listing and search need no join |
| `title`, `description`, `image` | String | |
| `district` | String | one of the 64 districts |
| `harvestDate` | Date | |
| `totalKg`, `availableKg` | Number | `availableKg` goes down when an order is paid, never below 0 |
| `pricePerKg`, `minOrderKg`, `deliveryCharge` | Number | whole numbers (taka and kg) |
| `status` | `open` \| `dispatched` \| `delivered` \| `cancelled` | default `open` |
| `operatorName`, `operatorEmail`, `farmName` | String | taken from the logged-in operator, never from the request |
| `createdAt` | Date | |

Indexes: `{ status, harvestDate }`, `{ operatorEmail }`, `{ cropId }`.

### `orders`

| Field | Type | Notes |
| --- | --- | --- |
| `batchId` | ObjectId -> `batches` | |
| `batchTitle`, `cropName`, `image`, `harvestDate` | Mixed | a snapshot of the batch at the moment of ordering |
| `operatorEmail`, `farmName` | String | |
| `buyerName`, `buyerEmail` | String | taken from the logged-in buyer |
| `buyerPhone`, `deliveryAddress`, `deliveryDistrict` | String | sent by the buyer |
| `quantityKg`, `pricePerKg`, `deliveryCharge`, `totalAmount` | Number | `totalAmount` is always calculated by the server |
| `status` | `pending` \| `confirmed` \| `dispatched` \| `delivered` \| `failed` \| `cancelled` | default `pending` |
| `paymentStatus` | `unpaid` \| `paid` \| `refund_pending` | default `unpaid` |
| `tranId` | String | unique, for example `KH-1767225600000-9F3A1C2B` |
| `createdAt` | Date | |

Indexes: `{ tranId }` unique, `{ buyerEmail, createdAt }`, `{ operatorEmail, createdAt }`, `{ batchId }`.

### `payments`

| Field | Type | Notes |
| --- | --- | --- |
| `orderId`, `batchId` | ObjectId | |
| `tranId` | String | unique. This index is what makes repeated payment callbacks harmless |
| `valId` | String | SSLCommerz validation ID, only for successful payments |
| `amount` | Number | |
| `currency` | String | `BDT` |
| `status` | `VALID` \| `FAILED` \| `CANCELLED` | |
| `cardType` | String | payment method reported by SSLCommerz |
| `buyerEmail`, `operatorEmail`, `cropName` | String | |
| `createdAt` | Date | |

Indexes: `{ tranId }` unique, `{ buyerEmail, createdAt }`, `{ operatorEmail }`.

### BetterAuth's own collections

BetterAuth also creates `account` (login method and hashed password), `session` (active sessions) and `verification`.
They belong to the login library, the application code never reads or writes them directly.

## 7. Authentication and the JWT flow

BetterAuth runs **inside this server** at `/api/auth/*`. The browser reaches it through the Next.js `/api` proxy of the
frontend, so the session cookie is a normal first-party cookie of the frontend's domain.
That is why `baseURL` in `config/auth.ts` is the first address in `CLIENT_URL`.

```
1. POST /api/auth/sign-in/email      email + password
        <- Set-Cookie: better-auth.session_token (HttpOnly, 7 days)

2. GET  /api/users/token             the browser sends the cookie
        <- { data: { token } }       a JWT, valid for 15 minutes

3. GET  /api/orders/my               Authorization: Bearer <token>
        <- the data
```

- The JWT is signed with `JWT_SECRET` (HS256) and carries `{ id, email, role, iat, exp }`.
- It is short-lived on purpose. When it expires the frontend simply asks `/api/users/token` for a new one with its cookie.
- `verifyToken` uses the token only to learn **who** is calling. The role and `isVerified` are read from MongoDB on every
  request, so when an admin verifies an operator, or an account is deleted, it applies at once.

| Middleware | Passes when | Otherwise |
| --- | --- | --- |
| `verifyToken` | the `Authorization: Bearer` token is valid and the account still exists | 401 |
| `verifyUser` | role is `user` | 403 |
| `verifyOperator` | role is `operator`. Requests that are not `GET` also need `isVerified: true` | 403 |
| `verifyAdmin` | role is `admin` | 403 |

`POST /api/orders` uses `verifyToken` and then `verifyUser`: only a buyer account (role `user`) can place an order.
An operator or an admin gets 403 `Forbidden: only buyers can do this`, a guest gets 401. Reading the batches stays public.

**Registration rules** (checked by a Zod schema in a BetterAuth hook, and again by a database hook):

- `role` must be `user` or `operator`. `admin` or anything else is rejected with 400 and no account is created.
- `isVerified` sent by a client is ignored. Every new account starts with `isVerified: false`.
- Password: at least 6 characters with one uppercase and one lowercase letter.
- Phone: a Bangladeshi mobile number, `01` + a digit from 3 to 9 + 8 more digits.
- `farmName` is required for operators.
- `POST /api/auth/update-user` accepts only `name`, `image`, `phone`, `district`, `address` and `farmName`.
  Any other key (`role`, `email`, `isVerified`, ...) is rejected.

**Admin accounts** cannot be registered. The development seed creates one only for local demo data (section 14). A fresh production database uses the explicit one-time BetterAuth bootstrap described in section 16; never run the demo seed in production.

**Google login** switches on when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are both set. In Google Cloud Console
the authorized redirect URI is `<CLIENT_URL>/api/auth/callback/google`. An account created through Google is a
`user` with `isVerified: false`. This flow has not been run with real credentials yet.

**Rate limit and client IP.** BetterAuth's built-in limit for the login routes is active when `NODE_ENV=production`
(its default for sign-in and sign-up is 3 attempts per 10 seconds per IP). Express `trust proxy` is `false`; Render's
`X-Forwarded-For` chain is never used. A Vercel request gets a single client IP only when its `API_PROXY_SHARED_SECRET`
checks out; the guard copies that validated address into server-controlled `x-client-ip`. A supplied but mismatched
proxy secret is rejected. Direct Render requests without the internal proxy headers remain available and use the socket
peer, so their rate-limit bucket is shared/coarser but cannot be selected by a caller. If Vercel does not provide one
valid address, Vercel traffic also falls back to the socket peer.

### Trying it with curl

BetterAuth answers the `/api/auth/*` routes in its own format. Every other route uses the KrishiHaat format.

```bash
# 1. log in and keep the cookie (a seeded development account, see section 14)
curl -c cookies.txt -X POST http://localhost:5000/api/auth/sign-in/email \
  -H 'Content-Type: application/json' \
  -d '{"email":"nusrat@krishihaat.com","password":"KrishiHaat123"}'

# 2. exchange the cookie for a JWT
curl -b cookies.txt http://localhost:5000/api/users/token

# 3. call a protected route
curl http://localhost:5000/api/users/me -H "Authorization: Bearer <token from step 2>"
```

## 8. API reference

Base URL in development: `http://localhost:5000`. The frontend calls the same paths through its own `/api` proxy.

### Conventions

Success:

```json
{ "success": true, "message": "Crops retrieved", "data": [] }
```

Error (details in [section 12](#12-error-responses)):

```json
{
  "success": false,
  "message": "Validation failed",
  "errorSources": [{ "path": "quantityKg", "message": "Quantity must be at least 1 kg" }]
}
```

- Protected routes need the header `Authorization: Bearer <token>`.
- Request bodies are JSON (`Content-Type: application/json`), except the four SSLCommerz callbacks.
- Unknown keys in a body are dropped by the Zod schemas, they are never saved.
- Access levels used below: **public**, **logged in** (any role), **operator**, **verified operator**, **owner**
  (the operator who created the batch), **admin**, **SSLCommerz** (public callback, verified with SSLCommerz).

### 8.1 Health

| Method | Path | Access | Result |
| --- | --- | --- | --- |
| GET | `/` | public | `{ success, message: "KrishiHaat API is running" }` |
| GET | `/api/health` | public | 200 when MongoDB is connected, 503 when it is not |

### 8.2 Authentication (BetterAuth)

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| POST | `/api/auth/sign-up/email` | public | Creates the account and logs it in. |
| POST | `/api/auth/sign-in/email` | public | Body `{ email, password }`. Sets the session cookie. |
| POST | `/api/auth/sign-in/social` | public | Body `{ provider: "google", callbackURL }`. Only with Google credentials. |
| GET | `/api/auth/callback/google` | Google | Google sends the visitor back here. |
| GET | `/api/auth/get-session` | cookie | The current session and user, or `null`. |
| POST | `/api/auth/update-user` | cookie | Profile fields only (see the rules above). |
| POST | `/api/auth/sign-out` | cookie | Ends the session. |

Sign-up request:

```json
{
  "name": "Rahim Uddin",
  "email": "rahim@example.com",
  "password": "Secret1x",
  "phone": "01712345678",
  "district": "Dhaka",
  "role": "user"
}
```

For an operator send `"role": "operator"` and a `"farmName"`.

Sign-in response (200, the cookie is in the `Set-Cookie` header):

```jsonc
{
  "redirect": false,
  "token": "<session token>",
  "user": {
    "id": "6b22c9de5fa62e1ab6bcb39e",
    "name": "Nusrat Jahan",
    "email": "nusrat@krishihaat.com",
    "emailVerified": false,
    "role": "user",
    "phone": "01511000005",
    "district": "Dhaka",
    "address": "Flat 4B, House 27, Road 11, Banani, Dhaka",
    "farmName": "",
    "isVerified": false,
    "createdAt": "2026-12-16T17:26:54.084Z",
    "updatedAt": "2026-12-16T17:26:54.094Z"
  }
}
```

Errors on these routes come from BetterAuth and look different from the rest of the API:

```json
{ "message": "Invalid email or password", "code": "INVALID_EMAIL_OR_PASSWORD" }
```

| Status | When |
| --- | --- |
| 400 | sign-up data failed the rules, for example `{ "message": "Account type must be user or operator" }` |
| 401 | wrong email or password |
| 403 | the request came from an origin that is not in `CLIENT_URL` (`"code": "INVALID_ORIGIN"`) |
| 429 | too many attempts (production only) |

### 8.3 Users

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| GET | `/api/users/token` | session cookie | Exchanges the cookie for a 15-minute JWT. 401 `Unauthorized: please log in first` without a session. Sent with `Cache-Control: no-store`. |
| GET | `/api/users/me` | logged in | Profile of the token owner. |
| GET | `/api/admin/users` | admin | Every account, newest first. |
| PATCH | `/api/admin/users/:id/verify` | admin | Body `{ "isVerified": true }` or `false`. Only operator accounts, otherwise 400 `Only operator accounts can be verified`. |

`GET /api/users/token`:

```json
{ "success": true, "message": "Access token created", "data": { "token": "<jwt>" } }
```

`GET /api/users/me`:

```json
{
  "success": true,
  "message": "Profile retrieved",
  "data": {
    "_id": "6b22c9de5fa62e1ab6bcb39e",
    "name": "Nusrat Jahan",
    "email": "nusrat@krishihaat.com",
    "emailVerified": false,
    "image": "",
    "role": "user",
    "phone": "01511000005",
    "district": "Dhaka",
    "address": "Flat 4B, House 27, Road 11, Banani, Dhaka",
    "farmName": "",
    "isVerified": false,
    "createdAt": "2026-12-16T17:26:54.084Z",
    "updatedAt": "2026-12-16T17:26:54.094Z"
  }
}
```

`PATCH /api/admin/users/:id/verify` answers with the updated user and the message `Operator verified`
or `Operator verification removed`.

### 8.4 Crops

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| GET | `/api/crops` | public | Active crops sorted by name. `?includeInactive=true` also returns deactivated crops (for the admin table). |
| POST | `/api/crops` | admin | Creates a crop. 201. |
| PATCH | `/api/crops/:id` | admin | Any crop field, at least one. `{ "isActive": false }` deactivates a crop. |
| DELETE | `/api/crops/:id` | admin | 400 when a batch uses the crop. |

`POST /api/crops` body:

| Field | Rule |
| --- | --- |
| `name` | 2 to 60 characters, unique (letter case ignored) |
| `category` | `Fruit`, `Vegetable`, `Rice & Grain`, `Fish`, `Honey & Dairy` or `Spice` |
| `image` | an `http` or `https` URL |
| `season` | 2 to 60 characters |
| `description` | 10 to 500 characters |
| `isActive` | optional boolean |

```json
{
  "name": "Dried Red Chilli",
  "category": "Spice",
  "image": "https://example.com/chilli.jpg",
  "season": "Spring (March - May)",
  "description": "Sun-dried red chilli from the chars of Bogura, famous for its heat and colour."
}
```

Response (201, `"message": "Crop created"`). `GET /api/crops` returns a list of the same objects:

```json
{
  "success": true,
  "message": "Crop created",
  "data": {
    "_id": "6b22c9de38eaae95884c8849",
    "name": "Dried Red Chilli",
    "category": "Spice",
    "image": "https://example.com/chilli.jpg",
    "season": "Spring (March - May)",
    "description": "Sun-dried red chilli from the chars of Bogura, famous for its heat and colour.",
    "isActive": true,
    "createdAt": "2026-12-16T17:26:54.232Z",
    "__v": 0
  }
}
```

### 8.5 Batches

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| GET | `/api/batches` | public | Open batches only, with search, filters, sort and pagination. |
| GET | `/api/batches/:id` | public | One batch in any status. |
| GET | `/api/batches/my` | operator | Batches of the logged-in operator, newest first. |
| GET | `/api/batches/:id/orders` | operator, owner | Paid orders of the batch. Unpaid attempts are left out. |
| POST | `/api/batches` | verified operator | Creates a batch. 201. |
| PATCH | `/api/batches/:id` | verified operator, owner | Edits an open batch. |
| PATCH | `/api/batches/:id/status` | verified operator, owner | Body `{ "status": "dispatched" }`. |
| DELETE | `/api/batches/:id` | verified operator, owner | 400 when the batch has paid orders. |
| GET | `/api/admin/batches` | admin | Batches of every operator in every status. |

**`GET /api/batches` query**

| Parameter | Values |
| --- | --- |
| `search` | text, matched against the batch title and the crop name (letter case ignored) |
| `category` | one of the six categories |
| `district` | one of the 64 districts |
| `sort` | `price-asc`, `price-desc`, `harvest-asc`. Without it: newest first |
| `page` | page number. A missing or broken value means page 1 |

Always 9 batches per page. Unlike the other routes, the list and the paging numbers are at the top level of the response:

```
GET /api/batches?search=mango&sort=price-asc&page=1
```

```jsonc
{
  "success": true,
  "message": "Batches retrieved",
  "batches": [
    {
      "_id": "6b22c9de38eaae95884c884c",
      "cropId": "6b22c9de38eaae95884c8841",
      "cropName": "Himsagar Mango",
      "category": "Fruit",
      "title": "Himsagar Mango - Late June Garden Pick",
      "description": "The second pick of the season from the older trees of the garden. ...",
      "image": "https://images.pexels.com/photos/12303098/pexels-photo-12303098.jpeg?auto=compress&cs=tinysrgb&w=900",
      "district": "Chapainawabganj",
      "harvestDate": "2027-01-30T17:26:54.250Z",
      "totalKg": 600,
      "availableKg": 600,
      "pricePerKg": 95,
      "minOrderKg": 10,
      "deliveryCharge": 160,
      "status": "open",
      "operatorName": "Abdul Karim",
      "farmName": "Barendra Harvest Group",
      "createdAt": "2026-12-16T17:26:54.250Z",
      "__v": 0
    }
    // ... the second mango batch
  ],
  "total": 2,
  "page": 1,
  "totalPages": 1
}
```

**The operator's email is not public.** `GET /api/batches` and `GET /api/batches/:id` leave `operatorEmail` out of the
answer, because a visitor has no use for it. The operator sees it on their own batches (`/api/batches/my` and the
answers to create, edit and status change) and the admin sees it in `/api/admin/batches`.

**`POST /api/batches` body**

| Field | Rule |
| --- | --- |
| `cropId` | ID of an existing, active crop |
| `title` | 5 to 100 characters |
| `description` | 20 to 1000 characters |
| `image` | an `http` or `https` URL |
| `district` | one of the 64 districts |
| `harvestDate` | a date in the future (`2027-02-20` or a full ISO date) |
| `totalKg`, `pricePerKg`, `minOrderKg` | whole numbers from 1 to 1,000,000. `minOrderKg` cannot be more than `totalKg` |
| `deliveryCharge` | whole number from 0 to 1,000,000 |

```json
{
  "cropId": "6b22c9de38eaae95884c8841",
  "title": "Himsagar Mango - Late June Garden Pick",
  "description": "The second pick of the season from the older trees of the garden.",
  "image": "https://example.com/mango.jpg",
  "district": "Chapainawabganj",
  "harvestDate": "2027-02-20",
  "totalKg": 600,
  "pricePerKg": 95,
  "minOrderKg": 10,
  "deliveryCharge": 160
}
```

The response (201, `"message": "Batch created"`) is the batch object shown above. `cropName`, `category`,
`availableKg`, `status`, `operatorName`, `operatorEmail` and `farmName` are filled in by the server.

`PATCH /api/batches/:id` takes any of the fields above except `cropId` (at least one).
`PATCH /api/batches/:id/status` answers with the batch and the message `Batch marked as dispatched`
(or `delivered`, `cancelled`).

### 8.6 Orders

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| POST | `/api/orders` | buyer (role `user`) | Saves the order and opens the SSLCommerz payment page. 201. Operators and admins get 403. |
| GET | `/api/orders/my` | logged in | Orders of the logged-in buyer, newest first. |
| GET | `/api/orders/my/:tranId` | logged in | One own order by transaction ID. 404 for an order of anybody else. |
| GET | `/api/orders/my/:tranId/invoice` | logged in, owning buyer | PDF attachment only when a matching `VALID` payment is saved; 404 for another buyer or missing payment, 400 while unpaid. Uses `private, no-store`. |

`POST /api/orders` body:

| Field | Rule |
| --- | --- |
| `batchId` | ID of an open batch |
| `quantityKg` | whole number, between the batch's `minOrderKg` and `availableKg` |
| `buyerPhone` | `01` + a digit from 3 to 9 + 8 more digits |
| `deliveryAddress` | 10 to 200 characters |
| `deliveryDistrict` | one of the 64 districts |

```json
{
  "batchId": "6b22c9de38eaae95884c884c",
  "quantityKg": 20,
  "buyerPhone": "01712345678",
  "deliveryAddress": "House 12, Road 5, Dhanmondi",
  "deliveryDistrict": "Dhaka"
}
```

A `totalAmount`, price or delivery charge in the body is ignored. For this example the server calculates
`20 * 95 + 160 = 2060` taka.

The invoice route uses the same owner check as order history, then requires a saved `VALID` payment. It builds the PDF from database values; a `refund_pending` invoice clearly says that the money was received but the refund has not been sent. `assets/fonts/HindSiliguri-Regular.ttf` and `HindSiliguri-SemiBold.ttf` are bundled for Bangla names and addresses. The PDF labels are English.

Response (201). The frontend sends the buyer's browser to `gatewayUrl`:

```jsonc
{
  "success": true,
  "message": "Order created. Continue to the payment page.",
  "data": {
    "order": {
      "_id": "...",
      "tranId": "KH-1767225600000-9F3A1C2B",
      "batchId": "6b22c9de38eaae95884c884c",
      "batchTitle": "Himsagar Mango - Late June Garden Pick",
      "cropName": "Himsagar Mango",
      "image": "https://...",
      "harvestDate": "2027-01-30T17:26:54.250Z",
      "farmName": "Barendra Harvest Group",
      "buyerName": "Nusrat Jahan",
      "buyerEmail": "nusrat@krishihaat.com",
      "buyerPhone": "01712345678",
      "deliveryAddress": "House 12, Road 5, Dhanmondi",
      "deliveryDistrict": "Dhaka",
      "quantityKg": 20,
      "pricePerKg": 95,
      "deliveryCharge": 160,
      "totalAmount": 2060,
      "status": "pending",
      "paymentStatus": "unpaid",
      "createdAt": "..."
    },
    "gatewayUrl": "<the GatewayPageURL returned by SSLCommerz>"
  }
}
```

This response shape is produced in the automated tests with the SSLCommerz stand-in.
Without store credentials the real server answers this instead, and saves nothing:

```json
{
  "success": false,
  "message": "Online payment is not available right now. Please try again later.",
  "errorSources": [{ "path": "", "message": "Online payment is not available right now. Please try again later." }]
}
```

`GET /api/orders/my` and `GET /api/orders/my/:tranId` return the order object shown above
(`"message": "Your orders retrieved"` / `"Order retrieved"`).

The order document in MongoDB also stores `operatorEmail` (it decides which operator may see the order). The three
buyer answers above leave it out. The operator gets their own orders from `GET /api/batches/:id/orders`.

### 8.7 Payments

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| GET | `/api/payments/my` | logged in | Payment records of the logged-in buyer, newest first. |
| GET | `/api/admin/payments` | admin | Every payment record, newest first. |
| POST | `/api/payments/success` | SSLCommerz | Verifies the payment, then redirects to `/payment/success` or `/payment/fail` on the frontend. |
| POST | `/api/payments/fail` | SSLCommerz | Closes a still unpaid order as `failed`. Redirects to `/payment/fail`. |
| POST | `/api/payments/cancel` | SSLCommerz | Closes a still unpaid order as `cancelled`. Redirects to `/payment/cancel`. |
| POST | `/api/payments/ipn` | SSLCommerz | The success report sent from server to server. Answers 200 JSON. |

A payment record as the admin gets it (this one is a seeded demo record of a failed attempt).
`GET /api/payments/my` returns the same fields without `operatorEmail`:

```json
{
  "_id": "6b22c9de38eaae95884c886c",
  "orderId": "6b22c9de38eaae95884c886b",
  "batchId": "6b22c9de38eaae95884c8852",
  "tranId": "SEED-0010",
  "valId": "",
  "amount": 580,
  "currency": "BDT",
  "status": "FAILED",
  "cardType": "",
  "buyerEmail": "nusrat@krishihaat.com",
  "operatorEmail": "salma@krishihaat.com",
  "cropName": "Tomato",
  "createdAt": "2026-12-16T17:26:54.411Z",
  "__v": 0
}
```

The four callbacks receive an HTML form (`application/x-www-form-urlencoded`) from SSLCommerz, not JSON.
The server reads only `tran_id` and `val_id` from it.

- `success`, `fail` and `cancel` answer `303 See Other` with
  `Location: <first CLIENT_URL>/payment/<success|fail|cancel>?tranId=<tran_id>`.
- `ipn` answers `{ "success": true, "message": "Notification received" }`.

A success callback for an unknown or unverifiable transaction changes nothing and redirects to `/payment/fail`.

### 8.8 Statistics

| Method | Path | Access | Result |
| --- | --- | --- | --- |
| GET | `/api/user/stats` | buyer (role `user`) | Numbers of the logged-in buyer's own orders. |
| GET | `/api/operator/stats` | operator | Numbers of the logged-in operator, with the sales of each batch. |
| GET | `/api/admin/stats` | admin | Numbers of the whole platform, with the data of the two admin charts. |

Each route answers 401 without a token and 403 for any other role. Whose numbers are counted comes from the token,
never from the request.

```json
{
  "success": true,
  "message": "Your statistics retrieved",
  "data": { "paidOrders": 5, "kgOrdered": 157, "totalSpent": 22890, "upcomingOrders": 4, "refundPending": 0 }
}
```

`paidOrders`, `kgOrdered` and `totalSpent` count only orders with `paymentStatus: paid`. `upcomingOrders` are orders that
are paid and not delivered yet (`confirmed` or `dispatched`). `refundPending` are orders waiting for a refund.

```json
{
  "success": true,
  "message": "Operator statistics retrieved",
  "data": {
    "totalBatches": 6,
    "openBatches": 5,
    "kgSold": 142,
    "revenue": 19600,
    "salesByBatch": [
      { "batchId": "6b22c9de38eaae95884c8856", "title": "Himsagar Mango - Early Pick of the Season", "kgSold": 80, "revenue": 10700 },
      { "batchId": "6b22c9de38eaae95884c884b", "title": "Himsagar Mango - First Week of June", "kgSold": 60, "revenue": 6900 },
      { "batchId": "6b22c9de38eaae95884c884e", "title": "Sundarban Khalisha Honey - Spring Collection", "kgSold": 2, "revenue": 2000 }
    ]
  }
}
```

`salesByBatch` holds the five batches with the highest paid revenue, the best one first. A batch without a paid order
is not in it.

```json
{
  "success": true,
  "message": "Admin statistics retrieved",
  "data": {
    "totalUsers": 6,
    "totalOperators": 3,
    "pendingOperators": 1,
    "totalBatches": 14,
    "paidOrders": 8,
    "totalKgSold": 262,
    "totalRevenue": 44900,
    "batchesByStatus": [
      { "status": "open", "count": 11 },
      { "status": "dispatched", "count": 1 },
      { "status": "delivered", "count": 1 },
      { "status": "cancelled", "count": 1 }
    ],
    "revenueByCategory": [
      { "category": "Fruit", "revenue": 17600, "kgSold": 140 },
      { "category": "Vegetable", "revenue": 2280, "kgSold": 60 },
      { "category": "Rice & Grain", "revenue": 0, "kgSold": 0 },
      { "category": "Fish", "revenue": 0, "kgSold": 0 },
      { "category": "Honey & Dairy", "revenue": 2000, "kgSold": 2 },
      { "category": "Spice", "revenue": 23020, "kgSold": 60 }
    ]
  }
}
```

The numbers above come from the seed data. They are calculated by MongoDB aggregation pipelines
(`$match`, `$group`, `$sum`) in `modules/stats/stats.service.ts`, so the dashboards add nothing up in the browser.
Revenue and kg sold count only orders with `paymentStatus: paid`. `revenueByCategory` always lists all six categories
and `batchesByStatus` all four statuses, with 0 where there is nothing.

### 8.9 Harvest Assistant

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| POST | `/api/ai/chat` | logged in | One question to the Harvest Assistant. Details in [section 11](#11-harvest-assistant-gemini). |

## 9. Workflows: crops, batches, orders, payments

### Crops (admin)

- A crop name is unique without regard to letter case. A duplicate gets 409 `A crop with this name already exists`.
- When a crop is renamed or moved to another category, the copy of the name and category on its batches is updated too.
- A crop that is used by a batch cannot be deleted (400 `... Deactivate it instead.`). Deactivating hides it from the
  public list and blocks new batches, while the existing batches stay as they are.

### Batches (operator)

- Only a **verified** operator can create or change anything. An unverified operator can still open the `GET` routes.
- On create, the crop must exist and be active, and the operator must have a farm name. `availableKg` starts equal to
  `totalKg`, the status is `open`, and the owner is taken from the token.
- Only an `open` batch can be edited. `totalKg` cannot go below the kg already sold. When `totalKg` changes,
  `availableKg` moves by the same amount with an atomic `$inc`, so an edit and a payment at the same moment cannot
  push the stock below zero.
- A batch with paid orders cannot be deleted.
- Another operator's batch always gets 403 `Forbidden: this batch belongs to another operator`.

Status changes:

```
open ──> dispatched ──> delivered
  └────> cancelled
```

Anything else is 400, for example `A batch cannot go from delivered to open`. The paid orders follow the batch:

| Batch becomes | Its orders |
| --- | --- |
| `dispatched` | `confirmed` orders become `dispatched` |
| `delivered` | `dispatched` orders become `delivered` |
| `cancelled` | `confirmed` orders become `cancelled` with `paymentStatus: refund_pending` |

`refund_pending` only **records** that money has to go back. This system does not send a refund.

### Orders and payments

1. **`POST /api/orders`** checks, in this order: the batch exists, it is `open`, its harvest date has not passed,
   it is not sold out, and the quantity is between `minOrderKg` and `availableKg`.
2. The server calculates `totalAmount = quantityKg * pricePerKg + deliveryCharge` from the batch in MongoDB.
3. It checks that online payment is configured. If not, 503 and nothing is saved.
4. The order is saved as `pending` / `unpaid` with a new `tranId`. **The stock is not changed here**, so an unpaid
   order never holds stock.
5. The server asks SSLCommerz for a payment session for exactly that total, in BDT, and returns the payment page
   address as `gatewayUrl`. If SSLCommerz cannot be reached or refuses, the order becomes `failed` and the buyer gets 502.
6. The buyer pays on the SSLCommerz page. SSLCommerz sends the browser to **`POST /api/payments/success`**
   with a `tran_id` and a `val_id`.
7. Nothing in that request is trusted. The server asks the SSLCommerz validation API about the `val_id` and continues
   only when the answer has status `VALID` or `VALIDATED`, the same `tran_id`, currency `BDT` and the same amount as
   the saved order total.
8. A `VALID` record is saved in `payments`. `payments.tranId` is unique, so when the same payment is reported twice
   (browser and IPN, a reload, a double click) only the first report gets past this step. The callbacks are idempotent.
9. The stock is taken in one atomic query:

   ```js
   Batch.findOneAndUpdate(
     { _id: order.batchId, status: 'open', availableKg: { $gte: order.quantityKg } },
     { $inc: { availableKg: -order.quantityKg } },
   );
   ```

   MongoDB checks and reduces the stock in a single step, so two buyers paying at the same moment can never both get the last kg.
10. If the query returned the batch, the order becomes `confirmed` / `paid`. If it returned nothing (sold out in the
    meantime, or the batch is no longer open) the order becomes `cancelled` / `refund_pending`. The money was really
    taken, so the payment record stays `VALID`.

The **fail** and **cancel** callbacks carry no `val_id` and cannot be verified. They are therefore only allowed to close
an order that is still `pending` / `unpaid` (it becomes `failed` or `cancelled`, with a `FAILED` or `CANCELLED` payment
record). They can never touch a paid order. A verified success that arrives after a fail or cancel still confirms
the order and replaces that record.

Good to know:

- One order has one `tranId` and one payment page. A buyer who leaves the payment page places a new order.
- The frontend result pages read the order from `GET /api/orders/my/:tranId`. Opening `/payment/success?tranId=...`
  by hand shows the real state of the order, not a fake success.
- No MongoDB transaction is used. If the server stops exactly between step 8 and step 10, a `VALID` payment exists for
  an order that is still `unpaid`. It is visible in the admin payment list and has to be fixed by hand.

## 10. SSLCommerz sandbox setup and real testing

> Status as of 2026-12-22: no real Sandbox checkout or provider-delivered IPN was run. The existing Sandbox store is configured on the hosted API, but a live callback to the only available Production backend could mutate Production Order and Batch.availableKg records.
> To keep Production data safe, provider testing is deferred until an isolated staging database and publicly reachable staging callback are available.
> Automated payment/IPN/idempotency/stock tests pass using tests/fakeSslcommerz.ts and ephemeral MongoMemoryServer database krishihaat_test; these are not proof of a real provider transaction.


What the code calls (`modules/payment/payment.gateway.ts`):

| | Sandbox (`SSLC_IS_LIVE=false`) | Live (`SSLC_IS_LIVE=true`) |
| --- | --- | --- |
| Host | `https://sandbox.sslcommerz.com` | `https://securepay.sslcommerz.com` |
| Open a session | `POST /gwprocess/v4/api.php` | the same path |
| Validate a payment | `GET /validator/api/validationserverAPI.php` | the same path |

Each call gives up after 15 seconds. The currency is always `BDT`.

### Set up

1. Use the existing merchant Sandbox store; do not register another store or expose its password in source control.
2. Configure credentials only in a private environment variable store for an isolated staging backend. Do not point Sandbox IPN at the Production API/database.
3. Use a disposable staging database and staging-only batch. Never run npm run seed or a Sandbox checkout against Production.
   Keep the merchant credentials only in protected environment variables; never commit them.









### Test plan

Use the test cards and test mobile banking accounts from the SSLCommerz developer documentation.
They are not copied into this README because they could not be confirmed against the documentation while writing it.

| # | Do this | Expect |
| --- | --- | --- |
| 1 | Log in as a buyer, order from an open batch | `POST /api/orders` answers 201 and the browser opens the SSLCommerz sandbox page. The order is `pending` / `unpaid`, the batch stock is unchanged |
| 2 | Pay successfully | The browser lands on `/payment/success?tranId=KH-...`. The order is `confirmed` / `paid`, a `VALID` payment record exists, `availableKg` went down by the ordered kg |
| 3 | Reload the success page, or press back and submit again | Nothing changes a second time: still one payment record, the stock went down once |
| 4 | Place a new order and let the payment fail | `/payment/fail`. The order is `failed`, a `FAILED` record exists, the stock is unchanged |
| 5 | Place a new order and cancel on the SSLCommerz page | `/payment/cancel`. The order is `cancelled`, a `CANCELLED` record exists, the stock is unchanged |
| 6 | Open `/payment/success?tranId=<the tranId of step 4>` by hand | The page shows the failed order, not a success |

Check the records with `GET /api/orders/my`, `GET /api/payments/my` and, as admin, `GET /api/admin/payments`.

### Local machine or deployed server

- On a local machine the success, fail and cancel steps work, because the buyer's own browser carries the callback
  to `http://localhost:5000`.
- The **IPN** call comes from the SSLCommerz server. It can only arrive when `SERVER_URL` is a public address,
  so it has to be tested on the deployed server.
- With `NODE_ENV=production` the server refuses to start a payment while `SERVER_URL` is a `localhost` or `127.0.0.1`
  address (503), because SSLCommerz could never call it back.

## 11. Harvest Assistant (Gemini)

> **Status: not verified with the real Gemini API.** There is no `GEMINI_API_KEY` in this project yet, so no real
> answer has been received. The endpoint is covered by automated tests that replace the Gemini endpoint with
> `tests/fakeGemini.ts`. One real request was made with a made-up key: Google refused it and the server answered
> 503, as designed. A first real question still has to be asked with a real key.

### Set up

1. Create an API key at <https://aistudio.google.com/apikey>.
2. Put it in the **server** `.env` and restart the server:

   ```dotenv
   GEMINI_API_KEY=<your-gemini-api-key>
   GEMINI_MODEL=
   ```

3. Log in on the frontend, open `/dashboard/assistant` and ask a question, or use curl:

   ```bash
   curl -X POST http://localhost:5000/api/ai/chat \
     -H "Authorization: Bearer <token>" \
     -H 'Content-Type: application/json' \
     -d '{"message":"Which mango batches are open now?"}'
   ```

The key belongs in the server `.env` and in the server's hosting dashboard only. Never put it in a client `.env` file.

### Model

`GEMINI_MODEL` can stay empty. The default is `gemini-flash-latest`, the alias Google's
[models page](https://ai.google.dev/gemini-api/docs/models) gives as its example of a "latest" model name.
An alias like this can be moved to a newer model by Google. To pin a fixed model, set `GEMINI_MODEL` to a stable
model code from that page. If Google does not accept the model name, the assistant answers 503 and the server log
shows the reason. Because no real request has succeeded yet, the default has not been confirmed with a real key either.

The server calls `POST https://generativelanguage.googleapis.com/v1beta/models/<model>:generateContent`
with the key in the `x-goog-api-key` header, a temperature of 0.3 and a 20-second timeout.

### Request and response

| Field | Rule |
| --- | --- |
| `message` | 1 to 1000 characters |
| `history` | optional. At most 12 earlier messages, `{ role: "user" \| "model", text }`, in turn, starting with a question. Each text at most 2000 characters |

```jsonc
// POST /api/ai/chat
{
  "message": "Which mango batches are open now?",
  "history": [
    { "role": "user", "text": "Hello" },
    { "role": "model", "text": "Hello! Ask me about crops or open batches." }
  ]
}

// 200 (shape produced in the tests with the Gemini stand-in)
{
  "success": true,
  "message": "Harvest Assistant answered",
  "data": {
    "reply": "Himsagar Mango - Late June Garden Pick costs 95 taka per kg ...",
    "batches": [
      {
        "_id": "6b22c9de38eaae95884c884c",
        "title": "Himsagar Mango - Late June Garden Pick",
        "cropName": "Himsagar Mango",
        "category": "Fruit",
        "image": "https://...",
        "district": "Chapainawabganj",
        "farmName": "Barendra Harvest Group",
        "harvestDate": "2027-01-30T17:26:54.250Z",
        "pricePerKg": 95,
        "availableKg": 600,
        "minOrderKg": 10,
        "deliveryCharge": 160
      }
    ]
  }
}
```

### How an answer is made

1. The browser never talks to Google. It sends the question to this server.
2. For every question the server reads MongoDB again (`modules/ai/ai.service.ts`):
   - batches with `status: 'open'` and a harvest date still ahead (the same rule the order API uses), at most 50,
     the ones with the nearest harvest date first
   - the active crops with category, season and description
3. These lines are added below the fixed rules in `modules/ai/ai.constant.ts` and sent as the system instruction.
   The rules say that this data is the only source for batches, prices, stock, dates, districts and farms,
   that nothing may be invented or estimated, and that general farming advice must be called general guidance.
4. `batches` in the response holds up to 3 real records from MongoDB whose exact title appears in the answer.
   The chat page shows them as cards, so the price and stock on a card always come from the database.
   A batch the AI made up is not in MongoDB and can never get a card.

### Behaviour worth knowing

- **Nothing is stored.** The server keeps no chat history. The chat page sends the earlier messages of the open tab as
  `history`. A test checks that a chat creates no collection and no document.
- Emails, orders, payments and accounts are never sent to Gemini. Only what a visitor can already see on the public batch list.
- Anything else in the body (a system instruction, a model name, batch data) is dropped by the Zod schema.
- Markdown symbols in the answer (`**bold**`, `#` headings, `* ` list marks) are removed, because the chat shows plain text.
- An AI can still write a wrong sentence. The live data, the rules and the cards lower that risk, they cannot remove it.

### Errors

The message is always written by this server. Google's wording is never passed on to the user.
The real reason is written to the server log, without the key.

| Status | When | Message |
| --- | --- | --- |
| 400 | empty or too long question, wrong `history` | `Validation failed` with `errorSources` |
| 401 | no token, wrong token, deleted account | from `verifyToken` |
| 429 | Gemini answered 429 (quota used up) | `The Harvest Assistant has answered too many questions for now. Please wait a few minutes and try again.` |
| 503 | `GEMINI_API_KEY` is missing, or Gemini refused the key or the model (400, 401, 403, 404) | `The Harvest Assistant is not available right now. Please try again later.` |
| 502 | Gemini answered 5xx, could not be reached, took longer than 20 seconds, or sent no text | `The Harvest Assistant could not answer just now. Please try again.` |
| 200 | Gemini blocked the question (safety) | `Sorry, I cannot help with that. Ask me about crops, farming, or the harvest batches on KrishiHaat.` |

## 12. Error responses

Every error outside `/api/auth/*` has this shape:

```json
{
  "success": false,
  "message": "Validation failed",
  "errorSources": [
    { "path": "batchId", "message": "Select a valid batch" },
    { "path": "quantityKg", "message": "Quantity must be at least 1 kg" }
  ]
}
```

With `NODE_ENV=development` a `stack` field is added. It is never sent in production.

| Status | `message` | Cause |
| --- | --- | --- |
| 400 | `Validation failed` | a Zod schema or a Mongoose schema rejected the data. `errorSources` names every field |
| 400 | `Invalid ID` | an ID in the URL is not a MongoDB ObjectId, e.g. `GET /api/batches/abc` |
| 400 | `Request body is not valid JSON` | broken JSON in the body |
| 400 | a business rule, e.g. `This batch is sold out`, `Only 40 kg is left in this batch` | the request was understood but is not allowed right now |
| 401 | `Unauthorized: access token is missing` | no `Authorization: Bearer` header |
| 401 | `Unauthorized: access token is invalid or expired` | get a new token from `/api/users/token` |
| 401 | `Unauthorized: this account no longer exists` | the account behind the token was deleted |
| 401 | `Unauthorized: please log in first` | `/api/users/token` without a session cookie |
| 403 | `Forbidden: only admins can do this` (also `operators`, `buyers`) | wrong role |
| 403 | `Your account is waiting for admin verification. You can create batches after you are verified.` | an unverified operator tried to change something |
| 403 | `Forbidden: this batch belongs to another operator` | not the owner |
| 404 | `Batch not found`, `Crop not found`, `Order not found`, `User not found` | no such record (or not yours) |
| 404 | `Route not found: GET /api/nothing` | no such route |
| 409 | `A crop with this name already exists`, `This <field> already exists` | a unique value is taken |
| 429 | Harvest Assistant quota message | section 11 |
| 502 | `Could not reach the payment gateway. Please try again.` / `The payment gateway could not start this payment. Please try again.` / Harvest Assistant message | the external service failed |
| 503 | `Online payment is not available right now. Please try again later.` / Harvest Assistant message | the integration is not configured, or its credentials were refused |
| 500 | `Something went wrong` | an unexpected error. The details are in the server log (and in the response only in development) |

For 502 and 503 the response stays friendly on purpose. The real reason is in the server log, on a line starting with
`SSLCommerz:` or `Gemini:`.

## 13. Troubleshooting

| Problem | What to check |
| --- | --- |
| `Missing environment variables: MONGODB_URI, ...` on start | The named variables are empty in `.env`, or `.env` is not in the folder the command is run from. |
| `Failed to start the server` with a MongoDB error | Is `npm run db:local` still running, or is the Atlas string correct and your IP allowed in Atlas Network Access? |
| `npm run db:local` fails to start | Port 27017 is already in use (another MongoDB or a second `db:local`), or the first-time binary download was blocked. |
| Health check answers 503 | The server is up but MongoDB is disconnected. |
| Login answers 403 `Invalid origin` | The site address in the browser is not in `CLIENT_URL`. Add it (comma separated) and restart. |
| The browser shows a CORS error | Same cause: the frontend origin must be in `CLIENT_URL`. Normally the browser calls the frontend's `/api` proxy and no CORS is involved at all. |
| Logged in, but `/api/users/token` answers 401 | The session cookie is not being sent. Call the API through the frontend's `/api` proxy. Inside an iframe preview on another domain set `AUTH_CROSS_SITE_COOKIES=true`. |
| 401 `access token is invalid or expired` | Tokens live 15 minutes. Request a new one. Also happens when `JWT_SECRET` changed since the token was made. |
| Everyone is logged out after a restart | `BETTER_AUTH_SECRET` changed. Keep it stable. |
| Operator gets 403 on creating a batch | The account is not verified yet. Verify it as admin: `PATCH /api/admin/users/:id/verify`. |
| `POST /api/orders` answers 503 | `SSLC_STORE_ID` / `SSLC_STORE_PASSWD` are missing, or `SERVER_URL` is a localhost address while `NODE_ENV=production`. The log line starting with `SSLCommerz:` says which. |
| `POST /api/orders` answers 502 | SSLCommerz could not be reached or refused the session (wrong store ID or password, wrong `SSLC_IS_LIVE`). See the `SSLCommerz:` log line. |
| After paying, the browser lands on the wrong site | The buyer is sent to the **first** address in `CLIENT_URL`. Put the real frontend first. |
| Paid, but the order stays `pending` | The success callback did not reach the server (`SERVER_URL` wrong) or the validation failed. On a local machine the IPN cannot arrive at all. |
| Harvest Assistant answers 503 | `GEMINI_API_KEY` is missing or refused, or `GEMINI_MODEL` is not a valid model code. See the `Gemini:` log line. |
| Harvest Assistant answers 429 | The Gemini quota of the key is used up. Wait and try again. |
| Vercel API requests return 503 or 403 | Missing `API_PROXY_SHARED_SECRET` returns 503 in the Vercel Proxy; a mismatched value returns 403 from Render. Configure the same secret in both services. |
| Vercel login rate limits share one bucket | The shared secret did not validate or Vercel did not provide one valid client IP header; the safe fallback is the Render socket peer. Check configuration without logging header values. |
| `npm run seed` fails in production | Expected: demo seeding is disabled in production. Use the one-time admin bootstrap only for the first administrator; it creates no demo data. |
| The seed refuses a remote MongoDB URI in development | It requires an explicit `ALLOW_REMOTE_DEMO_SEED=true` opt-in for an isolated non-production database. Never set this in production. |
| Seeded batches are no longer orderable | Their harvest dates are counted from the day the seed ran and have passed. Seed a fresh database. |

## 14. Seed data and development accounts

```bash
npm run seed
```

Creates 6 accounts, 10 crops (one of them deactivated), 14 batches (11 open, 1 dispatched, 1 delivered, 1 cancelled) and
10 orders with their payment records. The harvest dates are counted from the day the script runs.

The script can be run again at any time. A record that already exists (same email, crop name, batch title or
transaction ID) is left as it is, so nothing is duplicated or overwritten.
Accounts are created through BetterAuth, so the passwords are stored hashed.

| Role | Email | Notes |
| --- | --- | --- |
| admin | `admin@krishihaat.com` | local development/demo account only; production uses the one-time bootstrap in section 16 |
| operator | `karim@krishihaat.com` | verified, Barendra Harvest Group |
| operator | `salma@krishihaat.com` | verified, Meghna Agro and Fisheries |
| operator | `jahid@krishihaat.com` | **not verified**: cannot create batches until the admin verifies the account |
| user | `nusrat@krishihaat.com` | buyer with orders |
| user | `tanvir@krishihaat.com` | buyer with orders |

Development password for all six accounts: `KrishiHaat123`

This password is public on purpose and is for local demo data only.

- Set `SEED_PASSWORD` in a local `.env` to override the development demo password.
- `npm run seed` refuses every `NODE_ENV=production` run, whether or not `SEED_PASSWORD` is set.
- Remote MongoDB URIs are also refused by default. Set `ALLOW_REMOTE_DEMO_SEED=true` only for a disposable non-production staging database; never set it in production.
- The seeded orders and payments are demo records. Their transaction IDs start with `SEED-` and no payment was made for them. Never use them in a production database.

## 15. Tests, typecheck and production build

```bash
npm test             # all automated tests
npm run typecheck    # TypeScript, no output files
npm run build        # compiles src/ to dist/
npm start            # runs dist/server.js
```

The repository has no lint script. `npm run typecheck` is the static check.

`npm test` needs no database and no `.env`: `tests/globalSetup.ts` starts a temporary in-memory MongoDB
(`krishihaat_test`) and sets test-only secrets. The test files run one after another because they share that database.
The development database is never touched.

**454 tests across 20 files** passed in the final Phase 12 regression run.

| File | Covers |
| --- | --- |
| `models.test.ts` | the five schemas: required fields, defaults, enums, unique indexes |
| `auth.test.ts` | registration rules, login, JWT endpoint, profile update, only the expected collections exist |
| `middleware.test.ts` | 401 / 403 behaviour of every auth middleware |
| `crop.test.ts` | public list, admin-only create / edit / delete, duplicate names, delete restriction, deactivation |
| `batch.test.ts` | who can create, validation, ownership, edit and delete rules, all 16 status changes, cancellation and `refund_pending` |
| `batch-listing.test.ts` | search, category and district filters, three sorts, exactly 9 per page, no operator email in the public answers |
| `order.test.ts` | quantity rules, server-side total, fake totals ignored, stock unchanged, my orders, only buyers can order (an operator and an admin get 403 and nothing is saved, a role sent in the body is ignored) |
| `payment-init.test.ts` | what is sent to SSLCommerz (total, BDT, callback URLs), unique `tranId`, missing credentials, localhost in production, gateway refusal, one full journey each for success, fail and cancel |
| `payment-callback.test.ts` | verified success, callbacks that must change nothing (made-up `val_id`, lower amount, wrong currency, the payment of another order, SSLCommerz unreachable), repeated and simultaneous callbacks, twelve buyers paying for the last 100 kg at once, `refund_pending`, fail, cancel, IPN |
| `payment-history.test.ts` | own payments only, admin-only payment list, own order by `tranId`, the operator's email only in the admin list |
| `invoice.test.ts` | invoice available only to the owning buyer after a saved `VALID` payment; correct PDF headers, private no-cache response and no other buyer's data |
| `ai.test.ts` | who can ask, invalid requests, what is sent to Gemini, answers grounded in MongoDB, no card for a made-up batch, nothing stored, missing key, quota, failures, timeouts, refusals, the key never in a response or log |
| `admin.test.ts` | user list, operator verification, admin batch list, access rules |
| `stats.test.ts` | buyer, operator and admin numbers checked against hand-calculated values, sales per batch, batches per status, access rules |
| `seed.test.ts` | the seed creates the expected data, a second run changes nothing |
| `admin-bootstrap.test.ts` | production-only bootstrap preconditions, password and email validation, and refusal to promote an existing account |
| `admin-bootstrap.integration.test.ts` | BetterAuth credential account, login, unique-admin index, concurrency, no session/demo data, and failure cleanup against disposable MongoMemoryServer |
| `api-proxy-guard.test.ts` | forged forwarded-header removal, shared-secret validation, valid client-IP handling and direct-socket fallback |
| `seed-policy.test.ts` | production refusal and remote database opt-in policy |
| `server-binding.test.ts` | production `PORT`/`0.0.0.0` binding and local default behavior |

**About the stand-ins.** `tests/fakeSslcommerz.ts` and `tests/fakeGemini.ts` replace `fetch` for the SSLCommerz and Gemini
addresses only. The server code under test is the real code. What these tests prove is how **this server** behaves for
each documented answer of the service. They do not prove that the real services answer that way today.
That is what the real runs in sections 10 and 11 are for.

## 16. Deployment

> The Production API is deployed as the Render web service krishihaat-api. Live API health and the Vercel proxy health both returned HTTP 200 with the database connected on 2026-12-22.

The server is a normal long-running Node process (`app.listen` in `src/server.ts`). The repository contains no
platform-specific files (no serverless entry file, no `vercel.json`, no Dockerfile), so it fits a host that runs a
Node web service. A serverless platform would need an adapter that is not part of this repository.

| Setting | Value |
| --- | --- |
| Build command | `npm ci --include=dev && npm run build && npm prune --omit=dev` |
| Start command | `npm start` (`node dist/server.js`) |
| Bootstrap command | `npm run bootstrap:admin -- --confirm-first-production-admin` (manual, one-time only) |
| Health check path | `/api/health` |
| Listener | `PORT` on `0.0.0.0` in production; local default host in development |
| Node version | 20.19 or newer |

Hosted verification: Render completed a production deployment; application logs confirm `MongoDB connected: krishihaat` and the server listening on Render's assigned port. Both `https://krishihaat-api.onrender.com/api/health` and `https://krishi-haat-client.vercel.app/api/health` return a healthy production database response. `API_PROXY_SHARED_SECRET` gates use of the Vercel-supplied client IP.

Environment on the host:

| Variable | Production value |
| --- | --- |
| `NODE_ENV` | `production` |
| `PORT` | usually provided by the host. The server reads it |
| `MONGODB_URI` | the Atlas connection string. Allow the host in Atlas Network Access |
| `CLIENT_URL` | the deployed frontend address, `https://...`, first in the list, no trailing slash |
| `SERVER_URL` | the public address of this server, `https://...`. Never localhost |
| `API_PROXY_SHARED_SECRET` | A random value of at least 32 bytes, identical in Render and Vercel server-side environment settings. Render uses it to trust the client IP copied by Vercel; direct API requests without it use the socket peer. It is not authorization. |
| `BETTER_AUTH_SECRET`, `JWT_SECRET` | new values for production, never the development ones |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional. Add `<CLIENT_URL>/api/auth/callback/google` as the redirect URI in Google Cloud Console |
| `AUTH_CROSS_SITE_COOKIES` | `false` |
| `SSLC_STORE_ID`, `SSLC_STORE_PASSWD`, `SSLC_IS_LIVE` | the sandbox store with `false` for the assignment |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | the key, and optionally a model code |
| `SEED_PASSWORD` | development seed only; the seed script refuses production regardless of this variable |

### One-time first production administrator

Never run `npm run seed` against production. The seed script refuses all production runs, even when `SEED_PASSWORD` is set; it would otherwise create demo accounts, batches, orders and fake payment records.

After the production database and API are configured, an explicitly authorized operator can run the compiled BetterAuth bootstrap once from the Render shell:

```bash
npm run bootstrap:admin -- --confirm-first-production-admin
```

For that single invocation, provide `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`, `BOOTSTRAP_ADMIN_PHONE` and `BOOTSTRAP_ADMIN_DISTRICT` through a secure, temporary shell/secret-injection method. Do not put their values in source control, the Blueprint, logs or public documentation. The password must be at least 16 characters and pass the existing registration rules.

The script checks production mode, the explicit flag and a non-loopback MongoDB URI before connecting; refuses if an admin or the requested email already exists; creates the credential account through the same BetterAuth configuration with `autoSignIn=false` and role `user`; verifies the password-hash record; then promotes only that newly created user. It installs a partial unique index on `users.role = 'admin'` to prevent concurrent/repeated creation of multiple admins. It creates no crops, demo users, orders or payments. After success, remove the temporary bootstrap variables. If it reports a partial failure, inspect the user state before retrying; it never promotes an existing user.

Production deployment status (verified):

1. Render service `krishihaat-api` is live at `https://krishihaat-api.onrender.com`; `CLIENT_URL` is configured as `https://krishi-haat-client.vercel.app`.
2. Vercel project `krishi-haat-client` is deployed at `https://krishi-haat-client.vercel.app`; `SERVER_URL` points to the Render API and the Vercel `/api/health` proxy has been verified.
3. Both direct Render health and Vercel-proxied health return `"database": "connected"`.
4. The production `/api/health` proxy request succeeds. A complete authenticated login and role-based end-to-end check is still required.
5. Finish the real SSLCommerz sandbox payment journey and Gemini request when credentials are available; Google OAuth is optional unless required by the rubric.

Never seed the production database. To create the first production administrator, use the explicit one-time bootstrap above; it creates no demo data.

## 17. Security notes

- **Secrets stay on the server.** `.env` is git-ignored. `.env.example` holds names only. The SSLCommerz password and
  the Gemini key are sent only to their own service and are never written to a response or a log line.
  The Gemini key travels in a header, not in the URL.
- **Passwords** are hashed by BetterAuth and never stored or returned in plain text.
- **Roles come from the database.** A role in a request body, a query or even the token is not trusted.
  Nobody can register as admin. `isVerified` cannot be set by a client.
- **Ownership comes from the token.** The operator of a batch and the buyer of an order are taken from the verified
  token, never from the request. A buyer can only read their own orders and payments.
- **Email addresses are not handed out.** The public batch routes do not return the operator's email, and a buyer's
  orders and payments do not either. The buyer's phone and address are returned only to the buyer and to the operator
  who owns the batch. Only the admin's lists show both email addresses.
- **Money is calculated on the server.** A total, price or delivery charge sent by the browser is ignored.
- **A payment callback is only a claim.** An order is confirmed only after SSLCommerz itself confirms the `val_id`,
  the transaction ID, the currency and the amount.
- **No overselling.** The stock is checked and reduced in one atomic MongoDB update.
- **Validation.** Every request body is checked by a Zod schema. Unknown keys are dropped. Image links must be
  `http` or `https`. Search text is escaped before it is used in a regular expression.
- **CORS** allows only the origins in `CLIENT_URL`, and BetterAuth rejects other origins.
- **Proxy trust** is explicit: Express `trust proxy` is disabled and Render's raw forwarded-IP headers are ignored. BetterAuth receives a single Vercel-provided IP only when the shared secret validates; direct Render requests use the socket peer. No caller-supplied forwarded header controls the rate-limit address.
- **HTTP headers** are set by `helmet()` in `app.ts`; Express does not disclose its `X-Powered-By` header.
- **Cookies** are `HttpOnly`. They are `SameSite=Lax` and `Secure` on https by BetterAuth's defaults.
  `AUTH_CROSS_SITE_COOKIES=true` loosens this to `SameSite=None` and is meant for iframe previews only.
- **Errors** do not leak internals in production: no stack trace, and unknown errors answer `Something went wrong`.
- **The seed password** in this README is for local demo data only. `npm run seed` always refuses `NODE_ENV=production`, even if `SEED_PASSWORD` is set.

Known limits, stated openly:

- A refund is only recorded (`refund_pending`). Sending the money back is a manual step outside this system.
- No MongoDB transaction wraps the payment steps (see the end of section 9).
- The JWT cannot be revoked before it expires. It lives 15 minutes, and the account is re-read from the database on every request.
- The login rate limit is BetterAuth's built-in one. It counts in the memory of the running process, so it starts
  again after a restart. The other routes have no rate limit.
