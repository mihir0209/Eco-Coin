import { NextResponse } from 'next/server';
import { requireRole } from '@/lib/auth';
import { apiRoute } from '@/lib/http';
import { RETIRED_RESOURCES, retiredCollection } from '@/lib/retirement';

export const GET = apiRoute('/api/admin/retired-resources', async request => {
  await requireRole(request, 'retirement_operator');
  const resources = await Promise.all(RETIRED_RESOURCES.map(async resource => ({
    resource,
    historicalRecords: await retiredCollection(resource).countDocuments(),
  })));
  return NextResponse.json({ success: true, data: resources }, { headers: { 'Cache-Control': 'no-store' } });
});
