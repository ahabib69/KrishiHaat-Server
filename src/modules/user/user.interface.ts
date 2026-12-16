export const USER_ROLES = ['user', 'operator', 'admin'] as const;
export type TUserRole = (typeof USER_ROLES)[number];

// Roles a visitor may choose while registering. Admins are never created from the public form.
export const REGISTER_ROLES = ['user', 'operator'] as const;

export type TUser = {
  name: string;
  email: string;
  emailVerified: boolean;
  image?: string | null;
  role: TUserRole;
  phone: string;
  district: string;
  address: string;
  farmName: string;
  isVerified: boolean;
  createdAt: Date;
  updatedAt: Date;
};

// What verifyToken puts on req.user
export type TAuthUser = {
  id: string;
  name: string;
  email: string;
  role: TUserRole;
  isVerified: boolean;
  farmName: string;
};
