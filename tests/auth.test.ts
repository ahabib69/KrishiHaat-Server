import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import app from '../src/app';
import config from '../src/config';
import { User } from '../src/modules/user/user.model';
import { closeTestDB, connectTestDB, getAccessToken, login, register, validBuyer, validOperator } from './helpers';

beforeAll(async () => {
  await connectTestDB();
  await User.init();
});

afterAll(async () => {
  await closeTestDB();
});

describe('registration', () => {
  it('registers a buyer in the users collection with safe defaults', async () => {
    const response = await register(validBuyer);

    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({ email: 'rahim@example.com', role: 'user', isVerified: false });
    expect(response.get('Set-Cookie')?.join(';')).toContain('HttpOnly');

    const saved = await User.findOne({ email: 'rahim@example.com' }).lean();
    expect(saved).toMatchObject({ name: 'Rahim Uddin', phone: '01712345678', district: 'Dhaka', role: 'user' });
  });

  it('registers an operator who is not verified yet', async () => {
    const response = await register(validOperator);

    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({ role: 'operator', isVerified: false, farmName: 'Karim Mango Garden' });
  });

  it('rejects registration as admin and creates no account', async () => {
    const response = await register({ ...validBuyer, email: 'admin-try@example.com', role: 'admin' });

    expect(response.status).toBe(400);
    expect(await User.countDocuments({ email: 'admin-try@example.com' })).toBe(0);
  });

  it('rejects any other unknown role', async () => {
    const response = await register({ ...validBuyer, email: 'root-try@example.com', role: 'superuser' });

    expect(response.status).toBe(400);
  });

  it('ignores isVerified sent by the client', async () => {
    const response = await register({
      ...validOperator,
      email: 'sneaky@example.com',
      isVerified: true,
    });

    const saved = await User.findOne({ email: 'sneaky@example.com' }).lean();

    expect(response.status).toBe(200);
    expect(saved?.isVerified).toBe(false);
  });

  it('requires a farm name for operators', async () => {
    const response = await register({ ...validOperator, email: 'nofarm@example.com', farmName: '' });

    expect(response.status).toBe(400);
    expect(response.body.message).toMatch(/farm/i);
  });

  it.each([
    ['a short password', { password: 'Ab1' }],
    ['a password without an uppercase letter', { password: 'secret1x' }],
    ['a password without a lowercase letter', { password: 'SECRET1X' }],
    ['an invalid phone number', { phone: '12345' }],
    ['a district outside the 64 districts', { district: 'Kolkata' }],
    ['an invalid email', { email: 'not-an-email' }],
    ['a missing account type', { role: undefined }],
  ])('rejects %s', async (_label, change) => {
    const response = await register({ ...validBuyer, email: 'other@example.com', ...change });

    expect(response.status).toBe(400);
  });

  it('rejects an email that is already registered', async () => {
    const response = await register(validBuyer);

    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await User.countDocuments({ email: 'rahim@example.com' })).toBe(1);
  });

  it('keeps exactly one unique index on users.email', async () => {
    const indexes = await User.collection.indexes();
    const emailIndexes = indexes.filter((index) => JSON.stringify(index.key) === '{"email":1}');

    expect(emailIndexes).toHaveLength(1);
    expect(emailIndexes[0]).toMatchObject({ name: 'users_email_uidx', unique: true });
  });

  it('never stores the password in plain text', async () => {
    const account = await mongoose.connection.collection('account').findOne({ providerId: 'credential' });

    expect(account?.password).toBeDefined();
    expect(account?.password).not.toContain(validBuyer.password);

    const user = await mongoose.connection.collection('users').findOne({ email: 'rahim@example.com' });
    expect(user).not.toHaveProperty('password');
  });

  it('uses only the five application collections and BetterAuth\'s own collections', async () => {
    const collections = await mongoose.connection.db!.listCollections().toArray();
    const names = collections.map((collection) => collection.name);

    // Mongoose creates the (still empty) crops, batches, orders and payments collections
    // when it builds their indexes, so they may or may not exist at this moment
    const allowed = ['users', 'crops', 'batches', 'orders', 'payments', 'session', 'account', 'verification'];

    expect(names).toEqual(expect.arrayContaining(['account', 'session', 'users']));
    expect(names.filter((name) => !allowed.includes(name))).toEqual([]);
  });
});

describe('login and JWT', () => {
  it('logs in with the correct password and sets a session cookie', async () => {
    const response = await login(validBuyer.email, validBuyer.password);

    expect(response.status).toBe(200);
    expect(response.get('Set-Cookie')?.join(';')).toContain('better-auth.session_token');
    expect(JSON.stringify(response.body)).not.toContain(validBuyer.password);
  });

  it('rejects a wrong password with 401', async () => {
    const response = await login(validBuyer.email, 'WrongPass1');

    expect(response.status).toBe(401);
  });

  it('rejects an unknown email with 401', async () => {
    const response = await login('nobody@example.com', 'Secret1x');

    expect(response.status).toBe(401);
  });

  it('GET /api/users/token returns 401 without a session cookie', async () => {
    const response = await request(app).get('/api/users/token');

    expect(response.status).toBe(401);
    expect(response.body.success).toBe(false);
  });

  it('GET /api/users/token gives a JWT signed with JWT_SECRET', async () => {
    const token = await getAccessToken(await login(validOperator.email, validOperator.password));
    const decoded = jwt.verify(token, config.jwtSecret) as jwt.JwtPayload;

    expect(decoded).toMatchObject({ email: 'karim@example.com', role: 'operator' });
    expect(decoded.exp! - decoded.iat!).toBe(15 * 60);
  });

  it('GET /api/users/me returns the profile of the token owner', async () => {
    const token = await getAccessToken(await login(validBuyer.email, validBuyer.password));
    const response = await request(app).get('/api/users/me').set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.data).toMatchObject({ email: 'rahim@example.com', role: 'user', district: 'Dhaka' });
    expect(response.body.data).not.toHaveProperty('password');
  });

  it('the session ends after sign-out', async () => {
    const loginResponse = await login(validBuyer.email, validBuyer.password);
    const cookies = loginResponse.get('Set-Cookie') ?? [];

    await request(app).post('/api/auth/sign-out').set('Origin', 'http://localhost:3000').set('Cookie', cookies);
    const response = await request(app).get('/api/users/token').set('Cookie', cookies);

    expect(response.status).toBe(401);
  });
});

describe('profile update rules', () => {
  it('lets a user update phone, district and address', async () => {
    const loginResponse = await login(validBuyer.email, validBuyer.password);
    const response = await request(app)
      .post('/api/auth/update-user')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', loginResponse.get('Set-Cookie') ?? [])
      .send({ phone: '01912345678', district: 'Khulna', address: 'Sonadanga, Khulna' });

    expect(response.status).toBe(200);

    const saved = await User.findOne({ email: 'rahim@example.com' }).lean();
    expect(saved).toMatchObject({ phone: '01912345678', district: 'Khulna', address: 'Sonadanga, Khulna' });
  });

  it.each([
    ['role', { role: 'admin' }],
    ['isVerified', { isVerified: true }],
    ['email', { email: 'changed@example.com' }],
  ])('does not let a user change their own %s', async (_field, body) => {
    const loginResponse = await login(validOperator.email, validOperator.password);
    const response = await request(app)
      .post('/api/auth/update-user')
      .set('Origin', 'http://localhost:3000')
      .set('Cookie', loginResponse.get('Set-Cookie') ?? [])
      .send(body);

    expect(response.status).toBe(400);

    const saved = await User.findOne({ email: 'karim@example.com' }).lean();
    expect(saved).toMatchObject({ role: 'operator', isVerified: false, email: 'karim@example.com' });
  });
});
