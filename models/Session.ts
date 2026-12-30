import { Schema, model, models, type InferSchemaType, type Model } from 'mongoose';
const SessionSchema = new Schema({
  tokenHash: { type: String, required: true, unique: true, select: false },
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  sessionVersion: { type: Number, default: 0 },
  mfaVerifiedAt: { type: Date, default: null, select: false },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });
SessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
type SessionRecord = InferSchemaType<typeof SessionSchema>;
export default (models.Session as Model<SessionRecord> | undefined) || model<SessionRecord>('Session', SessionSchema);
