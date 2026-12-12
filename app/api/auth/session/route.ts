import { NextRequest, NextResponse } from 'next/server';
import { requireUser, publicUser } from '@/lib/auth';
import { apiError } from '@/lib/http';
export async function GET(request: NextRequest) {
  try { return NextResponse.json({ success: true, data: publicUser(await requireUser(request)) }, { headers: { 'Cache-Control': 'no-store' } }); }
  catch (error) { return apiError(error); }
}
