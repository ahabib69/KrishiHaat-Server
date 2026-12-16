import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import app from '../src/app';
import { Batch } from '../src/modules/batch/batch.model';
import { Crop } from '../src/modules/crop/crop.model';
import { Order } from '../src/modules/order/order.model';
import {
  adminAccount,
  batchPayload,
  bearer,
  closeTestDB,
  connectTestDB,
  createAccount,
  cropPayload,
  saveOrder,
  secondOperator,
  unverifiedOperator,
  validBuyer,
  validOperator,
} from './helpers';

let adminToken = '';
let karimToken = '';
let salmaToken = '';
let jahidToken = ''; // unverified operator with no batches
let buyerToken = '';

const createBatch = async (token: string, cropId: string, changes: Record<string, unknown>) => {
  const response = await request(app).post('/api/batches').set(bearer(token)).send(batchPayload(cropId, changes));

  return response.body.data._id as string;
};

// The data below is small on purpose, so every expected number can be checked by hand.
//
// Karim:  mango batch  (100 tk/kg + 50 delivery): paid 10 kg = 1050, paid 20 kg = 2050, unpaid 5 kg
//         potato batch ( 30 tk/kg + 20 delivery): paid 40 kg = 1220
//         mango batch, cancelled                : 10 kg waiting for a refund (not revenue)
// Salma:  honey batch  (900 tk/kg + 100 delivery), dispatched: paid 2 kg = 1900
beforeAll(async () => {
  await connectTestDB();

  adminToken = await createAccount(adminAccount, { role: 'admin' });
  karimToken = await createAccount(validOperator, { isVerified: true });
  salmaToken = await createAccount(secondOperator, { isVerified: true });
  jahidToken = await createAccount(unverifiedOperator);
  buyerToken = await createAccount(validBuyer);

  const mango = await Crop.create(cropPayload());
  const potato = await Crop.create(cropPayload({ name: 'Potato', category: 'Vegetable' }));
  const honey = await Crop.create(cropPayload({ name: 'Sundarban Honey', category: 'Honey & Dairy' }));

  const prices = { pricePerKg: 100, deliveryCharge: 50, minOrderKg: 1 };
  const mangoBatch = await createBatch(karimToken, mango._id.toString(), { title: 'Mango batch', ...prices });
  const cancelledBatch = await createBatch(karimToken, mango._id.toString(), { title: 'Cancelled mango', ...prices });
  const potatoBatch = await createBatch(karimToken, potato._id.toString(), {
    title: 'Potato batch',
    pricePerKg: 30,
    deliveryCharge: 20,
  });
  const honeyBatch = await createBatch(salmaToken, honey._id.toString(), {
    title: 'Honey batch',
    pricePerKg: 900,
    deliveryCharge: 100,
    minOrderKg: 1,
  });

  await saveOrder(mangoBatch, validBuyer.email, 10);
  await saveOrder(mangoBatch, validBuyer.email, 20);
  await saveOrder(mangoBatch, validBuyer.email, 5, false);
  await saveOrder(potatoBatch, validBuyer.email, 40);
  await saveOrder(honeyBatch, validBuyer.email, 2);

  const refundOrder = await saveOrder(cancelledBatch, validBuyer.email, 10);
  await Batch.updateOne({ _id: cancelledBatch }, { status: 'cancelled' });
  await Order.updateOne({ _id: refundOrder._id }, { status: 'cancelled', paymentStatus: 'refund_pending' });

  await Batch.updateOne({ _id: honeyBatch }, { status: 'dispatched' });
  await Order.updateMany({ batchId: honeyBatch }, { status: 'dispatched' });
});

afterAll(async () => {
  await closeTestDB();
});

describe('GET /api/operator/stats', () => {
  it('401 without a token, 403 for a buyer and an admin', async () => {
    const noToken = await request(app).get('/api/operator/stats');
    const asBuyer = await request(app).get('/api/operator/stats').set(bearer(buyerToken));
    const asAdmin = await request(app).get('/api/operator/stats').set(bearer(adminToken));

    expect(noToken.status).toBe(401);
    expect(asBuyer.status).toBe(403);
    expect(asAdmin.status).toBe(403);
  });

  it('counts the batches and paid sales of the logged-in operator', async () => {
    const response = await request(app).get('/api/operator/stats').set(bearer(karimToken));

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({
      totalBatches: 3,
      openBatches: 2,
      kgSold: 70, // 10 + 20 + 40
      revenue: 4320, // 1050 + 2050 + 1220
    });
  });

  it('another operator gets their own numbers', async () => {
    const response = await request(app).get('/api/operator/stats').set(bearer(salmaToken));

    expect(response.body.data).toEqual({ totalBatches: 1, openBatches: 0, kgSold: 2, revenue: 1900 });
  });

  it('an email in the query string does not show another operator\'s numbers', async () => {
    const response = await request(app)
      .get(`/api/operator/stats?email=${validOperator.email}&operatorEmail=${validOperator.email}`)
      .set(bearer(salmaToken));

    expect(response.body.data.revenue).toBe(1900);
  });

  it('an operator with no batches gets zeros', async () => {
    const response = await request(app).get('/api/operator/stats').set(bearer(jahidToken));

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({ totalBatches: 0, openBatches: 0, kgSold: 0, revenue: 0 });
  });
});

describe('GET /api/admin/stats', () => {
  it('401 without a token, 403 for a buyer and an operator', async () => {
    const noToken = await request(app).get('/api/admin/stats');
    const asBuyer = await request(app).get('/api/admin/stats').set(bearer(buyerToken));
    const asOperator = await request(app).get('/api/admin/stats').set(bearer(karimToken));

    expect(noToken.status).toBe(401);
    expect(asBuyer.status).toBe(403);
    expect(asOperator.status).toBe(403);
  });

  it('counts users, operators, batches and revenue of the whole platform', async () => {
    const response = await request(app).get('/api/admin/stats').set(bearer(adminToken));

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({
      totalUsers: 5, // admin + 3 operators + 1 buyer
      totalOperators: 3,
      pendingOperators: 1,
      totalBatches: 4,
      totalRevenue: 6220, // 4320 from Karim + 1900 from Salma
    });
  });

  it('groups the revenue by crop category and lists all six categories', async () => {
    const response = await request(app).get('/api/admin/stats').set(bearer(adminToken));

    expect(response.body.data.revenueByCategory).toEqual([
      { category: 'Fruit', revenue: 3100, kgSold: 30 },
      { category: 'Vegetable', revenue: 1220, kgSold: 40 },
      { category: 'Rice & Grain', revenue: 0, kgSold: 0 },
      { category: 'Fish', revenue: 0, kgSold: 0 },
      { category: 'Honey & Dairy', revenue: 1900, kgSold: 2 },
      { category: 'Spice', revenue: 0, kgSold: 0 },
    ]);
  });

  it('the numbers follow the database when a new sale is saved', async () => {
    const potatoBatch = await Batch.findOne({ title: 'Potato batch' }).orFail();
    await saveOrder(potatoBatch._id.toString(), validBuyer.email, 10); // 10 x 30 + 20 = 320

    const admin = await request(app).get('/api/admin/stats').set(bearer(adminToken));
    const operator = await request(app).get('/api/operator/stats').set(bearer(karimToken));

    expect(admin.body.data.totalRevenue).toBe(6540);
    expect(admin.body.data.revenueByCategory[1]).toEqual({ category: 'Vegetable', revenue: 1540, kgSold: 50 });
    expect(operator.body.data).toMatchObject({ kgSold: 80, revenue: 4640 });
  });
});
