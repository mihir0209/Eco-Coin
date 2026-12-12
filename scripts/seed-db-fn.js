const { Schema } = require('mongoose');
const { randomBytes, scrypt } = require('node:crypto');
const { promisify } = require('node:util');
const derive = promisify(scrypt);

const UserSchema = new Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  passwordHash: { type: String, required: true, select: false },
  isAdmin: { type: Boolean, default: false },
  totalEcoCoins: { type: Number, default: 0 },
  devicesOwned: { type: Number, default: 0 },
  devicesRecycled: { type: Number, default: 0 },
  co2Saved: { type: Number, default: 0 },
}, { timestamps: true });
const RewardSchema = new Schema({
  title: { type: String, required: true }, description: { type: String, required: true },
  costInCoins: { type: Number, required: true, min: 0 }, category: { type: String, default: 'other' },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });
const DeviceCodeSchema = new Schema({
  code: { type: String, required: true, unique: true },
  deviceType: { type: String, required: true }, brand: { type: String, required: true },
  deviceModel: { type: String, required: true }, ecoCoinsValue: { type: Number, required: true },
  isRegistered: { type: Boolean, default: false },
}, { timestamps: true });

async function seedData(mongooseInstance, options) {
  if (process.env.NODE_ENV === 'production' || options?.demo !== true) throw new Error('Demo seed requires explicit nonproduction opt-in');
  if (typeof options.email !== 'string' || typeof options.password !== 'string' || options.password.length < 12) throw new Error('Provide a demo email and password of at least 12 characters');
  const email = options.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Provide a valid demo email');
  const User = mongooseInstance.models.User || mongooseInstance.model('User', UserSchema);
  const Reward = mongooseInstance.models.Reward || mongooseInstance.model('Reward', RewardSchema);
  const DeviceCode = mongooseInstance.models.DeviceCode || mongooseInstance.model('DeviceCode', DeviceCodeSchema);
  let user = await User.findOne({ email });
  if (!user) {
    const salt = randomBytes(16).toString('hex');
    const derived = await derive(options.password, salt, 64, { N: 16384, r: 8, p: 1 });
    const passwordHash = `scrypt$16384$8$1$${salt}$${derived.toString('hex')}`;
    user = await User.create({ name: 'Demo User', email, passwordHash });
  }
  const reward = await Reward.findOneAndUpdate({ title: 'Demo redemption receipt' }, { $setOnInsert: {
    title: 'Demo redemption receipt', description: 'Demo only: records a points redemption, with no cash value, discount, donation or external fulfillment.', costInCoins: 100, category: 'other', isActive: true,
  } }, { upsert: true, new: true, runValidators: true });
  const code = await DeviceCode.findOneAndUpdate({ code: 'DEMODEV1-0100' }, { $setOnInsert: {
    code: 'DEMODEV1-0100', deviceType: 'smartphone', brand: 'Demo', deviceModel: 'Sample device', ecoCoinsValue: 100, isRegistered: false,
  } }, { upsert: true, new: true, runValidators: true });
  return { user, devices: [], notifications: [], rewards: [reward], transactions: [], deviceCodes: [code] };
}

module.exports = seedData;
