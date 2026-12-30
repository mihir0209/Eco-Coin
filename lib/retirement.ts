import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { z } from 'zod';
import connectDB from '@/lib/mongodb';
import { ApiError, objectId } from '@/lib/http';
import { AMOUNT_ERROR, assessEnergyOrder, legacyOwner, tenThousandths } from '@/lib/retirement-math';
import User from '@/models/User';
import Transaction from '@/models/Transaction';
import RetirementDisposition from '@/models/RetirementDisposition';

// Fixed historical model names preserve Mongoose's original collection naming.
// No active credentials, sessions, users, devices or arbitrary collections are exportable.
export const RETIRED_RESOURCES = [
  'CarbonCollateralPosition', 'CarbonLockbox', 'CarbonMintRecord', 'CarbonSlippageGovernor',
  'CarbonStaking', 'CarbonTaxAudit', 'CarbonTaxSplitter', 'CbamTariffRouter', 'DurabilityEscrow',
  'DynamicYieldRebalancer', 'EcoVault', 'EnergyOrder', 'EnergyTelemetry', 'EnergyTrade',
  'EnvironmentalDispute', 'FractionalPool', 'GovernanceTimelock', 'GreenBond', 'GreenBondAmortization',
  'HtlcEscrow', 'LiquidityPool', 'LocationProof', 'MarathonRecord', 'MicrogridP2PSettlement',
  'MultiOracleSubmission', 'OffsetCertificate', 'PoolRebalance', 'PqRetirementCertificate',
  'ProductPassport', 'QuadraticProposal', 'RenewableCertificate', 'RetirementCertificate',
  'SatelliteMrvAttestation', 'ScopeCompliance', 'StakePosition', 'TierNEmissionNode',
  'VrfSequestrationLottery', 'ZkCarbonProvenance', 'ZkEmissionsProof',
] as const;
export type RetiredResource = typeof RETIRED_RESOURCES[number];

export function retiredCollection(resource: string) {
  if (!(RETIRED_RESOURCES as readonly string[]).includes(resource)) throw new ApiError(400, 'Unknown retired resource');
  if (!mongoose.connection.db) throw new Error('Database not connected');
  const pluralize = mongoose.pluralize();
  return mongoose.connection.db.collection(pluralize ? pluralize(resource) : resource);
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, stable(item)]));
  return value;
}
function digest(value: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(stable(JSON.parse(JSON.stringify(value))))).digest('hex');
}
export function retirementSnapshot(record: unknown): string { return digest(record); }
const reviewFieldAllowlist: Partial<Record<RetiredResource, readonly string[]>> = {
  StakePosition: ['status', 'amount', 'startDate', 'maturityDate'],
  EnergyOrder: ['status', 'side', 'escrowCoinsLocked', 'unitsKwh', 'remainingKwh', 'filledKwh'],
  EcoVault: ['fundedEcoCoins'],
};
const commonReviewFields = ['status', 'createdAt', 'updatedAt', 'timestamp', 'expiresAt', 'startDate', 'maturityDate'] as const;
const reviewStatuses = new Set(['ACTIVE', 'INACTIVE', 'OPEN', 'CLOSED', 'PENDING', 'SETTLED', 'PARTIALLY_FILLED', 'EXPIRED', 'CANCELLED', 'RELEASED', 'LOCKED', 'COMPLETED', 'FAILED', 'DISPUTED', 'RETIRED']);
const reviewSides = new Set(['BUY', 'SELL', 'LONG', 'SHORT']);

function reviewMetadata(resource: RetiredResource, raw: Record<string, unknown>) {
  const metadata: Record<string, string | number> = {};
  const fields = new Set<string>([...commonReviewFields, ...(reviewFieldAllowlist[resource] || [])]);
  for (const field of fields) {
    const value = raw[field];
    if (field === 'status' && typeof value === 'string' && reviewStatuses.has(value.toUpperCase())) metadata.status = value.toUpperCase();
    else if (field === 'side' && typeof value === 'string' && reviewSides.has(value.toUpperCase())) metadata.side = value.toUpperCase();
    else if (typeof value === 'number' && Number.isFinite(value)) metadata[field] = value;
    else if (typeof field === 'string' && /Date$|At$/.test(field) && (value instanceof Date || typeof value === 'string')) {
      const date = new Date(value);
      if (Number.isFinite(date.getTime())) metadata[field] = date.toISOString().slice(0, 10);
    }
  }
  if (resource === 'EcoVault') {
    const investors = Array.isArray(raw.investors) ? raw.investors : [];
    const tranches = Array.isArray(raw.tranches) ? raw.tranches : [];
    const amounts = (items: unknown[]) => items.reduce<number>((sum, item) => {
      if (!item || typeof item !== 'object' || !('amountEcoCoins' in item) || typeof item.amountEcoCoins !== 'number' || !Number.isFinite(item.amountEcoCoins)) return sum;
      return sum + item.amountEcoCoins;
    }, 0);
    metadata.investorCount = investors.length;
    metadata.investorContributionTotal = investors.reduce<number>((sum, item) => {
      if (!item || typeof item !== 'object' || !('amount' in item) || typeof item.amount !== 'number' || !Number.isFinite(item.amount)) return sum;
      return sum + item.amount;
    }, 0);
    metadata.releasedTrancheTotal = amounts(tranches.filter(item => !!item && typeof item === 'object' && 'released' in item && item.released === true));
    metadata.unreleasedTrancheTotal = amounts(tranches.filter(item => !!item && typeof item === 'object' && 'released' in item && item.released === false));
  }
  return metadata;
}

type DispositionSummary = { settledAt: string; payoutCount: number; totalAmount: number };
function dispositionSummary(value: unknown): DispositionSummary | null {
  if (!value || typeof value !== 'object') return null;
  const disposition = z.object({ settledAt: z.coerce.date(), payouts: z.array(z.object({ amount: z.number().finite() })) }).passthrough().safeParse(value);
  if (!disposition.success) return null;
  return {
    settledAt: disposition.data.settledAt.toISOString(),
    payoutCount: disposition.data.payouts.length,
    totalAmount: disposition.data.payouts.reduce((sum, payout) => sum + payout.amount, 0),
  };
}

export async function listRetiredRecords(resource: string, after?: string) {
  await connectDB();
  const collection = retiredCollection(resource);
  let cursorId: string | undefined;
  if (after) {
    try {
      const cursor = JSON.parse(Buffer.from(after, 'base64url').toString('utf8')) as { resource?: unknown; id?: unknown };
      if (cursor.resource !== resource || typeof cursor.id !== 'string') throw new Error('Invalid cursor');
      cursorId = objectId(cursor.id);
    } catch {
      throw new ApiError(400, 'Invalid historical-record page cursor');
    }
  }
  const records = await collection.find(cursorId ? { _id: { $gt: new mongoose.Types.ObjectId(cursorId) } } : {})
    .sort({ _id: 1 }).limit(50).toArray();
  const dispositions = await RetirementDisposition.find({ resource, recordId: { $in: records.map(record => record._id) } }).lean();
  const settled = new Map(dispositions.map(item => {
    const record = z.object({ recordId: z.unknown() }).passthrough().parse(item);
    return [String(record.recordId), record] as const;
  }));
  return {
    records: records.map(record => ({
      record: {
        _id: String(record._id),
        resource,
        fields: reviewMetadata(resource as RetiredResource, record),
        payoutOptions: buildPayoutOptions(resource as RetiredResource, record),
      },
      snapshotHash: retirementSnapshot(record),
      disposition: dispositionSummary(settled.get(String(record._id))),
    })),
    next: records.length === 50 ? Buffer.from(JSON.stringify({ resource, id: String(records[49]._id) })).toString('base64url') : null,
  };
}

const payoutSchema = z.object({ userId: z.string().regex(/^[a-f0-9]{24}$/), amount: z.number().finite().positive().max(1e10) }).strict();
export const dispositionSchema = z.object({
  resource: z.enum(RETIRED_RESOURCES), recordId: z.string().regex(/^[a-f0-9]{24}$/),
  snapshotHash: z.string().regex(/^[a-f0-9]{64}$/), reason: z.string().trim().min(10).max(2000),
  evidence: z.string().trim().min(20).max(10000), payouts: z.array(payoutSchema).max(40),
}).strict();
type Payout = z.infer<typeof payoutSchema>;
export type DispositionInput = z.infer<typeof dispositionSchema>;
const stakeSchema = z.object({ status: z.literal('active'), amount: z.number().finite().positive(), userId: legacyOwner, startDate: z.coerce.date(), maturityDate: z.coerce.date(), apyBase: z.number().finite().nonnegative(), carbonYieldMultiplier: z.number().finite().nonnegative() });
const vaultSchema = z.object({ fundedEcoCoins: z.number().finite().nonnegative(), creatorId: legacyOwner, tranches: z.array(z.object({ released: z.boolean(), amountEcoCoins: z.number().finite().nonnegative() })), investors: z.array(z.object({ investorId: legacyOwner, amount: z.number().finite().nonnegative() })) });

function units(value: number): number {
  const result = tenThousandths(value);
  if (result === null) throw new ApiError(409, AMOUNT_ERROR);
  return result;
}

function capForRecord(resource: string, raw: unknown, payouts: Payout[], now: Date): void {
  const total = payouts.reduce((sum, payout) => sum + units(payout.amount), 0);
  if (resource === 'StakePosition') {
    const parsed = stakeSchema.safeParse(raw);
    if (!parsed.success) throw new ApiError(409, 'Only a valid active stake can be withdrawn; reconcile invalid legacy terms');
    const record = parsed.data;
    const principal = units(record.amount);
    const start = new Date(record.startDate).getTime(), maturity = new Date(record.maturityDate).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(maturity) || maturity <= start || start > now.getTime()) throw new ApiError(409, 'Stake dates require reconciliation');
    const matured = now.getTime() >= maturity;
    const apy = record.apyBase * record.carbonYieldMultiplier;
    if (!Number.isFinite(apy) || apy < 0) throw new ApiError(409, 'Stake terms require reconciliation');
    const cents = matured ? Math.floor(record.amount * apy * ((maturity - start) / 86400000 / 365) * 100)
      : -Math.floor(record.amount * 0.15 * 100);
    if (payouts.length !== 1 || payouts[0].userId !== String(record.userId) || total !== principal + cents * 100) throw new ApiError(409, 'Stake payout must match the persisted owner and maturity/early-withdrawal terms');
    return;
  }
  if (resource === 'EnergyOrder') {
    const refund = assessEnergyOrder(raw);
    if ('message' in refund) throw new ApiError(409, refund.message);
    if (refund.kind === 'sell') {
      if (total !== 0) throw new ApiError(409, 'Sell order has no core-balance escrow');
      return;
    }
    if (refund.kind === 'zero' && payouts.length === 0) return;
    if (payouts.length !== 1 || payouts[0].userId !== refund.userId || payouts[0].amount !== refund.amount) throw new ApiError(409, 'Refund must match persisted remaining escrow and owner. Review prior settlement evidence.');
    return;
  }
  if (resource === 'EcoVault') {
    const parsed = vaultSchema.safeParse(raw);
    if (!parsed.success) throw new ApiError(409, 'Vault requires reconciliation');
    const record = parsed.data;
    const funded = units(record.fundedEcoCoins);
    const released = record.tranches.filter(tranche => tranche.released).reduce((sum, tranche) => sum + units(tranche.amountEcoCoins), 0);
    const available = funded - released;
    if (available < 0 || total > available) throw new ApiError(409, 'Disposition exceeds unreleased vault funding');
    const entitlement = new Map<string, number>();
    for (const investor of record.investors || []) entitlement.set(String(investor.investorId), (entitlement.get(String(investor.investorId)) || 0) + units(investor.amount));
    const creator = String(record.creatorId);
    const trancheCap = record.tranches.filter(tranche => !tranche.released).reduce((sum, tranche) => sum + units(tranche.amountEcoCoins), 0);
    entitlement.set(creator, (entitlement.get(creator) || 0) + Math.min(available, trancheCap));
    for (const payout of payouts) if (units(payout.amount) > (entitlement.get(payout.userId) || 0)) throw new ApiError(409, 'Vault beneficiary/amount exceeds persisted contribution or unreleased creator entitlement');
    if (total !== available) throw new ApiError(409, 'Final vault disposition must explicitly allocate all unreleased funds; no silent forfeiture');
    return;
  }
  if (total !== 0) throw new ApiError(409, 'Nominal/external records cannot authorize core-balance credits; record external disposition evidence without payouts');
}

function payoutTargets(resource: string, raw: unknown, now: Date): { userId: string; amount: number }[] {
  if (resource === 'StakePosition') {
    const parsed = stakeSchema.safeParse(raw);
    if (!parsed.success) return [];
    const record = parsed.data;
    const principal = units(record.amount);
    const start = record.startDate.getTime(), maturity = record.maturityDate.getTime();
    const apy = record.apyBase * record.carbonYieldMultiplier;
    if (!Number.isFinite(start) || !Number.isFinite(maturity) || maturity <= start || start > now.getTime() || !Number.isFinite(apy) || apy < 0) return [];
    const cents = now.getTime() >= maturity ? Math.floor(record.amount * apy * ((maturity - start) / 86400000 / 365) * 100)
      : -Math.floor(record.amount * 0.15 * 100);
    const amount = (principal + cents * 100) / 10000;
    return amount > 0 ? [{ userId: String(record.userId), amount }] : [];
  }
  if (resource === 'EnergyOrder') {
    const refund = assessEnergyOrder(raw);
    return 'message' in refund || refund.kind === 'sell' || refund.kind === 'zero' ? [] : [{ userId: refund.userId, amount: refund.amount }];
  }
  if (resource === 'EcoVault') {
    const parsed = vaultSchema.safeParse(raw);
    if (!parsed.success) return [];
    const record = parsed.data;
    const entitlement = new Map<string, number>();
    for (const investor of record.investors) {
      const owner = String(investor.investorId);
      entitlement.set(owner, (entitlement.get(owner) || 0) + units(investor.amount));
    }
    const available = units(record.fundedEcoCoins) - record.tranches.filter(tranche => tranche.released).reduce((sum, tranche) => sum + units(tranche.amountEcoCoins), 0);
    if (available < 0) return [];
    const creator = String(record.creatorId);
    const trancheCap = record.tranches.filter(tranche => !tranche.released).reduce((sum, tranche) => sum + units(tranche.amountEcoCoins), 0);
    entitlement.set(creator, (entitlement.get(creator) || 0) + Math.min(available, trancheCap));
    const ordered = [...entitlement].filter(([, amount]) => amount > 0).sort(([left], [right]) => left.localeCompare(right));
    if (ordered.reduce((sum, [, amount]) => sum + amount, 0) < available) return [];
    let remaining = available;
    const allocation: { userId: string; amount: number }[] = [];
    for (const [userId, entitlementAmount] of ordered) {
      if (!remaining) break;
      const amount = Math.min(entitlementAmount, remaining);
      allocation.push({ userId, amount: amount / 10000 });
      remaining -= amount;
    }
    return remaining ? [] : allocation;
  }
  return [];
}

function buildPayoutOptions(resource: RetiredResource, record: Record<string, unknown>) {
  try {
    const targets = payoutTargets(resource, record, new Date());
    if (targets.length > 40) return [];
    const snapshotHash = retirementSnapshot(record);
    return targets.map((target, index) => ({
      reference: payoutReference(resource, String(record._id), snapshotHash, target.userId),
      label: `${resource === 'EcoVault' ? 'Allocation' : 'Required allocation'} ${String(index + 1).padStart(2, '0')} · ${resource === 'EcoVault' ? 'up to' : 'exactly'} ${target.amount} Eco-Coins`,
      maxAmount: target.amount,
      exactAmount: resource !== 'EcoVault',
    }));
  } catch {
    return [];
  }
}

function payoutReference(resource: RetiredResource, recordId: string, snapshotHash: string, userId: string) {
  const secret = process.env.ATTESTATION_SECRET;
  if (!secret) throw new ApiError(503, 'Payout references are unavailable until the operator signing key is configured');
  return crypto.createHmac('sha256', secret)
    .update(`${resource}\0${recordId}\0${snapshotHash}\0${userId}`)
    .digest('base64url').slice(0, 32);
}

export async function resolveRetiredPayouts(resource: RetiredResource, recordId: string, snapshotHash: string, requested: { reference: string; amount: number }[]) {
  if (requested.length > 40 || new Set(requested.map(item => item.reference)).size !== requested.length) throw new ApiError(400, 'Payout references must be unique and bounded');
  await connectDB();
  const record = await retiredCollection(resource).findOne({ _id: new mongoose.Types.ObjectId(objectId(recordId)) });
  if (!record) throw new ApiError(404, 'Retired record not found');
  if (retirementSnapshot(record) !== snapshotHash) throw new ApiError(409, 'Record changed; review a fresh snapshot before settlement');
  const prior = await RetirementDisposition.findOne({ resource, recordId }).select('payouts').lean();
  if (prior) {
    const stored = z.object({
      payouts: z.array(z.object({ userId: z.unknown(), amount: z.number().finite().positive().max(1e10) }).passthrough()).max(40),
    }).passthrough().parse(prior).payouts.map(payout => ({ userId: String(payout.userId), amount: payout.amount }));
    const priorPlan = stored.map(target => ({ reference: payoutReference(resource, String(record._id), snapshotHash, target.userId), amount: target.amount })).sort((left, right) => left.reference.localeCompare(right.reference));
    const requestedPlan = [...requested].sort((left, right) => left.reference.localeCompare(right.reference));
    if (priorPlan.length !== requestedPlan.length || priorPlan.some((item, index) => item.reference !== requestedPlan[index].reference || item.amount !== requestedPlan[index].amount)) {
      throw new ApiError(409, 'Record already has a different final disposition');
    }
    return stored;
  }
  const targets = payoutTargets(resource, record, new Date());
  if (!targets.length && !requested.length) return [];
  const options = buildPayoutOptions(resource, record);
  if (options.length !== targets.length) throw new ApiError(409, 'Payout references are unavailable for this historical record');
  return requested.map(item => {
    const index = options.findIndex(option => option.reference === item.reference);
    const target = targets[index];
    const amount = item.amount > 0 ? tenThousandths(item.amount) : null;
    if (!target || amount === null || amount > units(target.amount) || (resource !== 'EcoVault' && amount !== units(target.amount))) throw new ApiError(409, 'Payout reference or amount is not authorized by this historical record');
    return { userId: target.userId, amount: item.amount };
  });
}

/** Explicit administrative close-out, never an automatic migration or inferred refund.
 * Original historical documents remain untouched; this immutable journal owns the final disposition.
 * The administrator must review legacy partial writes/external claims and obtain consent to changed terms.
 */
export async function disposeRetiredRecord(input: DispositionInput, administratorId: string) {
  const validation = dispositionSchema.safeParse(input);
  if (!validation.success) throw new ApiError(400, 'Snapshot, explicit reason, reconciliation/consent evidence and bounded payouts are required');
  input = validation.data;
  objectId(input.recordId); objectId(administratorId);
  const seen = new Set<string>();
  for (const payout of input.payouts) {
    objectId(payout.userId);
    if (seen.has(payout.userId)) throw new ApiError(400, 'Payouts must have unique beneficiaries');
    seen.add(payout.userId);
  }
  await connectDB();
  await Promise.all([RetirementDisposition.init(), Transaction.init(), User.init()]);
  const collection = retiredCollection(input.resource);
  const requestHash = digest(input);
  const run = async () => mongoose.connection.transaction(async session => {
    const prior = await RetirementDisposition.findOne({ resource: input.resource, recordId: input.recordId }).session(session);
    if (prior) {
      if (prior.requestHash !== requestHash) throw new ApiError(409, 'Record already has a different final disposition');
      return { disposition: prior, idempotent: true };
    }
    const record = await collection.findOne({ _id: new mongoose.Types.ObjectId(input.recordId) }, { session });
    if (!record) throw new ApiError(404, 'Retired record not found');
    if (retirementSnapshot(record) !== input.snapshotHash) throw new ApiError(409, 'Record changed; review a fresh snapshot before settlement');
    const settledAt = new Date();
    capForRecord(input.resource, record, input.payouts, settledAt);
    const payouts = [];
    for (const payout of input.payouts) {
      const user = await User.findByIdAndUpdate(payout.userId, { $inc: { totalEcoCoins: payout.amount } }, { session, returnDocument: 'after' });
      if (!user) throw new ApiError(409, 'Beneficiary missing; no settlement performed');
      const [transaction] = await Transaction.create([{
        userId: user._id, type: 'earn', amount: payout.amount,
        description: `Legacy disposition: ${input.resource}/${input.recordId}`,
        receiptHash: requestHash, timestamp: settledAt,
      }], { session });
      payouts.push({ ...payout, transactionId: transaction._id });
    }
    const [disposition] = await RetirementDisposition.create([{ ...input, requestHash, administratorId, payouts, settledAt }], { session });
    return { disposition, idempotent: false };
  });
  try { return await run(); } catch (error: unknown) {
    // The unique disposition index arbitrates concurrent identical requests; rerun only that race.
    if (error && typeof error === 'object' && 'code' in error && error.code === 11000 && 'keyPattern' in error && error.keyPattern && typeof error.keyPattern === 'object' && 'resource' in error.keyPattern) return run();
    throw error;
  }
}
