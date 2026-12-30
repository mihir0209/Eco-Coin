import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import connectDB, { disconnectDB } from '@/lib/mongodb';
import User from '@/models/User';
import Reward from '@/models/Reward';
import { GET as overview } from '@/app/api/admin/overview/route';
import { GET as retiredResources } from '@/app/api/admin/retired-resources/route';
import { POST as retirementPost } from '@/app/api/admin/retirement/route';
import { GET as dashboard } from '@/app/api/dashboard/route';
import { GET as transactions } from '@/app/api/transactions/route';
import { GET as devices } from '@/app/api/devices/route';
import { GET as sync } from '@/app/api/sync/route';
import { POST as invitationPost } from '@/app/api/admin/invitations/route';
import { request, sessionCookie, dummyPassword } from './helpers';

describe('Operator summary boundaries', () => {
  let adminCookie: string, ownerCookie: string, catalogCookie: string, retirementCookie: string, auditorCookie: string, accessAdminCookie: string;

  beforeAll(async () => {
    await connectDB();
    const admin = await User.create({ name: 'Operator summary fixture', email: 'operator-summary@example.test', password: dummyPassword, isAdmin: true });
    const owner = await User.create({ name: 'Owner summary fixture', email: 'owner-summary@example.test', password: dummyPassword });
    const catalog = await User.create({ name: 'Catalog role fixture', email: 'catalog-summary@example.test', password: dummyPassword, roles: ['catalog_operator'], roleGrantSource: 'reviewed' });
    const retirement = await User.create({ name: 'Retirement role fixture', email: 'retirement-summary@example.test', password: dummyPassword, roles: ['retirement_operator'], roleGrantSource: 'reviewed' });
    const auditor = await User.create({ name: 'Ledger auditor fixture', email: 'auditor-summary@example.test', password: dummyPassword, roles: ['ledger_auditor'], roleGrantSource: 'reviewed' });
    const accessAdministrator = await User.create({ name: 'Access administrator fixture', email: 'access-summary@example.test', password: dummyPassword, roles: ['access_administrator'], roleGrantSource: 'reviewed', accessState: 'verified', emailVerifiedAt: new Date() });
    adminCookie = await sessionCookie(String(admin._id));
    ownerCookie = await sessionCookie(String(owner._id));
    catalogCookie = await sessionCookie(String(catalog._id));
    retirementCookie = await sessionCookie(String(retirement._id));
    auditorCookie = await sessionCookie(String(auditor._id));
    accessAdminCookie = await sessionCookie(String(accessAdministrator._id));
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

  it('keeps role projections isolated and prevents operators from reading personal histories', async () => {
    const catalogOverview = await (await overview(request('/api/admin/overview', catalogCookie))).json();
    expect(catalogOverview.data.roles).toEqual(['catalog_operator']);
    expect(catalogOverview.data).toHaveProperty('offers');
    expect(catalogOverview.data).not.toHaveProperty('ledger');

    const retirementOverview = await (await overview(request('/api/admin/overview', retirementCookie))).json();
    expect(retirementOverview.data.roles).toEqual(['retirement_operator']);
    expect(retirementOverview.data).not.toHaveProperty('offers');
    expect(retirementOverview.data).not.toHaveProperty('ledger');

    const auditorOverview = await (await overview(request('/api/admin/overview', auditorCookie))).json();
    expect(auditorOverview.data.roles).toEqual(['ledger_auditor']);
    expect(auditorOverview.data).not.toHaveProperty('offers');
    expect(auditorOverview.data).toHaveProperty('ledger');

    expect((await retiredResources(request('/api/admin/retired-resources', catalogCookie))).status).toBe(403);
    expect((await retiredResources(request('/api/admin/retired-resources', auditorCookie))).status).toBe(403);
    expect((await dashboard(request('/api/dashboard', adminCookie))).status).toBe(403);
    expect((await transactions(request('/api/transactions', adminCookie))).status).toBe(403);
    expect((await devices(request('/api/devices', adminCookie))).status).toBe(403);
    const disposition = { resource: 'HtlcEscrow', recordId: '000000000000000000000001', snapshotHash: 'a'.repeat(64), reason: 'review', evidence: 'evidence', payouts: [], password: dummyPassword };
    expect((await retirementPost(request('/api/admin/retirement', catalogCookie, 'POST', disposition))).status).toBe(403);
    expect((await retirementPost(request('/api/admin/retirement', auditorCookie, 'POST', disposition))).status).toBe(403);
  });

  it('keeps the auditor read-only and limits access administration to its own endpoint', async () => {
    expect((await sync(request('/api/sync', auditorCookie))).status).toBe(200);
    expect((await sync(request('/api/sync', catalogCookie))).status).toBe(403);
    expect((await sync(request('/api/sync', retirementCookie))).status).toBe(403);
    expect((await dashboard(request('/api/dashboard', accessAdminCookie))).status).toBe(403);
    expect((await invitationPost(request('/api/admin/invitations', catalogCookie, 'POST', { email: 'blocked-invite@example.test' }))).status).toBe(403);
    // The role check passes for the access administrator; delivery configuration is the next gate in test mode.
    expect((await invitationPost(request('/api/admin/invitations', accessAdminCookie, 'POST', { email: 'invite@example.test' }))).status).toBe(503);
  });
});
