import { NextRequest, NextResponse } from 'next/server';
import { publicDevice, requireUser } from '@/lib/auth';
import { registerDevice } from '@/lib/settlement';
import { ApiError, apiError, assertSameOrigin, parseBody, onlyFields } from '@/lib/http';
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const user = await requireUser(request);
    const body = await parseBody(request);
    onlyFields(body, ['code']);
    if (typeof body.code !== 'string' || !/^[A-Z0-9]{8}-[0-9]{4}$/i.test(body.code)) throw new ApiError(400, 'Invalid code format');
    const result = await registerDevice(body.code.toUpperCase(), String(user._id));
    return NextResponse.json({ success: true, data: { ...result, device: publicDevice(result.device) } });
  } catch (error) { return apiError(error); }
}
