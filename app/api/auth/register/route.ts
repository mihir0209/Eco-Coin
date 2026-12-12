import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import User from '@/models/User';
import { issueSession, publicUser } from '@/lib/auth';
import { ApiError, apiError, assertSameOrigin, parseBody, text, onlyFields } from '@/lib/http';
export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const body = await parseBody(request);
    onlyFields(body, ['name', 'email', 'password']);
    const name = text(body.name, 'Name');
    const email = text(body.email, 'Email').toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ApiError(400, 'Invalid email');
    if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 1024) throw new ApiError(400, 'Password must be 8 to 1024 characters');
    await connectDB();
    if (await User.exists({ email })) throw new ApiError(400, 'User with this email already exists');
    const user = await User.create({ name, email, password: body.password });
    const response = NextResponse.json({ success: true, data: publicUser(user), message: 'Account created successfully!' }, { status: 201 });
    await issueSession(String(user._id), response);
    return response;
  } catch (error) { return apiError(error); }
}
