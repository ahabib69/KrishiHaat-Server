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

export const UserService = {
  createAccessToken,
  getUserByEmail,
};
