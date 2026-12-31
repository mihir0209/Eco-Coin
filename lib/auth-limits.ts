import { createHash } from 'node:crypto';
import AuthAttempt from '@/models/AuthAttempt';
import { ApiError } from '@/lib/http';
import connectDB from '@/lib/mongodb';

const limits = { login: 10, register: 4, recover: 6, confirm: 12, verify: 6, invitation: 8, mfa: 8 } as const;

async function consume(key: string, max: number, windowSeconds: number) {
  const now = Date.now();
  const end = (Math.floor(now / (windowSeconds * 1000)) + 1) * windowSeconds * 1000;
  // Expiry is only for cleanup. A delayed TTL pass cannot extend the window.
  const counter = await AuthAttempt.findOneAndUpdate({ _id: `${key}:${end}` }, {
    $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(end) },
  }, { upsert: true, returnDocument: 'after' }).lean();
  if (!counter) throw new ApiError(503, 'Please try again later.');
  if (counter.count > max) {
    const seconds = Math.ceil((end - now) / 1000);
    throw new ApiError(429, `Too many attempts. Try again in ${seconds} seconds.`, seconds);
  }
}

export async function limitAuth(action: keyof typeof limits, identity: string) {
  await connectDB();
  // The first budget bounds the number of per-identity records created by each operation.
  const digest = createHash('sha256').update(identity.trim().toLowerCase()).digest('hex');
  try {
    await AuthAttempt.init();
    await consume(action, 200, 60);
    await consume(`${action}:${digest}`, limits[action], 300);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(503, 'Account requests are temporarily unavailable. Try again later.');
  }
}
