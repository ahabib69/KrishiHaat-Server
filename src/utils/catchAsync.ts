import { NextFunction, Request, RequestHandler, Response } from 'express';

// Wraps an async controller so any rejected promise goes to the global error handler.
const catchAsync = (fn: RequestHandler) => {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
};

export default catchAsync;
