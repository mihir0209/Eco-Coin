import { Schema, model, models, Document, type Model, type Types } from 'mongoose';
import { hashPassword } from '@/lib/password';
import { ACCOUNT_ACCESS_STATES, OPERATOR_ROLES, type AccountAccessState, type OperatorRole } from '@/lib/access-policy';

export interface IUser extends Document {
  name: string;
  email: string;
  password?: string;
  passwordHash?: string;
  recoveryCodeHash?: string;
  sessionVersion: number;
  roles: OperatorRole[];
  roleGrantSource?: 'reviewed' | 'legacy_private_evaluation';
  roleMigrationVersion?: number;
  roleReviewVersion?: number;
  accessState?: AccountAccessState;
  invitationId?: Types.ObjectId | null;
  emailVerifiedAt?: Date | null;
  privacyPolicyVersionAccepted?: string | null;
  isAdmin: boolean;
  avatar?: string;
  totalEcoCoins: number;
  devicesOwned: number;
  devicesRecycled: number;
  co2Saved: number;
  createdAt: Date;
  updatedAt: Date;
}

const UserSchema = new Schema<IUser>(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
    },
    password: {
      type: String,
      select: false,
      minlength: [6, 'Password must be at least 6 characters'],
    },
    passwordHash: {
      type: String,
      select: false,
    },
    recoveryCodeHash: { type: String, select: false },
    sessionVersion: { type: Number, default: 0 },
    roles: {
      type: [String],
      enum: OPERATOR_ROLES,
      default: [],
    },
    roleGrantSource: { type: String, enum: ['reviewed', 'legacy_private_evaluation'], default: undefined },
    roleMigrationVersion: { type: Number, default: 0, min: 0 },
    roleReviewVersion: { type: Number, default: 0, min: 0 },
    accessState: {
      type: String,
      enum: ACCOUNT_ACCESS_STATES,
      default: 'registered_unverified',
      index: true,
    },
    invitationId: { type: Schema.Types.ObjectId, ref: 'Invitation', required() { return this.accessState === 'invited'; } },
    emailVerifiedAt: { type: Date, default: null },
    privacyPolicyVersionAccepted: { type: String, default: null, maxlength: 80 },
    isAdmin: {
      type: Boolean,
      default: false,
    },
    avatar: {
      type: String,
      default: '',
    },
    totalEcoCoins: {
      type: Number,
      default: 0,
      min: 0,
    },
    devicesOwned: {
      type: Number,
      default: 0,
      min: 0,
    },
    devicesRecycled: {
      type: Number,
      default: 0,
      min: 0,
    },
    co2Saved: {
      type: Number,
      default: 0,
      min: 0,
    },
  },
  {
    timestamps: true,
  }
);

UserSchema.pre('validate', async function () {
  if (this.isModified('password') && this.password !== undefined) {
    if (this.password.length < 6 || this.password.length > 1024) {
      this.invalidate('password', 'Password must be 6 to 1024 characters');
      return;
    }
    this.passwordHash = await hashPassword(this.password);
    this.password = undefined;
  }
  if (this.isNew && !this.passwordHash && this.accessState !== 'invited') this.invalidate('passwordHash', 'Password is required');
});

const User = (models.User as Model<IUser> | undefined) || model<IUser>('User', UserSchema);

export default User;
