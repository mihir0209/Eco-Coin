import mongoose, { Schema, model, models, Document, type Model } from 'mongoose';
import { isRewardCost } from '@/lib/reward-cost';

export { isRewardCost };

export interface IReward extends Document {
  title: string;
  description: string;
  costInCoins: number;
  category: 'discount' | 'environmental' | 'donation' | 'other';
  isActive: boolean;
  lifecycleState: 'draft' | 'funded' | 'active' | 'redeemed' | 'fulfilled' | 'failed' | 'cancelled' | 'expired';
  fundingId?: mongoose.Types.ObjectId | null;
  fulfillerPartnerId?: mongoose.Types.ObjectId | null;
  fulfillerName?: string | null;
  eligibilityTerms?: string | null;
  supportRoute?: string | null;
  refundPolicyVersion?: string | null;
  expiresAt?: Date | null;
  imageUrl?: string;
  createdBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const RewardSchema = new Schema<IReward>(
  {
    title: {
      type: String,
      required: [true, 'Reward title is required'],
      trim: true,
    },
    description: {
      type: String,
      required: [true, 'Reward description is required'],
    },
    costInCoins: {
      // Number casting can unwrap legacy BSON objects such as { _id: 25 }.
      type: Schema.Types.Mixed,
      required: true,
      validate: isRewardCost,
    },
    category: {
      type: String,
      enum: ['discount', 'environmental', 'donation', 'other'],
      default: 'other',
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    lifecycleState: {
      type: String,
      enum: ['draft', 'funded', 'active', 'redeemed', 'fulfilled', 'failed', 'cancelled', 'expired'],
      default: 'active',
      index: true,
    },
    fundingId: { type: Schema.Types.ObjectId, ref: 'OfferFunding', default: null, index: true },
    fulfillerPartnerId: { type: Schema.Types.ObjectId, ref: 'Partner', default: null, index: true },
    fulfillerName: { type: String, maxlength: 200, default: null },
    eligibilityTerms: { type: String, maxlength: 2000, default: null },
    supportRoute: { type: String, maxlength: 500, default: null },
    refundPolicyVersion: { type: String, maxlength: 80, default: null },
    expiresAt: { type: Date, default: null, index: true },
    imageUrl: {
      type: String,
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  {
    timestamps: true,
  }
);

// Index for better query performance
RewardSchema.index({ isActive: 1, costInCoins: 1 });

const Reward = (models.Reward as Model<IReward> | undefined) || model<IReward>('Reward', RewardSchema);

export default Reward;
