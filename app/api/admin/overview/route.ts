import { NextResponse } from 'next/server';
import Reward from '@/models/Reward';
import { verifyLedgerIntegrity } from '@/lib/audit_ledger';
import { requireAnyRole } from '@/lib/auth';
import { apiRoute } from '@/lib/http';
import { isRewardCost } from '@/models/Reward';
import { rolesForUser } from '@/lib/access-policy';

export const GET = apiRoute('/api/admin/overview', async request => {
  const user = await requireAnyRole(request, ['catalog_operator', 'retirement_operator', 'ledger_auditor']);
  const roles = rolesForUser(user);
  const [activeOffers, inactiveOffers] = await Promise.all([
    roles.includes('catalog_operator') ? Reward.find({ isActive: true }).select('costInCoins').lean() : Promise.resolve([]),
    roles.includes('catalog_operator') ? Reward.find({ isActive: false }).select('costInCoins').lean() : Promise.resolve([]),
  ]);
  let integrity: { status: 'empty' | 'valid' | 'invalid' | 'unknown'; valid: boolean | null; verifiedCount: number | null; error?: string; brokenSequence?: number } | undefined;
  if (roles.includes('ledger_auditor')) {
    try {
      const ledger = await verifyLedgerIntegrity();
      const consistentHead = ledger.error?.startsWith('Audit head') !== true;
      integrity = { ...ledger, status: ledger.valid && consistentHead ? ledger.verifiedCount ? 'valid' : 'empty' : 'invalid', valid: ledger.valid && consistentHead };
    } catch {
      integrity = { status: 'unknown', valid: null, verifiedCount: null, error: 'Ledger integrity could not be checked. Retry before treating its status as known.' };
    }
  }
  return NextResponse.json({ success: true, data: {
    roles,
    ...(roles.includes('catalog_operator') ? { offers: { active: activeOffers.filter(offer => isRewardCost(offer.costInCoins)).length, inactive: inactiveOffers.filter(offer => isRewardCost(offer.costInCoins)).length } } : {}),
    ...(integrity ? { ledger: integrity } : {}),
  } }, { headers: { 'Cache-Control': 'no-store' } });
});
