import { z } from 'zod';
import { userSchema, deviceSchema, notificationSchema, transactionSchema, rewardSchema, dashboardSchema, type User, type ApiResponse } from './types';

async function fetchAPI<T>(endpoint: string, schema: z.ZodType<T>, options?: RequestInit): Promise<ApiResponse<T>> {
  try {
    const response = await fetch(endpoint, {
      ...options,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...options?.headers },
    });
    const payload: unknown = await response.json();
    const envelope = z.object({ success: z.boolean().optional(), data: z.unknown().optional(), error: z.string().optional() }).safeParse(payload);
    if (!response.ok) return {
      success: false,
      error: envelope.success ? envelope.data.error || 'Request failed' : 'Request failed',
      status: response.status,
      uncertain: response.status >= 500,
    };
    if (!envelope.success || !envelope.data.success) return { success: false, error: 'Invalid server response', uncertain: true };
    const result = schema.safeParse(envelope.data.data);
    return result.success ? { success: true, data: result.data } : { success: false, error: 'Invalid server response', uncertain: true };
  } catch {
    return { success: false, error: 'Unable to confirm the request. Check your connection and retry.', uncertain: true };
  }
}

export const authApi = {
  session: () => fetchAPI('/api/auth/session', userSchema),
  logout: () => fetchAPI('/api/auth/logout', z.unknown(), { method: 'POST' }),
};
export const userApi = {
  getCurrent: () => fetchAPI('/api/users', userSchema),
  update: (profile: Pick<User, 'name' | 'avatar'>) => fetchAPI('/api/users', userSchema, {
    method: 'PUT', body: JSON.stringify(profile),
  }),
};
export const deviceApi = {
  list: (isRecycled = false) => fetchAPI(`/api/devices?isRecycled=${isRecycled}`, z.array(deviceSchema)),
  update: (id: string, name: string) => fetchAPI('/api/devices', deviceSchema, {
    method: 'PUT', body: JSON.stringify({ id, name }),
  }),
  register: (code: string) => fetchAPI('/api/devices/register', z.object({ device: deviceSchema, coinsAwarded: z.number().finite(), newBalance: z.number().finite() }), {
    method: 'POST', body: JSON.stringify({ code }),
  }),
  recycle: (deviceId: string) => fetchAPI('/api/devices/recycle', z.object({ device: deviceSchema, coinsAwarded: z.number().finite(), newBalance: z.number().finite(), co2Saved: z.number().finite() }), {
    method: 'POST', body: JSON.stringify({ deviceId }),
  }),
  rotateCredentials: (deviceId: string, password: string) => fetchAPI('/api/devices/credentials', z.object({ deviceId: z.string(), secretKey: z.string().regex(/^[a-f0-9]{64}$/), protocolVersion: z.literal(1) }), {
    method: 'POST', body: JSON.stringify({ deviceId, password }),
  }),
};
export const notificationApi = {
  list: (isRead = false) => fetchAPI(`/api/notifications?isRead=${isRead}`, z.array(notificationSchema)),
  markAsRead: (id: string) => fetchAPI('/api/notifications', notificationSchema, {
    method: 'PUT', body: JSON.stringify({ id, isRead: true }),
  }),
};
export const transactionApi = {
  list: () => fetchAPI('/api/transactions', z.array(transactionSchema)),
};
const redemptionSchema = z.object({
  reward: rewardSchema, transactionId: z.string(), coinsDeducted: z.number().finite(),
  newBalance: z.number().finite(), receiptHash: z.string(), settledAt: z.string(), idempotent: z.boolean(),
});
export type Redemption = z.infer<typeof redemptionSchema>;
export const rewardApi = {
  list: () => fetchAPI('/api/rewards', z.array(rewardSchema)),
  redeem: (rewardId: string, idempotencyKey: string) => fetchAPI('/api/rewards/redeem', redemptionSchema, {
    method: 'POST', body: JSON.stringify({ rewardId, idempotencyKey }),
  }),
};
export const dashboardApi = {
  getData: () => fetchAPI('/api/dashboard', dashboardSchema),
};
