import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import User from '@/models/User';
import { issueSession, publicUser, verifyUserPassword } from '@/lib/auth';
import { ApiError, apiError, assertSameOrigin, parseBody, text, onlyFields } from '@/lib/http';
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const body = await parseBody(request);
    onlyFields(body, ['email', 'password']);
    const email = text(body.email, 'Email').toLowerCase();
    if (typeof body.password !== 'string' || !body.password || body.password.length > 1024) throw new ApiError(400, 'Password is required');
    await connectDB();
    const user = await User.findOne({ email }).select('+password +passwordHash');
    if (!user || !await verifyUserPassword(user, body.password)) throw new ApiError(401, 'Invalid email or password');
    const response = NextResponse.json({ success: true, data: publicUser(user), message: 'Login successful!' });
    await issueSession(String(user._id), response);
    return response;
  } catch (error) { return apiError(error); }
}
