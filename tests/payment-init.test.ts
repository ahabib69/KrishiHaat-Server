import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../src/app';
import config from '../src/config';
import { Batch } from '../src/modules/batch/batch.model';
import { Crop } from '../src/modules/crop/crop.model';
import { Order } from '../src/modules/order/order.model';
import { Payment } from '../src/modules/payment/payment.model';
import { fakeGateway, payAtGateway, resetFakeGateway, startFakeGateway, TEST_STORE } from './fakeSslcommerz';
import {
  batchPayload,
  bearer,
  closeTestDB,
  connectTestDB,
  createAccount,
  cropPayload,
  validBuyer,
  validOperator,
} from './helpers';

let operatorToken = '';
let rahimToken = ''; // buyer
let mangoId = '';
let batchId = ''; // 100 kg, 110 taka per kg, minimum 10 kg, delivery 150 taka

const UNKNOWN_ID = '64b7f0f0f0f0f0f0f0f0f0f0';
const SANDBOX_SESSION_URL = 'https://sandbox.sslcommerz.com/gwprocess/v4/api.php';

const createBatch = async (changes: Record<string, unknown> = {}) => {
  const response = await request(app)
    .post('/api/batches')
    .set(bearer(operatorToken))
    .send(batchPayload(mangoId, changes));

  return response.body.data._id as string;
};

const orderPayload = (changes: Record<string, unknown> = {}) => ({
  batchId,
  quantityKg: 20, // 20 x 110 + 150 = 2350 taka
  buyerPhone: '01712345678',
  deliveryAddress: 'House 10, Road 2, Dhanmondi, Dhaka',
  deliveryDistrict: 'Dhaka',
  ...changes,
});

// POST /api/orders saves the order and opens the SSLCommerz payment page in one request
const placeOrder = (token: string, changes: Record<string, unknown> = {}) => {
  return request(app).post('/api/orders').set(bearer(token)).send(orderPayload(changes));
};

const lastSessionForm = () => fakeGateway.sessionRequests[fakeGateway.sessionRequests.length - 1].form;

beforeAll(async () => {
  await connectTestDB();
  await Order.init();
  await Payment.init();
  startFakeGateway();

  operatorToken = await createAccount(validOperator, { isVerified: true });
  rahimToken = await createAccount(validBuyer);

  const mango = await Crop.create(cropPayload());
  mangoId = mango._id.toString();
  batchId = await createBatch();
});

beforeEach(() => {
  resetFakeGateway();
  // The gateway code writes the real reason of a problem to the server log. Keep the test output clean.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.mocked(console.error).mockRestore();
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await closeTestDB();
});

describe('POST /api/orders - opening the SSLCommerz payment page', () => {
  it('returns the saved order together with the address of the SSLCommerz page', async () => {
    const response = await placeOrder(rahimToken);
    const { order, gatewayUrl } = response.body.data;

    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(Object.keys(response.body.data).sort()).toEqual(['gatewayUrl', 'order']);
    expect(order).toMatchObject({ totalAmount: 2350, status: 'pending', paymentStatus: 'unpaid' });
    expect(gatewayUrl).toBe(`https://sandbox.sslcommerz.com/EasyCheckOut/test${order.tranId}`);
  });

  it("the answer does not contain the operator's email, but the saved order still has it", async () => {
    const response = await placeOrder(rahimToken);
    const savedOrder = await Order.findOne({ tranId: response.body.data.order.tranId }).orFail();

    expect(response.body.data.order).not.toHaveProperty('operatorEmail');
    expect(response.body.data.order.farmName).toBe(validOperator.farmName);
    expect(JSON.stringify(response.body)).not.toContain(validOperator.email);
    expect(savedOrder.operatorEmail).toBe(validOperator.email);
  });

  it('sends the total calculated by the server, in BDT, with the tranId of the order', async () => {
    const response = await placeOrder(rahimToken);
    const form = lastSessionForm();

    expect(fakeGateway.sessionRequests).toHaveLength(1);
    expect(fakeGateway.sessionRequests[0].url).toBe(SANDBOX_SESSION_URL);
    expect(form.get('total_amount')).toBe('2350.00');
    expect(form.get('currency')).toBe('BDT');
    expect(form.get('tran_id')).toBe(response.body.data.order.tranId);
    expect(form.get('product_name')).toBe('Himsagar Mango - June Harvest');
  });

  it('ignores an amount, tranId or email sent by the browser', async () => {
    const response = await placeOrder(rahimToken, {
      totalAmount: 1,
      total_amount: 1,
      pricePerKg: 1,
      tranId: 'HACKED',
      buyerEmail: 'someone.else@example.com',
    });
    const form = lastSessionForm();

    expect(response.status).toBe(201);
    expect(form.get('total_amount')).toBe('2350.00');
    expect(form.get('tran_id')).toBe(response.body.data.order.tranId);
    expect(form.get('tran_id')).not.toBe('HACKED');
    expect(form.get('cus_email')).toBe(validBuyer.email);
  });

  it('builds the four callback URLs from SERVER_URL', async () => {
    await placeOrder(rahimToken);
    const form = lastSessionForm();

    expect(form.get('success_url')).toBe(`${config.serverUrl}/api/payments/success`);
    expect(form.get('fail_url')).toBe(`${config.serverUrl}/api/payments/fail`);
    expect(form.get('cancel_url')).toBe(`${config.serverUrl}/api/payments/cancel`);
    expect(form.get('ipn_url')).toBe(`${config.serverUrl}/api/payments/ipn`);
  });

  it('sends the buyer from the token and the delivery details of the order', async () => {
    await placeOrder(rahimToken, {
      buyerPhone: '01911111111',
      deliveryAddress: 'Flat 4B, Agrabad Access Road, Chattogram',
      deliveryDistrict: 'Chattogram',
    });
    const form = lastSessionForm();

    expect(form.get('cus_name')).toBe(validBuyer.name);
    expect(form.get('cus_email')).toBe(validBuyer.email);
    expect(form.get('cus_phone')).toBe('01911111111');
    expect(form.get('cus_add1')).toBe('Flat 4B, Agrabad Access Road, Chattogram');
    expect(form.get('cus_city')).toBe('Chattogram');
  });

  it('gives the store credentials to SSLCommerz only, never to the browser', async () => {
    const response = await placeOrder(rahimToken);
    const form = lastSessionForm();
    const responseText = JSON.stringify(response.body) + JSON.stringify(response.headers);

    expect(form.get('store_id')).toBe(TEST_STORE.storeId);
    expect(form.get('store_passwd')).toBe(TEST_STORE.storePasswd);
    expect(responseText).not.toContain(TEST_STORE.storeId);
    expect(responseText).not.toContain(TEST_STORE.storePasswd);
  });

  it('does not touch the stock and saves no payment record yet', async () => {
    const paymentsBefore = await Payment.countDocuments();
    await placeOrder(rahimToken);
    const batch = await Batch.findById(batchId).orFail();

    expect(batch.availableKg).toBe(100);
    expect(await Payment.countDocuments()).toBe(paymentsBefore);
  });

  it('gives every order its own tranId and its own payment page', async () => {
    const first = await placeOrder(rahimToken);
    const second = await placeOrder(rahimToken);
    const sentTranIds = fakeGateway.sessionRequests.map((session) => session.form.get('tran_id'));

    expect(sentTranIds).toEqual([first.body.data.order.tranId, second.body.data.order.tranId]);
    expect(sentTranIds[0]).not.toBe(sentTranIds[1]);
    expect(first.body.data.gatewayUrl).not.toBe(second.body.data.gatewayUrl);
    // SSLCommerz accepts at most 30 characters
    expect(sentTranIds[0]?.length).toBeLessThanOrEqual(30);
  });

  it('uses the live SSLCommerz address when SSLC_IS_LIVE is true', async () => {
    config.sslc.isLive = true;
    const response = await placeOrder(rahimToken);
    config.sslc.isLive = false;

    expect(response.status).toBe(201);
    expect(fakeGateway.sessionRequests[0].url).toBe('https://securepay.sslcommerz.com/gwprocess/v4/api.php');
  });

  it('does not contact SSLCommerz for a request that is rejected', async () => {
    const ordersBefore = await Order.countDocuments();

    const noToken = await request(app).post('/api/orders').send(orderPayload());
    const tooSmall = await placeOrder(rahimToken, { quantityKg: 5 });
    const tooMuch = await placeOrder(rahimToken, { quantityKg: 500 });
    const unknownBatch = await placeOrder(rahimToken, { batchId: UNKNOWN_ID });
    const badPhone = await placeOrder(rahimToken, { buyerPhone: '123' });

    expect([noToken.status, tooSmall.status, tooMuch.status, unknownBatch.status, badPhone.status]).toEqual([
      401, 400, 400, 404, 400,
    ]);
    expect(fakeGateway.sessionRequests).toHaveLength(0);
    expect(await Order.countDocuments()).toBe(ordersBefore);
  });
});

describe('POST /api/orders - gateway and configuration problems', () => {
  const FRIENDLY_MESSAGE = 'Online payment is not available right now. Please try again later.';

  it('503 with a friendly message when the store credentials are not set, and no order is saved', async () => {
    const ordersBefore = await Order.countDocuments();
    config.sslc.storeId = '';
    config.sslc.storePasswd = '';

    const response = await placeOrder(rahimToken);
    config.sslc.storeId = TEST_STORE.storeId;
    config.sslc.storePasswd = TEST_STORE.storePasswd;

    expect(response.status).toBe(503);
    expect(response.body.message).toBe(FRIENDLY_MESSAGE);
    expect(JSON.stringify(response.body)).not.toContain('SSLC_');
    expect(fakeGateway.sessionRequests).toHaveLength(0);
    expect(await Order.countDocuments()).toBe(ordersBefore);
    // The developer still gets the real reason in the server log
    expect(vi.mocked(console.error).mock.calls[0][0]).toContain('SSLC_STORE_ID');
  });

  it('still explains a wrong order first when the credentials are not set', async () => {
    config.sslc.storeId = '';

    const response = await placeOrder(rahimToken, { quantityKg: 5 });
    config.sslc.storeId = TEST_STORE.storeId;

    expect(response.status).toBe(400);
    expect(response.body.message).toBe('The minimum order for this batch is 10 kg');
  });

  it('503 in production when SERVER_URL is still localhost, and no order is saved', async () => {
    const ordersBefore = await Order.countDocuments();
    const savedServerUrl = config.serverUrl;
    const responses = [];

    config.nodeEnv = 'production';

    for (const localUrl of ['http://localhost:5000', 'http://127.0.0.1:5000', 'http://localhost']) {
      config.serverUrl = localUrl;
      responses.push(await placeOrder(rahimToken));
    }

    config.nodeEnv = 'test';
    config.serverUrl = savedServerUrl;

    for (const response of responses) {
      expect(response.status).toBe(503);
      expect(response.body.message).toBe(FRIENDLY_MESSAGE);
      // production responses never include a stack trace
      expect(response.body.stack).toBeUndefined();
    }

    expect(fakeGateway.sessionRequests).toHaveLength(0);
    expect(await Order.countDocuments()).toBe(ordersBefore);
  });

  it('works in production with a public SERVER_URL, and the callbacks use that URL', async () => {
    const savedServerUrl = config.serverUrl;

    config.nodeEnv = 'production';
    config.serverUrl = 'https://krishihaat-server.example.com';

    const response = await placeOrder(rahimToken);

    config.nodeEnv = 'test';
    config.serverUrl = savedServerUrl;

    expect(response.status).toBe(201);
    expect(lastSessionForm().get('success_url')).toBe('https://krishihaat-server.example.com/api/payments/success');
    expect(lastSessionForm().get('ipn_url')).toBe('https://krishihaat-server.example.com/api/payments/ipn');
  });

  it('502 when SSLCommerz refuses the session: the order is kept as failed, nothing else changes', async () => {
    config.sslc.storePasswd = 'wrong-password';

    const response = await placeOrder(rahimToken);
    config.sslc.storePasswd = TEST_STORE.storePasswd;

    const tranId = lastSessionForm().get('tran_id');
    const order = await Order.findOne({ tranId }).orFail();
    const batch = await Batch.findById(batchId).orFail();

    expect(response.status).toBe(502);
    expect(response.body.message).toBe('The payment gateway could not start this payment. Please try again.');
    expect(response.body.data).toBeUndefined();
    // The reason from SSLCommerz stays in the server log
    expect(JSON.stringify(response.body)).not.toContain('Store Credential');
    expect(order.status).toBe('failed');
    expect(order.paymentStatus).toBe('unpaid');
    expect(batch.availableKg).toBe(100);
    expect(await Payment.countDocuments({ tranId })).toBe(0);
  });

  it('502 when SSLCommerz cannot be reached, and ordering works again when it is back', async () => {
    const ordersBefore = await Order.countDocuments();
    fakeGateway.isDown = true;

    const failed = await placeOrder(rahimToken);
    const failedOrders = await Order.countDocuments({ status: 'failed' });

    fakeGateway.isDown = false;
    const retried = await placeOrder(rahimToken);

    expect(failed.status).toBe(502);
    expect(failed.body.message).toBe('Could not reach the payment gateway. Please try again.');
    expect(failedOrders).toBeGreaterThanOrEqual(1);
    expect(retried.status).toBe(201);
    expect(retried.body.data.order.status).toBe('pending');
    expect(await Order.countDocuments()).toBe(ordersBefore + 2);
  });
});

describe('The whole journey through the API: order, payment page, callback, result', () => {
  it('order -> verified success callback -> the buyer sees a confirmed, paid order', async () => {
    const journeyBatchId = await createBatch();

    // 1. The buyer places the order and gets the address of the payment page
    const placed = await placeOrder(rahimToken, { batchId: journeyBatchId, quantityKg: 25 });
    const { order, gatewayUrl } = placed.body.data;
    expect(gatewayUrl).toContain('sandbox.sslcommerz.com');

    // 2. The buyer pays, and SSLCommerz sends the browser back to our success URL
    const successUrl = new URL(lastSessionForm().get('success_url') as string);
    const callback = await request(app).post(successUrl.pathname).type('form').send(payAtGateway(order));
    expect(callback.headers.location).toBe(`http://localhost:3000/payment/success?tranId=${order.tranId}`);

    // 3. The result page reads the real state with the buyer's token
    const result = await request(app).get(`/api/orders/my/${order.tranId}`).set(bearer(rahimToken));
    const payments = await request(app).get('/api/payments/my').set(bearer(rahimToken));
    const batch = await Batch.findById(journeyBatchId).orFail();

    expect(result.body.data).toMatchObject({ status: 'confirmed', paymentStatus: 'paid', totalAmount: 2900 });
    expect(payments.body.data[0]).toMatchObject({ tranId: order.tranId, status: 'VALID', amount: 2900 });
    expect(batch.availableKg).toBe(75);
  });

  it('order -> the buyer cancels on the payment page -> cancelled order, stock untouched', async () => {
    const journeyBatchId = await createBatch();
    const placed = await placeOrder(rahimToken, { batchId: journeyBatchId });
    const { order } = placed.body.data;

    const cancelUrl = new URL(lastSessionForm().get('cancel_url') as string);
    const callback = await request(app).post(cancelUrl.pathname).type('form').send({ tran_id: order.tranId });
    const result = await request(app).get(`/api/orders/my/${order.tranId}`).set(bearer(rahimToken));
    const batch = await Batch.findById(journeyBatchId).orFail();

    expect(callback.headers.location).toBe(`http://localhost:3000/payment/cancel?tranId=${order.tranId}`);
    expect(result.body.data).toMatchObject({ status: 'cancelled', paymentStatus: 'unpaid' });
    expect(batch.availableKg).toBe(100);
  });

  it('order -> the payment fails -> failed order with a FAILED payment record', async () => {
    const journeyBatchId = await createBatch();
    const placed = await placeOrder(rahimToken, { batchId: journeyBatchId });
    const { order } = placed.body.data;

    const failUrl = new URL(lastSessionForm().get('fail_url') as string);
    const callback = await request(app).post(failUrl.pathname).type('form').send({ tran_id: order.tranId });
    const result = await request(app).get(`/api/orders/my/${order.tranId}`).set(bearer(rahimToken));
    const payments = await request(app).get('/api/payments/my').set(bearer(rahimToken));

    expect(callback.headers.location).toBe(`http://localhost:3000/payment/fail?tranId=${order.tranId}`);
    expect(result.body.data).toMatchObject({ status: 'failed', paymentStatus: 'unpaid' });
    expect(payments.body.data[0]).toMatchObject({ tranId: order.tranId, status: 'FAILED' });
  });
});
