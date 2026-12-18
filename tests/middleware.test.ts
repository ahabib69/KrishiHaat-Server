import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import app from '../src/app';
import config from '../src/config';
import { verifyAdmin, verifyOperator, verifyToken, verifyUser } from '../src/middlewares/auth';
import globalErrorHandler from '../src/middlewares/globalErrorHandler';
import { User } from '../src/modules/user/user.model';
import {
  adminAccount,
  bearer,
  closeTestDB,
  connectTestDB,
  getAccessToken,
  login,
  register,
  validBuyer,
  validOperator,
} from './helpers';

// A tiny app with one route per middleware. The real feature routes arrive in Phase 3,
// but the middlewares they will use are tested here on their own.
const testApp = express();
const ok: express.RequestHandler = (req, res) => {
  res.json({ success: true, email: req.user?.email });
};

testApp.get('/private', verifyToken, ok);
testApp.get('/user-only', verifyToken, verifyUser, ok);
testApp.get('/operator-only', verifyToken, verifyOperator, ok);
testApp.post('/operator-only', verifyToken, verifyOperator, ok);
testApp.get('/admin-only', verifyToken, verifyAdmin, ok);
testApp.use(globalErrorHandler);

let userToken = '';
let operatorToken = '';
let adminToken = '';

beforeAll(async () => {
  await connectTestDB();
  await User.init();

  await register(validBuyer);
  await register(validOperator);
  await register(adminAccount);
  // Public sign-up creates a normal user; this test promotes it directly to exercise admin middleware.
  await User.updateOne({ email: adminAccount.email }, { role: 'admin' });

  userToken = await getAccessToken(await login(validBuyer.email, validBuyer.password));
  operatorToken = await getAccessToken(await login(validOperator.email, validOperator.password));
  adminToken = await getAccessToken(await login(adminAccount.email, adminAccount.password));
});

afterAll(async () => {
  await closeTestDB();
});

describe('verifyToken', () => {
  it('401 when the Authorization header is missing', async () => {
    const response = await request(testApp).get('/private');

    expect(response.status).toBe(401);
    expect(response.body.success).toBe(false);
  });

  it('401 when the header is not a Bearer token', async () => {
    const response = await request(testApp).get('/private').set('Authorization', userToken);

    expect(response.status).toBe(401);
  });

  it('401 for a made-up token', async () => {
    const response = await request(testApp).get('/private').set(bearer('abc.def.ghi'));

    expect(response.status).toBe(401);
  });

  it('401 for a token signed with a different secret', async () => {
    const forged = jwt.sign({ email: adminAccount.email, role: 'admin' }, 'some-other-secret');
    const response = await request(testApp).get('/admin-only').set(bearer(forged));

    expect(response.status).toBe(401);
  });

  it('401 for an expired token', async () => {
    const expired = jwt.sign({ email: validBuyer.email, role: 'user' }, config.jwtSecret, { expiresIn: -10 });
    const response = await request(testApp).get('/private').set(bearer(expired));

    expect(response.status).toBe(401);
  });

  it('401 for an unsigned token (alg none)', async () => {
    const unsigned = jwt.sign({ email: adminAccount.email, role: 'admin' }, '', { algorithm: 'none' });
    const response = await request(testApp).get('/admin-only').set(bearer(unsigned));

    expect(response.status).toBe(401);
  });

  it('401 when the account of the token was deleted', async () => {
    const ghost = jwt.sign({ email: 'deleted@example.com', role: 'user' }, config.jwtSecret);
    const response = await request(testApp).get('/private').set(bearer(ghost));

    expect(response.status).toBe(401);
  });

  it('200 with a valid token, and req.user comes from the database', async () => {
    const response = await request(testApp).get('/private').set(bearer(userToken));

    expect(response.status).toBe(200);
    expect(response.body.email).toBe(validBuyer.email);
  });
});

describe('role middlewares', () => {
  it('verifyUser: 200 for a buyer, 403 for operator and admin', async () => {
    expect((await request(testApp).get('/user-only').set(bearer(userToken))).status).toBe(200);
    expect((await request(testApp).get('/user-only').set(bearer(operatorToken))).status).toBe(403);
    expect((await request(testApp).get('/user-only').set(bearer(adminToken))).status).toBe(403);
  });

  it('verifyOperator: 200 for an operator, 403 for buyer and admin', async () => {
    expect((await request(testApp).get('/operator-only').set(bearer(operatorToken))).status).toBe(200);
    expect((await request(testApp).get('/operator-only').set(bearer(userToken))).status).toBe(403);
    expect((await request(testApp).get('/operator-only').set(bearer(adminToken))).status).toBe(403);
  });

  it('verifyAdmin: 200 for an admin, 403 for buyer and operator', async () => {
    expect((await request(testApp).get('/admin-only').set(bearer(adminToken))).status).toBe(200);
    expect((await request(testApp).get('/admin-only').set(bearer(userToken))).status).toBe(403);
    expect((await request(testApp).get('/admin-only').set(bearer(operatorToken))).status).toBe(403);
  });

  it('role routes answer 401 (not 403) when there is no token', async () => {
    expect((await request(testApp).get('/admin-only')).status).toBe(401);
    expect((await request(testApp).get('/operator-only')).status).toBe(401);
    expect((await request(testApp).get('/user-only')).status).toBe(401);
  });

  it('a role written inside the token is ignored: the database role decides', async () => {
    // Correctly signed token for the buyer, but claiming to be an admin
    const lyingToken = jwt.sign({ email: validBuyer.email, role: 'admin' }, config.jwtSecret);
    const response = await request(testApp).get('/admin-only').set(bearer(lyingToken));

    expect(response.status).toBe(403);
  });
});

describe('operator verification', () => {
  it('an unverified operator can read but gets 403 on a write request', async () => {
    const readResponse = await request(testApp).get('/operator-only').set(bearer(operatorToken));
    const writeResponse = await request(testApp).post('/operator-only').set(bearer(operatorToken));

    expect(readResponse.status).toBe(200);
    expect(writeResponse.status).toBe(403);
    expect(writeResponse.body.message).toMatch(/waiting for admin verification/i);
  });

  it('the same token works for writes right after the admin verifies the operator', async () => {
    await User.updateOne({ email: validOperator.email }, { isVerified: true });

    const response = await request(testApp).post('/operator-only').set(bearer(operatorToken));

    expect(response.status).toBe(200);
  });

  it('a demoted admin loses access immediately, even with an unexpired token', async () => {
    await User.updateOne({ email: adminAccount.email }, { role: 'user' });

    const response = await request(testApp).get('/admin-only').set(bearer(adminToken));

    expect(response.status).toBe(403);
  });
});

describe('security headers', () => {
  it('every answer has the helmet headers and does not name Express', async () => {
    const health = await request(app).get('/api/health');
    const missing = await request(app).get('/api/no-such-route');

    for (const response of [health, missing]) {
      expect(response.headers['x-powered-by']).toBeUndefined();
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(response.headers['strict-transport-security']).toContain('max-age=');
    }

    expect(health.status).toBe(200);
    expect(missing.status).toBe(404);
  });
});
