import { ErrorRequestHandler } from 'express';
import mongoose from 'mongoose';
import { ZodError } from 'zod';
import config from '../config';
import AppError from '../utils/AppError';

type TErrorSource = {
  path: string;
  message: string;
};

// The single place where every error becomes an API response:
// { success: false, message, errorSources }
const globalErrorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  let statusCode = 500;
  let message = 'Something went wrong';
  let errorSources: TErrorSource[] = [];

  if (err instanceof ZodError) {
    statusCode = 400;
    message = 'Validation failed';
    errorSources = err.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      message: issue.message,
    }));
  } else if (err instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    message = 'Validation failed';
    errorSources = Object.values(err.errors).map((fieldError) => ({
      path: fieldError.path,
      message: fieldError.message,
    }));
  } else if (err instanceof mongoose.Error.CastError) {
    statusCode = 400;
    message = 'Invalid ID';
    errorSources = [{ path: err.path, message: `"${err.value}" is not a valid ${err.kind}` }];
  } else if (err?.code === 11000) {
    // MongoDB duplicate key error (unique index)
    const field = Object.keys(err.keyValue || {})[0] || '';
    statusCode = 409;
    message = field ? `This ${field} already exists` : 'Duplicate value';
    errorSources = [{ path: field, message }];
  } else if (err instanceof AppError) {
    statusCode = err.statusCode;
    message = err.message;
  } else if (err?.type === 'entity.parse.failed') {
    // express.json() could not read the request body
    statusCode = 400;
    message = 'Request body is not valid JSON';
  } else if (err instanceof Error && config.nodeEnv === 'development') {
    // Unknown errors keep the generic message in production so nothing internal leaks
    message = err.message;
  }

  if (errorSources.length === 0) {
    errorSources = [{ path: '', message }];
  }

  if (statusCode === 500) {
    console.error(err);
  }

  res.status(statusCode).json({
    success: false,
    message,
    errorSources,
    stack: config.nodeEnv === 'development' ? err?.stack : undefined,
  });
};

export default globalErrorHandler;
