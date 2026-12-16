import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app';
import { authMongoClient } from '../src/config/auth';
import config from '../src/config';
import { Batch } from '../src/modules/batch/batch.model';
import { Order } from '../src/modules/order/order.model';
import { User } from '../src/modules/user/user.model';

export const ORIGIN = 'http://localhost:3000';

export const connectTestDB = async () => {
  await mongoose.connect(config.mongodbUri);
  await mongoose.connection.dropDatabase();
};

export const closeTestDB = async () => {
  await mongoose.disconnect();
  await authMongoClient.close();
};

export const validBuyer = {
  name: 'Rahim Uddin',
  email: 'rahim@example.com',
  password: 'Secret1x',
  phone: '01712345678',
  district: 'Dhaka',
  role: 'user',
};

export const validOperator = {
  name: 'Karim Mia',
  email: 'karim@example.com',
  password: 'Secret1x',
  phone: '01812345678',
  district: 'Rajshahi',
  role: 'operator',
  farmName: 'Karim Mango Garden',
};

export const register = (body: Record<string, unknown>) => {
  return request(app).post('/api/auth/sign-up/email').set('Origin', ORIGIN).send(body);
};

export const login = (email: string, password: string) => {
  return request(app).post('/api/auth/sign-in/email').set('Origin', ORIGIN).send({ email, password });
};

// Turns the session cookie from a sign-up / sign-in response into a JWT, like the frontend does
export const getAccessToken = async (authResponse: request.Response) => {
  const cookies = authResponse.get('Set-Cookie') ?? [];
  const tokenResponse = await request(app).get('/api/users/token').set('Cookie', cookies);

  return tokenResponse.body.data.token as string;
};

// ---------- Helpers for the feature tests (Phase 3 and later) ----------

export const adminAccount = { ...validBuyer, name: 'Site Admin', email: 'admin@example.com' };
export const secondBuyer = { ...validBuyer, name: 'Sadia Islam', email: 'sadia@example.com', phone: '01912345678' };
export const secondOperator = {
  ...validOperator,
  name: 'Salma Khatun',
  email: 'salma@example.com',
  farmName: 'Salma Agro Farm',
};
export const unverifiedOperator = {
  ...validOperator,
  name: 'Jahid Hasan',
  email: 'jahid@example.com',
  farmName: 'Jahid Organic Farm',
};

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

// Registers an account like a real visitor and returns its JWT.
// "changes" are written straight to the database afterwards, because public sign-up
// can never create an admin or a verified operator.
export const createAccount = async (
  account: { email: string; password: string },
  changes: { role?: string; isVerified?: boolean } = {},
) => {
  await register(account);

  if (Object.keys(changes).length > 0) {
    await User.updateOne({ email: account.email }, changes);
  }

  return getAccessToken(await login(account.email, account.password));
};

export const daysFromNow = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);

export const cropPayload = (changes: Record<string, unknown> = {}) => ({
  name: 'Himsagar Mango',
  category: 'Fruit' as const,
  image: 'https://example.com/images/mango.jpg',
  season: 'Summer (May - June)',
  description: 'Sweet fibreless mango from Rajshahi.',
  ...changes,
});

export const batchPayload = (cropId: string, changes: Record<string, unknown> = {}) => ({
  cropId,
  title: 'Himsagar Mango - June Harvest',
  description: 'Tree-ripened mango from our garden in Puthia, packed in crates.',
  image: 'https://example.com/images/mango-batch.jpg',
  district: 'Rajshahi',
  harvestDate: daysFromNow(20).toISOString(),
  totalKg: 100,
  pricePerKg: 110,
  minOrderKg: 10,
  deliveryCharge: 150,
  ...changes,
});

// Saves an order straight into the database. Used for states the API cannot reach yet:
// paying is built in Phase 4, so a "paid" order is written here the way the payment
// flow will leave it (order confirmed + paid, and the kg taken out of the batch stock).
export const saveOrder = async (batchId: string, buyerEmail: string, quantityKg: number, paid = true) => {
  const batch = await Batch.findById(batchId).orFail();

  const order = await Order.create({
    batchId: batch._id,
    batchTitle: batch.title,
    cropName: batch.cropName,
    image: batch.image,
    harvestDate: batch.harvestDate,
    operatorEmail: batch.operatorEmail,
    farmName: batch.farmName,
    buyerName: 'Test Buyer',
    buyerEmail,
    buyerPhone: '01712345678',
    deliveryAddress: 'House 10, Road 2, Dhanmondi, Dhaka',
    deliveryDistrict: 'Dhaka',
    quantityKg,
    pricePerKg: batch.pricePerKg,
    deliveryCharge: batch.deliveryCharge,
    totalAmount: quantityKg * batch.pricePerKg + batch.deliveryCharge,
    status: paid ? 'confirmed' : 'pending',
    paymentStatus: paid ? 'paid' : 'unpaid',
    tranId: `TEST-${new mongoose.Types.ObjectId().toString()}`,
  });

  if (paid) {
    await Batch.updateOne({ _id: batch._id }, { $inc: { availableKg: -quantityKg } });
  }

  return order;
};
