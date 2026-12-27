"""Generate deterministic synthetic telemetry. This is not physical cell data."""

from __future__ import annotations

import argparse
import json
import math
import random
import uuid
from pathlib import Path

from monitor_core import (
    MAX_ABS_CURRENT_MA,
    current_milli_amp_from_shunt_micro_volts,
    encode_serial_frame,
    micro_volts_to_milli_volts,
    validate_monitor_frame,
)

SENSOR_LABEL = "simulation-only / no physical sensors"
SIMULATED_SHUNT_RESISTANCE_UOHM = 10_000
SAMPLE_COUNT = 46
SAMPLE_PERIOD_SECONDS = 0.02


def synthetic_measurement(index: int, rng: random.Random, failed_index: int | None) -> dict[str, int | None]:
    phase = index / (SAMPLE_COUNT - 1)
    current_ma = 2000 - int(1100 * phase) + rng.randint(-4, 4)
    if failed_index is not None and index == failed_index:
        current_ma = MAX_ABS_CURRENT_MA + 17
    shunt_micro_volts = round(current_ma * SIMULATED_SHUNT_RESISTANCE_UOHM / 1000)
    cell_temp_mc = 24500 + int(1000 * math.sin(phase * math.pi)) + rng.randint(-8, 8)
    ambient_mc = 22000 + rng.randint(-5, 5)
    cell_voltage_mv = 4150 - int(250 * phase)
    raw_shunt_register = (round(shunt_micro_volts / 0.3125) << 4) & 0xFFFFFF
    raw_vbus_register = round(cell_voltage_mv * 1000 / 195.3125) << 4
    return {
        "currentMilliAmp": current_milli_amp_from_shunt_micro_volts(shunt_micro_volts, SIMULATED_SHUNT_RESISTANCE_UOHM),
        "shuntMilliVolt": micro_volts_to_milli_volts(shunt_micro_volts),
        "rawShuntMicroVolt": shunt_micro_volts,
        "shuntResistanceMicroOhms": SIMULATED_SHUNT_RESISTANCE_UOHM,
        "rawShuntRegister": raw_shunt_register,
        "rawVbusRegister": raw_vbus_register,
        "cellSurfaceMilliC": cell_temp_mc,
        "rawCellSurfaceRegister": round(cell_temp_mc / 7.8125),
        "ambientMilliC": ambient_mc,
        "cellMilliVolt": cell_voltage_mv,
    }


def simulate(run_id: str, sample_count: int, dropout_index: int | None, fault_index: int | None = None) -> list[dict[str, object]]:
    rng = random.Random(4192026)
    frames: list[dict[str, object]] = []
    for index in range(sample_count):
        measurement = synthetic_measurement(index, rng, failed_index=fault_index)
        status = 0x0003
        if dropout_index is not None and index == dropout_index:
            status = 0x0001
        frame: dict[str, object] = {
            "schema": "ecocoin.lab-monitor.v0.1",
            "runId": run_id,
            "sequence": index,
            "monotonicUs": index * int(SAMPLE_PERIOD_SECONDS * 1_000_000),
            "utc": None,
            "stage": "simulation",
            **measurement,
            "ina228Status": status,
            "ina228PostReadStatus": status,
            "ina228DieMilliC": 27000,
            "rawDieTemperatureRegister": round(27000 / 7.8125),
            "faults": [],
        }
        computed_faults = validate_monitor_frame(frame)
        if dropout_index is not None and index == dropout_index:
            computed_faults.append("i2c-error")
        frame["faults"] = sorted(set(computed_faults))
        frames.append(frame)
        if frame["faults"]:
            break

    return frames


def write_output(path: Path, run_id: str, frames: list[dict[str, object]], dropout_index: int | None) -> None:
    metadata = {
        "schema": "ecocoin.lab-monitor-simulation.v0.1",
        "classification": SENSOR_LABEL,
        "runId": run_id,
        "sampleCount": len(frames),
        "faults": [
            {
                "sequence": frame["sequence"],
                "codes": frame["faults"],
            }
            for frame in frames if frame["faults"]
        ],
        "simulatedDropoutSequence": dropout_index,
        "simulatedFaultSequence": next(
            (frame["sequence"] for frame in frames if "current-range" in frame["faults"]),
            None,
        ),
    }
    with path.open("w", encoding="utf-8", newline="\n") as stream:
        stream.write(json.dumps({"metadata": metadata, "frames": frames}, indent=2))
        stream.write("\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--dropout-at", type=int, default=None)
    parser.add_argument("--fault-at", type=int, default=None)
    arguments = parser.parse_args()
    if arguments.dropout_at is not None and not 0 <= arguments.dropout_at < SAMPLE_COUNT:
        raise ValueError(f"dropout sequence must be in [0, {SAMPLE_COUNT - 1}]")
    if arguments.fault_at is not None and not 0 <= arguments.fault_at < SAMPLE_COUNT:
        raise ValueError(f"fault sequence must be in [0, {SAMPLE_COUNT - 1}]")
    run_id = str(uuid.uuid4())
    frames = simulate(run_id, SAMPLE_COUNT, arguments.dropout_at, arguments.fault_at)
    write_output(arguments.output, run_id, frames, arguments.dropout_at)
    print(f"Wrote {len(frames)} {SENSOR_LABEL} frames to {arguments.output}")
    if any(frame["faults"] for frame in frames):
        print("Some frames are intentionally faulted. No affected frame may be accepted as measured cell data.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
