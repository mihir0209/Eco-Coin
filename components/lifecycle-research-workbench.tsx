"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  BadgeCheck,
  Beaker,
  BookOpenText,
  Check,
  ChevronDown,
  ChevronUp,
  CircleHelp,
  Download,
  FileDown,
  FlaskConical,
  LoaderCircle,
  LockKeyhole,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import {
  estimateLifecyclePrefix,
  type LifecycleForecast,
  type LifecycleModel,
  type LifecycleForecastStatus,
} from "@/lib/lifecycle-estimator";
import {
  clearCorruptLifecycleStore,
  LifecycleNotebookError,
  loadLifecycleStore,
  LIFECYCLE_STORAGE_KEY,
  MAX_LIFECYCLE_NOTEBOOKS,
  MAX_LIFECYCLE_SAMPLES,
  MAX_NOTEBOOK_MEASUREMENTS,
  parseCapacityMilliAh,
  validateLifecycleStore,
  writeLifecycleStore,
  type LifecycleExperiment,
  type LifecycleLockManager,
  type LifecycleNotebookStore,
} from "@/lib/lifecycle-notebook";

interface MeasurementPoint {
  referenceIndex: number;
  sourceStepIndex: number;
  referenceDate: string;
  capacityMicroAh: number;
}

interface CellSeries {
  cellId: string;
  archiveMember: string;
  sourceSha256: string;
  measurements: MeasurementPoint[];
}

interface CapacityArtifact {
  schemaVersion: number;
  source: {
    archiveMd5: string;
    archiveSha256: string;
    license: string;
    zenodoRecord: string;
  };
  toolchain: {
    architecture: string;
    numpy: string;
    platform: string;
    python: string;
    rfc8785: string;
    scipy: string;
  };
  cells: CellSeries[];
}

interface OriginForecastRow {
  historyCount: number;
  originIndex: number;
  originSohPercent: number;
  predictedAdditionalReferenceOccasions: number | null;
  status: LifecycleForecastStatus;
}

interface ReportModel {
  firstAtOrBelow80Index?: number;
  forecasts: OriginForecastRow[];
  horizonBins: Array<{
    bin: string;
    interpolatedTargetMae: number | null;
    observedIntervalDistanceMae: number | null;
    originCount: number;
    pointForecastDenominator: number;
    statusCounts: Record<string, number>;
  }>;
  measuredCapacityBracketIndices?: number[];
  scoringIntervalIndices?: number[];
  interpolatedScoringIndex?: number;
  outcome: "observed_threshold_crossing" | "right_censored";
  statusCounts: Record<string, number>;
}

interface CellReport {
  baselineCapacityMicroAh: number;
  cellId: string;
  ols: ReportModel;
  theilSen: ReportModel;
}

interface BenchmarkArtifact {
  schemaVersion: number;
  sourceArtifactSha256: string;
  forecastUnit: string;
  cells: CellReport[];
  unweightedCellMacroMean: Record<string, Array<{
    bin: string;
    cellCount: number;
    unweightedMeanInterpolatedTargetMae: number | null;
    unweightedMeanObservedIntervalDistanceMae: number | null;
  }>>;
}

type NotebookMode = "closed" | "create" | "observe";
interface WorkbenchProps {
  series: CapacityArtifact;
  benchmark: BenchmarkArtifact;
  fixtureHashes: { series: string; benchmark: string };
}

interface CellDisplay {
  cellId: string;
  sourceReferenceCount: number;
  thresholdIndex: number | null;
  points: MeasurementPoint[];
}

const CELL_SHA256 = {
  RW9: "8169a09a539f350dcffa51a3fa3865279c57d627e80c6ad4ba53960399bea4a1",
  RW10: "7c53dae256f93f161d19366e352d84f3be51ffe3cc63f096b03092f9d571fdd7",
  RW11: "2bf4342813c7977dea3020263540147dab90e58112bd029e7667fe82a5614992",
  RW12: "b69c3c006aaae292c0afd96e63be3afd944e244a486cc2e80d13ed96a0762103",
} as const;

const EXPECTED_CELLS = [
  ["RW9", 80, 14],
  ["RW10", 77, 14],
  ["RW11", 77, 13],
  ["RW12", 76, 34],
] as const;
const EXPECTED_SERIES_SHA256 = "466ca3cead7a1d9e7036ceb8c72d95af2489bb4000a3580b418fde55e86ac262";
const EXPECTED_REPORT_SHA256 = "ee8420dadaa8b0193e7631cb430502bc58a5d31a2fff0feef9df82d9c477b8e5";

const statusLabel: Record<LifecycleForecastStatus, string> = {
  insufficient_evidence: "More measured history needed",
  outside_observed_horizon: "Trend points beyond observed span",
  point_estimate: "Trend estimate available",
  threshold_reached: "80% threshold already measured",
};

const modelName: Record<LifecycleModel, string> = {
  theil_sen: "Theil–Sen trend",
  ols: "OLS comparison",
};

function formatForecast(value: number): string {
  return value.toFixed(2);
}

function formatCapacity(microAh: number): string {
  const milliAh = microAh / 1000;
  return milliAh.toLocaleString("en-US", { maximumFractionDigits: 3 });
}

function formatPercent(value: number): string {
  return value.toFixed(1);
}

function formatError(value: number | null | undefined): string {
  return value === null || value === undefined ? "No eligible forecast" : `${value.toFixed(2)} tests`;
}

function formatStatusCounts(counts: Record<string, number>): string {
  return `Point ${counts.point_estimate ?? 0} · Outside span ${counts.outside_observed_horizon ?? 0} · Insufficient ${counts.insufficient_evidence ?? 0}`;
}

function fixtureIssues(series: CapacityArtifact, benchmark: BenchmarkArtifact, fixtureHashes: WorkbenchProps["fixtureHashes"]): string[] {
  const issues: string[] = [];
  if (series.schemaVersion !== 1 || series.cells.length !== 4 || benchmark.schemaVersion !== 1 || benchmark.cells.length !== 4) {
    return ["The bundled reference files do not have the expected version or cell count."];
  }

  if (fixtureHashes.series !== EXPECTED_SERIES_SHA256 || fixtureHashes.benchmark !== EXPECTED_REPORT_SHA256 ||
      benchmark.sourceArtifactSha256 !== EXPECTED_SERIES_SHA256 ||
      series.source.archiveSha256 !== "b4bdaf590b45c2e784174d1ad6e1556cac7b806fe5c0472092112fba46e96675") {
    issues.push("The bundled series and benchmark do not match their pinned byte hashes/source.");
  }

  for (let index = 0; index < EXPECTED_CELLS.length; index += 1) {
    const [expectedId, expectedCount, expectedCrossing] = EXPECTED_CELLS[index];
    const cell = series.cells[index];
    const report = benchmark.cells[index];
    if (!cell || !report || cell.cellId !== expectedId || report.cellId !== expectedId ||
        cell.measurements.length !== expectedCount || report.baselineCapacityMicroAh !== cell.measurements[0]?.capacityMicroAh ||
        cell.sourceSha256 !== CELL_SHA256[expectedId as keyof typeof CELL_SHA256]) {
      issues.push(`${expectedId} does not match its pinned cell/member/hash/count.`);
      continue;
    }
    const capacities = cell.measurements.map((measurement) => measurement.capacityMicroAh);
    const firstCrossing = capacities.findIndex((capacity) => 5 * capacity <= 4 * capacities[0]);
    if (firstCrossing !== expectedCrossing || report.theilSen.firstAtOrBelow80Index !== expectedCrossing) {
      issues.push(`${expectedId} does not match its pinned first-crossing index.`);
    }
    const cutoff = firstCrossing < 0 ? capacities.length : firstCrossing;
    for (const model of ["theil_sen", "ols"] as const) {
      const rows = model === "theil_sen" ? report.theilSen.forecasts : report.ols.forecasts;
      if (rows.length !== cutoff || rows.some((row, origin) => row.originIndex !== origin)) {
        issues.push(`${expectedId} ${model} report does not have every expected as-of-prefix origin.`);
        continue;
      }
      for (const row of rows) {
        const forecast = estimateLifecyclePrefix(capacities.slice(0, row.originIndex + 1), capacities[0], model);
        if (forecast.status !== row.status || forecast.historyCount !== row.historyCount ||
            Math.abs(forecast.originSohPercent - row.originSohPercent) > 1e-12 ||
            !sameOptionalNumber(forecast.predictedAdditionalReferenceOccasions, row.predictedAdditionalReferenceOccasions)) {
          issues.push(`${expectedId} ${model} output differs at origin ${row.originIndex}.`);
          break;
        }
      }
    }
  }
  return issues;
}

function labModel(
  measurements: number[],
  model: LifecycleModel,
): LifecycleForecast {
  return estimateLifecyclePrefix(measurements, measurements[0], model);
}

function buildCellDisplay(cell: CellSeries): CellDisplay {
  const baseline = cell.measurements[0].capacityMicroAh;
  const thresholdIndex = cell.measurements.findIndex((point) => 5 * point.capacityMicroAh <= 4 * baseline);
  return {
    cellId: cell.cellId,
    sourceReferenceCount: cell.measurements.length,
    thresholdIndex: thresholdIndex < 0 ? null : thresholdIndex,
    points: cell.measurements,
  };
}

function sampleForecast(
  cell: CellSeries,
  report: CellReport,
  origin: number,
  model: LifecycleModel,
): LifecycleForecast {
  const result = estimateLifecyclePrefix(
    cell.measurements.slice(0, origin + 1).map((measurement) => measurement.capacityMicroAh),
    report.baselineCapacityMicroAh,
    model,
  );
  const reference = (model === "theil_sen" ? report.theilSen : report.ols).forecasts.find((row) => row.originIndex === origin);
  if (!reference || reference.status !== result.status || reference.historyCount !== result.historyCount ||
      reference.originSohPercent !== result.originSohPercent ||
      !sameOptionalNumber(reference.predictedAdditionalReferenceOccasions, result.predictedAdditionalReferenceOccasions)) {
    throw new Error(`Forecast parity failed for ${cell.cellId} origin ${origin} (${model}).`);
  }
  return result;
}

function sameOptionalNumber(left: number | null, right: number | null): boolean {
  return left === right || (typeof left === "number" && typeof right === "number" && Math.abs(left - right) <= 1e-12);
}

function MeasuredDataTable({
  cell,
  baselineMicroAh,
  originIndex,
}: {
  cell: CellSeries;
  baselineMicroAh: number;
  originIndex: number;
}) {
  const [page, setPage] = useState(0);
  const pageSize = 20;
  const pageCount = Math.max(1, Math.ceil(cell.measurements.length / pageSize));
  const start = page * pageSize;
  const visibleMeasurements = cell.measurements.slice(start, start + pageSize);
  return (
    <div className="forecast-table-scroll measured-data-scroll">
      <table className="forecast-table measured-data-table">
        <caption>Every plotted observation and its source index for NASA cell {cell.cellId}</caption>
        <thead>
          <tr><th scope="col">Test index</th><th scope="col">Measured capacity</th><th scope="col">Normalized state</th><th scope="col">Reference origin</th><th scope="col">Evidence timing</th></tr>
        </thead>
        <tbody>
          {visibleMeasurements.map((measurement) => {
            const percentage = (100 * measurement.capacityMicroAh) / baselineMicroAh;
            return (
              <tr key={`${cell.cellId}-${measurement.referenceIndex}`}>
                <th scope="row">{measurement.referenceIndex}</th>
                <td>{formatCapacity(measurement.capacityMicroAh)} mAh</td>
                <td>{formatPercent(percentage)}%</td>
                <td>{measurement.referenceIndex === originIndex ? "Selected forecast origin" : "Observed reference test"}</td>
                <td>{measurement.referenceIndex > originIndex ? "Hindsight · after origin" : "Available at origin"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="table-pagination" aria-label={`NASA cell ${cell.cellId} observation table pages`}>
        <span>Tests {start + 1}–{Math.min(start + pageSize, cell.measurements.length)} of {cell.measurements.length}</span>
        <div>
          <button type="button" className="secondary-action" disabled={page === 0} aria-label="Previous measurements" onClick={() => setPage((current) => Math.max(0, current - 1))}>Previous measurements</button>
          <span>Page {page + 1} of {pageCount}</span>
          <button type="button" className="secondary-action" disabled={page >= pageCount - 1} aria-label="Next measurements" onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}>Next measurements</button>
        </div>
      </div>
    </div>
  );
}

function requireBrowserLocks(): LifecycleLockManager | null {
  if (typeof navigator === "undefined" || !("locks" in navigator)) return null;
  return navigator.locks as LifecycleLockManager;
}

function formatStorageError(error: unknown): { kind: LifecycleNotebookError["kind"]; message: string } {
  if (error instanceof LifecycleNotebookError) return { kind: error.kind, message: error.message };
  return { kind: "unavailable", message: "The notebook could not be saved in this browser." };
}

function Chart({
  points,
  baselineMicroAh,
  originIndex,
  forecast,
  thresholdIndex,
  className = "",
  title,
  crossIndex,
}: {
  points: MeasurementPoint[];
  baselineMicroAh: number;
  originIndex: number;
  forecast: LifecycleForecast;
  thresholdIndex: number | null;
  className?: string;
  title: string;
  crossIndex?: number | null;
}) {
  const width = 720;
  const height = 312;
  const plot = { left: 56, right: 20, top: 24, bottom: 46 };
  const xWidth = width - plot.left - plot.right;
  const yHeight = height - plot.top - plot.bottom;
  const observedSoh = points.map((point) => (100 * point.capacityMicroAh) / baselineMicroAh);
  const forecastEnd = forecast.status === "point_estimate" && forecast.predictedAdditionalReferenceOccasions !== null
    ? originIndex + forecast.predictedAdditionalReferenceOccasions
    : null;
  const xDomain = Math.max(points.length - 1, forecastEnd ?? 0, originIndex + 2, 1);
  const topValue = Math.max(104, Math.ceil(Math.max(...observedSoh, 100) / 5) * 5);
  const bottomValue = Math.min(55, Math.floor((Math.min(...observedSoh, 80) - 4) / 5) * 5);
  const xAt = (index: number) => plot.left + (index / xDomain) * xWidth;
  const yAt = (value: number) => plot.top + ((topValue - value) / (topValue - bottomValue)) * yHeight;
  const originSoh = observedSoh[originIndex];
  const ticks = [100, 90, 80, 70, 60].filter((value) => value <= topValue && value >= bottomValue);
  const measuredLine = points.map((point, index) => `${index === 0 ? "M" : "L"} ${xAt(point.referenceIndex).toFixed(1)} ${yAt(observedSoh[index]).toFixed(1)}`).join(" ");
  const futureLine = forecastEnd === null ? "" : `M ${xAt(originIndex).toFixed(1)} ${yAt(originSoh).toFixed(1)} L ${xAt(forecastEnd).toFixed(1)} ${yAt(80).toFixed(1)}`;
  const bracketingLine = thresholdIndex === null
    ? ""
    : `M ${xAt(Math.max(0, thresholdIndex - 1)).toFixed(1)} ${yAt(observedSoh[Math.max(0, thresholdIndex - 1)]).toFixed(1)} L ${xAt(thresholdIndex).toFixed(1)} ${yAt(observedSoh[thresholdIndex]).toFixed(1)}`;

  return (
    <figure className={`capacity-chart ${className}`}>
      <figcaption className="chart-caption">{title}</figcaption>
      <div className="chart-scroll" role="group" aria-label={`${title}. Scroll horizontally to view the plotted capacity history.`}>
        <svg
          className="chart-svg"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-labelledby={`${title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-description`}
          preserveAspectRatio="none"
        >
          <desc id={`${title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-description`}>
            Measured state of health versus reference measurement index. The first capacity is 100 percent. The dashed horizontal rule is the experimental 80 percent threshold. The vertical marker is the current forecast origin. The dashed trend extension is an estimator output, not a measured future result.
          </desc>
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="chart-grid-line" x1={plot.left} x2={width - plot.right} y1={yAt(tick)} y2={yAt(tick)} />
              <text className="chart-tick" x={plot.left - 10} y={yAt(tick) + 4} textAnchor="end">{tick}%</text>
            </g>
          ))}
          {[0, Math.floor((points.length - 1) / 2), points.length - 1].filter((value, index, all) => all.indexOf(value) === index).map((tick) => (
            <g key={tick}>
              <line className="chart-x-tick-line" x1={xAt(tick)} x2={xAt(tick)} y1={plot.top + yHeight} y2={plot.top + yHeight + 5} />
              <text className="chart-tick" x={xAt(tick)} y={height - 15} textAnchor="middle">{tick}</text>
            </g>
          ))}
          <text className="chart-axis-label" x={plot.left + xWidth / 2} y={height - 1} textAnchor="middle">Reference measurement index</text>
          <line className="threshold-line" x1={plot.left} x2={width - plot.right} y1={yAt(80)} y2={yAt(80)} />
          <text className="threshold-label" x={width - plot.right - 5} y={yAt(80) - 7} textAnchor="end">80% experimental threshold</text>
          {points.length > 1 && <path className="observed-path" d={measuredLine} />}
          {crossIndex !== null && crossIndex !== undefined && crossIndex > 0 && (
            <path className="crossing-path" d={bracketingLine} />
          )}
          {forecastEnd !== null && (
            <path className="forecast-path" d={futureLine} />
          )}
          <line className="origin-line" x1={xAt(originIndex)} x2={xAt(originIndex)} y1={plot.top} y2={plot.top + yHeight} />
          {points.map((point, index) => {
            const isOrigin = index === originIndex;
            const isHindsight = index > originIndex;
            return (
              <circle
                key={point.referenceIndex}
                className={isOrigin ? "observation-dot observation-dot-origin" : isHindsight ? "observation-dot observation-dot-hindsight" : "observation-dot"}
                cx={xAt(index)}
                cy={yAt(observedSoh[index])}
                r={isOrigin ? 5.5 : 4}
              />
            );
          })}
          {forecastEnd !== null && (
            <circle className="forecast-endpoint" cx={xAt(forecastEnd)} cy={yAt(80)} r={6} />
          )}
        </svg>
      </div>
      <p className="chart-caption chart-caption-bottom">Index is a test count. Values to the right of the gold origin are hindsight.</p>
    </figure>
  );
}

function ModelSummary({
  model,
  result,
}: {
  model: LifecycleModel;
  result: LifecycleForecast;
}) {
  return (
    <section className={`model-summary model-summary-${result.status}`} aria-live="polite">
      <div className="model-summary-topline">
        <span className="model-name">{modelName[model]}</span>
        <span className={`status-pill status-pill-${result.status}`}>{statusLabel[result.status]}</span>
      </div>
      {result.status === "point_estimate" && result.predictedAdditionalReferenceOccasions !== null ? (
        <p className="model-estimate">
          {formatForecast(result.predictedAdditionalReferenceOccasions)}
          <span>additional reference tests</span>
        </p>
      ) : (
        <p className="model-detail">{result.status === "outside_observed_horizon"
          ? "The trend extrapolates beyond the count of tests available in this prefix."
          : result.status === "threshold_reached"
            ? "A measured capacity is already at or below 80% of baseline; earlier points remain historical estimates."
            : "This prefix does not pass the minimum trend evidence gates."}</p>
      )}
      <p className="model-footnote">
        Origin test #{result.originIndex} · {formatPercent(result.originSohPercent)}% measured SOH at origin
        {result.slopeSohPerOccasion === null ? "" : ` · slope ${result.slopeSohPerOccasion.toFixed(3)} pp/test`}
      </p>
    </section>
  );
}

function HindsightNote({ thresholdIndex, origin }: { thresholdIndex: number | null; origin: number }) {
  if (thresholdIndex === null) {
    return <p className="evidence-note"><span className="evidence-note-dot" /> No 80% crossing is measured in this history.</p>;
  }
  if (thresholdIndex <= origin) {
    return <p className="evidence-note evidence-note-crossed"><span className="evidence-note-dot" /> The 80% threshold was measured by origin #{thresholdIndex}. A forecast from later points is suppressed.</p>;
  }
  return <p className="evidence-note"><span className="evidence-note-dot" /> First measured threshold crossing is #{thresholdIndex} — hindsight beyond the selected origin #{origin}, not part of the forecast.</p>;
}

function ForecastTable({ results }: { results: Array<{ cellId: string; model: LifecycleModel; forecast: LifecycleForecast }> }) {
  return (
    <div className="forecast-table-scroll">
      <table className="forecast-table">
        <caption>Current model results at the selected prefix</caption>
        <thead>
          <tr><th scope="col">Cell</th><th scope="col">Model</th><th scope="col">At origin</th><th scope="col">Estimate</th><th scope="col">Evidence</th></tr>
        </thead>
        <tbody>
          {results.map(({ cellId, model, forecast }) => (
            <tr key={`${cellId}-${model}`}>
              <th scope="row">{cellId}</th>
              <td>{modelName[model]}</td>
              <td>{formatPercent(forecast.originSohPercent)}% · {statusLabel[forecast.status]}</td>
              <td>{forecast.predictedAdditionalReferenceOccasions === null ? "—" : `${formatForecast(forecast.predictedAdditionalReferenceOccasions)} tests`}</td>
              <td>{forecast.historyCount} prefix tests</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function LifecycleResearchWorkbench({ series, benchmark, fixtureHashes }: WorkbenchProps) {
  const dataIssues = useMemo(() => fixtureIssues(series, benchmark, fixtureHashes), [series, benchmark, fixtureHashes]);
  const cellDisplays = useMemo(() => series.cells.map(buildCellDisplay), [series]);
  const [selectedCellId, setSelectedCellId] = useState(series.cells[0]?.cellId ?? "RW9");
  const [selectedOrigin, setSelectedOrigin] = useState(0);
  const [selectedModel, setSelectedModel] = useState<LifecycleModel>("theil_sen");
  const [notebookStore, setNotebookStore] = useState<LifecycleNotebookStore | null>(null);
  const [notebookListPage, setNotebookListPage] = useState(0);
  const [labTablePage, setLabTablePage] = useState(0);
  const [storageRaw, setStorageRaw] = useState<string | null>(null);
  const [draftSnapshotRaw, setDraftSnapshotRaw] = useState<string | null>(null);
  const [storageProblem, setStorageProblem] = useState<{ kind: LifecycleNotebookError["kind"]; message: string; raw: string | null } | null>(null);
  const [mode, setMode] = useState<NotebookMode>("closed");
  const [selectedNotebookId, setSelectedNotebookId] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [procedureInput, setProcedureInput] = useState("");
  const [capacityInput, setCapacityInput] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [notebookError, setNotebookError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmCorruptClear, setConfirmCorruptClear] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [hasStaleDraft, setHasStaleDraft] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setHydrated(true);
    try {
      const loaded = loadLifecycleStore(window.localStorage);
      setNotebookStore(loaded.value);
      setStorageRaw(loaded.raw);
      setDraftSnapshotRaw(loaded.raw);
    } catch (error) {
      const problem = formatStorageError(error);
      let raw: string | null = null;
      try { raw = window.localStorage.getItem(LIFECYCLE_STORAGE_KEY); } catch { /* recovery is unavailable */ }
      setStorageProblem({ ...problem, raw });
    }

    const sync = (event: StorageEvent) => {
      if (event.key !== LIFECYCLE_STORAGE_KEY && event.key !== null) return;
      try {
        const loaded = loadLifecycleStore(window.localStorage);
        setNotebookStore(loaded.value);
        setStorageRaw(loaded.raw);
        if (mode === "closed") setDraftSnapshotRaw(loaded.raw);
        else setHasStaleDraft(true);
        setStorageProblem(null);
        setStatusMessage("Notebook changed in another tab. The latest saved data has been loaded.");
      } catch (error) {
        const problem = formatStorageError(error);
        setStorageProblem({ ...problem, raw: event.newValue });
      }
    };
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("storage", sync);
    };
  }, [mode]);

  useEffect(() => {
    if (!confirmDelete && !confirmCorruptClear) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = document.querySelector<HTMLElement>(".confirmation-dialog");
    const controls = dialog?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [];
    controls[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setConfirmDelete(false);
        setConfirmCorruptClear(false);
        setNotebookError("");
        return;
      }
      if (event.key !== "Tab" || controls.length === 0) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (trigger?.isConnected) trigger.focus();
    };
  }, [confirmDelete, confirmCorruptClear]);

  const selectedCell = series.cells.find((cell) => cell.cellId === selectedCellId) ?? series.cells[0];
  const selectedReport = benchmark.cells.find((cell) => cell.cellId === selectedCell?.cellId);
  const display = cellDisplays.find((cell) => cell.cellId === selectedCell?.cellId);
  const lastOrigin = display?.thresholdIndex === null || display?.thresholdIndex === undefined
    ? Math.max((display?.points.length ?? 1) - 1, 0)
    : Math.max(display.thresholdIndex - 1, 0);
  const clampedOrigin = Math.min(selectedOrigin, lastOrigin);
  const selectedCapacity = selectedCell?.measurements.map((measurement) => measurement.capacityMicroAh) ?? [];
  const baseline = selectedCapacity[0] ?? 1;
  const selectedForecasts = selectedCell && selectedReport && dataIssues.length === 0
    ? (['theil_sen', 'ols'] as const).map((model) => ({
      cellId: selectedCell.cellId,
      model,
      forecast: sampleForecast(selectedCell, selectedReport, clampedOrigin, model),
    }))
    : [];
  const modelResult = selectedForecasts.find((result) => result.model === selectedModel)?.forecast ??
    estimateLifecyclePrefix([baseline], baseline, selectedModel);
  const selectedNotebook = notebookStore?.experiments.find((experiment) => experiment.id === selectedNotebookId) ?? null;
  const appendNotebookId = selectedNotebook?.id ?? null;
  const appendNotebookCount = selectedNotebook?.measurements.length ?? 0;
  const labForecasts = selectedNotebook ? (['theil_sen', 'ols'] as const).map((model) => ({
    model,
    forecast: labModel(selectedNotebook.measurements, model),
  })) : [];
  const labLastCapacity = selectedNotebook?.measurements.at(-1) ?? null;
  const totalSamples = notebookStore?.experiments.reduce((sum, experiment) => sum + experiment.measurements.length, 0) ?? 0;
  const storageWritable = notebookStore !== null && storageProblem === null && requireBrowserLocks() !== null && dataIssues.length === 0;

  function selectCell(cellId: string) {
    setSelectedCellId(cellId);
    setSelectedOrigin(0);
  }

  function downloadJson(filename: string, value: unknown) {
    const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
    downloadBlob(filename, blob);
  }

  function downloadBlob(filename: string, blob: Blob) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  function submitLabelForm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!notebookStore || !storageWritable) return;
    setNotebookError("");
    const name = nameInput.trim();
    const procedure = procedureInput.trim();
    if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/u.test(name)) return setNotebookError("Use a specimen label of 1–60 characters without control characters.");
    if (!procedure || procedure.length > 80 || /[\u0000-\u001f\u007f]/u.test(procedure)) return setNotebookError("Use a procedure identifier of 1–80 characters.");
    void createNotebook();
  }

  async function createNotebook() {
    if (!notebookStore || !storageWritable || hasStaleDraft) return;
    let capacity: number;
    try {
      capacity = parseCapacityMilliAh(capacityInput);
    } catch (error) {
      setNotebookError(formatStorageError(error).message);
      return;
    }
    if (!acknowledged) {
      setNotebookError("Acknowledge the CAP-REF v1 baseline result before saving.");
      return;
    }
    if (notebookStore.experiments.length >= MAX_LIFECYCLE_NOTEBOOKS || totalSamples >= MAX_LIFECYCLE_SAMPLES) {
      setNotebookError("The browser notebook is at its experiment or sample limit.");
      return;
    }

    const notebook: LifecycleExperiment = {
      id: crypto.randomUUID(),
      name: nameInput.trim(),
      procedure: procedureInput.trim(),
      measurements: [capacity],
    };
    setSaving(true);
    setNotebookError("");
    try {
      const next = validateLifecycleStore({ ...notebookStore, experiments: [...notebookStore.experiments, notebook] });
      const written = await writeLifecycleStore(window.localStorage, requireBrowserLocks() ?? undefined, draftSnapshotRaw, next);
      setNotebookStore(next);
      setStorageRaw(written);
      setDraftSnapshotRaw(written);
      setStorageProblem(null);
      setSelectedNotebookId(notebook.id);
      setStatusMessage(`${notebook.name} baseline saved as reference test 0.`);
      setMode("closed");
      setNameInput("");
      setProcedureInput("");
      setCapacityInput("");
      setAcknowledged(false);
    } catch (error) {
      const problem = formatStorageError(error);
      setNotebookError(problem.message);
      if (problem.kind === "conflict") setStatusMessage("The saved notebook changed in another tab. Your form entries were kept; reload before trying again.");
    } finally {
      setSaving(false);
    }
  }

  async function appendMeasurement(expectedNotebookId: string, expectedCount: number) {
    if (!notebookStore || !selectedNotebook || !storageWritable || hasStaleDraft) return;
    if (selectedNotebook.id !== expectedNotebookId || selectedNotebook.measurements.length !== expectedCount) {
      setNotebookError("This saved notebook changed while the measurement form was open. Reload it before appending.");
      return;
    }
    let capacity: number;
    try {
      capacity = parseCapacityMilliAh(capacityInput);
    } catch (error) {
      setNotebookError(formatStorageError(error).message);
      return;
    }
    if (!acknowledged) {
      setNotebookError("Acknowledge this complete CAP-REF v1 result before saving.");
      return;
    }
    if (selectedNotebook.measurements.length >= MAX_NOTEBOOK_MEASUREMENTS || totalSamples >= MAX_LIFECYCLE_SAMPLES) {
      setNotebookError("The browser notebook has reached its 10,000-test or 50,000-sample limit.");
      return;
    }

    const nextNotebook = { ...selectedNotebook, measurements: [...selectedNotebook.measurements, capacity] };
    const next = validateLifecycleStore({
      ...notebookStore,
      experiments: notebookStore.experiments.map((experiment) => experiment.id === selectedNotebook.id ? nextNotebook : experiment),
    });
    setSaving(true);
    setNotebookError("");
    try {
      const written = await writeLifecycleStore(window.localStorage, requireBrowserLocks() ?? undefined, draftSnapshotRaw, next);
      setNotebookStore(next);
      setStorageRaw(written);
      setDraftSnapshotRaw(written);
      setHasStaleDraft(false);
      setStorageProblem(null);
      setStatusMessage(`${selectedNotebook.name} reference test ${nextNotebook.measurements.length - 1} saved. Both model results are updated from the new prefix.`);
      setMode("closed");
      setCapacityInput("");
      setAcknowledged(false);
    } catch (error) {
      const problem = formatStorageError(error);
      setNotebookError(problem.message);
      if (problem.kind === "conflict") setStatusMessage("The notebook changed in another tab. Your entry was kept; reload before trying again.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteNotebook() {
    if (!notebookStore || !selectedNotebook || !storageWritable) return;
    setSaving(true);
    setNotebookError("");
    const next = validateLifecycleStore({
      ...notebookStore,
      experiments: notebookStore.experiments.filter((experiment) => experiment.id !== selectedNotebook.id),
    });
    try {
      const written = await writeLifecycleStore(window.localStorage, requireBrowserLocks() ?? undefined, draftSnapshotRaw, next);
      setNotebookStore(next);
      setStorageRaw(written);
      setDraftSnapshotRaw(written);
      setSelectedNotebookId(null);
      setConfirmDelete(false);
      setStatusMessage(`${selectedNotebook.name} was deleted from this browser.`);
    } catch (error) {
      setNotebookError(formatStorageError(error).message);
    } finally {
      setSaving(false);
    }
  }

  function reloadNotebookData() {
    try {
      const loaded = loadLifecycleStore(window.localStorage);
      setNotebookStore(loaded.value);
      setStorageRaw(loaded.raw);
      setDraftSnapshotRaw(loaded.raw);
      setHasStaleDraft(false);
      setStorageProblem(null);
      setNotebookError("");
      setStatusMessage("The latest saved notebook data is loaded. Form entries were not submitted automatically.");
    } catch (error) {
      const problem = formatStorageError(error);
      let raw: string | null = null;
      try { raw = window.localStorage.getItem(LIFECYCLE_STORAGE_KEY); } catch { /* recovery is unavailable */ }
      setStorageProblem({ ...problem, raw });
    }
  }

  async function recoverCorruptData() {
    if (storageProblem?.raw === null || !storageProblem || !requireBrowserLocks()) return;
    setSaving(true);
    try {
      await clearCorruptLifecycleStore(window.localStorage, requireBrowserLocks() ?? undefined, storageProblem.raw);
      setNotebookStore({ schemaVersion: 1, experiments: [] });
      setStorageRaw(null);
      setDraftSnapshotRaw(null);
      setHasStaleDraft(false);
      setStorageProblem(null);
      setConfirmCorruptClear(false);
      setStatusMessage("Only the corrupt local notebook key was cleared. NASA research data is unchanged.");
    } catch (error) {
      const problem = formatStorageError(error);
      setStorageProblem((current) => current ? { ...current, ...problem } : null);
    } finally {
      setSaving(false);
    }
  }

  function openNotebook(nextMode: NotebookMode, notebookId?: string) {
    setNotebookError("");
    setMode(nextMode);
    setSelectedNotebookId(notebookId ?? null);
    setLabTablePage(0);
    setDraftSnapshotRaw(storageRaw);
    setCapacityInput("");
    setAcknowledged(false);
  }

  return (
    <div className="research-shell">
      <a className="skip-link" href="#research-main">Skip to the research workbench</a>
      <header className="research-header">
        <div className="research-brand">
          <div className="research-brand-mark"><Activity aria-hidden="true" /></div>
          <div>
            <p className="research-kicker">Eco-Coin / laboratory series</p>
            <p className="research-wordmark">Lifecycle research <span>bench</span></p>
          </div>
        </div>
        <div className="research-header-meta">
          <span className="local-indicator"><span /> Local browser only</span>
          <span className="research-index-label">Notebook v1 · CAP-REF v1</span>
        </div>
      </header>

      <section className="research-banner" aria-label="Research scope">
        <span className="research-banner-icon"><AlertTriangle aria-hidden="true" /></span>
        <div className="research-banner-copy">
          <strong>RESEARCH ONLY</strong>
          <span>Experimental 80% threshold · Forecast unit: additional reference-test occasions · No product-life or safety claim</span>
        </div>
        <span className="research-banner-code">LIFE / 01</span>
      </section>

      <main id="research-main" className="research-main">
        <section className="research-intro">
          <div>
            <p className="research-overline"><FlaskConical aria-hidden="true" /> Capacity study</p>
            <h1>What does the measured series say?</h1>
            <p className="research-lede">Explore four NASA reference histories, then keep your own standardized lab readings in this browser. The estimator counts tests; it does not predict time or cycles.</p>
          </div>
          <div className="provenance-stamp" aria-label="NASA Ames PCoE randomized battery usage dataset, Zenodo version 1, CC BY 4.0">
            <span className="provenance-stamp-label">Source collection</span>
            <strong>NASA Ames PCoE</strong>
            <span>Randomized use · Zenodo v1</span>
            <span>CC BY 4.0 · 4 cells</span>
          </div>
        </section>

        {dataIssues.length > 0 && (
          <section className="research-data-error" role="alert">
            <AlertTriangle aria-hidden="true" />
            <div><strong>Research fixture integrity check failed.</strong><p>{dataIssues.join(" ")}</p></div>
          </section>
        )}

        <div className="research-workspace">
          <aside className="specimen-rail" aria-label="Research notebooks">
            <div className="rail-section-heading"><span>01 / NASA cells</span><span>{series.cells.length.toString().padStart(2, "0")}</span></div>
            <div className="specimen-list" role="group" aria-label="Select NASA cell">
              {cellDisplays.map((cell) => {
                const active = cell.cellId === selectedCellId;
                const threshold = cell.thresholdIndex === null ? "Not crossed in series" : `First crossing / #${cell.thresholdIndex}`;
                return (
                  <button
                    type="button"
                    key={cell.cellId}
                    className={`specimen-button${active ? " specimen-button-active" : ""}`}
                    aria-pressed={active}
                    onClick={() => selectCell(cell.cellId)}
                  >
                    <span className="specimen-dot" aria-hidden="true">{cell.cellId.slice(-1)}</span>
                    <span className="specimen-copy">
                      <span className="specimen-name">Cell {cell.cellId}</span>
                      <span className="specimen-meta">{cell.sourceReferenceCount} reference tests</span>
                      <span className="specimen-crossing">{threshold}</span>
                    </span>
                    {active && <span className="specimen-active-mark" aria-label="Selected">●</span>}
                  </button>
                );
              })}
            </div>

            <div className="rail-rule" />
            <div className="rail-section-heading"><span>02 / Local lab</span><span>{notebookStore?.experiments.length ?? 0} / {MAX_LIFECYCLE_NOTEBOOKS}</span></div>
            {notebookStore && notebookStore.experiments.length > 0 ? (
              <div className="notebook-list" role="group" aria-label="Select local notebook">
                {notebookStore.experiments.slice(notebookListPage * 10, notebookListPage * 10 + 10).map((notebook) => {
                  const active = notebook.id === selectedNotebookId;
                  return (
                    <button
                      type="button"
                      className={`notebook-list-button${active ? " notebook-list-button-active" : ""}`}
                      key={notebook.id}
                      aria-pressed={active}
                      onClick={() => { setSelectedNotebookId(notebook.id); setMode("closed"); setNotebookError(""); }}
                    >
                      <Beaker aria-hidden="true" />
                      <span>{notebook.name}</span>
                      <span className="notebook-index">{notebook.measurements.length.toString().padStart(2, "0")}</span>
                  </button>
                );
                })}
              </div>
            ) : <p className="rail-empty">No local lab notebooks yet.</p>}
            {notebookStore && notebookStore.experiments.length > 10 && (
              <div className="notebook-list-pagination" aria-label="Notebook pages">
                <button type="button" className="secondary-action" aria-label="Previous notebook page" disabled={notebookListPage === 0} onClick={() => setNotebookListPage((current) => Math.max(0, current - 1))}>Previous</button>
                <span>Page {notebookListPage + 1} / {Math.ceil(notebookStore.experiments.length / 10)}</span>
                <button type="button" className="secondary-action" aria-label="Next notebook page" disabled={notebookListPage >= Math.ceil(notebookStore.experiments.length / 10) - 1} onClick={() => setNotebookListPage((current) => Math.min(Math.ceil(notebookStore.experiments.length / 10) - 1, current + 1))}>Next</button>
              </div>
            )}
            <button type="button" className="new-notebook-button" disabled={!hydrated || !storageWritable || dataIssues.length > 0} onClick={() => openNotebook("create")}>
              <Plus aria-hidden="true" /> New lab notebook
            </button>
            <div className="rail-storage-note"><LockKeyhole aria-hidden="true" /><span>Lab data stays in this browser. It is not synchronized.</span></div>
          </aside>

          <div className="research-content">
            {hasStaleDraft && (
              <section className="storage-recovery-card" role="alert">
                <AlertTriangle aria-hidden="true" />
                <div className="storage-recovery-copy">
                  <h2>Another tab saved newer notebook data</h2>
                  <p>Your open form was kept. Rebase this draft on the latest saved state, then check the next reference-test index before committing.</p>
                  <div className="storage-recovery-actions">
                    <button type="button" className="secondary-action" onClick={() => { setDraftSnapshotRaw(storageRaw); setHasStaleDraft(false); setNotebookError(""); setStatusMessage("The saved snapshot was reloaded for your existing draft. Review the expected reference index before saving."); }}>Keep draft and reload saved data</button>
                  </div>
                </div>
              </section>
            )}

            {mode !== "closed" && (
              <section className="lab-entry-card" aria-labelledby="lab-form-title">
                <div className="lab-entry-heading">
                  <span className="lab-entry-step">LAB ENTRY / CAP-REF v1</span>
                  <button type="button" className="quiet-icon-button" aria-label="Close notebook form" onClick={() => { setMode("closed"); setNotebookError(""); }}><X aria-hidden="true" /></button>
                </div>
                    <h2 id="lab-form-title">{mode === "create" ? "Start a specimen notebook" : `Append test #${(selectedNotebook?.measurements.length ?? 0)} to ${selectedNotebook?.name ?? ""}`}</h2>
                <p className="lab-entry-protocol">Use an already-approved capacity procedure. This notebook records what the operator measured; it does not control the test or verify protocol conditions.</p>
                {mode === "create" ? (
                  <form onSubmit={submitLabelForm} className="lab-form-grid">
                    <label className="research-field">Specimen label
                      <input maxLength={60} value={nameInput} onChange={(event) => setNameInput(event.target.value)} placeholder="Bench cell 01" required />
                    </label>
                    <label className="research-field">Procedure identifier
                      <input maxLength={80} value={procedureInput} onChange={(event) => setProcedureInput(event.target.value)} placeholder="Lab SOP / revision" required />
                    </label>
                    <label className="research-field lab-capacity-field">Baseline capacity · mAh
                      <input inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,4})(?:\.[0-9]{1,3})?" value={capacityInput} onChange={(event) => setCapacityInput(event.target.value)} placeholder="2500" required />
                    </label>
                    <label className="research-check"><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} /><span>I have a complete CAP-REF v1 baseline result from the same controlled procedure recorded above.</span></label>
                    {notebookError && <p className="lab-form-error" role="alert">{notebookError}</p>}
                    <button type="button" className="secondary-action" onClick={() => openNotebook("closed")}>Cancel</button>
                    <button type="submit" className="primary-action" disabled={!hydrated || !acknowledged || saving}>{saving ? <LoaderCircle className="small-spin" aria-hidden="true" /> : <Plus aria-hidden="true" />} Save notebook and baseline</button>
                  </form>
                ) : (
                  <form onSubmit={(event) => { event.preventDefault(); if (appendNotebookId) void appendMeasurement(appendNotebookId, appendNotebookCount); }} className="lab-form-grid lab-form-grid-append">
                    <div className="lab-measurement-reference"><strong>Index {selectedNotebook?.measurements.length}</strong><span>Reference index is assigned from append order and cannot be edited.</span></div>
                    <label className="research-field lab-capacity-field">Measured reference capacity · mAh
                      <input inputMode="decimal" autoFocus pattern="(?:0|[1-9][0-9]{0,4})(?:\.[0-9]{1,3})?" value={capacityInput} onChange={(event) => setCapacityInput(event.target.value)} placeholder="2500" required />
                    </label>
                    <label className="research-check"><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} /><span>This is one complete CAP-REF v1 reference-capacity result from the same controlled procedure. The app did not perform or verify the test.</span></label>
                    {notebookError && <p className="lab-form-error" role="alert">{notebookError}</p>}
                    <button type="button" className="secondary-action" onClick={() => openNotebook("closed")}>Cancel</button>
                    <button type="submit" className="primary-action" disabled={!hydrated || !acknowledged || saving || hasStaleDraft}>{saving ? <LoaderCircle className="small-spin" aria-hidden="true" /> : <Check aria-hidden="true" />} Save reference test</button>
                  </form>
                )}
              </section>
            )}

            {storageProblem && (
              <section className="storage-recovery-card" aria-labelledby="storage-recovery-title">
                <AlertTriangle aria-hidden="true" />
                <div className="storage-recovery-copy">
                  <h2 id="storage-recovery-title">Local notebook data needs attention</h2>
                  <p>{storageProblem.message} The NASA reference view remains available. Nothing has been overwritten.</p>
                  <div className="storage-recovery-actions">
                    {storageProblem.raw !== null && (
                    <button type="button" className="secondary-action" disabled={!hydrated} onClick={() => downloadBlob("ecocoin-lifecycle-local-recovery.txt", new Blob([storageProblem.raw ?? ""], { type: "text/plain" }))}><Download aria-hidden="true" /> Download raw recovery copy</button>
                    )}
                    {storageProblem.raw !== null && (
                      <button type="button" className="danger-action" disabled={saving || !requireBrowserLocks()} onClick={() => setConfirmCorruptClear(true)}><Trash2 aria-hidden="true" /> Clear corrupt notebook key…</button>
                    )}
                    <button type="button" className="secondary-action" disabled={!hydrated} onClick={reloadNotebookData}><RotateCcw aria-hidden="true" /> Reload notebook data</button>
                  </div>
                  {notebookError && <p className="lab-form-error" role="alert">{notebookError}</p>}
                  <p className="storage-recovery-key">Only `{LIFECYCLE_STORAGE_KEY}` can be affected.</p>
                </div>
              </section>
            )}

            {confirmCorruptClear && storageProblem?.raw !== null && storageProblem && (
              <div className="confirmation-scrim" role="presentation">
                <section className="confirmation-dialog" role="alertdialog" aria-modal="true" aria-labelledby="clear-dialog-title" aria-describedby="clear-dialog-description">
                  <span className="confirmation-icon"><Trash2 aria-hidden="true" /></span>
                  <h3 id="clear-dialog-title">Clear this notebook key?</h3>
                  <p id="clear-dialog-description">The raw value must be exported first if you want to preserve it. Clear only the corrupt local notebook key?</p>
                  <div className="confirmation-actions">
                    <button type="button" className="secondary-action" onClick={() => setConfirmCorruptClear(false)}>Keep data</button>
                    <button type="button" className="danger-action" disabled={saving || !requireBrowserLocks()} onClick={() => void recoverCorruptData()}>Clear notebook key</button>
                  </div>
                </section>
              </div>
            )}

            {!storageProblem && (!notebookStore || !requireBrowserLocks()) && (
              <p className="local-storage-unavailable" role="status">The NASA reference workbench is available. This browser cannot coordinate local notebook writes, so the lab notebook is read-only.</p>
            )}

            {selectedNotebook ? (
              <section className="lab-notebook-view" aria-labelledby="lab-notebook-title">
                <div className="research-section-heading">
                  <div><p className="research-overline"><Beaker aria-hidden="true" /> Operator-entered / unverified</p><h2 id="lab-notebook-title">{selectedNotebook.name}</h2><p className="section-subtitle">Procedure: {selectedNotebook.procedure} · Baseline: {formatCapacity(selectedNotebook.measurements[0])} mAh at index 0</p></div>
                  <div className="notebook-actions">
                    <button type="button" className="secondary-action" disabled={!hydrated || !storageWritable || selectedNotebook.measurements.length >= MAX_NOTEBOOK_MEASUREMENTS || totalSamples >= MAX_LIFECYCLE_SAMPLES} onClick={() => openNotebook("observe", selectedNotebook.id)}><Plus aria-hidden="true" /> Add measured test</button>
                    <button type="button" className="quiet-icon-button" aria-label="Download selected notebook as JSON" onClick={() => downloadJson(`${selectedNotebook.name.replace(/[^a-z0-9_-]+/gi, "-") || "lab-notebook"}.json`, { schemaVersion: 1, procedureVersion: "CAP-REF v1", name: selectedNotebook.name, procedure: selectedNotebook.procedure, measurementsMicroAh: selectedNotebook.measurements })}><FileDown aria-hidden="true" /></button>
                    <button type="button" className="danger-icon-button" aria-label="Delete selected notebook" disabled={!storageWritable || saving} onClick={() => setConfirmDelete(true)}><Trash2 aria-hidden="true" /></button>
                  </div>
                </div>
                <div className="lab-notebook-snapshot">
                  <div><span>Tests recorded</span><strong>{selectedNotebook.measurements.length}</strong><small>Index 0 through {selectedNotebook.measurements.length - 1}</small></div>
                  <div><span>Latest measured</span><strong>{formatCapacity(labLastCapacity ?? 0)} <small>mAh</small></strong><small>Reference test #{selectedNotebook.measurements.length - 1}</small></div>
                  <div><span>Latest normalized state</span><strong>{formatPercent((100 * (labLastCapacity ?? 0)) / selectedNotebook.measurements[0])}%</strong><small>Relative to index 0</small></div>
                </div>
                <div className="notebook-model-grid">
                  {labForecasts.map(({ model, forecast }) => <ModelSummary key={model} model={model} result={forecast} />)}
                </div>
                {selectedNotebook.measurements.length > 1 && (
                  <Chart
                    points={selectedNotebook.measurements.map((capacityMicroAh, referenceIndex) => ({ referenceIndex, capacityMicroAh, sourceStepIndex: referenceIndex, referenceDate: "" }))}
                    baselineMicroAh={selectedNotebook.measurements[0]}
                    originIndex={selectedNotebook.measurements.length - 1}
                    forecast={labForecasts.find((result) => result.model === selectedModel)?.forecast ?? labForecast(selectedNotebook)}
                    thresholdIndex={findThreshold(selectedNotebook.measurements, selectedNotebook.measurements[0])}
                    title={`${selectedNotebook.name} · measured capacity history`}
                    crossIndex={findThreshold(selectedNotebook.measurements, selectedNotebook.measurements[0])}
                  />
                )}
                <div className="table-heading"><BookOpenText aria-hidden="true" /><h3>Measurement ledger</h3><span>Operator-reported / procedure not verified</span></div>
                <div className="forecast-table-scroll measured-data-scroll">
                  <table className="forecast-table lab-measurement-table">
                    <caption>Local measured capacities for {selectedNotebook.name}</caption>
                    <thead><tr><th scope="col">Test index</th><th scope="col">Capacity</th><th scope="col">Normalized state</th><th scope="col">Basis</th></tr></thead>
                    <tbody>{selectedNotebook.measurements.slice(labTablePage * 50, labTablePage * 50 + 50).map((capacityMicroAh, pageIndex) => { const index = labTablePage * 50 + pageIndex; return <tr key={`${selectedNotebook.id}-${index}`}><th scope="row">{index}</th><td>{formatCapacity(capacityMicroAh)} mAh</td><td>{formatPercent(100 * capacityMicroAh / selectedNotebook.measurements[0])}%</td><td>{index === 0 ? "Immutable notebook baseline" : "CAP-REF v1 / operator reported"}</td></tr>; })}</tbody>
                  </table>
                  <div className="table-pagination" aria-label={`${selectedNotebook.name} measurement ledger pages`}>
                    <span>Tests {labTablePage * 50 + 1}–{Math.min((labTablePage + 1) * 50, selectedNotebook.measurements.length)} of {selectedNotebook.measurements.length}</span>
                    <div>
                      <button type="button" className="secondary-action" disabled={labTablePage === 0} aria-label="Previous notebook measurements" onClick={() => setLabTablePage((current) => Math.max(0, current - 1))}>Previous measurements</button>
                      <span>Page {labTablePage + 1} of {Math.max(1, Math.ceil(selectedNotebook.measurements.length / 50))}</span>
                      <button type="button" className="secondary-action" disabled={labTablePage >= Math.ceil(selectedNotebook.measurements.length / 50) - 1} aria-label="Next notebook measurements" onClick={() => setLabTablePage((current) => Math.min(Math.ceil(selectedNotebook.measurements.length / 50) - 1, current + 1))}>Next measurements</button>
                    </div>
                  </div>
                </div>
                {confirmDelete && (
                  <div className="confirmation-scrim" role="presentation">
                    <section className="confirmation-dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-dialog-title" aria-describedby="delete-dialog-description">
                      <span className="confirmation-icon"><Trash2 aria-hidden="true" /></span>
                      <h3 id="delete-dialog-title">Delete this lab notebook?</h3>
                      <p id="delete-dialog-description">This removes only “{selectedNotebook.name}” from this browser. The NASA source fixtures are unchanged.</p>
                      {notebookError && <p className="lab-form-error" role="alert">{notebookError}</p>}
                      <div className="confirmation-actions"><button type="button" className="secondary-action" onClick={() => { setConfirmDelete(false); setNotebookError(""); }}>Keep notebook</button><button type="button" className="danger-action" disabled={saving} onClick={() => void deleteNotebook()}>Delete notebook</button></div>
                    </section>
                  </div>
                )}
              </section>
            ) : (
              <section className="nasa-overview" aria-labelledby="nasa-title">
                <div className="research-section-heading">
                  <div><p className="research-overline"><Activity aria-hidden="true" /> NASA randomized-use reference series</p><h2 id="nasa-title">Cell {selectedCell?.cellId ?? "—"}</h2><p className="section-subtitle">{selectedCell?.measurements.length} reference discharges · first measurement is the per-cell baseline · values to the right of the origin are hindsight</p></div>
                  <div className="selected-source-hash"><span>MAT member</span><code>{selectedCell?.archiveMember.split("/").at(-1)}</code><span>SHA-256 / {selectedCell?.sourceSha256.slice(0, 16)}…</span></div>
                </div>

                {selectedCell && selectedReport && display && (
                  <>
                    <div className="nasa-observation-strip">
                      <div><span>Baseline reference</span><strong>{formatCapacity(baseline)} <small>mAh</small></strong><small>Test #0 · source {selectedCell.measurements[0].sourceStepIndex}</small></div>
                      <div><span>Observed at origin</span><strong>{formatPercent(modelResult.originSohPercent)}<small>%</small></strong><small>{formatCapacity(selectedCell.measurements[clampedOrigin].capacityMicroAh)} mAh · test #{clampedOrigin}</small></div>
                      <div><span>Measured threshold</span><strong>{display.thresholdIndex === null ? "Not reached" : `Test #${display.thresholdIndex}`}</strong><small>{display.thresholdIndex === null ? "Series is right-censored" : `Bracket ${Math.max(0, display.thresholdIndex - 1)} → ${display.thresholdIndex}`}</small></div>
                    </div>

                    <div className="origin-control-row">
                      <label htmlFor="nasa-origin">As-of origin <strong>test #{clampedOrigin}</strong></label>
                      <input id="nasa-origin" type="range" min="0" max={lastOrigin} value={clampedOrigin} onChange={(event) => setSelectedOrigin(Number(event.target.value))} aria-valuetext={`Reference test ${clampedOrigin} of ${lastOrigin}`} />
                    <div className="origin-stepper">
                        <button type="button" aria-label="Previous forecast origin" disabled={clampedOrigin <= 0} onClick={() => setSelectedOrigin(Math.max(0, clampedOrigin - 1))}><ChevronUp aria-hidden="true" /></button>
                        <button type="button" aria-label="Next forecast origin" disabled={clampedOrigin >= lastOrigin} onClick={() => setSelectedOrigin(Math.min(lastOrigin, clampedOrigin + 1))}><ChevronDown aria-hidden="true" /></button>
                      </div>
                    </div>
                    <p className="origin-explanation"><CircleHelp aria-hidden="true" /> Every estimate uses only observations through test #{clampedOrigin}. The highlighted origin marker separates available evidence from hindsight.</p>

                    <div className="model-choice-row" aria-label="Selected chart model">
                      <span>Show projection</span>
                      {(['theil_sen', 'ols'] as const).map((model) => <button key={model} type="button" className={selectedModel === model ? "model-choice-active" : ""} aria-pressed={selectedModel === model} onClick={() => setSelectedModel(model)}>{modelName[model]}</button>)}
                    </div>
                    <div className="nasa-model-grid">
                      {selectedForecasts.map(({ model, forecast }) => <ModelSummary key={model} model={model} result={forecast} />)}
                    </div>
                    <div className="forecast-context-note">
                      <ArrowDownRight aria-hidden="true" />
                      <span>The dashed estimate extends from the last measurement at the origin. It is not a later measured value. If a later threshold crossing exists, the gold line and entries to its right are hindsight.</span>
                    </div>
                    <HindsightNote thresholdIndex={display.thresholdIndex} origin={clampedOrigin} />
                    <Chart points={display.points} baselineMicroAh={baseline} originIndex={clampedOrigin} forecast={modelResult} thresholdIndex={display.thresholdIndex} title={`Cell ${selectedCell.cellId} · measured SOH and as-of forecast`} crossIndex={display.thresholdIndex} />
                    <div className="forecast-table-heading"><h3>As-of model outputs</h3><span>Values are recomputed using each prefix through #{clampedOrigin} only.</span></div>
                    <ForecastTable results={selectedForecasts} />
                    <section className="benchmark-context" aria-labelledby="benchmark-context-title">
                      <div className="benchmark-context-heading"><BadgeCheck aria-hidden="true" /><div><h3 id="benchmark-context-title">Walk-forward comparison · hindsight scoring</h3><p>Grouped errors compare each historical origin with the later measured crossing. They are retrospective, not evidence of field accuracy.</p></div></div>
                      <div className="benchmark-model-scores">
                        {(['theil_sen', 'ols'] as const).map((model) => {
                          const summary = model === "theil_sen" ? selectedReport.theilSen : selectedReport.ols;
                          return <div className="benchmark-score-column" key={model}><h4>{modelName[model]}</h4><p>{formatStatusCounts(summary.statusCounts)}</p><div>{summary.horizonBins.map((bin) => <div className="benchmark-bin-row" key={bin.bin}><span>{bin.bin} tests</span><strong>MAE {formatError(bin.interpolatedTargetMae)}</strong><span>Interval {formatError(bin.observedIntervalDistanceMae)} · n={bin.pointForecastDenominator}</span></div>)}</div></div>;
                        })}
                      </div>
                    </section>
                    <MeasuredDataTable cell={selectedCell} baselineMicroAh={baseline} originIndex={clampedOrigin} />
                  </>
                )}

                <section className="source-details">
                  <details>
                    <summary>Source procedure and provenance</summary>
                    <p>NASA&apos;s README describes a 2 A CC charge to 4.2 V, CV until current falls below 0.01 A, rest, then a 2 A discharge to 3.2 V. Reference-test step indices and dates are provenance only. This interface does not verify how each source step was performed.</p>
                    <p>NASA Ames PCoE Randomized Battery Usage Data Set, RW9/RW10/RW11/RW12. Zenodo record 15277374 v1, CC BY 4.0. Bole, Kulkarni and Daigle (2014), DOI 10.36001/phmconf.2014.v6i1.2490.</p>
                    <code>{series.source.archiveSha256}</code>
                  </details>
                </section>
              </section>
            )}
          </div>
        </div>
      </main>

      {statusMessage && <p className="visually-hidden" role="status" aria-live="polite">{statusMessage}</p>}
      <footer className="research-footer"><span>Hardware lifecycle research PoC / 01</span><span>Local workbench · no account or cloud sync</span></footer>
    </div>
  );
}

function labForecast(notebook: LifecycleExperiment): LifecycleForecast {
  return labModel(notebook.measurements, "theil_sen");
}

function findThreshold(measurements: number[], baseline: number): number | null {
  const index = measurements.findIndex((measurement) => 5 * measurement <= 4 * baseline);
  return index === -1 ? null : index;
}
