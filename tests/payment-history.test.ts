import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import app from '../src/app';
import { Crop } from '../src/modules/crop/crop.model';
import { Order } from '../src/modules/order/order.model';
import { Payment } from '../src/modules/payment/payment.model';
import { payAtGateway, startFakeGateway } from './fakeSslcommerz';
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
  validBuyer,
  validOperator,
} from './helpers';

let operatorToken = '';
let adminToken = '';
let rahimToken = ''; // buyer with three payments: paid, failed, cancelled
let sadiaToken = ''; // buyer with one paid payment

let rahimPaidTranId = '';
let rahimFailedTranId = '';
let rahimCancelledTranId = '';
let sadiaTranId = '';

const callback = (path: 'success' | 'fail' | 'cancel', form: Record<string, string>) => {
  return request(app).post(`/api/payments/${path}`).type('form').send(form);
};

beforeAll(async () => {
  await connectTestDB();
  await Order.init();
  await Payment.init();
  startFakeGateway();

  operatorToken = await createAccount(validOperator, { isVerified: true });
  adminToken = await createAccount(adminAccount, { role: 'admin' });
  rahimToken = await createAccount(validBuyer);
  sadiaToken = await createAccount(secondBuyer);

  const mango = await Crop.create(cropPayload());
  const batchResponse = await request(app)
    .post('/api/batches')
    .set(bearer(operatorToken))
    .send(batchPayload(mango._id.toString()));
  const batchId = batchResponse.body.data._id as string;

  // Four payments, made one after another through the real callback routes
  const rahimPaid = await saveOrder(batchId, validBuyer.email, 20, false);
  await callback('success', payAtGateway(rahimPaid));

  const sadiaPaid = await saveOrder(batchId, secondBuyer.email, 10, false);
  await callback('success', payAtGateway(sadiaPaid));

  const rahimFailed = await saveOrder(batchId, validBuyer.email, 30, false);
  await callback('fail', { tran_id: rahimFailed.tranId });

  const rahimCancelled = await saveOrder(batchId, validBuyer.email, 40, false);
  await callback('cancel', { tran_id: rahimCancelled.tranId });

  rahimPaidTranId = rahimPaid.tranId;
  sadiaTranId = sadiaPaid.tranId;
  rahimFailedTranId = rahimFailed.tranId;
  rahimCancelledTranId = rahimCancelled.tranId;
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await closeTestDB();
});

describe('GET /api/payments/my', () => {
  it('401 without a token', async () => {
    const response = await request(app).get('/api/payments/my');

    expect(response.status).toBe(401);
  });

  it('returns only the payments of the logged-in buyer, newest first', async () => {
    const response = await request(app).get('/api/payments/my').set(bearer(rahimToken));

    expect(response.status).toBe(200);
    expect(response.body.data.map((payment: { tranId: string }) => payment.tranId)).toEqual([
      rahimCancelledTranId,
      rahimFailedTranId,
      rahimPaidTranId,
    ]);
    expect(response.body.data.map((payment: { status: string }) => payment.status)).toEqual([
      'CANCELLED',
      'FAILED',
      'VALID',
    ]);
    expect(response.body.data.every((payment: { buyerEmail: string }) => payment.buyerEmail === validBuyer.email)).toBe(
      true,
    );
  });

  it('ignores an email in the query string or in the body', async () => {
    const response = await request(app)
      .get(`/api/payments/my?email=${secondBuyer.email}&buyerEmail=${secondBuyer.email}`)
      .set(bearer(rahimToken))
      .send({ buyerEmail: secondBuyer.email });

    expect(response.body.data).toHaveLength(3);
    expect(JSON.stringify(response.body)).not.toContain(secondBuyer.email);
  });

  it('gives another buyer only their own payment', async () => {
    const response = await request(app).get('/api/payments/my').set(bearer(sadiaToken));

    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0]).toMatchObject({ tranId: sadiaTranId, status: 'VALID', amount: 1250 });
  });

  it("a buyer's orders and payments do not contain the operator's email", async () => {
    const payments = await request(app).get('/api/payments/my').set(bearer(rahimToken));
    const orders = await request(app).get('/api/orders/my').set(bearer(rahimToken));
    const oneOrder = await request(app).get(`/api/orders/my/${rahimPaidTranId}`).set(bearer(rahimToken));

    expect(payments.body.data).toHaveLength(3);
    expect(orders.body.data).toHaveLength(3);
    expect(oneOrder.body.data.farmName).toBe(validOperator.farmName);

    for (const response of [payments, orders, oneOrder]) {
      expect(JSON.stringify(response.body)).not.toContain('operatorEmail');
      expect(JSON.stringify(response.body)).not.toContain(validOperator.email);
    }
  });

  it('returns an empty list for an account that never paid', async () => {
    const response = await request(app).get('/api/payments/my').set(bearer(operatorToken));

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([]);
  });
});

describe('GET /api/admin/payments', () => {
  it('401 without a token', async () => {
    const response = await request(app).get('/api/admin/payments');

    expect(response.status).toBe(401);
  });

  it('403 for a buyer and for an operator', async () => {
    const asBuyer = await request(app).get('/api/admin/payments').set(bearer(rahimToken));
    const asOperator = await request(app).get('/api/admin/payments').set(bearer(operatorToken));

    expect(asBuyer.status).toBe(403);
    expect(asOperator.status).toBe(403);
    expect(asBuyer.body.data).toBeUndefined();
  });

  it('gives the admin every payment, newest first', async () => {
    const response = await request(app).get('/api/admin/payments').set(bearer(adminToken));

    expect(response.status).toBe(200);
    expect(response.body.data.map((payment: { tranId: string }) => payment.tranId)).toEqual([
      rahimCancelledTranId,
      rahimFailedTranId,
      sadiaTranId,
      rahimPaidTranId,
    ]);
    expect(response.body.data[3]).toMatchObject({
      status: 'VALID',
      amount: 2350,
      currency: 'BDT',
      buyerEmail: validBuyer.email,
      operatorEmail: validOperator.email,
      cropName: 'Himsagar Mango',
    });
  });
});

describe('GET /api/orders/my/:tranId (used by the payment result pages)', () => {
  it('401 without a token', async () => {
    const response = await request(app).get(`/api/orders/my/${rahimPaidTranId}`);

    expect(response.status).toBe(401);
  });

  it('returns the real state of an own order', async () => {
    const paid = await request(app).get(`/api/orders/my/${rahimPaidTranId}`).set(bearer(rahimToken));
    const failed = await request(app).get(`/api/orders/my/${rahimFailedTranId}`).set(bearer(rahimToken));
    const cancelled = await request(app).get(`/api/orders/my/${rahimCancelledTranId}`).set(bearer(rahimToken));

    expect(paid.status).toBe(200);
    expect(paid.body.data).toMatchObject({
      tranId: rahimPaidTranId,
      status: 'confirmed',
      paymentStatus: 'paid',
      quantityKg: 20,
      totalAmount: 2350,
    });
    expect(failed.body.data).toMatchObject({ status: 'failed', paymentStatus: 'unpaid' });
    expect(cancelled.body.data).toMatchObject({ status: 'cancelled', paymentStatus: 'unpaid' });
  });

  it("404 for another buyer's order, even for the admin", async () => {
    const asOtherBuyer = await request(app).get(`/api/orders/my/${rahimPaidTranId}`).set(bearer(sadiaToken));
    const asAdmin = await request(app).get(`/api/orders/my/${rahimPaidTranId}`).set(bearer(adminToken));

    expect(asOtherBuyer.status).toBe(404);
    expect(asOtherBuyer.body.message).toBe('Order not found');
    expect(asOtherBuyer.body.data).toBeUndefined();
    expect(asAdmin.status).toBe(404);
  });

  it('404 for a tranId that does not exist', async () => {
    const response = await request(app).get('/api/orders/my/KH-DOES-NOT-EXIST').set(bearer(rahimToken));

    expect(response.status).toBe(404);
  });

  it('still lists all own orders at /api/orders/my', async () => {
    const response = await request(app).get('/api/orders/my').set(bearer(rahimToken));

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(3);
  });
});
