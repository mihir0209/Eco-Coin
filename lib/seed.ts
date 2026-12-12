import User from '@/models/User';
import Reward from '@/models/Reward';
import DeviceCode from '@/models/DeviceCode';
import { hashPassword } from '@/lib/password';

/** Explicit demo-only, additive seeding. Callers must connect to their chosen database first. */
export async function seedDatabase(options: { demo: true; email: string; password: string }) {
  if (process.env.NODE_ENV === 'production' || options.demo !== true) throw new Error('Demo seed requires explicit nonproduction opt-in');
  if (!options.email || options.password.length < 12) throw new Error('Provide a demo email and password of at least 12 characters');
  const email = options.email.trim().toLowerCase();
  let user = await User.findOne({ email });
  if (!user) user = await User.create({ name: 'Demo User', email, passwordHash: await hashPassword(options.password) });
  const reward = await Reward.findOneAndUpdate({ title: 'Demo redemption receipt' }, { $setOnInsert: {
    title: 'Demo redemption receipt', description: 'Demo only: records a points redemption, with no cash value, discount, donation or external fulfillment.', costInCoins: 100, category: 'other', isActive: true,
  } }, { upsert: true, new: true, runValidators: true });
  const code = await DeviceCode.findOneAndUpdate({ code: 'DEMODEV1-0100' }, { $setOnInsert: {
    code: 'DEMODEV1-0100', deviceType: 'smartphone', brand: 'Demo', deviceModel: 'Sample device', ecoCoinsValue: 100, isRegistered: false,
  } }, { upsert: true, new: true, runValidators: true });
  return { userCount: 1, deviceCount: 0, rewardCount: reward ? 1 : 0, notificationCount: 0, transactionCount: 0, deviceCodeCount: code ? 1 : 0 };
}
