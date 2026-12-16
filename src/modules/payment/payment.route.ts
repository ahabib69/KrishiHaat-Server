import express, { Router } from 'express';
import { PaymentController } from './payment.controller';

const router = Router();

// Called by SSLCommerz. It posts an HTML form (not JSON), so these routes get their own body reader.
const readGatewayForm = express.urlencoded({ extended: false });

router.post('/success', readGatewayForm, PaymentController.paymentSuccess);
router.post('/fail', readGatewayForm, PaymentController.paymentFail);
router.post('/cancel', readGatewayForm, PaymentController.paymentCancel);
router.post('/ipn', readGatewayForm, PaymentController.paymentIpn);

export const PaymentRoutes = router;
