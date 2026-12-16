import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Batch } from '../src/modules/batch/batch.model';
import { Crop } from '../src/modules/crop/crop.model';
import { Order } from '../src/modules/order/order.model';
import { Payment } from '../src/modules/payment/payment.model';
import { User } from '../src/modules/user/user.model';
import { closeTestDB, connectTestDB } from './helpers';

const cropData = {
  name: 'Himsagar Mango',
  category: 'Fruit' as const,
  image: 'https://example.com/mango.jpg',
  season: 'May - June',
  description: 'Sweet, fibreless mango from Rajshahi and Chapainawabganj.',
};

const batchData = {
  cropId: new Types.ObjectId(),
  cropName: 'Himsagar Mango',
  category: 'Fruit' as const,
  title: 'Himsagar from Bagha orchards',
  description: 'Tree-ripened and picked the day before dispatch.',
  image: 'https://example.com/batch.jpg',
  district: 'Rajshahi',
  harvestDate: new Date('2027-05-25'),
  totalKg: 500,
  availableKg: 500,
  pricePerKg: 120,
  minOrderKg: 5,
  deliveryCharge: 150,
  operatorName: 'Karim Mia',
  operatorEmail: 'karim@example.com',
  farmName: 'Karim Mango Garden',
};

const orderData = {
  batchId: new Types.ObjectId(),
  batchTitle: 'Himsagar from Bagha orchards',
  cropName: 'Himsagar Mango',
  image: 'https://example.com/batch.jpg',
  harvestDate: new Date('2027-05-25'),
  operatorEmail: 'karim@example.com',
  farmName: 'Karim Mango Garden',
  buyerName: 'Rahim Uddin',
  buyerEmail: 'rahim@example.com',
  buyerPhone: '01712345678',
  deliveryAddress: 'House 12, Road 5, Dhanmondi',
  deliveryDistrict: 'Dhaka',
  quantityKg: 10,
  pricePerKg: 120,
  deliveryCharge: 150,
  totalAmount: 1350,
  tranId: 'KH-TEST-0001',
};

const paymentData = {
  orderId: new Types.ObjectId(),
  batchId: new Types.ObjectId(),
  tranId: 'KH-TEST-0001',
  valId: 'VAL-0001',
  amount: 1350,
  status: 'VALID' as const,
  cardType: 'BKASH-BKash',
  buyerEmail: 'rahim@example.com',
  operatorEmail: 'karim@example.com',
  cropName: 'Himsagar Mango',
};

// Returns the names of the fields that fail Mongoose validation
const getInvalidFields = async (doc: mongoose.Document) => {
  try {
    await doc.validate();
    return [];
  } catch (error) {
    return Object.keys((error as mongoose.Error.ValidationError).errors).sort();
  }
};

const getIndexNames = async (model: mongoose.Model<any>) => {
  const indexes = await model.collection.indexes();
  return indexes.map((index) => index.name);
};

beforeAll(async () => {
  await connectTestDB();
  // Build every index before the tests, otherwise unique checks could run too early
  await Promise.all([User.init(), Crop.init(), Batch.init(), Order.init(), Payment.init()]);
});

afterAll(async () => {
  await closeTestDB();
});

describe('database connection', () => {
  it('connects and uses the five required collection names', () => {
    expect(mongoose.connection.readyState).toBe(1);
    expect(User.collection.name).toBe('users');
    expect(Crop.collection.name).toBe('crops');
    expect(Batch.collection.name).toBe('batches');
    expect(Order.collection.name).toBe('orders');
    expect(Payment.collection.name).toBe('payments');
  });
});

describe('User model', () => {
  it('applies the defaults: role user, isVerified false', async () => {
    const user = await User.create({ name: 'Model User', email: 'Model.User@Example.com' });

    expect(user.role).toBe('user');
    expect(user.isVerified).toBe(false);
    expect(user.email).toBe('model.user@example.com');
    expect(user.createdAt).toBeInstanceOf(Date);
  });

  it('requires name and email', async () => {
    const invalidFields = await getInvalidFields(new User({}));

    expect(invalidFields).toEqual(['email', 'name']);
  });

  it('rejects a role outside user | operator | admin', async () => {
    const invalidFields = await getInvalidFields(new User({ name: 'X Y', email: 'x@example.com', role: 'superadmin' }));

    expect(invalidFields).toEqual(['role']);
  });

  it('does not allow two users with the same email', async () => {
    await expect(User.create({ name: 'Copy', email: 'model.user@example.com' })).rejects.toMatchObject({
      code: 11000,
    });
  });
});

describe('Crop model', () => {
  it('saves a valid crop with isActive true by default', async () => {
    const crop = await Crop.create(cropData);

    expect(crop.isActive).toBe(true);
    expect(crop.createdAt).toBeInstanceOf(Date);
  });

  it('requires name, category, image, season and description', async () => {
    const invalidFields = await getInvalidFields(new Crop({}));

    expect(invalidFields).toEqual(['category', 'description', 'image', 'name', 'season']);
  });

  it('accepts only the six categories', async () => {
    const invalidFields = await getInvalidFields(new Crop({ ...cropData, category: 'Flower' }));

    expect(invalidFields).toEqual(['category']);
  });

  it('does not allow two crops with the same name', async () => {
    await expect(Crop.create(cropData)).rejects.toMatchObject({ code: 11000 });
  });
});

describe('Batch model', () => {
  it('saves a valid batch with status open by default', async () => {
    const batch = await Batch.create(batchData);

    expect(batch.status).toBe('open');
    expect(batch.cropId).toBeInstanceOf(Types.ObjectId);
    expect(batch.harvestDate).toBeInstanceOf(Date);
  });

  it('requires every batch field', async () => {
    const invalidFields = await getInvalidFields(new Batch({}));

    expect(invalidFields).toEqual(Object.keys(batchData).sort());
  });

  it('rejects an unknown status, category or district', async () => {
    const batch = new Batch({ ...batchData, status: 'sold', category: 'Flower', district: 'Kolkata' });

    expect(await getInvalidFields(batch)).toEqual(['category', 'district', 'status']);
  });

  it('rejects negative stock and zero price', async () => {
    const batch = new Batch({ ...batchData, availableKg: -1, pricePerKg: 0 });

    expect(await getInvalidFields(batch)).toEqual(['availableKg', 'pricePerKg']);
  });

  it('has the query indexes', async () => {
    const indexNames = await getIndexNames(Batch);

    expect(indexNames).toEqual(expect.arrayContaining(['status_1_harvestDate_1', 'operatorEmail_1', 'cropId_1']));
  });
});

describe('Order model', () => {
  it('saves a valid order with status pending and paymentStatus unpaid by default', async () => {
    const order = await Order.create(orderData);

    expect(order.status).toBe('pending');
    expect(order.paymentStatus).toBe('unpaid');
    expect(order.createdAt).toBeInstanceOf(Date);
  });

  it('requires the order fields', async () => {
    const invalidFields = await getInvalidFields(new Order({}));

    expect(invalidFields).toEqual(Object.keys(orderData).sort());
  });

  it('rejects an unknown status or paymentStatus', async () => {
    const order = new Order({ ...orderData, status: 'shipped', paymentStatus: 'refunded' });

    expect(await getInvalidFields(order)).toEqual(['paymentStatus', 'status']);
  });

  it('does not allow two orders with the same tranId', async () => {
    await expect(Order.create(orderData)).rejects.toMatchObject({ code: 11000 });
  });
});

describe('Payment model', () => {
  it('saves a valid payment with currency BDT by default', async () => {
    const payment = await Payment.create(paymentData);

    expect(payment.currency).toBe('BDT');
    expect(payment.createdAt).toBeInstanceOf(Date);
  });

  it('accepts only VALID, FAILED or CANCELLED as status', async () => {
    const invalidFields = await getInvalidFields(new Payment({ ...paymentData, status: 'PENDING' }));

    expect(invalidFields).toEqual(['status']);
  });

  it('requires orderId, batchId, tranId, amount, status, emails and cropName', async () => {
    const invalidFields = await getInvalidFields(new Payment({}));

    expect(invalidFields).toEqual([
      'amount',
      'batchId',
      'buyerEmail',
      'cropName',
      'operatorEmail',
      'orderId',
      'status',
      'tranId',
    ]);
  });

  it('does not allow two payments with the same tranId', async () => {
    await expect(Payment.create(paymentData)).rejects.toMatchObject({ code: 11000 });
  });
});
