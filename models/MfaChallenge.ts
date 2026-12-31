import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const MfaChallengeSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, enum: ['registration', 'authentication'], required: true },
  challenge: { type: String, required: true, select: false },
  expiresAt: { type: Date, required: true },
  consumedAt: { type: Date, default: null },
  sessionTokenHash: { type: String, default: null, select: false },
  enrollmentGrantId: { type: Schema.Types.ObjectId, ref: 'MfaEnrollmentGrant', default: null },
}, { timestamps: true, versionKey: false });
MfaChallengeSchema.index({ challenge: 1 }, { unique: true, name: 'mfa_challenge_unique' });
MfaChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type IMfaChallenge = InferSchemaType<typeof MfaChallengeSchema> & { _id: mongoose.Types.ObjectId };
export default (mongoose.models.MfaChallenge as Model<IMfaChallenge> | undefined)
  || mongoose.model<IMfaChallenge>('MfaChallenge', MfaChallengeSchema);
