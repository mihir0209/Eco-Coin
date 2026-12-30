import type { IUser } from '@/models/User';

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
  // The current claim, recycling, sync and redemption paths settle evaluation points.
  // Public issuance and redemption need the separate evidence and funding foundations.
  return accessMode() === 'private_evaluation';
}

export function rolesForUser(user: Pick<IUser, 'roles' | 'isAdmin' | 'roleGrantSource'>): OperatorRole[] {
  const storedRoles = Array.isArray(user.roles)
    ? user.roles.filter((role): role is OperatorRole => OPERATOR_ROLES.includes(role as OperatorRole))
    : [];
  if (user.roleGrantSource === 'reviewed') return [...new Set(storedRoles)];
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
  user: Pick<IUser, 'accessState' | 'emailVerifiedAt' | 'roles' | 'isAdmin' | 'roleGrantSource'>,
): boolean {
  if (accountIsBlocked(user) || hasOperatorRole(user) || !evaluationSettlementsEnabled()) return false;
  return accessMode() === 'private_evaluation' || accountHasVerifiedEmail(user);
}

export function accountIsBlocked(
  user: Pick<IUser, 'accessState' | 'emailVerifiedAt' | 'isAdmin' | 'roles' | 'roleGrantSource'>,
): boolean {
  const state = accountAccessState(user);
  const operatorRecord = user.isAdmin === true || user.roles?.some(role => OPERATOR_ROLES.includes(role));
  const reviewedOperatorWithoutEmail = accessMode() === 'public_pilot' && hasOperatorRole(user)
    && !accountHasVerifiedEmail(user);
  return !activeStates.some(active => active === state) || (operatorRecord && !hasOperatorRole(user)) || reviewedOperatorWithoutEmail;
}

export function ownerAccountQuery(): Record<string, unknown> {
  return {
    isAdmin: { $ne: true },
    roles: { $nin: OPERATOR_ROLES },
    $or: [
      { accessState: { $in: activeStates } },
      { accessState: { $exists: false } },
    ],
  };
}

export function hasOperatorRole(user: Pick<IUser, 'roles' | 'isAdmin' | 'roleGrantSource'>): boolean {
  return rolesForUser(user).length > 0;
}
