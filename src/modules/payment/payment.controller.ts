import { Request, Response } from 'express';
import config from '../../config';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { TAuthUser } from '../user/user.interface';
import { PaymentService } from './payment.service';

// ---------- Callbacks from SSLCommerz ----------
// These four routes are public because SSLCommerz calls them, not a logged-in user.
// Nothing in their body is trusted: tran_id only tells us which order to look at.

// SSLCommerz posts a form. A field that is missing or sent twice becomes an empty string.
const readField = (req: Request, name: string) => {
  const value = req.body?.[name];

  return typeof value === 'string' ? value : '';
};

// Sends the buyer's browser back to the frontend. 303 turns the POST from SSLCommerz into a normal GET.
// The page then loads the order from the API, so what it shows never depends on this address.
const redirectToClient = (res: Response, page: 'success' | 'fail' | 'cancel', tranId: string) => {
  res.redirect(303, `${config.clientUrls[0]}/payment/${page}?tranId=${encodeURIComponent(tranId)}`);
};

const paymentSuccess = catchAsync(async (req, res) => {
  const tranId = readField(req, 'tran_id');
  const isVerified = await PaymentService.confirmPayment(tranId, readField(req, 'val_id'));

  redirectToClient(res, isVerified ? 'success' : 'fail', tranId);
});

const paymentFail = catchAsync(async (req, res) => {
  const tranId = readField(req, 'tran_id');
  await PaymentService.failPayment(tranId);

  redirectToClient(res, 'fail', tranId);
});

const paymentCancel = catchAsync(async (req, res) => {
  const tranId = readField(req, 'tran_id');
  await PaymentService.cancelPayment(tranId);

  redirectToClient(res, 'cancel', tranId);
});

// IPN = the same success report, sent from the SSLCommerz server straight to ours.
// It confirms the order even when the buyer closes the browser before coming back.
const paymentIpn = catchAsync(async (req, res) => {
  await PaymentService.confirmPayment(readField(req, 'tran_id'), readField(req, 'val_id'));

  sendResponse(res, { statusCode: 200, message: 'Notification received' });
});

// ---------- Payment history ----------

const getMyPayments = catchAsync(async (req, res) => {
  // Only the payments of the token owner
  const { email } = req.user as TAuthUser;
  const payments = await PaymentService.getMyPayments(email);

  sendResponse(res, { statusCode: 200, message: 'Your payments retrieved', data: payments });
});

const getAllPayments = catchAsync(async (_req, res) => {
  const payments = await PaymentService.getAllPayments();

  sendResponse(res, { statusCode: 200, message: 'All payments retrieved', data: payments });
});

export const PaymentController = {
  paymentSuccess,
  paymentFail,
  paymentCancel,
  paymentIpn,
  getMyPayments,
  getAllPayments,
};
