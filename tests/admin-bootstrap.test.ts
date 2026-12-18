import { describe, expect, it, vi } from 'vitest';
import {
  AdminBootstrapError,
  bootstrapFirstAdmin,
  FIRST_ADMIN_BOOTSTRAP_FLAG,
  prepareFirstAdminBootstrap,
  type TAdminBootstrapDependencies,
  type TAdminBootstrapRegistration,
} from '../src/modules/user/adminBootstrap';

const validEnvironment = {
  NODE_ENV: 'production',
  MONGODB_URI: 'mongodb+srv://cluster.example.mongodb.net/krishihaat',
  BOOTSTRAP_ADMIN_NAME: 'First Admin',
  BOOTSTRAP_ADMIN_EMAIL: 'FIRST.ADMIN@example.com',
  BOOTSTRAP_ADMIN_PASSWORD: 'Strong-First-Admin-Passphrase-2026',
  BOOTSTRAP_ADMIN_PHONE: '01712345678',
  BOOTSTRAP_ADMIN_DISTRICT: 'Dhaka',
};

const validRegistration = (): TAdminBootstrapRegistration =>
  prepareFirstAdminBootstrap([FIRST_ADMIN_BOOTSTRAP_FLAG], validEnvironment);

const dependencies = (overrides: Partial<TAdminBootstrapDependencies> = {}): TAdminBootstrapDependencies => ({
  countAdmins: vi.fn().mockResolvedValue(0),
  ensureSingleAdminIndex: vi.fn().mockResolvedValue(undefined),
  findUser: vi.fn().mockResolvedValue(null),
  createBetterAuthUser: vi.fn().mockResolvedValue({
    id: 'new-user-id',
    role: 'user',
    hasCredentialAccount: true,
  }),
  promoteToAdmin: vi.fn().mockResolvedValue(true),
  verifyAdmin: vi.fn().mockResolvedValue(true),
  removeUnpromotedUser: vi.fn().mockResolvedValue(undefined),
  ...overrides,
});

describe('production first-admin bootstrap', () => {
  it('requires production mode and an explicit confirmation flag before any database dependency is called', () => {
    expect(() => prepareFirstAdminBootstrap([], validEnvironment)).toThrow(AdminBootstrapError);
    expect(() =>
      prepareFirstAdminBootstrap([FIRST_ADMIN_BOOTSTRAP_FLAG], { ...validEnvironment, NODE_ENV: 'development' }),
    ).toThrow(AdminBootstrapError);
  });

  it('refuses loopback or malformed MongoDB URIs before any bootstrap operation', () => {
    expect(() =>
      prepareFirstAdminBootstrap([FIRST_ADMIN_BOOTSTRAP_FLAG], {
        ...validEnvironment,
        MONGODB_URI: 'mongodb://127.0.0.1:27017/krishihaat',
      }),
    ).toThrow(/non-loopback/);
    expect(() =>
      prepareFirstAdminBootstrap([FIRST_ADMIN_BOOTSTRAP_FLAG], {
        ...validEnvironment,
        MONGODB_URI: 'not-a-mongodb-uri',
      }),
    ).toThrow(/non-loopback/);
  });

  it('requires a strong password and validates profile fields with the existing registration schema', () => {
    expect(() =>
      prepareFirstAdminBootstrap([FIRST_ADMIN_BOOTSTRAP_FLAG], {
        ...validEnvironment,
        BOOTSTRAP_ADMIN_PASSWORD: 'Short1',
      }),
    ).toThrow(AdminBootstrapError);

    expect(() =>
      prepareFirstAdminBootstrap([FIRST_ADMIN_BOOTSTRAP_FLAG], {
        ...validEnvironment,
        BOOTSTRAP_ADMIN_DISTRICT: 'Not a district',
      }),
    ).toThrow(AdminBootstrapError);

    expect(validRegistration()).toMatchObject({ email: 'first.admin@example.com', role: 'user' });
  });

  it('refuses a second bootstrap when an admin already exists', async () => {
    const deps = dependencies({ countAdmins: vi.fn().mockResolvedValue(1) });

    await expect(bootstrapFirstAdmin(validRegistration(), deps)).rejects.toThrow(/already exists/);
    expect(deps.ensureSingleAdminIndex).not.toHaveBeenCalled();
    expect(deps.createBetterAuthUser).not.toHaveBeenCalled();
  });

  it('never promotes an existing account', async () => {
    const deps = dependencies({ findUser: vi.fn().mockResolvedValue({ id: 'existing', role: 'user' }) });

    await expect(bootstrapFirstAdmin(validRegistration(), deps)).rejects.toThrow(/never promotes existing users/);
    expect(deps.createBetterAuthUser).not.toHaveBeenCalled();
    expect(deps.promoteToAdmin).not.toHaveBeenCalled();
  });

  it('creates a BetterAuth credential without auto-sign-in, then promotes only that new user', async () => {
    const calls: string[] = [];
    const deps = dependencies({
      ensureSingleAdminIndex: vi.fn().mockImplementation(async () => calls.push('unique-index')),
      createBetterAuthUser: vi.fn().mockImplementation(async (registration) => {
        calls.push(`better-auth:${registration.role}`);
        return { id: 'new-user-id', role: 'user', hasCredentialAccount: true };
      }),
      promoteToAdmin: vi.fn().mockImplementation(async () => {
        calls.push('promote');
        return true;
      }),
      verifyAdmin: vi.fn().mockImplementation(async () => {
        calls.push('verify');
        return true;
      }),
    });

    await expect(bootstrapFirstAdmin(validRegistration(), deps)).resolves.toBeUndefined();

    expect(calls).toEqual(['unique-index', 'better-auth:user', 'promote', 'verify']);
    expect(deps.createBetterAuthUser).toHaveBeenCalledWith(expect.objectContaining({ role: 'user' }));
  });

  it('cleans up a newly created ordinary user if the unique-admin promotion fails', async () => {
    const deps = dependencies({ promoteToAdmin: vi.fn().mockResolvedValue(false) });

    await expect(bootstrapFirstAdmin(validRegistration(), deps)).rejects.toThrow(/did not complete/);
    expect(deps.removeUnpromotedUser).toHaveBeenCalledWith('new-user-id');
  });

  it('rechecks for concurrent bootstrap attempts after installing the unique index', async () => {
    const deps = dependencies({ countAdmins: vi.fn().mockResolvedValueOnce(0).mockResolvedValueOnce(1) });

    await expect(bootstrapFirstAdmin(validRegistration(), deps)).rejects.toThrow(/preconditions changed/);
    expect(deps.ensureSingleAdminIndex).toHaveBeenCalledOnce();
    expect(deps.createBetterAuthUser).not.toHaveBeenCalled();
  });
});
