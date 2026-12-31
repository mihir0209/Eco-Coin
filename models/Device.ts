import mongoose, { Schema, model, models, Document, type Model } from 'mongoose';

export function isDeviceCredit(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
}

export interface IDevice extends Document {
  userId: mongoose.Types.ObjectId;
  name: string;
  type: 'smartphone' | 'laptop' | 'monitor' | 'tablet' | 'desktop' | 'smartwatch' | 'other';
  health: number;
  eolPrediction: string;
  ecoCoins: number;
  status: 'good' | 'warning' | 'critical';
  lastCheck: Date;
  measurementsReportedAt?: Date;
  batteryHealth?: number;
  performanceScore: number;
  isRecycled: boolean;
  recycledAt?: Date;
  secretKey?: string;
  keyProtocolVersion?: number;
  credentialRotatedAt?: Date;
  recyclingEvidenceId?: mongoose.Types.ObjectId | null;
  publicValueEvidenceId?: mongoose.Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const DeviceSchema = new Schema<IDevice>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    name: {
      type: String,
      required: [true, 'Device name is required'],
      trim: true,
    },
    type: {
      type: String,
      enum: ['smartphone', 'laptop', 'monitor', 'tablet', 'desktop', 'smartwatch', 'other'],
      required: true,
    },
    health: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    eolPrediction: {
      type: String,
      required: true,
    },
    ecoCoins: {
      // Keep the stored type for validation. Even Number with cast: false unwraps a numeric _id.
      type: Schema.Types.Mixed,
      required: true,
      validate: isDeviceCredit,
    },
    status: {
      type: String,
      enum: ['good', 'warning', 'critical'],
      default: 'good',
    },
    lastCheck: {
      type: Date,
      default: Date.now,
    },
    measurementsReportedAt: {
      type: Date,
    },
    batteryHealth: {
      type: Number,
      min: 0,
      max: 100,
    },
    performanceScore: {
      type: Number,
      required: true,
      min: 0,
      max: 100,
    },
    isRecycled: {
      type: Boolean,
      default: false,
    },
    recycledAt: {
      type: Date,
    },
    secretKey: {
      type: String,
      select: false,
    },
    keyProtocolVersion: {
      type: Number,
      default: 0,
      select: false,
    },
    credentialRotatedAt: {
      type: Date,
      select: false,
    },
    recyclingEvidenceId: { type: Schema.Types.ObjectId, ref: 'RecyclingEvidence', default: null, index: true },
    publicValueEvidenceId: { type: Schema.Types.ObjectId, ref: 'RecyclingEvidence', default: null, index: true },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_document, value) {
        delete value.secretKey;
        delete value.keyProtocolVersion;
        delete value.credentialRotatedAt;
        return value;
      },
    },
  }
);

// Index for better query performance
DeviceSchema.index({ userId: 1, isRecycled: 1 });
DeviceSchema.index({ status: 1 });

const Device = (models.Device as Model<IDevice> | undefined) || model<IDevice>('Device', DeviceSchema);

export default Device;
