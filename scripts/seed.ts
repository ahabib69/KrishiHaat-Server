// Fills the database with demo data: npm run seed
// Safe to run more than once (see scripts/seedDatabase.ts).
import mongoose from 'mongoose';
import config from '../src/config';
import { authMongoClient } from '../src/config/auth';
import connectDB from '../src/config/db';
import { seedUsers } from './seedData';
import { seedDatabase } from './seedDatabase';
import { getDevelopmentSeedPassword } from './seedPolicy';

// Password for the demo accounts on a developer's machine. It is not a secret:
// it only exists so that everyone on the project can log in to local demo data.
const DEVELOPMENT_PASSWORD = 'KrishiHaat123';

const runSeed = async () => {
  const password = getDevelopmentSeedPassword(
    config.nodeEnv,
    config.mongodbUri,
    process.env.ALLOW_REMOTE_DEMO_SEED,
    process.env.SEED_PASSWORD,
    DEVELOPMENT_PASSWORD,
  );

  await connectDB();
  const counts = await seedDatabase(password);

  console.log('Seed finished. Documents in the database now:', counts);
  console.log('Demo accounts (new accounts use SEED_PASSWORD, or the development password from the README):');
  seedUsers.forEach((user) => {
    console.log(`  ${user.role.padEnd(8)} ${user.email}${user.role === 'operator' && !user.isVerified ? '  (not verified)' : ''}`);
  });
};

runSeed()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
    await authMongoClient.close();
  });
