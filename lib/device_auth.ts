import crypto from 'crypto';
import { ApiError } from '@/lib/http';

export function generateDeviceSecret(): string {
  return crypto.randomBytes(32).toString('hex');
}

// Historical canonicalization: changing even primitive/null handling breaks preserved hashes.
export function canonicalizePayload(payload: unknown): string {
  if (payload === null || payload === undefined) return '';
  if (typeof payload === 'string') return payload;
  if (typeof payload !== 'object') return String(payload);
  const sortKeys = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(sortKeys);
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = sortKeys(Reflect.get(value, key));
    }
    return sorted;
  };
  return JSON.stringify(sortKeys(payload));
}

// These helpers verify historical signatures only; no route accepts this message format.
export function createSigningString(payload: unknown, timestamp: string | number | Date, nonce: string): string {
  return `${canonicalizePayload(payload)}:${timestamp instanceof Date ? timestamp.getTime() : timestamp}:${nonce}`;
}

export function signPayload(payload: unknown, timestamp: string | number | Date, nonce: string, secretKey: string): string {
  if (!secretKey) throw new Error('Device secretKey is required for signing');
  return crypto.createHmac('sha256', secretKey).update(createSigningString(payload, timestamp, nonce)).digest('hex');
}

function matchingSignature(signature: string, expected: string): boolean {
  return /^[0-9a-f]{64}$/.test(signature) &&
    crypto.timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(expected, 'hex'));
}

export function verifyDeviceSignature(input: {
  payload: unknown; timestamp: string | number | Date; nonce: string; signature: string; secretKey: string;
}): boolean {
  if (!input.secretKey || !input.nonce || input.timestamp === undefined || input.timestamp === null) return false;
  return matchingSignature(input.signature, signPayload(input.payload, input.timestamp, input.nonce, input.secretKey));
}

export const MAX_SYNC_EVENTS = 100;
export const MAX_SYNC_BYTES = 256 * 1024;
export const OFFLINE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const ENVELOPE_WINDOW_MS = 300 * 1000;

export interface SyncEvent {
  type: 'telemetry' | 'health_check' | 'recycle' | 'status';
  payload: Record<string, number | string>;
  timestamp: number;
  nonce: string;
}

export interface SyncEnvelope {
  version: 1;
  deviceId: string;
  timestamp: number;
  nonce: string;
  events: SyncEvent[];
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && actual.every((key) => keys.includes(key));
}

function milliseconds(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 8640000000000000;
}

function nonce(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(value);
}

export function parseSyncSubmission(value: unknown): { envelope: SyncEnvelope; signature: string } {
  if (!record(value) || !exactKeys(value, ['envelope', 'signature']) ||
      typeof value.signature !== 'string' || !/^[0-9a-f]{64}$/.test(value.signature)) {
    throw new ApiError(400, 'Expected a versioned envelope and detached hexadecimal signature');
  }
  const envelope = value.envelope;
  if (!record(envelope) || !exactKeys(envelope, ['version', 'deviceId', 'timestamp', 'nonce', 'events']) ||
      envelope.version !== 1 || typeof envelope.deviceId !== 'string' || !/^[0-9a-f]{24}$/.test(envelope.deviceId) ||
      !milliseconds(envelope.timestamp) || !nonce(envelope.nonce) || !Array.isArray(envelope.events) ||
      envelope.events.length < 1 || envelope.events.length > MAX_SYNC_EVENTS) {
    throw new ApiError(400, 'Invalid version 1 sync envelope; timestamps must be integer milliseconds and batches contain 1–100 events');
  }
  const seen = new Set([envelope.nonce]);
  const events = envelope.events.map((event: unknown): SyncEvent => {
    if (!record(event) || !exactKeys(event, ['type', 'payload', 'timestamp', 'nonce']) ||
        !milliseconds(event.timestamp) || !nonce(event.nonce) || !record(event.payload)) {
      throw new ApiError(400, 'Invalid sync event shape');
    }
    if (seen.has(event.nonce)) throw new ApiError(409, 'Duplicate nonce within batch');
    seen.add(event.nonce);
    const payload: Record<string, number | string> = {};
    if (event.type === 'telemetry' || event.type === 'health_check') {
      const keys = Object.keys(event.payload);
      if (!keys.length || keys.some((key) => !['health', 'batteryHealth', 'performanceScore'].includes(key))) {
        throw new ApiError(400, 'Invalid telemetry payload');
      }
      for (const key of keys) {
        const metric = event.payload[key];
        if (typeof metric !== 'number' || !Number.isFinite(metric) || metric < 0 || metric > 100) {
          throw new ApiError(400, 'Telemetry metrics must be numbers between 0 and 100');
        }
        payload[key] = metric;
      }
    } else if (event.type === 'recycle') {
      if (Object.keys(event.payload).some((key) => key !== 'reason') ||
          (event.payload.reason !== undefined && (typeof event.payload.reason !== 'string' || event.payload.reason.length > 500))) {
        throw new ApiError(400, 'Invalid recycle payload');
      }
      if (typeof event.payload.reason === 'string') payload.reason = event.payload.reason;
    } else if (event.type === 'status') {
      if (Object.keys(event.payload).some((key) => key !== 'status') ||
          (event.payload.status !== undefined && (typeof event.payload.status !== 'string' ||
            !['good', 'warning', 'critical'].includes(event.payload.status)))) {
        throw new ApiError(400, 'Invalid status payload');
      }
      if (typeof event.payload.status === 'string') payload.status = event.payload.status;
    } else {
      throw new ApiError(400, 'Unknown sync event type');
    }
    return { type: event.type, payload, timestamp: event.timestamp, nonce: event.nonce };
  });
  return {
    envelope: { version: 1, deviceId: envelope.deviceId, timestamp: envelope.timestamp, nonce: envelope.nonce, events },
    signature: value.signature,
  };
}

export function createSyncSigningString(envelope: SyncEnvelope): string {
  return `eco-coin-sync-v1\n${canonicalizePayload(envelope)}`;
}

export function signSyncEnvelope(envelope: SyncEnvelope, secretKey: string): string {
  if (!secretKey) throw new Error('Device secretKey is required for signing');
  return crypto.createHmac('sha256', secretKey).update(createSyncSigningString(envelope)).digest('hex');
}

export function verifySyncSignature(envelope: SyncEnvelope, signature: string, secretKey: string): boolean {
  return !!secretKey && matchingSignature(signature, signSyncEnvelope(envelope, secretKey));
}

export function validateSyncFreshness(envelope: SyncEnvelope, now = Date.now()): void {
  if (Math.abs(now - envelope.timestamp) > ENVELOPE_WINDOW_MS) {
    throw new ApiError(400, 'Envelope timestamp exceeds acceptable window of ±300s');
  }
  for (const event of envelope.events) {
    if (event.timestamp < now - OFFLINE_MAX_AGE_MS || event.timestamp > now + ENVELOPE_WINDOW_MS) {
      throw new ApiError(400, 'Event timestamp must be within the last 30 days and no more than 300s in the future');
    }
  }
}
