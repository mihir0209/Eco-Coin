import { Schema, model, models, type InferSchemaType, type Model } from 'mongoose';

const InvitationSchema = new Schema({
  tokenHash: { type: String, required: true, select: false },
  intendedEmail: { type: String, required: true, lowercase: true, trim: true, index: true },
  invitedUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  issuerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  expiresAt: { type: Date, required: true },
  maxAttempts: { type: Number, required: true, min: 1, max: 20, default: 8 },
  attemptCount: { type: Number, required: true, min: 0, default: 0 },
  consumedAt: { type: Date, default: null },
  consumedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true, versionKey: false });
InvitationSchema.index({ tokenHash: 1 }, { unique: true, name: 'invitation_token_hash_unique' });
InvitationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'invitation_expiry' });

export type IInvitation = InferSchemaType<typeof InvitationSchema>;
export default (models.Invitation as Model<IInvitation> | undefined)
  || model<IInvitation>('Invitation', InvitationSchema);
