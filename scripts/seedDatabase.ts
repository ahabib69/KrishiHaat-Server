import { auth } from '../src/config/auth';
import { Batch } from '../src/modules/batch/batch.model';
import { Crop } from '../src/modules/crop/crop.model';
import { Order } from '../src/modules/order/order.model';
import { Payment } from '../src/modules/payment/payment.model';
import { User } from '../src/modules/user/user.model';
import { seedBatches, seedCrops, seedOrders, seedUsers } from './seedData';

const ONE_DAY = 24 * 60 * 60 * 1000;

// The script can be run again and again:
// - a record that already exists (same email, crop name, batch title or tranId) is left as it is
// - a missing record is created
// So it never makes duplicates and never overwrites changes made while testing.

const seedAccounts = async (password: string) => {
  for (const account of seedUsers) {
    const exists = await User.exists({ email: account.email });

    if (exists) {
      continue;
    }

    // Accounts are created by BetterAuth itself, so the password is hashed the normal way.
    // Public sign-up only knows "user" and "operator", so the admin starts as a normal user.
    await auth.api.signUpEmail({
      body: {
        name: account.name,
        email: account.email,
        password,
        phone: account.phone,
        district: account.district,
        role: account.role === 'operator' ? 'operator' : 'user',
        farmName: account.farmName,
      },
    });

    // The development seed assigns its demo admin/operator roles here, after BetterAuth creates each account.
    await User.updateOne(
      { email: account.email },
      { role: account.role, isVerified: account.isVerified, address: account.address },
    );
  }
};

const seedCropCatalog = async () => {
  for (const crop of seedCrops) {
    await Crop.updateOne({ name: crop.name }, { $setOnInsert: crop }, { upsert: true });
  }
};

const seedBatchList = async () => {
  for (const batch of seedBatches) {
    const crop = await Crop.findOne({ name: batch.cropName });
    const operator = await User.findOne({ email: batch.operatorEmail });

    if (!crop || !operator) {
      throw new Error(`Seed batch "${batch.title}" points to a missing crop or operator`);
    }

    // Kg that belongs to paid orders (including the ones waiting for a refund) is no longer available
    const soldKg = seedOrders
      .filter((order) => order.batchTitle === batch.title && order.paymentStatus !== 'unpaid')
      .reduce((sum, order) => sum + order.quantityKg, 0);

    await Batch.updateOne(
      { title: batch.title, operatorEmail: batch.operatorEmail },
      {
        $setOnInsert: {
          cropId: crop._id,
          cropName: crop.name,
          category: crop.category,
          description: batch.description,
          image: batch.image,
          district: batch.district,
          harvestDate: new Date(Date.now() + batch.harvestInDays * ONE_DAY),
          totalKg: batch.totalKg,
          availableKg: batch.totalKg - soldKg,
          pricePerKg: batch.pricePerKg,
          minOrderKg: batch.minOrderKg,
          deliveryCharge: batch.deliveryCharge,
          status: batch.status,
          operatorName: operator.name,
          farmName: operator.farmName,
        },
      },
      { upsert: true },
    );
  }
};

const seedOrdersAndPayments = async () => {
  for (const order of seedOrders) {
    const batch = await Batch.findOne({ title: order.batchTitle });
    const buyer = await User.findOne({ email: order.buyerEmail });

    if (!batch || !buyer) {
      throw new Error(`Seed order ${order.tranId} points to a missing batch or buyer`);
    }

    const totalAmount = order.quantityKg * batch.pricePerKg + batch.deliveryCharge;

    await Order.updateOne(
      { tranId: order.tranId },
      {
        $setOnInsert: {
          batchId: batch._id,
          batchTitle: batch.title,
          cropName: batch.cropName,
          image: batch.image,
          harvestDate: batch.harvestDate,
          operatorEmail: batch.operatorEmail,
          farmName: batch.farmName,
          buyerName: buyer.name,
          buyerEmail: buyer.email,
          buyerPhone: buyer.phone,
          deliveryAddress: buyer.address,
          deliveryDistrict: buyer.district,
          quantityKg: order.quantityKg,
          pricePerKg: batch.pricePerKg,
          deliveryCharge: batch.deliveryCharge,
          totalAmount,
          status: order.status,
          paymentStatus: order.paymentStatus,
        },
      },
      { upsert: true },
    );

    const savedOrder = await Order.findOne({ tranId: order.tranId });
    const isPaymentValid = order.paymentStatus !== 'unpaid';

    // One payment record per order, like the payment gateway callback will save later.
    // These are demo records: no real money moved and the validation IDs are made up.
    await Payment.updateOne(
      { tranId: order.tranId },
      {
        $setOnInsert: {
          orderId: savedOrder?._id,
          batchId: batch._id,
          valId: isPaymentValid ? `SEED-VAL-${order.tranId}` : '',
          amount: totalAmount,
          currency: 'BDT',
          status: isPaymentValid ? 'VALID' : 'FAILED',
          cardType: isPaymentValid ? 'BKASH-BKash' : '',
          buyerEmail: buyer.email,
          operatorEmail: batch.operatorEmail,
          cropName: batch.cropName,
        },
      },
      { upsert: true },
    );
  }
};

export const seedDatabase = async (password: string) => {
  await seedAccounts(password);
  await seedCropCatalog();
  await seedBatchList();
  await seedOrdersAndPayments();

  return {
    users: await User.countDocuments(),
    crops: await Crop.countDocuments(),
    batches: await Batch.countDocuments(),
    orders: await Order.countDocuments(),
    payments: await Payment.countDocuments(),
  };
};
