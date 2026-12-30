import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import mongoose from 'mongoose';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import User from '@/models/User';
import Transaction from '@/models/Transaction';
import RetirementDisposition from '@/models/RetirementDisposition';
import { disposeRetiredRecord, listRetiredRecords, resolveRetiredPayouts, retiredCollection, retirementSnapshot, type DispositionInput } from '@/lib/retirement';
import { GET, POST } from '@/app/api/admin/retirement/route';
import { dummyPassword, request, sessionCookie } from './api/helpers';

let ownerId: string, administratorId: string, adminCookie: string, ownerCookie: string;
const evidence = 'Reviewed original debits and partial writes; beneficiaries consented to this final disposition.';
async function historical(resource: string, fields: Record<string, unknown>) {
  const document = { _id: new mongoose.Types.ObjectId(), ...fields };
  await retiredCollection(resource).insertOne(document);
  return document;
}
function input(resource: DispositionInput['resource'], document: Record<string, unknown>, payouts: DispositionInput['payouts']): DispositionInput {
  return { resource, recordId: String(document._id), snapshotHash: retirementSnapshot(document), reason: 'Explicit agreed close-out of retired experiment', evidence, payouts };
}
async function stake(amount = 100, matured = true) {
  const maturityDate = new Date(Date.now() + (matured ? -86400000 : 86400000));
  return historical('StakePosition', { userId: new mongoose.Types.ObjectId(ownerId), status: 'active', amount, apyBase: 0.1, carbonYieldMultiplier: 1,
    startDate: new Date(maturityDate.getTime() - 365 * 86400000), maturityDate });
}

describe('Retirement disposition and preserved evidence', () => {
  beforeAll(async () => {
    await connectDB();
    const owner = await User.create({ name: 'Legacy owner', email: 'legacy-owner@example.test', password: dummyPassword });
    const admin = await User.create({ name: 'Operator', email: 'retirement-admin@example.test', password: dummyPassword, isAdmin: true });
    ownerId = String(owner._id); administratorId = String(admin._id);
    adminCookie = await sessionCookie(administratorId); ownerCookie = await sessionCookie(ownerId);
    await Promise.all([User.init(), Transaction.init(), RetirementDisposition.init()]);
  });
  afterAll(disconnectDB);

  it('requires administrator access, exact Origin and password reauthentication', async () => {
    expect((await GET(request('/api/admin/retirement'))).status).toBe(401);
    expect((await GET(request('/api/admin/retirement', ownerCookie))).status).toBe(403);
    const doc = await historical('HtlcEscrow', { sender: 'external', secretPreimage: 'never-export', status: 'ACTIVE' });
    const body = { ...input('HtlcEscrow', doc, []), password: 'incorrect-password' };
    expect((await POST(request('/api/admin/retirement', adminCookie, 'POST', body, null))).status).toBe(403);
    expect((await POST(request('/api/admin/retirement', adminCookie, 'POST', body))).status).toBe(401);
    expect(await RetirementDisposition.countDocuments({ recordId: doc._id })).toBe(0);
    const response = await POST(request('/api/admin/retirement', adminCookie, 'POST', { ...body, password: dummyPassword }));
    expect(response.status).toBe(200);
    const result = (await response.json()).data;
    expect(result.idempotent).toBe(false);
    expect(result.disposition.payoutCount).toBe(0);
    expect(result.disposition.evidence).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain(administratorId);
    expect(await retiredCollection('HtlcEscrow').findOne({ _id: doc._id })).toEqual(doc);
  });

  it('exports only allowlisted metadata and dispositions without owner or beneficiary identifiers', async () => {
    const ownerReference = new mongoose.Types.ObjectId();
    const doc = await historical('ProductPassport', { userId: ownerReference, ownerEmail: 'owner@example.test', name: 'Preserved passport', nested: { secretKey: 'never-export', count: 3 } });
    await expect(listRetiredRecords('User')).rejects.toMatchObject({ status: 400 });
    const listed = await listRetiredRecords('ProductPassport');
    const record = listed.records.find(item => item.record._id === String(doc._id));
    expect(record?.record).toEqual({ _id: String(doc._id), resource: 'ProductPassport', fields: {}, payoutOptions: [] });
    expect(JSON.stringify(listed)).not.toContain('never-export');
    expect(JSON.stringify(listed)).not.toContain('owner@example.test');
    expect(JSON.stringify(listed)).not.toContain(String(ownerReference));
    expect(record?.snapshotHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('binds historical page cursors to one allowlisted resource', async () => {
    await retiredCollection('ZkEmissionsProof').insertMany(Array.from({ length: 51 }, (_, sequence) => ({ _id: new mongoose.Types.ObjectId(), sequence })));
    const first = await listRetiredRecords('ZkEmissionsProof');
    expect(first.records).toHaveLength(50);
    expect(first.next).toBeTruthy();
    const second = await listRetiredRecords('ZkEmissionsProof', first.next!);
    expect(second.records).toHaveLength(1);
    await expect(listRetiredRecords('ProductPassport', first.next!)).rejects.toMatchObject({ status: 400 });
  });

  it('binds anonymous payout references to an unchanged eligible resource snapshot', async () => {
    const order = await historical('EnergyOrder', { userId: ownerId, side: 'buy', status: 'partially_filled', escrowCoinsLocked: 100, unitsKwh: 10, remainingKwh: 6, filledKwh: 4 });
    const listed = await listRetiredRecords('EnergyOrder');
    const review = listed.records.find(item => item.record._id === String(order._id))!;
    expect(review.record.payoutOptions).toHaveLength(1);
    const payoutReference = review.record.payoutOptions[0].reference;
    expect(payoutReference).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(JSON.stringify(review)).not.toContain(ownerId);
    await expect(resolveRetiredPayouts('EnergyOrder', String(order._id), review.snapshotHash, [{ reference: payoutReference, amount: 60 }]))
      .resolves.toEqual([{ userId: ownerId, amount: 60 }]);
    await expect(resolveRetiredPayouts('EnergyOrder', String(order._id), review.snapshotHash, [{ reference: ownerId, amount: 60 }]))
      .rejects.toMatchObject({ status: 409 });
    await expect(resolveRetiredPayouts('EnergyOrder', String(order._id), '0'.repeat(64), [{ reference: payoutReference, amount: 60 }]))
      .rejects.toMatchObject({ status: 409 });
  });

  it('settles only a complete snapshot-bound anonymous payout plan through the admin route', async () => {
    const order = await historical('EnergyOrder', { userId: ownerId, side: 'buy', status: 'partially_filled', escrowCoinsLocked: 100, unitsKwh: 10, remainingKwh: 6, filledKwh: 4 });
    const response = await GET(request('/api/admin/retirement?resource=EnergyOrder', adminCookie));
    const review = (await response.json()).data.records.find((item: { record: { _id: string } }) => item.record._id === String(order._id));
    const before = (await User.findById(ownerId).orFail()).totalEcoCoins;
    const body = {
      resource: 'EnergyOrder', recordId: String(order._id), snapshotHash: review.snapshotHash,
      reason: 'Reconciled the exact remaining order escrow',
      evidence: 'Confirmed the order quantities, owner consent and the persisted escrow amount.',
      payouts: review.record.payoutOptions.map((option: { reference: string; maxAmount: number }) => ({ reference: option.reference, amount: option.maxAmount })),
      password: dummyPassword,
    };
    const settled = await POST(request('/api/admin/retirement', adminCookie, 'POST', body));
    expect(settled.status).toBe(200);
    const result = (await settled.json()).data;
    expect(result).toMatchObject({ idempotent: false, disposition: { payoutCount: 1, totalAmount: 60 } });
    expect(JSON.stringify(result)).not.toContain(ownerId);
    expect((await User.findById(ownerId).orFail()).totalEcoCoins).toBe(before + 60);
    const retry = await POST(request('/api/admin/retirement', adminCookie, 'POST', body));
    expect(retry.status).toBe(200);
    expect((await retry.json()).data).toMatchObject({ idempotent: true });
    expect((await POST(request('/api/admin/retirement', adminCookie, 'POST', { ...body, payouts: [] }))).status).toBe(409);
    expect((await User.findById(ownerId).orFail()).totalEcoCoins).toBe(before + 60);
  });

  it('settles a matured stake once under concurrent retries and preserves original evidence', async () => {
    const doc = await stake();
    const body = input('StakePosition', doc, [{ userId: ownerId, amount: 110 }]);
    const before = (await User.findById(ownerId).orFail()).totalEcoCoins;
    const results = await Promise.all([disposeRetiredRecord(body, administratorId), disposeRetiredRecord(body, administratorId)]);
    expect(results.filter(result => result.idempotent)).toHaveLength(1);
    expect((await User.findById(ownerId).orFail()).totalEcoCoins).toBe(before + 110);
    expect(await Transaction.countDocuments({ description: `Legacy disposition: StakePosition/${doc._id}` })).toBe(1);
    expect(await retiredCollection('StakePosition').findOne({ _id: doc._id })).toEqual(doc);
    await expect(disposeRetiredRecord({ ...body, reason: 'Changed settlement must conflict' }, administratorId)).rejects.toMatchObject({ status: 409 });
  });

  it('enforces persisted early-withdrawal penalty and owner, not caller supplied time', async () => {
    const doc = await stake(100, false);
    await expect(disposeRetiredRecord(input('StakePosition', doc, [{ userId: ownerId, amount: 100 }]), administratorId)).rejects.toMatchObject({ status: 409 });
    await expect(disposeRetiredRecord(input('StakePosition', doc, [{ userId: administratorId, amount: 85 }]), administratorId)).rejects.toMatchObject({ status: 409 });
    const settled = await disposeRetiredRecord(input('StakePosition', doc, [{ userId: ownerId, amount: 85 }]), administratorId);
    expect(settled.disposition.payouts[0].amount).toBe(85);
  });

  it('keeps four-decimal principal when adding the legacy cent-denominated interest', async () => {
    const doc = await stake(1.2345);
    const result = await disposeRetiredRecord(input('StakePosition', doc, [{ userId: ownerId, amount: 1.3545 }]), administratorId);
    expect(result.disposition.payouts[0].amount).toBe(1.3545);
  });

  it('rejects stale snapshots and rolls back all credits when a beneficiary is missing', async () => {
    const doc = await stake();
    await retiredCollection('StakePosition').updateOne({ _id: doc._id }, { $set: { amount: 200 } });
    await expect(disposeRetiredRecord(input('StakePosition', doc, [{ userId: ownerId, amount: 110 }]), administratorId)).rejects.toMatchObject({ status: 409 });
    const missing = new mongoose.Types.ObjectId();
    const vault = await historical('EcoVault', { creatorId: ownerId, fundedEcoCoins: 100, tranches: [], investors: [{ investorId: ownerId, amount: 50 }, { investorId: String(missing), amount: 50 }] });
    const before = (await User.findById(ownerId).orFail()).totalEcoCoins;
    await expect(disposeRetiredRecord(input('EcoVault', vault, [{ userId: ownerId, amount: 50 }, { userId: String(missing), amount: 50 }]), administratorId)).rejects.toMatchObject({ status: 409 });
    expect((await User.findById(ownerId).orFail()).totalEcoCoins).toBe(before);
    expect(await RetirementDisposition.countDocuments({ recordId: vault._id })).toBe(0);
    expect(await Transaction.countDocuments({ description: `Legacy disposition: EcoVault/${vault._id}` })).toBe(0);
  });

  it('refunds only remaining buy escrow and never refunds sell orders', async () => {
    const fields = { userId: ownerId, status: 'partially_filled', escrowCoinsLocked: 100, unitsKwh: 10, filledKwh: 4, remainingKwh: 6 };
    const buy = await historical('EnergyOrder', { ...fields, side: 'buy' });
    await expect(disposeRetiredRecord(input('EnergyOrder', buy, [{ userId: ownerId, amount: 101 }]), administratorId)).rejects.toMatchObject({ status: 409 });
    expect((await disposeRetiredRecord(input('EnergyOrder', buy, [{ userId: ownerId, amount: 60 }]), administratorId)).idempotent).toBe(false);
    const sell = await historical('EnergyOrder', { ...fields, side: 'sell' });
    await expect(disposeRetiredRecord(input('EnergyOrder', sell, [{ userId: ownerId, amount: 1 }]), administratorId)).rejects.toMatchObject({ status: 409 });
    expect((await disposeRetiredRecord(input('EnergyOrder', sell, []), administratorId)).disposition.payouts).toHaveLength(0);
  });

  it('holds fractional refunds for reconciliation, even when less than one point or near a whole point', async () => {
    const before = (await User.findById(ownerId).orFail()).totalEcoCoins;
    for (const [escrowCoinsLocked, amount] of [[101, 60], [1, 0], [100.0001, 60], [101, 60.6]]) {
      const order = await historical('EnergyOrder', { userId: ownerId, side: 'buy', status: 'partially_filled', escrowCoinsLocked, unitsKwh: 10, remainingKwh: 6, filledKwh: 4 });
      const body = input('EnergyOrder', order, amount ? [{ userId: ownerId, amount }] : []);
      await expect(disposeRetiredRecord(body, administratorId)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/fractional/i) });
      expect(await RetirementDisposition.countDocuments({ recordId: order._id })).toBe(0);
      expect(await Transaction.countDocuments({ description: `Legacy disposition: EnergyOrder/${order._id}` })).toBe(0);
      expect(await retiredCollection('EnergyOrder').findOne({ _id: order._id })).toEqual(order);
    }
    expect((await User.findById(ownerId).orFail()).totalEcoCoins).toBe(before);
    const exact = await historical('EnergyOrder', { userId: ownerId, side: 'buy', status: 'partially_filled', escrowCoinsLocked: 90, unitsKwh: 0.3, remainingKwh: 0.1, filledKwh: 0.2 });
    const body = input('EnergyOrder', exact, [{ userId: ownerId, amount: 30 }]);
    await expect(disposeRetiredRecord({ ...body, payouts: [{ userId: ownerId, amount: 30.00000001 }] }, administratorId)).rejects.toMatchObject({ status: 409 });
    await disposeRetiredRecord(body, administratorId);
    expect((await disposeRetiredRecord(body, administratorId)).idempotent).toBe(true);
    expect((await User.findById(ownerId).orFail()).totalEcoCoins).toBe(before + 30);
  });

  it('requires vault reconciliation of every unreleased unit and forbids duplicate payees', async () => {
    const doc = await historical('EcoVault', { creatorId: administratorId, fundedEcoCoins: 100, investors: [{ investorId: ownerId, amount: 100 }], tranches: [{ released: true, amountEcoCoins: 20 }, { released: false, amountEcoCoins: 80 }] });
    await expect(disposeRetiredRecord(input('EcoVault', doc, [{ userId: ownerId, amount: 100 }]), administratorId)).rejects.toMatchObject({ status: 409 });
    await expect(disposeRetiredRecord(input('EcoVault', doc, [{ userId: ownerId, amount: 79 }]), administratorId)).rejects.toMatchObject({ status: 409 });
    await expect(disposeRetiredRecord(input('EcoVault', doc, [{ userId: ownerId, amount: 80.00000001 }]), administratorId)).rejects.toMatchObject({ status: 409 });
    await expect(disposeRetiredRecord(input('EcoVault', doc, [{ userId: ownerId, amount: 40 }, { userId: ownerId, amount: 40 }]), administratorId)).rejects.toMatchObject({ status: 400 });
    const result = await disposeRetiredRecord(input('EcoVault', doc, [{ userId: ownerId, amount: 80 }]), administratorId);
    expect(result.disposition.payouts[0].amount).toBe(80);
  });

  it.each([60, 60.00000001])('returns the original journal for a committed %s refund without a new credit', async amount => {
    const order = await historical('EnergyOrder', { userId: ownerId, side: 'buy', status: 'partially_filled', escrowCoinsLocked: 101, unitsKwh: 10, remainingKwh: 6, filledKwh: 4 });
    const body = input('EnergyOrder', order, [{ userId: ownerId, amount }]);
    // Reproduce a journal written before the precision and fractional refund checks.
    const { evidence, reason, recordId, resource, snapshotHash } = body;
    const requestHash = createHash('sha256').update(JSON.stringify({ evidence, payouts: [{ amount, userId: ownerId }], reason, recordId, resource, snapshotHash })).digest('hex');
    const prior = await RetirementDisposition.create({ ...body, requestHash, administratorId, settledAt: new Date(),
      payouts: [{ userId: ownerId, amount, transactionId: new mongoose.Types.ObjectId() }] });
    const before = (await User.findById(ownerId).orFail()).totalEcoCoins;
    const retry = await disposeRetiredRecord(body, administratorId);
    expect(retry.idempotent).toBe(true);
    expect(retry.disposition._id).toEqual(prior._id);
    await expect(disposeRetiredRecord({ ...body, payouts: [{ userId: ownerId, amount: 60.6 }] }, administratorId)).rejects.toMatchObject({ status: 409 });
    expect((await User.findById(ownerId).orFail()).totalEcoCoins).toBe(before);
    expect(await RetirementDisposition.countDocuments({ recordId: order._id })).toBe(1);
  });

  it('does not turn nominal LP, bond or cross-chain records into core coins', async () => {
    for (const resource of ['LiquidityPool', 'GreenBond', 'CarbonLockbox', 'HtlcEscrow'] as const) {
      const doc = await historical(resource, { nominalReserve: 1e9 });
      await expect(disposeRetiredRecord(input(resource, doc, [{ userId: ownerId, amount: 1 }]), administratorId)).rejects.toMatchObject({ status: 409 });
      const result = await disposeRetiredRecord(input(resource, doc, []), administratorId);
      expect(result.disposition.evidence).toBe(evidence);
    }
  });
});
