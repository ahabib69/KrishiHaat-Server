import { ZodType } from 'zod';
import catchAsync from '../utils/catchAsync';

// Validates req.body with a Zod schema before the controller runs.
// A failed validation throws a ZodError, which the global error handler turns into a 400 response.
const validateRequest = (schema: ZodType) => {
  return catchAsync(async (req, _res, next) => {
    req.body = await schema.parseAsync(req.body);
    next();
  });
};

export default validateRequest;
