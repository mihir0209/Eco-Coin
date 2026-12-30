import { NextResponse } from 'next/server';
import User from '@/models/User';
import { publicUser, requireOwner } from '@/lib/auth';
import { ApiError, apiRoute, assertSameOrigin, parseBody, text, onlyFields } from '@/lib/http';

export const GET = apiRoute('/api/users', async request => {
  const user = await requireOwner(request);
  const id = request.nextUrl.searchParams.get('id');
  const email = request.nextUrl.searchParams.get('email');
  if ((id && id !== String(user._id)) || (email && email.toLowerCase() !== user.email)) throw new ApiError(403, 'Owner access required');
  return NextResponse.json({ success: true, data: publicUser(user) });
});

export const PUT = apiRoute('/api/users', async request => {
  assertSameOrigin(request);
  const user = await requireOwner(request);
  const body = await parseBody(request);
  onlyFields(body, ['name', 'avatar']);
  const update: { name?: string; avatar?: string } = {};
  if (body.name !== undefined) update.name = text(body.name, 'Name');
  if (body.avatar !== undefined) {
    if (typeof body.avatar !== 'string' || body.avatar.length > 2048 || (body.avatar !== '' && !/^https?:\/\//.test(body.avatar))) throw new ApiError(400, 'Invalid avatar URL');
    update.avatar = body.avatar;
  }
  const updated = await User.findByIdAndUpdate(user._id, { $set: update }, { returnDocument: 'after', runValidators: true })
    .select('+recoveryCodeHash')
    .orFail(() => new ApiError(401, 'Authentication required'));
  return NextResponse.json({ success: true, data: publicUser(updated) });
});

const unsupported = apiRoute('/api/users', async request => {
  assertSameOrigin(request);
  await requireOwner(request);
  throw new ApiError(405, 'Use registration or profile endpoints; account deletion is unavailable');
});
export { unsupported as POST, unsupported as DELETE };
