import { describe, expect, it } from "vitest";
import { estimateLifecyclePrefix } from "@/lib/lifecycle-estimator";

const baseline = 1_000_000;

describe("lifecycle estimator parity with the canonical Python rules", () => {
  it("matches golden Theil–Sen and OLS outputs at every pinned NASA forecast origin", async () => {
    const series = await import("@/data/research/nasa-rw1-reference-capacity.jcs.json");
    const report = await import("@/data/research/nasa-rw1-capacity-benchmark.jcs.json");
    for (const cell of report.cells) {
      const capacities = series.cells.find((entry) => entry.cellId === cell.cellId)?.measurements.map((entry) => entry.capacityMicroAh);
      expect(capacities).toBeDefined();
      const threshold = capacities!.findIndex((capacity) => 5 * capacity <= 4 * capacities![0]);
      for (const model of ["theil_sen", "ols"] as const) {
        const comparison = model === "theil_sen" ? cell.theilSen : cell.ols;
        expect(comparison.forecasts).toHaveLength(threshold);
        for (const row of comparison.forecasts) {
          const forecast = estimateLifecyclePrefix(capacities!.slice(0, row.originIndex + 1), capacities![0], model);
          expect(forecast.originIndex).toBe(row.originIndex);
          expect(forecast.status).toBe(row.status);
          expect(forecast.historyCount).toBe(row.historyCount);
          expect(forecast.originSohPercent).toBeCloseTo(row.originSohPercent, 12);
          if (row.predictedAdditionalReferenceOccasions === null) {
            expect(forecast.predictedAdditionalReferenceOccasions).toBeNull();
          } else {
            expect(forecast.predictedAdditionalReferenceOccasions).toBeCloseTo(row.predictedAdditionalReferenceOccasions, 12);
          }
        }
      }
    }
  });

  it("keeps exact threshold sticky after rebound and never treats 800,001 as crossed", () => {
    expect(estimateLifecyclePrefix([baseline, 800_000, 900_000], baseline, "theil_sen").status).toBe("threshold_reached");
    expect(estimateLifecyclePrefix([baseline, 800_001], baseline, "theil_sen").status).toBe("insufficient_evidence");
  });

  it("uses the latest 25 points for fitting but all earlier points for sticky threshold", () => {
    const history = [baseline, 800_000, ...Array.from({ length: 24 }, () => 900_000)];
    const sticky = estimateLifecyclePrefix(history, baseline, "theil_sen");
    expect(sticky.status).toBe("threshold_reached");
    expect(sticky.originIndex).toBe(25);
    expect(sticky.historyCount).toBe(history.length);
  });

  it("uses exact decline, minimum-history and inclusive span gates", () => {
    expect(estimateLifecyclePrefix([baseline, 980_000, 960_000, 940_000], baseline, "theil_sen").status).toBe("insufficient_evidence");
    const spanBoundary = [1_000_000, 975_000, 950_000, 925_000, 900_000];
    const point = estimateLifecyclePrefix(spanBoundary, baseline, "theil_sen");
    expect(point.status).toBe("point_estimate");
    expect(point.predictedAdditionalReferenceOccasions).toBeCloseTo(4, 12);
  });

  it("distinguishes exactly one percentage point from a just-below decline", () => {
    const exactlyOnePp = [100, 99, 99, 98, 99, 98].map((value) => value * 10_000);
    const justUnderOnePp = [100, 99, 99, 98, 99, 98.01].map((value) => Math.round(value * 10_000));
    expect(estimateLifecyclePrefix(exactlyOnePp, baseline, "theil_sen").status).not.toBe("insufficient_evidence");
    expect(estimateLifecyclePrefix(justUnderOnePp, baseline, "theil_sen").status).toBe("insufficient_evidence");
  });

  it("rejects invalid capacities and model identifiers", () => {
    expect(() => estimateLifecyclePrefix([baseline, 0], baseline, "ols")).toThrow(RangeError);
    expect(() => estimateLifecyclePrefix([baseline], baseline, "random" as "ols")).toThrow(RangeError);
  });
});
