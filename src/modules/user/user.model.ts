import { model, Schema } from 'mongoose';
import { TUser, USER_ROLES } from './user.interface';

// BetterAuth creates the documents in the "users" collection (see config/auth.ts).
// This model reads and updates the same collection for the rest of the API.
// Passwords are not stored here: BetterAuth keeps the hashed password in its "account" collection.
const userSchema = new Schema<TUser>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    emailVerified: { type: Boolean, default: false },
    image: { type: String, default: '' },
    role: { type: String, enum: USER_ROLES, default: 'user' },
    phone: { type: String, default: '' },
    district: { type: String, default: '' },
    address: { type: String, default: '' },
    farmName: { type: String, default: '' },
    // Only meaningful for operators: an admin must verify them before they can create batches
    isVerified: { type: Boolean, default: false },
  },
  { timestamps: true, collection: 'users' },
);

// One account per email. BetterAuth creates this same unique index under this name,
// so we use the same name here and the two definitions never conflict.
userSchema.index({ email: 1 }, { unique: true, name: 'users_email_uidx' });

export const User = model<TUser>('User', userSchema);
