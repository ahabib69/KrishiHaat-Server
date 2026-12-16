// Optional helper for local development: starts a real MongoDB (single-node replica set)
// on mongodb://127.0.0.1:27017 without installing MongoDB or using Atlas.
// Data is kept in the .local-db folder between restarts.
import fs from 'fs';
import path from 'path';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

const dbPath = path.join(process.cwd(), '.local-db');

const startLocalDatabase = async () => {
  fs.mkdirSync(dbPath, { recursive: true });

  const replSet = await MongoMemoryReplSet.create({
    replSet: { name: 'rs0', count: 1, storageEngine: 'wiredTiger' },
    instanceOpts: [{ port: 27017, dbPath }],
  });

  console.log('Local MongoDB is running.');
  console.log('MONGODB_URI=mongodb://127.0.0.1:27017/krishihaat?replicaSet=rs0');

  const stop = async () => {
    await replSet.stop({ doCleanup: false });
    process.exit(0);
  };

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
};

startLocalDatabase().catch((error) => {
  console.error('Could not start the local MongoDB:', error);
  process.exit(1);
});
