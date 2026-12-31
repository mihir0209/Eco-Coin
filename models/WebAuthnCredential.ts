import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const WebAuthnCredentialSchema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  credentialId: { type: String, required: true, unique: true },
  publicKey: { type: Buffer, required: true },
  counter: { type: Number, required: true, min: 0, default: 0 },
  transports: [{ type: String }],
  deviceType: { type: String, enum: ['singleDevice', 'multiDevice'], required: true },
  backedUp: { type: Boolean, required: true, default: false },
  name: { type: String, required: true, maxlength: 120 },
  lastUsedAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false });

export type IWebAuthnCredential = InferSchemaType<typeof WebAuthnCredentialSchema> & { _id: mongoose.Types.ObjectId };
export default (mongoose.models.WebAuthnCredential as Model<IWebAuthnCredential> | undefined)
  || mongoose.model<IWebAuthnCredential>('WebAuthnCredential', WebAuthnCredentialSchema);
