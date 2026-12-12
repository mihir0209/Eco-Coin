import { Schema, model, models, type InferSchemaType, type Model } from 'mongoose';

const AuditHeadSchema = new Schema({
  _id: { type: String, required: true },
  sequence: { type: Number, required: true, min: 0 },
  hash: { type: String, required: true },
}, { versionKey: false });

type Head = InferSchemaType<typeof AuditHeadSchema>;
export default (models.AuditHead as Model<Head> | undefined) || model<Head>('AuditHead', AuditHeadSchema);
