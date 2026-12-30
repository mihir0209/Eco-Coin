import { Schema, model, models, type InferSchemaType, type Model } from 'mongoose';

const EmailVerificationSchema = new Schema({
  tokenHash: { type: String, required: true, select: false },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  email: { type: String, required: true, lowercase: true, trim: true },
  purpose: { type: String, required: true, enum: ['verify_email'], default: 'verify_email' },
  expiresAt: { type: Date, required: true },
  maxAttempts: { type: Number, required: true, min: 1, max: 20, default: 8 },
  attemptCount: { type: Number, required: true, min: 0, default: 0 },
  consumedAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });
EmailVerificationSchema.index({ tokenHash: 1 }, { unique: true, name: 'email_verification_token_hash_unique' });
EmailVerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'email_verification_expiry' });

export type IEmailVerification = InferSchemaType<typeof EmailVerificationSchema>;
export default (models.EmailVerification as Model<IEmailVerification> | undefined)
  || model<IEmailVerification>('EmailVerification', EmailVerificationSchema);
