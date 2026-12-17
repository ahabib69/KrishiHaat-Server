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
  secondBuyer,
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
let sadiaToken = ''; // second buyer, created by the buyer statistics tests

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
      // best seller first. The cancelled batch has no paid order, so it is not listed.
      salesByBatch: [
        { batchId: expect.any(String), title: 'Mango batch', kgSold: 30, revenue: 3100 },
        { batchId: expect.any(String), title: 'Potato batch', kgSold: 40, revenue: 1220 },
      ],
    });
  });

  it('another operator gets their own numbers', async () => {
    const response = await request(app).get('/api/operator/stats').set(bearer(salmaToken));

    expect(response.body.data).toEqual({
      totalBatches: 1,
      openBatches: 0,
      kgSold: 2,
      revenue: 1900,
      salesByBatch: [{ batchId: expect.any(String), title: 'Honey batch', kgSold: 2, revenue: 1900 }],
    });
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
    expect(response.body.data).toEqual({ totalBatches: 0, openBatches: 0, kgSold: 0, revenue: 0, salesByBatch: [] });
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

  it('counts the paid orders, the kg sold and the batches of every status', async () => {
    const response = await request(app).get('/api/admin/stats').set(bearer(adminToken));

    expect(response.body.data).toMatchObject({
      paidOrders: 4, // the unpaid order and the one waiting for a refund are not counted
      totalKgSold: 72, // 10 + 20 + 40 + 2
    });
    expect(response.body.data.batchesByStatus).toEqual([
      { status: 'open', count: 2 },
      { status: 'dispatched', count: 1 },
      { status: 'delivered', count: 0 },
      { status: 'cancelled', count: 1 },
    ]);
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

// The two groups below add their own accounts, batches and orders, so they run after the
// platform-wide numbers above have been checked
describe('GET /api/operator/stats - chart data', () => {
  it('the chart data holds the five best batches only, and still names a batch that was deleted', async () => {
    const riceOperator = { ...validOperator, name: 'Rice Operator', email: 'rice@example.com', farmName: 'Rice Farm' };
    const riceToken = await createAccount(riceOperator, { isVerified: true });
    const crop = await Crop.findOne({ name: 'Potato' }).orFail();

    // Seven batches. Batch n sells n kg at 100 tk/kg + 20 delivery, so batch 7 earns the most.
    for (let n = 1; n <= 7; n++) {
      const batchId = await createBatch(riceToken, crop._id.toString(), {
        title: `Rice batch ${n}`,
        pricePerKg: 100,
        deliveryCharge: 20,
        minOrderKg: 1,
      });
      await saveOrder(batchId, validBuyer.email, n);
    }

    await Batch.deleteOne({ title: 'Rice batch 7' });

    const response = await request(app).get('/api/operator/stats').set(bearer(riceToken));

    expect(response.body.data.kgSold).toBe(28); // all seven batches are in the totals
    expect(response.body.data.salesByBatch.map((item: { title: string }) => item.title)).toEqual([
      'Rice batch 7',
      'Rice batch 6',
      'Rice batch 5',
      'Rice batch 4',
      'Rice batch 3',
    ]);
    expect(response.body.data.salesByBatch[0]).toMatchObject({ kgSold: 7, revenue: 720 });
  });
});

describe('GET /api/user/stats', () => {
  it('401 without a token, 403 for an operator and an admin', async () => {
    const noToken = await request(app).get('/api/user/stats');
    const asOperator = await request(app).get('/api/user/stats').set(bearer(karimToken));
    const asAdmin = await request(app).get('/api/user/stats').set(bearer(adminToken));

    expect(noToken.status).toBe(401);
    expect(asOperator.status).toBe(403);
    expect(asOperator.body.message).toBe('Forbidden: only buyers can do this');
    expect(asAdmin.status).toBe(403);
  });

  it('counts only what the logged-in buyer paid for', async () => {
    sadiaToken = await createAccount(secondBuyer);
    const mangoBatch = await Batch.findOne({ title: 'Mango batch' }).orFail();
    const honeyBatch = await Batch.findOne({ title: 'Honey batch' }).orFail();

    await saveOrder(mangoBatch._id.toString(), secondBuyer.email, 3); // 3 x 100 + 50 = 350, confirmed
    await saveOrder(mangoBatch._id.toString(), secondBuyer.email, 9, false); // never paid
    const delivered = await saveOrder(honeyBatch._id.toString(), secondBuyer.email, 1); // 900 + 100 = 1000
    await Order.updateOne({ _id: delivered._id }, { status: 'delivered' });
    const refund = await saveOrder(mangoBatch._id.toString(), secondBuyer.email, 4);
    await Order.updateOne({ _id: refund._id }, { status: 'cancelled', paymentStatus: 'refund_pending' });

    const response = await request(app).get('/api/user/stats').set(bearer(sadiaToken));

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({
      paidOrders: 2,
      kgOrdered: 4, // 3 + 1. The unpaid 9 kg and the 4 kg waiting for a refund are not counted.
      totalSpent: 1350,
      upcomingOrders: 1, // the confirmed mango order. The honey order is already delivered.
      refundPending: 1,
    });
  });

  it('an email in the query string does not show another buyer\'s numbers', async () => {
    const response = await request(app)
      .get(`/api/user/stats?email=${validBuyer.email}&buyerEmail=${validBuyer.email}`)
      .set(bearer(sadiaToken));

    expect(response.body.data.totalSpent).toBe(1350);
  });

  it('a buyer who never ordered gets zeros', async () => {
    const newBuyer = { ...validBuyer, name: 'New Buyer', email: 'new-buyer@example.com' };
    const newBuyerToken = await createAccount(newBuyer);

    const response = await request(app).get('/api/user/stats').set(bearer(newBuyerToken));

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual({
      paidOrders: 0,
      kgOrdered: 0,
      totalSpent: 0,
      upcomingOrders: 0,
      refundPending: 0,
    });
  });
});
