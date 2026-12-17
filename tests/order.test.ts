import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import app from '../src/app';
import { Batch } from '../src/modules/batch/batch.model';
import { Crop } from '../src/modules/crop/crop.model';
import { Order } from '../src/modules/order/order.model';
import { startFakeGateway } from './fakeSslcommerz';
import {
  adminAccount,
  batchPayload,
  bearer,
  closeTestDB,
  connectTestDB,
  createAccount,
  cropPayload,
  daysFromNow,
  secondBuyer,
  validBuyer,
  validOperator,
} from './helpers';

let operatorToken = '';
let rahimToken = ''; // buyer
let sadiaToken = ''; // another buyer
let mangoId = '';
let batchId = ''; // 100 kg, 110 taka per kg, minimum 10 kg, delivery 150 taka

const UNKNOWN_ID = '64b7f0f0f0f0f0f0f0f0f0f0';

const orderPayload = (changes: Record<string, unknown> = {}) => ({
  batchId,
  quantityKg: 20,
  buyerPhone: '01712345678',
  deliveryAddress: 'House 10, Road 2, Dhanmondi, Dhaka',
  deliveryDistrict: 'Dhaka',
  ...changes,
});

const placeOrder = (token: string, changes: Record<string, unknown> = {}) => {
  return request(app).post('/api/orders').set(bearer(token)).send(orderPayload(changes));
};

const createBatch = async (changes: Record<string, unknown> = {}) => {
  const response = await request(app)
    .post('/api/batches')
    .set(bearer(operatorToken))
    .send(batchPayload(mangoId, changes));

  return response.body.data._id as string;
};

beforeAll(async () => {
  await connectTestDB();
  await Order.init();
  // Placing an order also opens a payment page. The fake gateway answers instead of SSLCommerz
  // (the payment itself is tested in the payment-*.test.ts files).
  startFakeGateway();

  operatorToken = await createAccount(validOperator, { isVerified: true });
  rahimToken = await createAccount(validBuyer);
  sadiaToken = await createAccount(secondBuyer);

  const mango = await Crop.create(cropPayload());
  mangoId = mango._id.toString();
  batchId = await createBatch();
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await closeTestDB();
});

describe('POST /api/orders', () => {
  it('401 without a token', async () => {
    const response = await request(app).post('/api/orders').send(orderPayload());

    expect(response.status).toBe(401);
    expect(await Order.countDocuments()).toBe(0);
  });

  it('creates a pending, unpaid order with the total calculated by the server', async () => {
    const response = await placeOrder(rahimToken);

    expect(response.status).toBe(201);
    expect(response.body.data.order).toMatchObject({
      quantityKg: 20,
      pricePerKg: 110,
      deliveryCharge: 150,
      totalAmount: 2350, // 20 kg x 110 taka + 150 taka delivery
      status: 'pending',
      paymentStatus: 'unpaid',
    });
    expect(response.body.data.order.tranId).toMatch(/^KH-\d+-[0-9A-F]{8}$/);
  });

  it('saves a snapshot of the batch and the buyer from the token', async () => {
    const response = await placeOrder(rahimToken);
    const batch = await Batch.findById(batchId).orFail();

    expect(response.body.data.order).toMatchObject({
      batchId,
      batchTitle: batch.title,
      cropName: 'Himsagar Mango',
      image: batch.image,
      harvestDate: batch.harvestDate.toISOString(),
      farmName: validOperator.farmName,
      buyerName: validBuyer.name,
      buyerEmail: validBuyer.email,
    });

    // The operator's email is part of the saved snapshot, but it is not sent to the buyer
    const savedOrder = await Order.findOne({ tranId: response.body.data.order.tranId }).orFail();

    expect(savedOrder.operatorEmail).toBe(validOperator.email);
    expect(response.body.data.order).not.toHaveProperty('operatorEmail');
  });

  it('ignores a fake total, price, buyer and status sent by the client', async () => {
    const response = await placeOrder(rahimToken, {
      quantityKg: 10,
      totalAmount: 1,
      pricePerKg: 1,
      deliveryCharge: 0,
      buyerEmail: secondBuyer.email,
      buyerName: 'Someone Else',
      status: 'confirmed',
      paymentStatus: 'paid',
      tranId: 'MY-OWN-ID',
    });
    const saved = await Order.findById(response.body.data.order._id).orFail();

    expect(response.status).toBe(201);
    expect(saved).toMatchObject({
      totalAmount: 1250, // 10 kg x 110 taka + 150 taka delivery
      pricePerKg: 110,
      deliveryCharge: 150,
      buyerEmail: validBuyer.email,
      buyerName: validBuyer.name,
      status: 'pending',
      paymentStatus: 'unpaid',
    });
    expect(saved.tranId).not.toBe('MY-OWN-ID');
  });

  it('does not reduce the stock of the batch', async () => {
    const before = await Batch.findById(batchId).orFail();

    const response = await placeOrder(rahimToken, { quantityKg: 60 });
    const after = await Batch.findById(batchId).orFail();

    expect(response.status).toBe(201);
    expect(before.availableKg).toBe(100);
    expect(after.availableKg).toBe(100);
    expect(after.totalKg).toBe(100);
  });

  it('gives every order its own transaction ID', async () => {
    const first = await placeOrder(rahimToken);
    const second = await placeOrder(rahimToken);

    expect(first.body.data.order.tranId).not.toBe(second.body.data.order.tranId);
  });

  it('accepts the exact minimum and the exact available quantity', async () => {
    const minimum = await placeOrder(rahimToken, { quantityKg: 10 });
    const everything = await placeOrder(rahimToken, { quantityKg: 100 });

    expect(minimum.status).toBe(201);
    expect(everything.status).toBe(201);
    expect(everything.body.data.order.totalAmount).toBe(11150);
  });
});

describe('POST /api/orders - quantity rules', () => {
  it('400 below the minimum order of the batch', async () => {
    const response = await placeOrder(rahimToken, { quantityKg: 9 });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('The minimum order for this batch is 10 kg');
  });

  it('400 above the available stock', async () => {
    const response = await placeOrder(rahimToken, { quantityKg: 101 });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('Only 100 kg is left in this batch');
  });

  it.each([
    ['a decimal', 10.5],
    ['zero', 0],
    ['negative', -20],
    ['text', '20'],
    ['missing', undefined],
  ])('400 when the quantity is %s', async (_label, quantityKg) => {
    const response = await placeOrder(rahimToken, { quantityKg });

    expect(response.status).toBe(400);
    expect(response.body.errorSources[0].path).toBe('quantityKg');
  });

  it('the decimal message says kg must be whole', async () => {
    const response = await placeOrder(rahimToken, { quantityKg: 10.5 });

    expect(response.body.errorSources[0].message).toBe('Quantity must be a whole number of kg');
  });

  it('400 when only part of the stock is left and the order is bigger', async () => {
    const smallBatchId = await createBatch({ title: 'Almost sold batch', totalKg: 50 });
    await Batch.updateOne({ _id: smallBatchId }, { availableKg: 15 });

    const tooMuch = await placeOrder(rahimToken, { batchId: smallBatchId, quantityKg: 16 });
    const fits = await placeOrder(rahimToken, { batchId: smallBatchId, quantityKg: 15 });

    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.message).toBe('Only 15 kg is left in this batch');
    expect(fits.status).toBe(201);
  });

  it('400 when the batch is sold out', async () => {
    const soldOutId = await createBatch({ title: 'Sold out batch' });
    await Batch.updateOne({ _id: soldOutId }, { availableKg: 0 });

    const response = await placeOrder(rahimToken, { batchId: soldOutId });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('This batch is sold out');
  });
});

describe('POST /api/orders - batch rules', () => {
  it('404 for a batch that does not exist, 400 for a broken ID', async () => {
    const unknown = await placeOrder(rahimToken, { batchId: UNKNOWN_ID });
    const broken = await placeOrder(rahimToken, { batchId: 'abc' });

    expect(unknown.status).toBe(404);
    expect(broken.status).toBe(400);
  });

  it.each(['dispatched', 'delivered', 'cancelled'])('400 when the batch is %s', async (status) => {
    const closedId = await createBatch({ title: `A ${status} batch` });
    await Batch.updateOne({ _id: closedId }, { status });

    const response = await placeOrder(rahimToken, { batchId: closedId });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('This batch is no longer open for orders');
  });

  it('400 when the harvest date has passed', async () => {
    const lateId = await createBatch({ title: 'Batch with a passed date' });
    await Batch.updateOne({ _id: lateId }, { harvestDate: daysFromNow(-1) });

    const response = await placeOrder(rahimToken, { batchId: lateId });

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('The harvest date of this batch has passed. Ordering is closed.');
  });
});

describe('POST /api/orders - delivery details', () => {
  it('400 for a phone number that is not a Bangladeshi mobile number', async () => {
    const response = await placeOrder(rahimToken, { buyerPhone: '12345' });

    expect(response.status).toBe(400);
    expect(response.body.errorSources[0]).toEqual({
      path: 'buyerPhone',
      message: 'Enter a valid 11-digit phone number (01XXXXXXXXX)',
    });
  });

  it('400 for a short address and an unknown district', async () => {
    const shortAddress = await placeOrder(rahimToken, { deliveryAddress: 'Dhaka' });
    const badDistrict = await placeOrder(rahimToken, { deliveryDistrict: 'Kolkata' });

    expect(shortAddress.status).toBe(400);
    expect(badDistrict.status).toBe(400);
  });
});

describe('GET /api/orders/my', () => {
  it('401 without a token', async () => {
    const response = await request(app).get('/api/orders/my');

    expect(response.status).toBe(401);
  });

  it('returns only the orders of the logged-in buyer, newest first', async () => {
    await placeOrder(sadiaToken, { quantityKg: 33 });
    await placeOrder(sadiaToken, { quantityKg: 44 });

    const sadia = await request(app).get('/api/orders/my').set(bearer(sadiaToken));
    const rahim = await request(app).get('/api/orders/my').set(bearer(rahimToken));

    expect(sadia.status).toBe(200);
    expect(sadia.body.data.map((order: { quantityKg: number }) => order.quantityKg)).toEqual([44, 33]);
    expect(sadia.body.data.every((order: { buyerEmail: string }) => order.buyerEmail === secondBuyer.email)).toBe(true);

    expect(rahim.body.data.length).toBeGreaterThan(5);
    expect(rahim.body.data.every((order: { buyerEmail: string }) => order.buyerEmail === validBuyer.email)).toBe(true);
  });

  it('an email in the query string cannot open another buyer\'s orders', async () => {
    const response = await request(app)
      .get(`/api/orders/my?email=${validBuyer.email}&buyerEmail=${validBuyer.email}`)
      .set(bearer(sadiaToken));

    expect(response.body.data).toHaveLength(2);
  });
});

describe('POST /api/orders - only buyers can order', () => {
  it('403 for an operator, and no order is saved', async () => {
    const ordersBefore = await Order.countDocuments();

    const response = await placeOrder(operatorToken);

    expect(response.status).toBe(403);
    expect(response.body.message).toBe('Forbidden: only buyers can do this');
    expect(response.body.data).toBeUndefined();
    expect(await Order.countDocuments()).toBe(ordersBefore);
  });

  it('403 for an admin, and no order is saved', async () => {
    const adminToken = await createAccount(adminAccount, { role: 'admin' });
    const ordersBefore = await Order.countDocuments();

    const response = await placeOrder(adminToken);

    expect(response.status).toBe(403);
    expect(await Order.countDocuments()).toBe(ordersBefore);
  });

  it('a role sent in the request body does not turn an operator into a buyer', async () => {
    const response = await placeOrder(operatorToken, { role: 'user' });

    expect(response.status).toBe(403);
  });

  it('the role is checked before the order details, so an operator never sees the validation errors', async () => {
    const response = await placeOrder(operatorToken, { quantityKg: 0, buyerPhone: '123' });

    expect(response.status).toBe(403);
  });

  it('a buyer can still order after those refused attempts, and the stock was not touched by them', async () => {
    const newBatchId = await createBatch({ totalKg: 60 });

    await placeOrder(operatorToken, { batchId: newBatchId }).expect(403);
    const response = await placeOrder(sadiaToken, { batchId: newBatchId });

    expect(response.status).toBe(201);
    expect((await Batch.findById(newBatchId))?.availableKg).toBe(60);
  });
});
