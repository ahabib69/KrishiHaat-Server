import jwt from 'jsonwebtoken';
import config from '../../config';
import AppError from '../../utils/AppError';
import { TUserRole } from './user.interface';
import { User } from './user.model';

type TTokenUser = {
  id: string;
  email: string;
  role: TUserRole;
};

// The JWT that the client sends as "Authorization: Bearer <token>" to protected routes
const createAccessToken = (user: TTokenUser) => {
  return jwt.sign({ id: user.id, email: user.email, role: user.role }, config.jwtSecret, {
    expiresIn: config.jwtExpiresIn,
  });
};

const getUserByEmail = async (email: string) => {
  const user = await User.findOne({ email });

  if (!user) {
    throw new AppError(404, 'User not found');
  }

  return user;
};

// Admin: every account, newest first. Passwords are not in this collection at all.
const getAllUsers = async () => {
  return User.find().sort({ createdAt: -1 });
};

// Admin: approve an operator (or take the approval back)
const setOperatorVerification = async (id: string, isVerified: boolean) => {
  const user = await User.findById(id);

  if (!user) {
    throw new AppError(404, 'User not found');
  }

  if (user.role !== 'operator') {
    throw new AppError(400, 'Only operator accounts can be verified');
  }

  user.isVerified = isVerified;
  await user.save();

  return user;
};

export const UserService = {
  createAccessToken,
  getUserByEmail,
  getAllUsers,
  setOperatorVerification,
};
