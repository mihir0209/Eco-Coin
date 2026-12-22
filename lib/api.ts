import { z } from 'zod';
import { userSchema, deviceSchema, notificationSchema, transactionSchema, rewardSchema, dashboardSchema, type ApiResponse, type PendingRedemption } from './types';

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

export type AccountAction = 'create-code' | 'remove-code' | 'sign-out-all';
const post = (body: object) => ({ method: 'POST', body: JSON.stringify(body) });
export const authApi = {
  login: (email: string, password: string) => fetchAPI('/api/auth/login', userSchema, post({ email, password })),
  register: (name: string, email: string, password: string) => fetchAPI('/api/auth/register', userSchema, post({ name, email, password })),
  recover: (email: string, code: string, password: string) => fetchAPI('/api/auth/recover', z.object({}), post({ email, code, password })),
  account: (action: AccountAction, expectedOwnerId: string, password: string) => fetchAPI('/api/auth/account',
    z.object({ code: z.string().regex(/^[a-f0-9]{48}$/).optional() }), post({ action, expectedOwnerId, password })),
  logout: () => fetchAPI('/api/auth/logout', z.unknown(), { method: 'POST' }),
};
export const deviceApi = {
  register: (code: string, expectedOwnerId: string) => fetchAPI('/api/devices/register', z.object({ device: deviceSchema, coinsAwarded: z.number().finite(), newBalance: z.number().finite() }), post({ code, expectedOwnerId })),
  recycle: (deviceId: string) => fetchAPI('/api/devices/recycle', z.object({ device: deviceSchema, coinsAwarded: z.number().finite(), newBalance: z.number().finite(), co2Saved: z.number().finite() }), post({ deviceId })),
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
  redeem: ({ rewardId, key, expectedCost }: PendingRedemption, expectedOwnerId: string) => fetchAPI('/api/rewards/redeem', redemptionSchema,
    post({ rewardId, idempotencyKey: key, expectedOwnerId, expectedCost: expectedCost ?? null })),
};
export const dashboardApi = {
  getData: () => fetchAPI('/api/dashboard', dashboardSchema),
};
