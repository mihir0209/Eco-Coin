import { ObjectId } from 'mongodb';
import { z } from 'zod';

export const legacyOwner = z.union([z.string().regex(/^[a-f0-9]{24}$/), z.instanceof(ObjectId)]).transform(String);
export const OPEN_ORDER_STATUSES = ['open', 'partially_filled'] as const;
const orderSchema = z.object({
  status: z.enum(OPEN_ORDER_STATUSES), side: z.enum(['buy', 'sell']), userId: legacyOwner,
  escrowCoinsLocked: z.number().finite().nonnegative(), unitsKwh: z.number().finite().positive(),
  remainingKwh: z.number().finite().nonnegative(), filledKwh: z.number().finite().nonnegative(),
});

// Use the persisted decimal spelling. A floating-point quotient can hide a
// remainder or turn a whole refund into one point less. Never round either case.
function decimal(value: number) {
  const [coefficient, exponent = '0'] = value.toString().split('e');
  const [whole, fraction = ''] = coefficient.split('.');
  const scale = fraction.length - Number(exponent);
  return {
    numerator: BigInt(whole + fraction) * 10n ** BigInt(Math.max(0, -scale)),
    denominator: 10n ** BigInt(Math.max(0, scale)),
  };
}

export const AMOUNT_ERROR = 'Amount exceeds the limit or has more than four decimal places';
// At this cap even 40 payouts in ten-thousandths fit in a safe integer.
export function tenThousandths(value: number): number | null {
  if (!Number.isFinite(value) || value < 0 || value > 1e10) return null;
  const { numerator, denominator } = decimal(value);
  return denominator > 10000n ? null : Number(numerator * 10000n / denominator);
}

type OrderResult =
  | { kind: 'sell' }
  | { kind: 'malformed' | 'fractional'; message: string }
  | { kind: 'whole' | 'zero'; userId: string; amount: number };

export function assessEnergyOrder(raw: unknown): OrderResult {
  const parsed = orderSchema.safeParse(raw);
  if (!parsed.success) return { kind: 'malformed', message: 'Order already closed or requires reconciliation' };
  const order = parsed.data;
  if (order.side === 'sell') return { kind: 'sell' };
  const escrow = tenThousandths(order.escrowCoinsLocked);
  if (escrow === null) return { kind: 'malformed', message: AMOUNT_ERROR };
  const all = decimal(order.unitsKwh), left = decimal(order.remainingKwh), filled = decimal(order.filledKwh);
  if ((filled.numerator * left.denominator + left.numerator * filled.denominator) * all.denominator !==
        all.numerator * filled.denominator * left.denominator) {
    return { kind: 'malformed', message: 'Order quantities or escrow require reconciliation' };
  }
  const numerator = BigInt(escrow) * left.numerator * all.denominator;
  const denominator = 10000n * left.denominator * all.numerator;
  if (numerator % denominator !== 0n) {
    return { kind: 'fractional', message: 'Fractional buy refund requires reconciliation before final disposition' };
  }
  const amount = Number(numerator / denominator);
  return { kind: amount === 0 ? 'zero' : 'whole', userId: order.userId, amount };
}
