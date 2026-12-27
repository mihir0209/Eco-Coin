"""Read UTF-8 JSONL frames from Pico USB serial, validate, and save raw lines.

This utility never changes a measurement, fills gaps, approves a test stage, or
converts the captured samples to a browser notebook value.
"""

from __future__ import annotations

import argparse
from contextlib import ExitStack
import json
import queue
import sys
import threading
import time
from pathlib import Path
from typing import Any

from monitor_core import OPERATOR_STAGES, parse_operator_stage, stage_transition_error, validate_stream_order

TERMINAL_STAGE = "post_reference_discharge_rest"
READY_BANNER = b"ECOCOIN_LIFECYCLE_MONITOR_READY"


def parse_stage_command(line: str) -> str | None:
    return parse_operator_stage(line)


def encode_stage_command(stage: str) -> bytes:
    if stage not in OPERATOR_STAGES:
        raise ValueError(f"unsupported operator stage: {stage}")
    return f"STAGE {stage}\n".encode("ascii")


def validate_capture_frames(lines: list[str]) -> tuple[list[dict[str, Any]], list[str]]:
    frames: list[dict[str, Any]] = []
    errors: list[str] = []
    previous_sequence = -1
    previous_monotonic_us = -1
    expected_run_id: str | None = None
    previous_stage: str | None = None
    terminal_seen = False
    stream_started = False

    for line_number, line in enumerate(lines, start=1):
        try:
            frame = json.loads(line)
        except json.JSONDecodeError:
            errors.append(f"line {line_number}: invalid JSON")
            continue
        if not isinstance(frame, dict):
            errors.append(f"line {line_number}: frame must be a JSON object")
            continue
        if frame.get("schema") != "ecocoin.lab-monitor.v0.1":
            errors.append(f"line {line_number}: unknown frame schema")
        if terminal_seen:
            errors.append(f"line {line_number}: frame follows the terminal stage")
        run_id = frame.get("runId")
        if not isinstance(run_id, str) or not run_id:
            errors.append(f"line {line_number}: invalid run ID")
        elif expected_run_id is None:
            expected_run_id = run_id
        elif run_id != expected_run_id:
            errors.append(f"line {line_number}: run ID changed inside the capture")

        faults = validate_stream_order(frame, previous_sequence, previous_monotonic_us)
        if faults:
            errors.append(f"line {line_number}: " + ", ".join(faults))
        stage_error = stage_transition_error(previous_stage, frame.get("stage"))
        if stage_error:
            errors.append(f"line {line_number}: {stage_error}")
        if frame.get("faults"):
            errors.append(f"line {line_number}: device reported faults: {','.join(str(value) for value in frame['faults'])}")
        if isinstance(frame.get("sequence"), int) and not isinstance(frame.get("sequence"), bool):
            previous_sequence = frame["sequence"]
        if isinstance(frame.get("monotonicUs"), int) and not isinstance(frame.get("monotonicUs"), bool):
            previous_monotonic_us = frame["monotonicUs"]
        if isinstance(frame.get("stage"), str):
            previous_stage = frame["stage"]
        frames.append(frame)
        if frame.get("stage") == TERMINAL_STAGE:
            terminal_seen = True
    if not frames:
        errors.append("capture has no valid JSON object frames")
    elif not terminal_seen:
        errors.append(f"capture has no operator-marked {TERMINAL_STAGE} terminal frame")
    return frames, errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", required=True, help="serial port containing the already-open Pico data stream")
    parser.add_argument("--baud", type=int, default=115200)
    parser.add_argument("--output", required=True, type=Path, help="new .jsonl path outside the repository")
    parser.add_argument("--frame-timeout-seconds", type=float, default=2.0, help="stop if the Pico stream is silent longer than this")
    parser.add_argument("--stage", action="append", choices=OPERATOR_STAGES, help="send an operator stage marker before capture; repeatable")
    parser.add_argument("--interactive-stages", action="store_true", help="read `STAGE <name>` commands from stdin while capturing")
    parser.add_argument("--enable-measurements", action="store_true", help="explicitly request measured frames; only after all physical gates and shunt configuration are approved")
    parser.add_argument("--confirm-physical-gates-approved", action="store_true", help="operator attestation required with --enable-measurements")
    args = parser.parse_args()
    if args.enable_measurements and not args.confirm_physical_gates_approved:
        parser.error("--enable-measurements also requires --confirm-physical-gates-approved")

    try:
        import serial
    except ImportError:
        parser.error("install pyserial in the separate host capture environment")
    output_path = args.output.resolve()
    repository_root = Path(__file__).resolve().parents[2]
    raw_path = output_path.with_suffix(output_path.suffix + ".serial")
    if (args.baud != 115200 or output_path.suffix.lower() != ".jsonl" or output_path.exists() or raw_path.exists() or
            output_path.is_relative_to(repository_root) or args.frame_timeout_seconds <= 0 or not output_path.parent.is_dir()):
        parser.error("use 115200 baud, a positive frame timeout, and new .jsonl/.serial paths in an existing directory outside the repository")

    try:
        connection_context = serial.Serial(args.port, args.baud, timeout=min(1.0, args.frame_timeout_seconds))
    except (serial.SerialException, OSError) as error:
        sys.stderr.write(f"Could not open local serial port {args.port}: {error}\n")
        return 1

    try:
        with ExitStack() as resources:
            connection = resources.enter_context(connection_context)
            output = resources.enter_context(output_path.open("xb"))
            raw_output = resources.enter_context(raw_path.open("xb"))
            return capture_stream(args, serial, connection, output, raw_output, output_path)
    except (OSError, serial.SerialException) as error:
        sys.stderr.write(f"Capture I/O failed; JSONL and/or raw sidecar are incomplete: {error}\n")
        return 1


def capture_stream(args, serial, connection, output, raw_output, output_path):
    error_count = 0
    previous_sequence = -1
    previous_monotonic_us = -1
    expected_run_id: str | None = None
    previous_stage: str | None = None
    terminal_seen = False
    stream_started = False
    last_frame_at = time.monotonic()
    stop_input = threading.Event()
    stage_input_started = False
    pending_stages = list(args.stage or [])
    incoming_stages: queue.Queue[str] = queue.Queue()
    awaiting_stage: str | None = None

    def read_stage_commands() -> None:
        for line in sys.stdin:
            if stop_input.is_set():
                return
            stage = parse_stage_command(line)
            if stage is None:
                sys.stderr.write(f"Ignored invalid stage command: {line.strip()}\n")
                continue
            incoming_stages.put(stage)

    if args.interactive_stages:
        sys.stderr.write("Interactive stage input is armed and will start after the first valid device frame.\n")
    sys.stderr.write("Use `--stage <stage>` or `STAGE <stage>` with --interactive-stages for operator markers. The complete ordered stage sequence is required. The .serial sidecar preserves every received line; JSONL contains only validated device frames. Capture stops at the terminal stage or first invalid/faulted frame; Ctrl-C leaves both outputs incomplete.\n")
    try:
        while True:
            raw_line = connection.readline()
            if not raw_line:
                if time.monotonic() - last_frame_at > args.frame_timeout_seconds:
                    error_count += 1
                    sys.stderr.write("Pico stream timed out; raw output is incomplete and must not be accepted.\n")
                    break
                continue
            last_frame_at = time.monotonic()
            raw_output.write(raw_line)
            raw_output.flush()
            try:
                frame = json.loads(raw_line.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                if raw_line.strip() == READY_BANNER and getattr(args, "enable_measurements", False):
                    connection.write(b"COMMAND ENABLE_MEASUREMENTS\n")
                    connection.flush()
                    continue
                if not stream_started:
                    sys.stderr.write("Ignoring non-JSON USB-CDC startup preamble before the first device frame.\n")
                    continue
                error_count += 1
                sys.stderr.write("Rejected malformed JSON line; raw line was preserved.\n")
                break
            if not isinstance(frame, dict):
                if not stream_started:
                    sys.stderr.write("Ignoring non-object USB-CDC startup preamble before the first device frame.\n")
                    continue
                error_count += 1
                sys.stderr.write("Rejected non-object frame; raw line was preserved.\n")
                break
            stream_started = True
            frame_errors = []
            if frame.get("schema") != "ecocoin.lab-monitor.v0.1":
                frame_errors.append("unknown-frame-schema")
            run_id = frame.get("runId")
            if not isinstance(run_id, str) or not run_id:
                frame_errors.append("invalid-run-id")
            elif expected_run_id is None:
                expected_run_id = run_id
            elif run_id != expected_run_id:
                frame_errors.append("run-id-changed")
            frame_errors.extend(validate_stream_order(frame, previous_sequence, previous_monotonic_us))
            stage_error = stage_transition_error(previous_stage, frame.get("stage"))
            if stage_error:
                frame_errors.append(stage_error)
            if not isinstance(frame.get("faults"), list):
                frame_errors.append("fault-list-invalid")
            elif frame["faults"]:
                frame_errors.extend(f"device-{fault}" for fault in frame["faults"])
            if frame_errors:
                error_count += 1
                sys.stderr.write(f"Rejected frame {frame.get('sequence', '?')}: {','.join(sorted(set(frame_errors)))}\n")
                break

            output.write(raw_line)
            output.flush()
            if isinstance(frame.get("sequence"), int) and not isinstance(frame.get("sequence"), bool):
                previous_sequence = frame["sequence"]
            if isinstance(frame.get("monotonicUs"), int) and not isinstance(frame.get("monotonicUs"), bool):
                previous_monotonic_us = frame["monotonicUs"]
            if isinstance(frame.get("stage"), str):
                previous_stage = frame["stage"]

            if awaiting_stage is not None and frame.get("stage") == awaiting_stage:
                awaiting_stage = None
            if awaiting_stage is None:
                next_stage = pending_stages.pop(0) if pending_stages else None
                if next_stage is None and not incoming_stages.empty():
                    next_stage = incoming_stages.get_nowait()
                if next_stage is not None:
                    connection.write(encode_stage_command(next_stage))
                    connection.flush()
                    awaiting_stage = next_stage

            if args.interactive_stages and not stage_input_started:
                threading.Thread(target=read_stage_commands, name="lifecycle-stage-input", daemon=True).start()
                stage_input_started = True

            if frame.get("stage") == TERMINAL_STAGE:
                terminal_seen = True
                sys.stderr.write(f"Capture complete through all required operator-marked stages; this does not approve the procedure or measurements. Raw file: {output_path}\n")
                break
    except KeyboardInterrupt:
        sys.stderr.write(f"Capture interrupted. Raw file is incomplete and must not be accepted: {output_path}\n")
        stop_input.set()
        return 2
    except (OSError, serial.SerialException) as error:
        error_count += 1
        sys.stderr.write(f"Capture I/O failed; JSONL and/or raw sidecar are incomplete: {error}\n")
    finally:
        stop_input.set()

    if not terminal_seen and error_count == 0:
        error_count = 1
        sys.stderr.write(f"Capture ended without terminal stage. Raw file is incomplete: {output_path}\n")
    return 0 if terminal_seen and error_count == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
