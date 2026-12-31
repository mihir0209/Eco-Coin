import { z } from 'zod';
import { sessionUserSchema, deviceSchema, notificationSchema, transactionSchema, rewardSchema, dashboardSchema, retiredResourceSchema, retirementPageSchema, operatorOverviewSchema, fulfillmentSchema, type ApiResponse, type PendingRedemption, type Reward } from './types';

async function fetchAPI<T>(endpoint: string, schema: z.ZodType<T>, options?: RequestInit): Promise<ApiResponse<T>> {
  try {
    const response = await fetch(endpoint, {
      ...options,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...options?.headers },
    });
    const payload: unknown = await response.json();
    const envelope = z.object({ success: z.boolean().optional(), data: z.unknown().optional(), error: z.string().optional(), hasMore: z.boolean().optional() }).safeParse(payload);
    if (!response.ok) return {
      success: false,
      error: envelope.success ? envelope.data.error || 'Request failed' : 'Request failed',
      status: response.status,
      uncertain: response.status >= 500 || !envelope.success || envelope.data.success !== false || !envelope.data.error,
    };
    if (!envelope.success || !envelope.data.success) return { success: false, error: 'Invalid server response', uncertain: true };
    const result = schema.safeParse(envelope.data.data);
    return result.success ? { success: true, data: result.data, hasMore: envelope.data.hasMore } : { success: false, error: 'Invalid server response', uncertain: true };
  } catch {
    return { success: false, error: 'Unable to confirm the request. Check your connection and retry.', uncertain: true };
  }
}

export type AccountAction = 'create-code' | 'remove-code' | 'sign-out-all' | 'delete-account' | 'accept-privacy';
const post = (body: object) => ({ method: 'POST', body: JSON.stringify(body) });
export const authApi = {
  session: () => fetchAPI('/api/auth/session', sessionUserSchema),
  login: (email: string, password: string) => fetchAPI('/api/auth/login', sessionUserSchema, post({ email, password })),
  register: (name: string, email: string, password: string, invitationToken?: string, privacyPolicyVersion?: string) =>
    fetchAPI('/api/auth/register', z.union([sessionUserSchema, z.object({ registrationPending: z.literal(true) })]),
      post({ name, email, password, ...(invitationToken ? { invitationToken } : {}), ...(privacyPolicyVersion ? { privacyPolicyVersion } : {}) })),
  verifyEmail: (token: string) => fetchAPI('/api/auth/verify-email', z.object({}), post({ token })),
  requestVerification: (email: string) => fetchAPI('/api/auth/verification-request', z.object({}), post({ email })),
  mfa: {
    registerOptions: (enrollmentToken: string) => fetchAPI('/api/auth/mfa/register-options', z.unknown(), post({ enrollmentToken })),
    register: (name: string, response: unknown) => fetchAPI('/api/auth/mfa/register', z.object({ enrolled: z.literal(true) }), post({ name, response })),
    requestEnrollment: (reason: string) => fetchAPI('/api/auth/mfa/enrollment-request', z.object({ requestId: z.string(), status: z.string(), expiresAt: z.string() }), post({ reason })),
    authenticateOptions: () => fetchAPI('/api/auth/mfa/authenticate-options', z.unknown(), post({})),
    authenticate: (response: unknown) => fetchAPI('/api/auth/mfa/authenticate', z.object({ verified: z.literal(true) }), post({ response })),
  },
  fulfillment: (id: string) => fetchAPI(`/api/auth/fulfillment?id=${encodeURIComponent(id)}`, fulfillmentSchema),
  disputeFulfillment: (id: string, expectedOwnerId: string, reason: string) => fetchAPI('/api/auth/fulfillment/dispute', z.object({ fulfillmentId: z.string(), status: z.literal('disputed') }), post({ fulfillmentId: id, expectedOwnerId, reason })),
  recover: (email: string, code: string, password: string) => fetchAPI('/api/auth/recover', z.object({}), post({ email, code, password })),
  account: (action: AccountAction, expectedOwnerId: string, password: string) => fetchAPI('/api/auth/account',
    z.object({ code: z.string().regex(/^[a-f0-9]{48}$/).optional(), privacyPolicyAccepted: z.boolean().optional() }), post({ action, expectedOwnerId, password })),
  acceptPrivacy: (expectedOwnerId: string, version: string) => fetchAPI('/api/auth/account', z.object({ privacyPolicyAccepted: z.literal(true) }), post({ action: 'accept-privacy', expectedOwnerId, privacyPolicyVersion: version, password: '' })),
  logout: () => fetchAPI('/api/auth/logout', z.unknown(), { method: 'POST' }),
};
export const deviceApi = {
  register: (code: string, expectedOwnerId: string) => fetchAPI('/api/devices/register', z.object({ device: deviceSchema, coinsAwarded: z.number().finite(), newBalance: z.number().finite() }), post({ code, expectedOwnerId })),
  recycle: (deviceId: string) => fetchAPI('/api/devices/recycle', z.object({ device: deviceSchema, coinsAwarded: z.number().finite(), newBalance: z.number().finite(), co2Saved: z.number().finite() }), post({ deviceId })),
  reportRecycling: (deviceId: string, idempotencyKey: string) => fetchAPI('/api/devices/report-recycling', z.object({ evidence: z.unknown(), idempotent: z.boolean(), device: deviceSchema }).strict(), post({ deviceId, idempotencyKey })),
};
export const notificationApi = {
  unread: () => fetchAPI('/api/notifications?isRead=false', z.array(notificationSchema)),
  markAsRead: (id: string) => fetchAPI('/api/notifications', notificationSchema, {
    method: 'PUT', body: JSON.stringify({ id, isRead: true }),
  }),
};
export const transactionApi = {
  older: (userId: string, before: string) => fetchAPI(`/api/transactions?${new URLSearchParams({ userId, before, limit: '10' })}`, z.array(transactionSchema)),
};
const redemptionSchema = z.object({
  reward: rewardSchema, transactionId: z.string(), coinsDeducted: z.number().finite(),
  newBalance: z.number().finite(), receiptHash: z.string(), settledAt: z.string(), idempotent: z.boolean(),
});
export const rewardApi = {
  list: () => fetchAPI('/api/rewards', z.array(rewardSchema)),
  adminList: () => fetchAPI('/api/rewards?includeInactive=true', z.array(rewardSchema)),
  create: (offer: Omit<Reward, '_id' | 'createdAt' | 'updatedAt'>) => fetchAPI('/api/rewards', rewardSchema, post(offer)),
  update: (id: string, offer: Pick<Reward, 'title' | 'description' | 'costInCoins' | 'category' | 'isActive'>) =>
    fetchAPI('/api/rewards', rewardSchema, { method: 'PUT', body: JSON.stringify({ id, ...offer }) }),
  deactivate: (id: string) => fetchAPI(`/api/rewards?id=${encodeURIComponent(id)}`, z.object({}), { method: 'DELETE' }),
  redeem: ({ rewardId, key, expectedCost }: PendingRedemption, expectedOwnerId: string) => fetchAPI('/api/rewards/redeem', redemptionSchema,
    post({ rewardId, idempotencyKey: key, expectedOwnerId, expectedCost: expectedCost ?? null })),
};
export const dashboardApi = {
  getData: () => fetchAPI('/api/dashboard', dashboardSchema),
};
export const operatorApi = {
  overview: () => fetchAPI('/api/admin/overview', operatorOverviewSchema),
  resources: () => fetchAPI('/api/admin/retired-resources', z.array(retiredResourceSchema)),
  retired: (resource: string, after?: string) => {
    const query = new URLSearchParams({ resource });
    if (after) query.set('after', after);
    return fetchAPI(`/api/admin/retirement?${query}`, retirementPageSchema);
  },
  dispose: (input: { resource: string; recordId: string; snapshotHash: string; reason: string; evidence: string; payouts: { reference: string; amount: number }[]; password: string }) =>
    fetchAPI('/api/admin/retirement', z.object({
      disposition: z.object({ settledAt: z.string().datetime({ offset: true }), payoutCount: z.number().int().nonnegative(), totalAmount: z.number().finite() }).strict(),
      idempotent: z.boolean(),
    }).strict(), post(input)),
  ledger: () => fetchAPI('/api/sync', z.object({ ledgerIntegrity: operatorOverviewSchema.shape.ledger.unwrap() }).strict()),
};
