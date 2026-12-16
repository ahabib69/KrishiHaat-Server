# KrishiHaat Server

Express + MongoDB API for **KrishiHaat**, a farm-to-home harvest pre-order platform.

> Assignment ID: Assignment-10_CAT_0008. The complete README (payment flow, AI, deployment, live links) is written in Phase 8.

## Tech

Node.js, Express 5, TypeScript, MongoDB, Mongoose, Zod, BetterAuth, JSON Web Token, SSLCommerz (sandbox, BDT), Google Gemini API.

## Run locally

```bash
npm install
cp .env.example .env         # fill in MONGODB_URI, BETTER_AUTH_SECRET and JWT_SECRET (required)
npm run dev                  # http://localhost:5000
```

Ordering also needs `SSLC_STORE_ID` and `SSLC_STORE_PASSWD` (see [Payments](#payments-sslcommerz)),
and the Harvest Assistant needs `GEMINI_API_KEY` (see [Harvest Assistant](#harvest-assistant-gemini)).
Everything else works without them.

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
tests/              vitest + supertest tests (run on a temporary in-memory MongoDB,
                    SSLCommerz is replaced by tests/fakeSslcommerz.ts,
                    Gemini is replaced by tests/fakeGemini.ts)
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
| POST | `/api/orders` | logged in | Starts a payment. Body: `batchId`, `quantityKg`, `buyerPhone`, `deliveryAddress`, `deliveryDistrict`. The batch must be open and not yet harvested, and the quantity a whole number between `minOrderKg` and `availableKg`. The server calculates `totalAmount = quantityKg * pricePerKg + deliveryCharge` and ignores any total from the client. The order is saved as `pending` / `unpaid` with a new unique `tranId`, then an SSLCommerz payment session is opened for that total. Returns `data: { order, gatewayUrl }`, and the frontend sends the buyer to `gatewayUrl`. Stock is not changed here. |
| GET | `/api/orders/my` | logged in | Orders of the logged-in buyer, newest first. |
| GET | `/api/orders/my/:tranId` | logged in | One order of the logged-in buyer by transaction ID. 404 for an order of anybody else. Used by the payment result pages. |

### Payments (SSLCommerz)

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| POST | `/api/payments/success` | SSLCommerz | The buyer's browser arrives here after paying. The payment is checked with SSLCommerz before anything changes. Redirects to `<CLIENT_URL>/payment/success?tranId=...`, or to `/payment/fail` when the payment could not be verified. |
| POST | `/api/payments/fail` | SSLCommerz | A still unpaid order becomes `failed`, a `FAILED` payment record is saved. Redirects to `/payment/fail`. |
| POST | `/api/payments/cancel` | SSLCommerz | A still unpaid order becomes `cancelled`, a `CANCELLED` payment record is saved. Redirects to `/payment/cancel`. |
| POST | `/api/payments/ipn` | SSLCommerz | The same success report, sent from the SSLCommerz server to ours. Confirms the order even if the buyer closed the browser. Answers 200 JSON, no redirect. |
| GET | `/api/payments/my` | logged in | Payment records of the logged-in buyer, newest first. |
| GET | `/api/admin/payments` | admin | Every payment record, newest first. |

**How a payment works**

1. `POST /api/orders` checks the batch and the quantity, calculates the total, saves the order as `pending` / `unpaid`
   and asks SSLCommerz for a payment page (`GatewayPageURL`). The buyer pays there, on the SSLCommerz site.
2. SSLCommerz sends the buyer back to `/api/payments/success` with a `tran_id` and a `val_id`.
   Nothing in that request is trusted. The server asks the SSLCommerz validation API about the `val_id` and
   continues only when the answer says `VALID` (or `VALIDATED`), has the same `tran_id`, the currency is `BDT`
   and the amount equals the order total saved in step 1.
3. A `VALID` record is saved in `payments`. `payments.tranId` has a unique index, so when the same callback arrives
   twice (browser + IPN, a reload, a double click) only the first one gets past this step. This makes the callbacks idempotent.
4. The stock is reduced with one atomic query:
   `Batch.findOneAndUpdate({ _id, status: 'open', availableKg: { $gte: quantityKg } }, { $inc: { availableKg: -quantityKg } })`.
   MongoDB checks and reduces the stock in a single step, so two buyers paying at the same moment can never both get the last kg.
5. If the query returned the batch, the order becomes `confirmed` / `paid`.
   If it returned `null` (sold out in the meantime, or the batch is no longer open) the order becomes
   `cancelled` / `refund_pending`. The money was received, so the payment record stays `VALID`.
   The system only records that a refund is waiting. It does not send money back.

**Rules worth knowing**

- The fail and cancel callbacks cannot be checked with SSLCommerz, so they are only allowed to close an order that is
  still `pending` / `unpaid`. They can never touch a paid order. A verified success that arrives after a fail or cancel
  still confirms the order and replaces the `FAILED` / `CANCELLED` record.
- The result pages (`/payment/success` and the others) read the order from `GET /api/orders/my/:tranId`.
  Opening `/payment/success?tranId=...` by hand therefore shows the real state, not a fake success.
- One order has one `tranId` and one payment page. A buyer who leaves the payment page places a new order.
- When SSLCommerz cannot be reached or refuses the session, the buyer gets a 502 and the order is saved as `failed`.
  When the store ID or password is missing, `POST /api/orders` answers 503 and saves nothing.
- The store ID and password are only ever sent to SSLCommerz. They are not in any response or log line.
- The callback URLs are built from `SERVER_URL`. With `NODE_ENV=production` the server refuses to start a payment
  when `SERVER_URL` is still a localhost address, because SSLCommerz could never call it back.
- The buyer is sent back to the **first** address in `CLIENT_URL`, so the real frontend must be first in that list.
- No MongoDB transaction is used. If the server stops exactly between step 3 and step 5, a `VALID` payment exists for an
  order that is still `unpaid`. It is visible in the admin payment list and has to be fixed by hand.

**Set up the sandbox**

1. Create a free sandbox store at <https://developer.sslcommerz.com/registration/>. The store ID and password arrive by email.
2. Put them in `.env`:

   ```
   SSLC_STORE_ID=your_store_id
   SSLC_STORE_PASSWD=your_store_password
   SSLC_IS_LIVE=false
   SERVER_URL=http://localhost:5000
   ```

3. Restart the server, log in as a buyer, order from an open batch and pay with one of the sandbox test cards
   or the test mobile banking option shown on the SSLCommerz page.

On a local machine the success, fail and cancel pages work, because the buyer's own browser carries them to `localhost`.
The IPN call comes from the SSLCommerz server, so it only arrives when `SERVER_URL` is a public address (the deployed server).

> **Not verified yet:** no real sandbox payment has been made. There are no sandbox credentials in this project yet,
> and the environment the project was built in cannot reach `sandbox.sslcommerz.com`.
> The whole flow is covered by automated tests against a stand-in for SSLCommerz (`tests/fakeSslcommerz.ts`)
> that follows the documented request and response fields. One real sandbox payment for each result
> (success, fail, cancel) still has to be made before this part counts as finished.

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

### Harvest Assistant (Gemini)

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| POST | `/api/ai/chat` | logged in | Asks the Harvest Assistant one question. Body: `message` (1 to 1000 characters) and optional `history`. Returns `data: { reply, batches }`. |

Request and response:

```jsonc
// POST /api/ai/chat
{
  "message": "Which mango batches are open now?",
  "history": [
    { "role": "user", "text": "Hello" },
    { "role": "model", "text": "Hello! Ask me about crops or open batches." }
  ]
}

// 200
{
  "success": true,
  "message": "Harvest Assistant answered",
  "data": {
    "reply": "Himsagar Mango - Late June Garden Pick costs 95 taka per kg ...",
    "batches": [{ "_id": "...", "title": "Himsagar Mango - Late June Garden Pick", "pricePerKg": 95, "availableKg": 600, "...": "..." }]
  }
}
```

**How an answer is made**

1. The browser never talks to Google. It sends the question to this server, which holds `GEMINI_API_KEY`.
   The key goes to Gemini in the `x-goog-api-key` header and is not in any response or log line.
2. For every question the server reads MongoDB again (`modules/ai/ai.service.ts`):
   - batches with `status: 'open'` and a harvest date still ahead - the same rule the order API uses -
     with title, crop, category, district, farm, harvest date, price, stock, minimum order and delivery charge
   - the active crops with category, season and description
3. These lines are added to the fixed rules in `modules/ai/ai.constant.ts` and sent as the system instruction.
   The rules tell the assistant that this data is the only source for batches, prices, stock, dates, districts and farms,
   that it must never invent or estimate them, and that general farming advice must be marked as general guidance.
4. `batches` in the response holds up to 3 real batch records from MongoDB whose exact title is in the answer.
   The chat page shows them as "Live from KrishiHaat" cards, so the price and stock on a card always come from
   the database. A batch the AI made up is not in MongoDB and can never get a card.

**Rules worth knowing**

- The server keeps no chat history. The chat page sends the earlier questions and answers of the open tab as
  `history` (at most 12 messages, in turn, starting with a question). No sixth collection is used.
- At most 50 open batches are sent, the ones with the nearest harvest date. Emails, orders, payments and accounts are never sent.
- Anything else in the body (a system instruction, a model name, batch data) is dropped by the Zod schema.
- Gemini's Markdown symbols (`**bold**`, `#` headings, `* ` list marks) are removed because the chat shows plain text.
- An AI can still write a wrong sentence. The data, the rules and the cards lower that risk, they cannot remove it.
  The chat page says so under the input.

**Errors** - the message is always written by this server, Google's wording is never passed on:

| Status | When | Message |
| --- | --- | --- |
| 400 | empty or too long question, wrong `history` | `Validation failed` with `errorSources` |
| 401 | no token, wrong token, deleted account | from `verifyToken` |
| 429 | Gemini answered 429 (quota used up) | "The Harvest Assistant has answered too many questions for now. Please wait a few minutes and try again." |
| 503 | `GEMINI_API_KEY` is missing, or Gemini refused the key or the model (400, 401, 403, 404) | "The Harvest Assistant is not available right now. Please try again later." |
| 502 | Gemini answered 5xx, could not be reached, took longer than 20 seconds, or sent no text | "The Harvest Assistant could not answer just now. Please try again." |
| 200 | Gemini blocked the question (safety) | a polite sentence that the assistant cannot help with that |

The real reason of a 503 or 502 is written to the server log (without the key).

**Set up Gemini**

1. Create a free API key at <https://aistudio.google.com/apikey>.
2. Put it in `.env` and restart the server:

   ```
   GEMINI_API_KEY=your_key
   GEMINI_MODEL=
   ```

   `GEMINI_MODEL` can stay empty. The default is `gemini-flash-latest`. Set it when Google renames its models.
3. The key belongs in this file and in the server's hosting dashboard only. Never put it in a client `.env` file.

> **Not verified yet:** no real Gemini answer has been received. There is no API key in this project yet.
> The endpoint is covered by automated tests against a stand-in for the Gemini API (`tests/fakeGemini.ts`)
> that follows the documented `generateContent` request and response. One real call was made with a made-up key:
> Google refused it and the server answered 503 as planned. With a real key, one question in the chat page
> still has to be asked before this part counts as finished. It also shows whether `gemini-flash-latest` is accepted.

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

397 tests in 14 files:

| File | Covers |
| --- | --- |
| `models.test.ts` | the five schemas: required fields, defaults, enums, unique indexes |
| `auth.test.ts` | registration, login, JWT endpoint |
| `middleware.test.ts` | 401 / 403 behaviour of every auth middleware |
| `crop.test.ts` | public list, admin-only create / edit / delete, duplicate names, delete restriction, deactivation |
| `batch.test.ts` | who can create, validation, ownership, edit and delete rules, all 16 status changes, cancellation and `refund_pending` |
| `batch-listing.test.ts` | search, category and district filters, three sorts, exactly 9 per page |
| `order.test.ts` | quantity rules, server-side total, fake totals ignored, stock unchanged, my orders |
| `payment-init.test.ts` | what is sent to SSLCommerz (total, BDT, callback URLs), unique `tranId`, missing credentials, localhost in production, gateway refusal, and one full journey each for success, fail and cancel |
| `payment-callback.test.ts` | verified success, callbacks that must change nothing (made-up `val_id`, lower amount, wrong currency, the payment of another order, SSLCommerz unreachable), repeated and simultaneous callbacks, twelve buyers paying for the last 100 kg at once, `refund_pending`, fail, cancel, IPN |
| `payment-history.test.ts` | own payments only, admin-only payment list, own order by `tranId` |
| `ai.test.ts` | who can ask, invalid requests, what is sent to Gemini, answers grounded in MongoDB (open batches, prices, stock, dates, districts, crops), no card for a made-up batch, missing key, quota, Gemini failures, timeouts, refusals, the key never in a response or log |
| `admin.test.ts` | user list, operator verification, admin batch list, access rules |
| `stats.test.ts` | operator and admin numbers checked against hand-calculated values |
| `seed.test.ts` | seed creates the expected data, a second run changes nothing |
