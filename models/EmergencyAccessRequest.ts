import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const EmergencyAccessRequestSchema = new Schema({
  targetUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  requestedRole: { type: String, enum: ['catalog_operator', 'retirement_operator', 'ledger_auditor', 'access_administrator'], required: true },
  firstApproverId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  secondApproverId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  reason: { type: String, required: true, maxlength: 1000 },
  status: { type: String, enum: ['pending', 'approved', 'expired', 'revoked'], default: 'pending' },
  expiresAt: { type: Date, required: true },
}, { timestamps: true, versionKey: false });
EmergencyAccessRequestSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
EmergencyAccessRequestSchema.index({ targetUserId: 1, status: 1 });

export type IEmergencyAccessRequest = InferSchemaType<typeof EmergencyAccessRequestSchema> & { _id: mongoose.Types.ObjectId };
export default (mongoose.models.EmergencyAccessRequest as Model<IEmergencyAccessRequest> | undefined)
  || mongoose.model<IEmergencyAccessRequest>('EmergencyAccessRequest', EmergencyAccessRequestSchema);
