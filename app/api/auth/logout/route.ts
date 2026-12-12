import { NextRequest, NextResponse } from 'next/server';
import { revokeSession } from '@/lib/auth';
import { apiError, assertSameOrigin } from '@/lib/http';
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const response = NextResponse.json({ success: true, data: {} });
    await revokeSession(request, response);
    return response;
  } catch (error) { return apiError(error); }
}
