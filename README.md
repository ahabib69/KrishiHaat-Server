# KrishiHaat Server

Express + MongoDB API for **KrishiHaat**, a farm-to-home harvest pre-order platform.

> Assignment ID: Assignment-10_CAT_0008. The complete README (API list, seed data, credentials, deployment) is written in Phase 8.

## Tech

Node.js, Express 5, TypeScript, MongoDB, Mongoose, Zod.

## Run locally

```bash
npm install
cp .env.example .env         # then fill in MONGODB_URI and the other values
npm run dev                  # http://localhost:5000
```

No MongoDB Atlas cluster yet? `npm run db:local` starts a local MongoDB on port 27017
(use `MONGODB_URI=mongodb://127.0.0.1:27017/krishihaat?replicaSet=rs0`).

Other commands: `npm run typecheck`, `npm run build`, `npm start`.

## Structure

```
src/
  app.ts            express app: cors, json, routes, error handlers
  server.ts         connects MongoDB, then starts listening
  config/           environment variables and database connection
  routes/           mounts every module router under /api
  modules/          crop, batch, order, payment, ai, user, stats
  middlewares/      globalErrorHandler, notFound, validateRequest
  utils/            AppError, catchAsync, sendResponse
scripts/            local-db helper (seed script comes later)
```

Health check: `GET /api/health`
