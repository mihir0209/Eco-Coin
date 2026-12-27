from __future__ import annotations

import ast
import importlib.util
from pathlib import Path
import unittest


RUNNER_PATH = Path(__file__).resolve().parents[2] / "scripts" / "run-lifecycle-wokwi.py"
SPEC = importlib.util.spec_from_file_location("lifecycle_wokwi_runner", RUNNER_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("Could not load the Wokwi runner test target.")
RUNNER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNNER)


class WokwiRunnerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.project = RUNNER.ROOT / "device" / "lifecycle_monitor"

    def diagnostic_response(self) -> dict:
        result = {
            "mode": "register-diagnostics-only",
            "ina228DeviceId": 0x2281,
            "cellTmp117DeviceId": 0x0117,
            "ambientTmp117DeviceId": 0x0117,
            "ina228Configuration": 0,
            "ina228AdcConfiguration": 0x7B68,
            "ina228Status": 0x0003,
            "conversionReadyObserved": True,
            "i2cAddresses": [0x41, 0x48, 0x49],
            "measurementProduced": False,
            "currentScaleConfigured": False,
            "isolationVerified": False,
            "cellConnectionVerified": False,
            "procedureApproved": False,
        }
        return {
            "schema": "ecocoin.lab-monitor-commissioning.v0.1",
            "classification": "no-cell commissioning; no measured current, voltage, temperature, or capacity result",
            "runId": "test-run",
            "sequence": 0,
            "monotonicUs": 0,
            "utc": None,
            "stage": "operator_marked",
            "result": result,
            "fault": None,
            "measurementProduced": False,
            "procedureApproved": False,
            "isolationVerified": False,
            "cellConnectionVerified": False,
        }

    def test_probe_composes_only_the_shared_register_diagnostic_functions(self) -> None:
        source = RUNNER.compose_probe_source(
            self.project / "monitor_core.py",
            self.project / "wokwi" / "wokwi_register_probe.py",
        )
        tree = ast.parse(source)
        function_names = {node.name for node in tree.body if isinstance(node, ast.FunctionDef)}

        self.assertIn("inspect_sensor_chain", function_names)
        self.assertIn("validate_diagnostic_response", function_names)
        self.assertNotIn("validate_monitor_frame", function_names)
        self.assertNotIn("parse_operator_stage", function_names)
        self.assertLessEqual(len(source.encode("utf-8")), 16_384)

    def test_probe_response_accepts_the_virtual_register_contract(self) -> None:
        RUNNER.validate_wokwi_response(self.diagnostic_response())

    def test_probe_response_rejects_physical_claims(self) -> None:
        response = self.diagnostic_response()
        response["result"]["cellConnectionVerified"] = True

        with self.assertRaisesRegex(RuntimeError, "falsely claims cellConnectionVerified"):
            RUNNER.validate_wokwi_response(response)

    def test_probe_response_requires_all_three_custom_i2c_addresses(self) -> None:
        response = self.diagnostic_response()
        response["result"]["i2cAddresses"] = [0x41, 0x48]

        with self.assertRaisesRegex(RuntimeError, "address scan does not match the three expected virtual devices"):
            RUNNER.validate_wokwi_response(response)

    def test_probe_response_rejects_a_missing_result_object(self) -> None:
        response = self.diagnostic_response()
        response["result"] = None

        with self.assertRaisesRegex(RuntimeError, "does not contain a result object"):
            RUNNER.validate_wokwi_response(response)

    def test_probe_response_rejects_a_synthetic_fault_mask(self) -> None:
        response = self.diagnostic_response()
        response["result"]["ina228Status"] = 0x0013

        with self.assertRaisesRegex(RuntimeError, "status did not match the healthy virtual-register value"):
            RUNNER.validate_wokwi_response(response)


if __name__ == "__main__":
    unittest.main()
