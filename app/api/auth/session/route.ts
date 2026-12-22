import { NextResponse } from 'next/server';
import { requireUser, publicUser } from '@/lib/auth';
import { apiRoute } from '@/lib/http';

export const GET = apiRoute('/api/auth/session', async request => {
  return NextResponse.json({ success: true, data: publicUser(await requireUser(request)) }, { headers: { 'Cache-Control': 'no-store' } });
});
