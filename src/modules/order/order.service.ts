import { randomBytes } from 'crypto';
import AppError from '../../utils/AppError';
import { Batch } from '../batch/batch.model';
import { PaymentGateway } from '../payment/payment.gateway';
import { Payment } from '../payment/payment.model';
import { TAuthUser } from '../user/user.interface';
import { TOrder } from './order.interface';
import { Order } from './order.model';
import { TCreateOrderPayload } from './order.validation';

// Our own ID for the payment, for example KH-1767225600000-9F3A1C2B.
// The orders collection has a unique index on tranId.
const createTranId = () => {
  return `KH-${Date.now()}-${randomBytes(4).toString('hex').toUpperCase()}`;
};

const createOrder = async (buyer: TAuthUser, payload: TCreateOrderPayload) => {
  const batch = await Batch.findById(payload.batchId);

  if (!batch) {
    throw new AppError(404, 'Batch not found');
  }

  if (batch.status !== 'open') {
    throw new AppError(400, 'This batch is no longer open for orders');
  }

  if (batch.harvestDate.getTime() < Date.now()) {
    throw new AppError(400, 'The harvest date of this batch has passed. Ordering is closed.');
  }

  if (batch.availableKg === 0) {
    throw new AppError(400, 'This batch is sold out');
  }

  if (payload.quantityKg < batch.minOrderKg) {
    throw new AppError(400, `The minimum order for this batch is ${batch.minOrderKg} kg`);
  }

  if (payload.quantityKg > batch.availableKg) {
    throw new AppError(400, `Only ${batch.availableKg} kg is left in this batch`);
  }

  // The total is always calculated here from the price saved in the database.
  // Any total, price or delivery charge sent by the browser is ignored.
  const totalAmount = payload.quantityKg * batch.pricePerKg + batch.deliveryCharge;

  // Checked before anything is saved, so no order is created when online payment is not set up
  PaymentGateway.checkIsReady();

  // availableKg is NOT changed here. The stock goes down only after the payment
  // is validated (payment module), so an unpaid order never holds stock.
  const order = await Order.create({
    batchId: batch._id,
    // Snapshot of the batch, so the order history stays the same if the batch is edited later
    batchTitle: batch.title,
    cropName: batch.cropName,
    image: batch.image,
    harvestDate: batch.harvestDate,
    operatorEmail: batch.operatorEmail,
    farmName: batch.farmName,
    // The buyer is the logged-in user from the verified token
    buyerName: buyer.name,
    buyerEmail: buyer.email,
    buyerPhone: payload.buyerPhone,
    deliveryAddress: payload.deliveryAddress,
    deliveryDistrict: payload.deliveryDistrict,
    quantityKg: payload.quantityKg,
    pricePerKg: batch.pricePerKg,
    deliveryCharge: batch.deliveryCharge,
    totalAmount,
    status: 'pending',
    paymentStatus: 'unpaid',
    tranId: createTranId(),
  });

  // Ask SSLCommerz for a payment page for exactly the total saved above.
  // One order = one tranId = one payment page.
  try {
    const gatewayUrl = await PaymentGateway.createSession({
      tranId: order.tranId,
      totalAmount: order.totalAmount,
      productName: batch.title,
      customerName: order.buyerName,
      customerEmail: order.buyerEmail,
      customerPhone: order.buyerPhone,
      customerAddress: order.deliveryAddress,
      customerCity: order.deliveryDistrict,
    });

    // The operator's email stays inside the API, like in the order history below
    const orderForBuyer: Partial<TOrder> = order.toObject();
    delete orderForBuyer.operatorEmail;

    return { order: orderForBuyer, gatewayUrl };
  } catch (error) {
    // The buyer never reached the payment page, so this order can never be paid
    await Order.updateOne({ _id: order._id }, { status: 'failed' });

    throw error;
  }
};

// A buyer sees the farm name of an order, not the operator's email
const getMyOrders = async (buyerEmail: string) => {
  return Order.find({ buyerEmail }).select('-operatorEmail').sort({ createdAt: -1 });
};

// The buyer's email is part of the search, so a tranId of someone else's order finds nothing
const getMyOrderByTranId = async (buyerEmail: string, tranId: string) => {
  const order = await Order.findOne({ tranId, buyerEmail }).select('-operatorEmail');

  if (!order) {
    throw new AppError(404, 'Order not found');
  }

  return order;
};

// The order and its confirmed payment, for the invoice. An order gets an invoice only after
// SSLCommerz confirmed the payment, so an unpaid, failed or cancelled attempt has none.
const getMyInvoiceData = async (buyerEmail: string, tranId: string) => {
  const order = await Order.findOne({ tranId, buyerEmail });

  if (!order) {
    throw new AppError(404, 'Order not found');
  }

  if (order.paymentStatus === 'unpaid') {
    throw new AppError(400, 'An invoice is available only for a paid order');
  }

  const payment = await Payment.findOne({ tranId, status: 'VALID' });

  if (!payment) {
    throw new AppError(404, 'The payment of this order was not found');
  }

  return { order, payment };
};

export const OrderService = {
  createOrder,
  getMyOrders,
  getMyOrderByTranId,
  getMyInvoiceData,
};
