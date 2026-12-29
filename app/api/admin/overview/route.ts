import { NextResponse } from 'next/server';
import Reward from '@/models/Reward';
import { verifyLedgerIntegrity } from '@/lib/audit_ledger';
import { requireAdmin } from '@/lib/auth';
import { apiRoute } from '@/lib/http';
import { isRewardCost } from '@/models/Reward';

export const GET = apiRoute('/api/admin/overview', async request => {
  await requireAdmin(request);
  const [activeOffers, inactiveOffers] = await Promise.all([
    Reward.find({ isActive: true }).select('costInCoins').lean(),
    Reward.find({ isActive: false }).select('costInCoins').lean(),
  ]);
  let integrity: { status: 'empty' | 'valid' | 'invalid' | 'unknown'; valid: boolean | null; verifiedCount: number | null; error?: string; brokenSequence?: number };
  try {
    const ledger = await verifyLedgerIntegrity();
    const consistentHead = ledger.error?.startsWith('Audit head') !== true;
    integrity = { ...ledger, status: ledger.valid && consistentHead ? ledger.verifiedCount ? 'valid' : 'empty' : 'invalid', valid: ledger.valid && consistentHead };
  } catch {
    integrity = { status: 'unknown', valid: null, verifiedCount: null, error: 'Ledger integrity could not be checked. Retry before treating its status as known.' };
  }
  return NextResponse.json({ success: true, data: {
    offers: { active: activeOffers.filter(offer => isRewardCost(offer.costInCoins)).length, inactive: inactiveOffers.filter(offer => isRewardCost(offer.costInCoins)).length },
    ledger: integrity,
  } }, { headers: { 'Cache-Control': 'no-store' } });
});
