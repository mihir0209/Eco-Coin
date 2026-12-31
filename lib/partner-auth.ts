import { createHash, timingSafeEqual } from 'node:crypto';
import { NextRequest } from 'next/server';
import connectDB from '@/lib/mongodb';
import Partner, { type IPartner } from '@/models/Partner';
import { ApiError } from '@/lib/http';

const hashCredential = (value: string) => createHash('sha256').update(value).digest('hex');

export async function requirePartner(request: NextRequest, options: { allowSuspended?: boolean } = {}): Promise<IPartner> {
  const header = request.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) throw new ApiError(401, 'Partner authentication required');
  const credential = header.slice(7).trim();
  if (!/^[A-Za-z0-9_-]{32,200}$/.test(credential)) throw new ApiError(401, 'Partner authentication required');
  await connectDB();
  const partner = await Partner.findOne({ status: options.allowSuspended ? { $in: ['approved', 'suspended'] } : 'approved', credentialHash: hashCredential(credential) }).select('+credentialHash');
  if (!partner) throw new ApiError(401, 'Partner authentication required');
  const actual = Buffer.from(hashCredential(credential));
  const expected = Buffer.from(partner.credentialHash);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw new ApiError(401, 'Partner authentication required');
  return partner;
}

export { hashCredential };
