"""Offline reference-capacity benchmark.

Supported only on Windows Server 2025 x86-64 build 26100 with CPython 3.12.10,
NumPy 2.2.6, SciPy 1.15.3, and rfc8785 0.1.4. The command has no Eco-Coin
application, database, network, or account dependencies. Outputs are research
artifacts only.
"""

from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import importlib.metadata
import io
import json
import math
import platform
import re
import sys
import zipfile
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from pathlib import Path
from typing import Any

import numpy as np
import rfc8785
import scipy
from scipy.io import loadmat


SCRIPT_DIR = Path(__file__).resolve().parent
MANIFEST_PATH = SCRIPT_DIR / "nasa_rw1_source_manifest.json"
SUPPORTED_TARGET = (
    "Windows Server 2025 x86-64 build 26100; CPython 3.12.10; "
    "NumPy 2.2.6; SciPy 1.15.3; rfc8785 0.1.4"
)
EXPECTED_TOOLCHAIN = {
    "python": "3.12.10",
    "numpy": "2.2.6",
    "scipy": "1.15.3",
    "rfc8785": "0.1.4",
    "platform": "Windows-2025Server-10.0.26100-SP0",
    "architecture": "AMD64",
}
MONTHS = {
    "Jan": 1,
    "Feb": 2,
    "Mar": 3,
    "Apr": 4,
    "May": 5,
    "Jun": 6,
    "Jul": 7,
    "Aug": 8,
    "Sep": 9,
    "Oct": 10,
    "Nov": 11,
    "Dec": 12,
}
DATE_PATTERN = re.compile(r"^(\d{2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2})$")
STATUS_ORDER = ("insufficient_evidence", "outside_observed_horizon", "point_estimate")
HORIZON_BINS = (("0-1", 0.0, 1.0), ("1-3", 1.0, 3.0), ("3+", 3.0, math.inf))


@dataclass(frozen=True)
class Measurement:
    reference_index: int
    source_step_index: int
    reference_date: str
    capacity_micro_ah: int


@dataclass(frozen=True)
class Forecast:
    origin_index: int
    origin_soh_percent: float
    history_count: int
    status: str
    predicted_additional_occasions: float | None


def require_canonical_toolchain() -> dict[str, str]:
    """Reject environments outside the byte-reproduction target."""
    actual = {
        "python": platform.python_version(),
        "numpy": np.__version__,
        "scipy": scipy.__version__,
        "rfc8785": importlib.metadata.version("rfc8785"),
        "platform": platform.platform(),
        "architecture": platform.machine().upper(),
    }
    if actual != EXPECTED_TOOLCHAIN or sys.platform != "win32" or sys.implementation.name != "cpython":
        raise RuntimeError(f"unsupported environment; requires {SUPPORTED_TARGET}")
    if sys.getwindowsversion().build != 26100:
        raise RuntimeError(f"unsupported environment; requires {SUPPORTED_TARGET}")
    return actual


def sha256_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def hash_file(path: Path, algorithm: str) -> tuple[str, int]:
    digest = hashlib.new(algorithm)
    size = 0
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            size += len(block)
            digest.update(block)
    return digest.hexdigest(), size


def parse_source_date(value: Any) -> datetime:
    match = DATE_PATTERN.fullmatch(str(value))
    if not match:
        raise ValueError(f"invalid NASA step date: {value!r}")
    day, month_name, year, hour, minute, second = match.groups()
    month = MONTHS.get(month_name)
    if month is None:
        raise ValueError(f"invalid NASA month abbreviation: {month_name!r}")
    return datetime(int(year), month, int(day), int(hour), int(minute), int(second))


def capacity_micro_ah(step: Any) -> int:
    times = np.asarray(step.relativeTime, dtype=np.float64).reshape(-1)
    current = np.asarray(step.current, dtype=np.float64).reshape(-1)
    if len(times) < 2 or len(times) != len(current):
        raise ValueError("reference discharge requires matching vectors with at least two samples")
    if not np.isfinite(times).all() or not np.isfinite(current).all():
        raise ValueError("reference discharge contains non-finite sample")
    if np.any(np.diff(times) <= 0) or np.any(current < 0):
        raise ValueError("reference discharge has invalid time ordering or current sign")

    interval_areas = [
        ((float(current[index]) + float(current[index + 1])) / 2.0)
        * (float(times[index + 1]) - float(times[index]))
        for index in range(len(times) - 1)
    ]
    capacity_ah = math.fsum(interval_areas) / 3600.0
    result = quantize_capacity_micro_ah(capacity_ah)
    if result <= 0:
        raise ValueError("reference discharge capacity must be positive")
    return result


def quantize_capacity_micro_ah(capacity_ah: float) -> int:
    if not math.isfinite(capacity_ah) or capacity_ah <= 0:
        raise ValueError("capacity must be a finite positive Ah value")
    value = Decimal.from_float(capacity_ah * 1_000_000).quantize(
        Decimal("1"), rounding=ROUND_HALF_UP
    )
    return int(value)


def has_crossed_threshold(capacity_micro_ah: int, baseline_micro_ah: int) -> bool:
    if (
        not isinstance(capacity_micro_ah, int)
        or isinstance(capacity_micro_ah, bool)
        or not isinstance(baseline_micro_ah, int)
        or isinstance(baseline_micro_ah, bool)
        or capacity_micro_ah <= 0
        or baseline_micro_ah <= 0
    ):
        raise ValueError("capacity and baseline must be positive integer micro-Ah")
    return 5 * capacity_micro_ah <= 4 * baseline_micro_ah


def median(values: list[float]) -> float:
    ordered = sorted(float(value) for value in values)
    if not ordered:
        raise ValueError("median requires at least one value")
    middle = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[middle]
    return (ordered[middle - 1] + ordered[middle]) / 2.0


def group_decline(soh: list[float]) -> float:
    group_size = len(soh) // 3
    return median(soh[:group_size]) - median(soh[len(soh) - group_size :])


def theil_sen_slope(soh: list[float]) -> float:
    slopes = [
        (soh[right] - soh[left]) / (right - left)
        for left in range(len(soh))
        for right in range(left + 1, len(soh))
    ]
    return median(slopes)


def ols_slope(soh: list[float]) -> float:
    x = [float(index) for index in range(len(soh))]
    x_mean = math.fsum(x) / len(x)
    y_mean = math.fsum(soh) / len(soh)
    numerator = math.fsum((x_value - x_mean) * (y_value - y_mean) for x_value, y_value in zip(x, soh))
    denominator = math.fsum((x_value - x_mean) ** 2 for x_value in x)
    return numerator / denominator


def predict_prefix(
    capacities_micro_ah: list[int], model: str, baseline_micro_ah: int | None = None
) -> tuple[str, float | None]:
    if model not in {"theil_sen", "ols"}:
        raise ValueError(f"unknown estimator: {model}")
    if not capacities_micro_ah or any(
        not isinstance(capacity, int) or isinstance(capacity, bool) or capacity <= 0
        for capacity in capacities_micro_ah
    ):
        raise ValueError("prefix must contain positive integer capacities")
    baseline = capacities_micro_ah[0] if baseline_micro_ah is None else baseline_micro_ah
    if not isinstance(baseline, int) or isinstance(baseline, bool) or baseline <= 0:
        raise ValueError("baseline must be a positive integer capacity")
    if any(has_crossed_threshold(capacity, baseline) for capacity in capacities_micro_ah):
        return "threshold_reached", None

    estimator_capacities = capacities_micro_ah[-25:]
    soh = [100.0 * capacity / baseline for capacity in estimator_capacities]
    count = len(soh)
    group_size = count // 3
    span = count - 1
    if count < 5 or group_size < 1 or span < 4:
        return "insufficient_evidence", None
    if group_decline(soh) < 1.0:
        return "insufficient_evidence", None

    slope = theil_sen_slope(soh) if model == "theil_sen" else ols_slope(soh)
    if not math.isfinite(slope) or slope >= 0:
        return "insufficient_evidence", None

    remaining = (soh[-1] - 80.0) / -slope
    if not math.isfinite(remaining) or remaining <= 0:
        return "insufficient_evidence", None
    if remaining > span:
        return "outside_observed_horizon", remaining
    return "point_estimate", remaining


def to_measurement_object(measurement: Measurement) -> dict[str, Any]:
    return {
        "referenceIndex": measurement.reference_index,
        "sourceStepIndex": measurement.source_step_index,
        "referenceDate": measurement.reference_date,
        "capacityMicroAh": measurement.capacity_micro_ah,
    }


def extract_cell(zipped: zipfile.ZipFile, manifest_cell: dict[str, Any]) -> dict[str, Any]:
    member = manifest_cell["archiveMember"]
    source = zipped.read(member)
    if sha256_bytes(source) != manifest_cell["sourceSha256"]:
        raise ValueError(f"MAT-file SHA-256 mismatch for {member}")

    loaded = loadmat(io.BytesIO(source), squeeze_me=True, struct_as_record=False)
    if "data" not in loaded:
        raise ValueError(f"MAT-file has no top-level data struct: {member}")
    data = loaded["data"]
    if not all(hasattr(data, field) for field in ("procedure", "description", "step")):
        raise ValueError(f"MAT-file data struct is missing required fields: {member}")
    steps = list(np.atleast_1d(data.step))
    measurements: list[Measurement] = []
    previous_date: datetime | None = None

    for step_index, step in enumerate(steps):
        if not all(
            hasattr(step, field)
            for field in ("comment", "type", "relativeTime", "time", "voltage", "current", "temperature", "date")
        ):
            raise ValueError(f"MATLAB step is missing required fields at step {step_index}")
        if str(step.comment) != "reference discharge":
            continue
        if str(step.type) != "D":
            raise ValueError(f"reference discharge has non-discharge type at step {step_index}")
        vectors = {
            name: np.asarray(getattr(step, name), dtype=np.float64).reshape(-1)
            for name in ("relativeTime", "time", "voltage", "current", "temperature")
        }
        lengths = {len(vector) for vector in vectors.values()}
        if len(lengths) != 1 or next(iter(lengths)) < 2:
            raise ValueError(f"reference discharge vectors have inconsistent dimensions at step {step_index}")
        if any(not np.isfinite(vector).all() for vector in vectors.values()):
            raise ValueError(f"reference discharge contains non-finite values at step {step_index}")
        if np.any(np.diff(vectors["time"]) <= 0):
            raise ValueError(f"experiment time does not strictly increase at step {step_index}")
        reference_date = parse_source_date(step.date)
        if previous_date is not None and reference_date <= previous_date:
            raise ValueError(f"reference dates do not strictly increase for {manifest_cell['cellId']}")
        previous_date = reference_date
        measurements.append(
            Measurement(
                reference_index=len(measurements),
                source_step_index=step_index,
                reference_date=reference_date.strftime("%Y-%m-%dT%H:%M:%S"),
                capacity_micro_ah=capacity_micro_ah(step),
            )
        )

    if len(measurements) != manifest_cell["referenceCount"]:
        raise ValueError(f"reference count mismatch for {manifest_cell['cellId']}")
    capacities = [measurement.capacity_micro_ah for measurement in measurements]
    crossing = next(
        (index for index, capacity in enumerate(capacities) if 5 * capacity <= 4 * capacities[0]),
        None,
    )
    if crossing != manifest_cell["firstAtOrBelow80Index"]:
        raise ValueError(f"80% crossing index mismatch for {manifest_cell['cellId']}")

    return {
        "cellId": manifest_cell["cellId"],
        "archiveMember": member,
        "sourceSha256": manifest_cell["sourceSha256"],
        "measurements": [to_measurement_object(measurement) for measurement in measurements],
    }


def find_crossing(capacities: list[int]) -> int | None:
    baseline = capacities[0]
    return next((index for index, value in enumerate(capacities) if 5 * value <= 4 * baseline), None)


def calculate_crossing_target(
    capacities: list[int], soh: list[float], crossing_index: int
) -> tuple[float, float, float]:
    baseline = capacities[0]
    if 5 * capacities[crossing_index] == 4 * baseline:
        exact_index = float(crossing_index)
        return exact_index, exact_index, exact_index

    above_index = crossing_index - 1
    if above_index < 0 or not (5 * capacities[above_index] > 4 * baseline):
        raise ValueError("threshold crossing is missing its above-threshold bracket")
    if not (5 * capacities[crossing_index] < 4 * baseline):
        raise ValueError("threshold crossing is missing its below-threshold bracket")

    target = above_index + (80.0 - soh[above_index]) / (soh[crossing_index] - soh[above_index])
    return float(above_index), float(crossing_index), target


def horizon_bin(horizon: float) -> str | None:
    if horizon <= 0:
        return None
    for label, lower_exclusive, upper_inclusive in HORIZON_BINS:
        if lower_exclusive < horizon <= upper_inclusive:
            return label
    return None


def evaluate_model(cell: dict[str, Any], model: str) -> dict[str, Any]:
    measurements = cell["measurements"]
    capacities = [measurement["capacityMicroAh"] for measurement in measurements]
    baseline = capacities[0]
    soh = [100.0 * capacity / baseline for capacity in capacities]
    crossing_index = find_crossing(capacities)
    origin_stop = len(capacities) if crossing_index is None else crossing_index
    forecasts: list[Forecast] = []

    for origin in range(origin_stop):
        capacity_prefix = capacities[: origin + 1]
        status, remaining = predict_prefix(capacity_prefix, model, baseline)
        forecasts.append(
            Forecast(
                origin_index=origin,
                origin_soh_percent=soh[origin],
                history_count=min(len(capacity_prefix), 25),
                status=status,
                predicted_additional_occasions=remaining,
            )
        )

    status_counts = {status: sum(forecast.status == status for forecast in forecasts) for status in STATUS_ORDER}
    forecast_rows = [
        {
            "originIndex": forecast.origin_index,
            "originSohPercent": forecast.origin_soh_percent,
            "historyCount": forecast.history_count,
            "status": forecast.status,
            "predictedAdditionalReferenceOccasions": forecast.predicted_additional_occasions,
        }
        for forecast in forecasts
    ]

    if crossing_index is None:
        return {
            "outcome": "right_censored",
            "censorIndex": len(capacities) - 1,
            "originCount": len(forecasts),
            "statusCounts": status_counts,
            "errorPointForecastDenominator": 0,
            "interpolatedTargetMae": None,
            "observedIntervalDistanceMae": None,
            "horizonBins": [],
            "forecasts": forecast_rows,
        }

    interval_start, interval_end, target = calculate_crossing_target(capacities, soh, crossing_index)
    bin_rows: list[dict[str, Any]] = []
    for label, lower_exclusive, upper_inclusive in HORIZON_BINS:
        origins: list[tuple[Forecast, float]] = []
        for forecast in forecasts:
            horizon = target - forecast.origin_index
            if horizon_bin(horizon) == label:
                origins.append((forecast, horizon))

        point_forecasts = [
            (forecast, forecast.origin_index + forecast.predicted_additional_occasions)
            for forecast, _horizon in origins
            if forecast.status == "point_estimate"
            and forecast.predicted_additional_occasions is not None
        ]
        target_errors = [abs(predicted_crossing - target) for _forecast, predicted_crossing in point_forecasts]
        bracket_distances = [
            max(0.0, interval_start - predicted_crossing, predicted_crossing - interval_end)
            for _forecast, predicted_crossing in point_forecasts
        ]
        bin_rows.append(
            {
                "bin": label,
                "originCount": len(origins),
                "statusCounts": {
                    status: sum(forecast.status == status for forecast, _horizon in origins)
                    for status in STATUS_ORDER
                },
                "pointForecastDenominator": len(point_forecasts),
                "interpolatedTargetMae": None if not target_errors else math.fsum(target_errors) / len(target_errors),
                "observedIntervalDistanceMae": None
                if not bracket_distances
                else math.fsum(bracket_distances) / len(bracket_distances),
            }
        )

    return {
        "outcome": "observed_threshold_crossing",
        "firstAtOrBelow80Index": crossing_index,
        "measuredCapacityBracketIndices": [crossing_index - 1, crossing_index]
        if interval_start != interval_end
        else [crossing_index, crossing_index],
        "scoringIntervalIndices": [interval_start, interval_end],
        "interpolatedScoringIndex": target,
        "originCount": len(forecasts),
        "statusCounts": status_counts,
        "horizonBins": bin_rows,
        "forecasts": forecast_rows,
    }


def build_artifact(manifest: dict[str, Any], archive_path: Path, toolchain: dict[str, str]) -> dict[str, Any]:
    archive_sha, archive_size = hash_file(archive_path, "sha256")
    archive_md5, _ = hash_file(archive_path, "md5")
    if archive_size != manifest["archiveBytes"]:
        raise ValueError("archive byte size mismatch")
    if archive_sha != manifest["archiveSha256"] or archive_md5 != manifest["archiveMd5"]:
        raise ValueError("archive digest mismatch")

    cells = []
    with zipfile.ZipFile(archive_path) as zipped:
        bad_member = zipped.testzip()
        if bad_member is not None:
            raise ValueError(f"ZIP CRC validation failed: {bad_member}")
        archive_member_names = [info.filename for info in zipped.infolist() if not info.is_dir()]
        expected_members = [cell["archiveMember"] for cell in manifest["cells"]]
        if len(expected_members) != len(set(expected_members)):
            raise ValueError("manifest contains duplicate archive members")
        duplicate_members = sorted(name for name, count in Counter(archive_member_names).items() if count > 1)
        if duplicate_members:
            raise ValueError(f"ZIP contains duplicate archive members: {duplicate_members}")
        actual_members = {name for name in archive_member_names if name.lower().endswith(".mat")}
        expected_member_set = set(expected_members)
        if actual_members != expected_member_set:
            missing_members = sorted(expected_member_set - actual_members)
            unexpected_members = sorted(actual_members - expected_member_set)
            raise ValueError(
                f"ZIP MATLAB archive members differ from the manifest: missing={missing_members}, unexpected={unexpected_members}"
            )
        for manifest_cell in manifest["cells"]:
            cells.append(extract_cell(zipped, manifest_cell))

    return {
        "schemaVersion": 1,
        "source": {
            "zenodoRecord": manifest["zenodoRecord"],
            "archiveSha256": manifest["archiveSha256"],
            "archiveMd5": manifest["archiveMd5"],
            "license": manifest["license"],
        },
        "toolchain": toolchain,
        "cells": cells,
    }


def build_report(artifact: dict[str, Any], artifact_digest: str) -> dict[str, Any]:
    cells = [
        {
            "cellId": cell["cellId"],
            "baselineCapacityMicroAh": cell["measurements"][0]["capacityMicroAh"],
            "theilSen": evaluate_model(cell, "theil_sen"),
            "ols": evaluate_model(cell, "ols"),
        }
        for cell in artifact["cells"]
    ]
    macro_summary: dict[str, Any] = {}
    for model_key in ("theilSen", "ols"):
        macro_bins = []
        for bin_index, (label, _lower, _upper) in enumerate(HORIZON_BINS):
            target_values = [
                cell[model_key]["horizonBins"][bin_index]["interpolatedTargetMae"]
                for cell in cells
                if cell[model_key]["outcome"] == "observed_threshold_crossing"
                and cell[model_key]["horizonBins"][bin_index]["interpolatedTargetMae"] is not None
            ]
            interval_values = [
                cell[model_key]["horizonBins"][bin_index]["observedIntervalDistanceMae"]
                for cell in cells
                if cell[model_key]["outcome"] == "observed_threshold_crossing"
                and cell[model_key]["horizonBins"][bin_index]["observedIntervalDistanceMae"] is not None
            ]
            macro_bins.append(
                {
                    "bin": label,
                    "cellCount": len(target_values),
                    "unweightedMeanInterpolatedTargetMae": None
                    if not target_values
                    else math.fsum(target_values) / len(target_values),
                    "unweightedMeanObservedIntervalDistanceMae": None
                    if not interval_values
                    else math.fsum(interval_values) / len(interval_values),
                }
            )
        macro_summary[model_key] = macro_bins

    return {
        "schemaVersion": 1,
        "sourceArtifactSha256": artifact_digest,
        "threshold": "measured capacity <= 80% of that cell's referenceIndex 0 capacity",
        "forecastUnit": "additional standardized reference-measurement occasions",
        "models": {
            "theil_sen": "pairwise-slope median with shared minimum evidence gates",
            "ols": "ordinary least-squares slope with shared minimum evidence gates",
        },
        "cells": cells,
        "unweightedCellMacroMean": macro_summary,
    }


def write_jcs(path: Path, value: dict[str, Any]) -> str:
    encoded = rfc8785.dumps(value)
    path.write_bytes(encoded)
    return sha256_bytes(encoded)


def main() -> int:
    parser = argparse.ArgumentParser(
        description=f"Extract and evaluate NASA RW1 capacity trends. Supported target: {SUPPORTED_TARGET}."
    )
    parser.add_argument("--archive", required=True, type=Path, help="checksum-pinned Zenodo ZIP")
    parser.add_argument("--output-dir", required=True, type=Path, help="directory outside the Eco-Coin repository")
    args = parser.parse_args()

    toolchain = require_canonical_toolchain()
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    output_dir = args.output_dir.resolve()
    repository_root = SCRIPT_DIR.parents[1].resolve()
    if output_dir == repository_root or repository_root in output_dir.parents:
        raise ValueError("research output must be outside the Eco-Coin repository")
    output_dir.mkdir(parents=True, exist_ok=True)
    artifact = build_artifact(manifest, args.archive, toolchain)
    artifact_path = output_dir / "reference-capacity-series.jcs.json"
    artifact_digest = write_jcs(artifact_path, artifact)
    report = build_report(artifact, artifact_digest)
    report_path = output_dir / "capacity-trend-benchmark.jcs.json"
    report_digest = write_jcs(report_path, report)
    expected_output = manifest["canonicalOutput"]
    if artifact_digest != expected_output["seriesSha256"]:
        raise ValueError("canonical series artifact SHA-256 differs from manifest")
    if report_digest != expected_output["reportSha256"]:
        raise ValueError("canonical benchmark report SHA-256 differs from manifest")
    print(json.dumps({
        "seriesArtifact": str(artifact_path),
        "seriesArtifactSha256": artifact_digest,
        "benchmarkReport": str(report_path),
        "benchmarkReportSha256": report_digest,
    }, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
