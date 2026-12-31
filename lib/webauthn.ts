import mongoose from 'mongoose';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { ApiError } from '@/lib/http';
import MfaChallenge from '@/models/MfaChallenge';
import WebAuthnCredential from '@/models/WebAuthnCredential';
import User from '@/models/User';
import Session from '@/models/Session';
import MfaEnrollmentGrant from '@/models/MfaEnrollmentGrant';
import { recordOperationalAudit } from '@/lib/operational-audit';
import { createHash } from 'node:crypto';
import { limitAuth } from '@/lib/auth-limits';

const rpName = 'Eco-Coin';
function origin() {
  const configured = process.env.ECOCOIN_ORIGIN;
  if (!configured || !URL.canParse(configured)) throw new ApiError(503, 'WebAuthn origin is not configured');
  return new URL(configured).origin;
}
function rpId() { return new URL(origin()).hostname; }
function challengeHash(challenge: string) { return createHash('sha256').update(challenge).digest('hex'); }

export async function beginMfaRegistration(userId: string, sessionTokenHash: string, enrollmentToken: string) {
  await limitAuth('mfa', userId);
  const user = await User.findById(userId);
  if (!user) throw new ApiError(404, 'Account not found');
  const existing = await WebAuthnCredential.find({ userId, revokedAt: null }).select('credentialId transports');
  if (existing.length) throw new ApiError(409, 'MFA recovery must be approved by two access administrators');
  if (!/^[a-f0-9]{64}$/.test(enrollmentToken)) throw new ApiError(403, 'A reviewed MFA enrollment grant is required');
  const grant = await MfaEnrollmentGrant.findOne({ userId, tokenHash: createHash('sha256').update(enrollmentToken).digest('hex'), consumedAt: null, expiresAt: { $gt: new Date() } });
  if (!grant) throw new ApiError(403, 'A reviewed MFA enrollment grant is required');
  const options = await generateRegistrationOptions({
    rpName, rpID: rpId(), userName: user.email, userDisplayName: user.name, timeout: 60_000,
    attestationType: 'none',
    excludeCredentials: existing.map(item => ({ id: item.credentialId, transports: item.transports || [] })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  });
  await MfaChallenge.create({ userId, type: 'registration', challenge: challengeHash(options.challenge), expiresAt: new Date(Date.now() + 5 * 60_000), sessionTokenHash, enrollmentGrantId: grant._id });
  return options;
}

export async function finishMfaRegistration(userId: string, sessionTokenHash: string, response: RegistrationResponseJSON, name: string) {
  await limitAuth('mfa', userId);
  const challenge = await MfaChallenge.findOne({ userId, type: 'registration', sessionTokenHash, consumedAt: null, expiresAt: { $gt: new Date() } }).select('+challenge').sort({ createdAt: -1 });
  if (!challenge) throw new ApiError(400, 'MFA enrollment has expired');
  const verified = await verifyRegistrationResponse({ response, expectedChallenge: async value => challengeHash(value) === challenge.challenge, expectedOrigin: origin(), expectedRPID: rpId(), requireUserVerification: true });
  if (!verified.verified) throw new ApiError(400, 'MFA enrollment could not be verified');
  await mongoose.connection.transaction(async session => {
    const liveChallenge = await MfaChallenge.findOne({ _id: challenge._id, userId, type: 'registration', sessionTokenHash, consumedAt: null, expiresAt: { $gt: new Date() } }).session(session);
    if (!liveChallenge?.enrollmentGrantId) throw new ApiError(409, 'MFA enrollment challenge was already consumed');
    const liveSession = await Session.findOne({ tokenHash: sessionTokenHash, userId, mfaVerifiedAt: null, expiresAt: { $gt: new Date() } }).session(session);
    if (!liveSession) throw new ApiError(401, 'Pending operator session expired');
    if (await WebAuthnCredential.exists({ userId, revokedAt: null }).session(session)) throw new ApiError(409, 'MFA enrollment grant is no longer valid');
    const consumedGrant = await MfaEnrollmentGrant.updateOne({ _id: liveChallenge.enrollmentGrantId, userId, consumedAt: null, expiresAt: { $gt: new Date() } }, { $set: { consumedAt: new Date() } }, { session });
    if (consumedGrant.modifiedCount !== 1) throw new ApiError(409, 'MFA enrollment grant was already consumed');
    const consumed = await MfaChallenge.updateOne({ _id: liveChallenge._id, consumedAt: null }, { $set: { consumedAt: new Date() } }, { session });
    if (consumed.modifiedCount !== 1) throw new ApiError(409, 'MFA enrollment challenge was already consumed');
    await WebAuthnCredential.create([{
      userId, credentialId: verified.registrationInfo.credential.id, publicKey: Buffer.from(verified.registrationInfo.credential.publicKey),
      counter: verified.registrationInfo.credential.counter, transports: response.response.transports || [],
      deviceType: verified.registrationInfo.credentialDeviceType, backedUp: verified.registrationInfo.credentialBackedUp, name: name.trim().slice(0, 120),
    }], { session });
    await recordOperationalAudit({ actorUserId: userId, action: 'mfa_enrolled', targetType: 'User', targetId: userId, metadata: { grantId: String(liveChallenge.enrollmentGrantId) } }, session);
  });
  return { enrolled: true };
}

export async function beginMfaAuthentication(userId: string, sessionTokenHash: string) {
  await limitAuth('mfa', userId);
  const credentials = await WebAuthnCredential.find({ userId, revokedAt: null }).select('credentialId transports');
  if (!credentials.length) throw new ApiError(403, 'Administrator MFA enrollment is required before operator sign-in');
  const options = await generateAuthenticationOptions({
    rpID: rpId(), allowCredentials: credentials.map(item => ({ id: item.credentialId, transports: item.transports || [] })), userVerification: 'required', timeout: 60_000,
  });
  await MfaChallenge.create({ userId, type: 'authentication', challenge: challengeHash(options.challenge), expiresAt: new Date(Date.now() + 5 * 60_000), sessionTokenHash });
  return options;
}

export async function finishMfaAuthentication(userId: string, sessionTokenHash: string, response: AuthenticationResponseJSON) {
  await limitAuth('mfa', userId);
  const challenge = await MfaChallenge.findOne({ userId, type: 'authentication', sessionTokenHash, consumedAt: null, expiresAt: { $gt: new Date() } }).select('+challenge').sort({ createdAt: -1 });
  if (!challenge) throw new ApiError(400, 'MFA challenge has expired');
  const credential = await WebAuthnCredential.findOne({ userId, credentialId: response.id, revokedAt: null });
  if (!credential) throw new ApiError(401, 'MFA credential not recognized');
  const verified = await verifyAuthenticationResponse({
    response, expectedChallenge: async value => challengeHash(value) === challenge.challenge, expectedOrigin: origin(), expectedRPID: rpId(),
    credential: { id: credential.credentialId, publicKey: new Uint8Array(credential.publicKey), counter: credential.counter }, requireUserVerification: true,
  });
  if (!verified.verified) throw new ApiError(401, 'MFA verification failed');
  let expiresAt: Date | undefined;
  await mongooseTransaction(async session => {
    const advanced = await WebAuthnCredential.updateOne({ _id: credential._id, counter: credential.counter, revokedAt: null }, { $set: { counter: verified.authenticationInfo.newCounter, lastUsedAt: new Date() } }, { session });
    if (advanced.matchedCount !== 1) throw new ApiError(409, 'MFA credential counter changed; retry authentication');
    const consumed = await MfaChallenge.updateOne({ _id: challenge._id, consumedAt: null, expiresAt: { $gt: new Date() } }, { $set: { consumedAt: new Date() } }, { session });
    if (consumed.modifiedCount !== 1) throw new ApiError(409, 'MFA challenge has already been consumed');
    const authenticatedAt = new Date();
    expiresAt = new Date(authenticatedAt.getTime() + 7 * 24 * 60 * 60 * 1000);
    const sessionUpdate = await Session.updateOne({ tokenHash: sessionTokenHash, userId, expiresAt: { $gt: authenticatedAt } }, { $set: { mfaVerifiedAt: authenticatedAt, expiresAt } }, { session });
    if (sessionUpdate.modifiedCount !== 1) throw new ApiError(401, 'Pending operator session expired');
    await recordOperationalAudit({ actorUserId: userId, action: 'mfa_authenticated', targetType: 'User', targetId: userId, metadata: { credentialId: credential.credentialId } }, session);
  });
  if (!expiresAt) throw new ApiError(401, 'Operator session could not be verified');
  return { verified: true, expiresAt: expiresAt.toISOString() };
}

async function mongooseTransaction<T>(callback: (session: import('mongoose').ClientSession) => Promise<T>) {
  return mongoose.connection.transaction(callback);
}
