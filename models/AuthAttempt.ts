import { Schema, model, models, type InferSchemaType, type Model } from 'mongoose';

const AuthAttemptSchema = new Schema({
  _id: { type: String, required: true },
  count: { type: Number, required: true },
  expiresAt: { type: Date, required: true },
}, { versionKey: false });
AuthAttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
type AuthAttempt = InferSchemaType<typeof AuthAttemptSchema>;
export default (models.AuthAttempt as Model<AuthAttempt> | undefined) || model<AuthAttempt>('AuthAttempt', AuthAttemptSchema);
