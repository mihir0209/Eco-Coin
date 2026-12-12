import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const RetirementDispositionSchema = new Schema({
  resource: { type: String, required: true },
  recordId: { type: Schema.Types.ObjectId, required: true },
  snapshotHash: { type: String, required: true },
  requestHash: { type: String, required: true },
  administratorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  reason: { type: String, required: true },
  evidence: { type: String, required: true },
  payouts: [{ userId: { type: Schema.Types.ObjectId, required: true }, amount: { type: Number, required: true }, transactionId: { type: Schema.Types.ObjectId, required: true } }],
  settledAt: { type: Date, required: true },
}, { versionKey: false });
RetirementDispositionSchema.index({ resource: 1, recordId: 1 }, { unique: true });
type Disposition = InferSchemaType<typeof RetirementDispositionSchema>;
export default (mongoose.models.RetirementDisposition as Model<Disposition> | undefined) || mongoose.model<Disposition>('RetirementDisposition', RetirementDispositionSchema);
