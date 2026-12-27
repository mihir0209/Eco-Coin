from __future__ import annotations

import hashlib
import io
import tempfile
import unittest
from types import SimpleNamespace
from pathlib import Path
import zipfile

import numpy as np
from scipy.io import savemat

from nasa_rw1_capacity_benchmark import (
    calculate_crossing_target,
    capacity_micro_ah,
    build_artifact,
    build_report,
    evaluate_model,
    extract_cell,
    find_crossing,
    has_crossed_threshold,
    horizon_bin,
    group_decline,
    median,
    ols_slope,
    parse_source_date,
    predict_prefix,
    quantize_capacity_micro_ah,
    write_jcs,
)


def make_cell(capacities: list[int]) -> dict:
    return {
        "cellId": "fixture",
        "measurements": [
            {"referenceIndex": index, "capacityMicroAh": capacity}
            for index, capacity in enumerate(capacities)
        ],
    }


def make_mat_steps(capacities_amp: list[float]) -> np.ndarray:
    steps = []
    for index, current in enumerate(capacities_amp):
        day = 6 + index
        steps.append(
            {
                "comment": "reference discharge",
                "type": "D",
                "relativeTime": np.array([0.0, 3600.0]),
                "time": np.array([index * 3600.0, (index + 1) * 3600.0]),
                "voltage": np.array([4.2, 3.2]),
                "current": np.array([current, current]),
                "temperature": np.array([25.0, 25.0]),
                "date": f"{day:02d}-Jan-2014 16:31:49",
            }
        )
    return np.array(steps, dtype=object)


def make_mat_archive(
    steps: np.ndarray,
    member: str = "fixture/RW9.mat",
    first_crossing_index: int | None = None,
) -> tuple[io.BytesIO, dict]:
    mat_buffer = io.BytesIO()
    savemat(mat_buffer, {"data": {"procedure": "fixture", "description": "fixture", "step": steps}})
    mat_bytes = mat_buffer.getvalue()
    zip_buffer = io.BytesIO()
    with zipfile.ZipFile(zip_buffer, "w", compression=zipfile.ZIP_STORED) as archive:
        archive.writestr(member, mat_bytes)
    zip_buffer.seek(0)
    reference_currents = [
        float(np.asarray(step["current"], dtype=np.float64).reshape(-1).mean())
        for step in steps
        if step["comment"] == "reference discharge"
    ]
    if first_crossing_index is None:
        baseline_current = reference_currents[0]
        first_crossing_index = next(
            (index for index, current in enumerate(reference_currents) if 5 * current <= 4 * baseline_current),
            -1,
        )
    manifest_cell = {
        "cellId": "RW9",
        "archiveMember": member,
        "sourceSha256": hashlib.sha256(mat_bytes).hexdigest(),
        "referenceCount": len(reference_currents),
        "firstAtOrBelow80Index": first_crossing_index,
    }
    return zip_buffer, manifest_cell


class MedianTests(unittest.TestCase):
    def test_odd_and_even_medians(self) -> None:
        self.assertEqual(median([9.0, 1.0, 5.0]), 5.0)
        self.assertEqual(median([8.0, 2.0, 6.0, 4.0]), 5.0)


class CapacityIntegrationTests(unittest.TestCase):
    def test_piecewise_trapezoid_uses_seconds_and_amperes(self) -> None:
        step = SimpleNamespace(
            relativeTime=np.array([0.0, 3600.0, 7200.0]),
            current=np.array([1.0, 1.0, 1.0]),
        )
        self.assertEqual(capacity_micro_ah(step), 2_000_000)

    def test_half_up_capacity_quantization(self) -> None:
        self.assertEqual(quantize_capacity_micro_ah(0.0000005), 1)
        self.assertEqual(quantize_capacity_micro_ah(0.0000025), 3)

    def test_capacity_quantization_rejects_non_positive_and_non_finite(self) -> None:
        for value in (0.0, -1.0, float("inf"), float("nan")):
            with self.subTest(value=value), self.assertRaises(ValueError):
                quantize_capacity_micro_ah(value)

    def test_mat_archive_member_extracts_reference_series(self) -> None:
        steps = make_mat_steps([1.0, 0.8])
        zip_buffer, manifest_cell = make_mat_archive(steps)
        with zipfile.ZipFile(zip_buffer) as archive:
            cell = extract_cell(archive, manifest_cell)

        self.assertEqual(cell["measurements"][0]["referenceDate"], "2014-01-06T16:31:49")
        self.assertEqual(cell["measurements"][0]["capacityMicroAh"], 1_000_000)
        self.assertEqual(cell["measurements"][1]["capacityMicroAh"], 800_000)

    def test_extractor_selects_only_exact_reference_comment(self) -> None:
        steps = make_mat_steps([1.0, 0.8])
        non_reference = make_mat_steps([0.1])[0]
        non_reference["comment"] = "reference discharge extra"
        non_reference["date"] = "05-Jan-2014 16:31:49"
        steps = np.concatenate((np.array([non_reference], dtype=object), steps))
        zip_buffer, manifest_cell = make_mat_archive(steps)
        with zipfile.ZipFile(zip_buffer) as archive:
            result = extract_cell(archive, manifest_cell)
        self.assertEqual(len(result["measurements"]), 2)
        self.assertEqual([item["sourceStepIndex"] for item in result["measurements"]], [1, 2])

    def test_extractor_rejects_missing_matlab_data_or_step_structure(self) -> None:
        for mat_fields in (
            {"other": {"procedure": "fixture", "description": "fixture", "step": np.array([])}},
            {"data": {"procedure": "fixture", "description": "fixture"}},
        ):
            with self.subTest(fields=tuple(mat_fields)):
                mat_buffer = io.BytesIO()
                savemat(mat_buffer, mat_fields)
                mat_bytes = mat_buffer.getvalue()
                member = "fixture/RW9.mat"
                zip_buffer = io.BytesIO()
                with zipfile.ZipFile(zip_buffer, "w") as archive:
                    archive.writestr(member, mat_bytes)
                zip_buffer.seek(0)
                manifest_cell = {
                    "cellId": "RW9",
                    "archiveMember": member,
                    "sourceSha256": hashlib.sha256(mat_bytes).hexdigest(),
                    "referenceCount": 0,
                    "firstAtOrBelow80Index": 0,
                }
                with zipfile.ZipFile(zip_buffer) as archive, self.assertRaises(ValueError):
                    extract_cell(archive, manifest_cell)

    def test_extractor_rejects_missing_reference_step_fields(self) -> None:
        steps = make_mat_steps([1.0])
        del steps[0]["voltage"]
        zip_buffer, manifest_cell = make_mat_archive(steps)
        with zipfile.ZipFile(zip_buffer) as archive, self.assertRaisesRegex(ValueError, "missing required fields"):
            extract_cell(archive, manifest_cell)

    def test_extractor_rejects_invalid_time_current_and_temperature(self) -> None:
        for field, invalid_value in (
            ("relativeTime", np.array([0.0, 0.0])),
            ("current", np.array([-1.0, 1.0])),
            ("temperature", np.array([25.0, float("nan")])),
        ):
            with self.subTest(field=field):
                steps = make_mat_steps([1.0])
                steps[0][field] = invalid_value
                zip_buffer, manifest_cell = make_mat_archive(steps)
                with zipfile.ZipFile(zip_buffer) as archive, self.assertRaises(ValueError):
                    extract_cell(archive, manifest_cell)

    def test_mat_archive_member_hash_mismatch_is_rejected(self) -> None:
        member = "fixture/RW9.mat"
        zip_buffer = io.BytesIO()
        with zipfile.ZipFile(zip_buffer, "w") as archive:
            archive.writestr(member, b"unexpected bytes")
        zip_buffer.seek(0)
        manifest_cell = {
            "cellId": "RW9",
            "archiveMember": member,
            "sourceSha256": "0" * 64,
            "referenceCount": 0,
            "firstAtOrBelow80Index": 0,
        }
        with zipfile.ZipFile(zip_buffer) as archive, self.assertRaises(ValueError):
            extract_cell(archive, manifest_cell)

    def test_mat_archive_rejects_non_monotone_reference_dates(self) -> None:
        steps = make_mat_steps([1.0, 0.8])
        steps[1]["date"] = "06-Jan-2014 16:31:49"
        zip_buffer, manifest_cell = make_mat_archive(steps)
        with zipfile.ZipFile(zip_buffer) as archive, self.assertRaisesRegex(ValueError, "dates do not strictly increase"):
            extract_cell(archive, manifest_cell)

    def test_build_artifact_rejects_archive_digest_mismatch(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            archive_path = Path(temporary_directory) / "source.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr("member", b"source")
            manifest = {
                "archiveBytes": archive_path.stat().st_size,
                "archiveMd5": "0" * 32,
                "archiveSha256": "0" * 64,
            }
            with self.assertRaisesRegex(ValueError, "archive digest mismatch"):
                build_artifact(manifest, archive_path, {})

    def test_build_artifact_rejects_zip_crc_error(self) -> None:
        steps = make_mat_steps([1.0, 0.8])
        zip_buffer, manifest_cell = make_mat_archive(steps)
        archive_bytes = bytearray(zip_buffer.getvalue())
        with zipfile.ZipFile(io.BytesIO(archive_bytes)) as archive:
            info = archive.getinfo(manifest_cell["archiveMember"])
        name_length = len(manifest_cell["archiveMember"].encode("utf-8"))
        extra_length = len(info.extra)
        data_start = info.header_offset + 30 + name_length + extra_length
        archive_bytes[data_start] ^= 0x01

        with tempfile.TemporaryDirectory() as temporary_directory:
            archive_path = Path(temporary_directory) / "corrupt.zip"
            archive_path.write_bytes(archive_bytes)
            manifest = {
                "archiveBytes": len(archive_bytes),
                "archiveMd5": hashlib.md5(archive_bytes).hexdigest(),
                "archiveSha256": hashlib.sha256(archive_bytes).hexdigest(),
            }
            with self.assertRaisesRegex(ValueError, "ZIP CRC"):
                build_artifact(manifest, archive_path, {})

    def test_build_artifact_rejects_unmapped_archive_member(self) -> None:
        with tempfile.TemporaryDirectory() as temporary_directory:
            archive_path = Path(temporary_directory) / "extra.zip"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr("unexpected.mat", b"source")
            archive_bytes = archive_path.read_bytes()
            manifest = {
                "archiveBytes": len(archive_bytes),
                "archiveMd5": hashlib.md5(archive_bytes).hexdigest(),
                "archiveSha256": hashlib.sha256(archive_bytes).hexdigest(),
                "cells": [],
            }
            with self.assertRaisesRegex(ValueError, "unexpected=.*unexpected.mat"):
                build_artifact(manifest, archive_path, {})


class SerializationTests(unittest.TestCase):
    def test_source_date_format_is_fixed_and_timezone_free(self) -> None:
        parsed = parse_source_date("06-Jan-2014 16:31:49")
        self.assertEqual(parsed.strftime("%Y-%m-%dT%H:%M:%S"), "2014-01-06T16:31:49")

    def test_jcs_bytes_have_no_newline_or_whitespace(self) -> None:
        value = {"z": 2, "a": 1}
        expected = b'{"a":1,"z":2}'
        with tempfile.TemporaryDirectory() as temporary_directory:
            output = Path(temporary_directory) / "artifact.jcs.json"
            actual_digest = write_jcs(output, value)
            self.assertEqual(output.read_bytes(), expected)
            self.assertEqual(actual_digest, hashlib.sha256(expected).hexdigest())


class EstimatorTests(unittest.TestCase):
    def test_specification_golden_theil_sen_fixture(self) -> None:
        capacities = [8_110_000, 8_080_000, 8_060_000, 8_040_000, 8_010_000]
        status, remaining = predict_prefix(capacities, "theil_sen", 10_000_000)
        self.assertEqual(status, "point_estimate")
        self.assertAlmostEqual(remaining, 12.0 / 29.0, delta=1e-12)

    def test_g4_uses_even_group_medians(self) -> None:
        values = [value * 10_000 for value in [100, 99, 98, 97, 96, 95, 94, 93, 92, 91, 90, 89]]
        status, remaining = predict_prefix(values, "theil_sen", 1_000_000)
        self.assertEqual(status, "point_estimate")
        self.assertAlmostEqual(remaining, 9.0, delta=1e-12)

    def test_flat_history_is_insufficient(self) -> None:
        status, remaining = predict_prefix([1_000_000] * 8, "theil_sen")
        self.assertEqual((status, remaining), ("insufficient_evidence", None))

    def test_minimum_history_gate(self) -> None:
        four_points = [1_000_000, 980_000, 960_000, 940_000]
        status, estimate = predict_prefix(four_points, "theil_sen", 1_000_000)
        self.assertEqual((status, estimate), ("insufficient_evidence", None))

    def test_group_decline_boundary_is_inclusive(self) -> None:
        at_boundary = [100.0, 99.0, 99.0, 98.0, 99.0, 98.0]
        below_boundary = [100.0, 99.0, 99.0, 98.0, 99.0, 98.01]
        self.assertEqual(group_decline(at_boundary), 1.0)
        self.assertLess(group_decline(below_boundary), 1.0)

        scaled_boundary = [int(value * 10_000) for value in at_boundary]
        scaled_below = [int(value * 10_000) for value in below_boundary]
        self.assertNotEqual(predict_prefix(scaled_boundary, "theil_sen", 1_000_000)[0], "insufficient_evidence")
        self.assertEqual(predict_prefix(scaled_below, "theil_sen", 1_000_000), ("insufficient_evidence", None))

    def test_horizon_gate_is_inclusive_at_span(self) -> None:
        at_span = [int(value * 10_000) for value in [100.0, 97.5, 95.0, 92.5, 90.0]]
        just_outside = [int(value * 10_000) for value in [100.0, 97.51, 95.02, 92.53, 90.04]]
        status, remaining = predict_prefix(at_span, "theil_sen", 1_000_000)
        self.assertEqual(status, "point_estimate")
        self.assertAlmostEqual(remaining, 4.0, delta=1e-12)
        self.assertEqual(predict_prefix(just_outside, "theil_sen", 1_000_000)[0], "outside_observed_horizon")

    def test_outlier_rebound_is_deterministic_and_does_not_force_threshold(self) -> None:
        soh = [100.0, 99.0, 98.0, 97.0, 96.0, 103.0, 94.0, 93.0, 92.0, 91.0, 90.0, 89.0]
        capacities = [int(value * 10_000) for value in soh]
        first = predict_prefix(capacities, "theil_sen", 1_000_000)
        second = predict_prefix(capacities, "theil_sen", 1_000_000)
        self.assertEqual(first, ("point_estimate", 9.0))
        self.assertEqual(second, ("point_estimate", 9.0))

    def test_non_threshold_rebound_remains_forecastable(self) -> None:
        soh = [100.0, 97.0, 98.0, 94.0, 95.0, 91.0, 93.0, 89.0, 90.0, 86.0, 88.0, 84.0, 85.0]
        capacities = [int(value * 10_000) for value in soh]
        result = predict_prefix(capacities, "theil_sen", 1_000_000)
        self.assertEqual(result, ("point_estimate", 4.0))

    def test_threshold_reached_outside_estimator_window_is_still_sticky(self) -> None:
        capacities = [1_000_000, 800_000] + [900_000] * 24
        status, estimate = predict_prefix(capacities, "theil_sen", 1_000_000)
        self.assertEqual((status, estimate), ("threshold_reached", None))

    def test_outside_observed_horizon_status(self) -> None:
        capacities = [1_000_000, 990_000, 980_000, 970_000, 960_000]
        status, estimate = predict_prefix(capacities, "theil_sen", 1_000_000)
        self.assertEqual(status, "outside_observed_horizon")
        self.assertGreater(estimate, 4.0)

    def test_threshold_uses_exact_integer_ratio_and_sticks_after_rebound(self) -> None:
        self.assertFalse(has_crossed_threshold(800_001, 1_000_000))
        self.assertTrue(has_crossed_threshold(800_000, 1_000_000))
        status, estimate = predict_prefix([1_000_000, 800_000, 900_000], "theil_sen", 1_000_000)
        self.assertEqual((status, estimate), ("threshold_reached", None))

    def test_threshold_comparison_rejects_non_integer_inputs(self) -> None:
        with self.assertRaises(ValueError):
            has_crossed_threshold(800_000.0, 1_000_000)

    def test_ols_slope_fixture(self) -> None:
        soh = [100.0 - index for index in range(16)]
        self.assertEqual(ols_slope(soh), -1.0)
        capacities = [int(value * 10_000) for value in soh]
        status, remaining = predict_prefix(capacities, "ols", 1_000_000)
        self.assertEqual(status, "point_estimate")
        self.assertEqual(remaining, 5.0)

    def test_unknown_model_is_rejected(self) -> None:
        with self.assertRaises(ValueError):
            predict_prefix([90.0, 89.0, 88.0, 87.0, 86.0], "other")

    def test_target_bracket_and_exact_threshold(self) -> None:
        bracket = calculate_crossing_target([1000, 790], [100.0, 79.0], 1)
        self.assertEqual(bracket, (0.0, 1.0, 20.0 / 21.0))
        exact = calculate_crossing_target([1000, 800], [100.0, 80.0], 1)
        self.assertEqual(exact, (1.0, 1.0, 1.0))

    def test_horizon_bin_boundaries(self) -> None:
        self.assertIsNone(horizon_bin(0.0))
        self.assertEqual(horizon_bin(1.0), "0-1")
        self.assertEqual(horizon_bin(1.000001), "1-3")
        self.assertEqual(horizon_bin(3.0), "1-3")
        self.assertEqual(horizon_bin(3.000001), "3+")

    def test_future_threshold_value_does_not_change_prior_forecast(self) -> None:
        prior_series = [2_000_000, 1_940_000, 1_900_000, 1_850_000, 1_800_000]
        later_crossing_series = prior_series + [1_600_000]
        prior_result = evaluate_model(make_cell(prior_series), "theil_sen")
        crossing_result = evaluate_model(make_cell(later_crossing_series), "theil_sen")
        self.assertEqual(
            prior_result["forecasts"][-1],
            crossing_result["forecasts"][-1],
        )

    def test_first_threshold_is_sticky_after_rebound(self) -> None:
        self.assertEqual(find_crossing([1_000_000, 810_000, 790_000, 900_000]), 2)

    def test_latest_history_is_capped_at_25(self) -> None:
        capacities = [1_000_000 - index * 5_000 for index in range(31)]
        result = evaluate_model(make_cell(capacities), "theil_sen")
        self.assertEqual(result["forecasts"][-1]["originIndex"], 30)
        self.assertEqual(result["forecasts"][-1]["historyCount"], 25)


class CensoredEvaluationTests(unittest.TestCase):
    def test_no_crossing_status_counts_and_error_exclusion(self) -> None:
        cell = make_cell([1_000_000, 950_000, 900_000, 850_000, 810_000])
        for model in ("theil_sen", "ols"):
            result = evaluate_model(cell, model)
            self.assertEqual(result["outcome"], "right_censored")
            self.assertEqual(result["censorIndex"], 4)
            self.assertEqual(result["originCount"], 5)
            self.assertEqual(result["errorPointForecastDenominator"], 0)
            self.assertIsNone(result["interpolatedTargetMae"])
            self.assertIsNone(result["observedIntervalDistanceMae"])
            self.assertEqual(
                result["statusCounts"],
                {"insufficient_evidence": 4, "outside_observed_horizon": 0, "point_estimate": 1},
            )
            self.assertEqual(result["horizonBins"], [])

    def test_origins_stop_before_first_threshold(self) -> None:
        cell = make_cell([1_000_000, 950_000, 800_000, 790_000])
        result = evaluate_model(cell, "theil_sen")
        self.assertEqual(result["firstAtOrBelow80Index"], 2)
        self.assertEqual(result["originCount"], 2)
        self.assertTrue(all(row["originIndex"] < 2 for row in result["forecasts"]))

    def test_crossed_series_bins_denominators_maes_and_macro(self) -> None:
        base = [1_000_000 - index * 20_000 for index in range(16)]
        capacity_series = [
            base,
            [value + (8_000 if index % 2 else -5_000) if index < 10 else value for index, value in enumerate(base)],
            [
                value + (12_000 if index in (3, 7, 9) else -3_000 if index in (2, 5, 8) else 0)
                if index < 10 else value
                for index, value in enumerate(base)
            ],
            [value + (15_000 if index % 3 == 1 else -7_000 if index % 3 == 2 else 0) if index < 10 else value
             for index, value in enumerate(base)],
        ]
        cells = []
        for cell_id, capacities in zip(("A", "B", "C", "D"), capacity_series):
            cell = make_cell(capacities)
            cell["cellId"] = cell_id
            cells.append(cell)
        report = build_report(
            {
                "cells": [
                    {
                        "cellId": cell["cellId"],
                        "measurements": cell["measurements"],
                    }
                    for cell in cells
                ]
            },
            "0" * 64,
        )

        crossed = report["cells"][0]["theilSen"]
        self.assertEqual(crossed["firstAtOrBelow80Index"], 10)
        self.assertEqual(crossed["originCount"], 10)
        self.assertEqual(crossed["statusCounts"], {
            "insufficient_evidence": 4,
            "outside_observed_horizon": 1,
            "point_estimate": 5,
        })
        self.assertEqual(
            [(row["bin"], row["originCount"], row["pointForecastDenominator"]) for row in crossed["horizonBins"]],
            [("0-1", 1, 1), ("1-3", 2, 2), ("3+", 7, 2)],
        )
        report_cells = {cell["cellId"]: cell["theilSen"] for cell in report["cells"]}
        expected_first_bin = {"A": (0.0, 0.0), "B": (0.0, 0.0), "C": (0.6, 0.6), "D": (0.0, 0.0)}
        for cell_id, (target_mae, interval_mae) in expected_first_bin.items():
            row = report_cells[cell_id]["horizonBins"][0]
            self.assertAlmostEqual(row["interpolatedTargetMae"], target_mae, delta=1e-12)
            self.assertAlmostEqual(row["observedIntervalDistanceMae"], interval_mae, delta=1e-12)

        macro = report["unweightedCellMacroMean"]["theilSen"]
        self.assertEqual([row["cellCount"] for row in macro], [4, 4, 4])
        self.assertAlmostEqual(macro[0]["unweightedMeanInterpolatedTargetMae"], 0.15, delta=1e-12)
        self.assertAlmostEqual(macro[0]["unweightedMeanObservedIntervalDistanceMae"], 0.15, delta=1e-12)
        self.assertAlmostEqual(macro[1]["unweightedMeanInterpolatedTargetMae"], 0.3125, delta=1e-12)
        self.assertAlmostEqual(macro[1]["unweightedMeanObservedIntervalDistanceMae"], 0.2375, delta=1e-12)
        self.assertAlmostEqual(macro[2]["unweightedMeanInterpolatedTargetMae"], 0.14375, delta=1e-12)
        self.assertAlmostEqual(macro[2]["unweightedMeanObservedIntervalDistanceMae"], 0.06875, delta=1e-12)

    def test_exact_threshold_reports_zero_width_measured_bracket(self) -> None:
        cell = make_cell([1_000_000, 980_000, 960_000, 940_000, 920_000, 800_000])
        result = evaluate_model(cell, "theil_sen")
        self.assertEqual(result["firstAtOrBelow80Index"], 5)
        self.assertEqual(result["measuredCapacityBracketIndices"], [5, 5])
        self.assertEqual(result["scoringIntervalIndices"], [5.0, 5.0])


if __name__ == "__main__":
    unittest.main()
