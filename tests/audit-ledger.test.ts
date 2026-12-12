import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { disconnectDB } from '@/lib/mongodb';
import { verifyTimestamp, computeBlockHash, recordAuditEntry, verifyLedgerIntegrity,
  prepareAuditLedger, isNonceReplayed, GENESIS_HASH } from '@/lib/audit_ledger';
import AuditLedger from '@/models/AuditLedger';
import AuditHead from '@/models/AuditHead';
import { initializeSettlementFixtures, clearSettlementFixtures } from './device-settlement-fixtures';

function entry(nonce: string = crypto.randomUUID()) {
  return { deviceId: 'legacy-device', nonce, timestamp: Date.now(), eventType: 'telemetry', payload: { health: 80 }, signature: 'preserved-signature' };
}

describe('Preserved hash chain and transactional global audit head', () => {
  beforeAll(initializeSettlementFixtures);
  beforeEach(clearSettlementFixtures);
  afterAll(async () => { await clearSettlementFixtures(); await disconnectDB(); });

  it('accepts only millisecond numeric timestamps within ±300 seconds', () => {
    const now = Date.now();
    expect(verifyTimestamp(now - 299000).valid).toBe(true);
    expect(verifyTimestamp(now + 299000).valid).toBe(true);
    for (const invalid of [now - 301000, now + 301000, Math.floor(now / 1000), String(now), new Date(now), NaN, Infinity]) {
      expect(verifyTimestamp(invalid).valid).toBe(false);
    }
  });

  it('retains exact historical hash semantics including primitives, nulls and numeric-second hashes', () => {
    const input = { sequence: 1, previousHash: GENESIS_HASH, deviceId: 'old-device', nonce: 'old-nonce',
      timestamp: 1700000000, eventType: 'legacy', payload: null, signature: 'old-signature' };
    const historical = `1|${GENESIS_HASH}|old-device|old-nonce|2023-11-14T22:13:20.000Z|legacy||old-signature`;
    expect(computeBlockHash(input)).toBe(crypto.createHash('sha256').update(historical).digest('hex'));
    expect(computeBlockHash({ ...input, payload: 'raw' })).toBe(crypto.createHash('sha256')
      .update(historical.replace('|legacy||', '|legacy|raw|')).digest('hex'));
  });

  it('initializes from the preserved tail and appends without rewriting legacy rows', async () => {
    const old = entry('historical_nonce_0001');
    const timestamp = new Date(1700000000000);
    const hash = computeBlockHash({ ...old, timestamp, sequence: 1, previousHash: GENESIS_HASH });
    const legacy = await AuditLedger.create({ ...old, timestamp, sequence: 1, previousHash: GENESIS_HASH, hash });
    const before = legacy.toObject();
    await prepareAuditLedger();
    expect(await AuditHead.findById('global')).toMatchObject({ sequence: 1, hash });
    const next = await recordAuditEntry(entry());
    expect(next.entry).toMatchObject({ sequence: 2, previousHash: hash });
    expect((await AuditLedger.findById(legacy._id))?.toObject()).toEqual(before);
    expect(await verifyLedgerIntegrity()).toMatchObject({ valid: true, verifiedCount: 2 });
  });

  it('serializes independent concurrent writers into one contiguous global chain', async () => {
    const results = await Promise.all(Array.from({ length: 4 }, () => recordAuditEntry(entry())));
    expect(results.every((result) => result.success)).toBe(true);
    const entries = await AuditLedger.find().sort({ sequence: 1 });
    expect(entries.map((record) => record.sequence)).toEqual([1, 2, 3, 4]);
    expect(await verifyLedgerIntegrity()).toMatchObject({ valid: true, verifiedCount: 4 });
  });

  it('aborts head advancement and appended entries when the enclosing transaction fails', async () => {
    await prepareAuditLedger();
    await expect(mongoose.connection.transaction(async (session) => {
      await recordAuditEntry(entry(), session);
      throw new Error('Deliberate rollback');
    })).rejects.toThrow('Deliberate rollback');
    expect(await AuditLedger.countDocuments()).toBe(0);
    expect(await AuditHead.findById('global')).toMatchObject({ sequence: 0, hash: GENESIS_HASH });
  });

  it('rejects global nonce replays and never appends stale timestamps', async () => {
    const original = entry();
    expect((await recordAuditEntry(original)).success).toBe(true);
    expect(await isNonceReplayed(original.nonce)).toBe(true);
    expect(await recordAuditEntry({ ...original, deviceId: 'different-device' })).toMatchObject({ success: false, status: 409, replayed: true });
    expect(await recordAuditEntry({ ...entry(), timestamp: Date.now() - 400000 })).toMatchObject({ success: false, status: 400 });
    expect(await AuditLedger.countDocuments()).toBe(1);
  });

  it('detects payload tampering and a head that no longer matches the chain', async () => {
    const recorded = await recordAuditEntry(entry());
    await AuditLedger.updateOne({ _id: recorded.entry?._id }, { $set: { payload: { health: 1 } } });
    expect(await verifyLedgerIntegrity()).toMatchObject({ valid: false, brokenSequence: 1, error: 'Hash tampered' });
    await AuditLedger.updateOne({ _id: recorded.entry?._id }, { $set: { payload: { health: 80 } } });
    await AuditHead.updateOne({ _id: 'global' }, { $set: { hash: 'f'.repeat(64) } });
    expect(await verifyLedgerIntegrity()).toMatchObject({ valid: false, error: 'Audit head does not match preserved ledger tail' });
  });
});
