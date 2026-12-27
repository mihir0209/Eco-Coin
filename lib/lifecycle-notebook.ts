export const LIFECYCLE_STORAGE_KEY = "ecocoin-lifecycle-poc:v1";
export const LIFECYCLE_STORAGE_LIMIT = 1_000_000;
export const MAX_LIFECYCLE_NOTEBOOKS = 24;
export const MAX_LIFECYCLE_SAMPLES = 50_000;
export const MAX_NOTEBOOK_MEASUREMENTS = 10_000;
export const MAX_CAPACITY_MICRO_AH = 40_000_000;

export interface LifecycleExperiment {
  id: string;
  name: string;
  procedure: string;
  measurements: number[];
}

export interface LifecycleNotebookStore {
  schemaVersion: 1;
  experiments: LifecycleExperiment[];
}

export interface LoadedLifecycleStore {
  raw: string | null;
  value: LifecycleNotebookStore;
}

export interface LifecycleLockManager {
  request<T>(
    name: string,
    options: { mode: "exclusive" },
    callback: () => T | Promise<T>,
  ): Promise<T>;
}

export class LifecycleNotebookError extends Error {
  constructor(
    message: string,
    readonly kind: "unavailable" | "invalid" | "conflict" | "limit" | "input",
  ) {
    super(message);
  }
}

export const EMPTY_LIFECYCLE_STORE: LifecycleNotebookStore = { schemaVersion: 1, experiments: [] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function validLabel(value: unknown, maximumLength: number): value is string {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= maximumLength &&
    !/[\u0000-\u001f\u007f]/u.test(value);
}

function validateStore(value: unknown): LifecycleNotebookStore {
  if (!isRecord(value) || !hasExactKeys(value, ["schemaVersion", "experiments"]) ||
      value.schemaVersion !== 1 || !Array.isArray(value.experiments) || value.experiments.length > MAX_LIFECYCLE_NOTEBOOKS) {
    throw new LifecycleNotebookError("Saved notebook data has an unknown or invalid shape.", "invalid");
  }

  let totalSamples = 0;
  const ids = new Set<string>();
  const experiments = value.experiments.map((entry) => {
    if (!isRecord(entry) || !hasExactKeys(entry, ["id", "name", "procedure", "measurements"]) ||
        typeof entry.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(entry.id) ||
        ids.has(entry.id) || !validLabel(entry.name, 60) || !validLabel(entry.procedure, 80) ||
        !Array.isArray(entry.measurements) || entry.measurements.length < 1 || entry.measurements.length > MAX_NOTEBOOK_MEASUREMENTS) {
      throw new LifecycleNotebookError("Saved notebook data has an invalid experiment.", "invalid");
    }
    ids.add(entry.id);
    totalSamples += entry.measurements.length;
    if (entry.measurements.some((capacity) => !Number.isSafeInteger(capacity) || capacity < 1_000 || capacity > MAX_CAPACITY_MICRO_AH)) {
      throw new LifecycleNotebookError("Saved notebook data has an invalid capacity measurement.", "invalid");
    }
    return {
      id: entry.id,
      name: entry.name,
      procedure: entry.procedure,
      measurements: [...entry.measurements] as number[],
    };
  });
  if (totalSamples > MAX_LIFECYCLE_SAMPLES) {
    throw new LifecycleNotebookError("Saved notebook data exceeds the 50,000-measurement limit.", "invalid");
  }
  return { schemaVersion: 1, experiments };
}

export function parseCapacityMilliAh(raw: string): number {
  const value = raw.trim();
  const match = /^(0|[1-9][0-9]{0,4})(?:\.([0-9]{1,3}))?$/.exec(value);
  if (!match) throw new LifecycleNotebookError("Enter mAh as a decimal with up to three fractional digits.", "input");
  const whole = Number(match[1]);
  const fractional = Number((match[2] ?? "").padEnd(3, "0"));
  const capacityMicroAh = whole * 1000 + fractional;
  if (!Number.isSafeInteger(capacityMicroAh) || capacityMicroAh < 1000 || capacityMicroAh > MAX_CAPACITY_MICRO_AH) {
    throw new LifecycleNotebookError("Capacity must be between 1 and 40,000 mAh.", "input");
  }
  return capacityMicroAh;
}

export function loadLifecycleStore(storage: Pick<Storage, "getItem">): LoadedLifecycleStore {
  let raw: string | null;
  try {
    raw = storage.getItem(LIFECYCLE_STORAGE_KEY);
  } catch {
    throw new LifecycleNotebookError("Browser storage is unavailable in this context.", "unavailable");
  }
  if (raw === null) return { raw: null, value: EMPTY_LIFECYCLE_STORE };
  if (raw.length > LIFECYCLE_STORAGE_LIMIT) {
    throw new LifecycleNotebookError("Saved notebook data exceeds its size limit.", "invalid");
  }
  try {
    return { raw, value: validateStore(JSON.parse(raw)) };
  } catch (error) {
    if (error instanceof LifecycleNotebookError) throw error;
    throw new LifecycleNotebookError("Saved notebook data is not valid JSON.", "invalid");
  }
}

export function validateLifecycleStore(value: unknown): LifecycleNotebookStore {
  return validateStore(value);
}

export async function writeLifecycleStore(
  storage: Pick<Storage, "getItem" | "setItem">,
  locks: LifecycleLockManager | undefined,
  expectedRaw: string | null,
  nextValue: unknown,
): Promise<string> {
  if (!locks) throw new LifecycleNotebookError("This browser cannot coordinate local notebook writes.", "unavailable");
  let next: LifecycleNotebookStore;
  try {
    next = validateStore(nextValue);
  } catch (error) {
    if (error instanceof LifecycleNotebookError) throw error;
    throw new LifecycleNotebookError("Notebook update failed validation.", "input");
  }
  const serialized = JSON.stringify(next);
  if (serialized.length > LIFECYCLE_STORAGE_LIMIT) {
    throw new LifecycleNotebookError("The notebook storage limit has been reached.", "limit");
  }

  try {
    return await locks.request(LIFECYCLE_STORAGE_KEY, { mode: "exclusive" }, () => {
      if (storage.getItem(LIFECYCLE_STORAGE_KEY) !== expectedRaw) {
        throw new LifecycleNotebookError("Notebook data changed in another tab. Reload it before saving.", "conflict");
      }
      storage.setItem(LIFECYCLE_STORAGE_KEY, serialized);
      return serialized;
    });
  } catch (error) {
    if (error instanceof LifecycleNotebookError) throw error;
    throw new LifecycleNotebookError("Browser storage could not save this notebook. Your form entries are still here.", "unavailable");
  }
}

export async function clearCorruptLifecycleStore(
  storage: Pick<Storage, "getItem" | "removeItem">,
  locks: LifecycleLockManager | undefined,
  expectedRaw: string,
): Promise<void> {
  if (!locks) throw new LifecycleNotebookError("This browser cannot safely coordinate local storage recovery.", "unavailable");
  try {
    await locks.request(LIFECYCLE_STORAGE_KEY, { mode: "exclusive" }, () => {
      if (storage.getItem(LIFECYCLE_STORAGE_KEY) !== expectedRaw) {
        throw new LifecycleNotebookError("Saved data changed in another tab. Reload before recovery.", "conflict");
      }
      storage.removeItem(LIFECYCLE_STORAGE_KEY);
    });
  } catch (error) {
    if (error instanceof LifecycleNotebookError) throw error;
    throw new LifecycleNotebookError("Browser storage could not be cleared.", "unavailable");
  }
}
