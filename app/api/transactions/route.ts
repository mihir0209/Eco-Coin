import { NextRequest, NextResponse } from 'next/server';
import Transaction from '@/models/Transaction';
import '@/models/Device';
import '@/models/Reward';
import { requireUser, assertOwnerQuery } from '@/lib/auth';
import { ApiError, apiError, assertSameOrigin } from '@/lib/http';
export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    assertOwnerQuery(request, user);
    const type = request.nextUrl.searchParams.get('type');
    const query = { userId: user._id, ...(type ? { type } : {}) };
    const transactions = await Transaction.find(query).sort({ timestamp: -1 }).limit(100).populate('deviceId', 'name type').populate('rewardId', 'title');
    return NextResponse.json({ success: true, data: transactions });
  } catch (error) { return apiError(error); }
}
export async function POST(request: NextRequest) {
  try { assertSameOrigin(request); await requireUser(request); throw new ApiError(405, 'Transactions may only be created by settlement'); }
  catch (error) { return apiError(error); }
}
