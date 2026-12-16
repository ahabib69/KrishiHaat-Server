import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer: MongoMemoryServer;

// Runs once before all test files. The tests use a temporary in-memory MongoDB,
// so they never touch the development or production database.
export const setup = async () => {
  mongoServer = await MongoMemoryServer.create();

  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = mongoServer.getUri('krishihaat_test');
  process.env.CLIENT_URL = 'http://localhost:3000';
  process.env.BETTER_AUTH_SECRET = 'test-only-better-auth-secret-0123456789';
  process.env.JWT_SECRET = 'test-only-jwt-secret-0123456789';
};

export const teardown = async () => {
  await mongoServer.stop();
};
