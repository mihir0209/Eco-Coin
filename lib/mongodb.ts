import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { requireNamedDatabase } from '@/scripts/mongodb-uri';

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
  serverInstance?: { stop(): Promise<unknown> };
}

declare global {
  var mongooseCache: MongooseCache | undefined;
}

const cached: MongooseCache = global.mongooseCache ??= { conn: null, promise: null };

async function connectDB(): Promise<typeof mongoose> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) throw new Error('MONGODB_URI must be explicitly configured');
  if (uri === 'memory' && !['development', 'test'].includes(process.env.NODE_ENV ?? '')) {
    throw new Error('Memory database is permitted only in development or test');
  }
  if (cached.conn?.connection.readyState === 1) return cached.conn;
  if (!cached.promise) {
    if (uri !== 'memory') requireNamedDatabase(uri);
    cached.promise = (async () => {
      let connectionUri = uri;
      try {
        if (uri === 'memory') {
          const server = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
          cached.serverInstance = server;
          connectionUri = server.getUri('ecocoin');
        }
        return await mongoose.connect(connectionUri, { serverSelectionTimeoutMS: 5000 });
      } catch {
        if (cached.serverInstance) {
          await cached.serverInstance.stop();
          cached.serverInstance = undefined;
        }
        // Driver errors can include credentials or hosts. Keep connection details private.
        throw new Error('Database connection failed');
      }
    })();
  }
  try {
    cached.conn = await cached.promise;
    return cached.conn;
  } catch (error) {
    cached.promise = null;
    throw error;
  }
}

export async function disconnectDB(): Promise<void> {
  try {
    if (cached.promise) await cached.promise.catch(() => undefined);
    await mongoose.disconnect();
  } finally {
    cached.conn = null;
    cached.promise = null;
    if (cached.serverInstance) {
      await cached.serverInstance.stop();
      cached.serverInstance = undefined;
    }
  }
}

export default connectDB;
