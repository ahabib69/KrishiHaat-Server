import { fromNodeHeaders } from 'better-auth/node';
import { auth } from '../../config/auth';
import AppError from '../../utils/AppError';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { TAuthUser, TUserRole } from './user.interface';
import { UserService } from './user.service';

// Exchanges the BetterAuth session cookie for a short-lived JWT
const getToken = catchAsync(async (req, res) => {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });

  if (!session) {
    throw new AppError(401, 'Unauthorized: please log in first');
  }

  const token = UserService.createAccessToken({
    id: session.user.id,
    email: session.user.email,
    role: session.user.role as TUserRole,
  });

  res.set('Cache-Control', 'no-store');
  sendResponse(res, { statusCode: 200, message: 'Access token created', data: { token } });
});

const getMe = catchAsync(async (req, res) => {
  // The email comes from the verified token, never from the request body or query
  const { email } = req.user as TAuthUser;
  const user = await UserService.getUserByEmail(email);

  sendResponse(res, { statusCode: 200, message: 'Profile retrieved', data: user });
});

const getAllUsers = catchAsync(async (_req, res) => {
  const users = await UserService.getAllUsers();

  sendResponse(res, { statusCode: 200, message: 'Users retrieved', data: users });
});

const setOperatorVerification = catchAsync(async (req, res) => {
  const user = await UserService.setOperatorVerification(req.params.id as string, req.body.isVerified);

  sendResponse(res, {
    statusCode: 200,
    message: user.isVerified ? 'Operator verified' : 'Operator verification removed',
    data: user,
  });
});

export const UserController = {
  getToken,
  getMe,
  getAllUsers,
  setOperatorVerification,
};
