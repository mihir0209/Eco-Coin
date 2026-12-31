import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const FulfillmentSchema = new Schema({
  transactionId: { type: Schema.Types.ObjectId, ref: 'Transaction', required: true },
  rewardId: { type: Schema.Types.ObjectId, ref: 'Reward', required: true, index: true },
  ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  fulfillerName: { type: String, required: true, maxlength: 200 },
  fulfillerPartnerId: { type: Schema.Types.ObjectId, ref: 'Partner', default: null, index: true },
  status: { type: String, enum: ['redeemed', 'fulfilled', 'failed', 'refund_pending', 'refunded', 'disputed'], default: 'redeemed', index: true },
  deliveryReference: { type: String, maxlength: 200, default: null },
  failureReason: { type: String, maxlength: 1000, default: null },
  supportRoute: { type: String, maxlength: 500, default: null },
  refundPolicyVersion: { type: String, required: true, maxlength: 80 },
  callbackNonce: { type: String, maxlength: 160, default: null },
  callbackPayloadHash: { type: String, maxlength: 64, default: null, select: false },
  history: [{ status: { type: String, required: true }, at: { type: Date, required: true }, reference: { type: String, default: null }, note: { type: String, default: null } }],
  fulfilledAt: { type: Date, default: null },
  disputedAt: { type: Date, default: null },
  disputeReason: { type: String, maxlength: 1000, default: null },
  disputedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  disputeResolution: { type: String, enum: ['upheld', 'refund'], default: null },
  disputeResolvedAt: { type: Date, default: null },
}, { timestamps: true, versionKey: false, minimize: false });
FulfillmentSchema.index({ transactionId: 1 }, { unique: true, name: 'fulfillment_transaction_unique' });
FulfillmentSchema.index({ callbackNonce: 1 }, { unique: true, partialFilterExpression: { callbackNonce: { $type: 'string' } }, name: 'fulfillment_callback_nonce_unique' });

export type IFulfillment = InferSchemaType<typeof FulfillmentSchema> & { _id: mongoose.Types.ObjectId };
export default (mongoose.models.Fulfillment as Model<IFulfillment> | undefined)
  || mongoose.model<IFulfillment>('Fulfillment', FulfillmentSchema);
