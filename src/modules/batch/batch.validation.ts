import { z } from 'zod';
import { DISTRICTS } from '../../constants/districts';
import { imageUrlSchema, objectIdSchema } from '../../utils/commonValidation';
import { CROP_CATEGORIES } from '../crop/crop.interface';
import { BATCH_STATUSES } from './batch.interface';

// Kg and taka values are whole numbers everywhere, so stock and totals never have rounding problems
const wholeNumber = (label: string, min: number) => {
  return z
    .number(`${label} must be a number`)
    .int(`${label} must be a whole number`)
    .min(min, `${label} must be at least ${min}`)
    .max(1000000, `${label} is too large`);
};

// Accepts "2026-05-20" (from a date input) or a full ISO date, and only if it is still ahead of us
const futureDateSchema = z
  .string('Harvest date is required')
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Enter a valid harvest date')
  .transform((value) => new Date(value))
  .refine((date) => date.getTime() > Date.now(), 'Harvest date must be in the future');

// Fields an operator can edit later
const batchFields = {
  title: z
    .string('Title is required')
    .trim()
    .min(5, 'Title must be at least 5 characters')
    .max(100, 'Title is too long'),
  description: z
    .string('Description is required')
    .trim()
    .min(20, 'Description must be at least 20 characters')
    .max(1000, 'Description is too long'),
  image: imageUrlSchema,
  district: z.enum(DISTRICTS, 'Select a valid district'),
  harvestDate: futureDateSchema,
  totalKg: wholeNumber('Total kg', 1),
  pricePerKg: wholeNumber('Price per kg', 1),
  minOrderKg: wholeNumber('Minimum order', 1),
  deliveryCharge: wholeNumber('Delivery charge', 0),
};

// operatorEmail, operatorName, farmName, availableKg and status are not listed here on purpose:
// Zod drops unknown keys, so the client can never set them.
const createBatchValidationSchema = z
  .object({ cropId: objectIdSchema('Select a valid crop'), ...batchFields })
  .refine((data) => data.minOrderKg <= data.totalKg, {
    path: ['minOrderKg'],
    message: 'Minimum order cannot be more than the total kg',
  });

const updateBatchValidationSchema = z
  .object(batchFields)
  .partial()
  .refine((data) => Object.keys(data).length > 0, { message: 'Send at least one field to update' });

const changeStatusValidationSchema = z.object({
  status: z.enum(BATCH_STATUSES, `Status must be one of: ${BATCH_STATUSES.join(', ')}`),
});

// Query string of GET /api/batches
export const BATCH_SORTS = ['price-asc', 'price-desc', 'harvest-asc'] as const;

const batchQueryValidationSchema = z.object({
  search: z.string('Search must be text').trim().max(100, 'Search text is too long').optional(),
  category: z.enum(CROP_CATEGORIES, 'Unknown category').optional(),
  district: z.enum(DISTRICTS, 'Unknown district').optional(),
  sort: z.enum(BATCH_SORTS, `Sort must be one of: ${BATCH_SORTS.join(', ')}`).optional(),
  // A missing or broken page number simply means page 1
  page: z.coerce.number().int().min(1).catch(1),
});

export type TCreateBatchPayload = z.infer<typeof createBatchValidationSchema>;
export type TUpdateBatchPayload = z.infer<typeof updateBatchValidationSchema>;
export type TBatchQuery = z.infer<typeof batchQueryValidationSchema>;

export const BatchValidation = {
  createBatchValidationSchema,
  updateBatchValidationSchema,
  changeStatusValidationSchema,
  batchQueryValidationSchema,
};
