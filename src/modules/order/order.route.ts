import { Router } from 'express';
import { verifyToken } from '../../middlewares/auth';
import validateRequest from '../../middlewares/validateRequest';
import { OrderController } from './order.controller';
import { OrderValidation } from './order.validation';

const router = Router();

// Any logged-in account can order
router.post('/', verifyToken, validateRequest(OrderValidation.createOrderValidationSchema), OrderController.createOrder);
router.get('/my', verifyToken, OrderController.getMyOrders);
router.get('/my/:tranId', verifyToken, OrderController.getMyOrderByTranId);

export const OrderRoutes = router;
