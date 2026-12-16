import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import app from '../src/app';
import { Batch } from '../src/modules/batch/batch.model';
import { Crop } from '../src/modules/crop/crop.model';
import { User } from '../src/modules/user/user.model';
import {
  adminAccount,
  batchPayload,
  bearer,
  closeTestDB,
  connectTestDB,
  createAccount,
  cropPayload,
  secondOperator,
  unverifiedOperator,
  validBuyer,
  validOperator,
} from './helpers';

let adminToken = '';
let karimToken = ''; // verified operator
let salmaToken = ''; // verified operator
let jahidToken = ''; // operator waiting for verification
let buyerToken = '';

let jahidId = '';
let buyerId = '';
let mangoId = '';

const UNKNOWN_ID = '64b7f0f0f0f0f0f0f0f0f0f0';

const verify = (token: string, userId: string, body: Record<string, unknown> = { isVerified: true }) => {
  return request(app).patch(`/api/admin/users/${userId}/verify`).set(bearer(token)).send(body);
};

beforeAll(async () => {
  await connectTestDB();

  adminToken = await createAccount(adminAccount, { role: 'admin' });
  karimToken = await createAccount(validOperator, { isVerified: true });
  salmaToken = await createAccount(secondOperator, { isVerified: true });
  jahidToken = await createAccount(unverifiedOperator);
  buyerToken = await createAccount(validBuyer);

  jahidId = (await User.findOne({ email: unverifiedOperator.email }).orFail())._id.toString();
  buyerId = (await User.findOne({ email: validBuyer.email }).orFail())._id.toString();

  const mango = await Crop.create(cropPayload());
  mangoId = mango._id.toString();
});

afterAll(async () => {
  await closeTestDB();
});

describe('GET /api/admin/users', () => {
  it('401 without a token', async () => {
    const response = await request(app).get('/api/admin/users');

    expect(response.status).toBe(401);
  });

  it('403 for a buyer and for operators', async () => {
    for (const token of [buyerToken, karimToken, jahidToken]) {
      const response = await request(app).get('/api/admin/users').set(bearer(token));

      expect(response.status).toBe(403);
      expect(response.body.data).toBeUndefined();
    }
  });

  it('a role sent by the browser does not make someone an admin', async () => {
    const response = await request(app)
      .get('/api/admin/users?role=admin')
      .set(bearer(buyerToken))
      .set('x-user-role', 'admin')
      .send({ role: 'admin' });

    expect(response.status).toBe(403);
  });

  it('the admin gets every account, without passwords', async () => {
    const response = await request(app).get('/api/admin/users').set(bearer(adminToken));
    const emails = response.body.data.map((user: { email: string }) => user.email);

    expect(response.status).toBe(200);
    expect(emails).toHaveLength(5);
    expect(emails).toEqual(
      expect.arrayContaining([
        adminAccount.email,
        validOperator.email,
        secondOperator.email,
        unverifiedOperator.email,
        validBuyer.email,
      ]),
    );
    expect(JSON.stringify(response.body)).not.toContain('password');
  });
});

describe('PATCH /api/admin/users/:id/verify', () => {
  it('401 without a token', async () => {
    const response = await request(app).patch(`/api/admin/users/${jahidId}/verify`).send({ isVerified: true });

    expect(response.status).toBe(401);
  });

  it('403 for a buyer, for another operator and for the operator themself', async () => {
    for (const token of [buyerToken, karimToken, jahidToken]) {
      const response = await verify(token, jahidId);

      expect(response.status).toBe(403);
    }

    const jahid = await User.findById(jahidId).orFail();
    expect(jahid.isVerified).toBe(false);
  });

  it('400 when isVerified is missing or not a boolean', async () => {
    const missing = await verify(adminToken, jahidId, {});
    const text = await verify(adminToken, jahidId, { isVerified: 'yes' });

    expect(missing.status).toBe(400);
    expect(text.status).toBe(400);
  });

  it('404 for an unknown user and 400 for a broken ID', async () => {
    const unknown = await verify(adminToken, UNKNOWN_ID);
    const broken = await verify(adminToken, 'abc');

    expect(unknown.status).toBe(404);
    expect(broken.status).toBe(400);
  });

  it('400 for an account that is not an operator', async () => {
    const response = await verify(adminToken, buyerId);

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Only operator accounts can be verified');
  });

  it('the unverified operator cannot create a batch before verification', async () => {
    const response = await request(app).post('/api/batches').set(bearer(jahidToken)).send(batchPayload(mangoId));

    expect(response.status).toBe(403);
  });

  it('the admin verifies the operator, and only isVerified changes', async () => {
    const response = await verify(adminToken, jahidId, { isVerified: true, role: 'admin', email: 'x@example.com' });

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Operator verified');
    expect(response.body.data).toMatchObject({
      isVerified: true,
      role: 'operator',
      email: unverifiedOperator.email,
    });
  });

  it('the verified operator can now create a batch with the same login', async () => {
    const response = await request(app)
      .post('/api/batches')
      .set(bearer(jahidToken))
      .send(batchPayload(mangoId, { title: 'First batch of Jahid' }));

    expect(response.status).toBe(201);
    expect(response.body.data.operatorEmail).toBe(unverifiedOperator.email);
  });

  it('the admin can take the verification back, which blocks the operator again', async () => {
    const response = await verify(adminToken, jahidId, { isVerified: false });
    const createAgain = await request(app)
      .post('/api/batches')
      .set(bearer(jahidToken))
      .send(batchPayload(mangoId, { title: 'Second batch of Jahid' }));

    expect(response.status).toBe(200);
    expect(response.body.message).toBe('Operator verification removed');
    expect(createAgain.status).toBe(403);
  });
});

describe('GET /api/admin/batches', () => {
  beforeAll(async () => {
    await request(app)
      .post('/api/batches')
      .set(bearer(karimToken))
      .send(batchPayload(mangoId, { title: 'Open batch of Karim' }));
    await request(app)
      .post('/api/batches')
      .set(bearer(salmaToken))
      .send(batchPayload(mangoId, { title: 'Cancelled batch of Salma' }));
    await Batch.updateOne({ title: 'Cancelled batch of Salma' }, { status: 'cancelled' });
  });

  it('401 without a token, 403 for a buyer and an operator', async () => {
    const noToken = await request(app).get('/api/admin/batches');
    const asBuyer = await request(app).get('/api/admin/batches').set(bearer(buyerToken));
    const asOperator = await request(app).get('/api/admin/batches').set(bearer(karimToken));

    expect(noToken.status).toBe(401);
    expect(asBuyer.status).toBe(403);
    expect(asOperator.status).toBe(403);
  });

  it('the admin sees the batches of every operator in every status', async () => {
    const response = await request(app).get('/api/admin/batches').set(bearer(adminToken));
    const titles = response.body.data.map((batch: { title: string }) => batch.title);

    expect(response.status).toBe(200);
    expect(titles).toHaveLength(3);
    expect(titles).toEqual(
      expect.arrayContaining(['First batch of Jahid', 'Open batch of Karim', 'Cancelled batch of Salma']),
    );
  });
});
