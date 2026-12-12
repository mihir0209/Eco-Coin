import { NextRequest, NextResponse } from 'next/server';
import Reward from '@/models/Reward';
import { requireUser, requireAdmin } from '@/lib/auth';
import { ApiError, apiError, assertSameOrigin, objectId, parseBody, onlyFields } from '@/lib/http';
export async function GET(request: NextRequest) {
  try {
    await requireUser(request);
    const id = request.nextUrl.searchParams.get('id');
    if (id) {
      const reward = await Reward.findOne({ _id: objectId(id), isActive: true });
      if (!reward) throw new ApiError(404, 'Reward not found');
      return NextResponse.json({ success: true, data: reward });
    }
    return NextResponse.json({ success: true, data: await Reward.find({ isActive: true }).sort({ costInCoins: 1 }) });
  } catch (error) { return apiError(error); }
}
const fields = ['title', 'description', 'costInCoins', 'category', 'isActive', 'imageUrl'];
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    await requireAdmin(request);
    const body = await parseBody(request);
    onlyFields(body, fields);
    const reward = await Reward.create(body);
    return NextResponse.json({ success: true, data: reward }, { status: 201 });
  } catch (error) { return apiError(error); }
}
export async function PUT(request: NextRequest) {
  try {
    assertSameOrigin(request);
    await requireAdmin(request);
    const body = await parseBody(request);
    onlyFields(body, ['id', ...fields]);
    const { id, ...update } = body;
    const reward = await Reward.findByIdAndUpdate(objectId(id), { $set: update }, { new: true, runValidators: true });
    if (!reward) throw new ApiError(404, 'Reward not found');
    return NextResponse.json({ success: true, data: reward });
  } catch (error) { return apiError(error); }
}
export async function DELETE(request: NextRequest) {
  try {
    assertSameOrigin(request);
    await requireAdmin(request);
    const reward = await Reward.findByIdAndUpdate(objectId(request.nextUrl.searchParams.get('id')), { $set: { isActive: false } }, { new: true });
    if (!reward) throw new ApiError(404, 'Reward not found');
    return NextResponse.json({ success: true, data: {} });
  } catch (error) { return apiError(error); }
}
