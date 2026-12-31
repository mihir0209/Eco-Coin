import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const PartnerSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 200 },
  status: { type: String, enum: ['pending', 'approved', 'suspended', 'revoked'], default: 'pending' },
  credentialHash: { type: String, required: true, select: false, unique: true },
  credentialVersion: { type: Number, required: true, default: 1 },
  approvedAt: { type: Date, default: null },
  approvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  contact: { type: String, maxlength: 320, default: null },
  pointBudget: { type: Number, min: 0, default: 0 },
  pointsIssued: { type: Number, min: 0, default: 0 },
  fulfillmentCapacity: { type: Number, min: 0, default: 0 },
  reservedOfferUnits: { type: Number, min: 0, default: 0 },
  outstandingFulfillmentUnits: { type: Number, min: 0, default: 0 },
  fulfilledOfferUnits: { type: Number, min: 0, default: 0 },
}, { timestamps: true, versionKey: false });
PartnerSchema.index({ status: 1 }, { unique: true, partialFilterExpression: { status: 'approved' }, name: 'one_approved_pilot_partner' });

export type IPartner = InferSchemaType<typeof PartnerSchema> & { _id: mongoose.Types.ObjectId };
export default (mongoose.models.Partner as Model<IPartner> | undefined)
  || mongoose.model<IPartner>('Partner', PartnerSchema);
