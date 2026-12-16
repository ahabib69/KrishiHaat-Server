import { Router } from 'express';
import { verifyAdmin, verifyOperator, verifyToken } from '../../middlewares/auth';
import validateRequest from '../../middlewares/validateRequest';
import { BatchController } from './batch.controller';
import { BatchValidation } from './batch.validation';

const router = Router();

// Public
router.get('/', BatchController.getAllBatches);

// Operator: "/my" is declared before "/:id" so it is not read as a batch ID
router.get('/my', verifyToken, verifyOperator, BatchController.getMyBatches);

// Public
router.get('/:id', BatchController.getSingleBatch);

// Operator. verifyOperator also blocks unverified operators on every request that is not a GET.
router.get('/:id/orders', verifyToken, verifyOperator, BatchController.getBatchOrders);
router.post(
  '/',
  verifyToken,
  verifyOperator,
  validateRequest(BatchValidation.createBatchValidationSchema),
  BatchController.createBatch,
);
router.patch(
  '/:id/status',
  verifyToken,
  verifyOperator,
  validateRequest(BatchValidation.changeStatusValidationSchema),
  BatchController.changeBatchStatus,
);
router.patch(
  '/:id',
  verifyToken,
  verifyOperator,
  validateRequest(BatchValidation.updateBatchValidationSchema),
  BatchController.updateBatch,
);
router.delete('/:id', verifyToken, verifyOperator, BatchController.deleteBatch);

export const BatchRoutes = router;

// Mounted at /api/admin/batches
const adminRouter = Router();

adminRouter.get('/', verifyToken, verifyAdmin, BatchController.getAllBatchesForAdmin);

export const AdminBatchRoutes = adminRouter;
