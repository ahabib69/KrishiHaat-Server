import mongoose from 'mongoose';
import config from './index';

const connectDB = async () => {
  if (!config.mongodbUri) {
    throw new Error('MONGODB_URI is missing. Add it to the server .env file.');
  }

  await mongoose.connect(config.mongodbUri);
  console.log(`MongoDB connected: ${mongoose.connection.name}`);
};

export default connectDB;
