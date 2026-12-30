import { afterEach, describe, expect, it } from 'vitest';
import { accountAccessState, accountCanUseValueFlows, accountIsBlocked, accessMode, rolesForUser } from '@/lib/access-policy';

const account = (accessState: string | undefined, emailVerifiedAt: Date | null, isAdmin = false) => ({
  accessState: accessState as never,
  emailVerifiedAt,
  isAdmin,
  roles: [] as [],
  roleGrantSource: undefined as undefined,
});

const originalMode = process.env.ECOCOIN_ACCESS_MODE;
const originalValueFlows = process.env.ECOCOIN_PUBLIC_VALUE_FLOWS;

afterEach(() => {
  if (originalMode === undefined) delete process.env.ECOCOIN_ACCESS_MODE;
  else process.env.ECOCOIN_ACCESS_MODE = originalMode;
  if (originalValueFlows === undefined) delete process.env.ECOCOIN_PUBLIC_VALUE_FLOWS;
  else process.env.ECOCOIN_PUBLIC_VALUE_FLOWS = originalValueFlows;
});

describe('account access policy', () => {
  it('maps legacy isAdmin only inside private evaluation and never treats it as a public reviewed role', () => {
    delete process.env.ECOCOIN_ACCESS_MODE;
    expect(rolesForUser({ isAdmin: true, roles: [], roleGrantSource: undefined })).toEqual([
      'catalog_operator', 'retirement_operator', 'ledger_auditor',
    ]);
    process.env.ECOCOIN_ACCESS_MODE = 'public_pilot';
    expect(rolesForUser({ isAdmin: true, roles: [], roleGrantSource: 'legacy_private_evaluation' })).toEqual([]);
    expect(accountIsBlocked({ isAdmin: true, roles: [], roleGrantSource: 'legacy_private_evaluation', accessState: 'registered_unverified' })).toBe(true);
  });

  it('keeps separate reviewed roles narrow and ignores role-shaped data without reviewed provenance', () => {
    process.env.ECOCOIN_ACCESS_MODE = 'public_pilot';
    expect(rolesForUser({ isAdmin: false, roles: ['catalog_operator'], roleGrantSource: 'reviewed' })).toEqual(['catalog_operator']);
    expect(rolesForUser({ isAdmin: false, roles: ['catalog_operator'], roleGrantSource: 'legacy_private_evaluation' })).toEqual([]);
    expect(rolesForUser({ isAdmin: false, roles: ['catalog_operator'], roleGrantSource: undefined })).toEqual([]);
  });

  it('fails closed while public value flows are unavailable', () => {
    process.env.ECOCOIN_ACCESS_MODE = 'public_pilot';
    delete process.env.ECOCOIN_PUBLIC_VALUE_FLOWS;
    expect(accountAccessState({ accessState: undefined })).toBe('registered_unverified');
    expect(accountCanUseValueFlows(account('registered_unverified', null))).toBe(false);
    expect(accountCanUseValueFlows(account('verified', new Date()))).toBe(false);
    process.env.ECOCOIN_PUBLIC_VALUE_FLOWS = 'enabled';
    expect(accountCanUseValueFlows(account('verified', new Date()))).toBe(false);
    expect(accountCanUseValueFlows(account('verified', null))).toBe(false);
  });

  it('allows legacy registration and evaluation points only in private evaluation', () => {
    delete process.env.ECOCOIN_ACCESS_MODE;
    expect(accountCanUseValueFlows(account('registered_unverified', null))).toBe(true);
    process.env.ECOCOIN_ACCESS_MODE = 'public_pilot';
    expect(accountCanUseValueFlows(account('registered_unverified', null))).toBe(false);
    expect(accountCanUseValueFlows(account('verified', new Date()))).toBe(false);
  });

  it.each(['invited', 'suspended', 'deletion_pending', 'deleted'] as const)('blocks %s access', (accessState) => {
    process.env.ECOCOIN_ACCESS_MODE = 'public_pilot';
    expect(accountIsBlocked(account(accessState, null))).toBe(true);
  });

  it('rejects unknown access modes rather than silently selecting private evaluation', () => {
    process.env.ECOCOIN_ACCESS_MODE = 'unknown';
    expect(accessMode).toThrow(/must be private_evaluation or public_pilot/);
  });
});
