import { NextResponse } from 'next/server';
import Device from '@/models/Device';
import Transaction from '@/models/Transaction';
import { transactionPage } from '@/lib/history';
import { requireOwner, publicUser, publicDevice, assertOwnerQuery } from '@/lib/auth';
import { apiRoute } from '@/lib/http';
import { accessMode } from '@/lib/access-policy';

export const GET = apiRoute('/api/dashboard', async request => {
  const user = await requireOwner(request);
  assertOwnerQuery(request, user);
  const startOfMonth = new Date();
  startOfMonth.setDate(1);
  startOfMonth.setHours(0, 0, 0, 0);
  const startOfLastMonth = new Date(startOfMonth);
  startOfLastMonth.setMonth(startOfLastMonth.getMonth() - 1);
  const earningsSources = accessMode() === 'public_pilot'
    ? { $or: [{ source: 'partner_evidence', type: 'earn' }, { source: 'evidence_dispute', type: 'adjustment' }] }
    : { type: { $in: ['earn', 'recycle'] }, amount: { $gt: 0 } };
  const [devices, history, earnings] = await Promise.all([
    Device.find({ userId: user._id }).sort({ createdAt: -1 }),
    transactionPage(user._id, 10),
    Transaction.aggregate([
      { $match: { $and: [
        { userId: user._id }, earningsSources,
        { $or: [{ status: 'settled' }, { status: { $exists: false } }] },
        { description: { $not: /^Legacy disposition: / } },
      ] } },
      { $group: { _id: null, allTime: { $sum: '$amount' },
        thisMonth: { $sum: { $cond: [{ $gte: ['$timestamp', startOfMonth] }, '$amount', 0] } },
        lastMonth: { $sum: { $cond: [{ $and: [{ $gte: ['$timestamp', startOfLastMonth] }, { $lt: ['$timestamp', startOfMonth] }] }, '$amount', 0] } },
      } },
    ]),
  ]);
  return NextResponse.json({ success: true, data: {
    user: publicUser(user),
    devices: devices.filter(device => !device.isRecycled).map(publicDevice),
    recycledDevices: devices.filter(device => device.isRecycled).map(publicDevice),
    recentTransactions: history.entries, hasOlderTransactions: history.hasMore,
    earnings: { thisMonth: earnings[0]?.thisMonth || 0, lastMonth: earnings[0]?.lastMonth || 0, allTime: earnings[0]?.allTime || 0 },
  } }, { headers: { 'Cache-Control': 'no-store' } });
});
