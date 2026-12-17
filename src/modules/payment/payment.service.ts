import { Batch } from '../batch/batch.model';
import { Order } from '../order/order.model';
import { PaymentGateway, TPaymentValidation } from './payment.gateway';
import { TPaymentResult } from './payment.interface';
import { Payment } from './payment.model';

// MongoDB error code for "this value already exists in a unique index"
const DUPLICATE_KEY = 11000;

// The payment starts in the order module: POST /api/orders saves the order and opens the
// SSLCommerz payment page. This file handles what comes back from SSLCommerz afterwards.

// ---------- SSLCommerz reports a successful payment ----------

// The callback itself is only a claim. We believe it when SSLCommerz confirms the val_id
// and the confirmed transaction is exactly this order: same tranId, same amount, paid in BDT.
const isPaymentOfOrder = (validation: TPaymentValidation, tranId: string, totalAmount: number) => {
  const isAccepted = validation.status === 'VALID' || validation.status === 'VALIDATED';
  const isSameAmount = Math.abs(Number(validation.amount) - totalAmount) < 0.01;

  return isAccepted && validation.tran_id === tranId && validation.currency_type === 'BDT' && isSameAmount;
};

// Returns true when the order has a verified payment (from this call or from an earlier one).
// SSLCommerz can report the same payment more than once (browser redirect, IPN, page refresh),
// so this function must be safe to run many times and at the same moment.
const confirmPayment = async (tranId: string, valId: string) => {
  const order = await Order.findOne({ tranId });

  if (!order) {
    return false;
  }

  // Already handled by an earlier callback: nothing to do
  if (order.paymentStatus !== 'unpaid') {
    return true;
  }

  const validation = await PaymentGateway.validatePayment(valId);

  if (!validation || !isPaymentOfOrder(validation, order.tranId, order.totalAmount)) {
    // Not verified, so nothing is changed. The order stays unpaid.
    return false;
  }

  // 1. Save the payment record. This is the lock against handling one payment twice:
  //    tranId is unique in the payments collection. When a VALID record already exists the
  //    filter finds nothing, MongoDB tries to insert a second record with the same tranId
  //    and the unique index refuses it. A FAILED or CANCELLED record from an earlier attempt
  //    is simply replaced, because a verified payment always wins.
  const savePayment = async () => {
    try {
      await Payment.findOneAndUpdate(
        { tranId, status: { $ne: 'VALID' } },
        {
          orderId: order._id,
          batchId: order.batchId,
          valId,
          amount: order.totalAmount,
          currency: 'BDT',
          status: 'VALID',
          cardType: validation.card_type || '',
          buyerEmail: order.buyerEmail,
          operatorEmail: order.operatorEmail,
          cropName: String(order.cropName),
        },
        { upsert: true, runValidators: true },
      );

      return true;
    } catch (error) {
      if ((error as { code?: number }).code === DUPLICATE_KEY) {
        return false;
      }

      throw error;
    }
  };

  // The index can also refuse us when a fail or cancel callback saved its record at this very
  // moment. That record exists now, so a second try replaces it. If the second try is refused
  // too, the record is a VALID one: another callback is handling (or has handled) this payment.
  const isSaved = (await savePayment()) || (await savePayment());

  if (!isSaved) {
    return true;
  }

  // 2. Take the kg out of the batch in ONE atomic step. The filter and the update run together
  //    inside MongoDB, so two buyers paying at the same moment can never both get the last kg.
  const batch = await Batch.findOneAndUpdate(
    { _id: order.batchId, status: 'open', availableKg: { $gte: order.quantityKg } },
    { $inc: { availableKg: -order.quantityKg } },
    { returnDocument: 'after' },
  );

  // 3. Finish the order. No batch came back = sold out, closed or deleted while the buyer was paying.
  //    The money was really taken, so the order is marked for a refund (done by hand, outside this app).
  const result = batch
    ? ({ status: 'confirmed', paymentStatus: 'paid' } as const)
    : ({ status: 'cancelled', paymentStatus: 'refund_pending' } as const);

  await Order.updateOne({ _id: order._id, paymentStatus: 'unpaid' }, result);

  return true;
};

// ---------- The payment failed or the buyer cancelled ----------

// These callbacks carry no val_id, so they cannot be verified. That is why they are only
// allowed to close an order that is still waiting for payment. A paid order is never touched.
const closeUnpaidOrder = async (tranId: string, result: Exclude<TPaymentResult, 'VALID'>) => {
  const order = await Order.findOneAndUpdate(
    { tranId, status: 'pending', paymentStatus: 'unpaid' },
    { status: result === 'FAILED' ? 'failed' : 'cancelled' },
    { returnDocument: 'after' },
  );

  if (!order) {
    return; // unknown transaction, or the order was already handled
  }

  // $setOnInsert writes only when no payment record exists yet for this tranId
  await Payment.updateOne(
    { tranId },
    {
      $setOnInsert: {
        orderId: order._id,
        batchId: order.batchId,
        amount: order.totalAmount,
        currency: 'BDT',
        status: result,
        buyerEmail: order.buyerEmail,
        operatorEmail: order.operatorEmail,
        cropName: String(order.cropName),
      },
    },
    { upsert: true, runValidators: true },
  );
};

const failPayment = (tranId: string) => closeUnpaidOrder(tranId, 'FAILED');

const cancelPayment = (tranId: string) => closeUnpaidOrder(tranId, 'CANCELLED');

// ---------- Payment history ----------

const getMyPayments = async (buyerEmail: string) => {
  return Payment.find({ buyerEmail }).select('-operatorEmail').sort({ createdAt: -1 });
};

const getAllPayments = async () => {
  return Payment.find().sort({ createdAt: -1 });
};

export const PaymentService = {
  confirmPayment,
  failPayment,
  cancelPayment,
  getMyPayments,
  getAllPayments,
};
