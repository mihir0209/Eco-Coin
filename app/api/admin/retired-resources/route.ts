import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth';
import { apiRoute } from '@/lib/http';
import { RETIRED_RESOURCES, retiredCollection } from '@/lib/retirement';

export const GET = apiRoute('/api/admin/retired-resources', async request => {
  await requireAdmin(request);
  const resources = await Promise.all(RETIRED_RESOURCES.map(async resource => ({
    resource,
    historicalRecords: await retiredCollection(resource).countDocuments(),
  })));
  return NextResponse.json({ success: true, data: resources }, { headers: { 'Cache-Control': 'no-store' } });
});
