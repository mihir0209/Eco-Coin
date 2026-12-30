import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import User from '@/models/User';
import Reward from '@/models/Reward';
import { GET as overview } from '@/app/api/admin/overview/route';
import { GET as retiredResources } from '@/app/api/admin/retired-resources/route';
import { request, sessionCookie, dummyPassword } from './helpers';

describe('Operator summary boundaries', () => {
  let adminCookie: string, ownerCookie: string;

  beforeAll(async () => {
    await connectDB();
    const admin = await User.create({ name: 'Operator summary fixture', email: 'operator-summary@example.test', password: dummyPassword, isAdmin: true });
    const owner = await User.create({ name: 'Owner summary fixture', email: 'owner-summary@example.test', password: dummyPassword });
    adminCookie = await sessionCookie(String(admin._id));
    ownerCookie = await sessionCookie(String(owner._id));
    await Reward.create([
      { title: 'Active evaluation', description: 'Not fulfilled', costInCoins: 20, isActive: true },
      { title: 'Inactive evaluation', description: 'Not fulfilled', costInCoins: 30, isActive: false },
    ]);
  });

  afterAll(async () => { await disconnectDB(); });

  it('limits the overview to offer counts and global ledger integrity', async () => {
    expect((await overview(request('/api/admin/overview'))).status).toBe(401);
    expect((await overview(request('/api/admin/overview', ownerCookie))).status).toBe(403);
    const response = await overview(request('/api/admin/overview', adminCookie));
    expect(response.status).toBe(200);
    const data = (await response.json()).data;
    expect(data.offers.active).toBe(1);
    expect(data.offers.inactive).toBe(1);
    expect(data.ledger.status).toBe('empty');
    expect(data).not.toHaveProperty('accounts');
    expect(data).not.toHaveProperty('owners');
    expect(data).not.toHaveProperty('devices');
    expect(data).not.toHaveProperty('histories');
  });

  it('requires the operator role for historical collection counts', async () => {
    expect((await retiredResources(request('/api/admin/retired-resources'))).status).toBe(401);
    expect((await retiredResources(request('/api/admin/retired-resources', ownerCookie))).status).toBe(403);
    const response = await retiredResources(request('/api/admin/retired-resources', adminCookie));
    expect(response.status).toBe(200);
    const rows = (await response.json()).data;
    expect(rows.find((item: { resource: string }) => item.resource === 'ProductPassport')).toHaveProperty('historicalRecords');
    expect(rows.every((item: Record<string, unknown>) => Object.keys(item).sort().join(',') === 'historicalRecords,resource')).toBe(true);
  });
});
