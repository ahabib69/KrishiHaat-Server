import { z } from 'zod';
import { DISTRICTS } from '../../constants/districts';
import { objectIdSchema, phoneSchema } from '../../utils/commonValidation';

// What the buyer sends. Price, delivery charge, total, buyer name and buyer email are not here:
// the server takes them from the batch and from the logged-in user.
const createOrderValidationSchema = z.object({
  batchId: objectIdSchema('Select a valid batch'),
  quantityKg: z
    .number('Quantity must be a number')
    .int('Quantity must be a whole number of kg')
    .min(1, 'Quantity must be at least 1 kg'),
  buyerPhone: phoneSchema,
  deliveryAddress: z
    .string('Delivery address is required')
    .trim()
    .min(10, 'Delivery address must be at least 10 characters')
    .max(200, 'Delivery address is too long'),
  deliveryDistrict: z.enum(DISTRICTS, 'Select a valid delivery district'),
});

export type TCreateOrderPayload = z.infer<typeof createOrderValidationSchema>;

export const OrderValidation = {
  createOrderValidationSchema,
};
