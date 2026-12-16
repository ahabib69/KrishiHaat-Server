import mongoose from 'mongoose';
import config from './index';

const connectDB = async () => {
  await mongoose.connect(config.mongodbUri);
  console.log(`MongoDB connected: ${mongoose.connection.name}`);
};

export default connectDB;
