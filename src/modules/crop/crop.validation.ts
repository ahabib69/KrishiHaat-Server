import { z } from 'zod';
import { imageUrlSchema } from '../../utils/commonValidation';
import { CROP_CATEGORIES } from './crop.interface';

const createCropValidationSchema = z.object({
  name: z
    .string('Crop name is required')
    .trim()
    .min(2, 'Crop name must be at least 2 characters')
    .max(60, 'Crop name is too long'),
  category: z.enum(CROP_CATEGORIES, `Category must be one of: ${CROP_CATEGORIES.join(', ')}`),
  image: imageUrlSchema,
  season: z.string('Season is required').trim().min(2, 'Season is required').max(60, 'Season is too long'),
  description: z
    .string('Description is required')
    .trim()
    .min(10, 'Description must be at least 10 characters')
    .max(500, 'Description is too long'),
  isActive: z.boolean('isActive must be true or false').optional(),
});

// Every field is optional in an update, for example { isActive: false } to deactivate a crop
const updateCropValidationSchema = createCropValidationSchema
  .partial()
  .refine((data) => Object.keys(data).length > 0, { message: 'Send at least one field to update' });

export const CropValidation = {
  createCropValidationSchema,
  updateCropValidationSchema,
};
