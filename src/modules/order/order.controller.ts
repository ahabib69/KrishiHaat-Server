import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { TAuthUser } from '../user/user.interface';
import { OrderService } from './order.service';

const createOrder = catchAsync(async (req, res) => {
  const order = await OrderService.createOrder(req.user as TAuthUser, req.body);

  sendResponse(res, { statusCode: 201, message: 'Order created. Complete the payment to confirm it.', data: order });
});

const getMyOrders = catchAsync(async (req, res) => {
  // Only the orders of the token owner. There is no way to ask for someone else's orders.
  const { email } = req.user as TAuthUser;
  const orders = await OrderService.getMyOrders(email);

  sendResponse(res, { statusCode: 200, message: 'Your orders retrieved', data: orders });
});

export const OrderController = {
  createOrder,
  getMyOrders,
};
