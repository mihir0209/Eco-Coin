import { NextRequest, NextResponse } from 'next/server';
import Device from '@/models/Device';
import Transaction from '@/models/Transaction';
import { requireUser, publicUser, publicDevice, assertOwnerQuery } from '@/lib/auth';
import { apiError } from '@/lib/http';
export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    assertOwnerQuery(request, user);
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);
    const startOfLastMonth = new Date(startOfMonth);
    startOfLastMonth.setMonth(startOfLastMonth.getMonth() - 1);
    const [devices, recentTransactions, earnings] = await Promise.all([
      Device.find({ userId: user._id }).sort({ createdAt: -1 }),
      Transaction.find({ userId: user._id }).sort({ timestamp: -1 }).limit(10),
      Transaction.aggregate([
        { $match: { userId: user._id, type: { $in: ['earn', 'recycle'] } } },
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
      recentTransactions,
      earnings: { thisMonth: earnings[0]?.thisMonth || 0, lastMonth: earnings[0]?.lastMonth || 0, allTime: earnings[0]?.allTime || 0 },
    } });
  } catch (error) { return apiError(error); }
}
