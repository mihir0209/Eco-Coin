import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { z } from 'zod';
import connectDB from '@/lib/mongodb';
import { ApiError, objectId } from '@/lib/http';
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
function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/password|secret|privatekey|apikey|session|preimage/i.test(key)).map(([key, item]) => [key, redact(item)]));
  return value;
}

export async function listRetiredRecords(resource: string, after?: string) {
  await connectDB();
  const collection = retiredCollection(resource);
  const records = await collection.find(after ? { _id: { $gt: new mongoose.Types.ObjectId(objectId(after)) } } : {})
    .sort({ _id: 1 }).limit(50).toArray();
  const dispositions = await RetirementDisposition.find({ resource, recordId: { $in: records.map(record => record._id) } }).lean();
  const settled = new Map(dispositions.map(item => {
    const record = z.object({ recordId: z.unknown() }).passthrough().parse(item);
    return [String(record.recordId), record] as const;
  }));
  return {
    records: records.map(record => ({ record: redact(JSON.parse(JSON.stringify(record))), snapshotHash: retirementSnapshot(record), disposition: settled.get(String(record._id)) || null })),
    next: records.length === 50 ? String(records[49]._id) : null,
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
const legacyOwner = z.union([z.string().regex(/^[a-f0-9]{24}$/), z.instanceof(mongoose.Types.ObjectId)]).transform(String);
const stakeSchema = z.object({ status: z.literal('active'), amount: z.number().finite().positive(), userId: legacyOwner, startDate: z.coerce.date(), maturityDate: z.coerce.date(), apyBase: z.number().finite().nonnegative(), carbonYieldMultiplier: z.number().finite().nonnegative() });
const orderSchema = z.object({ status: z.enum(['open', 'partially_filled']), side: z.enum(['buy', 'sell']), userId: legacyOwner, escrowCoinsLocked: z.number().finite().nonnegative(), unitsKwh: z.number().finite().positive(), remainingKwh: z.number().finite().nonnegative(), filledKwh: z.number().finite().nonnegative() });
const vaultSchema = z.object({ fundedEcoCoins: z.number().finite().nonnegative(), creatorId: legacyOwner, tranches: z.array(z.object({ released: z.boolean(), amountEcoCoins: z.number().finite().nonnegative() })), investors: z.array(z.object({ investorId: legacyOwner, amount: z.number().finite().nonnegative() })) });
function units(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1e10 || Math.abs(value * 10000 - Math.round(value * 10000)) > 0.001) throw new ApiError(409, 'Amount must be finite, nonnegative and have at most four decimal places');
  return Math.round(value * 10000);
}
function capForRecord(resource: string, raw: unknown, payouts: Payout[], now: Date): void {
  const total = payouts.reduce((sum, payout) => sum + units(payout.amount), 0);
  if (resource === 'StakePosition') {
    const parsed = stakeSchema.safeParse(raw);
    if (!parsed.success) throw new ApiError(409, 'Only a valid active stake can be withdrawn; reconcile invalid legacy terms');
    const record = parsed.data;
    const amount = units(record.amount) / 10000;
    const start = new Date(record.startDate).getTime(), maturity = new Date(record.maturityDate).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(maturity) || maturity <= start || start > now.getTime()) throw new ApiError(409, 'Stake dates require reconciliation');
    const matured = now.getTime() >= maturity;
    const apy = record.apyBase * record.carbonYieldMultiplier;
    if (!Number.isFinite(apy) || apy < 0) throw new ApiError(409, 'Stake terms require reconciliation');
    const accrued = Math.floor(amount * apy * ((maturity - start) / 86400000 / 365) * 100) / 100;
    const expected = matured ? amount + accrued : amount - Math.floor(amount * 0.15 * 100) / 100;
    if (payouts.length !== 1 || payouts[0].userId !== String(record.userId) || total !== units(expected)) throw new ApiError(409, 'Stake payout must match the persisted owner and maturity/early-withdrawal terms');
    return;
  }
  if (resource === 'EnergyOrder') {
    const parsed = orderSchema.safeParse(raw);
    if (!parsed.success) throw new ApiError(409, 'Order already closed or requires reconciliation');
    const record = parsed.data;
    if (record.side === 'sell') {
      if (total !== 0) throw new ApiError(409, 'Sell order has no core-balance escrow');
      return;
    }
    const original = units(record.escrowCoinsLocked) / 10000;
    if (!(record.unitsKwh > 0) || !(record.remainingKwh >= 0 && record.remainingKwh <= record.unitsKwh) || Math.abs(record.filledKwh + record.remainingKwh - record.unitsKwh) > 0.000001) throw new ApiError(409, 'Order quantities require reconciliation');
    const expected = Math.floor(original * record.remainingKwh / record.unitsKwh);
    if (expected === 0 && payouts.length === 0) return;
    if (payouts.length !== 1 || payouts[0].userId !== String(record.userId) || total !== units(expected)) throw new ApiError(409, 'Refund must match persisted remaining escrow and owner; review prior trade/refund evidence');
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
    if (units(payout.amount) <= 0 || seen.has(payout.userId)) throw new ApiError(400, 'Payouts must have positive amounts and unique beneficiaries');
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
      const user = await User.findByIdAndUpdate(payout.userId, { $inc: { totalEcoCoins: payout.amount } }, { session, new: true });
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
