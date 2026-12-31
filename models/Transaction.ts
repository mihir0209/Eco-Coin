import mongoose, { Schema, model, models, Document, type Model } from 'mongoose';

export interface ITransaction extends Document {
  userId: mongoose.Types.ObjectId;
  type: 'earn' | 'redeem' | 'recycle' | 'refund' | 'adjustment';
  amount: number;
  description: string;
  deviceId?: mongoose.Types.ObjectId;
  rewardId?: mongoose.Types.ObjectId;
  idempotencyKey?: string;
  receiptHash?: string;
  status?: 'settled' | 'pending' | 'failed';
  settlementResult?: Record<string, unknown>;
  source?: 'private_evaluation' | 'owner_report' | 'partner_evidence' | 'funded_offer' | 'fulfillment_refund' | 'operator_adjustment' | 'evidence_dispute';
  evidenceId?: mongoose.Types.ObjectId;
  settlementPolicyVersion?: string;
  compensatesTransactionId?: mongoose.Types.ObjectId;
  compensationReason?: string;
  compensationKind?: 'offset' | 'reversal' | 'reinstatement';
  timestamp: Date;
  createdAt: Date;
  updatedAt: Date;
}

const TransactionSchema = new Schema<ITransaction>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    type: {
      type: String,
      enum: ['earn', 'redeem', 'recycle', 'refund', 'adjustment'],
      required: true,
    },
    amount: {
      type: Number,
      required: true,
    },
    description: {
      type: String,
      required: true,
    },
    deviceId: {
      type: Schema.Types.ObjectId,
      ref: 'Device',
    },
    rewardId: {
      type: Schema.Types.ObjectId,
      ref: 'Reward',
    },
    idempotencyKey: {
      type: String,
    },
    receiptHash: {
      type: String,
    },
    status: {
      type: String,
      enum: ['settled', 'pending', 'failed'],
      default: 'settled',
    },
    settlementResult: {
      type: Schema.Types.Mixed,
    },
    source: { type: String, enum: ['private_evaluation', 'owner_report', 'partner_evidence', 'funded_offer', 'fulfillment_refund', 'operator_adjustment', 'evidence_dispute'] },
    evidenceId: { type: Schema.Types.ObjectId, ref: 'RecyclingEvidence', index: true },
    settlementPolicyVersion: { type: String, maxlength: 80 },
    compensatesTransactionId: { type: Schema.Types.ObjectId, ref: 'Transaction' },
    compensationReason: { type: String, maxlength: 1000 },
    compensationKind: { type: String, enum: ['offset', 'reversal', 'reinstatement'] },
    timestamp: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
  }
);

// Index for better query performance
TransactionSchema.index({ userId: 1, timestamp: -1, _id: -1 });
TransactionSchema.index({ type: 1 });
TransactionSchema.index({ compensatesTransactionId: 1 }, { unique: true, partialFilterExpression: { type: 'refund', compensatesTransactionId: { $type: 'objectId' } }, name: 'compensation_once' });
TransactionSchema.index({ compensatesTransactionId: 1 }, { unique: true, partialFilterExpression: { type: 'adjustment', source: 'evidence_dispute', compensationKind: 'reversal', compensatesTransactionId: { $type: 'objectId' } }, name: 'evidence_dispute_reversal_once' });
TransactionSchema.index({ compensatesTransactionId: 1 }, { unique: true, partialFilterExpression: { type: 'adjustment', source: 'evidence_dispute', compensationKind: 'reinstatement', compensatesTransactionId: { $type: 'objectId' } }, name: 'evidence_dispute_offset_reinstatement_once' });
TransactionSchema.index(
  { userId: 1, idempotencyKey: 1 },
  {
    name: 'user_redemption_idempotency',
    unique: true,
    partialFilterExpression: { type: 'redeem', idempotencyKey: { $type: 'string' } },
  }
);

const Transaction = (models.Transaction as Model<ITransaction> | undefined) || model<ITransaction>('Transaction', TransactionSchema);

export default Transaction;
