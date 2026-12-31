import type { IUser } from '@/models/User';
import { publicLaunchApprovalConfigured } from '@/scripts/launch-approval.js';

export const OPERATOR_ROLES = [
  'catalog_operator',
  'retirement_operator',
  'ledger_auditor',
  'access_administrator',
] as const;

export type OperatorRole = (typeof OPERATOR_ROLES)[number];
export const ACCOUNT_ACCESS_STATES = [
  'invited', 'registered_unverified', 'verified', 'suspended', 'deletion_pending', 'deleted',
] as const;
export type AccountAccessState = (typeof ACCOUNT_ACCESS_STATES)[number];
export type AccessMode = 'private_evaluation' | 'public_pilot';

const legacyPrivateEvaluationRoles: OperatorRole[] = [
  'catalog_operator',
  'retirement_operator',
  'ledger_auditor',
];

export function accessMode(): AccessMode {
  const configured = process.env.ECOCOIN_ACCESS_MODE;
  if (!configured || configured === 'private_evaluation') return 'private_evaluation';
  if (configured === 'public_pilot') return 'public_pilot';
  throw new Error('ECOCOIN_ACCESS_MODE must be private_evaluation or public_pilot');
}

export function evaluationSettlementsEnabled(): boolean {
  return accessMode() === 'private_evaluation';
}

// A reference to the approved release record, not evidence verification by the app.
export function publicLaunchApproved(): boolean {
  return accessMode() === 'public_pilot' && publicLaunchApprovalConfigured();
}

export function publicValueIssuanceEnabled(): boolean {
  return publicLaunchApproved() && process.env.ECOCOIN_PUBLIC_VALUE_ISSUANCE === 'enabled'
    && !!pilotRecyclerId() && pilotRecyclerId() === pilotFulfillerId();
}

export function fundedFulfillmentEnabled(): boolean {
  return publicLaunchApproved() && process.env.ECOCOIN_FUNDED_FULFILLMENT === 'enabled'
    && !!pilotFulfillerId() && pilotFulfillerId() === pilotRecyclerId();
}

// Keeps already-settled delivery and refund obligations serviceable if the
// public launch approval later expires or is withdrawn.
export function fundedFulfillmentOperationsEnabled(): boolean {
  return accessMode() === 'public_pilot' && process.env.ECOCOIN_FUNDED_FULFILLMENT === 'enabled'
    && !!pilotFulfillerId() && pilotFulfillerId() === pilotRecyclerId();
}

export function publicRedemptionEnabled(): boolean {
  return evaluationSettlementsEnabled() || fundedFulfillmentEnabled();
}

export function pilotFulfillerId(): string | undefined {
  const id = process.env.ECOCOIN_PILOT_FULFILLER_ID;
  return id && /^[a-f0-9]{24}$/.test(id) ? id : undefined;
}

export function pilotRecyclerId(): string | undefined {
  const id = process.env.ECOCOIN_PILOT_RECYCLER_ID;
  return id && /^[a-f0-9]{24}$/.test(id) ? id : undefined;
}

export function accountCanRedeemOffers(user: Pick<IUser, 'accessState' | 'emailVerifiedAt' | 'roles' | 'isAdmin' | 'roleGrantSource' | 'roleGrantExpiresAt' | 'privacyPolicyVersionAccepted' | 'publicPointsDebt' | 'publicValueFrozen'>): boolean {
  if (accountIsBlocked(user) || hasOperatorRole(user)) return false;
  return evaluationSettlementsEnabled() || (fundedFulfillmentEnabled() && accountHasVerifiedEmail(user) && privacyPolicyAccepted(user)
    && user.publicValueFrozen !== true && (user.publicPointsDebt ?? 0) === 0);
}

export function accountCanReportRecycling(user: Pick<IUser, 'accessState' | 'emailVerifiedAt' | 'roles' | 'isAdmin' | 'roleGrantSource' | 'privacyPolicyVersionAccepted'>): boolean {
  if (accountIsBlocked(user) || hasOperatorRole(user)) return false;
  return evaluationSettlementsEnabled() || (accessMode() === 'public_pilot' && publicLaunchApproved() && accountHasVerifiedEmail(user) && privacyPolicyAccepted(user));
}

export function privacyPolicyVersion(): string {
  return process.env.ECOCOIN_PRIVACY_POLICY_VERSION?.trim() || '2026-12-30';
}

export function privacyPolicyAccepted(user: Pick<IUser, 'privacyPolicyVersionAccepted'>): boolean {
  return accessMode() === 'private_evaluation' || user.privacyPolicyVersionAccepted === privacyPolicyVersion();
}

export function rolesForUser(user: Pick<IUser, 'roles' | 'isAdmin' | 'roleGrantSource' | 'roleGrantExpiresAt'>): OperatorRole[] {
  const storedRoles = Array.isArray(user.roles)
    ? user.roles.filter((role): role is OperatorRole => OPERATOR_ROLES.includes(role as OperatorRole))
    : [];
  if (user.roleGrantSource === 'reviewed') return [...new Set(storedRoles)];
  if (user.roleGrantSource === 'emergency' && user.roleGrantExpiresAt instanceof Date && user.roleGrantExpiresAt.getTime() > Date.now()) return [...new Set(storedRoles)];
  if (accessMode() === 'private_evaluation' && user.isAdmin === true) return [...legacyPrivateEvaluationRoles];
  return [];
}

export function accountAccessState(user: Pick<IUser, 'accessState'>): AccountAccessState {
  if (user.accessState) return user.accessState;
  return 'registered_unverified';
}

export function accountHasVerifiedEmail(user: Pick<IUser, 'accessState' | 'emailVerifiedAt'>): boolean {
  return user.accessState === 'verified' && user.emailVerifiedAt instanceof Date && Number.isFinite(user.emailVerifiedAt.getTime());
}

const activeStates = ['registered_unverified', 'verified'] as const;

export function accountCanUseValueFlows(
  user: Pick<IUser, 'accessState' | 'emailVerifiedAt' | 'roles' | 'isAdmin' | 'roleGrantSource' | 'roleGrantExpiresAt' | 'privacyPolicyVersionAccepted'>,
): boolean {
  if (accountIsBlocked(user) || hasOperatorRole(user)) return false;
  return evaluationSettlementsEnabled();
}

export function accountCanRegisterDevices(user: Pick<IUser, 'accessState' | 'emailVerifiedAt' | 'roles' | 'isAdmin' | 'roleGrantSource'>): boolean {
  return evaluationSettlementsEnabled() && !accountIsBlocked(user) && !hasOperatorRole(user);
}

export function accountIsBlocked(
  user: Pick<IUser, 'accessState' | 'emailVerifiedAt' | 'isAdmin' | 'roles' | 'roleGrantSource' | 'roleGrantExpiresAt'>,
): boolean {
  const state = accountAccessState(user);
  const emergencyExpired = user.roleGrantSource === 'emergency' && (!(user.roleGrantExpiresAt instanceof Date) || user.roleGrantExpiresAt.getTime() <= Date.now());
  const operatorRecord = user.isAdmin === true || (!emergencyExpired && user.roles?.some(role => OPERATOR_ROLES.includes(role)));
  const reviewedOperatorWithoutEmail = accessMode() === 'public_pilot' && hasOperatorRole(user)
    && !accountHasVerifiedEmail(user);
  return !activeStates.some(active => active === state) || (operatorRecord && !hasOperatorRole(user)) || reviewedOperatorWithoutEmail;
}

export function ownerAccountQuery(): Record<string, unknown> {
  return {
    isAdmin: { $ne: true },
    $and: [
      { $or: [
        { roleGrantSource: { $ne: 'emergency' }, roles: { $nin: OPERATOR_ROLES } },
        { roleGrantSource: 'emergency', roleGrantExpiresAt: { $lte: new Date() } },
        { roleGrantSource: 'emergency', roleGrantExpiresAt: { $exists: false } },
      ] },
      { $or: [
      { accessState: { $in: activeStates } },
      { accessState: { $exists: false } },
      ] },
    ],
  };
}

export function publicPointOwnerQuery(): Record<string, unknown> {
  return {
    ...ownerAccountQuery(), accessState: 'verified', emailVerifiedAt: { $type: 'date' },
    privacyPolicyVersionAccepted: privacyPolicyVersion(),
  };
}

export function unfrozenPublicPointOwnerQuery(): Record<string, unknown> {
  return { ...publicPointOwnerQuery(), publicValueFrozen: { $ne: true }, publicPointsDebt: { $in: [0, null] } };
}

export function hasOperatorRole(user: Pick<IUser, 'roles' | 'isAdmin' | 'roleGrantSource' | 'roleGrantExpiresAt'>): boolean {
  return rolesForUser(user).length > 0;
}
