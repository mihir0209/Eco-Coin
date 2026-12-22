import crypto from 'crypto';
import mongoose from 'mongoose';
import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import { issueSession } from '@/lib/auth';
import { recycleDevice } from '@/lib/settlement';
import User from '@/models/User';
import Device from '@/models/Device';
import DeviceCode from '@/models/DeviceCode';
import Transaction from '@/models/Transaction';
import Notification from '@/models/Notification';
import Reward from '@/models/Reward';
import AuditLedger from '@/models/AuditLedger';
import AuditHead from '@/models/AuditHead';
import SyncBatch from '@/models/SyncBatch';
import { generateDeviceSecret, signSyncEnvelope, SyncEnvelope, SyncEvent } from '@/lib/device_auth';

export async function initializeSettlementFixtures() {
  await connectDB();
  await Promise.all([User.init(), Device.init(), DeviceCode.init(), Transaction.init(), Notification.init(),
    Reward.init(), AuditLedger.init(), AuditHead.init(), SyncBatch.init()]);
}

export async function clearSettlementFixtures() {
  // The trusted test setup selects an independent disposable replica set per worker.
  await Promise.all([User.deleteMany({}), Device.deleteMany({}), DeviceCode.deleteMany({}),
    Transaction.deleteMany({}), Notification.deleteMany({}), Reward.deleteMany({}),
    AuditLedger.deleteMany({}), AuditHead.deleteMany({}), SyncBatch.deleteMany({})]);
}

export async function createOwner(balance = 100, isAdmin = false) {
  return User.create({ name: 'Settlement fixture', email: `${crypto.randomUUID()}@example.test`,
    password: 'password123', totalEcoCoins: balance, isAdmin });
}

export async function createDevice(userId: string, rotated = true) {
  const secretKey = generateDeviceSecret();
  const device = await Device.create({ userId, name: 'Fixture tablet', type: 'tablet', health: 80,
    eolPrediction: '12 months', ecoCoins: 250, performanceScore: 80, isRecycled: false,
    secretKey, ...(rotated ? { keyProtocolVersion: 1, credentialRotatedAt: new Date() } : {}),
  });
  return Object.assign(device, { secretKey });
}

export function syncEnvelope(deviceId: string, events?: SyncEvent[]): SyncEnvelope {
  const now = Date.now();
  return { version: 1, deviceId, timestamp: now, nonce: crypto.randomUUID(),
    events: events ?? [{ type: 'telemetry', payload: { health: 60 }, timestamp: now, nonce: crypto.randomUUID() }] };
}

export function syncRequest(envelope: SyncEnvelope, secretKey: string) {
  return rawSyncRequest({ envelope, signature: signSyncEnvelope(envelope, secretKey) });
}

export function rawSyncRequest(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost:3000/api/sync', { method: 'POST',
    headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
}

export async function ownerRequest(userId: string, path: string) {
  const response = NextResponse.json({});
  await issueSession(await User.findById(userId).orFail(), response);
  const cookie = response.headers.get('set-cookie');
  if (!cookie) throw new Error('Session fixture did not receive a cookie');
  return new NextRequest(`http://localhost:3000${path}`, { headers: { cookie: cookie.split(';')[0] } });
}

export async function recycleInTransaction(deviceId: string, userId: string) {
  return mongoose.connection.transaction((session) => recycleDevice(deviceId, userId, session));
}
