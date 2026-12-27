"""Run a deterministic, synthetic logger characterization matrix.

This models quantization and conversion math only. It is not a calibration
result and cannot substitute for a traceable current source, DMM, temperature
reference, carrier, or fixture.
"""

from __future__ import annotations

import json

from monitor_core import (
    current_milli_amp_from_shunt_micro_volts,
    ina228_bus_milli_volts,
    ina228_shunt_micro_volts,
    tmp117_temperature_milli_celsius,
)

VIRTUAL_SHUNT_RESISTANCE_UOHM = 10_000
CURRENT_POINTS_MA = (0, -500, 500, -1000, 1000, -1500, 1500, -2000, 2000)
TEMPERATURE_POINTS_MC = (0, 25_000, 50_000)
VOLTAGE_POINTS_MV = (3_000, 3_700, 4_200)


def shunt_raw_register(current_ma: int) -> int:
    micro_volts = round(current_ma * VIRTUAL_SHUNT_RESISTANCE_UOHM / 1000)
    return (round(micro_volts / 0.3125) & 0xFFFFF) << 4


def bus_raw_register(voltage_mv: int) -> int:
    return round(voltage_mv * 1000 / 195.3125) << 4


def temperature_raw_register(temperature_mc: int) -> int:
    return round(temperature_mc / 7.8125) & 0xFFFF


def run_virtual_metrology() -> dict[str, object]:
    current_rows = []
    for reference_ma in CURRENT_POINTS_MA:
        logger_ma = current_milli_amp_from_shunt_micro_volts(
            ina228_shunt_micro_volts(shunt_raw_register(reference_ma)),
            VIRTUAL_SHUNT_RESISTANCE_UOHM,
        )
        current_rows.append({
            "referenceMilliAmp": reference_ma,
            "loggerMilliAmp": logger_ma,
            "signedErrorMilliAmp": logger_ma - reference_ma,
        })

    voltage_rows = []
    for reference_mv in VOLTAGE_POINTS_MV:
        logger_mv = ina228_bus_milli_volts(bus_raw_register(reference_mv))
        voltage_rows.append({
            "referenceMilliVolt": reference_mv,
            "loggerMilliVolt": logger_mv,
            "signedErrorMilliVolt": logger_mv - reference_mv,
        })

    temperature_rows = []
    for reference_mc in TEMPERATURE_POINTS_MC:
        logger_mc = tmp117_temperature_milli_celsius(temperature_raw_register(reference_mc))
        temperature_rows.append({
            "referenceMilliC": reference_mc,
            "loggerMilliC": logger_mc,
            "signedErrorMilliC": logger_mc - reference_mc,
        })

    return {
        "schema": "ecocoin.virtual-metrology-report.v0.1",
        "classification": "synthetic conversion and quantization model only; not calibration or physical evidence",
        "physicalMeasurement": False,
        "calibrationClaim": False,
        "traceableReferencePresent": False,
        "approvedShunt": False,
        "virtualShuntResistanceMicroOhms": VIRTUAL_SHUNT_RESISTANCE_UOHM,
        "current": current_rows,
        "voltage": voltage_rows,
        "temperature": temperature_rows,
        "softwareMathChecks": {
            "currentMaxAbsErrorMilliAmp": max(abs(row["signedErrorMilliAmp"]) for row in current_rows),
            "voltageMaxAbsErrorMilliVolt": max(abs(row["signedErrorMilliVolt"]) for row in voltage_rows),
            "temperatureMaxAbsErrorMilliC": max(abs(row["signedErrorMilliC"]) for row in temperature_rows),
        },
    }


def main() -> int:
    report = run_virtual_metrology()
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
