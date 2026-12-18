import mongoose from 'mongoose';
import { authMongoClient } from '../config/auth';
import connectDB from '../config/db';
import {
  AdminBootstrapError,
  bootstrapFirstAdmin,
  prepareFirstAdminBootstrap,
} from '../modules/user/adminBootstrap';
import { createAdminBootstrapDependencies } from '../modules/user/adminBootstrapMongo';

const runBootstrap = async () => {
  // Validate the explicit flag and all inputs before opening a database connection.
  const registration = prepareFirstAdminBootstrap(process.argv.slice(2), process.env);

  try {
    await connectDB();
    await bootstrapFirstAdmin(registration, createAdminBootstrapDependencies());
    console.log('First production administrator created through BetterAuth. Credential values were not logged.');
  } finally {
    await mongoose.disconnect();
    await authMongoClient.close();
  }
};

runBootstrap().catch((error: unknown) => {
  if (error instanceof AdminBootstrapError) {
    console.error(error.message);
  } else {
    console.error('Admin bootstrap failed; inspect the database state before retrying. No credential values were logged.');
  }

  process.exitCode = 1;
});
