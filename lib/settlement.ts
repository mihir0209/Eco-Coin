import crypto from 'crypto';
import mongoose, { ClientSession } from 'mongoose';
import connectDB from '@/lib/mongodb';
import { ApiError, objectId } from '@/lib/http';
import Device, { isDeviceCredit, type IDevice } from '@/models/Device';
import DeviceCode, { isDeviceCodeCredit } from '@/models/DeviceCode';
import User from '@/models/User';
import Reward, { isRewardCost } from '@/models/Reward';
import Transaction, { ITransaction } from '@/models/Transaction';
import Notification from '@/models/Notification';
import { evaluationSettlementsEnabled, ownerAccountQuery } from '@/lib/access-policy';

interface RedemptionResult {
  transactionId: string; reward: unknown; coinsDeducted: number; newBalance: number;
  receiptHash: string; settledAt: string; idempotent: boolean;
}

export async function registerDevice(code: string, userId: string): Promise<{
  device: IDevice; coinsAwarded: number; newBalance: number;
}> {
  if (!evaluationSettlementsEnabled()) throw new ApiError(403, 'Value-bearing device flows are unavailable until their partner-evidence gate is implemented');
  objectId(userId);
  if (typeof code !== 'string' || !/^[A-Z0-9]{8}-[0-9]{4}$/i.test(code)) throw new ApiError(400, 'Invalid device code format');
  await connectDB();
  await Promise.all([DeviceCode.init(), Device.init(), User.init(), Transaction.init()]);
  return mongoose.connection.transaction(async (session) => {
    const claim = await DeviceCode.findOneAndUpdate(
      { code: code.toUpperCase(), isRegistered: false },
      { $set: { isRegistered: true, registeredBy: userId, registeredAt: new Date() } }, { returnDocument: 'after', session }
    );
    if (!claim) {
      const exists = await DeviceCode.exists({ code: code.toUpperCase() }).session(session);
      throw new ApiError(exists ? 409 : 404, exists ? 'Device code already registered' : 'Device code not found');
    }
    const coinsAwarded = claim.ecoCoinsValue;
    if (!isDeviceCodeCredit(coinsAwarded)) throw new ApiError(400, 'Invalid device code credit');
    const user = await User.findOneAndUpdate({ _id: userId, ...ownerAccountQuery() }, {
      $inc: { totalEcoCoins: coinsAwarded, devicesOwned: 1 },
    }, { returnDocument: 'after', session });
    if (!user) throw new ApiError(403, 'Account is not eligible for value-bearing activity');
    const [device] = await Device.create([{
      userId, name: `${claim.brand} ${claim.deviceModel}`, type: claim.deviceType,
      health: 100, eolPrediction: '36+ months', ecoCoins: coinsAwarded,
      status: 'good', performanceScore: 100, isRecycled: false,
      ...(!['monitor', 'desktop'].includes(claim.deviceType) ? { batteryHealth: 100 } : {}),
    }], { session });
    await Transaction.create([{
      userId, type: 'earn', amount: coinsAwarded,
      description: `Registered new device: ${device.name}`, deviceId: device._id,
    }], { session });
    return { device, coinsAwarded, newBalance: user.totalEcoCoins };
  });
}

export async function recycleDevice(deviceId: string, userId: string, session: ClientSession): Promise<{
  device: IDevice; coinsAwarded: number; newBalance: number; co2Saved: number;
}> {
  if (!evaluationSettlementsEnabled()) throw new ApiError(403, 'Value-bearing device flows are unavailable until their partner-evidence gate is implemented');
  objectId(deviceId);
  objectId(userId);
  if (!session.inTransaction()) throw new Error('Recycling requires an active MongoDB transaction');
  const device = await Device.findOneAndUpdate(
    { _id: deviceId, userId, isRecycled: false }, { $set: { isRecycled: true, recycledAt: new Date() } }, { returnDocument: 'after', session }
  );
  if (!device) {
    const owned = await Device.exists({ _id: deviceId, userId }).session(session);
    throw new ApiError(owned ? 409 : 404, owned ? 'Device already recycled' : 'Device not found');
  }
  const coinsAwarded = device.ecoCoins;
  if (!isDeviceCredit(coinsAwarded)) throw new ApiError(400, 'Invalid device recycling credit');
  const co2Saved = 0.5;
  const user = await User.findOneAndUpdate({ _id: userId, ...ownerAccountQuery() }, {
    $inc: { totalEcoCoins: coinsAwarded, devicesRecycled: 1, co2Saved },
  }, { returnDocument: 'after', session });
  if (!user) {
    const exists = await User.exists({ _id: userId }).session(session);
    throw new ApiError(exists ? 403 : 404, exists ? 'Account is not eligible for value-bearing activity' : 'Account not found');
  }
  await Transaction.create([{
    userId, type: 'recycle', amount: coinsAwarded, description: `Recycled ${device.name}`, deviceId,
  }], { session });
  await Notification.updateMany({ deviceId, userId, isRead: false }, { $set: { isRead: true } }, { session });
  return { device, coinsAwarded, newBalance: user.totalEcoCoins, co2Saved };
}

function priorRedemption(transaction: Pick<ITransaction, 'rewardId' | 'status' | 'settlementResult'>, rewardId: string): RedemptionResult {
  if (String(transaction.rewardId) !== rewardId) throw new ApiError(409, 'Idempotency key already belongs to a different reward');
  const result = transaction.settlementResult;
  if (transaction.status !== 'settled' || !result || typeof result.transactionId !== 'string' ||
      typeof result.coinsDeducted !== 'number' || typeof result.newBalance !== 'number' ||
      typeof result.receiptHash !== 'string' || typeof result.settledAt !== 'string') {
    throw new ApiError(409, 'Historical redemption requires reconciliation before retry');
  }
  return { transactionId: result.transactionId, reward: result.reward, coinsDeducted: result.coinsDeducted,
    newBalance: result.newBalance, receiptHash: result.receiptHash, settledAt: result.settledAt, idempotent: true };
}

export async function redeemReward(rewardId: string, userId: string, idempotencyKey: string, expectedCost?: unknown): Promise<RedemptionResult> {
  if (!evaluationSettlementsEnabled()) throw new ApiError(403, 'Offer redemption is unavailable until funded fulfillment is implemented');
  rewardId = objectId(rewardId).toLowerCase();
  userId = objectId(userId).toLowerCase();
  if (typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(idempotencyKey)) {
    throw new ApiError(400, 'A 16–128 character idempotency key is required');
  }
  await connectDB();
  await Promise.all([Transaction.init(), User.init(), Reward.init()]);
  try {
    return await mongoose.connection.transaction(async (session) => {
      const existing = await Transaction.findOne({ userId, type: 'redeem', idempotencyKey }).session(session);
      if (existing) return priorRedemption(existing, rewardId);
      // Older browser intents have no saved price. Explicit null only looks up a receipt.
      if (expectedCost === null) throw new ApiError(412, 'No receipt was found. Review the current price before redeeming.');
      if (expectedCost !== undefined && !isRewardCost(expectedCost)) throw new ApiError(400, 'Invalid expected price');
      const receiptSecret = process.env.ATTESTATION_SECRET;
      if (!receiptSecret || Buffer.byteLength(receiptSecret) < 32) throw new ApiError(503, 'Settlement signing is not configured');
      const reward = await Reward.findById(rewardId).session(session);
      if (!reward) throw new ApiError(404, 'Reward not found');
      if (!reward.isActive) throw new ApiError(400, 'This reward is no longer active');
      const cost = reward.costInCoins;
      if (!isRewardCost(cost)) throw new ApiError(400, 'Invalid reward cost');
      if (expectedCost !== undefined && expectedCost !== cost) throw new ApiError(412, 'The price changed. No points were deducted. Review the new price before redeeming.');
      const user = await User.findOneAndUpdate(
        { _id: userId, ...ownerAccountQuery(), totalEcoCoins: { $gte: cost } }, { $inc: { totalEcoCoins: -cost } }, { returnDocument: 'after', session }
      );
      if (!user) {
        const exists = await User.exists({ _id: userId, ...ownerAccountQuery() }).session(session);
        throw new ApiError(exists ? 400 : 403, exists ? 'Insufficient Eco-Coins' : 'Account is not eligible for value-bearing activity');
      }
      const settledAt = new Date();
      const transactionId = new mongoose.Types.ObjectId();
      const receiptHash = crypto.createHmac('sha256', receiptSecret)
        .update(JSON.stringify(['eco-coin-redemption-v1', String(transactionId), userId, rewardId, cost,
          user.totalEcoCoins, settledAt.toISOString(), idempotencyKey])).digest('hex');
      const result = { transactionId: String(transactionId), reward: reward.toObject(), coinsDeducted: cost,
        newBalance: user.totalEcoCoins, receiptHash, settledAt: settledAt.toISOString() };
      await Transaction.create([{
        _id: transactionId, userId, type: 'redeem', amount: -cost, description: `Redeemed: ${reward.title}`,
        rewardId, idempotencyKey, receiptHash, status: 'settled', timestamp: settledAt, settlementResult: result,
      }], { session });
      return { ...result, idempotent: false };
    });
  } catch (error) {
    // Only a collision on our scoped idempotency index can be an exact concurrent retry.
    if (!(error instanceof mongoose.mongo.MongoServerError) || error.code !== 11000 ||
        error.keyPattern?.userId !== 1 || error.keyPattern?.idempotencyKey !== 1) throw error;
    const existing = await Transaction.findOne({ userId, type: 'redeem', idempotencyKey });
    if (!existing) throw error;
    return priorRedemption(existing, rewardId);
  }
}
