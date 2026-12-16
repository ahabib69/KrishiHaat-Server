import express, { Router } from 'express';
import { verifyAdmin, verifyToken } from '../../middlewares/auth';
import { PaymentController } from './payment.controller';

const router = Router();

// The payment history of the logged-in buyer
router.get('/my', verifyToken, PaymentController.getMyPayments);

// Called by SSLCommerz. It posts an HTML form (not JSON), so these routes get their own body reader.
const readGatewayForm = express.urlencoded({ extended: false });

router.post('/success', readGatewayForm, PaymentController.paymentSuccess);
router.post('/fail', readGatewayForm, PaymentController.paymentFail);
router.post('/cancel', readGatewayForm, PaymentController.paymentCancel);
router.post('/ipn', readGatewayForm, PaymentController.paymentIpn);

export const PaymentRoutes = router;

// Mounted at /api/admin/payments
const adminRouter = Router();

adminRouter.get('/', verifyToken, verifyAdmin, PaymentController.getAllPayments);

export const AdminPaymentRoutes = adminRouter;
