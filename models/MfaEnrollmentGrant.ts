import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const MfaEnrollmentGrantSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  tokenHash: { type: String, required: true, select: false },
  createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  reason: { type: String, required: true, maxlength: 1000 },
  expiresAt: { type: Date, required: true },
  consumedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });
MfaEnrollmentGrantSchema.index({ tokenHash: 1 }, { unique: true, name: 'mfa_enrollment_grant_unique' });
MfaEnrollmentGrantSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
MfaEnrollmentGrantSchema.index({ userId: 1, consumedAt: 1, expiresAt: 1 });

export type IMfaEnrollmentGrant = InferSchemaType<typeof MfaEnrollmentGrantSchema> & { _id: mongoose.Types.ObjectId };
export default (mongoose.models.MfaEnrollmentGrant as Model<IMfaEnrollmentGrant> | undefined)
  || mongoose.model<IMfaEnrollmentGrant>('MfaEnrollmentGrant', MfaEnrollmentGrantSchema);
