import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const EvidenceDecisionSchema = new Schema({
  evidenceId: { type: Schema.Types.ObjectId, ref: 'RecyclingEvidence', required: true, index: true },
  fromStatus: { type: String, enum: ['under_review', 'partner_confirmed', 'disputed'], required: true },
  toStatus: { type: String, enum: ['partner_confirmed', 'rejected', 'disputed'], required: true },
  actorType: { type: String, enum: ['owner', 'partner', 'operator'], default: 'operator' },
  actorId: { type: String, maxlength: 64 },
  reviewerId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  reason: { type: String, required: true, maxlength: 1000 },
  occurredAt: { type: Date, required: true, default: Date.now, immutable: true },
}, { timestamps: false, versionKey: false });

export type IEvidenceDecision = InferSchemaType<typeof EvidenceDecisionSchema> & { _id: mongoose.Types.ObjectId };
export default (mongoose.models.EvidenceDecision as Model<IEvidenceDecision> | undefined)
  || mongoose.model<IEvidenceDecision>('EvidenceDecision', EvidenceDecisionSchema);
