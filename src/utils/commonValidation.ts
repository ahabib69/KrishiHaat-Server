import { z } from 'zod';

// Small Zod pieces shared by more than one module

// Only http / https links are accepted, so nothing like "javascript:..." can be saved as an image
export const imageUrlSchema = z.httpUrl('Image must be a valid http or https URL');

// A MongoDB ObjectId written as 24 hex characters
export const objectIdSchema = (message: string) => z.string(message).regex(/^[0-9a-fA-F]{24}$/, message);

// Bangladeshi mobile number: 01 + operator digit (3-9) + 8 more digits
export const phoneSchema = z
  .string('Phone number is required')
  .regex(/^01[3-9]\d{8}$/, 'Enter a valid 11-digit phone number (01XXXXXXXXX)');
