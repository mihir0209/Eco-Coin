import { z } from 'zod';

const id = z.string().regex(/^[a-f0-9]{24}$/i);
const timestamp = z.string().datetime({ offset: true });
const timestamps = { createdAt: timestamp, updatedAt: timestamp };
export const userSchema = z.object({
  _id: id, name: z.string(), email: z.string(), avatar: z.string().optional(),
  totalEcoCoins: z.number().finite(), devicesOwned: z.number().int().nonnegative(),
  devicesRecycled: z.number().int().nonnegative(), co2Saved: z.number().finite(), ...timestamps,
});
export type User = z.infer<typeof userSchema>;
export const deviceSchema = z.object({
  _id: id, userId: id, name: z.string(),
  type: z.enum(['smartphone', 'laptop', 'monitor', 'tablet', 'smartwatch', 'desktop', 'other']),
  health: z.number().finite(), eolPrediction: z.string(), ecoCoins: z.number().finite(),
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
});
export type Transaction = z.infer<typeof transactionSchema>;
export const rewardSchema = z.object({
  _id: id, title: z.string(), description: z.string(), costInCoins: z.number().finite().nonnegative(),
  category: z.enum(['discount', 'environmental', 'donation', 'other']), isActive: z.boolean(),
  imageUrl: z.string().optional(), ...timestamps,
});
export type Reward = z.infer<typeof rewardSchema>;
export const dashboardSchema = z.object({
  user: userSchema, devices: z.array(deviceSchema), recycledDevices: z.array(deviceSchema),
  recentTransactions: z.array(transactionSchema),
  earnings: z.object({ thisMonth: z.number().finite(), lastMonth: z.number().finite(), allTime: z.number().finite() }),
});
export type DashboardData = z.infer<typeof dashboardSchema>;
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  status?: number;
  uncertain?: boolean;
}
