import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import mongoose from 'mongoose';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import User from '@/models/User';
import Device from '@/models/Device';
import Partner from '@/models/Partner';
import RecyclingEvidence from '@/models/RecyclingEvidence';
import Reward from '@/models/Reward';
import OfferFunding from '@/models/OfferFunding';
import Fulfillment from '@/models/Fulfillment';
import Transaction from '@/models/Transaction';
import { createOwnerReport, submitPartnerEvidence, reviewPartnerEvidence, issuePartnerPoints } from '@/lib/evidence';
import { reserveOfferFunding, activateFundedOffer } from '@/lib/funding';
import { exportOwnerData, requestDeletion, completeDeletion } from '@/lib/privacy';
import { hashCredential } from '@/lib/partner-auth';
import { redeemReward } from '@/lib/settlement';
import { POST as fulfillmentCallback } from '@/app/api/partner/fulfillment/route';
import { POST as refund } from '@/app/api/admin/fulfillment/refund/route';
import { request } from './api/helpers';
import Session from '@/models/Session';
import MfaChallenge from '@/models/MfaChallenge';
import MfaEnrollmentGrant from '@/models/MfaEnrollmentGrant';
import WebAuthnCredential from '@/models/WebAuthnCredential';
import { POST as mfaRegisterOptions } from '@/app/api/auth/mfa/register-options/route';
import { publicLaunchEnvironment } from '@/tests/public-launch-fixture';
import { openEvidenceDispute, resolveEvidenceDispute, EVIDENCE_POLICY_VERSION } from '@/lib/evidence';
import { REQUIRED_PUBLIC_LAUNCH_GATES, signLaunchApproval, readLaunchApproval, type LaunchApprovalGate } from '@/scripts/launch-approval.js';

const require = createRequire(import.meta.url);
const { repairRejectedEvidenceOffsets } = require('../scripts/reinstate-evidence-offsets.js') as {
  repairRejectedEvidenceOffsets: (client: mongoose.mongo.MongoClient, db: mongoose.mongo.Db, options?: { apply?: boolean }) => Promise<{
    rejectedEvidenceScanned: number;
    issuedEvidenceFound: number;
    offsetTransactionsFound: number;
    missingReinstatements: number;
    reinstatementsCreated: number;
  }>;
};

describe('public launch foundations', () => {
  const environmentKeys = ['ECOCOIN_ACCESS_MODE', 'ECOCOIN_PUBLIC_VALUE_ISSUANCE', 'ECOCOIN_FUNDED_FULFILLMENT', 'ECOCOIN_PUBLIC_LAUNCH_APPROVAL', 'ECOCOIN_PUBLIC_LAUNCH_EVIDENCE', 'ECOCOIN_TEST_LAUNCH_APPROVAL_PUBLIC_KEY', 'ECOCOIN_PILOT_RECYCLER_ID', 'ECOCOIN_PILOT_FULFILLER_ID', 'ECOCOIN_ORIGIN'] as const;
  const originalEnvironment = Object.fromEntries(environmentKeys.map(key => [key, process.env[key]]));
  beforeAll(async () => { await connectDB(); });
  beforeEach(async () => {
    await Promise.all([User.deleteMany({}), Device.deleteMany({}), Partner.deleteMany({}), RecyclingEvidence.deleteMany({}), Reward.deleteMany({}), OfferFunding.deleteMany({}), Fulfillment.deleteMany({}), Transaction.deleteMany({}), MfaChallenge.deleteMany({}), MfaEnrollmentGrant.deleteMany({}), WebAuthnCredential.deleteMany({})]);
    process.env.ECOCOIN_ACCESS_MODE = 'public_pilot';
    process.env.ECOCOIN_PUBLIC_VALUE_ISSUANCE = 'enabled';
    process.env.ECOCOIN_FUNDED_FULFILLMENT = 'enabled';
  });
  afterAll(async () => {
    await disconnectDB();
    for (const key of environmentKeys) {
      if (originalEnvironment[key] === undefined) delete process.env[key];
      else process.env[key] = originalEnvironment[key];
    }
  });

  it('accepts only a current signed manifest listing every evidence gate', () => {
    const keys = generateKeyPairSync('ed25519');
    const privateKey = keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
    const publicKey = keys.publicKey.export({ format: 'pem', type: 'spki' }).toString();
    const approvedAt = new Date(Date.now() - 1000).toISOString();
    const evidence = Object.fromEntries(REQUIRED_PUBLIC_LAUNCH_GATES.map(gate => [gate, { status: 'approved' as const, reference: `record/${gate}`, approvedBy: 'owner', approvedAt }])) as Record<string, LaunchApprovalGate>;
    const approval = signLaunchApproval({ version: 1, release: 'test-release-2026-12-31', approvedBy: 'owner', approvedAt, expiresAt: new Date(Date.now() + 60_000).toISOString(), evidence }, privateKey);
    const env: NodeJS.ProcessEnv = { ...process.env, ECOCOIN_PUBLIC_LAUNCH_APPROVAL: approval.release, ECOCOIN_PUBLIC_LAUNCH_EVIDENCE: JSON.stringify(approval), ECOCOIN_TEST_LAUNCH_APPROVAL_PUBLIC_KEY: publicKey };
    expect(readLaunchApproval(env)).toEqual(approval);
    expect(readLaunchApproval({ ...env, ECOCOIN_PUBLIC_LAUNCH_EVIDENCE: JSON.stringify({ ...approval, release: 'tampered' }) })).toBeNull();
    const missingGate = { ...approval, evidence: { ...evidence } };
    delete (missingGate.evidence as Record<string, unknown>).F05;
    expect(readLaunchApproval({ ...env, ECOCOIN_PUBLIC_LAUNCH_EVIDENCE: JSON.stringify(missingGate) })).toBeNull();
  });

  it('allows a private-mode operator with an approved grant to complete initial MFA enrollment', async () => {
    const operator = await User.create({ name: 'Bootstrap operator', email: 'bootstrap-operator@example.test', password: 'securepassword123', accessState: 'verified', emailVerifiedAt: new Date(), roles: ['catalog_operator'], roleGrantSource: 'reviewed' });
    const token = randomBytes(32).toString('hex');
    await MfaEnrollmentGrant.create({ userId: operator._id, tokenHash: createHash('sha256').update(token).digest('hex'), reason: 'Private evaluation offline bootstrap', expiresAt: new Date(Date.now() + 60_000) });
    const sessionToken = randomBytes(32).toString('hex');
    await Session.create({ userId: operator._id, sessionVersion: operator.sessionVersion, tokenHash: createHash('sha256').update(sessionToken).digest('hex'), expiresAt: new Date(Date.now() + 60_000) });
    const previousOrigin = process.env.ECOCOIN_ORIGIN;
    process.env.ECOCOIN_ACCESS_MODE = 'private_evaluation';
    process.env.ECOCOIN_ORIGIN = 'https://localhost:3000';
    const privateEvaluationRequest = new NextRequest('https://localhost:3000/api/auth/mfa/register-options', {
      method: 'POST',
      headers: { cookie: `eco_session=${sessionToken}`, origin: 'https://localhost:3000', 'content-type': 'application/json' },
      body: JSON.stringify({ enrollmentToken: token }),
    });
    const response = await mfaRegisterOptions(privateEvaluationRequest);
    if (previousOrigin === undefined) delete process.env.ECOCOIN_ORIGIN;
    else process.env.ECOCOIN_ORIGIN = previousOrigin;
    expect(response.status).toBe(200);
    expect(await MfaChallenge.countDocuments({ userId: operator._id, type: 'registration' })).toBe(1);
  });

  it('keeps owner reports separate from partner evidence and makes partner issuance idempotent', async () => {
    const owner = await User.create({ name: 'Evidence owner', email: 'evidence-owner@example.test', password: 'securepassword123', accessState: 'verified', emailVerifiedAt: new Date(), privacyPolicyVersionAccepted: '2026-12-30', roles: [] });
    const device = await Device.create({ userId: owner._id, name: 'Evidence device', type: 'laptop', health: 100, eolPrediction: '36+ months', ecoCoins: 50, status: 'good', performanceScore: 100, isRecycled: false });
    const partner = await Partner.create({ name: 'Approved recycler', status: 'approved', pointBudget: 50, credentialHash: hashCredential('partner-secret-1234567890'), approvedAt: new Date() });
    Object.assign(process.env, publicLaunchEnvironment(String(partner._id)));
    const report = await createOwnerReport({ deviceId: String(device._id), ownerId: String(owner._id), idempotencyKey: 'owner-report-123456' });
    expect(report.evidence.source).toBe('owner');
    expect(report.evidence.status).toBe('owner_reported');
    const reportReplay = await createOwnerReport({ deviceId: String(device._id), ownerId: String(owner._id), idempotencyKey: 'owner-report-123456' });
    expect(reportReplay.idempotent).toBe(true);
    const submitted = await submitPartnerEvidence({ partnerId: String(partner._id), deviceId: String(device._id), externalReference: 'handoff-2026-0001', metadata: { handoffMethod: 'dropoff' } });
    expect(submitted.evidence.source).toBe('partner');
    expect(submitted.evidence.status).toBe('under_review');
    await reviewPartnerEvidence({ evidenceId: String(submitted.evidence._id), reviewerId: String(owner._id), status: 'partner_confirmed', reason: 'Partner receipt reviewed' });
    const issued = await issuePartnerPoints({ evidenceId: String(submitted.evidence._id), reviewerId: String(owner._id), amount: 50 });
    expect(issued.amount).toBe(50);
    expect(await User.findById(owner._id).then(item => item?.publicEcoCoins)).toBe(50);
    const replay = await issuePartnerPoints({ evidenceId: String(submitted.evidence._id), reviewerId: String(owner._id), amount: 50 });
    expect(String(replay._id)).toBe(String(issued._id));
    expect(await Transaction.countDocuments({ evidenceId: submitted.evidence._id })).toBe(1);
  });

  it('requires reservation and future expiry before activating a funded offer', async () => {
    const operator = await User.create({ name: 'Catalog operator', email: 'catalog-foundation@example.test', password: 'securepassword123', accessState: 'verified', emailVerifiedAt: new Date(), roles: ['catalog_operator'], roleGrantSource: 'reviewed' });
    const partner = await Partner.create({ name: 'Fulfiller', status: 'approved', credentialHash: hashCredential('fulfillment-secret-123456'), approvedAt: new Date(), fulfillmentCapacity: 10 });
    Object.assign(process.env, publicLaunchEnvironment(String(partner._id)));
    const reward = await Reward.create({ title: 'Funded offer', description: 'Fulfilled offer', costInCoins: 25, category: 'other', isActive: false, lifecycleState: 'draft' });
    const fundingExpiry = new Date(Date.now() + 86_400_000);
    const offerExpiry = new Date(fundingExpiry.getTime() - 1000);
    const funding = await reserveOfferFunding({ rewardId: String(reward._id), partnerId: String(partner._id), kind: 'inventory', reservedAmount: 1, reservedValue: 0, reference: 'inventory-001', funderName: 'Fulfiller', expiresAt: fundingExpiry, actorId: String(operator._id) });
    expect(funding.status).toBe('reserved');
    const active = await activateFundedOffer({ rewardId: String(reward._id), actorId: String(operator._id), eligibilityTerms: 'Pilot participants only', supportRoute: 'support@example.test', refundPolicyVersion: 'refund-v1', expiresAt: offerExpiry });
    expect(active.lifecycleState).toBe('active');
    expect(active.fundingId).toBeTruthy();
  });

  it('atomically caps funded redemptions and creates one fulfillment per committed debit', async () => {
    const owner = await User.create({ name: 'Fulfillment owner', email: 'fulfillment-owner@example.test', password: 'securepassword123', accessState: 'verified', emailVerifiedAt: new Date(), privacyPolicyVersionAccepted: '2026-12-30', roles: [], publicEcoCoins: 100 });
    const operator = await User.create({ name: 'Catalog operator', email: 'fulfillment-operator@example.test', password: 'securepassword123', accessState: 'verified', emailVerifiedAt: new Date(), roles: ['catalog_operator'], roleGrantSource: 'reviewed' });
    const partner = await Partner.create({ name: 'Fulfiller', status: 'approved', credentialHash: hashCredential('fulfillment-secret-123456'), approvedAt: new Date(), pointBudget: 0, fulfillmentCapacity: 1 });
    Object.assign(process.env, publicLaunchEnvironment(String(partner._id)));
    const reward = await Reward.create({ title: 'One unit', description: 'One funded unit', costInCoins: 25, category: 'other', isActive: false, lifecycleState: 'draft' });
    await reserveOfferFunding({ rewardId: String(reward._id), partnerId: String(partner._id), kind: 'inventory', reservedAmount: 1, reservedValue: 0, reference: 'capacity-1', funderName: 'Partner', expiresAt: new Date(Date.now() + 86_400_000), actorId: String(operator._id) });
    await activateFundedOffer({ rewardId: String(reward._id), actorId: String(operator._id), eligibilityTerms: 'One item', supportRoute: 'support@example.test', refundPolicyVersion: 'refund-v1', expiresAt: new Date(Date.now() + 60_000) });
    const receipt = await redeemReward(String(reward._id), String(owner._id), 'funded-redemption-key-0001', 25);
    expect(await Fulfillment.countDocuments({ transactionId: receipt.transactionId })).toBe(1);
    expect((await Reward.findById(reward._id))?.lifecycleState).toBe('redeemed');
    expect((await OfferFunding.findOne({ rewardId: reward._id }))?.status).toBe('consumed');
  });

  it('handles partner fulfillment failure once and refunds with a compensating transaction', async () => {
    const owner = await User.create({ name: 'Refund owner', email: 'refund-owner@example.test', password: 'securepassword123', accessState: 'verified', emailVerifiedAt: new Date(), privacyPolicyVersionAccepted: '2026-12-30', roles: [], publicEcoCoins: 50 });
    const operator = await User.create({ name: 'Refund operator', email: 'refund-operator@example.test', password: 'securepassword123', accessState: 'verified', emailVerifiedAt: new Date(), roles: ['catalog_operator'], roleGrantSource: 'reviewed' });
    const credential = randomBytes(32).toString('base64url');
    const partner = await Partner.create({ name: 'Refund fulfiller', status: 'approved', credentialHash: hashCredential(credential), approvedAt: new Date(), pointBudget: 0, fulfillmentCapacity: 1 });
    Object.assign(process.env, publicLaunchEnvironment(String(partner._id)));
    const reward = await Reward.create({ title: 'Refunded unit', description: 'Failure path', costInCoins: 25, category: 'other', isActive: false, lifecycleState: 'draft' });
    await reserveOfferFunding({ rewardId: String(reward._id), partnerId: String(partner._id), kind: 'inventory', reservedAmount: 1, reservedValue: 0, reference: 'inventory-failure-1', funderName: partner.name, expiresAt: new Date(Date.now() + 60_000), actorId: String(operator._id) });
    await activateFundedOffer({ rewardId: String(reward._id), actorId: String(operator._id), eligibilityTerms: 'Pilot only', supportRoute: 'support@example.test', refundPolicyVersion: 'refund-v1', expiresAt: new Date(Date.now() + 30_000) });
    const debit = await redeemReward(String(reward._id), String(owner._id), 'refund-redemption-key-0001', 25);
    const partnerRequest = request('/api/partner/fulfillment', '', 'POST', { transactionId: debit.transactionId, status: 'failed', callbackNonce: 'fulfillment-callback-fail-0001', failureReason: 'Partner transport unavailable' });
    partnerRequest.headers.set('authorization', `Bearer ${credential}`);
    const failResponse = await fulfillmentCallback(partnerRequest);
    expect(failResponse.status).toBe(200);
    const token = randomBytes(32).toString('hex');
    await Session.create({ userId: operator._id, sessionVersion: operator.sessionVersion, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 60_000), mfaVerifiedAt: new Date() });
    const cookie = `eco_session=${token}`;
    const refundResponse = await refund(request('/api/admin/fulfillment/refund', cookie, 'POST', { fulfillmentId: String((await Fulfillment.findOne({ transactionId: debit.transactionId }))?._id), reason: 'Refund per policy' }));
    expect(refundResponse.status).toBe(200);
    expect(await User.findById(owner._id).then(item => item?.publicEcoCoins)).toBe(50);
    expect(await Transaction.countDocuments({ type: 'refund', compensatesTransactionId: debit.transactionId })).toBe(1);
  });

  it('reverses spent disputed points into debt and offsets it with later approved issuance', async () => {
    const owner = await User.create({ name: 'Dispute owner', email: 'dispute-owner@example.test', password: 'securepassword123', accessState: 'verified', emailVerifiedAt: new Date(), privacyPolicyVersionAccepted: '2026-12-30', roles: [], publicEcoCoins: 0 });
    const partner = await Partner.create({ name: 'Dispute recycler', status: 'approved', pointBudget: 200, pointsIssued: 100, credentialHash: hashCredential('partner-secret-1234567890'), approvedAt: new Date() });
    Object.assign(process.env, publicLaunchEnvironment(String(partner._id)));
    const device = await Device.create({ userId: owner._id, name: 'Disputed handoff', type: 'laptop', health: 80, eolPrediction: '12 months', ecoCoins: 0, status: 'warning', performanceScore: 80, isRecycled: true, recycledAt: new Date() });
    await RecyclingEvidence.create({ deviceId: device._id, ownerId: owner._id, source: 'owner', status: 'owner_reported', policyVersion: EVIDENCE_POLICY_VERSION });
    const disputed = await RecyclingEvidence.create({ deviceId: device._id, ownerId: owner._id, source: 'partner', partnerId: partner._id, externalReference: 'dispute-handoff-001', status: 'partner_confirmed', policyVersion: EVIDENCE_POLICY_VERSION, settlementPolicyVersion: EVIDENCE_POLICY_VERSION, pointBudget: 100 });
    await Device.updateOne({ _id: device._id }, { $set: { publicValueEvidenceId: disputed._id } });
    await Transaction.create({ userId: owner._id, type: 'earn', amount: 100, description: 'Partner-confirmed recycling points', source: 'partner_evidence', evidenceId: disputed._id, settlementPolicyVersion: EVIDENCE_POLICY_VERSION });
    const balance = await User.findByIdAndUpdate(owner._id, { $set: { publicEcoCoins: 0 } });
    expect(balance).toBeTruthy();
    await openEvidenceDispute({ evidenceId: String(disputed._id), actorType: 'owner', actorId: String(owner._id), reason: 'Recycler record does not match my handoff' });
    await resolveEvidenceDispute({ evidenceId: String(disputed._id), reviewerId: String(owner._id), status: 'rejected', reason: 'Partner record rejected after review' });
    expect(await User.findById(owner._id).then(user => ({ debt: user?.publicPointsDebt, frozen: user?.publicValueFrozen }))).toEqual({ debt: 100, frozen: true });
    await expect(issuePartnerPoints({ evidenceId: String(disputed._id), reviewerId: String(owner._id), amount: 100 })).rejects.toThrow(/disputed or rejected|reversed after review/);
    const replacement = await RecyclingEvidence.create({ deviceId: device._id, ownerId: owner._id, source: 'partner', partnerId: partner._id, externalReference: 'dispute-handoff-002', status: 'partner_confirmed', policyVersion: EVIDENCE_POLICY_VERSION });
    await Device.updateOne({ _id: device._id }, { $set: { publicValueEvidenceId: null } });
    await issuePartnerPoints({ evidenceId: String(replacement._id), reviewerId: String(owner._id), amount: 100 });
    expect(await User.findById(owner._id).then(user => ({ balance: user?.publicEcoCoins, debt: user?.publicPointsDebt, frozen: user?.publicValueFrozen }))).toEqual({ balance: 0, debt: 0, frozen: false });
    expect(await Transaction.countDocuments({ source: 'evidence_dispute', compensatesTransactionId: { $exists: true } })).toBe(2);
    expect(await Transaction.findOne({ source: 'evidence_dispute', compensatesTransactionId: { $exists: true } }).then(item => item?.amount)).toBe(-100);
  });

  it('restores debt offset by a later issuance when that issuance is subsequently rejected', async () => {
    const owner = await User.create({ name: 'Reversal owner', email: 'reversal-owner@example.test', password: 'securepassword123', accessState: 'verified', emailVerifiedAt: new Date(), privacyPolicyVersionAccepted: '2026-12-30', roles: [], publicEcoCoins: 0 });
    const partner = await Partner.create({ name: 'Reversal recycler', status: 'approved', pointBudget: 300, pointsIssued: 100, credentialHash: hashCredential('partner-secret-1234567890'), approvedAt: new Date() });
    Object.assign(process.env, publicLaunchEnvironment(String(partner._id)));
    const operator = await User.create({ name: 'Reversal operator', email: 'reversal-operator@example.test', password: 'securepassword123', accessState: 'verified', emailVerifiedAt: new Date(), roles: ['retirement_operator'], roleGrantSource: 'reviewed' });
    const firstDevice = await Device.create({ userId: owner._id, name: 'First handoff', type: 'laptop', health: 80, eolPrediction: '12 months', ecoCoins: 0, status: 'warning', performanceScore: 80, isRecycled: true, recycledAt: new Date() });
    const secondDevice = await Device.create({ userId: owner._id, name: 'Second handoff', type: 'tablet', health: 80, eolPrediction: '12 months', ecoCoins: 0, status: 'warning', performanceScore: 80, isRecycled: true, recycledAt: new Date() });
    for (const device of [firstDevice, secondDevice]) await RecyclingEvidence.create({ deviceId: device._id, ownerId: owner._id, source: 'owner', status: 'owner_reported', policyVersion: EVIDENCE_POLICY_VERSION });
    const first = await RecyclingEvidence.create({ deviceId: firstDevice._id, ownerId: owner._id, source: 'partner', partnerId: partner._id, externalReference: 'reversal-handoff-001', status: 'partner_confirmed', policyVersion: EVIDENCE_POLICY_VERSION });
    await Device.updateOne({ _id: firstDevice._id }, { $set: { publicValueEvidenceId: first._id } });
    await Transaction.create({ userId: owner._id, type: 'earn', amount: 100, description: 'First issuance', source: 'partner_evidence', evidenceId: first._id });
    await openEvidenceDispute({ evidenceId: String(first._id), actorType: 'owner', actorId: String(owner._id), reason: 'First partner record is incorrect' });
    await resolveEvidenceDispute({ evidenceId: String(first._id), reviewerId: String(operator._id), status: 'rejected', reason: 'First record rejected' });
    const second = await RecyclingEvidence.create({ deviceId: secondDevice._id, ownerId: owner._id, source: 'partner', partnerId: partner._id, externalReference: 'reversal-handoff-002', status: 'partner_confirmed', policyVersion: EVIDENCE_POLICY_VERSION });
    await issuePartnerPoints({ evidenceId: String(second._id), reviewerId: String(operator._id), amount: 60 });
    expect(await User.findById(owner._id).then(user => ({ debt: user?.publicPointsDebt, balance: user?.publicEcoCoins }))).toEqual({ debt: 40, balance: 0 });
    await openEvidenceDispute({ evidenceId: String(second._id), actorType: 'owner', actorId: String(owner._id), reason: 'Second partner record is incorrect' });
    await resolveEvidenceDispute({ evidenceId: String(second._id), reviewerId: String(operator._id), status: 'rejected', reason: 'Second record rejected' });
    expect(await User.findById(owner._id).then(user => ({ debt: user?.publicPointsDebt, balance: user?.publicEcoCoins, frozen: user?.publicValueFrozen }))).toEqual({ debt: 100, balance: 0, frozen: true });
    const secondIssuance = await Transaction.findOne({ evidenceId: second._id, source: 'partner_evidence', type: 'earn' });
    const offset = await Transaction.findOne({ source: 'evidence_dispute', compensationKind: 'offset', compensatesTransactionId: secondIssuance?._id });
    const reinstatement = await Transaction.findOne({ source: 'evidence_dispute', compensationKind: 'reinstatement', compensatesTransactionId: offset?._id });
    expect(reinstatement).toMatchObject({ userId: owner._id, evidenceId: second._id, amount: 60, compensatesTransactionId: offset?._id });
    const earnings = await Transaction.aggregate([
      { $match: { userId: owner._id, $or: [{ source: 'partner_evidence', type: 'earn' }, { source: 'evidence_dispute', type: 'adjustment' }] } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);
    expect(earnings[0]?.total).toBe(0);
  });

  it('dry-runs and idempotently backfills reinstatements for already rejected offset evidence', async () => {
    const owner = await User.create({ name: 'Historical reversal owner', email: 'historical-reversal-owner@example.test', password: 'securepassword123', accessState: 'verified', emailVerifiedAt: new Date(), roles: [], publicEcoCoins: 0, publicPointsDebt: 100, publicValueFrozen: true });
    const partner = await Partner.create({ name: 'Historical recycler', status: 'approved', pointBudget: 100, pointsIssued: 60, credentialHash: hashCredential('partner-secret-1234567890'), approvedAt: new Date() });
    const device = await Device.create({ userId: owner._id, name: 'Historical handoff', type: 'laptop', health: 80, eolPrediction: '12 months', ecoCoins: 0, status: 'warning', performanceScore: 80, isRecycled: true, recycledAt: new Date() });
    const evidence = await RecyclingEvidence.create({ deviceId: device._id, ownerId: owner._id, source: 'partner', partnerId: partner._id, externalReference: 'historical-offset-001', status: 'rejected', policyVersion: EVIDENCE_POLICY_VERSION, pointBudget: 60 });
    const [issued] = await Transaction.create([{ userId: owner._id, type: 'earn', amount: 60, description: 'Historical partner issuance', source: 'partner_evidence', evidenceId: evidence._id }]);
    const [offset] = await Transaction.create([{ userId: owner._id, type: 'adjustment', amount: -60, description: 'Historical debt offset', source: 'evidence_dispute', evidenceId: evidence._id, compensatesTransactionId: issued._id, compensationKind: 'offset', status: 'settled' }]);
    const [reversal] = await Transaction.create([{ userId: owner._id, type: 'adjustment', amount: -60, description: 'Historical dispute reversal', source: 'evidence_dispute', evidenceId: evidence._id, compensatesTransactionId: issued._id, compensationKind: 'reversal', status: 'settled' }]);

    const client = mongoose.connection.getClient();
    const database = mongoose.connection.db!;
    await Transaction.updateOne({ _id: reversal._id }, { $set: { userId: new mongoose.Types.ObjectId() } });
    await expect(repairRejectedEvidenceOffsets(client, database)).rejects.toThrow(/does not match its owner/);
    await Transaction.updateOne({ _id: reversal._id }, { $set: { userId: owner._id } });
    const dryRun = await repairRejectedEvidenceOffsets(client, database);
    expect(dryRun).toMatchObject({ rejectedEvidenceScanned: 1, issuedEvidenceFound: 1, offsetTransactionsFound: 1, missingReinstatements: 1, reinstatementsCreated: 0 });
    expect(await Transaction.exists({ compensationKind: 'reinstatement', compensatesTransactionId: offset._id })).toBeNull();

    const applied = await repairRejectedEvidenceOffsets(client, database, { apply: true });
    expect(applied).toMatchObject({ missingReinstatements: 1, reinstatementsCreated: 1 });
    const repeated = await repairRejectedEvidenceOffsets(client, database, { apply: true });
    expect(repeated).toMatchObject({ missingReinstatements: 0, reinstatementsCreated: 0 });
    const reinstatement = await Transaction.findOne({ compensationKind: 'reinstatement', compensatesTransactionId: offset._id });
    expect(reinstatement).toMatchObject({ userId: owner._id, evidenceId: evidence._id, amount: 60 });
    const earnings = await Transaction.aggregate([
      { $match: { userId: owner._id, $or: [{ source: 'partner_evidence', type: 'earn' }, { source: 'evidence_dispute', type: 'adjustment' }] } },
      { $group: { _id: null, total: { $sum: '$amount' } } },
    ]);
    expect(earnings[0]?.total).toBe(0);
    expect(await User.findById(owner._id).then(user => ({ debt: user?.publicPointsDebt, balance: user?.publicEcoCoins }))).toEqual({ debt: 100, balance: 0 });
  });

  it('exports owner-scoped data and anonymizes identity while retaining records', async () => {
    const owner = await User.create({ name: 'Privacy owner', email: 'privacy-owner@example.test', password: 'securepassword123', accessState: 'verified', emailVerifiedAt: new Date(), roles: [] });
    const device = await Device.create({ userId: owner._id, name: 'Private device', type: 'tablet', health: 100, eolPrediction: '36+ months', ecoCoins: 10, status: 'good', performanceScore: 100, isRecycled: false });
    await Transaction.create({ userId: owner._id, type: 'earn', amount: 10, description: 'Retained earning', deviceId: device._id });
    const exported = await exportOwnerData(String(owner._id));
    expect(exported.account.email).toBe(owner.email);
    expect(exported.devices).toHaveLength(1);
    const request = await requestDeletion(String(owner._id));
    expect(request.status).toBe('requested');
    await completeDeletion(String(request._id), String(owner._id), 'Ledger and audit retention required');
    const deleted = await User.findById(owner._id);
    expect(deleted).toMatchObject({ accessState: 'deleted', name: 'Deleted account' });
    expect(await Transaction.countDocuments({ userId: owner._id })).toBe(1);
  });
});
