import { Schema, model, models, type InferSchemaType, type Model } from 'mongoose';

const SyncBatchSchema = new Schema({
  // Envelope nonces share the ledger's global namespace, including historical nonces.
  _id: { type: String, required: true },
  deviceId: { type: String, required: true, index: true },
  digest: { type: String, required: true },
  result: { type: Schema.Types.Mixed, required: true },
}, { timestamps: true, versionKey: false });

type Batch = InferSchemaType<typeof SyncBatchSchema>;
export default (models.SyncBatch as Model<Batch> | undefined) || model<Batch>('SyncBatch', SyncBatchSchema);
