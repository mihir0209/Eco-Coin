import crypto from 'node:crypto';
import OperationalAudit from '@/models/OperationalAudit';

export async function recordOperationalAudit(input: {
  actorUserId?: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
}, session?: import('mongoose').ClientSession) {
  return OperationalAudit.create([{
    actorUserId: input.actorUserId || null,
    action: input.action,
    targetType: input.targetType,
    targetId: input.targetId || null,
    requestId: crypto.randomUUID(),
    metadata: input.metadata || {},
  }], session ? { session } : undefined).then(rows => rows[0]);
}
