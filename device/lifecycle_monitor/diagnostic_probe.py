"""Request and validate the Pico's one-shot, no-measurement diagnostics.

The result verifies only the reported I2C identities and register settings. It
does not verify a physical cell disconnect or the isolation barrier.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import sys
import time

try:
    from .monitor_core import validate_diagnostic_response
except ImportError:
    from monitor_core import validate_diagnostic_response

DIAGNOSTIC_COMMAND = b"COMMAND DIAGNOSTICS_ONLY\n"
DIAGNOSTIC_SCHEMA = "ecocoin.lab-monitor-commissioning.v0.1"
READY_BANNER = b"ECOCOIN_LIFECYCLE_MONITOR_READY"


class RecordingConnection:
    """Preserve each received and transmitted serial byte string as JSONL hex."""

    def __init__(self, connection, transcript):
        self.connection = connection
        self.transcript = transcript

    def _record(self, direction, data):
        if not data:
            return
        record = {"direction": direction, "bytesHex": data.hex()}
        self.transcript.write(json.dumps(record, sort_keys=True) + "\n")
        self.transcript.flush()

    def readline(self):
        line = self.connection.readline()
        self._record("rx", line)
        return line

    def write(self, data):
        written = self.connection.write(data)
        if isinstance(written, int) and written > 0:
            self._record("tx", data[:written])
        return written

    def flush(self):
        return self.connection.flush()


def read_diagnostic(connection, timeout_seconds: float) -> dict:
    deadline = time.monotonic() + timeout_seconds
    while time.monotonic() < deadline:
        line = connection.readline()
        if not line:
            continue
        try:
            response = json.loads(line.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            continue
        if isinstance(response, dict) and response.get("schema") == DIAGNOSTIC_SCHEMA:
            return response
    raise TimeoutError("Pico did not return a no-cell commissioning diagnostic frame before timeout.")


def request_diagnostic(connection, timeout_seconds: float) -> dict:
    deadline = time.monotonic() + timeout_seconds
    while time.monotonic() < deadline:
        line = connection.readline()
        if line.strip() == READY_BANNER:
            connection.write(DIAGNOSTIC_COMMAND)
            connection.flush()
            return read_diagnostic(connection, max(0.1, deadline - time.monotonic()))
    raise TimeoutError("Pico did not announce that its USB-CDC logger was ready for diagnostics.")


def send_diagnostic(connection, timeout_seconds: float) -> dict:
    connection.write(DIAGNOSTIC_COMMAND)
    connection.flush()
    return read_diagnostic(connection, timeout_seconds)


def write_invocation_record(path: Path, record: dict) -> None:
    with path.open("x", encoding="utf-8", newline="\n") as output:
        output.write(json.dumps(record, sort_keys=True) + "\n")


def append_invocation_event(path: Path, event: dict) -> None:
    with path.open("a", encoding="utf-8", newline="\n") as output:
        output.write(json.dumps(event, sort_keys=True) + "\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", required=True, help="local Pico USB-CDC serial port")
    parser.add_argument("--baud", type=int, default=115200)
    parser.add_argument("--timeout-seconds", type=float, default=3.0)
    parser.add_argument("--wait-ready", action="store_true", required=True,
                        help="required: wait for the logger ready banner before sending diagnostics")
    parser.add_argument("--output", type=Path, required=True, help="new report path outside the repository")
    parser.add_argument("--serial-log", type=Path, required=True, help="new direction-tagged JSONL serial byte transcript outside the repository")
    parser.add_argument("--invocation-record", type=Path, required=True,
                        help="new operator invocation record outside the repository; this is not proof of physical disconnection")
    parser.add_argument("--operator-id", required=True, help="operator identifier recorded with the command-line attestation")
    parser.add_argument("--record-id", required=True, help="approved no-cell commissioning record identifier")
    parser.add_argument("--isolation-configuration-id", required=True,
                        help="approved host/USB isolation configuration used for the entire diagnostic connection")
    parser.add_argument(
        "--confirm-cell-disconnected",
        action="store_true",
        required=True,
        help="operator attestation that the cell is physically disconnected before diagnostics",
    )
    args = parser.parse_args()
    output_path = args.output.resolve()
    serial_log_path = args.serial_log.resolve()
    invocation_path = args.invocation_record.resolve()
    repository_root = Path(__file__).resolve().parents[2]
    output_paths = (output_path, serial_log_path, invocation_path)
    if (args.baud != 115200 or not math.isfinite(args.timeout_seconds) or args.timeout_seconds <= 0 or
            not args.operator_id.strip() or not args.record_id.strip() or not args.isolation_configuration_id.strip() or
            len(set(output_paths)) != len(output_paths) or
            any(candidate.exists() or candidate.is_relative_to(repository_root) for candidate in output_paths)):
        parser.error("use a finite positive timeout, a nonempty operator ID and distinct new report paths outside the repository")
    if any(not candidate.parent.is_dir() for candidate in output_paths):
        parser.error("report and serial-log parent directories must already exist")

    try:
        import serial
    except ImportError:
        parser.error("install pyserial in the separate host capture environment")

    invocation_started_at = datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    write_invocation_record(invocation_path, {
        "schema": "ecocoin.no-cell-diagnostic-invocation.v1",
        "event": "invocation-started",
        "classification": "operator command-line attestation; not proof of physical cell disconnection",
        "operatorId": args.operator_id.strip(),
        "recordId": args.record_id.strip(),
        "isolationConfigurationId": args.isolation_configuration_id.strip(),
        "recordedAtUtc": invocation_started_at,
        "commandRequested": "DIAGNOSTICS_ONLY",
        "cellDisconnectedAttestedByOperator": True,
        "physicalDisconnectionProof": False,
        "physicalIsolationProof": False,
    })
    try:
        with serial_log_path.open("x", encoding="utf-8", newline="\n") as transcript:
            with serial.serial_for_url(args.port, args.baud, timeout=min(1.0, args.timeout_seconds)) as raw_connection:
                connection = RecordingConnection(raw_connection, transcript)
                if args.wait_ready:
                    response = request_diagnostic(connection, args.timeout_seconds)
                else:
                    response = send_diagnostic(connection, args.timeout_seconds)
    except (OSError, serial.SerialException, TimeoutError) as error:
        append_invocation_event(invocation_path, {
            "schema": "ecocoin.no-cell-diagnostic-invocation.v1",
            "event": "diagnostic-failed",
            "recordedAtUtc": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
            "errorType": type(error).__name__,
            "physicalDisconnectionProof": False,
            "physicalIsolationProof": False,
        })
        sys.stderr.write(f"No-cell diagnostic failed or timed out: {error}\n")
        return 1

    faults = validate_diagnostic_response(response)
    with output_path.open("x", encoding="utf-8", newline="\n") as report:
        json.dump(response, report, indent=2, sort_keys=True)
        report.write("\n")
    append_invocation_event(invocation_path, {
        "schema": "ecocoin.no-cell-diagnostic-invocation.v1",
        "recordedAtUtc": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "event": "diagnostic-response-received",
        "deviceResponseRunId": response.get("runId"),
        "diagnosticReport": output_path.name,
        "serialTranscript": serial_log_path.name,
        "responseAccepted": not faults,
        "physicalDisconnectionProof": False,
        "physicalIsolationProof": False,
    })
    if faults:
        sys.stderr.write("Diagnostic response rejected: " + "; ".join(faults) + "\n")
        return 1
    sys.stdout.write(
        "Register-only diagnostics passed. This does not verify cell absence, isolation, measurement accuracy, procedure, or hardware safety.\n"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
