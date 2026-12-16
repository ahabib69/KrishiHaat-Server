import { Server } from 'http';
import mongoose from 'mongoose';
import app from './app';
import config from './config';
import { authMongoClient } from './config/auth';
import connectDB from './config/db';

let server: Server;

const startServer = async () => {
  try {
    await connectDB();

    server = app.listen(config.port, () => {
      console.log(`KrishiHaat server is running on port ${config.port}`);
    });
  } catch (error) {
    console.error('Failed to start the server:', error);
    process.exit(1);
  }
};

// Close the HTTP server and the database connections before the process exits
const shutdown = async (reason: string) => {
  console.log(`${reason}. Shutting down...`);
  if (server) {
    server.close();
  }
  await mongoose.disconnect();
  await authMongoClient.close();
  process.exit(reason === 'SIGTERM' || reason === 'SIGINT' ? 0 : 1);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (error) => {
  console.error(error);
  shutdown('Unhandled promise rejection');
});

startServer();
