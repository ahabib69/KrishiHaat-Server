import { Router } from 'express';
import { verifyToken, verifyUser } from '../../middlewares/auth';
import validateRequest from '../../middlewares/validateRequest';
import { OrderController } from './order.controller';
import { OrderValidation } from './order.validation';

const router = Router();

// Only buyers place orders. Operators and admins can browse the batches but get 403 here.
router.post(
  '/',
  verifyToken,
  verifyUser,
  validateRequest(OrderValidation.createOrderValidationSchema),
  OrderController.createOrder,
);
// Reading "my orders" stays open to every logged-in account: the list is filtered by the email in the token
router.get('/my', verifyToken, OrderController.getMyOrders);
router.get('/my/:tranId', verifyToken, OrderController.getMyOrderByTranId);
router.get('/my/:tranId/invoice', verifyToken, OrderController.downloadMyInvoice);

export const OrderRoutes = router;
