import { createHash, randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { afterAll, beforeAll, afterEach, describe, expect, it } from 'vitest';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import User from '@/models/User';
import Invitation from '@/models/Invitation';
import EmailVerification from '@/models/EmailVerification';
import Session from '@/models/Session';
import { consumeEmailVerification, createInvitation, registerWithInvitation } from '@/lib/identity';
import { POST as register } from '@/app/api/auth/register/route';
import { POST as verificationRequest } from '@/app/api/auth/verification-request/route';
import { POST as verifyEmail } from '@/app/api/auth/verify-email/route';
import { POST as rewardRedeem } from '@/app/api/rewards/redeem/route';
import { POST as deviceRegister } from '@/app/api/devices/register/route';
import { POST as deviceRecycle } from '@/app/api/devices/recycle/route';
import { request, sessionCookie, dummyPassword } from './helpers';
import Reward from '@/models/Reward';
import Device from '@/models/Device';
import { POST as deviceSync } from '@/app/api/sync/route';
import { createDevice, syncEnvelope, syncRequest } from '../device-settlement-fixtures';
import { publicLaunchEnvironment } from '@/tests/public-launch-fixture';

const mailCaptureFlag = process.env.ECOCOIN_TEST_EMAIL_DELIVERY;
const accessModeFlag = process.env.ECOCOIN_ACCESS_MODE;
const valueFlowsFlag = process.env.ECOCOIN_PUBLIC_VALUE_FLOWS;
const invitationRegistrationFlag = process.env.ECOCOIN_INVITATION_REGISTRATION;
const publicLaunchEnvironmentKeys = ['ECOCOIN_PUBLIC_LAUNCH_APPROVAL', 'ECOCOIN_PUBLIC_LAUNCH_EVIDENCE', 'ECOCOIN_TEST_LAUNCH_APPROVAL_PUBLIC_KEY', 'ECOCOIN_PILOT_FULFILLER_ID', 'ECOCOIN_PILOT_RECYCLER_ID'] as const;
const publicLaunchEnvironmentOriginal = Object.fromEntries(publicLaunchEnvironmentKeys.map(key => [key, process.env[key]]));
const emailCapture = globalThis as typeof globalThis & { __ecoCoinTestEmails?: Array<{ to: string; subject: string; text: string }> };

describe('invitation, verification and account authorization foundation', () => {
  beforeAll(async () => {
    process.env.ECOCOIN_TEST_EMAIL_DELIVERY = 'capture';
    await connectDB();
    await Promise.all([User.init(), Invitation.init(), EmailVerification.init(), Session.init(), Reward.init(), Device.init()]);
  });
  afterEach(async () => {
    await Promise.all([Invitation.deleteMany({}), EmailVerification.deleteMany({}), Session.deleteMany({}), User.deleteMany({}), Device.deleteMany({}), Reward.deleteMany({})]);
    emailCapture.__ecoCoinTestEmails = [];
  });
  afterAll(async () => {
    if (mailCaptureFlag === undefined) delete process.env.ECOCOIN_TEST_EMAIL_DELIVERY;
    else process.env.ECOCOIN_TEST_EMAIL_DELIVERY = mailCaptureFlag;
    if (accessModeFlag === undefined) delete process.env.ECOCOIN_ACCESS_MODE;
    else process.env.ECOCOIN_ACCESS_MODE = accessModeFlag;
    if (valueFlowsFlag === undefined) delete process.env.ECOCOIN_PUBLIC_VALUE_FLOWS;
    else process.env.ECOCOIN_PUBLIC_VALUE_FLOWS = valueFlowsFlag;
    if (invitationRegistrationFlag === undefined) delete process.env.ECOCOIN_INVITATION_REGISTRATION;
    else process.env.ECOCOIN_INVITATION_REGISTRATION = invitationRegistrationFlag;
    for (const key of publicLaunchEnvironmentKeys) {
      if (publicLaunchEnvironmentOriginal[key] === undefined) delete process.env[key];
      else process.env[key] = publicLaunchEnvironmentOriginal[key];
    }
    await disconnectDB();
  });

  it('registers only through an email-bound, single-use invitation and sends a hashed verification token', async () => {
    const issuer = await User.create({
      name: 'Reviewed access administrator', email: 'identity-issuer@example.test', password: dummyPassword,
      roles: ['access_administrator'], roleGrantSource: 'reviewed', accessState: 'verified',
    });
    const invitationId = new mongoose.Types.ObjectId();
    const invitationSecret = randomBytes(32).toString('hex');
    const invitationToken = `${invitationId}.${invitationSecret}`;
    const invitedUser = await User.create({
      name: 'Invited account', email: 'invited-user@example.test', invitationId, accessState: 'invited',
    });
    await Invitation.create({
      _id: invitationId,
      tokenHash: createHash('sha256').update(invitationSecret).digest('hex'),
      intendedEmail: 'invited-user@example.test', invitedUserId: invitedUser._id, issuerId: issuer._id,
      expiresAt: new Date(Date.now() + 60_000), maxAttempts: 4,
    });
    process.env.ECOCOIN_ACCESS_MODE = 'public_pilot';
    process.env.ECOCOIN_INVITATION_REGISTRATION = 'enabled';
    Object.assign(process.env, publicLaunchEnvironment('aaaaaaaaaaaaaaaaaaaaaaaa'));

    const wrongEmail = await register(request('/api/auth/register', '', 'POST', {
      name: 'Wrong email', email: 'other@example.test', password: dummyPassword, invitationToken, privacyPolicyVersion: '2026-12-30', privacyAccepted: true,
    }));
    expect(wrongEmail.status).toBe(400);
    expect(await User.countDocuments({ email: 'other@example.test' })).toBe(0);
    expect(await Invitation.findOne({ intendedEmail: 'invited-user@example.test' })).toMatchObject({ attemptCount: 1, consumedAt: null });

    const response = await register(request('/api/auth/register', '', 'POST', {
      name: 'Invited user', email: 'invited-user@example.test', password: dummyPassword, invitationToken, privacyPolicyVersion: '2026-12-30', privacyAccepted: true,
    }));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect((await response.json()).data).toEqual({ registrationPending: true });
    expect(response.cookies.get('eco_session')).toBeUndefined();
    const user = await User.findOne({ email: 'invited-user@example.test' }).orFail();
    expect(user).toMatchObject({ accessState: 'registered_unverified', emailVerifiedAt: null, roles: [] });
    expect(await Invitation.findOne({ intendedEmail: user.email })).toMatchObject({ consumedAt: expect.any(Date), consumedBy: user._id });
    const verification = await EmailVerification.findOne({ userId: user._id }).select('+tokenHash').orFail();
    const delivered = emailCapture.__ecoCoinTestEmails?.find((message) => message.to === user.email && message.subject.includes('Verify'));
    const token = delivered?.text.match(/[a-f0-9]{24}\.[a-f0-9]{64}/)?.[0];
    expect(token).toBeTruthy();
    expect(verification.tokenHash).not.toBe(token?.split('.')[1]);
    expect((await verifyEmail(request('/api/auth/verify-email', '', 'POST', { token }))).status).toBe(200);
    expect(await register(request('/api/auth/register', '', 'POST', {
      name: 'Replay', email: 'invited-user@example.test', password: dummyPassword, invitationToken, privacyPolicyVersion: '2026-12-30', privacyAccepted: true,
    })).then((result) => result.status)).toBe(400);
  });

  it('enforces expiry and attempt limits, consumes verification atomically and revokes issued sessions', async () => {
    const issuer = await User.create({
      name: 'Issuer', email: 'issuer2@example.test', password: dummyPassword,
      roles: ['access_administrator'], roleGrantSource: 'reviewed', accessState: 'verified',
    });
    const expiredId = new mongoose.Types.ObjectId();
    const expiredSecret = 'e'.repeat(64);
    const expiredUser = await User.create({ name: 'Expired invite', email: 'expired@example.test', invitationId: expiredId, accessState: 'invited' });
    await Invitation.create({
      _id: expiredId, tokenHash: createHash('sha256').update(expiredSecret).digest('hex'),
      intendedEmail: 'expired@example.test', invitedUserId: expiredUser._id, issuerId: issuer._id,
      expiresAt: new Date(Date.now() - 1000), maxAttempts: 2,
    });
    await expect(registerWithInvitation({ name: 'Expired', email: 'expired@example.test', password: dummyPassword, invitationToken: `${expiredId}.${expiredSecret}` }))
      .rejects.toThrow(/invalid or expired/);
    const exhaustedId = new mongoose.Types.ObjectId();
    const exhaustedSecret = 'f'.repeat(64);
    const exhaustedUser = await User.create({ name: 'Exhausted invite', email: 'exhausted@example.test', invitationId: exhaustedId, accessState: 'invited' });
    await Invitation.create({
      _id: exhaustedId, tokenHash: createHash('sha256').update(exhaustedSecret).digest('hex'),
      intendedEmail: 'exhausted@example.test', invitedUserId: exhaustedUser._id, issuerId: issuer._id,
      expiresAt: new Date(Date.now() + 60_000), maxAttempts: 1, attemptCount: 1,
    });
    await expect(registerWithInvitation({ name: 'Exhausted', email: 'exhausted@example.test', password: dummyPassword, invitationToken: `${exhaustedId}.${exhaustedSecret}` }))
      .rejects.toThrow(/invalid or expired/);

    const user = await User.create({ name: 'Verify me', email: 'verify-me@example.test', password: dummyPassword, accessState: 'registered_unverified' });
    const session = await Session.create({ userId: user._id, sessionVersion: user.sessionVersion, tokenHash: randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() + 60_000) });
    const verificationId = new mongoose.Types.ObjectId();
    const verificationSecret = randomBytes(32).toString('hex');
    const verificationToken = `${verificationId}.${verificationSecret}`;
    await EmailVerification.create({
      _id: verificationId, tokenHash: createHash('sha256').update(verificationSecret).digest('hex'), userId: user._id,
      email: user.email, expiresAt: new Date(Date.now() + 60_000), maxAttempts: 2,
    });
    const verificationResponse = await verifyEmail(request('/api/auth/verify-email', '', 'POST', { token: verificationToken }));
    expect(verificationResponse.status).toBe(200);
    expect(await User.findById(user._id)).toMatchObject({ accessState: 'verified', emailVerifiedAt: expect.any(Date), sessionVersion: 1 });
    expect(await Session.exists({ _id: session._id })).toBeNull();
    await expect(consumeEmailVerification(verificationToken)).rejects.toThrow(/invalid or expired/);
  });

  it('stores invitation token hashes and delivers the bearer token only through the configured mail adapter', async () => {
    const issuer = await User.create({
      name: 'Invitation issuer', email: 'invitation-issuer@example.test', password: dummyPassword,
      roles: ['access_administrator'], roleGrantSource: 'reviewed', accessState: 'verified', emailVerifiedAt: new Date(),
    });
    await createInvitation({ email: 'new-invite@example.test', issuerId: String(issuer._id) });
    const invitation = await Invitation.findOne({ intendedEmail: 'new-invite@example.test' }).select('+tokenHash').orFail();
    const message = emailCapture.__ecoCoinTestEmails?.find((candidate) => candidate.to === 'new-invite@example.test');
    const token = message?.text.match(/[a-f0-9]{24}\.[a-f0-9]{64}/)?.[0];
    expect(token).toBeTruthy();
    expect(invitation.tokenHash).not.toBe(token?.split('.')[1]);
    expect(invitation).toMatchObject({ attemptCount: 0, consumedAt: null, maxAttempts: 8 });
  });

  it('keeps verification requests generic and denies unverified value-bearing routes', async () => {
    process.env.ECOCOIN_ACCESS_MODE = 'public_pilot';
    process.env.ECOCOIN_PUBLIC_VALUE_FLOWS = 'enabled';
    process.env.ECOCOIN_INVITATION_REGISTRATION = 'disabled';
    const user = await User.create({ name: 'Unverified', email: 'unverified@example.test', password: dummyPassword, accessState: 'registered_unverified' });
    const known = await verificationRequest(request('/api/auth/verification-request', '', 'POST', { email: user.email }));
    const unknown = await verificationRequest(request('/api/auth/verification-request', '', 'POST', { email: 'missing@example.test' }));
    expect(known.status).toBe(200);
    expect(await known.json()).toEqual(await unknown.json());
    expect((await User.findById(user._id))?.accessState).toBe('registered_unverified');

    const cookie = await sessionCookie(String(user._id));
    const reward = await Reward.create({ title: 'Test offer', description: 'Evaluation only', costInCoins: 10, category: 'other', isActive: true });
    expect((await deviceRegister(request('/api/devices/register', cookie, 'POST', { code: 'ABCD1234-1234' }))).status).toBe(403);
    const device = await createDevice(String(user._id));
    expect((await deviceRecycle(request('/api/devices/recycle', cookie, 'POST', { deviceId: String(device._id) }))).status).toBe(403);
    expect((await rewardRedeem(request('/api/rewards/redeem', cookie, 'POST', {
      rewardId: String(reward._id), idempotencyKey: 'unverified-account-test-key', expectedCost: 10,
    }))).status).toBe(403);
    const envelope = syncEnvelope(String(device._id));
    expect((await deviceSync(syncRequest(envelope, device.secretKey))).status).toBe(403);
  });

  it('atomically accepts a single-use invitation under concurrent registration', async () => {
    const issuer = await User.create({
      name: 'Concurrent issuer', email: 'concurrent-issuer@example.test', password: dummyPassword,
      roles: ['access_administrator'], roleGrantSource: 'reviewed', accessState: 'verified', emailVerifiedAt: new Date(),
    });
    const invitationId = new mongoose.Types.ObjectId();
    const secret = randomBytes(32).toString('hex');
    const email = 'concurrent-registration@example.test';
    const invitedUser = await User.create({ name: 'Invited', email, invitationId, accessState: 'invited' });
    await Invitation.create({
      _id: invitationId, tokenHash: createHash('sha256').update(secret).digest('hex'), intendedEmail: email,
      invitedUserId: invitedUser._id, issuerId: issuer._id, expiresAt: new Date(Date.now() + 60_000), maxAttempts: 8,
    });
    const attempts = await Promise.allSettled([
      registerWithInvitation({ name: 'First', email, password: dummyPassword, invitationToken: `${invitationId}.${secret}` }),
      registerWithInvitation({ name: 'Second', email, password: dummyPassword, invitationToken: `${invitationId}.${secret}` }),
    ]);
    expect(attempts.filter(attempt => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(await User.countDocuments({ email })).toBe(1);
    expect(await Invitation.findById(invitationId)).toMatchObject({ consumedAt: expect.any(Date), consumedBy: invitedUser._id });
  });

  it('keeps public operator sessions blocked until MFA and public settlement paths closed', async () => {
    process.env.ECOCOIN_ACCESS_MODE = 'public_pilot';
    process.env.ECOCOIN_PUBLIC_VALUE_FLOWS = 'enabled';
    const owner = await User.create({
      name: 'Verified owner', email: 'public-owner@example.test', password: dummyPassword,
      accessState: 'verified', emailVerifiedAt: new Date(),
    });
    const operator = await User.create({
      name: 'Public catalog operator', email: 'public-catalog@example.test', password: dummyPassword,
      roles: ['catalog_operator'], roleGrantSource: 'reviewed', accessState: 'verified', emailVerifiedAt: new Date(),
    });
    const ownerCookie = await sessionCookie(String(owner._id));
    const offer = await Reward.create({ title: 'Evaluation offer', description: 'No fulfillment', costInCoins: 10, category: 'other' });
    await expect(sessionCookie(String(operator._id))).rejects.toThrow(/MFA enrollment/);
    expect((await rewardRedeem(request('/api/rewards/redeem', ownerCookie, 'POST', {
      rewardId: String(offer._id), idempotencyKey: 'public-evaluation-denial-key', expectedCost: 10,
    }))).status).toBe(403);
    expect((await deviceRegister(request('/api/devices/register', ownerCookie, 'POST', { code: 'ABCD1234-1234' }))).status).toBe(403);
  });
});
