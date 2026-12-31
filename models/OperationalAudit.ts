import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const OperationalAuditSchema = new Schema({
  actorUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  action: { type: String, required: true, maxlength: 120 },
  targetType: { type: String, required: true, maxlength: 120 },
  targetId: { type: String, default: null, maxlength: 160 },
  requestId: { type: String, required: true },
  metadata: { type: Schema.Types.Mixed, default: {} },
  occurredAt: { type: Date, required: true, default: Date.now, immutable: true },
}, { timestamps: true, versionKey: false, minimize: false });
OperationalAuditSchema.index({ requestId: 1 }, { unique: true, name: 'operational_audit_request_unique' });
OperationalAuditSchema.index({ actorUserId: 1 });

export type IOperationalAudit = InferSchemaType<typeof OperationalAuditSchema> & { _id: mongoose.Types.ObjectId };
export default (mongoose.models.OperationalAudit as Model<IOperationalAudit> | undefined)
  || mongoose.model<IOperationalAudit>('OperationalAudit', OperationalAuditSchema);
