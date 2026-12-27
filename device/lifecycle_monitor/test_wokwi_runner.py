from __future__ import annotations

import ast
from collections import Counter
import importlib.util
import io
from pathlib import Path
import struct
import tempfile
import unittest
import urllib.error
from unittest.mock import patch


RUNNER_PATH = Path(__file__).resolve().parents[2] / "scripts" / "run-lifecycle-wokwi.py"
SPEC = importlib.util.spec_from_file_location("lifecycle_wokwi_runner", RUNNER_PATH)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError("Could not load the Wokwi runner test target.")
RUNNER = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(RUNNER)

PREPARER_PATH = RUNNER.ROOT / "scripts" / "prepare-lifecycle-wokwi.py"
PREPARER_SPEC = importlib.util.spec_from_file_location("lifecycle_wokwi_preparer", PREPARER_PATH)
if PREPARER_SPEC is None or PREPARER_SPEC.loader is None:
    raise RuntimeError("Could not load the Wokwi firmware preparer.")
PREPARER = importlib.util.module_from_spec(PREPARER_SPEC)
PREPARER_SPEC.loader.exec_module(PREPARER)

OUTPUT_SPEC = importlib.util.spec_from_file_location("lifecycle_logger_output", RUNNER.ROOT / "device" / "lifecycle_monitor" / "logger_output.py")
if OUTPUT_SPEC is None or OUTPUT_SPEC.loader is None:
    raise RuntimeError("Could not load the logger output helpers.")
LOGGER_OUTPUT = importlib.util.module_from_spec(OUTPUT_SPEC)
OUTPUT_SPEC.loader.exec_module(LOGGER_OUTPUT)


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

    def test_wokwi_entrypoint_runs_the_shared_device_logger(self) -> None:
        logger_source = (self.project / "device_logger.py").read_text(encoding="utf-8")
        logger = ast.parse(logger_source)
        function_names = {node.name for node in logger.body if isinstance(node, ast.FunctionDef)}
        entrypoint = (self.project / "main.py").read_text(encoding="utf-8")
        core = (self.project / "monitor_core.py").read_text(encoding="utf-8")

        self.assertIn("from device_logger import start", entrypoint)
        self.assertIn("inspect_sensor_chain", logger_source)
        self.assertIn('COMMISSIONING_COMMAND = b"COMMAND DIAGNOSTICS_ONLY', core)
        self.assertIn("run_diagnostic_commissioning", function_names)
        self.assertIn("commands_from_usb", function_names)
        self.assertIn("start", function_names)

    def test_startup_logger_command_returns_register_only_response(self) -> None:
        response = self.diagnostic_response()

        class DiagnosticConnection:
            def __init__(self) -> None:
                self.lines = iter((b"ECOCOIN_LIFECYCLE_MONITOR_READY\r\n", RUNNER.json.dumps(response).encode() + b"\r\n"))
                self.commands: list[bytes] = []

            def __enter__(self):
                return self

            def __exit__(self, *_args) -> None:
                return None

            def readline(self) -> bytes:
                return next(self.lines)

            def write(self, command: bytes) -> None:
                self.commands.append(command)

            def flush(self) -> None:
                return None

        connection = DiagnosticConnection()
        result = RUNNER.request_startup_logger_diagnostic(lambda *_args, **_kwargs: connection, 4000, 1.0)

        self.assertEqual(result, response)
        self.assertEqual(connection.commands, [b"COMMAND DIAGNOSTICS_ONLY\n"])

    def test_firmware_download_retries_transient_http_503(self) -> None:
        payload = b"verified-pico-firmware"
        transient = urllib.error.HTTPError(PREPARER.FIRMWARE_URL, 503, "busy", {}, None)
        with tempfile.TemporaryDirectory() as directory:
            from hashlib import sha256

            output = Path(directory)
            with patch.object(PREPARER, "FIRMWARE_SHA256", sha256(payload).hexdigest()), \
                    patch.object(PREPARER.urllib.request, "urlopen", side_effect=(transient, io.BytesIO(payload))) as request, \
                    patch.object(PREPARER.time, "sleep") as delay:
                firmware = PREPARER.download_firmware(output)
                self.assertEqual(firmware.read_bytes(), payload)
                self.assertEqual(request.call_count, 2)
                delay.assert_called_once_with(1)

    def test_composite_uf2_contains_base_firmware_and_sparse_littlefs_data(self) -> None:
        firmware_family = PREPARER.UF2_FAMILY_RP2350_ARM_S
        absolute_family = PREPARER.UF2_FAMILY_RP2350_ABSOLUTE
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            project = root / "prepared-project"
            project.mkdir()
            for name, contents in (
                ("main.py", b"print('ready')\n"),
                ("device_logger.py", b"def start():\n    pass\n"),
                ("logger_output.py", b"def write_line(stream, line):\n    stream.write(line)\n"),
                ("monitor_core.py", b"SHUNT_RESISTANCE_UOHM = None\n"),
            ):
                (project / name).write_bytes(contents)
            base = root / "base.uf2"
            base.write_bytes(
                PREPARER.encode_uf2_block(bytes(256), 0x10000000, 0, 1, firmware_family) +
                PREPARER.encode_uf2_block(bytes(256), 0x10FFFF00, 0, 1, absolute_family)
            )

            composite = PREPARER.build_preloaded_firmware(base, project)

            composite_bytes = composite.read_bytes()
            blocks = [composite_bytes[offset:offset + 512]
                      for offset in range(0, len(composite_bytes), 512)]
        families = Counter(struct.unpack_from("<I", block, 28)[0] for block in blocks)
        data_blocks = [block for block in blocks if struct.unpack_from("<I", block, 28)[0] == PREPARER.UF2_FAMILY_RP2XXX_DATA]
        addresses = [struct.unpack_from("<I", block, 12)[0] for block in data_blocks]

        self.assertEqual(families[firmware_family], 1)
        self.assertEqual(families[absolute_family], 1)
        self.assertGreater(families[PREPARER.UF2_FAMILY_RP2XXX_DATA], 0)
        self.assertEqual(addresses, sorted(addresses))
        self.assertTrue(all(PREPARER.LITTLEFS_OFFSET <= address < PREPARER.LITTLEFS_OFFSET + PREPARER.LITTLEFS_SIZE
                            for address in addresses))
        self.assertEqual(struct.unpack_from("<I", data_blocks[0], 20)[0], 0)
        self.assertEqual(struct.unpack_from("<I", data_blocks[0], 24)[0], len(data_blocks))

    def test_pinned_uf2_download_has_exponential_transient_retry_backoff(self) -> None:
        payload = b"verified-pico-firmware"
        transient_responses = [urllib.error.HTTPError(PREPARER.FIRMWARE_URL, 503, "busy", {}, None)
                               for _ in range(3)]
        from hashlib import sha256
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(PREPARER, "FIRMWARE_SHA256", sha256(payload).hexdigest()), \
                    patch.object(PREPARER.urllib.request, "urlopen", side_effect=transient_responses + [io.BytesIO(payload)]) as request, \
                    patch.object(PREPARER.time, "sleep") as delay:
                firmware = PREPARER.download_firmware(Path(directory))

                self.assertEqual(firmware.read_bytes(), payload)
                self.assertEqual(request.call_count, 4)
                self.assertEqual([call.args[0] for call in delay.call_args_list], [1, 2, 4])

    def test_composite_uf2_rejects_a_missing_reserved_image_area(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            project = root / "project"
            project.mkdir()
            base = root / "base.uf2"
            base.write_bytes(PREPARER.encode_uf2_block(
                bytes(256), PREPARER.LITTLEFS_OFFSET, 0, 1, PREPARER.UF2_FAMILY_RP2350_ARM_S
            ))

            with self.assertRaisesRegex(RuntimeError, "overlaps the reserved LittleFS region"):
                PREPARER.build_preloaded_firmware(base, project)

    def test_logger_output_flush_is_optional_for_wokwi_text_stream(self) -> None:
        class OutputWithoutFlush:
            def write(self, text: str) -> None:
                self.text = text

        output = OutputWithoutFlush()
        LOGGER_OUTPUT.write_line(output, "logger output")

        self.assertEqual(output.text, "logger output\r\n")

    def test_logger_output_flush_still_runs_when_stream_supports_it(self) -> None:
        output = io.StringIO()
        LOGGER_OUTPUT.write_line(output, "logger output")

        self.assertEqual(output.getvalue(), "logger output\r\n")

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
