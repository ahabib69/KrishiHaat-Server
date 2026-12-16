import { RequestHandler } from 'express';
import jwt, { JwtPayload } from 'jsonwebtoken';
import config from '../config';
import { User } from '../modules/user/user.model';
import AppError from '../utils/AppError';
import catchAsync from '../utils/catchAsync';

// 401 = we do not know who you are. 403 = we know who you are, but you are not allowed.

export const verifyToken = catchAsync(async (req, _res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new AppError(401, 'Unauthorized: access token is missing');
  }

  const token = authHeader.split(' ')[1];
  let decoded: JwtPayload;

  try {
    decoded = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as JwtPayload;
  } catch {
    throw new AppError(401, 'Unauthorized: access token is invalid or expired');
  }

  // The token only tells us who the user is. Role and verification are read from the
  // database on every request, so a change made by the admin applies immediately.
  const user = await User.findOne({ email: decoded.email });

  if (!user) {
    throw new AppError(401, 'Unauthorized: this account no longer exists');
  }

  req.user = {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    isVerified: user.isVerified,
    farmName: user.farmName,
  };

  next();
});

// The three role middlewares always run after verifyToken

export const verifyUser: RequestHandler = (req, _res, next) => {
  if (req.user?.role !== 'user') {
    return next(new AppError(403, 'Forbidden: only buyers can do this'));
  }

  next();
};

export const verifyOperator: RequestHandler = (req, _res, next) => {
  if (req.user?.role !== 'operator') {
    return next(new AppError(403, 'Forbidden: only operators can do this'));
  }

  // An unverified operator may open the dashboard (GET requests) but cannot create or change anything
  if (!req.user.isVerified && req.method !== 'GET') {
    return next(
      new AppError(403, 'Your account is waiting for admin verification. You can create batches after you are verified.'),
    );
  }

  next();
};

export const verifyAdmin: RequestHandler = (req, _res, next) => {
  if (req.user?.role !== 'admin') {
    return next(new AppError(403, 'Forbidden: only admins can do this'));
  }

  next();
};
