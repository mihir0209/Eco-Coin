"""Request and validate the Pico's one-shot, no-measurement diagnostics.

The result verifies only the reported I2C identities and register settings. It
does not verify a physical cell disconnect or the isolation barrier.
"""

from __future__ import annotations

import argparse
import json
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


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", required=True, help="local Pico USB-CDC serial port")
    parser.add_argument("--baud", type=int, default=115200)
    parser.add_argument("--timeout-seconds", type=float, default=3.0)
    parser.add_argument("--wait-ready", action="store_true", help="wait for the logger ready banner before sending diagnostics")
    parser.add_argument("--output", type=Path, required=True, help="new report path outside the repository")
    parser.add_argument(
        "--confirm-cell-disconnected",
        action="store_true",
        required=True,
        help="operator attestation that the cell is physically disconnected before diagnostics",
    )
    args = parser.parse_args()
    output_path = args.output.resolve()
    repository_root = Path(__file__).resolve().parents[2]
    if args.baud != 115200 or args.timeout_seconds <= 0 or output_path.exists() or output_path.is_relative_to(repository_root):
        parser.error("use 115200 baud, a positive timeout and a new report path outside the repository")
    if not output_path.parent.is_dir():
        parser.error("report parent directory must already exist")

    try:
        import serial
    except ImportError:
        parser.error("install pyserial in the separate host capture environment")

    try:
        with serial.serial_for_url(args.port, args.baud, timeout=min(1.0, args.timeout_seconds)) as connection:
            if args.wait_ready:
                response = request_diagnostic(connection, args.timeout_seconds)
            else:
                response = send_diagnostic(connection, args.timeout_seconds)
    except (OSError, serial.SerialException, TimeoutError) as error:
        sys.stderr.write(f"No-cell diagnostic failed or timed out: {error}\n")
        return 1

    faults = validate_diagnostic_response(response)
    with output_path.open("x", encoding="utf-8", newline="\n") as report:
        json.dump(response, report, indent=2, sort_keys=True)
        report.write("\n")
    if faults:
        sys.stderr.write("Diagnostic response rejected: " + "; ".join(faults) + "\n")
        return 1
    sys.stdout.write(
        "Register-only diagnostics passed. This does not verify cell absence, isolation, measurement accuracy, procedure, or hardware safety.\n"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
