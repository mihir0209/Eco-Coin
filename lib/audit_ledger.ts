import crypto from 'crypto';
import mongoose, { ClientSession } from 'mongoose';
import connectDB from '@/lib/mongodb';
import { ApiError } from '@/lib/http';
import AuditLedger, { IAuditLedger } from '@/models/AuditLedger';
import AuditHead from '@/models/AuditHead';
import { canonicalizePayload } from './device_auth';

export const GENESIS_HASH = '0'.repeat(64);
export const DEFAULT_WINDOW_SECONDS = 300;

export function verifyTimestamp(timestamp: unknown, windowSeconds = DEFAULT_WINDOW_SECONDS): {
  valid: boolean; driftSeconds: number; error?: string;
} {
  if (typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp > 8640000000000000) {
    return { valid: false, driftSeconds: Infinity, error: 'Timestamp must be integer milliseconds' };
  }
  const driftSeconds = Math.abs(Date.now() - timestamp) / 1000;
  return driftSeconds <= windowSeconds ? { valid: true, driftSeconds } : {
    valid: false, driftSeconds, error: `Timestamp exceeds acceptable window of ±${windowSeconds}s`,
  };
}

// Preserve this legacy hash formula, including its historical numeric timestamp conversion.
export function computeBlockHash({ sequence, previousHash, deviceId, nonce, timestamp, eventType, payload, signature }: {
  sequence: number; previousHash: string; deviceId: string; nonce: string;
  timestamp: string | number | Date; eventType: string; payload: unknown; signature: string;
}): string {
  const tsStr = timestamp instanceof Date ? timestamp.toISOString()
    : typeof timestamp === 'number' ? new Date(timestamp < 1e11 ? timestamp * 1000 : timestamp).toISOString()
    : String(timestamp);
  return crypto.createHash('sha256').update([
    sequence, previousHash, deviceId, nonce, tsStr, eventType, canonicalizePayload(payload), signature,
  ].join('|')).digest('hex');
}

export async function prepareAuditLedger(): Promise<void> {
  await connectDB();
  // Index failures must prevent settlement, never silently disable uniqueness guarantees.
  await Promise.all([AuditLedger.init(), AuditHead.init()]);
  if (await AuditHead.exists({ _id: 'global' })) return;
  try {
    await mongoose.connection.transaction(async (session) => {
      if (await AuditHead.exists({ _id: 'global' }).session(session)) return;
      const tail = await AuditLedger.findOne().sort({ sequence: -1 }).session(session);
      await AuditHead.create([{
        _id: 'global', sequence: tail?.sequence ?? 0, hash: tail?.hash ?? GENESIS_HASH,
      }], { session });
    });
  } catch (error) {
    // A concurrent first writer may have initialized the same singleton. No other index error is recoverable.
    if (!(error instanceof mongoose.mongo.MongoServerError) || error.code !== 11000 ||
        error.keyValue?._id !== 'global' || !(await AuditHead.exists({ _id: 'global' }))) throw error;
  }
}

export async function isNonceReplayed(nonce: string): Promise<boolean> {
  if (!nonce) return true;
  await connectDB();
  await AuditLedger.init();
  return !!(await AuditLedger.exists({ nonce }));
}

export interface RecordEntryParams {
  deviceId: string; nonce: string; timestamp: number; eventType: string;
  payload: unknown; signature: string; enforceWindow?: boolean; windowSeconds?: number;
}

async function appendEntry(params: RecordEntryParams, session: ClientSession): Promise<IAuditLedger> {
  if (!session.inTransaction()) throw new Error('Audit append requires an active MongoDB transaction');
  const { deviceId, nonce, timestamp, eventType, payload, signature } = params;
  if (!deviceId || !nonce || !eventType || !signature ||
      !Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp > 8640000000000000) {
    throw new ApiError(400, 'Invalid audit parameters; timestamp must be integer milliseconds');
  }
  if (params.enforceWindow !== false) {
    const time = verifyTimestamp(timestamp, params.windowSeconds);
    if (!time.valid) throw new ApiError(400, time.error ?? 'Invalid audit timestamp');
  }
  if (await AuditLedger.exists({ nonce }).session(session)) throw new ApiError(409, 'Replay detected: nonce already committed');
  const head = await AuditHead.findById('global').session(session);
  if (!head) throw new Error('Audit head has not been initialized');
  const sequence = head.sequence + 1;
  const date = new Date(timestamp);
  const hash = computeBlockHash({ sequence, previousHash: head.hash, deviceId, nonce,
    timestamp: date, eventType, payload, signature });
  const updated = await AuditHead.updateOne(
    { _id: 'global', sequence: head.sequence, hash: head.hash }, { $set: { sequence, hash } }, { session }
  );
  if (updated.modifiedCount !== 1) throw new Error('Audit head changed without transaction conflict');
  const [entry] = await AuditLedger.create([{
    sequence, previousHash: head.hash, deviceId, nonce, timestamp: date, eventType, payload, signature, hash,
  }], { session });
  return entry;
}

export async function recordAuditEntry(params: RecordEntryParams, session?: ClientSession): Promise<{
  success: boolean; entry?: IAuditLedger; error?: string; status: number; replayed?: boolean;
}> {
  if (session) return { success: true, status: 201, entry: await appendEntry(params, session) };
  await prepareAuditLedger();
  try {
    const entry = await mongoose.connection.transaction((transaction) => appendEntry(params, transaction));
    return { success: true, status: 201, entry };
  } catch (error) {
    if (error instanceof ApiError) {
      return { success: false, status: error.status, error: error.message, replayed: error.status === 409 };
    }
    if (error instanceof mongoose.mongo.MongoServerError && error.code === 11000 && error.keyPattern?.nonce === 1) {
      return { success: false, status: 409, replayed: true, error: 'Replay detected: nonce already committed' };
    }
    throw error;
  }
}

export async function verifyLedgerIntegrity(): Promise<{
  valid: boolean; verifiedCount: number; error?: string; brokenSequence?: number;
}> {
  await connectDB();
  return mongoose.connection.transaction(async (session) => {
    let previousHash = GENESIS_HASH;
    let verifiedCount = 0;
    const cursor = AuditLedger.find().sort({ sequence: 1 }).session(session).cursor();
    try {
      for await (const entry of cursor) {
        const failure = entry.sequence !== verifiedCount + 1 ? 'Sequence mismatch'
          : entry.previousHash !== previousHash ? 'Hash pointer broken'
          : entry.hash !== computeBlockHash({ sequence: entry.sequence, previousHash: entry.previousHash,
              deviceId: entry.deviceId, nonce: entry.nonce, timestamp: entry.timestamp,
              eventType: entry.eventType, payload: entry.payload, signature: entry.signature }) ? 'Hash tampered' : undefined;
        if (failure) return { valid: false, verifiedCount, brokenSequence: entry.sequence, error: failure };
        previousHash = entry.hash;
        verifiedCount++;
      }
    } finally {
      await cursor.close();
    }
    const head = await AuditHead.findById('global').session(session);
    if (head && (head.sequence !== verifiedCount || head.hash !== previousHash)) {
      return { valid: false, verifiedCount, error: 'Audit head does not match preserved ledger tail' };
    }
    return { valid: true, verifiedCount };
  });
}
