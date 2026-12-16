# KrishiHaat Server

Express + MongoDB API for **KrishiHaat**, a farm-to-home harvest pre-order platform.

> Assignment ID: Assignment-10_CAT_0008. The complete README (payment flow, AI, deployment, live links) is written in Phase 8.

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

Other commands: `npm run seed`, `npm test`, `npm run typecheck`, `npm run build`, `npm start`.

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
  utils/            AppError, catchAsync, sendResponse, shared Zod pieces, escapeRegex
scripts/            local-db helper and the seed script (seed.ts, seedData.ts, seedDatabase.ts)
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

## API

Every response has the same shape: `{ success, message, data }`, or `{ success: false, message, errorSources }` for an error.
Protected routes need `Authorization: Bearer <token>`.

### Crops

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| GET | `/api/crops` | public | Active crops, sorted by name. `?includeInactive=true` also returns deactivated crops (used by the admin table). |
| POST | `/api/crops` | admin | Name must be unique (letter case ignored). Category must be one of the six categories. |
| PATCH | `/api/crops/:id` | admin | Any crop field. `{ "isActive": false }` deactivates a crop. A new name or category is copied to its batches. |
| DELETE | `/api/crops/:id` | admin | 400 when a batch uses the crop. Deactivate it instead. |

### Batches

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| GET | `/api/batches` | public | Open batches only. Query: `search` (title or crop name), `category`, `district`, `sort` (`price-asc`, `price-desc`, `harvest-asc`), `page`. Always 9 per page. Returns `{ success, message, batches, total, page, totalPages }`. |
| GET | `/api/batches/:id` | public | One batch in any status. |
| GET | `/api/batches/my` | operator | Batches of the logged-in operator. |
| POST | `/api/batches` | verified operator | Crop must exist and be active, harvest date in the future, kg and taka values are whole numbers. `availableKg` starts equal to `totalKg`. The owner is taken from the token. |
| PATCH | `/api/batches/:id` | verified operator, owner | Only open batches. `totalKg` cannot go below the kg already sold. The crop cannot be changed. |
| DELETE | `/api/batches/:id` | verified operator, owner | 400 when the batch has paid orders. |
| PATCH | `/api/batches/:id/status` | verified operator, owner | Body `{ status }`. Allowed: open to dispatched, open to cancelled, dispatched to delivered. Anything else is 400. |
| GET | `/api/batches/:id/orders` | operator, owner | Paid orders of the batch. |

When a batch is dispatched or delivered, its paid orders get the same status.
When a batch is cancelled, its confirmed orders become `cancelled` with `paymentStatus: refund_pending`.
The system only records that a refund is waiting. It does not send money back.

### Orders

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| POST | `/api/orders` | logged in | Body: `batchId`, `quantityKg`, `buyerPhone`, `deliveryAddress`, `deliveryDistrict`. The batch must be open and not yet harvested, and the quantity a whole number between `minOrderKg` and `availableKg`. The server calculates `totalAmount = quantityKg * pricePerKg + deliveryCharge` and ignores any total from the client. The order is saved as `pending` / `unpaid`. Stock is not changed here. |
| GET | `/api/orders/my` | logged in | Orders of the logged-in buyer, newest first. |

### Admin and statistics

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| GET | `/api/admin/users` | admin | Every account. |
| PATCH | `/api/admin/users/:id/verify` | admin | Body `{ "isVerified": true }` (or `false` to take it back). Only operator accounts. |
| GET | `/api/admin/batches` | admin | Batches of every operator in every status. |
| GET | `/api/admin/stats` | admin | `totalUsers`, `totalOperators`, `pendingOperators`, `totalBatches`, `totalRevenue`, `revenueByCategory` (all six categories). |
| GET | `/api/operator/stats` | operator | `totalBatches`, `openBatches`, `kgSold`, `revenue` of the logged-in operator. |

The statistics are calculated by MongoDB aggregation pipelines (`$match`, `$group`, `$sum`) in `modules/stats/stats.service.ts`.
Revenue and kg sold count only orders with `paymentStatus: paid`.

Payment routes (SSLCommerz) and AI routes (Gemini) are added in the next phases.

## Seed data

```bash
npm run seed
```

Creates demo accounts, 10 crops, 14 batches (open, sold out, dispatched, delivered and cancelled) and 10 orders with payment records.
The script can be run again at any time: records that already exist are skipped, so nothing is duplicated or overwritten.
Accounts are created through BetterAuth, so passwords are stored hashed.

| Role | Email | Notes |
| --- | --- | --- |
| admin | `admin@krishihaat.com` | the only way to get an admin account is this script |
| operator | `karim@krishihaat.com` | verified, Barendra Harvest Group |
| operator | `salma@krishihaat.com` | verified, Meghna Agro and Fisheries |
| operator | `jahid@krishihaat.com` | **not verified** (cannot create batches until the admin verifies the account) |
| user | `nusrat@krishihaat.com` | buyer with orders |
| user | `tanvir@krishihaat.com` | buyer with orders |

Development password for all six accounts: `KrishiHaat123`

This password is for local demo data only. Set `SEED_PASSWORD` in `.env` to use another one.
With `NODE_ENV=production` the script refuses to run without `SEED_PASSWORD`, so a deployed database never gets the development password.
The seeded orders and payments are demo records (transaction IDs start with `SEED-`), no real payment was made for them.

## Tests

```bash
npm test          # vitest + supertest against an in-memory MongoDB (no real database needed)
```

238 tests in 10 files:

| File | Covers |
| --- | --- |
| `models.test.ts` | the five schemas: required fields, defaults, enums, unique indexes |
| `auth.test.ts` | registration, login, JWT endpoint |
| `middleware.test.ts` | 401 / 403 behaviour of every auth middleware |
| `crop.test.ts` | public list, admin-only create / edit / delete, duplicate names, delete restriction, deactivation |
| `batch.test.ts` | who can create, validation, ownership, edit and delete rules, all 16 status changes, cancellation and `refund_pending` |
| `batch-listing.test.ts` | search, category and district filters, three sorts, exactly 9 per page |
| `order.test.ts` | quantity rules, server-side total, fake totals ignored, stock unchanged, my orders |
| `admin.test.ts` | user list, operator verification, admin batch list, access rules |
| `stats.test.ts` | operator and admin numbers checked against hand-calculated values |
| `seed.test.ts` | seed creates the expected data, a second run changes nothing |
