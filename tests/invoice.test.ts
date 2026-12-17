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
let rahimToken = '';
let sadiaToken = '';

let batchId = '';
let paidTranId = '';
let pendingTranId = '';
let failedTranId = '';
let cancelledTranId = '';
let sadiaTranId = '';

const callback = (path: 'success' | 'fail' | 'cancel', form: Record<string, string>) => {
  return request(app).post(`/api/payments/${path}`).type('form').send(form);
};

// responseType('blob') makes supertest keep the file as a Buffer instead of trying to read it as text
const downloadInvoice = (tranId: string, token: string) => {
  return request(app).get(`/api/orders/my/${tranId}/invoice`).set(bearer(token)).responseType('blob');
};

// A PDF file starts with "%PDF-" and ends with "%%EOF". Page objects are not compressed, so they can be counted.
const readPdf = (body: Buffer) => {
  const text = body.toString('latin1');

  return {
    text,
    isPdf: text.startsWith('%PDF-') && text.trimEnd().endsWith('%%EOF'),
    pages: text.match(/\/Type \/Page\b/g)?.length ?? 0,
  };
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
  batchId = batchResponse.body.data._id as string;

  // Paid through the real callback route, so the payment record is the one the payment flow writes
  const paid = await saveOrder(batchId, validBuyer.email, 20, false);
  await callback('success', payAtGateway(paid));

  const sadiaPaid = await saveOrder(batchId, secondBuyer.email, 10, false);
  await callback('success', payAtGateway(sadiaPaid));

  const pending = await saveOrder(batchId, validBuyer.email, 10, false);

  const failed = await saveOrder(batchId, validBuyer.email, 30, false);
  await callback('fail', { tran_id: failed.tranId });

  const cancelled = await saveOrder(batchId, validBuyer.email, 40, false);
  await callback('cancel', { tran_id: cancelled.tranId });

  paidTranId = paid.tranId;
  sadiaTranId = sadiaPaid.tranId;
  pendingTranId = pending.tranId;
  failedTranId = failed.tranId;
  cancelledTranId = cancelled.tranId;
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await closeTestDB();
});

describe('GET /api/orders/my/:tranId/invoice', () => {
  it('401 without a token', async () => {
    const response = await request(app).get(`/api/orders/my/${paidTranId}/invoice`);

    expect(response.status).toBe(401);
    expect(response.headers['content-type']).toContain('application/json');
  });

  it('sends the invoice of an own paid order as a one-page PDF file', async () => {
    const response = await downloadInvoice(paidTranId, rahimToken);
    const pdf = readPdf(response.body);

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('application/pdf');
    expect(response.headers['content-disposition']).toBe(`attachment; filename="krishihaat-invoice-${paidTranId}.pdf"`);
    expect(response.headers['cache-control']).toBe('private, no-store');
    expect(pdf.isPdf).toBe(true);
    expect(pdf.pages).toBe(1);
    // The title saved inside the file names the order it belongs to
    expect(pdf.text).toContain(`KrishiHaat invoice ${paidTranId}`);
  });

  it("404 for another buyer's order, also for the operator of the batch and the admin", async () => {
    const asOtherBuyer = await downloadInvoice(paidTranId, sadiaToken);
    const asOperator = await downloadInvoice(paidTranId, operatorToken);
    const asAdmin = await downloadInvoice(paidTranId, adminToken);

    for (const response of [asOtherBuyer, asOperator, asAdmin]) {
      expect(response.status).toBe(404);
      expect(response.headers['content-type']).toContain('application/json');
      expect(response.headers['content-disposition']).toBeUndefined();
      expect(JSON.parse(response.body.toString()).message).toBe('Order not found');
    }
  });

  it('ignores an email in the query string', async () => {
    const response = await request(app)
      .get(`/api/orders/my/${sadiaTranId}/invoice?email=${secondBuyer.email}&buyerEmail=${secondBuyer.email}`)
      .set(bearer(rahimToken));

    expect(response.status).toBe(404);
  });

  it('404 for a tranId that does not exist', async () => {
    const response = await request(app).get('/api/orders/my/KH-DOES-NOT-EXIST/invoice').set(bearer(rahimToken));

    expect(response.status).toBe(404);
    expect(response.body.message).toBe('Order not found');
  });

  it('400 for an order that was never paid: pending, failed or cancelled at the gateway', async () => {
    for (const tranId of [pendingTranId, failedTranId, cancelledTranId]) {
      const response = await request(app).get(`/api/orders/my/${tranId}/invoice`).set(bearer(rahimToken));

      expect(response.status).toBe(400);
      expect(response.body).toMatchObject({
        success: false,
        message: 'An invoice is available only for a paid order',
      });
    }
  });

  it('404 when a paid order has no confirmed payment record', async () => {
    // Cannot happen through the payment flow (the record is saved first), so the order is written by hand
    const orphan = await saveOrder(batchId, validBuyer.email, 10, true);
    const response = await request(app).get(`/api/orders/my/${orphan.tranId}/invoice`).set(bearer(rahimToken));

    expect(response.status).toBe(404);
    expect(response.body.message).toBe('The payment of this order was not found');
  });

  it('prints a name and an address written in Bangla', async () => {
    await Order.updateOne(
      { tranId: paidTranId },
      { buyerName: 'রহিম উদ্দিন', deliveryAddress: 'বাড়ি ১০, রোড ২, ধানমন্ডি, ঢাকা' },
    );

    const response = await downloadInvoice(paidTranId, rahimToken);
    const pdf = readPdf(response.body);

    expect(response.status).toBe(200);
    expect(pdf.isPdf).toBe(true);
    expect(pdf.pages).toBe(1);
  });

  it('downloading an invoice changes nothing in the database', async () => {
    const before = {
      order: await Order.findOne({ tranId: paidTranId }).lean(),
      payments: await Payment.countDocuments(),
    };

    await downloadInvoice(paidTranId, rahimToken);
    await downloadInvoice(paidTranId, rahimToken);

    expect(await Order.findOne({ tranId: paidTranId }).lean()).toEqual(before.order);
    expect(await Payment.countDocuments()).toBe(before.payments);
  });

  it('is still available after the batch was cancelled, when the order waits for a refund', async () => {
    const cancelBatch = await request(app)
      .patch(`/api/batches/${batchId}/status`)
      .set(bearer(operatorToken))
      .send({ status: 'cancelled' });
    const order = await Order.findOne({ tranId: sadiaTranId }).orFail();
    const response = await downloadInvoice(sadiaTranId, sadiaToken);
    const pdf = readPdf(response.body);

    expect(cancelBatch.status).toBe(200);
    expect(order.paymentStatus).toBe('refund_pending');
    expect(response.status).toBe(200);
    expect(pdf.isPdf).toBe(true);
    expect(pdf.pages).toBe(1);
  });
});
