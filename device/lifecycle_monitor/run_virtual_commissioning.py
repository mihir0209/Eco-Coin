"""Run the no-hardware INA228/TMP117 diagnostic scenarios."""

from __future__ import annotations

import json

from monitor_core import inspect_sensor_chain, validate_diagnostic_response
from virtual_sensor_bus import (
    AMBIENT_TMP117_ADDRESS,
    CELL_TMP117_ADDRESS,
    INA228_ADDRESS,
    VirtualSensorBus,
    VirtualSensorFaults,
)

CLASSIFICATION = "software register model only; not physical device or metrology evidence"
SCENARIOS = (
    ("healthy-register-path", VirtualSensorFaults(), True),
    ("missing-cell-sensor", VirtualSensorFaults(missing_addresses=frozenset((CELL_TMP117_ADDRESS,))), False),
    ("invalid-ina228-id", VirtualSensorFaults(ina228_device_id=0x1111), False),
    ("non-reset-config", VirtualSensorFaults(ina228_config=0x0010), False),
    ("adc-config-readback-mismatch", VirtualSensorFaults(ina228_adc_config_readback=0), False),
    ("ina228-alert", VirtualSensorFaults(ina228_status=0x0005), False),
    ("conversion-timeout", VirtualSensorFaults(stuck_conversion=True), False),
)


def run_scenario(name: str, faults: VirtualSensorFaults, should_pass: bool) -> dict[str, object]:
    bus = VirtualSensorBus(faults)
    try:
        result = inspect_sensor_chain(
            bus,
            CELL_TMP117_ADDRESS,
            AMBIENT_TMP117_ADDRESS if AMBIENT_TMP117_ADDRESS in bus.scan() else None,
            INA228_ADDRESS,
            bus.scan(),
        )
        response = {
            "schema": "ecocoin.lab-monitor-commissioning.v0.1",
            "classification": "no-cell commissioning; no measured current, voltage, temperature, or capacity result",
            "runId": "virtual-commissioning-model",
            "sequence": 0,
            "monotonicUs": 0,
            "result": result,
            "fault": None,
            "measurementProduced": False,
            "procedureApproved": False,
            "isolationVerified": False,
            "cellConnectionVerified": False,
        }
        validation_errors = validate_diagnostic_response(response)
        passed = not validation_errors
        detail = "register checks passed" if passed else "; ".join(validation_errors)
    except OSError as error:
        passed = False
        detail = str(error)

    return {
        "scenario": name,
        "expectedPass": should_pass,
        "observedPass": passed,
        "passed": passed == should_pass,
        "detail": detail,
        "i2cReadCount": len(bus.reads),
        "i2cWriteCount": len(bus.writes),
        "measurementProduced": False,
    }


def run_virtual_commissioning() -> dict[str, object]:
    results = [run_scenario(name, faults, should_pass) for name, faults, should_pass in SCENARIOS]
    return {
        "schema": "ecocoin.virtual-commissioning-report.v0.1",
        "classification": CLASSIFICATION,
        "hardwareOperationClaimed": False,
        "cellConnectionVerified": False,
        "isolationVerified": False,
        "measurementProduced": False,
        "procedureApproved": False,
        "scenarioCount": len(results),
        "passedScenarioCount": sum(1 for result in results if result["passed"]),
        "expectedFailClosedScenarioCount": sum(
            1 for result in results if not result["expectedPass"] and not result["observedPass"]
        ),
        "results": results,
    }


def main() -> int:
    report = run_virtual_commissioning()
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0 if report["passedScenarioCount"] == report["scenarioCount"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
