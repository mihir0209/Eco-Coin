import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const OfferFundingSchema = new Schema({
  rewardId: { type: Schema.Types.ObjectId, ref: 'Reward', required: true },
  partnerId: { type: Schema.Types.ObjectId, ref: 'Partner', required: true, index: true },
  kind: { type: String, enum: ['cash', 'inventory'], required: true },
  reservedValue: { type: Number, required: true, min: 0, default: 0 },
  reservedAmount: { type: Number, required: true, min: 0 },
  consumedAmount: { type: Number, required: true, min: 0, default: 0 },
  outstandingAmount: { type: Number, required: true, min: 0, default: 0 },
  reference: { type: String, required: true, maxlength: 160 },
  funderName: { type: String, required: true, maxlength: 200 },
  expiresAt: { type: Date, required: true },
  status: { type: String, enum: ['reserved', 'consumed', 'cancelled', 'expired'], default: 'reserved', index: true },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  cancelledAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });
OfferFundingSchema.index({ rewardId: 1 }, { unique: true, name: 'offer_funding_per_reward' });
OfferFundingSchema.index({ partnerId: 1, reference: 1 }, { unique: true, name: 'offer_funding_per_reference' });

export type IOfferFunding = InferSchemaType<typeof OfferFundingSchema> & { _id: mongoose.Types.ObjectId };
export default (mongoose.models.OfferFunding as Model<IOfferFunding> | undefined)
  || mongoose.model<IOfferFunding>('OfferFunding', OfferFundingSchema);
