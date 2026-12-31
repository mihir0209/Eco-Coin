import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const RecyclingEvidenceSchema = new Schema({
  deviceId: { type: Schema.Types.ObjectId, ref: 'Device', required: true, index: true },
  ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  source: { type: String, enum: ['owner', 'partner'], required: true },
  status: { type: String, enum: ['owner_reported', 'under_review', 'partner_confirmed', 'rejected', 'disputed'], required: true, index: true },
  partnerId: { type: Schema.Types.ObjectId, ref: 'Partner', default: null, index: true },
  externalReference: { type: String, maxlength: 160 },
  idempotencyKey: { type: String, maxlength: 128 },
  evidenceMetadata: { type: Schema.Types.Mixed, default: {} },
  policyVersion: { type: String, required: true, maxlength: 80 },
  pointBudget: { type: Number, min: 0, default: 0 },
  settlementPolicyVersion: { type: String, maxlength: 80, default: null },
  submittedAt: { type: Date, required: true, default: Date.now },
  reviewedAt: { type: Date, default: null },
  reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  reviewReason: { type: String, maxlength: 1000, default: null },
  disputedFromStatus: { type: String, enum: ['under_review', 'partner_confirmed'], default: null },
  disputeReason: { type: String, maxlength: 1000, default: null },
  disputedAt: { type: Date, default: null },
  disputedByType: { type: String, enum: ['owner', 'partner'], default: null },
  disputedById: { type: String, maxlength: 64, default: null },
}, { timestamps: true, versionKey: false, minimize: false });
RecyclingEvidenceSchema.index({ source: 1, externalReference: 1 }, { unique: true, partialFilterExpression: { source: 'partner', externalReference: { $type: 'string' } }, name: 'recycling_evidence_external_unique' });
RecyclingEvidenceSchema.index({ deviceId: 1, source: 1, createdAt: -1 });
RecyclingEvidenceSchema.index({ ownerId: 1, deviceId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { source: 'owner', idempotencyKey: { $type: 'string' } }, name: 'owner_report_idempotency_unique' });

export type IRecyclingEvidence = InferSchemaType<typeof RecyclingEvidenceSchema> & { _id: mongoose.Types.ObjectId };
export default (mongoose.models.RecyclingEvidence as Model<IRecyclingEvidence> | undefined)
  || mongoose.model<IRecyclingEvidence>('RecyclingEvidence', RecyclingEvidenceSchema);
