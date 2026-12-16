import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { TAuthUser } from '../user/user.interface';
import { OrderService } from './order.service';

const createOrder = catchAsync(async (req, res) => {
  // data = { order, gatewayUrl }. The frontend sends the buyer to gatewayUrl (the SSLCommerz page) to pay.
  const result = await OrderService.createOrder(req.user as TAuthUser, req.body);

  sendResponse(res, { statusCode: 201, message: 'Order created. Continue to the payment page.', data: result });
});

const getMyOrders = catchAsync(async (req, res) => {
  // Only the orders of the token owner. There is no way to ask for someone else's orders.
  const { email } = req.user as TAuthUser;
  const orders = await OrderService.getMyOrders(email);

  sendResponse(res, { statusCode: 200, message: 'Your orders retrieved', data: orders });
});

// Used by the payment result pages: they show what is saved here, not what the address bar says
const getMyOrderByTranId = catchAsync(async (req, res) => {
  const { email } = req.user as TAuthUser;
  const order = await OrderService.getMyOrderByTranId(email, req.params.tranId as string);

  sendResponse(res, { statusCode: 200, message: 'Order retrieved', data: order });
});

export const OrderController = {
  createOrder,
  getMyOrders,
  getMyOrderByTranId,
};
