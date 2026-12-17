import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import app from '../src/app';
import { BATCH_STATUSES } from '../src/modules/batch/batch.interface';
import { Batch } from '../src/modules/batch/batch.model';
import { Crop } from '../src/modules/crop/crop.model';
import { Order } from '../src/modules/order/order.model';
import { Payment } from '../src/modules/payment/payment.model';
import {
  adminAccount,
  batchPayload,
  bearer,
  closeTestDB,
  connectTestDB,
  createAccount,
  cropPayload,
  daysFromNow,
  saveOrder,
  secondOperator,
  unverifiedOperator,
  validBuyer,
  validOperator,
} from './helpers';

let adminToken = '';
let karimToken = ''; // verified operator, owner of most batches in this file
let salmaToken = ''; // another verified operator
let unverifiedToken = '';
let buyerToken = '';

let mangoId = '';
let inactiveCropId = '';

const UNKNOWN_ID = '64b7f0f0f0f0f0f0f0f0f0f0';

// Creates a batch through the API as Karim and returns it
const createBatch = async (changes: Record<string, unknown> = {}) => {
  const response = await request(app)
    .post('/api/batches')
    .set(bearer(karimToken))
    .send(batchPayload(mangoId, changes));

  return response.body.data;
};

beforeAll(async () => {
  await connectTestDB();

  adminToken = await createAccount(adminAccount, { role: 'admin' });
  karimToken = await createAccount(validOperator, { isVerified: true });
  salmaToken = await createAccount(secondOperator, { isVerified: true });
  unverifiedToken = await createAccount(unverifiedOperator);
  buyerToken = await createAccount(validBuyer);

  const mango = await Crop.create(cropPayload());
  const jackfruit = await Crop.create(cropPayload({ name: 'Jackfruit', isActive: false }));

  mangoId = mango._id.toString();
  inactiveCropId = jackfruit._id.toString();
});

afterAll(async () => {
  await closeTestDB();
});

describe('POST /api/batches - who can create', () => {
  it('401 without a token', async () => {
    const response = await request(app).post('/api/batches').send(batchPayload(mangoId));

    expect(response.status).toBe(401);
  });

  it('403 for a buyer and for an admin', async () => {
    const asBuyer = await request(app).post('/api/batches').set(bearer(buyerToken)).send(batchPayload(mangoId));
    const asAdmin = await request(app).post('/api/batches').set(bearer(adminToken)).send(batchPayload(mangoId));

    expect(asBuyer.status).toBe(403);
    expect(asAdmin.status).toBe(403);
  });

  it('403 for an operator who is not verified yet', async () => {
    const response = await request(app)
      .post('/api/batches')
      .set(bearer(unverifiedToken))
      .send(batchPayload(mangoId));

    expect(response.status).toBe(403);
    expect(response.body.message).toContain('waiting for admin verification');
    expect(await Batch.countDocuments()).toBe(0);
  });

  it('a verified operator creates a batch', async () => {
    const response = await request(app).post('/api/batches').set(bearer(karimToken)).send(batchPayload(mangoId));

    expect(response.status).toBe(201);
    expect(response.body.data).toMatchObject({
      title: 'Himsagar Mango - June Harvest',
      cropName: 'Himsagar Mango',
      category: 'Fruit',
      totalKg: 100,
      availableKg: 100,
      status: 'open',
      operatorEmail: validOperator.email,
      operatorName: validOperator.name,
      farmName: validOperator.farmName,
    });
  });

  it('owner, stock and status sent by the client are ignored', async () => {
    const batch = await createBatch({
      title: 'Batch with fake owner fields',
      operatorEmail: 'someone-else@example.com',
      operatorName: 'Someone Else',
      farmName: 'Fake Farm',
      availableKg: 5,
      status: 'delivered',
      cropName: 'Gold',
      category: 'Fish',
    });

    expect(batch).toMatchObject({
      operatorEmail: validOperator.email,
      operatorName: validOperator.name,
      farmName: validOperator.farmName,
      availableKg: 100,
      status: 'open',
      cropName: 'Himsagar Mango',
      category: 'Fruit',
    });
  });
});

describe('POST /api/batches - validation', () => {
  const send = (changes: Record<string, unknown>, cropId = mangoId) => {
    return request(app).post('/api/batches').set(bearer(karimToken)).send(batchPayload(cropId, changes));
  };

  it('404 for a crop that does not exist', async () => {
    const response = await send({}, UNKNOWN_ID);

    expect(response.status).toBe(404);
    expect(response.body.message).toBe('Crop not found');
  });

  it('400 for a crop ID that is not an ID', async () => {
    const response = await send({}, 'mango');

    expect(response.status).toBe(400);
    expect(response.body.errorSources[0].path).toBe('cropId');
  });

  it('400 for an inactive crop', async () => {
    const response = await send({}, inactiveCropId);

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('This crop is not active. Choose another crop.');
  });

  it('400 for a harvest date in the past', async () => {
    const response = await send({ harvestDate: daysFromNow(-1).toISOString() });

    expect(response.status).toBe(400);
    expect(response.body.errorSources[0]).toEqual({
      path: 'harvestDate',
      message: 'Harvest date must be in the future',
    });
  });

  it('400 for a harvest date that is not a date', async () => {
    const response = await send({ harvestDate: 'next friday' });

    expect(response.status).toBe(400);
    expect(response.body.errorSources[0].message).toBe('Enter a valid harvest date');
  });

  it('accepts a plain date from a date input (YYYY-MM-DD)', async () => {
    const response = await send({ title: 'Date input batch', harvestDate: daysFromNow(10).toISOString().slice(0, 10) });

    expect(response.status).toBe(201);
  });

  it.each([
    ['totalKg', 0],
    ['totalKg', -50],
    ['totalKg', 10.5],
    ['totalKg', '100'],
    ['pricePerKg', 0],
    ['pricePerKg', -10],
    ['minOrderKg', 0],
    ['deliveryCharge', -1],
  ])('400 when %s is %s', async (field, value) => {
    const response = await send({ [field]: value });

    expect(response.status).toBe(400);
    expect(response.body.errorSources[0].path).toBe(field);
  });

  it('400 when the minimum order is more than the total', async () => {
    const response = await send({ totalKg: 50, minOrderKg: 60 });

    expect(response.status).toBe(400);
    expect(response.body.errorSources[0].message).toBe('Minimum order cannot be more than the total kg');
  });

  it('400 for a district outside Bangladesh and for a bad image URL', async () => {
    const badDistrict = await send({ district: 'Kolkata' });
    const badImage = await send({ image: 'not-a-url' });

    expect(badDistrict.status).toBe(400);
    expect(badImage.status).toBe(400);
  });

  it('400 with every missing field listed when the body is empty', async () => {
    const response = await request(app).post('/api/batches').set(bearer(karimToken)).send({});
    const paths = response.body.errorSources.map((source: { path: string }) => source.path);

    expect(response.status).toBe(400);
    expect(paths).toEqual(expect.arrayContaining(['cropId', 'title', 'harvestDate', 'totalKg', 'pricePerKg']));
  });
});

describe('GET /api/batches/:id and GET /api/batches/my', () => {
  it('anyone can read one batch', async () => {
    const batch = await createBatch({ title: 'Public detail batch' });

    const response = await request(app).get(`/api/batches/${batch._id}`);

    expect(response.status).toBe(200);
    expect(response.body.data.title).toBe('Public detail batch');
  });

  it("the public batch answer does not contain the operator's email, for a visitor or a buyer", async () => {
    const batch = await createBatch({ title: 'Batch without a public email' });

    const asVisitor = await request(app).get(`/api/batches/${batch._id}`);
    const asBuyer = await request(app).get(`/api/batches/${batch._id}`).set(bearer(buyerToken));

    for (const response of [asVisitor, asBuyer]) {
      expect(response.status).toBe(200);
      expect(response.body.data).not.toHaveProperty('operatorEmail');
      expect(JSON.stringify(response.body)).not.toContain(validOperator.email);
      // What a buyer needs to trust the batch is still there
      expect(response.body.data).toMatchObject({ operatorName: validOperator.name, farmName: validOperator.farmName });
    }
  });

  it('404 for an unknown batch and 400 for a broken ID', async () => {
    const unknown = await request(app).get(`/api/batches/${UNKNOWN_ID}`);
    const broken = await request(app).get('/api/batches/123');

    expect(unknown.status).toBe(404);
    expect(broken.status).toBe(400);
  });

  it('an operator only gets their own batches from /my', async () => {
    await request(app)
      .post('/api/batches')
      .set(bearer(salmaToken))
      .send(batchPayload(mangoId, { title: 'Batch of Salma' }));

    const mine = await request(app).get('/api/batches/my').set(bearer(salmaToken));
    const asBuyer = await request(app).get('/api/batches/my').set(bearer(buyerToken));

    expect(mine.status).toBe(200);
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0].operatorEmail).toBe(secondOperator.email);
    expect(asBuyer.status).toBe(403);
  });
});

describe('PATCH /api/batches/:id', () => {
  it('the owner edits an open batch', async () => {
    const batch = await createBatch();

    const response = await request(app)
      .patch(`/api/batches/${batch._id}`)
      .set(bearer(karimToken))
      .send({ title: 'Himsagar Mango - New Title', pricePerKg: 120 });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ title: 'Himsagar Mango - New Title', pricePerKg: 120, totalKg: 100 });
  });

  it('403 for another operator, a buyer, an admin and an unverified operator', async () => {
    const batch = await createBatch();
    const tokens = [salmaToken, buyerToken, adminToken, unverifiedToken];

    for (const token of tokens) {
      const response = await request(app)
        .patch(`/api/batches/${batch._id}`)
        .set(bearer(token))
        .send({ pricePerKg: 1 });

      expect(response.status).toBe(403);
    }

    const unchanged = await Batch.findById(batch._id).orFail();
    expect(unchanged.pricePerKg).toBe(110);
  });

  it('owner, stock, status and crop cannot be changed through an edit', async () => {
    const batch = await createBatch();

    const response = await request(app).patch(`/api/batches/${batch._id}`).set(bearer(karimToken)).send({
      title: 'Edited with extra fields',
      operatorEmail: secondOperator.email,
      availableKg: 9999,
      status: 'delivered',
      cropId: inactiveCropId,
    });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      title: 'Edited with extra fields',
      operatorEmail: validOperator.email,
      availableKg: 100,
      status: 'open',
      cropId: mangoId,
    });
  });

  it('raising the total adds the same kg to the available stock', async () => {
    const batch = await createBatch();
    await saveOrder(batch._id, validBuyer.email, 30);

    const response = await request(app)
      .patch(`/api/batches/${batch._id}`)
      .set(bearer(karimToken))
      .send({ totalKg: 150 });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ totalKg: 150, availableKg: 120 });
  });

  it('400 when the total goes below the kg already sold', async () => {
    const batch = await createBatch();
    await saveOrder(batch._id, validBuyer.email, 30);

    const response = await request(app)
      .patch(`/api/batches/${batch._id}`)
      .set(bearer(karimToken))
      .send({ totalKg: 29, minOrderKg: 5 });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Total kg cannot be less than the 30 kg already sold');

    const unchanged = await Batch.findById(batch._id).orFail();
    expect(unchanged).toMatchObject({ totalKg: 100, availableKg: 70 });
  });

  it('the total can go down to exactly the sold kg', async () => {
    const batch = await createBatch();
    await saveOrder(batch._id, validBuyer.email, 30);

    const response = await request(app)
      .patch(`/api/batches/${batch._id}`)
      .set(bearer(karimToken))
      .send({ totalKg: 30 });

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ totalKg: 30, availableKg: 0 });
  });

  it('400 when the minimum order ends up above the total', async () => {
    const batch = await createBatch();

    const response = await request(app)
      .patch(`/api/batches/${batch._id}`)
      .set(bearer(karimToken))
      .send({ minOrderKg: 101 });

    expect(response.status).toBe(400);
  });

  it('400 for a past harvest date and for an empty body', async () => {
    const batch = await createBatch();

    const pastDate = await request(app)
      .patch(`/api/batches/${batch._id}`)
      .set(bearer(karimToken))
      .send({ harvestDate: daysFromNow(-5).toISOString() });
    const emptyBody = await request(app).patch(`/api/batches/${batch._id}`).set(bearer(karimToken)).send({});

    expect(pastDate.status).toBe(400);
    expect(emptyBody.status).toBe(400);
  });

  it.each(['dispatched', 'delivered', 'cancelled'])('400 when the batch is %s', async (status) => {
    const batch = await createBatch();
    await Batch.updateOne({ _id: batch._id }, { status });

    const response = await request(app)
      .patch(`/api/batches/${batch._id}`)
      .set(bearer(karimToken))
      .send({ pricePerKg: 200 });

    expect(response.status).toBe(400);
    expect(response.body.message).toContain('Only open batches can be edited');
  });

  it('404 for an unknown batch', async () => {
    const response = await request(app)
      .patch(`/api/batches/${UNKNOWN_ID}`)
      .set(bearer(karimToken))
      .send({ pricePerKg: 200 });

    expect(response.status).toBe(404);
  });
});

describe('DELETE /api/batches/:id', () => {
  it('403 for another operator, and the batch stays', async () => {
    const batch = await createBatch();

    const response = await request(app).delete(`/api/batches/${batch._id}`).set(bearer(salmaToken));

    expect(response.status).toBe(403);
    expect(await Batch.exists({ _id: batch._id })).not.toBeNull();
  });

  it('403 for a buyer and an admin', async () => {
    const batch = await createBatch();

    const asBuyer = await request(app).delete(`/api/batches/${batch._id}`).set(bearer(buyerToken));
    const asAdmin = await request(app).delete(`/api/batches/${batch._id}`).set(bearer(adminToken));

    expect(asBuyer.status).toBe(403);
    expect(asAdmin.status).toBe(403);
  });

  it('400 when the batch has a confirmed order', async () => {
    const batch = await createBatch();
    await saveOrder(batch._id, validBuyer.email, 20);

    const response = await request(app).delete(`/api/batches/${batch._id}`).set(bearer(karimToken));

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('This batch has confirmed orders and cannot be deleted');
    expect(await Batch.exists({ _id: batch._id })).not.toBeNull();
  });

  it('400 when a paid order is waiting for a refund', async () => {
    const batch = await createBatch();
    const order = await saveOrder(batch._id, validBuyer.email, 20);
    await Order.updateOne({ _id: order._id }, { status: 'cancelled', paymentStatus: 'refund_pending' });

    const response = await request(app).delete(`/api/batches/${batch._id}`).set(bearer(karimToken));

    expect(response.status).toBe(400);
  });

  it('the owner deletes a batch that has no paid orders', async () => {
    const batch = await createBatch();
    await saveOrder(batch._id, validBuyer.email, 20, false); // an unpaid attempt does not block

    const response = await request(app).delete(`/api/batches/${batch._id}`).set(bearer(karimToken));

    expect(response.status).toBe(200);
    expect(await Batch.exists({ _id: batch._id })).toBeNull();
  });

  it('404 for an unknown batch', async () => {
    const response = await request(app).delete(`/api/batches/${UNKNOWN_ID}`).set(bearer(karimToken));

    expect(response.status).toBe(404);
  });
});

describe('PATCH /api/batches/:id/status', () => {
  const ALLOWED = ['open -> dispatched', 'open -> cancelled', 'dispatched -> delivered'];

  // All 16 combinations of the four statuses
  const allChanges = BATCH_STATUSES.flatMap((from) => BATCH_STATUSES.map((to) => ({ from, to })));

  it.each(allChanges)('$from -> $to', async ({ from, to }) => {
    const batch = await createBatch();
    await Batch.updateOne({ _id: batch._id }, { status: from });

    const response = await request(app)
      .patch(`/api/batches/${batch._id}/status`)
      .set(bearer(karimToken))
      .send({ status: to });
    const saved = await Batch.findById(batch._id).orFail();

    if (ALLOWED.includes(`${from} -> ${to}`)) {
      expect(response.status).toBe(200);
      expect(saved.status).toBe(to);
    } else {
      expect(response.status).toBe(400);
      expect(response.body.message).toBe(`A batch cannot go from ${from} to ${to}`);
      expect(saved.status).toBe(from);
    }
  });

  it('400 for a status that does not exist or is missing', async () => {
    const batch = await createBatch();

    const unknown = await request(app)
      .patch(`/api/batches/${batch._id}/status`)
      .set(bearer(karimToken))
      .send({ status: 'sold' });
    const missing = await request(app).patch(`/api/batches/${batch._id}/status`).set(bearer(karimToken)).send({});

    expect(unknown.status).toBe(400);
    expect(missing.status).toBe(400);
  });

  it('403 for another operator, a buyer, an admin and an unverified operator', async () => {
    const batch = await createBatch();
    const tokens = [salmaToken, buyerToken, adminToken, unverifiedToken];

    for (const token of tokens) {
      const response = await request(app)
        .patch(`/api/batches/${batch._id}/status`)
        .set(bearer(token))
        .send({ status: 'cancelled' });

      expect(response.status).toBe(403);
    }

    const unchanged = await Batch.findById(batch._id).orFail();
    expect(unchanged.status).toBe('open');
  });

  it('dispatching and delivering a batch moves its paid orders along', async () => {
    const batch = await createBatch();
    const paidOrder = await saveOrder(batch._id, validBuyer.email, 20);
    const unpaidOrder = await saveOrder(batch._id, validBuyer.email, 10, false);

    await request(app).patch(`/api/batches/${batch._id}/status`).set(bearer(karimToken)).send({ status: 'dispatched' });

    expect((await Order.findById(paidOrder._id).orFail()).status).toBe('dispatched');
    expect((await Order.findById(unpaidOrder._id).orFail()).status).toBe('pending');

    await request(app).patch(`/api/batches/${batch._id}/status`).set(bearer(karimToken)).send({ status: 'delivered' });

    const delivered = await Order.findById(paidOrder._id).orFail();
    expect(delivered).toMatchObject({ status: 'delivered', paymentStatus: 'paid' });
  });

  it('cancelling a batch marks its confirmed orders as cancelled + refund_pending', async () => {
    const batch = await createBatch();
    const otherBatch = await createBatch({ title: 'A batch that is not cancelled' });

    const firstPaid = await saveOrder(batch._id, validBuyer.email, 20);
    const secondPaid = await saveOrder(batch._id, 'sadia@example.com', 30);
    const unpaid = await saveOrder(batch._id, validBuyer.email, 10, false);
    const orderOfOtherBatch = await saveOrder(otherBatch._id, validBuyer.email, 10);

    const response = await request(app)
      .patch(`/api/batches/${batch._id}/status`)
      .set(bearer(karimToken))
      .send({ status: 'cancelled' });

    expect(response.status).toBe(200);
    expect(response.body.data.status).toBe('cancelled');

    for (const order of [firstPaid, secondPaid]) {
      const saved = await Order.findById(order._id).orFail();
      expect(saved).toMatchObject({ status: 'cancelled', paymentStatus: 'refund_pending' });
    }

    // An order that was never paid has nothing to refund
    expect(await Order.findById(unpaid._id).orFail()).toMatchObject({ status: 'pending', paymentStatus: 'unpaid' });
    // Orders of other batches are not touched
    expect(await Order.findById(orderOfOtherBatch._id).orFail()).toMatchObject({
      status: 'confirmed',
      paymentStatus: 'paid',
    });
    // No refund is recorded as done: cancelling writes nothing to the payments collection
    expect(await Payment.countDocuments()).toBe(0);
  });
});

describe('GET /api/batches/:id/orders', () => {
  it('the owner sees the paid orders of the batch, newest first', async () => {
    const batch = await createBatch();
    await saveOrder(batch._id, validBuyer.email, 20);
    await saveOrder(batch._id, 'sadia@example.com', 30);
    await saveOrder(batch._id, validBuyer.email, 10, false);

    const response = await request(app).get(`/api/batches/${batch._id}/orders`).set(bearer(karimToken));

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(2);
    expect(response.body.data.map((order: { quantityKg: number }) => order.quantityKg)).toEqual([30, 20]);
  });

  it('401 without a token, 403 for another operator, a buyer and an admin', async () => {
    const batch = await createBatch();

    const noToken = await request(app).get(`/api/batches/${batch._id}/orders`);
    const asOtherOperator = await request(app).get(`/api/batches/${batch._id}/orders`).set(bearer(salmaToken));
    const asBuyer = await request(app).get(`/api/batches/${batch._id}/orders`).set(bearer(buyerToken));
    const asAdmin = await request(app).get(`/api/batches/${batch._id}/orders`).set(bearer(adminToken));

    expect(noToken.status).toBe(401);
    expect(asOtherOperator.status).toBe(403);
    expect(asBuyer.status).toBe(403);
    expect(asAdmin.status).toBe(403);
  });
});
