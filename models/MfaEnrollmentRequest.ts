import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const MfaEnrollmentRequestSchema = new Schema({
  targetUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: ['initial', 'recovery'], required: true },
  firstApproverId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  secondApproverId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  reason: { type: String, required: true, maxlength: 1000 },
  status: { type: String, enum: ['pending', 'approved', 'expired'], default: 'pending' },
  expiresAt: { type: Date, required: true },
  approvedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });
MfaEnrollmentRequestSchema.index({ targetUserId: 1, status: 1 });
MfaEnrollmentRequestSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type IMfaEnrollmentRequest = InferSchemaType<typeof MfaEnrollmentRequestSchema> & { _id: mongoose.Types.ObjectId };
export default (mongoose.models.MfaEnrollmentRequest as Model<IMfaEnrollmentRequest> | undefined)
  || mongoose.model<IMfaEnrollmentRequest>('MfaEnrollmentRequest', MfaEnrollmentRequestSchema);
