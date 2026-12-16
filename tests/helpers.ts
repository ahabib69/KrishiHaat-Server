import mongoose from 'mongoose';
import request from 'supertest';
import app from '../src/app';
import { authMongoClient } from '../src/config/auth';
import config from '../src/config';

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
