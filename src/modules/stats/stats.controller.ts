import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { TAuthUser } from '../user/user.interface';
import { StatsService } from './stats.service';

const getUserStats = catchAsync(async (req, res) => {
  // Scoped to the logged-in buyer: the email comes from the verified token
  const { email } = req.user as TAuthUser;
  const stats = await StatsService.getUserStats(email);

  sendResponse(res, { statusCode: 200, message: 'Your statistics retrieved', data: stats });
});

const getOperatorStats = catchAsync(async (req, res) => {
  // Scoped to the logged-in operator: the email comes from the verified token
  const { email } = req.user as TAuthUser;
  const stats = await StatsService.getOperatorStats(email);

  sendResponse(res, { statusCode: 200, message: 'Operator statistics retrieved', data: stats });
});

const getAdminStats = catchAsync(async (_req, res) => {
  const stats = await StatsService.getAdminStats();

  sendResponse(res, { statusCode: 200, message: 'Admin statistics retrieved', data: stats });
});

export const StatsController = {
  getUserStats,
  getOperatorStats,
  getAdminStats,
};
