from __future__ import annotations

import argparse
import io
import json
from pathlib import Path
from types import SimpleNamespace
import tempfile
import unittest
from unittest.mock import patch

from capture_monitor import TERMINAL_STAGE, capture_stream, encode_stage_command, parse_stage_command, validate_capture_frames
import diagnostic_probe
from diagnostic_probe import RecordingConnection, request_diagnostic, send_diagnostic


def frame(sequence: int, stage: str = "operator_marked", run_id: str = "capture-run") -> dict[str, object]:
    return {
        "schema": "ecocoin.lab-monitor.v0.1",
        "runId": run_id,
        "sequence": sequence,
        "monotonicUs": (sequence + 1) * 100_000,
        "utc": None,
        "stage": stage,
        "currentMilliAmp": 1000,
        "shuntMilliVolt": 10,
        "rawShuntRegister": 512_000,
        "rawShuntMicroVolt": 10_000,
        "shuntResistanceMicroOhms": 10_000,
        "rawVbusRegister": round(3700 * 1000 / 195.3125) << 4,
        "cellMilliVolt": 3700,
        "cellSurfaceMilliC": 25_000,
        "rawCellSurfaceRegister": 3200,
        "ambientMilliC": 22_000,
        "ina228Status": 0x0003,
        "ina228PostReadStatus": 0x0003,
        "ina228DieMilliC": 27_000,
        "rawDieTemperatureRegister": 3456,
        "faults": [],
    }


def lines(*frames: dict[str, object]) -> list[str]:
    return [json.dumps(item) for item in frames]


class CaptureValidationTests(unittest.TestCase):
    def test_diagnostic_timeout_rejects_infinite_and_not_a_number_values(self):
        for timeout in (float("inf"), float("nan")):
            args = argparse.Namespace(
                baud=115200,
                timeout_seconds=timeout,
                operator_id="operator-test",
                record_id="NOCELL-TEST",
                isolation_configuration_id="HOST-USB-TEST",
                wait_ready=True,
                output=Path("report.json"),
                serial_log=Path("serial.jsonl"),
                invocation_record=Path("invocation.json"),
            )
            with patch.object(diagnostic_probe.argparse.ArgumentParser, "parse_args", return_value=args), \
                    patch.object(Path, "resolve", autospec=True, side_effect=lambda path: path), \
                    patch.object(Path, "is_relative_to", return_value=False), \
                    patch.object(diagnostic_probe.argparse.ArgumentParser, "error", side_effect=SystemExit(2)):
                with self.assertRaises(SystemExit):
                    diagnostic_probe.main()

    def test_invocation_record_classifies_operator_attestation_as_not_physical_proof(self):
        with tempfile.TemporaryDirectory() as directory:
            record_path = Path(directory) / "invocation.json"
            diagnostic_probe.write_invocation_record(record_path, {
                "schema": "ecocoin.no-cell-diagnostic-invocation.v1",
                "classification": "operator command-line attestation; not proof of physical cell disconnection",
                "cellDisconnectedAttestedByOperator": True,
                "physicalDisconnectionProof": False,
                "physicalIsolationProof": False,
            })
            record = json.loads(record_path.read_text(encoding="utf-8"))
            self.assertTrue(record["cellDisconnectedAttestedByOperator"])
            self.assertFalse(record["physicalDisconnectionProof"])
            self.assertFalse(record["physicalIsolationProof"])

    def test_diagnostic_probe_preserves_received_and_transmitted_serial_bytes(self):
        class DiagnosticConnection:
            def __init__(self):
                self.lines = iter((b"ECOCOIN_LIFECYCLE_MONITOR_READY\r\n",))
                self.writes: list[bytes] = []

            def readline(self):
                return next(self.lines)

            def write(self, data):
                self.writes.append(data)
                return len(data)

            def flush(self):
                return None

        raw_connection = DiagnosticConnection()
        transcript = io.StringIO()
        connection = RecordingConnection(raw_connection, transcript)

        self.assertEqual(connection.readline(), b"ECOCOIN_LIFECYCLE_MONITOR_READY\r\n")
        connection.write(b"COMMAND DIAGNOSTICS_ONLY\n")
        connection.flush()
        records = [json.loads(line) for line in transcript.getvalue().splitlines()]
        self.assertEqual(records, [
            {"direction": "rx", "bytesHex": b"ECOCOIN_LIFECYCLE_MONITOR_READY\r\n".hex()},
            {"direction": "tx", "bytesHex": b"COMMAND DIAGNOSTICS_ONLY\n".hex()},
        ])
        self.assertEqual(raw_connection.writes, [b"COMMAND DIAGNOSTICS_ONLY\n"])

    def test_diagnostic_probe_records_only_bytes_reported_as_written(self):
        class PartialWriteConnection:
            def write(self, _data):
                return 7

            def readline(self):
                return b""

            def flush(self):
                return None

        transcript = io.StringIO()
        connection = RecordingConnection(PartialWriteConnection(), transcript)
        self.assertEqual(connection.write(b"COMMAND DIAGNOSTICS_ONLY\n"), 7)
        self.assertEqual(json.loads(transcript.getvalue()), {
            "direction": "tx",
            "bytesHex": b"COMMAND".hex(),
        })

    def test_live_capture_requires_the_full_stage_sequence(self):
        class FrameConnection:
            def __init__(self, frames: list[bytes]):
                self.frames = iter(frames)

            def readline(self) -> bytes:
                return next(self.frames)

            def write(self, _command: bytes) -> None:
                pass

            def flush(self) -> None:
                pass

        frames = [frame(0).copy(), frame(1, TERMINAL_STAGE).copy()]
        frames[0]["stage"] = "operator_marked"
        encoded = [json.dumps(item).encode("utf-8") + b"\r\n" for item in frames]
        stderr = io.StringIO()
        args = SimpleNamespace(stage=[], interactive_stages=False, frame_timeout_seconds=1.0)
        with patch("capture_monitor.sys.stderr", stderr):
            result = capture_stream(args, SimpleNamespace(SerialException=OSError), FrameConnection(encoded), io.BytesIO(), io.BytesIO(), "run.jsonl")
        self.assertEqual(result, 1)
        self.assertIn("stage transition must advance to zero_current_check", stderr.getvalue())

    def test_serial_failure_returns_incomplete_capture_status(self):
        class FailedConnection:
            def readline(self) -> bytes:
                raise OSError("serial disconnected")

        stderr = io.StringIO()
        args = SimpleNamespace(stage=[], interactive_stages=False, frame_timeout_seconds=1.0)
        with patch("capture_monitor.sys.stderr", stderr):
            result = capture_stream(args, SimpleNamespace(SerialException=OSError), FailedConnection(), io.BytesIO(), io.BytesIO(), "run.jsonl")
        self.assertEqual(result, 1)
        self.assertIn("Capture I/O failed", stderr.getvalue())

    def test_live_capture_sends_measurement_enable_only_when_explicit(self):
        class FailedConnection:
            def __init__(self):
                self.writes: list[bytes] = []
                self.ready_sent = False

            def readline(self) -> bytes:
                if not self.ready_sent:
                    self.ready_sent = True
                    return b"ECOCOIN_LIFECYCLE_MONITOR_READY\r\n"
                raise OSError("serial disconnected")

            def write(self, command: bytes) -> None:
                self.writes.append(command)

            def flush(self) -> None:
                pass

        connection = FailedConnection()
        stderr = io.StringIO()
        args = SimpleNamespace(stage=[], interactive_stages=False, frame_timeout_seconds=1.0, enable_measurements=True)
        with patch("capture_monitor.sys.stderr", stderr):
            result = capture_stream(args, SimpleNamespace(SerialException=OSError), connection, io.BytesIO(), io.BytesIO(), "run.jsonl")
        self.assertEqual(result, 1)
        self.assertEqual(connection.writes, [b"COMMAND ENABLE_MEASUREMENTS\n"])

    def test_diagnostic_probe_waits_for_logger_ready_banner(self):
        response = {
            "schema": "ecocoin.lab-monitor-commissioning.v0.1",
            "classification": "no-cell commissioning; no measured current, voltage, temperature, or capacity result",
            "runId": "probe-run",
            "sequence": 0,
            "monotonicUs": 0,
            "result": {
                "mode": "register-diagnostics-only",
                "ina228DeviceId": 0x2281,
                "cellTmp117DeviceId": 0x0117,
                "ambientTmp117DeviceId": None,
                "ina228Configuration": 0,
                "ina228AdcConfiguration": 0x7B68,
                "ina228Status": 3,
                "conversionReadyObserved": True,
                "i2cAddresses": [0x41, 0x48],
                "measurementProduced": False,
                "currentScaleConfigured": False,
                "isolationVerified": False,
                "cellConnectionVerified": False,
                "procedureApproved": False,
            },
            "fault": None,
            "measurementProduced": False,
            "procedureApproved": False,
            "isolationVerified": False,
            "cellConnectionVerified": False,
        }

        class DiagnosticConnection:
            def __init__(self):
                self.lines = iter((
                    b"ECOCOIN_LIFECYCLE_MONITOR_READY\r\n",
                    json.dumps(response).encode("utf-8") + b"\r\n",
                ))
                self.writes: list[bytes] = []

            def readline(self) -> bytes:
                return next(self.lines)

            def write(self, command: bytes) -> None:
                self.writes.append(command)

            def flush(self) -> None:
                pass

        connection = DiagnosticConnection()
        self.assertEqual(request_diagnostic(connection, 1.0), response)
        self.assertEqual(connection.writes, [b"COMMAND DIAGNOSTICS_ONLY\n"])

    def test_diagnostic_probe_can_send_command_to_prestarted_wokwi_logger(self):
        response = {
            "schema": "ecocoin.lab-monitor-commissioning.v0.1",
            "fault": None,
            "result": {},
            "measurementProduced": False,
            "procedureApproved": False,
            "isolationVerified": False,
            "cellConnectionVerified": False,
        }

        class DiagnosticConnection:
            def __init__(self):
                self.lines = iter((json.dumps(response).encode("utf-8") + b"\r\n",))
                self.writes: list[bytes] = []

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return None

            def readline(self):
                return next(self.lines)

            def write(self, command):
                self.writes.append(command)

            def flush(self):
                return None

        connection = DiagnosticConnection()
        result = send_diagnostic(connection, 1.0)
        self.assertEqual(connection.writes, [b"COMMAND DIAGNOSTICS_ONLY\n"])
        self.assertEqual(result, response)

    def test_stage_commands_are_strict_and_ascii_encoded(self):
        self.assertEqual(parse_stage_command("STAGE reference_discharge\n"), "reference_discharge")
        self.assertEqual(parse_stage_command("post_reference_discharge_rest"), TERMINAL_STAGE)
        self.assertIsNone(parse_stage_command("STAGE simulation"))
        self.assertEqual(encode_stage_command(TERMINAL_STAGE), b"STAGE post_reference_discharge_rest\n")
        with self.assertRaises(ValueError):
            encode_stage_command("simulation")

    def test_accepts_consecutive_single_run_through_terminal_stage(self):
        stages = (
            "zero_current_check",
            "reference_charge",
            "post_reference_charge_rest",
            "reference_discharge",
            TERMINAL_STAGE,
        )
        parsed, errors = validate_capture_frames(lines(*(frame(index, stage) for index, stage in enumerate(stages))))
        self.assertEqual(len(parsed), len(stages))
        self.assertEqual(errors, [])

    def test_terminal_marker_cannot_skip_required_reference_stages(self):
        _parsed, errors = validate_capture_frames(lines(frame(0), frame(1, TERMINAL_STAGE)))
        self.assertTrue(any("stage transition must advance to zero_current_check" in error for error in errors))

    def test_requires_terminal_stage(self):
        _parsed, errors = validate_capture_frames(lines(frame(0)))
        self.assertTrue(any("terminal frame" in error for error in errors))

    def test_reports_run_id_sequence_and_clock_gaps(self):
        second = frame(2, run_id="other-run")
        second["monotonicUs"] = 50_000
        _parsed, errors = validate_capture_frames(lines(frame(0), second, frame(3, TERMINAL_STAGE)))
        joined = "\n".join(errors)
        self.assertIn("run ID changed", joined)
        self.assertIn("sequence-gap-or-replay", joined)
        self.assertIn("clock-not-monotonic", joined)

    def test_reports_device_faults_and_frames_after_terminal(self):
        faulted = frame(1)
        faulted["faults"] = ["i2c-error"]
        parsed, errors = validate_capture_frames(lines(frame(0), faulted, frame(2, TERMINAL_STAGE), frame(3)))
        self.assertEqual(len(parsed), 4)
        joined = "\n".join(errors)
        self.assertIn("device reported faults", joined)
        self.assertIn("frame follows the terminal stage", joined)

    def test_rejects_invalid_json_without_accepting_empty_capture(self):
        _parsed, errors = validate_capture_frames(["not-json"])
        self.assertIn("invalid JSON", "\n".join(errors))
        self.assertIn("no valid JSON object frames", "\n".join(errors))


if __name__ == "__main__":
    unittest.main()
