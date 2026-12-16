import { TAuthUser } from '../modules/user/user.interface';

declare global {
  namespace Express {
    interface Request {
      // Set by the verifyToken middleware
      user?: TAuthUser;
    }
  }
}

export {};
