import { Batch } from '../batch/batch.model';
import { CROP_CATEGORIES } from '../crop/crop.interface';
import { Order } from '../order/order.model';
import { User } from '../user/user.model';

// All numbers below are calculated by MongoDB with aggregation pipelines.
// Revenue and kg sold only count orders whose payment is "paid", so unpaid
// attempts and orders waiting for a refund are never counted as sales.

const getOperatorStats = async (operatorEmail: string) => {
  // $match keeps only this operator's documents, so one operator never sees another one's numbers
  const [batchStats] = await Batch.aggregate([
    { $match: { operatorEmail } },
    {
      $group: {
        _id: null,
        totalBatches: { $sum: 1 },
        // adds 1 for an open batch and 0 for every other batch
        openBatches: { $sum: { $cond: [{ $eq: ['$status', 'open'] }, 1, 0] } },
      },
    },
  ]);

  const [salesStats] = await Order.aggregate([
    { $match: { operatorEmail, paymentStatus: 'paid' } },
    {
      $group: {
        _id: null,
        kgSold: { $sum: '$quantityKg' },
        revenue: { $sum: '$totalAmount' },
      },
    },
  ]);

  // aggregate() returns an empty array when nothing matches, so every number falls back to 0
  return {
    totalBatches: batchStats?.totalBatches ?? 0,
    openBatches: batchStats?.openBatches ?? 0,
    kgSold: salesStats?.kgSold ?? 0,
    revenue: salesStats?.revenue ?? 0,
  };
};

const getAdminStats = async () => {
  const [userStats] = await User.aggregate([
    {
      $group: {
        _id: null,
        totalUsers: { $sum: 1 },
        totalOperators: { $sum: { $cond: [{ $eq: ['$role', 'operator'] }, 1, 0] } },
        pendingOperators: {
          $sum: {
            $cond: [{ $and: [{ $eq: ['$role', 'operator'] }, { $eq: ['$isVerified', false] }] }, 1, 0],
          },
        },
      },
    },
  ]);

  const [batchStats] = await Batch.aggregate([{ $group: { _id: null, totalBatches: { $sum: 1 } } }]);

  const [revenueStats] = await Order.aggregate([
    { $match: { paymentStatus: 'paid' } },
    { $group: { _id: null, totalRevenue: { $sum: '$totalAmount' } } },
  ]);

  // Orders do not store the category, so each paid order is joined with its batch
  // and the totals are grouped by the category of that batch (data for the admin chart)
  const categoryRows: { _id: string; revenue: number; kgSold: number }[] = await Order.aggregate([
    { $match: { paymentStatus: 'paid' } },
    { $lookup: { from: 'batches', localField: 'batchId', foreignField: '_id', as: 'batch' } },
    { $unwind: '$batch' },
    {
      $group: {
        _id: '$batch.category',
        revenue: { $sum: '$totalAmount' },
        kgSold: { $sum: '$quantityKg' },
      },
    },
  ]);

  // The chart always gets all six categories, with 0 for a category that has no sales yet
  const revenueByCategory = CROP_CATEGORIES.map((category) => {
    const row = categoryRows.find((item) => item._id === category);

    return { category, revenue: row?.revenue ?? 0, kgSold: row?.kgSold ?? 0 };
  });

  return {
    // every account: buyers, operators and admins
    totalUsers: userStats?.totalUsers ?? 0,
    totalOperators: userStats?.totalOperators ?? 0,
    pendingOperators: userStats?.pendingOperators ?? 0,
    totalBatches: batchStats?.totalBatches ?? 0,
    totalRevenue: revenueStats?.totalRevenue ?? 0,
    revenueByCategory,
  };
};

export const StatsService = {
  getOperatorStats,
  getAdminStats,
};
