import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import crypto from 'crypto';
import { redeemReward } from '@/lib/settlement';
import { disconnectDB } from '@/lib/mongodb';
import Reward from '@/models/Reward';
import User from '@/models/User';
import Transaction from '@/models/Transaction';
import { initializeSettlementFixtures, clearSettlementFixtures, createOwner } from '../device-settlement-fixtures';

const signingSecret = crypto.randomBytes(32).toString('hex');
function createReward(costInCoins = 60) {
  return Reward.create({ title: 'Tree certificate', description: 'A fixture reward', category: 'environmental', costInCoins, isActive: true });
}

describe('Atomic redemption and user-scoped retry receipts', () => {
  beforeAll(async () => { vi.stubEnv('ATTESTATION_SECRET', signingSecret); await initializeSettlementFixtures(); });
  beforeEach(async () => {
    vi.stubEnv('ECOCOIN_ACCESS_MODE', 'private_evaluation');
    vi.stubEnv('ECOCOIN_PUBLIC_VALUE_ISSUANCE', 'disabled');
    vi.stubEnv('ECOCOIN_FUNDED_FULFILLMENT', 'disabled');
    vi.stubEnv('ECOCOIN_PUBLIC_LAUNCH_APPROVAL', '');
    vi.stubEnv('ECOCOIN_PUBLIC_LAUNCH_EVIDENCE', '');
    vi.stubEnv('ECOCOIN_TEST_LAUNCH_APPROVAL_PUBLIC_KEY', '');
    await clearSettlementFixtures();
  });
  afterAll(async () => { await clearSettlementFixtures(); await disconnectDB(); vi.unstubAllEnvs(); });

  it('allows only one concurrent redemption when the balance covers one reward', async () => {
    const owner = await createOwner(100);
    const reward = await createReward(100);
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => redeemReward(String(reward._id), String(owner._id), crypto.randomUUID())));
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    for (const result of results) if (result.status === 'rejected') expect(result.reason).toMatchObject({ status: 400 });
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 0 });
    expect(await Transaction.countDocuments({ userId: owner._id, type: 'redeem' })).toBe(1);
  });

  it('concurrent retries charge once and return the original receipt and balance snapshot', async () => {
    const owner = await createOwner(200);
    const reward = await createReward();
    const key = crypto.randomUUID();
    const results = await Promise.all(Array.from({ length: 4 }, () => redeemReward(String(reward._id), String(owner._id), key)));
    expect(results.filter((result) => !result.idempotent)).toHaveLength(1);
    for (const result of results) expect(result).toMatchObject({ transactionId: results[0].transactionId, receiptHash: results[0].receiptHash, newBalance: 140, coinsDeducted: 60 });
    await redeemReward(String(reward._id), String(owner._id), crypto.randomUUID());
    await Reward.updateOne({ _id: reward._id }, { $set: { title: 'Changed catalog', isActive: false, costInCoins: 150 } });
    const retry = await redeemReward(String(reward._id), String(owner._id), key);
    vi.stubEnv('ATTESTATION_SECRET', '');
    try {
      const retryWithoutSigning = await redeemReward(String(reward._id), String(owner._id), key);
      expect(retryWithoutSigning).toMatchObject({ receiptHash: results[0].receiptHash, newBalance: 140, idempotent: true });
    } finally { vi.stubEnv('ATTESTATION_SECRET', signingSecret); }
    expect(retry).toMatchObject({ newBalance: 140, coinsDeducted: 60, receiptHash: results[0].receiptHash, idempotent: true });
    expect(retry.reward).toMatchObject({ title: 'Tree certificate', costInCoins: 60 });
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 80 });
    expect(await Transaction.countDocuments({ userId: owner._id })).toBe(2);
  });

  it('scopes keys to users and rejects reuse for another reward without charging either user twice', async () => {
    const first = await createOwner(200);
    const second = await createOwner(200);
    const reward = await createReward();
    const otherReward = await createReward(20);
    const key = crypto.randomUUID();
    const a = await redeemReward(String(reward._id), String(first._id), key);
    const b = await redeemReward(String(reward._id), String(second._id), key);
    expect(a.transactionId).not.toBe(b.transactionId);
    await expect(redeemReward(String(otherReward._id), String(first._id), key)).rejects.toMatchObject({ status: 409 });
    expect(await User.findById(first._id)).toMatchObject({ totalEcoCoins: 140 });
    expect(await User.findById(second._id)).toMatchObject({ totalEcoCoins: 140 });
    expect(await Transaction.countDocuments({ idempotencyKey: key })).toBe(2);
  });

  it('rolls back the debit when receipt persistence fails', async () => {
    const owner = await createOwner(200);
    const reward = await createReward();
    const failure = vi.spyOn(Transaction, 'create').mockRejectedValueOnce(new Error('Receipt storage failed'));
    try {
      await expect(redeemReward(String(reward._id), String(owner._id), crypto.randomUUID())).rejects.toThrow('Receipt storage failed');
    } finally { failure.mockRestore(); }
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 200 });
    expect(await Transaction.countDocuments()).toBe(0);
  });

  it('rejects inactive rewards, missing keys and missing signing configuration before debit', async () => {
    const owner = await createOwner(200);
    const reward = await createReward();
    await Reward.updateOne({ _id: reward._id }, { $set: { isActive: false } });
    await expect(redeemReward(String(reward._id), String(owner._id), crypto.randomUUID())).rejects.toMatchObject({ status: 400 });
    await expect(redeemReward(String(reward._id), String(owner._id), '')).rejects.toMatchObject({ status: 400 });
    vi.stubEnv('ATTESTATION_SECRET', '');
    try {
      await expect(redeemReward(String(reward._id), String(owner._id), crypto.randomUUID())).rejects.toMatchObject({ status: 503 });
    } finally { vi.stubEnv('ATTESTATION_SECRET', signingSecret); }
    expect(await User.findById(owner._id)).toMatchObject({ totalEcoCoins: 200 });
  });

  it('authenticates the receipt transaction, user, reward, amount, resulting balance, time and retry key', async () => {
    const owner = await createOwner(100);
    const reward = await createReward(40);
    const key = crypto.randomUUID();
    const result = await redeemReward(String(reward._id), String(owner._id), key);
    const expected = crypto.createHmac('sha256', signingSecret).update(JSON.stringify([
      'eco-coin-redemption-v1', result.transactionId, String(owner._id), String(reward._id), 40, 60, result.settledAt, key,
    ])).digest('hex');
    expect(result.receiptHash).toBe(expected);
    expect(await Transaction.findById(result.transactionId)).toMatchObject({ amount: -40, status: 'settled', receiptHash: expected });
  });
});
