export type LifecycleModel = "theil_sen" | "ols";
export type LifecycleForecastStatus =
  | "insufficient_evidence"
  | "outside_observed_horizon"
  | "point_estimate"
  | "threshold_reached";

export interface LifecycleForecast {
  status: LifecycleForecastStatus;
  historyCount: number;
  originIndex: number;
  originSohPercent: number;
  predictedAdditionalReferenceOccasions: number | null;
  slopeSohPerOccasion: number | null;
}

function median(values: number[]): number {
  const ordered = [...values].sort((left, right) => left - right);
  const middle = Math.floor(ordered.length / 2);
  if (ordered.length % 2 === 1) return ordered[middle];
  return (ordered[middle - 1] + ordered[middle]) / 2;
}

function pairwiseMedianSlope(soh: number[]): number {
  const slopes: number[] = [];
  for (let left = 0; left < soh.length; left += 1) {
    for (let right = left + 1; right < soh.length; right += 1) {
      slopes.push((soh[right] - soh[left]) / (right - left));
    }
  }
  return median(slopes);
}

function leastSquaresSlope(soh: number[]): number {
  const xMean = (soh.length - 1) / 2;
  const yMean = soh.reduce((sum, value) => sum + value, 0) / soh.length;
  let numerator = 0;
  let denominator = 0;
  for (let index = 0; index < soh.length; index += 1) {
    const centeredX = index - xMean;
    numerator += centeredX * (soh[index] - yMean);
    denominator += centeredX * centeredX;
  }
  return numerator / denominator;
}

function emptyForecast(
  status: Exclude<LifecycleForecastStatus, "point_estimate">,
  historyCount: number,
  originIndex: number,
  originSohPercent: number,
): LifecycleForecast {
  return {
    status,
    historyCount,
    originIndex,
    originSohPercent,
    predictedAdditionalReferenceOccasions: null,
    slopeSohPerOccasion: null,
  };
}

export function estimateLifecyclePrefix(
  capacityMicroAh: readonly number[],
  baselineMicroAh: number,
  model: LifecycleModel,
): LifecycleForecast {
  if (!Number.isSafeInteger(baselineMicroAh) || baselineMicroAh < 1) {
    throw new RangeError("Baseline capacity must be a positive safe integer in micro-Ah.");
  }
  if (capacityMicroAh.length < 1 || capacityMicroAh.some((value) => !Number.isSafeInteger(value) || value < 1)) {
    throw new RangeError("Capacity history must contain positive safe integers in micro-Ah.");
  }
  if (model !== "theil_sen" && model !== "ols") throw new RangeError("Unknown lifecycle estimator.");

  const fullPrefix = [...capacityMicroAh];
  const originIndex = fullPrefix.length - 1;
  const originCapacity = fullPrefix[fullPrefix.length - 1];
  const originSohPercent = (100 * originCapacity) / baselineMicroAh;
  if (fullPrefix.some((value) => 5 * value <= 4 * baselineMicroAh)) {
    return emptyForecast("threshold_reached", fullPrefix.length, originIndex, originSohPercent);
  }

  const fittingPrefix = fullPrefix.slice(-25);
  const soh = fittingPrefix.map((value) => (100 * value) / baselineMicroAh);
  const historyCount = soh.length;
  const groupSize = Math.floor(historyCount / 3);
  const insufficient = () => emptyForecast("insufficient_evidence", historyCount, originIndex, originSohPercent);
  if (historyCount < 5 || groupSize < 1 || historyCount - 1 < 4) return insufficient();

  const firstGroup = soh.slice(0, groupSize);
  const lastGroup = soh.slice(historyCount - groupSize);
  if (median(firstGroup) - median(lastGroup) < 1) return insufficient();

  const slope = model === "theil_sen" ? pairwiseMedianSlope(soh) : leastSquaresSlope(soh);
  if (!Number.isFinite(slope) || slope >= 0) return insufficient();

  const predictedAdditionalReferenceOccasions = (soh[historyCount - 1] - 80) / -slope;
  if (!Number.isFinite(predictedAdditionalReferenceOccasions) || predictedAdditionalReferenceOccasions <= 0) {
    return insufficient();
  }
  if (predictedAdditionalReferenceOccasions > historyCount - 1) {
    return {
      ...emptyForecast("outside_observed_horizon", historyCount, originIndex, originSohPercent),
      predictedAdditionalReferenceOccasions,
      slopeSohPerOccasion: slope,
    };
  }
  return {
    status: "point_estimate",
    historyCount,
    originIndex,
    originSohPercent,
    predictedAdditionalReferenceOccasions,
    slopeSohPerOccasion: slope,
  };
}

