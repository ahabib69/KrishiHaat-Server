import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import app from '../src/app';
import { Batch } from '../src/modules/batch/batch.model';
import { Crop } from '../src/modules/crop/crop.model';
import { Order } from '../src/modules/order/order.model';
import { Payment } from '../src/modules/payment/payment.model';
import { fakeGateway, payAtGateway, resetFakeGateway, startFakeGateway, TEST_STORE } from './fakeSslcommerz';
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
let mangoId = '';

const CLIENT = 'http://localhost:3000';

// Every test gets its own batch: 100 kg, 110 taka per kg, delivery 150 taka
const createBatch = async (changes: Record<string, unknown> = {}) => {
  const response = await request(app)
    .post('/api/batches')
    .set(bearer(operatorToken))
    .send(batchPayload(mangoId, changes));

  return response.body.data._id as string;
};

// An order that is waiting for payment, the way POST /api/orders leaves it
const pendingOrder = (batchId: string, quantityKg = 20, buyerEmail = validBuyer.email) => {
  return saveOrder(batchId, buyerEmail, quantityKg, false);
};

// SSLCommerz posts an HTML form to the callback URLs
const callback = (path: 'success' | 'fail' | 'cancel' | 'ipn', form: Record<string, string>) => {
  return request(app).post(`/api/payments/${path}`).type('form').send(form);
};

const getState = async (orderId: unknown, batchId: string) => {
  const order = await Order.findById(orderId).orFail();
  const batch = await Batch.findById(batchId);
  const payments = await Payment.find({ tranId: order.tranId });

  return { order, availableKg: batch?.availableKg, payments };
};

beforeAll(async () => {
  await connectTestDB();
  await Order.init();
  await Payment.init();
  startFakeGateway();

  operatorToken = await createAccount(validOperator, { isVerified: true });
  adminToken = await createAccount(adminAccount, { role: 'admin' });

  const mango = await Crop.create(cropPayload());
  mangoId = mango._id.toString();
});

beforeEach(() => {
  resetFakeGateway();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.mocked(console.error).mockRestore();
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await closeTestDB();
});

describe('POST /api/payments/success - a verified payment', () => {
  it('confirms the order, takes the kg out of the stock and saves the payment', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);
    const payment = payAtGateway(order);

    const response = await callback('success', payment);
    const state = await getState(order._id, batchId);

    expect(response.status).toBe(303);
    expect(response.headers.location).toBe(`${CLIENT}/payment/success?tranId=${order.tranId}`);
    expect(state.order.status).toBe('confirmed');
    expect(state.order.paymentStatus).toBe('paid');
    expect(state.availableKg).toBe(80);
    expect(state.payments).toHaveLength(1);
    expect(state.payments[0]).toMatchObject({
      tranId: order.tranId,
      valId: payment.val_id,
      amount: 2350,
      currency: 'BDT',
      status: 'VALID',
      cardType: 'BKASH-BKash',
      buyerEmail: validBuyer.email,
      operatorEmail: validOperator.email,
      cropName: 'Himsagar Mango',
    });
    expect(state.payments[0].orderId.toString()).toBe(order._id.toString());
    expect(state.payments[0].batchId.toString()).toBe(batchId);
  });

  it('asks SSLCommerz about the val_id with the store credentials from the server', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId);
    const payment = payAtGateway(order);

    await callback('success', payment);

    expect(fakeGateway.validationRequests).toHaveLength(1);
    expect(fakeGateway.validationRequests[0].get('val_id')).toBe(payment.val_id);
    expect(fakeGateway.validationRequests[0].get('store_id')).toBe(TEST_STORE.storeId);
    expect(fakeGateway.validationRequests[0].get('store_passwd')).toBe(TEST_STORE.storePasswd);
  });

  it('also accepts the status VALIDATED (SSLCommerz answers this when a payment is checked again)', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId);
    const payment = payAtGateway(order, { status: 'VALIDATED' });

    await callback('success', payment);
    const state = await getState(order._id, batchId);

    expect(state.order.paymentStatus).toBe('paid');
    expect(state.availableKg).toBe(80);
  });

  it('works when the request comes from the SSLCommerz website (a different origin than our frontend)', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId);

    const response = await callback('success', payAtGateway(order)).set('Origin', 'https://sandbox.sslcommerz.com');
    const state = await getState(order._id, batchId);

    expect(response.status).toBe(303);
    expect(state.order.paymentStatus).toBe('paid');
  });

  it('never shows the store credentials in the redirect', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId);
    const response = await callback('success', payAtGateway(order));

    const responseText = JSON.stringify(response.headers) + response.text;

    expect(responseText).not.toContain(TEST_STORE.storeId);
    expect(responseText).not.toContain(TEST_STORE.storePasswd);
  });

  it('counts the paid order in the admin and operator statistics', async () => {
    const before = await request(app).get('/api/admin/stats').set(bearer(adminToken));

    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);
    await callback('success', payAtGateway(order));

    const after = await request(app).get('/api/admin/stats').set(bearer(adminToken));
    const operatorStats = await request(app).get('/api/operator/stats').set(bearer(operatorToken));

    expect(after.body.data.totalRevenue - before.body.data.totalRevenue).toBe(2350);
    expect(operatorStats.body.data.revenue).toBe(after.body.data.totalRevenue);
  });
});

describe('POST /api/payments/success - a callback that cannot be verified changes nothing', () => {
  // Each case posts to the success URL, exactly like a real success callback would
  const expectNothingChanged = async (orderId: unknown, batchId: string, response: request.Response) => {
    const state = await getState(orderId, batchId);

    expect(response.status).toBe(303);
    expect(response.headers.location).toBe(`${CLIENT}/payment/fail?tranId=${state.order.tranId}`);
    expect(state.order.status).toBe('pending');
    expect(state.order.paymentStatus).toBe('unpaid');
    expect(state.availableKg).toBe(100);
    expect(state.payments).toHaveLength(0);
  };

  it('a made-up callback: SSLCommerz does not know the val_id', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId);

    const response = await callback('success', {
      status: 'VALID',
      tran_id: order.tranId,
      val_id: 'MADE-UP-VAL-ID',
      amount: '2350.00',
      currency_type: 'BDT',
    });

    await expectNothingChanged(order._id, batchId, response);
    expect(fakeGateway.validationRequests).toHaveLength(1);
  });

  it('no val_id at all: SSLCommerz is not even asked', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId);

    const response = await callback('success', { status: 'VALID', tran_id: order.tranId, amount: '2350.00' });

    await expectNothingChanged(order._id, batchId, response);
    expect(fakeGateway.validationRequests).toHaveLength(0);
  });

  it('the buyer paid less than the order total', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId);
    const payment = payAtGateway(order, { amount: '10.00' });

    // The callback body claims the full amount, but only the answer from SSLCommerz counts
    const response = await callback('success', { ...payment, amount: '2350.00' });

    await expectNothingChanged(order._id, batchId, response);
  });

  it('the payment was not made in BDT', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId);
    const payment = payAtGateway(order, { currency_type: 'USD' });

    const response = await callback('success', payment);

    await expectNothingChanged(order._id, batchId, response);
  });

  it('a real val_id that belongs to another (cheaper) order', async () => {
    const batchId = await createBatch({ minOrderKg: 1 });
    const cheapOrder = await pendingOrder(batchId, 1);
    const bigOrder = await pendingOrder(batchId, 50);
    const cheapPayment = payAtGateway(cheapOrder);

    const response = await callback('success', { ...cheapPayment, tran_id: bigOrder.tranId });

    await expectNothingChanged(bigOrder._id, batchId, response);
  });

  it('one real payment cannot confirm a second order with the same total', async () => {
    const batchId = await createBatch();
    const paidOrder = await pendingOrder(batchId, 20);
    const otherOrder = await pendingOrder(batchId, 20); // same 2350 taka
    const payment = payAtGateway(paidOrder);

    await callback('success', payment);
    const replay = await callback('success', { ...payment, tran_id: otherOrder.tranId });

    const other = await Order.findById(otherOrder._id).orFail();
    const batch = await Batch.findById(batchId).orFail();

    expect(replay.headers.location).toBe(`${CLIENT}/payment/fail?tranId=${otherOrder.tranId}`);
    expect(other.status).toBe('pending');
    expect(other.paymentStatus).toBe('unpaid');
    expect(batch.availableKg).toBe(80); // only the paid 20 kg left the stock
    expect(await Payment.countDocuments({ batchId })).toBe(1);
  });

  it('SSLCommerz says the transaction failed', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId);
    const payment = payAtGateway(order, { status: 'FAILED' });

    const response = await callback('success', { ...payment, status: 'VALID' });

    await expectNothingChanged(order._id, batchId, response);
  });

  it('SSLCommerz cannot be reached', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId);
    const payment = payAtGateway(order);
    fakeGateway.isDown = true;

    const response = await callback('success', payment);

    await expectNothingChanged(order._id, batchId, response);

    // Nothing was lost: when the same report arrives again later, the order is confirmed
    fakeGateway.isDown = false;
    await callback('ipn', payment);
    const state = await getState(order._id, batchId);

    expect(state.order.paymentStatus).toBe('paid');
    expect(state.availableKg).toBe(80);
  });

  it('an unknown tran_id: redirect to the fail page, SSLCommerz is not asked', async () => {
    const response = await callback('success', { tran_id: 'KH-DOES-NOT-EXIST', val_id: 'VAL-X' });

    expect(response.status).toBe(303);
    expect(response.headers.location).toBe(`${CLIENT}/payment/fail?tranId=KH-DOES-NOT-EXIST`);
    expect(fakeGateway.validationRequests).toHaveLength(0);
  });

  it('an empty body or a field that is sent twice does not crash the server', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId);
    const payment = payAtGateway(order);

    const empty = await request(app).post('/api/payments/success');
    const repeated = await request(app)
      .post('/api/payments/success')
      .type('form')
      .send(`tran_id=${order.tranId}&tran_id=OTHER&val_id=${payment.val_id}`);

    for (const response of [empty, repeated]) {
      expect(response.status).toBe(303);
      expect(response.headers.location).toBe(`${CLIENT}/payment/fail?tranId=`);
    }

    const state = await getState(order._id, batchId);
    expect(state.order.paymentStatus).toBe('unpaid');
    expect(state.availableKg).toBe(100);
  });

  it('encodes the tran_id before it is put into the redirect address', async () => {
    const response = await callback('success', { tran_id: 'x&admin=1 #top', val_id: 'VAL-X' });

    expect(response.headers.location).toBe(`${CLIENT}/payment/fail?tranId=x%26admin%3D1%20%23top`);
  });

  it('the callback URLs only answer POST requests', async () => {
    const response = await request(app).get('/api/payments/success');

    expect(response.status).toBe(404);
  });
});

describe('Challenge 4 - repeated callbacks are harmless (idempotent)', () => {
  it('the same success callback twice: stock is taken once and one payment is saved', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);
    const payment = payAtGateway(order);

    const first = await callback('success', payment);
    const second = await callback('success', payment);
    const state = await getState(order._id, batchId);

    expect(first.headers.location).toBe(`${CLIENT}/payment/success?tranId=${order.tranId}`);
    expect(second.headers.location).toBe(first.headers.location);
    expect(state.availableKg).toBe(80);
    expect(state.payments).toHaveLength(1);
    expect(state.order.status).toBe('confirmed');
    // The second callback found the order already paid and did not even ask SSLCommerz again
    expect(fakeGateway.validationRequests).toHaveLength(1);
  });

  it('IPN and browser redirect for the same payment: handled once', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);
    const payment = payAtGateway(order);

    const ipn = await callback('ipn', payment);
    const browser = await callback('success', payment);
    const state = await getState(order._id, batchId);

    expect(ipn.status).toBe(200);
    expect(browser.headers.location).toBe(`${CLIENT}/payment/success?tranId=${order.tranId}`);
    expect(state.availableKg).toBe(80);
    expect(state.payments).toHaveLength(1);
  });

  it('eight copies of the same callback at the same moment: stock is still taken once', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);
    const payment = payAtGateway(order);

    const responses = await Promise.all(
      Array.from({ length: 8 }, (_, index) => callback(index % 2 === 0 ? 'success' : 'ipn', payment)),
    );
    const state = await getState(order._id, batchId);

    // Every browser copy lands on the success page, none of them sees an error
    for (const response of responses.filter((item) => item.status === 303)) {
      expect(response.headers.location).toBe(`${CLIENT}/payment/success?tranId=${order.tranId}`);
    }

    expect(responses.every((response) => response.status === 303 || response.status === 200)).toBe(true);
    expect(state.availableKg).toBe(80);
    expect(state.payments).toHaveLength(1);
    expect(state.order.status).toBe('confirmed');
    expect(state.order.paymentStatus).toBe('paid');
  });

  it('a success callback for an order that is waiting for a refund does not confirm it', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);
    const payment = payAtGateway(order);

    await Batch.updateOne({ _id: batchId }, { status: 'cancelled' });
    await callback('success', payment);

    // The operator cannot reopen a cancelled batch, but even if the stock came back the money is already marked for refund
    await Batch.updateOne({ _id: batchId }, { status: 'open' });
    await callback('success', payment);
    const state = await getState(order._id, batchId);

    expect(state.order.status).toBe('cancelled');
    expect(state.order.paymentStatus).toBe('refund_pending');
    expect(state.availableKg).toBe(100);
    expect(state.payments).toHaveLength(1);
  });
});

describe('Challenge 4 - atomic stock deduction (no overselling)', () => {
  it('two buyers pay for the last kg at the same moment: one is confirmed, the other gets refund_pending', async () => {
    const batchId = await createBatch(); // 100 kg
    const rahimOrder = await pendingOrder(batchId, 60, validBuyer.email);
    const sadiaOrder = await pendingOrder(batchId, 60, secondBuyer.email);

    await Promise.all([
      callback('success', payAtGateway(rahimOrder)),
      callback('success', payAtGateway(sadiaOrder)),
    ]);

    const orders = await Order.find({ batchId }).sort({ status: 1 });
    const batch = await Batch.findById(batchId).orFail();

    expect(orders.map((order) => `${order.status}/${order.paymentStatus}`)).toEqual([
      'cancelled/refund_pending',
      'confirmed/paid',
    ]);
    // 100 - 60 = 40. The second 60 kg was never taken, so the stock did not go below zero.
    expect(batch.availableKg).toBe(40);
    // Both buyers really paid, so both payments are on record (one of them must be refunded)
    expect(await Payment.countDocuments({ batchId, status: 'VALID' })).toBe(2);
  });

  it('twelve buyers pay 10 kg each for a batch with 100 kg: exactly ten are confirmed', async () => {
    const batchId = await createBatch();
    const orders = [];

    for (let buyer = 1; buyer <= 12; buyer += 1) {
      orders.push(await pendingOrder(batchId, 10, `buyer${buyer}@example.com`));
    }

    await Promise.all(orders.map((order) => callback('success', payAtGateway(order))));

    const batch = await Batch.findById(batchId).orFail();

    expect(await Order.countDocuments({ batchId, status: 'confirmed', paymentStatus: 'paid' })).toBe(10);
    expect(await Order.countDocuments({ batchId, status: 'cancelled', paymentStatus: 'refund_pending' })).toBe(2);
    expect(batch.availableKg).toBe(0);
    expect(await Payment.countDocuments({ batchId, status: 'VALID' })).toBe(12);
  });

  it('a payment for more kg than is left: refund_pending, and the remaining stock is not touched', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 30);
    await Batch.updateOne({ _id: batchId }, { availableKg: 25 });

    const response = await callback('success', payAtGateway(order));
    const state = await getState(order._id, batchId);

    // The buyer still lands on the success page: the page reads the order and explains the refund
    expect(response.headers.location).toBe(`${CLIENT}/payment/success?tranId=${order.tranId}`);
    expect(state.order.status).toBe('cancelled');
    expect(state.order.paymentStatus).toBe('refund_pending');
    expect(state.availableKg).toBe(25);
    expect(state.payments[0].status).toBe('VALID');
  });

  it('a payment for exactly the last kg sells the batch out', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 100);

    await callback('success', payAtGateway(order));
    const state = await getState(order._id, batchId);

    expect(state.order.status).toBe('confirmed');
    expect(state.availableKg).toBe(0);
  });

  it.each(['cancelled', 'dispatched', 'delivered'])(
    'the batch became %s while the buyer was paying: refund_pending, stock unchanged',
    async (status) => {
      const batchId = await createBatch();
      const order = await pendingOrder(batchId, 20);
      await Batch.updateOne({ _id: batchId }, { status });

      await callback('success', payAtGateway(order));
      const state = await getState(order._id, batchId);

      expect(state.order.status).toBe('cancelled');
      expect(state.order.paymentStatus).toBe('refund_pending');
      expect(state.availableKg).toBe(100);
      expect(state.payments[0].status).toBe('VALID');
    },
  );

  it('the batch was deleted while the buyer was paying: refund_pending', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);
    await Batch.deleteOne({ _id: batchId });

    await callback('success', payAtGateway(order));
    const state = await getState(order._id, batchId);

    expect(state.order.status).toBe('cancelled');
    expect(state.order.paymentStatus).toBe('refund_pending');
    expect(state.payments).toHaveLength(1);
  });

  it('an order waiting for a refund is not counted as revenue', async () => {
    const before = await request(app).get('/api/admin/stats').set(bearer(adminToken));

    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);
    await Batch.updateOne({ _id: batchId }, { status: 'cancelled' });
    await callback('success', payAtGateway(order));

    const after = await request(app).get('/api/admin/stats').set(bearer(adminToken));

    expect(after.body.data.totalRevenue).toBe(before.body.data.totalRevenue);
  });
});

describe('POST /api/payments/fail', () => {
  it('marks the order failed and unpaid, saves a FAILED payment and redirects to /payment/fail', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);

    const response = await callback('fail', { tran_id: order.tranId, status: 'FAILED' });
    const state = await getState(order._id, batchId);

    expect(response.status).toBe(303);
    expect(response.headers.location).toBe(`${CLIENT}/payment/fail?tranId=${order.tranId}`);
    expect(state.order.status).toBe('failed');
    expect(state.order.paymentStatus).toBe('unpaid');
    expect(state.availableKg).toBe(100);
    expect(state.payments).toHaveLength(1);
    expect(state.payments[0]).toMatchObject({
      status: 'FAILED',
      valId: '',
      amount: 2350,
      currency: 'BDT',
      buyerEmail: validBuyer.email,
      operatorEmail: validOperator.email,
      cropName: 'Himsagar Mango',
    });
  });

  it('a repeated fail callback saves nothing new', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId);

    await Promise.all([
      callback('fail', { tran_id: order.tranId }),
      callback('fail', { tran_id: order.tranId }),
      callback('fail', { tran_id: order.tranId }),
    ]);
    const state = await getState(order._id, batchId);

    expect(state.order.status).toBe('failed');
    expect(state.payments).toHaveLength(1);
  });

  it('cannot undo a paid order (for example a fake fail request sent after the payment)', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);
    await callback('success', payAtGateway(order));

    const response = await callback('fail', { tran_id: order.tranId });
    const state = await getState(order._id, batchId);

    expect(response.status).toBe(303);
    expect(state.order.status).toBe('confirmed');
    expect(state.order.paymentStatus).toBe('paid');
    expect(state.availableKg).toBe(80);
    expect(state.payments).toHaveLength(1);
    expect(state.payments[0].status).toBe('VALID');
  });

  it('an unknown tran_id saves nothing', async () => {
    const paymentsBefore = await Payment.countDocuments();
    const response = await callback('fail', { tran_id: 'KH-DOES-NOT-EXIST' });

    expect(response.status).toBe(303);
    expect(response.headers.location).toBe(`${CLIENT}/payment/fail?tranId=KH-DOES-NOT-EXIST`);
    expect(await Payment.countDocuments()).toBe(paymentsBefore);
  });

  it('a verified payment still wins after a fail was recorded: one payment record, now VALID', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);
    const payment = payAtGateway(order);

    await callback('fail', { tran_id: order.tranId });
    const response = await callback('success', payment);
    const state = await getState(order._id, batchId);

    expect(response.headers.location).toBe(`${CLIENT}/payment/success?tranId=${order.tranId}`);
    expect(state.order.status).toBe('confirmed');
    expect(state.order.paymentStatus).toBe('paid');
    expect(state.availableKg).toBe(80);
    expect(state.payments).toHaveLength(1);
    expect(state.payments[0]).toMatchObject({ status: 'VALID', valId: payment.val_id, cardType: 'BKASH-BKash' });
  });

  it('a fail and a verified success at the same moment: the payment is never lost', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);
    const payment = payAtGateway(order);

    await Promise.all([callback('fail', { tran_id: order.tranId }), callback('success', payment)]);
    const state = await getState(order._id, batchId);

    expect(state.order.status).toBe('confirmed');
    expect(state.order.paymentStatus).toBe('paid');
    expect(state.availableKg).toBe(80);
    expect(state.payments).toHaveLength(1);
    expect(state.payments[0].status).toBe('VALID');
  });

  it('a FAILED record saved in the same instant as the VALID one does not lose the payment', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);
    const payment = payAtGateway(order);

    // This collision cannot be timed from a test, so the first try to save the VALID record is
    // replaced by what happens in that case: the fail callback's record appears and MongoDB refuses ours.
    const collide = async () => {
      await Order.updateOne({ _id: order._id }, { status: 'failed' });
      await Payment.create({
        orderId: order._id,
        batchId: order.batchId,
        tranId: order.tranId,
        amount: order.totalAmount,
        currency: 'BDT',
        status: 'FAILED',
        buyerEmail: order.buyerEmail,
        operatorEmail: order.operatorEmail,
        cropName: 'Mango',
      });

      throw Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });
    };
    const save = vi.spyOn(Payment, 'findOneAndUpdate').mockImplementationOnce(collide as never);

    const response = await callback('success', payment);
    save.mockRestore();
    const state = await getState(order._id, batchId);

    expect(response.headers.location).toBe(`${CLIENT}/payment/success?tranId=${order.tranId}`);
    expect(state.order.status).toBe('confirmed');
    expect(state.order.paymentStatus).toBe('paid');
    expect(state.availableKg).toBe(80);
    expect(state.payments).toHaveLength(1);
    expect(state.payments[0]).toMatchObject({ status: 'VALID', valId: payment.val_id });
  });
});

describe('POST /api/payments/cancel', () => {
  it('marks the order cancelled, saves a CANCELLED payment and redirects to /payment/cancel', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);

    const response = await callback('cancel', { tran_id: order.tranId, status: 'CANCELLED' });
    const state = await getState(order._id, batchId);

    expect(response.status).toBe(303);
    expect(response.headers.location).toBe(`${CLIENT}/payment/cancel?tranId=${order.tranId}`);
    expect(state.order.status).toBe('cancelled');
    expect(state.order.paymentStatus).toBe('unpaid');
    expect(state.availableKg).toBe(100);
    expect(state.payments).toHaveLength(1);
    expect(state.payments[0]).toMatchObject({ status: 'CANCELLED', valId: '', amount: 2350 });
  });

  it('does not change an order that already failed', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId);

    await callback('fail', { tran_id: order.tranId });
    await callback('cancel', { tran_id: order.tranId });
    const state = await getState(order._id, batchId);

    expect(state.order.status).toBe('failed');
    expect(state.payments).toHaveLength(1);
    expect(state.payments[0].status).toBe('FAILED');
  });

  it('cannot cancel a paid order', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);
    await callback('success', payAtGateway(order));

    await callback('cancel', { tran_id: order.tranId });
    const state = await getState(order._id, batchId);

    expect(state.order.status).toBe('confirmed');
    expect(state.order.paymentStatus).toBe('paid');
    expect(state.payments[0].status).toBe('VALID');
  });

  it('an unknown or missing tran_id saves nothing', async () => {
    const paymentsBefore = await Payment.countDocuments();

    const unknown = await callback('cancel', { tran_id: 'KH-DOES-NOT-EXIST' });
    const missing = await request(app).post('/api/payments/cancel');

    expect(unknown.status).toBe(303);
    expect(missing.status).toBe(303);
    expect(missing.headers.location).toBe(`${CLIENT}/payment/cancel?tranId=`);
    expect(await Payment.countDocuments()).toBe(paymentsBefore);
  });
});

describe('POST /api/payments/ipn', () => {
  it('confirms a verified payment without a browser and answers 200', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);

    const response = await callback('ipn', payAtGateway(order));
    const state = await getState(order._id, batchId);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true, message: 'Notification received' });
    expect(state.order.status).toBe('confirmed');
    expect(state.order.paymentStatus).toBe('paid');
    expect(state.availableKg).toBe(80);
    expect(state.payments).toHaveLength(1);
  });

  it('changes nothing for a notification that SSLCommerz does not confirm', async () => {
    const batchId = await createBatch();
    const order = await pendingOrder(batchId, 20);

    const response = await callback('ipn', { status: 'VALID', tran_id: order.tranId, val_id: 'MADE-UP' });
    const state = await getState(order._id, batchId);

    expect(response.status).toBe(200);
    expect(state.order.status).toBe('pending');
    expect(state.order.paymentStatus).toBe('unpaid');
    expect(state.availableKg).toBe(100);
    expect(state.payments).toHaveLength(0);
  });
});
