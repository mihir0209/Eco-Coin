import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type connectDatabase from '@/lib/mongodb';
import type { disconnectDB as disconnectDatabase } from '@/lib/mongodb';

const mocks = vi.hoisted(() => {
  const stop = vi.fn().mockResolvedValue(undefined);
  const getUri = vi.fn().mockReturnValue('mongodb://127.0.0.1:27018/ecocoin?replicaSet=test');
  const connection = { readyState: 0 };
  const driver = { connection, connect: vi.fn(), disconnect: vi.fn().mockResolvedValue(undefined) };
  return { driver, stop, getUri, create: vi.fn().mockResolvedValue({ stop, getUri }) };
});
vi.mock('mongoose', () => ({ default: mocks.driver }));
vi.mock('mongodb-memory-server', () => ({ MongoMemoryReplSet: { create: mocks.create } }));

let connectDB: typeof connectDatabase;
let disconnectDB: typeof disconnectDatabase;

beforeEach(async () => {
  vi.clearAllMocks();
  vi.resetModules();
  delete global.mongooseCache;
  mocks.driver.connection.readyState = 0;
  mocks.driver.connect.mockImplementation(async () => {
    mocks.driver.connection.readyState = 1;
    return mocks.driver;
  });
  vi.stubEnv('NODE_ENV', 'test');
  vi.stubEnv('MONGODB_URI', 'mongodb://localhost:27017/disposable?replicaSet=test');
  // Intentionally reload the module to isolate its process-global connection boundary.
  ({ default: connectDB, disconnectDB } = await import('@/lib/mongodb'));
});
afterEach(async () => {
  await disconnectDB();
  delete global.mongooseCache;
  vi.unstubAllEnvs();
});

describe('Explicit database connector', () => {
  it('preserves the configured URI/database and shares concurrent connections', async () => {
    const [first, second] = await Promise.all([connectDB(), connectDB()]);
    expect(first).toBe(second);
    expect(mocks.driver.connect).toHaveBeenCalledTimes(1);
    expect(mocks.driver.connect).toHaveBeenCalledWith('mongodb://localhost:27017/disposable?replicaSet=test', expect.any(Object));
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('fails closed on a configured connection failure, without exposing its URI', async () => {
    mocks.driver.connect.mockRejectedValueOnce(new Error('mongodb://user:private@host/unavailable'));
    await expect(connectDB()).rejects.toThrow('Database connection failed');
    expect(mocks.create).not.toHaveBeenCalled();
    await expect(connectDB()).resolves.toBe(mocks.driver);
    expect(mocks.driver.connect).toHaveBeenCalledTimes(2);
  });

  it('requires an explicit URI', async () => {
    vi.stubEnv('MONGODB_URI', '');
    await expect(connectDB()).rejects.toThrow('MONGODB_URI must be explicitly configured');
    expect(mocks.driver.connect).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('starts a transaction-capable replica only after explicit memory opt-in', async () => {
    vi.stubEnv('MONGODB_URI', 'memory');
    await connectDB();
    expect(mocks.create).toHaveBeenCalledWith({ replSet: { count: 1, storageEngine: 'wiredTiger' } });
    expect(mocks.getUri).toHaveBeenCalledWith('ecocoin');
    await disconnectDB();
    expect(mocks.stop).toHaveBeenCalledTimes(1);
  });

  it('rejects memory mode in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('MONGODB_URI', 'memory');
    await expect(connectDB()).rejects.toThrow('Memory database is permitted only in development or test');
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.driver.connect).not.toHaveBeenCalled();
  });

  it('stops an opted-in replica when its connection fails', async () => {
    vi.stubEnv('MONGODB_URI', 'memory');
    mocks.driver.connect.mockRejectedValueOnce(new Error('unavailable'));
    await expect(connectDB()).rejects.toThrow('Database connection failed');
    expect(mocks.stop).toHaveBeenCalledTimes(1);
  });
});
