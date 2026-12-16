import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedBatches, seedCrops, seedOrders, seedUsers } from '../scripts/seedData';
import { seedDatabase } from '../scripts/seedDatabase';
import { authMongoClient } from '../src/config/auth';
import { Batch } from '../src/modules/batch/batch.model';
import { Crop } from '../src/modules/crop/crop.model';
import { Order } from '../src/modules/order/order.model';
import { Payment } from '../src/modules/payment/payment.model';
import { User } from '../src/modules/user/user.model';
import { closeTestDB, connectTestDB, login } from './helpers';

const PASSWORD = 'Seed-test-pass1';

let firstRun: Awaited<ReturnType<typeof seedDatabase>>;

beforeAll(async () => {
  await connectTestDB();
  firstRun = await seedDatabase(PASSWORD);
});

afterAll(async () => {
  await closeTestDB();
});

describe('seed script', () => {
  it('creates every record of the seed data', () => {
    expect(firstRun).toEqual({
      users: seedUsers.length,
      crops: seedCrops.length,
      batches: seedBatches.length,
      orders: seedOrders.length,
      payments: seedOrders.length,
    });
  });

  it('running it again creates no duplicates', async () => {
    const secondRun = await seedDatabase(PASSWORD);

    expect(secondRun).toEqual(firstRun);
  });

  it('running it again does not overwrite existing records', async () => {
    await Crop.updateOne({ name: 'Potato' }, { season: 'Changed by the admin' });
    await User.updateOne({ email: 'jahid@krishihaat.com' }, { isVerified: true });

    await seedDatabase(PASSWORD);

    expect((await Crop.findOne({ name: 'Potato' }).orFail()).season).toBe('Changed by the admin');
    expect((await User.findOne({ email: 'jahid@krishihaat.com' }).orFail()).isVerified).toBe(true);

    await User.updateOne({ email: 'jahid@krishihaat.com' }, { isVerified: false });
  });

  it('has one admin, two verified operators and one unverified operator', async () => {
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);
    expect(await User.countDocuments({ role: 'operator', isVerified: true })).toBe(2);
    expect(await User.countDocuments({ role: 'operator', isVerified: false })).toBe(1);
    expect(await User.countDocuments({ role: 'user' })).toBe(2);
  });

  it('the seeded accounts can log in, and passwords are stored hashed', async () => {
    const admin = await login('admin@krishihaat.com', PASSWORD);
    const wrongPassword = await login('admin@krishihaat.com', 'wrong-password');
    const accounts = await authMongoClient.db().collection('account').find().toArray();

    expect(admin.status).toBe(200);
    expect(admin.body.user.role).toBe('admin');
    expect(wrongPassword.status).toBe(401);
    expect(accounts).toHaveLength(seedUsers.length);
    expect(accounts.every((account) => account.password && account.password !== PASSWORD)).toBe(true);
  });

  it('has at least 8 active crops and uses only the six categories', async () => {
    const categories = await Crop.distinct('category');

    expect(await Crop.countDocuments({ isActive: true })).toBeGreaterThanOrEqual(8);
    expect(categories.sort()).toEqual(['Fish', 'Fruit', 'Honey & Dairy', 'Rice & Grain', 'Spice', 'Vegetable']);
  });

  it('has batches in every status, all owned by verified operators', async () => {
    const statuses = await Batch.distinct('status');
    const owners = await Batch.distinct('operatorEmail');

    expect(statuses.sort()).toEqual(['cancelled', 'delivered', 'dispatched', 'open']);
    expect(owners.sort()).toEqual(['karim@krishihaat.com', 'salma@krishihaat.com']);
    expect(await Batch.countDocuments({ status: 'open' })).toBeGreaterThanOrEqual(10);
  });

  it('open batches are still to be harvested', async () => {
    const lateOpenBatches = await Batch.countDocuments({ status: 'open', harvestDate: { $lt: new Date() } });

    expect(lateOpenBatches).toBe(0);
  });

  it('the stock of every batch matches its paid orders', async () => {
    const batches = await Batch.find();

    for (const batch of batches) {
      const orders = await Order.find({ batchId: batch._id, paymentStatus: { $ne: 'unpaid' } });
      const soldKg = orders.reduce((sum, order) => sum + order.quantityKg, 0);

      expect(batch.availableKg).toBe(batch.totalKg - soldKg);
      expect(batch.availableKg).toBeGreaterThanOrEqual(0);
    }
  });

  it('every order has a server-style total and one matching payment record', async () => {
    const orders = await Order.find();

    for (const order of orders) {
      const payment = await Payment.findOne({ tranId: order.tranId }).orFail();

      expect(order.totalAmount).toBe(order.quantityKg * order.pricePerKg + order.deliveryCharge);
      expect(payment.amount).toBe(order.totalAmount);
      expect(payment.orderId.toString()).toBe(order._id.toString());
      expect(payment.status).toBe(order.paymentStatus === 'unpaid' ? 'FAILED' : 'VALID');
    }
  });

  it('orders follow the status of their batch', async () => {
    const cancelledBatch = await Batch.findOne({ status: 'cancelled' }).orFail();
    const dispatchedBatch = await Batch.findOne({ status: 'dispatched' }).orFail();

    const refundOrders = await Order.find({ batchId: cancelledBatch._id });
    const dispatchedOrders = await Order.find({ batchId: dispatchedBatch._id });

    expect(refundOrders.length).toBeGreaterThan(0);
    expect(refundOrders.every((order) => order.paymentStatus === 'refund_pending')).toBe(true);
    expect(dispatchedOrders.every((order) => order.status === 'dispatched')).toBe(true);
  });
});
