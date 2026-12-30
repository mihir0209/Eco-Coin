import crypto from 'crypto';
import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import { requireAnyRole, requireOwner, requireUser } from '@/lib/auth';
import { evaluationSettlementsEnabled, ownerAccountQuery, rolesForUser } from '@/lib/access-policy';
import { ApiError, apiError, apiRoute, objectId, readBodyText, requestOrigin } from '@/lib/http';
import { recycleDevice } from '@/lib/settlement';
import Device from '@/models/Device';
import User from '@/models/User';
import Transaction from '@/models/Transaction';
import Notification from '@/models/Notification';
import AuditLedger from '@/models/AuditLedger';
import SyncBatch from '@/models/SyncBatch';
import { MAX_SYNC_BYTES, parseSyncSubmission, createSyncSigningString, verifySyncSignature, validateSyncFreshness } from '@/lib/device_auth';
import { prepareAuditLedger, recordAuditEntry, verifyLedgerIntegrity } from '@/lib/audit_ledger';

async function readSubmission(request: NextRequest): Promise<unknown> {
  if (['x-device-id', 'x-device-signature', 'x-device-timestamp', 'x-device-nonce'].some((key) => request.headers.has(key))) {
    throw new ApiError(400, 'Legacy attestation headers are not accepted');
  }
  const text = await readBodyText(request, MAX_SYNC_BYTES);
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new ApiError(400, 'Invalid JSON body'); }
  // Native JSON parsing silently overwrites duplicate keys. Reject them, including escaped aliases.
  const stack: ({ keys: Set<string>; expectsKey: boolean } | null)[] = [];
  for (const match of text.matchAll(/"(?:\\[\s\S]|[^"\\])*"|[{}\[\]:,]/g)) {
    const token = match[0];
    if (token === '{' || token === '[') {
      stack.push(token === '{' ? { keys: new Set(), expectsKey: true } : null);
      if (stack.length > 8) throw new ApiError(400, 'Sync body is nested too deeply');
    } else if (token === '}' || token === ']') {
      stack.pop();
    } else {
      const frame = stack[stack.length - 1];
      if (!frame) continue;
      if (token === ',') frame.expectsKey = true;
      else if (token === ':') frame.expectsKey = false;
      else if (frame.expectsKey) {
        const key: string = JSON.parse(token);
        if (frame.keys.has(key)) throw new ApiError(400, 'Duplicate JSON object key');
        frame.keys.add(key);
      }
    }
  }
  return parsed;
}

// Device HMAC authentication deliberately does not depend on a browser cookie or browser Origin.
export const POST = apiRoute('/api/sync', async request => {
  requestOrigin(request);
  if (!evaluationSettlementsEnabled()) throw new ApiError(403, 'Public sync is unavailable until partner-evidence issuance is implemented');
  const { envelope, signature } = parseSyncSubmission(await readSubmission(request));
  await connectDB();
  await Promise.all([prepareAuditLedger(), SyncBatch.init(), Device.init(), User.init(), Transaction.init(), Notification.init()]);
  const digest = crypto.createHash('sha256').update(createSyncSigningString(envelope)).digest('hex');
  const result = await mongoose.connection.transaction(async (session) => {
    const device = await Device.findById(envelope.deviceId)
      .select('+secretKey +keyProtocolVersion +credentialRotatedAt').session(session);
    if (!device || device.keyProtocolVersion !== 1 || !(device.credentialRotatedAt instanceof Date) ||
        !device.secretKey || !/^[0-9a-f]{64}$/.test(device.secretKey)) {
      throw new ApiError(401, 'Device credentials must be rotated for protocol version 1');
    }
    if (!verifySyncSignature(envelope, signature, device.secretKey)) throw new ApiError(401, 'Invalid device signature');
    const existing = await SyncBatch.findById(envelope.nonce).session(session);
    if (existing) {
      if (existing.deviceId !== envelope.deviceId || existing.digest !== digest) {
        throw new ApiError(409, 'Conflicting replay of a committed batch');
      }
      return existing.result;
    }
    if (!(await User.exists({ _id: device.userId, ...ownerAccountQuery() }).session(session))) {
      throw new ApiError(401, 'Device owner is not eligible for sync');
    }
    // Exact committed retries remain valid after their original freshness window expires.
    validateSyncFreshness(envelope);
    const nonces = [envelope.nonce, ...envelope.events.map((event) => event.nonce)];
    if (await AuditLedger.exists({ nonce: { $in: nonces } }).session(session)) {
      throw new ApiError(409, 'Replay or partial batch overlap detected');
    }
    await recordAuditEntry({ deviceId: envelope.deviceId, nonce: envelope.nonce,
      timestamp: envelope.timestamp, eventType: 'sync_batch', payload: envelope, signature, enforceWindow: false }, session);
    const results: { nonce: string; type: string; status: string; sequence: number; hash: string; coinsAwarded?: number }[] = [];
    for (const event of envelope.events) {
      let coinsAwarded: number | undefined;
      if (event.type === 'recycle') {
        const recycled = await recycleDevice(envelope.deviceId, String(device.userId), session);
        coinsAwarded = recycled.coinsAwarded;
      } else {
        const update: Record<string, number | string | Date> = { lastCheck: new Date(event.timestamp) };
        if (event.type === 'telemetry' || event.type === 'health_check') update.measurementsReportedAt = new Date(event.timestamp);
        for (const [key, value] of Object.entries(event.payload)) update[key] = value;
        if (typeof event.payload.health === 'number') {
          update.status = event.payload.health < 25 ? 'critical' : event.payload.health < 50 ? 'warning' : 'good';
        }
        const changed = await Device.updateOne(
          { _id: envelope.deviceId, userId: device.userId, isRecycled: false }, { $set: update }, { session }
        );
        if (changed.matchedCount !== 1) throw new ApiError(409, 'Device already recycled');
      }
      const audit = await recordAuditEntry({ deviceId: envelope.deviceId, nonce: event.nonce,
        timestamp: event.timestamp, eventType: event.type, payload: event.payload, signature, enforceWindow: false }, session);
      if (!audit.entry) throw new Error('Audit append returned no committed entry');
      results.push({ nonce: event.nonce, type: event.type, status: 'processed',
        sequence: audit.entry.sequence, hash: audit.entry.hash,
        ...(coinsAwarded !== undefined ? { coinsAwarded } : {}) });
    }
    const response = { success: true, data: { deviceId: envelope.deviceId, processedCount: results.length, results } };
    await SyncBatch.create([{ _id: envelope.nonce, deviceId: envelope.deviceId, digest, result: response }], { session });
    return response;
  });
  return NextResponse.json(result);
}, error => {
  if (error instanceof mongoose.mongo.MongoServerError && error.code === 11000 && error.keyPattern?.nonce === 1) {
    return apiError(new ApiError(409, 'Replay or nonce collision detected'));
  }
  return apiError(error);
});

export const GET = apiRoute('/api/sync', async request => {
  const user = await requireUser(request);
  const roles = rolesForUser(user);
  if (roles.includes('ledger_auditor')) {
    await requireAnyRole(request, ['ledger_auditor']);
    if ([...request.nextUrl.searchParams.keys()].length > 0) {
      throw new ApiError(400, 'Operator ledger review does not support event-level filters');
    }
    let ledgerIntegrity: { status: 'empty' | 'valid' | 'invalid' | 'unknown'; valid: boolean | null; verifiedCount: number | null; error?: string; brokenSequence?: number };
    try {
      const result = await verifyLedgerIntegrity();
      const consistentHead = result.error?.startsWith('Audit head') !== true;
      ledgerIntegrity = { ...result, status: result.valid && consistentHead ? result.verifiedCount ? 'valid' : 'empty' : 'invalid', valid: result.valid && consistentHead };
    } catch {
      ledgerIntegrity = { status: 'unknown', valid: null, verifiedCount: null, error: 'Ledger integrity could not be checked.' };
    }
    return NextResponse.json({ success: true, data: { ledgerIntegrity } }, { headers: { 'Cache-Control': 'no-store' } });
  }
  const owner = await requireOwner(request);
  if ([...request.nextUrl.searchParams.keys()].some((key) => !['deviceId', 'before', 'limit'].includes(key))) {
    throw new ApiError(400, 'Operator ledger review does not support event-level filters');
  }
  const deviceId = request.nextUrl.searchParams.get('deviceId');
  const query: { deviceId?: string | { $in: string[] } } = {};
  if (deviceId) {
    objectId(deviceId);
    const device = await Device.findOne({ _id: deviceId, userId: owner._id });
    if (!device) throw new ApiError(404, 'Device not found');
    query.deviceId = deviceId;
  } else {
    const devices = await Device.find({ userId: owner._id }).select('_id');
    query.deviceId = { $in: devices.map((device) => String(device._id)) };
  }
  const entries = await AuditLedger.find(query).sort({ sequence: -1 }).limit(50);
  return NextResponse.json({ success: true, data: {
    entries, count: entries.length,
  } }, { headers: { 'Cache-Control': 'no-store' } });
});
