import { z } from 'zod';
import { registerValidationSchema } from './user.validation';

export const FIRST_ADMIN_BOOTSTRAP_FLAG = '--confirm-first-production-admin';
export const SINGLE_ADMIN_INDEX_NAME = 'users_single_admin_role_uidx';

export type TAdminBootstrapRegistration = z.infer<typeof registerValidationSchema>;

export class AdminBootstrapError extends Error {}

export type TAdminBootstrapEnvironment = Record<string, string | undefined>;

const isLoopbackMongoUri = (uri: string) => {
  try {
    const hostname = new URL(uri).hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');

    return hostname === 'localhost' || hostname === '::1' || hostname === '0.0.0.0' || /^127(?:\.\d{1,3}){3}$/.test(hostname);
  } catch {
    return true;
  }
};

export const prepareFirstAdminBootstrap = (
  args: string[],
  environment: TAdminBootstrapEnvironment,
): TAdminBootstrapRegistration => {
  if (environment.NODE_ENV !== 'production') {
    throw new AdminBootstrapError('The first-admin bootstrap is allowed only with NODE_ENV=production.');
  }

  if (!args.includes(FIRST_ADMIN_BOOTSTRAP_FLAG)) {
    throw new AdminBootstrapError(`Pass ${FIRST_ADMIN_BOOTSTRAP_FLAG} to authorize this one-time operation.`);
  }

  const mongodbUri = environment.MONGODB_URI?.trim() || '';

  if (isLoopbackMongoUri(mongodbUri)) {
    throw new AdminBootstrapError('Bootstrap requires a configured non-loopback production MongoDB URI.');
  }

  const registration = {
    name: environment.BOOTSTRAP_ADMIN_NAME?.trim() || '',
    email: environment.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase() || '',
    password: environment.BOOTSTRAP_ADMIN_PASSWORD || '',
    phone: environment.BOOTSTRAP_ADMIN_PHONE?.trim() || '',
    district: environment.BOOTSTRAP_ADMIN_DISTRICT?.trim() || '',
    role: 'user' as const,
  };

  const missingVariables = [
    ['name', 'BOOTSTRAP_ADMIN_NAME'],
    ['email', 'BOOTSTRAP_ADMIN_EMAIL'],
    ['password', 'BOOTSTRAP_ADMIN_PASSWORD'],
    ['phone', 'BOOTSTRAP_ADMIN_PHONE'],
    ['district', 'BOOTSTRAP_ADMIN_DISTRICT'],
  ]
    .filter(([field]) => !registration[field as keyof typeof registration])
    .map(([, variable]) => variable);

  if (missingVariables.length > 0) {
    throw new AdminBootstrapError(`Set the required bootstrap variables: ${missingVariables.join(', ')}.`);
  }

  if (registration.password.length < 16) {
    throw new AdminBootstrapError('BOOTSTRAP_ADMIN_PASSWORD must be at least 16 characters.');
  }

  const validated = registerValidationSchema.safeParse(registration);

  if (!validated.success) {
    throw new AdminBootstrapError('Bootstrap details do not pass the existing account registration rules.');
  }

  return validated.data;
};

export type TBootstrapCreatedUser = {
  id: string;
  role: string;
  hasCredentialAccount: boolean;
};

export type TAdminBootstrapDependencies = {
  countAdmins: () => Promise<number>;
  ensureSingleAdminIndex: () => Promise<void>;
  findUser: (email: string) => Promise<{ id: string; role: string } | null>;
  createBetterAuthUser: (registration: TAdminBootstrapRegistration) => Promise<TBootstrapCreatedUser>;
  promoteToAdmin: (id: string) => Promise<boolean>;
  verifyAdmin: (id: string) => Promise<boolean>;
  removeUnpromotedUser: (id: string) => Promise<void>;
};

export const bootstrapFirstAdmin = async (
  registration: TAdminBootstrapRegistration,
  dependencies: TAdminBootstrapDependencies,
): Promise<void> => {
  try {
    if ((await dependencies.countAdmins()) > 0) {
      throw new AdminBootstrapError('An administrator already exists; bootstrap will not modify any account.');
    }

    if (await dependencies.findUser(registration.email)) {
      throw new AdminBootstrapError('That email already has an account; bootstrap never promotes existing users.');
    }

    await dependencies.ensureSingleAdminIndex();

    // Recheck after creating the unique partial index. Concurrent attempts may both pass
    // the first read, but only one can eventually hold the admin role.
    if ((await dependencies.countAdmins()) > 0 || (await dependencies.findUser(registration.email))) {
      throw new AdminBootstrapError('Bootstrap preconditions changed; no account was created.');
    }
  } catch (error) {
    if (error instanceof AdminBootstrapError) {
      throw error;
    }

    throw new AdminBootstrapError('Could not verify bootstrap preconditions; no account was created.');
  }

  let createdUserId: string | undefined;

  try {
    const createdUser = await dependencies.createBetterAuthUser(registration);
    createdUserId = createdUser.id;

    if (createdUser.role !== 'user' || !createdUser.hasCredentialAccount) {
      throw new AdminBootstrapError('BetterAuth did not create a valid credential account.');
    }

    if (!(await dependencies.promoteToAdmin(createdUser.id))) {
      throw new AdminBootstrapError('The new account could not be promoted to the first administrator.');
    }
  } catch {
    if (createdUserId) {
      try {
        await dependencies.removeUnpromotedUser(createdUserId);
      } catch {
        // A failed cleanup is handled as a manual-recovery case; never log credentials.
      }
    }

    throw new AdminBootstrapError('Bootstrap did not complete; inspect the user state before retrying.');
  }

  try {
    if (!(await dependencies.verifyAdmin(createdUserId))) {
      throw new AdminBootstrapError('The created account did not verify as an administrator.');
    }
  } catch {
    throw new AdminBootstrapError('Bootstrap changed the account but post-verification failed; inspect before retrying.');
  }
};
