import mongoose, { Schema, model, models, Document, type Model } from 'mongoose';

export interface ITransaction extends Document {
  userId: mongoose.Types.ObjectId;
  type: 'earn' | 'redeem' | 'recycle';
  amount: number;
  description: string;
  deviceId?: mongoose.Types.ObjectId;
  rewardId?: mongoose.Types.ObjectId;
  idempotencyKey?: string;
  receiptHash?: string;
  status?: 'settled' | 'pending' | 'failed';
  settlementResult?: Record<string, unknown>;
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
      enum: ['earn', 'redeem', 'recycle'],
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
