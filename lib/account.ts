import { createHash, randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import Session from '@/models/Session';
import User, { type IUser } from '@/models/User';
import { ApiError } from '@/lib/http';
import { hashPassword } from '@/lib/password';
import { hasOperatorRole, ownerAccountQuery } from '@/lib/access-policy';

const codeHash = (code: string) => createHash('sha256').update(code).digest('hex');
const invalidCode = () => new ApiError(400, 'Check your email and recovery code. You can only use a code once.');

// Older users and sessions have no version field. The first revocation increments it to one.
function currentAccount(user: IUser) {
  return { _id: user._id, sessionVersion: user.sessionVersion === 0 ? { $in: [0, null] } : user.sessionVersion };
}

export async function updateRecoveryCode(user: IUser, create: boolean) {
  if (hasOperatorRole(user)) throw new ApiError(403, 'Operator accounts cannot use owner recovery codes.');
  const code = create ? randomBytes(24).toString('hex') : undefined;
  const result = await User.updateOne({
    ...currentAccount(user), ...ownerAccountQuery(), recoveryCodeHash: user.recoveryCodeHash ?? null,
  }, code ? { $set: { recoveryCodeHash: codeHash(code) } } : { $unset: { recoveryCodeHash: 1 } });
  if (!result.matchedCount) throw new ApiError(409, 'Your account changed. Reload before updating recovery.');
  return { code };
}

export async function signOutEverywhere(user: IUser) {
  await mongoose.connection.transaction(async session => {
    const result = await User.updateOne(currentAccount(user), { $inc: { sessionVersion: 1 } }, { session });
    if (!result.matchedCount) throw new ApiError(401, 'Sign in again to continue.');
    await Session.deleteMany({ userId: user._id }, { session });
  });
}

export async function recoverAccount(email: string, code: string, password: string) {
  const match = {
    email,
    recoveryCodeHash: codeHash(code),
    ...ownerAccountQuery(),
  };
  const owner = await User.findOne(match).select('sessionVersion');
  if (!owner) throw invalidCode();
  const passwordHash = await hashPassword(password);
  await mongoose.connection.transaction(async session => {
    const result = await User.updateOne({ ...match, ...currentAccount(owner) }, {
      $inc: { sessionVersion: 1 }, $set: { passwordHash }, $unset: { password: 1, recoveryCodeHash: 1 },
    }, { session });
    if (!result.matchedCount) throw invalidCode();
    await Session.deleteMany({ userId: owner._id }, { session });
  });
}
