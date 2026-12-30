import { Schema, model, models, type InferSchemaType, type Model } from 'mongoose';

const AccessRoleAuditSchema = new Schema({
  targetUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  actorType: { type: String, required: true, enum: ['user', 'system'] },
  actorUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  action: { type: String, required: true, enum: ['role_granted', 'role_revoked', 'legacy_migrated'] },
  role: { type: String, enum: ['catalog_operator', 'retirement_operator', 'ledger_auditor', 'access_administrator'] },
  source: { type: String, required: true, enum: ['reviewed', 'legacy_private_evaluation'] },
  note: { type: String, required: true, maxlength: 500 },
  requestId: { type: String, required: true },
  occurredAt: { type: Date, required: true, default: Date.now, immutable: true },
}, { timestamps: true, versionKey: false });
AccessRoleAuditSchema.index({ requestId: 1 }, { unique: true, name: 'access_role_request_unique' });

export type IAccessRoleAudit = InferSchemaType<typeof AccessRoleAuditSchema>;
export default (models.AccessRoleAudit as Model<IAccessRoleAudit> | undefined)
  || model<IAccessRoleAudit>('AccessRoleAudit', AccessRoleAuditSchema);
