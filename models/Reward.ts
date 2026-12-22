import { Schema, model, models, Document, type Model } from 'mongoose';
import { isRewardCost } from '@/lib/reward-cost';

export { isRewardCost };

export interface IReward extends Document {
  title: string;
  description: string;
  costInCoins: number;
  category: 'discount' | 'environmental' | 'donation' | 'other';
  isActive: boolean;
  imageUrl?: string;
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
    imageUrl: {
      type: String,
    },
  },
  {
    timestamps: true,
  }
);

// Index for better query performance
RewardSchema.index({ isActive: 1, costInCoins: 1 });

const Reward = (models.Reward as Model<IReward> | undefined) || model<IReward>('Reward', RewardSchema);

export default Reward;
