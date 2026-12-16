import { z } from 'zod';
import { DISTRICTS } from '../../constants/districts';
import { phoneSchema } from '../../utils/commonValidation';
import { REGISTER_ROLES } from './user.interface';

// Checked by BetterAuth's "before" hook for POST /api/auth/sign-up/email
export const registerValidationSchema = z
  .object({
    name: z.string().trim().min(2, 'Full name must be at least 2 characters'),
    email: z.email('Enter a valid email address'),
    password: z
      .string()
      .min(6, 'Password must be at least 6 characters')
      .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
      .regex(/[a-z]/, 'Password must contain at least one lowercase letter'),
    phone: phoneSchema,
    district: z.enum(DISTRICTS, 'Select a valid district'),
    // "admin" is not in the list, so nobody can register as an admin
    role: z.enum(REGISTER_ROLES, 'Account type must be user or operator'),
    farmName: z.string().trim().optional(),
  })
  .refine((data) => data.role !== 'operator' || Boolean(data.farmName), {
    path: ['farmName'],
    message: 'Farm / group name is required for operators',
  });

// Checked by BetterAuth's "before" hook for POST /api/auth/update-user.
// strictObject rejects every other key, so role, email and isVerified cannot be changed from the profile.
export const profileValidationSchema = z.strictObject({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').optional(),
  image: z.union([z.url('Photo must be a valid URL'), z.literal('')]).optional(),
  phone: z.union([phoneSchema, z.literal('')]).optional(),
  district: z.union([z.enum(DISTRICTS, 'Select a valid district'), z.literal('')]).optional(),
  address: z.string().trim().max(200, 'Address is too long').optional(),
  farmName: z.string().trim().max(100, 'Farm name is too long').optional(),
});

// Body of PATCH /api/admin/users/:id/verify
export const verifyOperatorValidationSchema = z.object({
  isVerified: z.boolean('isVerified must be true or false'),
});
