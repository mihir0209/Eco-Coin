import { NextRequest, NextResponse } from 'next/server';
import User from '@/models/User';
import { publicUser, requireUser } from '@/lib/auth';
import { ApiError, apiError, assertSameOrigin, parseBody, text, onlyFields } from '@/lib/http';
export async function GET(request: NextRequest) {
  try {
    const user = await requireUser(request);
    const id = request.nextUrl.searchParams.get('id');
    const email = request.nextUrl.searchParams.get('email');
    if ((id && id !== String(user._id)) || (email && email.toLowerCase() !== user.email)) throw new ApiError(403, 'Owner access required');
    return NextResponse.json({ success: true, data: publicUser(user) });
  } catch (error) { return apiError(error); }
}
export async function PUT(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const user = await requireUser(request);
    const body = await parseBody(request);
    onlyFields(body, ['name', 'avatar']);
    const update: { name?: string; avatar?: string } = {};
    if (body.name !== undefined) update.name = text(body.name, 'Name');
    if (body.avatar !== undefined) {
      if (typeof body.avatar !== 'string' || body.avatar.length > 2048 || (body.avatar !== '' && !/^https?:\/\//.test(body.avatar))) throw new ApiError(400, 'Invalid avatar URL');
      update.avatar = body.avatar;
    }
    const updated = await User.findByIdAndUpdate(user._id, { $set: update }, { new: true, runValidators: true })
      .orFail(() => new ApiError(401, 'Authentication required'));
    return NextResponse.json({ success: true, data: publicUser(updated) });
  } catch (error) { return apiError(error); }
}
async function unsupported(request: NextRequest) {
  try { assertSameOrigin(request); await requireUser(request); throw new ApiError(405, 'Use registration or profile endpoints; account deletion is unavailable'); }
  catch (error) { return apiError(error); }
}
export { unsupported as POST, unsupported as DELETE };
