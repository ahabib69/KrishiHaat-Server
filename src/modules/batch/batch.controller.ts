import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { TAuthUser } from '../user/user.interface';
import { BatchService } from './batch.service';
import { BatchValidation } from './batch.validation';

// In every protected handler the operator comes from req.user, which verifyToken filled from the database

const createBatch = catchAsync(async (req, res) => {
  const batch = await BatchService.createBatch(req.user as TAuthUser, req.body);

  sendResponse(res, { statusCode: 201, message: 'Batch created', data: batch });
});

const getAllBatches = catchAsync(async (req, res) => {
  const query = BatchValidation.batchQueryValidationSchema.parse(req.query);
  const result = await BatchService.getAllBatches(query);

  // The pagination challenge asks for { batches, total, page, totalPages },
  // so these four keys are sent at the top level of the response
  res.status(200).json({ success: true, message: 'Batches retrieved', ...result });
});

const getSingleBatch = catchAsync(async (req, res) => {
  const batch = await BatchService.getSingleBatch(req.params.id as string);

  sendResponse(res, { statusCode: 200, message: 'Batch retrieved', data: batch });
});

const getMyBatches = catchAsync(async (req, res) => {
  const { email } = req.user as TAuthUser;
  const batches = await BatchService.getMyBatches(email);

  sendResponse(res, { statusCode: 200, message: 'Your batches retrieved', data: batches });
});

const getAllBatchesForAdmin = catchAsync(async (_req, res) => {
  const batches = await BatchService.getAllBatchesForAdmin();

  sendResponse(res, { statusCode: 200, message: 'All batches retrieved', data: batches });
});

const updateBatch = catchAsync(async (req, res) => {
  const { email } = req.user as TAuthUser;
  const batch = await BatchService.updateBatch(req.params.id as string, email, req.body);

  sendResponse(res, { statusCode: 200, message: 'Batch updated', data: batch });
});

const deleteBatch = catchAsync(async (req, res) => {
  const { email } = req.user as TAuthUser;
  const batch = await BatchService.deleteBatch(req.params.id as string, email);

  sendResponse(res, { statusCode: 200, message: 'Batch deleted', data: batch });
});

const changeBatchStatus = catchAsync(async (req, res) => {
  const { email } = req.user as TAuthUser;
  const batch = await BatchService.changeBatchStatus(req.params.id as string, email, req.body.status);

  sendResponse(res, { statusCode: 200, message: `Batch marked as ${batch.status}`, data: batch });
});

const getBatchOrders = catchAsync(async (req, res) => {
  const { email } = req.user as TAuthUser;
  const orders = await BatchService.getBatchOrders(req.params.id as string, email);

  sendResponse(res, { statusCode: 200, message: 'Batch orders retrieved', data: orders });
});

export const BatchController = {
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
