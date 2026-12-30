import { NextResponse } from 'next/server';
import { transactionPage } from '@/lib/history';
import { requireOwner, requireValueFlowOwner, assertOwnerQuery } from '@/lib/auth';
import { ApiError, apiRoute, assertSameOrigin } from '@/lib/http';

export const GET = apiRoute('/api/transactions', async request => {
  const user = await requireOwner(request);
  assertOwnerQuery(request, user);
  const params = request.nextUrl.searchParams;
  const page = await transactionPage(user._id, Number(params.get('limit') ?? 100), params.get('before'), params.get('type'));
  return NextResponse.json({ success: true, data: page.entries, hasMore: page.hasMore }, { headers: { 'Cache-Control': 'no-store' } });
});

export const POST = apiRoute('/api/transactions', async request => {
  assertSameOrigin(request);
  await requireValueFlowOwner(request);
  throw new ApiError(405, 'Transactions may only be created by settlement');
});
