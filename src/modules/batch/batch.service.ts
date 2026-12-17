import { QueryFilter, SortOrder } from 'mongoose';
import AppError from '../../utils/AppError';
import escapeRegex from '../../utils/escapeRegex';
import { Crop } from '../crop/crop.model';
import { Order } from '../order/order.model';
import { TAuthUser } from '../user/user.interface';
import { ALLOWED_STATUS_CHANGES, BATCHES_PER_PAGE } from './batch.constant';
import { TBatch, TBatchStatus } from './batch.interface';
import { Batch } from './batch.model';
import { TBatchQuery, TCreateBatchPayload, TUpdateBatchPayload } from './batch.validation';

// Finds a batch and makes sure it belongs to the logged-in operator.
// The owner is always compared with the email from the verified token.
const getOwnBatch = async (id: string, operatorEmail: string) => {
  const batch = await Batch.findById(id);

  if (!batch) {
    throw new AppError(404, 'Batch not found');
  }

  if (batch.operatorEmail !== operatorEmail) {
    throw new AppError(403, 'Forbidden: this batch belongs to another operator');
  }

  return batch;
};

const createBatch = async (operator: TAuthUser, payload: TCreateBatchPayload) => {
  const crop = await Crop.findById(payload.cropId);

  if (!crop) {
    throw new AppError(404, 'Crop not found');
  }

  if (!crop.isActive) {
    throw new AppError(400, 'This crop is not active. Choose another crop.');
  }

  if (!operator.farmName) {
    throw new AppError(400, 'Add your farm name in your profile before creating a batch');
  }

  return Batch.create({
    ...payload,
    cropId: crop._id,
    cropName: crop.name,
    category: crop.category,
    // Nothing is sold yet, so everything is available
    availableKg: payload.totalKg,
    status: 'open',
    // The owner comes from the logged-in operator, never from the request body
    operatorName: operator.name,
    operatorEmail: operator.email,
    farmName: operator.farmName,
  });
};

// The operator's email is needed inside the API (ownership) but a visitor has no use for it,
// so the two public routes leave it out of their answer
const PUBLIC_FIELDS = '-operatorEmail';

// Public listing: search + filters + sort + pagination, all done by MongoDB (Challenge 1 and 3)
const getAllBatches = async (query: TBatchQuery) => {
  const filter: QueryFilter<TBatch> = { status: 'open' };

  if (query.search) {
    const text = { $regex: escapeRegex(query.search), $options: 'i' };
    filter.$or = [{ title: text }, { cropName: text }];
  }

  if (query.category) {
    filter.category = query.category;
  }

  if (query.district) {
    filter.district = query.district;
  }

  // Newest first unless the visitor picked a sort.
  // _id is the tie-breaker, so two batches with the same price never swap places between pages.
  let sort: Record<string, SortOrder> = { createdAt: -1, _id: -1 };

  if (query.sort === 'price-asc') {
    sort = { pricePerKg: 1, _id: 1 };
  } else if (query.sort === 'price-desc') {
    sort = { pricePerKg: -1, _id: 1 };
  } else if (query.sort === 'harvest-asc') {
    sort = { harvestDate: 1, _id: 1 };
  }

  const page = query.page;
  const skip = (page - 1) * BATCHES_PER_PAGE;

  const [batches, total] = await Promise.all([
    Batch.find(filter).select(PUBLIC_FIELDS).sort(sort).skip(skip).limit(BATCHES_PER_PAGE),
    Batch.countDocuments(filter),
  ]);

  return {
    batches,
    total,
    page,
    totalPages: Math.ceil(total / BATCHES_PER_PAGE),
  };
};

const getSingleBatch = async (id: string) => {
  const batch = await Batch.findById(id).select(PUBLIC_FIELDS);

  if (!batch) {
    throw new AppError(404, 'Batch not found');
  }

  return batch;
};

const getMyBatches = async (operatorEmail: string) => {
  return Batch.find({ operatorEmail }).sort({ createdAt: -1 });
};

const getAllBatchesForAdmin = async () => {
  return Batch.find().sort({ createdAt: -1 });
};

const updateBatch = async (id: string, operatorEmail: string, payload: TUpdateBatchPayload) => {
  const batch = await getOwnBatch(id, operatorEmail);

  if (batch.status !== 'open') {
    throw new AppError(400, `A ${batch.status} batch cannot be edited. Only open batches can be edited.`);
  }

  const soldKg = batch.totalKg - batch.availableKg;
  const newTotalKg = payload.totalKg ?? batch.totalKg;
  const newMinOrderKg = payload.minOrderKg ?? batch.minOrderKg;

  if (newTotalKg < soldKg) {
    throw new AppError(400, `Total kg cannot be less than the ${soldKg} kg already sold`);
  }

  if (newMinOrderKg > newTotalKg) {
    throw new AppError(400, 'Minimum order cannot be more than the total kg');
  }

  // When the total changes, the available stock moves by the same amount.
  // $inc with the availableKg condition keeps this correct even if a payment
  // reduces the stock at the same moment: the stock can never go below zero.
  const changeInKg = newTotalKg - batch.totalKg;

  const updatedBatch = await Batch.findOneAndUpdate(
    { _id: batch._id, operatorEmail, status: 'open', availableKg: { $gte: -changeInKg } },
    { $set: payload, $inc: { availableKg: changeInKg } },
    { returnDocument: 'after', runValidators: true },
  );

  if (!updatedBatch) {
    throw new AppError(400, 'The batch changed while you were editing it. Reload and try again.');
  }

  return updatedBatch;
};

const deleteBatch = async (id: string, operatorEmail: string) => {
  const batch = await getOwnBatch(id, operatorEmail);

  // Orders that were paid for (confirmed, dispatched, delivered or waiting for a refund)
  // still need their batch, so the batch must stay
  const hasPaidOrders = await Order.exists({ batchId: batch._id, paymentStatus: { $ne: 'unpaid' } });

  if (hasPaidOrders) {
    throw new AppError(400, 'This batch has confirmed orders and cannot be deleted');
  }

  await batch.deleteOne();

  return batch;
};

const changeBatchStatus = async (id: string, operatorEmail: string, newStatus: TBatchStatus) => {
  const batch = await getOwnBatch(id, operatorEmail);

  // open -> dispatched, open -> cancelled, dispatched -> delivered. Everything else is refused.
  if (!ALLOWED_STATUS_CHANGES[batch.status].includes(newStatus)) {
    throw new AppError(400, `A batch cannot go from ${batch.status} to ${newStatus}`);
  }

  // The status in the filter makes sure the batch is still in the state we just checked
  const updatedBatch = await Batch.findOneAndUpdate(
    { _id: batch._id, status: batch.status },
    { status: newStatus },
    { returnDocument: 'after' },
  );

  if (!updatedBatch) {
    throw new AppError(400, 'The batch status has just changed. Reload and try again.');
  }

  // The paid orders of the batch follow the batch
  if (newStatus === 'dispatched') {
    await Order.updateMany({ batchId: batch._id, status: 'confirmed' }, { status: 'dispatched' });
  }

  if (newStatus === 'delivered') {
    await Order.updateMany({ batchId: batch._id, status: 'dispatched' }, { status: 'delivered' });
  }

  if (newStatus === 'cancelled') {
    // The buyers already paid, so their money has to go back. We only record that a refund
    // is waiting (refund_pending). The refund itself is not done by this system.
    await Order.updateMany(
      { batchId: batch._id, status: 'confirmed' },
      { status: 'cancelled', paymentStatus: 'refund_pending' },
    );
  }

  return updatedBatch;
};

// Orders an operator has to deliver for one of their own batches.
// Unpaid attempts (pending, failed) are left out: the operator only needs real orders.
const getBatchOrders = async (id: string, operatorEmail: string) => {
  const batch = await getOwnBatch(id, operatorEmail);

  return Order.find({ batchId: batch._id, paymentStatus: { $ne: 'unpaid' } }).sort({ createdAt: -1 });
};

export const BatchService = {
  createBatch,
  getAllBatches,
  getSingleBatch,
  getMyBatches,
  getAllBatchesForAdmin,
  updateBatch,
  deleteBatch,
  changeBatchStatus,
  getBatchOrders,
};
