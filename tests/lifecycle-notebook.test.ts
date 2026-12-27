import { describe, expect, it } from "vitest";
import {
  clearCorruptLifecycleStore,
  LIFECYCLE_STORAGE_KEY,
  type LifecycleLockManager,
  loadLifecycleStore,
  LifecycleNotebookError,
  parseCapacityMilliAh,
  validateLifecycleStore,
  writeLifecycleStore,
  type LifecycleNotebookStore,
} from "@/lib/lifecycle-notebook";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

function lockManager(): LifecycleLockManager {
  return {
    request: async <T>(_name: string, _options: { mode: "exclusive" }, callback: () => T | Promise<T>) => callback(),
  };
}

const validNotebook: LifecycleNotebookStore = {
  schemaVersion: 1,
  experiments: [{
    id: "6e80b940-b90b-40af-b015-fb5ea704fcde",
    name: "Bench cell 01",
    procedure: "CAP-REF v1 / SOP 2",
    measurements: [2_500_000],
  }],
};

describe("local lifecycle notebook boundaries", () => {
  it("converts canonical decimal mAh strings to integer micro-Ah without floating rounding", () => {
    expect(parseCapacityMilliAh(" 1 ")).toBe(1_000);
    expect(parseCapacityMilliAh("2500.1")).toBe(2_500_100);
    expect(parseCapacityMilliAh("1.001")).toBe(1_001);
    expect(parseCapacityMilliAh("40000")).toBe(40_000_000);
    for (const input of ["0", "0.001", "40000.001", "01", "1.0000", "1e3", "+1", "1,000", "1."]) {
      expect(() => parseCapacityMilliAh(input)).toThrow(LifecycleNotebookError);
    }
  });

  it("rejects malformed persisted data and can remove only the snapshotted key", async () => {
    const storage = memoryStorage({ [LIFECYCLE_STORAGE_KEY]: "not-json" });
    try {
      loadLifecycleStore(storage);
      throw new Error("Expected corrupt data to be rejected.");
    } catch (error) {
      expect(error).toBeInstanceOf(LifecycleNotebookError);
    }
    await clearCorruptLifecycleStore(storage, lockManager(), "not-json");
    expect(storage.getItem(LIFECYCLE_STORAGE_KEY)).toBeNull();
  });

  it("rejects stale notebook writes and stale recovery without overwriting concurrent data", async () => {
    const externalValue = JSON.stringify({ schemaVersion: 1, experiments: [] });
    const storage = memoryStorage({ [LIFECYCLE_STORAGE_KEY]: externalValue });
    await expect(writeLifecycleStore(storage, lockManager(), null, validNotebook)).rejects.toMatchObject({ kind: "conflict" });
    await expect(clearCorruptLifecycleStore(storage, lockManager(), "stale raw data")).rejects.toMatchObject({ kind: "conflict" });
    expect(storage.getItem(LIFECYCLE_STORAGE_KEY)).toBe(externalValue);
  });

  it("writes exact storage data before callers can publish new state", async () => {
    const storage = memoryStorage();
    const serialized = await writeLifecycleStore(storage, lockManager(), null, validNotebook);
    expect(storage.getItem(LIFECYCLE_STORAGE_KEY)).toBe(serialized);
    expect(loadLifecycleStore(storage).value).toEqual(validNotebook);
  });

  it("does not mutate an existing notebook baseline or permit empty measurement histories", () => {
    expect(() => validateLifecycleStore({
      schemaVersion: 1,
      experiments: [{ ...validNotebook.experiments[0], measurements: [] }],
    })).toThrow(LifecycleNotebookError);
  });

  it("does not treat a failed quota write as a successful local update", async () => {
    const storage = memoryStorage();
    storage.setItem = () => { throw new DOMException("Storage full", "QuotaExceededError"); };
    await expect(writeLifecycleStore(storage, lockManager(), null, validNotebook)).rejects.toMatchObject({ kind: "unavailable" });
    expect(storage.getItem(LIFECYCLE_STORAGE_KEY)).toBeNull();
  });
});
