import { z } from 'zod';

const id = z.string().regex(/^[a-f0-9]{24}$/i);
const timestamp = z.string().datetime({ offset: true });
// Older rows have event dates but may predate Mongoose's bookkeeping fields.
const timestamps = { createdAt: timestamp.optional(), updatedAt: timestamp.optional() };
export const sessionUserSchema = z.object({
  _id: id, name: z.string(), email: z.string(), avatar: z.string().optional(),
  workspace: z.enum(['account', 'operator']),
  roles: z.array(z.enum(['catalog_operator', 'retirement_operator', 'ledger_auditor', 'access_administrator'])),
  accessState: z.enum(['invited', 'registered_unverified', 'verified', 'suspended', 'deletion_pending', 'deleted']),
  emailVerifiedAt: timestamp.nullable().optional(), canUseValueFlows: z.boolean(), canRedeemOffers: z.boolean().optional(), privacyPolicyAccepted: z.boolean().optional(),
  mfaRequired: z.boolean().optional(), mfaEnrolled: z.boolean().optional(), canReportRecycling: z.boolean().optional(), canRegisterDevices: z.boolean().optional(),
  recovery: z.enum(['off', 'enabled', 'unavailable']),
  totalEcoCoins: z.number().finite().optional(), devicesOwned: z.number().int().nonnegative().optional(),
  devicesRecycled: z.number().int().nonnegative().optional(), co2Saved: z.number().finite().optional(), ...timestamps,
});
export const userSchema = sessionUserSchema.extend({
  totalEcoCoins: z.number().finite(), devicesOwned: z.number().int().nonnegative(),
  devicesRecycled: z.number().int().nonnegative(), co2Saved: z.number().finite(),
});
export type User = z.infer<typeof sessionUserSchema>;
export const deviceSchema = z.object({
  _id: id, userId: id, name: z.string(),
  type: z.enum(['smartphone', 'laptop', 'monitor', 'tablet', 'smartwatch', 'desktop', 'other']),
  health: z.number().finite(), eolPrediction: z.string(), ecoCoins: z.number().finite().nullable(),
  status: z.enum(['good', 'warning', 'critical']), lastCheck: timestamp,
  measurementsReportedAt: timestamp.optional(), batteryHealth: z.number().finite().optional(), performanceScore: z.number().finite(),
  isRecycled: z.boolean(), recycledAt: timestamp.optional(), ...timestamps,
});
export type Device = z.infer<typeof deviceSchema>;
export const notificationSchema = z.object({
  _id: id, userId: id, deviceId: id, deviceName: z.string(), message: z.string(),
  type: z.enum(['critical', 'warning', 'info']), ecoCoins: z.number().finite(),
  isRead: z.boolean(), timestamp, ...timestamps,
});
export type Notification = z.infer<typeof notificationSchema>;
export const transactionSchema = z.object({
  _id: id, userId: id, type: z.enum(['earn', 'redeem', 'recycle', 'refund', 'adjustment']), amount: z.number().finite(),
  description: z.string(), deviceId: id.optional(), rewardId: id.optional(), timestamp, ...timestamps,
  receiptHash: z.string().optional(), status: z.enum(['settled', 'pending', 'failed']).optional(),
  source: z.enum(['private_evaluation', 'owner_report', 'partner_evidence', 'funded_offer', 'fulfillment_refund', 'operator_adjustment', 'evidence_dispute']).optional(),
});
export type Transaction = z.infer<typeof transactionSchema>;
export const fulfillmentSchema = z.object({
  _id: id, transactionId: id, rewardId: id, status: z.enum(['redeemed', 'fulfilled', 'failed', 'refund_pending', 'refunded', 'disputed']),
  fulfillerName: z.string(), deliveryReference: z.string().nullable().optional(), supportRoute: z.string().nullable().optional(),
  failureReason: z.string().nullable().optional(), disputeReason: z.string().nullable().optional(), createdAt: timestamp.optional(), fulfilledAt: timestamp.nullable().optional(),
});
export type Fulfillment = z.infer<typeof fulfillmentSchema>;
export const rewardSchema = z.object({
  _id: id, title: z.string(), description: z.string(), costInCoins: z.number().finite().nonnegative(),
  category: z.enum(['discount', 'environmental', 'donation', 'other']), isActive: z.boolean(),
  lifecycleState: z.enum(['draft', 'funded', 'active', 'redeemed', 'fulfilled', 'failed', 'cancelled', 'expired']).optional(),
  fundingId: id.nullable().optional(), fulfillerPartnerId: id.nullable().optional(), fulfillerName: z.string().nullable().optional(),
  eligibilityTerms: z.string().nullable().optional(), supportRoute: z.string().nullable().optional(), refundPolicyVersion: z.string().nullable().optional(), expiresAt: timestamp.nullable().optional(),
  imageUrl: z.string().optional(), ...timestamps,
});
export type Reward = z.infer<typeof rewardSchema>;
export const pendingRedemptionSchema = z.object({
  rewardId: id, key: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/), expectedCost: z.int().nonnegative().optional(),
});
export type PendingRedemption = z.infer<typeof pendingRedemptionSchema>;
export const dashboardSchema = z.object({
  user: userSchema, devices: z.array(deviceSchema), recycledDevices: z.array(deviceSchema),
  recentTransactions: z.array(transactionSchema), hasOlderTransactions: z.boolean(),
  earnings: z.object({ thisMonth: z.number().finite(), lastMonth: z.number().finite(), allTime: z.number().finite() }),
});
export type DashboardData = z.infer<typeof dashboardSchema>;
export const retiredResourceSchema = z.object({ resource: z.string(), historicalRecords: z.number().int().nonnegative() }).strict();
export const retiredRecordSchema = z.object({
  record: z.object({
    _id: id,
    resource: z.string(),
    fields: z.record(z.enum([
      'status', 'side', 'amount', 'startDate', 'maturityDate', 'createdAt', 'updatedAt', 'timestamp', 'expiresAt', 'escrowCoinsLocked', 'unitsKwh', 'remainingKwh', 'filledKwh', 'fundedEcoCoins',
      'investorCount', 'investorContributionTotal', 'releasedTrancheTotal', 'unreleasedTrancheTotal',
    ]), z.union([z.string(), z.number()])),
    payoutOptions: z.array(z.object({
      reference: z.string().min(1).max(40),
      label: z.string().min(1).max(100),
      maxAmount: z.number().finite().positive(),
      exactAmount: z.boolean(),
    }).strict()),
  }).strict(),
  snapshotHash: z.string().regex(/^[a-f0-9]{64}$/),
  disposition: z.object({ settledAt: timestamp, payoutCount: z.number().int().nonnegative(), totalAmount: z.number().finite() }).strict().nullable(),
}).strict();
export const retirementPageSchema = z.object({ records: z.array(retiredRecordSchema), next: z.string().nullable() }).strict();
export type RetiredResource = z.infer<typeof retiredResourceSchema>;
export type RetiredRecord = z.infer<typeof retiredRecordSchema>;
export const operatorOverviewSchema = z.object({
  roles: z.array(z.enum(['catalog_operator', 'retirement_operator', 'ledger_auditor', 'access_administrator'])),
  offers: z.object({ active: z.number().int().nonnegative(), inactive: z.number().int().nonnegative() }).optional(),
  ledger: z.object({
    status: z.enum(['empty', 'valid', 'invalid', 'unknown']),
    valid: z.boolean().nullable(),
    verifiedCount: z.number().int().nonnegative().nullable(),
    error: z.string().optional(),
    brokenSequence: z.number().optional(),
  }).strict().optional(),
});
export type OperatorOverview = z.infer<typeof operatorOverviewSchema>;
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  status?: number;
  uncertain?: boolean;
  hasMore?: boolean;
}
