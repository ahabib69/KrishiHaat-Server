import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { auth, authMongoClient } from '../src/config/auth';
import { createAdminBootstrapDependencies } from '../src/modules/user/adminBootstrapMongo';
import { bootstrapFirstAdmin, type TAdminBootstrapDependencies } from '../src/modules/user/adminBootstrap';
import { Batch } from '../src/modules/batch/batch.model';
import { Crop } from '../src/modules/crop/crop.model';
import { Order } from '../src/modules/order/order.model';
import { Payment } from '../src/modules/payment/payment.model';
import { User } from '../src/modules/user/user.model';
import { registerValidationSchema } from '../src/modules/user/user.validation';
import { closeTestDB, connectTestDB, login } from './helpers';

const password = 'Test-First-Admin-Passphrase-2026!';

const registration = (email: string) =>
  registerValidationSchema.parse({
    name: 'First Production Admin',
    email,
    password,
    phone: '01712345678',
    district: 'Dhaka',
    role: 'user',
  });

const userDocuments = () => User.countDocuments();

describe('first administrator bootstrap against disposable MongoMemoryServer', () => {
  beforeAll(async () => {
    await connectTestDB();
  });

  beforeEach(async () => {
    await mongoose.connection.dropDatabase();
    await User.init();
  });

  afterAll(async () => {
    await closeTestDB();
  });

  it('creates a BetterAuth credential account, promotes only that user, and creates no demo data or session', async () => {
    const details = registration('first.admin@example.com');
    const dependencies = createAdminBootstrapDependencies();

    await bootstrapFirstAdmin(details, dependencies);

    const user = await User.findOne({ email: details.email }).lean();
    expect(user).not.toBeNull();
    expect(user?.role).toBe('admin');
    expect(user?.isVerified).toBe(false);
    expect(user?.farmName).toBe('');

    const account = await authMongoClient.db().collection('account').findOne({
      userId: user?._id,
      providerId: 'credential',
    });
    expect(typeof account?.password).toBe('string');
    expect(account?.password).not.toBe(password);
    expect(
      await authMongoClient.db().collection('session').countDocuments({ userId: user?._id }),
    ).toBe(0);

    const signedIn = await login(details.email, details.password);
    expect(signedIn.status).toBe(200);
    expect(signedIn.body.user.role).toBe('admin');

    expect(await Crop.countDocuments()).toBe(0);
    expect(await Batch.countDocuments()).toBe(0);
    expect(await Order.countDocuments()).toBe(0);
    expect(await Payment.countDocuments()).toBe(0);
  });

  it('installs a partial unique index that rejects a second admin role', async () => {
    await bootstrapFirstAdmin(registration('first.admin@example.com'), createAdminBootstrapDependencies());

    const indexes = await User.collection.indexes();
    const adminIndex = indexes.find((index) => index.name === 'users_single_admin_role_uidx');
    expect(adminIndex?.unique).toBe(true);
    expect(adminIndex?.partialFilterExpression).toEqual({ role: 'admin' });

    await expect(
      User.create({ name: 'Second Admin', email: 'second.admin@example.com', role: 'admin' }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('rejects a repeat bootstrap and does not create another account', async () => {
    const details = registration('first.admin@example.com');
    const dependencies = createAdminBootstrapDependencies();
    await bootstrapFirstAdmin(details, dependencies);

    await expect(bootstrapFirstAdmin(details, createAdminBootstrapDependencies())).rejects.toThrow(/already exists/);
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
    expect(await userDocuments()).toBe(1);
  });

  it('refuses to promote an existing BetterAuth user', async () => {
    const details = registration('existing.user@example.com');
    await auth.api.signUpEmail({ body: details });

    await expect(
      bootstrapFirstAdmin(details, createAdminBootstrapDependencies()),
    ).rejects.toThrow(/never promotes existing users/);

    expect((await User.findOne({ email: details.email }).orFail()).role).toBe('user');
    expect(await User.countDocuments({ role: 'admin' })).toBe(0);
  });

  it('cleans up the BetterAuth account if role promotion fails', async () => {
    const dependencies = createAdminBootstrapDependencies();
    const failingDependencies: TAdminBootstrapDependencies = {
      ...dependencies,
      promoteToAdmin: vi.fn().mockResolvedValue(false),
    };

    await expect(
      bootstrapFirstAdmin(registration('cleanup.admin@example.com'), failingDependencies),
    ).rejects.toThrow(/did not complete/);

    expect(await User.countDocuments()).toBe(0);
    expect(await authMongoClient.db().collection('account').countDocuments()).toBe(0);
    expect(await authMongoClient.db().collection('session').countDocuments()).toBe(0);
  });

  it('allows only one of two concurrent bootstrap attempts to become admin', async () => {
    const dependencies = createAdminBootstrapDependencies();
    const results = await Promise.allSettled([
      bootstrapFirstAdmin(registration('race.one@example.com'), dependencies),
      bootstrapFirstAdmin(registration('race.two@example.com'), dependencies),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
    expect(await User.countDocuments()).toBe(1);
    expect(await authMongoClient.db().collection('account').countDocuments()).toBe(1);
    expect(await authMongoClient.db().collection('session').countDocuments()).toBe(0);
  });
});
