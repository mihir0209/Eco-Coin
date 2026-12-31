import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const PrivacyRequestSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: ['export', 'deletion'], required: true },
  status: { type: String, enum: ['requested', 'processing', 'completed', 'denied', 'cancelled'], default: 'requested' },
  requestedAt: { type: Date, required: true, default: Date.now },
  completedAt: { type: Date, default: null },
  retentionDecision: { type: String, maxlength: 1000, default: null },
  completionEvidence: { type: String, maxlength: 2000, default: null },
  downloadTokenHash: { type: String, select: false, default: null },
  downloadExpiresAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });
PrivacyRequestSchema.index({ userId: 1, type: 1, status: 1 });

export type IPrivacyRequest = InferSchemaType<typeof PrivacyRequestSchema> & { _id: mongoose.Types.ObjectId };
export default (mongoose.models.PrivacyRequest as Model<IPrivacyRequest> | undefined)
  || mongoose.model<IPrivacyRequest>('PrivacyRequest', PrivacyRequestSchema);
