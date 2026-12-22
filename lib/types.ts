import { z } from 'zod';

const id = z.string().regex(/^[a-f0-9]{24}$/i);
const timestamp = z.string().datetime({ offset: true });
// Older rows have event dates but may predate Mongoose's bookkeeping fields.
const timestamps = { createdAt: timestamp.optional(), updatedAt: timestamp.optional() };
export const userSchema = z.object({
  _id: id, name: z.string(), email: z.string(), avatar: z.string().optional(),
  recovery: z.enum(['off', 'enabled', 'unavailable']),
  totalEcoCoins: z.number().finite(), devicesOwned: z.number().int().nonnegative(),
  devicesRecycled: z.number().int().nonnegative(), co2Saved: z.number().finite(), ...timestamps,
});
export type User = z.infer<typeof userSchema>;
export const deviceSchema = z.object({
  _id: id, userId: id, name: z.string(),
  type: z.enum(['smartphone', 'laptop', 'monitor', 'tablet', 'smartwatch', 'desktop', 'other']),
  health: z.number().finite(), eolPrediction: z.string(), ecoCoins: z.number().finite().nullable(),
  status: z.enum(['good', 'warning', 'critical']), lastCheck: timestamp,
  batteryHealth: z.number().finite().optional(), performanceScore: z.number().finite(),
  isRecycled: z.boolean(), recycledAt: timestamp.optional(), ...timestamps,
});
export type Device = z.infer<typeof deviceSchema>;
export const notificationSchema = z.object({
  _id: id, userId: id, deviceId: id, deviceName: z.string(), message: z.string(),
  type: z.enum(['critical', 'warning', 'info']), ecoCoins: z.number().finite(),
  isRead: z.boolean(), timestamp, ...timestamps,
});
export type Notification = z.infer<typeof notificationSchema>;
export const transactionSchema = z.object({
  _id: id, userId: id, type: z.enum(['earn', 'redeem', 'recycle']), amount: z.number().finite(),
  description: z.string(), deviceId: id.optional(), rewardId: id.optional(), timestamp, ...timestamps,
  receiptHash: z.string().optional(), status: z.enum(['settled', 'pending', 'failed']).optional(),
});
export type Transaction = z.infer<typeof transactionSchema>;
export const rewardSchema = z.object({
  _id: id, title: z.string(), description: z.string(), costInCoins: z.number().finite().nonnegative(),
  category: z.enum(['discount', 'environmental', 'donation', 'other']), isActive: z.boolean(),
  imageUrl: z.string().optional(), ...timestamps,
});
export type Reward = z.infer<typeof rewardSchema>;
export const pendingRedemptionSchema = z.object({
  rewardId: id, key: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/), expectedCost: z.int().nonnegative().optional(),
});
export type PendingRedemption = z.infer<typeof pendingRedemptionSchema>;
export const dashboardSchema = z.object({
  user: userSchema, devices: z.array(deviceSchema), recycledDevices: z.array(deviceSchema),
  recentTransactions: z.array(transactionSchema), hasOlderTransactions: z.boolean(),
  earnings: z.object({ thisMonth: z.number().finite(), lastMonth: z.number().finite(), allTime: z.number().finite() }),
});
export type DashboardData = z.infer<typeof dashboardSchema>;
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  status?: number;
  uncertain?: boolean;
  hasMore?: boolean;
}
