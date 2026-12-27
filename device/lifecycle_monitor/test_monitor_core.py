from __future__ import annotations

import json
import random
import unittest

from monitor_core import (
    INA228_CONFIG_REGISTER,
    INA228_ADC_CONFIG_REGISTER,
    INA228_DIAG_ALRT_REGISTER,
    INA228_EXPECTED_CONFIG,
    INA228_EXPECTED_ADC_CONFIG,
    current_milli_amp_from_shunt_micro_volts,
    consume_control_commands,
    consume_stage_commands,
    discharged_current_integral_mah,
    encode_serial_frame,
    ina228_bus_milli_volts,
    ina228_die_temperature_milli_celsius,
    ina228_shunt_micro_volts,
    micro_volts_to_milli_volts,
    parse_operator_stage,
    inspect_sensor_chain,
    read_frame,
    sign_extend,
    tmp117_temperature_milli_celsius,
    validate_monitor_frame,
    validate_diagnostic_response,
    validate_stream_order,
)
from simulate_monitor import SAMPLE_COUNT, SENSOR_LABEL, simulate
from run_virtual_metrology import run_virtual_metrology
from virtual_sensor_bus import (
    AMBIENT_TMP117_ADDRESS,
    CELL_TMP117_ADDRESS,
    INA228_ADDRESS,
    VirtualSensorBus,
    VirtualSensorFaults,
)


class FakeRegisterBus:
    def __init__(self, status: int = 0x0003, device_id: int = 0x2281, status_sequence: list[int] | None = None):
        self.values = {
            (0x41, 0x3F): device_id,
            (0x41, INA228_CONFIG_REGISTER): INA228_EXPECTED_CONFIG,
            (0x41, INA228_ADC_CONFIG_REGISTER): INA228_EXPECTED_ADC_CONFIG,
            (0x41, 0x0B): status,
            (0x41, 0x04): 32_000 << 4,
            (0x41, 0x05): round(3700 * 1000 / 195.3125) << 4,
            (0x41, 0x06): 3456,
            (0x48, 0x0F): 0x0117,
            (0x48, 0x00): 3200,
            (0x49, 0x0F): 0x0117,
            (0x49, 0x00): 2816,
        }
        self.writes: list[tuple[int, int, int]] = []
        self.status_reads = 0
        self.status_sequence = status_sequence

    def read_u16(self, address, register):
        if address == 0x41 and register == 0x0B:
            if self.status_sequence:
                status = self.status_sequence[min(self.status_reads, len(self.status_sequence) - 1)]
                self.status_reads += 1
                return status
            self.status_reads += 1
            status = self.values[(address, register)]
            return status
        return self.values[(address, register)]

    def read_u24(self, address, register):
        return self.values[(address, register)]

    def write_u16(self, address, register, value):
        self.writes.append((address, register, value))
        self.values[(address, register)] = value

    def sleep_ms(self, duration):
        return None


def valid_frame(index: int, current_ma: int, stage: str = "reference_discharge"):
    shunt_mv = round(current_ma * 10 / 1000)
    return {
        "schema": "ecocoin.lab-monitor.v0.1",
        "runId": "test-run",
        "sequence": index,
        "monotonicUs": index * 100_000,
        "utc": None,
        "stage": stage,
        "currentMilliAmp": current_ma,
        "shuntMilliVolt": shunt_mv,
        "rawShuntMicroVolt": current_ma * 10,
        "shuntResistanceMicroOhms": 10_000,
        "rawShuntRegister": (round((current_ma * 10) / 0.3125) << 4) & 0xFFFFFF,
        "rawVbusRegister": round(3700 * 1000 / 195.3125) << 4,
        "cellMilliVolt": 3700,
        "cellSurfaceMilliC": 25_000,
        "rawCellSurfaceRegister": round(25_000 / 7.8125),
        "ambientMilliC": 22_000,
        "ina228Status": 0x0003,
        "ina228PostReadStatus": 0x0003,
        "ina228DieMilliC": 27_000,
        "rawDieTemperatureRegister": round(27_000 / 7.8125),
        "faults": [],
    }


class ConversionTests(unittest.TestCase):
    def test_virtual_metrology_report_is_explicitly_synthetic(self):
        report = run_virtual_metrology()
        self.assertFalse(report["physicalMeasurement"])
        self.assertFalse(report["calibrationClaim"])
        self.assertFalse(report["traceableReferencePresent"])
        self.assertFalse(report["approvedShunt"])
        self.assertEqual(report["softwareMathChecks"]["currentMaxAbsErrorMilliAmp"], 0)
        self.assertLessEqual(report["softwareMathChecks"]["voltageMaxAbsErrorMilliVolt"], 1)
        self.assertLessEqual(report["softwareMathChecks"]["temperatureMaxAbsErrorMilliC"], 5)

    def test_virtual_no_cell_commissioning_inspects_registers_without_measurements(self):
        bus = VirtualSensorBus(VirtualSensorFaults(conversion_ready_after_polls=4))
        result = inspect_sensor_chain(
            bus,
            CELL_TMP117_ADDRESS,
            AMBIENT_TMP117_ADDRESS,
            INA228_ADDRESS,
            bus.scan(),
        )
        response = {
            "schema": "ecocoin.lab-monitor-commissioning.v0.1",
            "classification": "no-cell commissioning; no measured current, voltage, temperature, or capacity result",
            "runId": "virtual-diagnostic-run",
            "sequence": 0,
            "monotonicUs": 0,
            "result": result,
            "fault": None,
            "measurementProduced": False,
            "procedureApproved": False,
            "isolationVerified": False,
            "cellConnectionVerified": False,
        }
        self.assertEqual(validate_diagnostic_response(response), [])
        self.assertEqual(result["mode"], "register-diagnostics-only")
        self.assertFalse(result["measurementProduced"])
        self.assertEqual(bus.writes, [(INA228_ADDRESS, INA228_ADC_CONFIG_REGISTER, INA228_EXPECTED_ADC_CONFIG)])
        self.assertEqual(bus.reads.count((INA228_ADDRESS, INA228_DIAG_ALRT_REGISTER)), 4)

    def test_virtual_commissioning_rejects_sensor_and_register_faults(self):
        scenarios = (
            (VirtualSensorFaults(missing_addresses=frozenset((CELL_TMP117_ADDRESS,))), "disconnected"),
            (VirtualSensorFaults(ina228_device_id=0x1111), "identity"),
            (VirtualSensorFaults(ina228_config=0x0010), "configuration"),
            (VirtualSensorFaults(ina228_adc_config_readback=0x0000), "readback"),
            (VirtualSensorFaults(ina228_status=0x0005), "diagnostic"),
            (VirtualSensorFaults(stuck_conversion=True), "did not become ready"),
        )
        for fault_model, expected_message in scenarios:
            with self.subTest(fault_model=fault_model), self.assertRaisesRegex(OSError, expected_message):
                bus = VirtualSensorBus(fault_model)
                inspect_sensor_chain(bus, CELL_TMP117_ADDRESS, None, INA228_ADDRESS, bus.scan())

    def test_diagnostic_response_validator_rejects_measurement_claims(self):
        bus = VirtualSensorBus()
        result = inspect_sensor_chain(bus, CELL_TMP117_ADDRESS, None, INA228_ADDRESS, bus.scan())
        response = {
            "schema": "ecocoin.lab-monitor-commissioning.v0.1",
            "classification": "no-cell commissioning; no measured current, voltage, temperature, or capacity result",
            "runId": "virtual-diagnostic-run",
            "sequence": 0,
            "monotonicUs": 0,
            "result": result,
            "fault": None,
            "measurementProduced": False,
            "procedureApproved": False,
            "isolationVerified": False,
            "cellConnectionVerified": False,
        }
        response["measurementProduced"] = True
        self.assertIn("measurementProduced must remain false in diagnostic mode", validate_diagnostic_response(response))
        response["measurementProduced"] = False
        response["result"]["currentMilliAmp"] = 0
        self.assertIn("diagnostic-result-contains-measurement-fields", validate_diagnostic_response(response))

    def test_stage_parser_handles_partial_multiline_and_invalid_commands(self):
        self.assertEqual(parse_operator_stage(b"STAGE reference_charge\n"), "reference_charge")
        self.assertIsNone(parse_operator_stage("STAGE simulation"))
        self.assertIsNone(parse_operator_stage(b"STAGE \xff"))

        stage, pending = consume_stage_commands("operator_marked", b"", b"STAGE reference_charge\nSTA")
        self.assertEqual(stage, "reference_charge")
        self.assertEqual(pending, b"STA")
        stage, pending = consume_stage_commands(stage, pending, b"GE reference_discharge\nignored\n")
        self.assertEqual(stage, "reference_discharge")
        self.assertEqual(pending, b"")

    def test_control_parser_handles_partial_diagnostics_measurement_and_stage_commands(self):
        selected, pending, diagnostic, enable = consume_control_commands(
            "operator_marked", b"", b"COMMAND DIAGNOSTICS_ONLY\nCOMMAND ENABLE_MEASUREMENTS\nSTAGE reference_"
        )
        self.assertEqual(selected, "operator_marked")
        self.assertEqual(pending, b"STAGE reference_")
        self.assertTrue(diagnostic)
        self.assertTrue(enable)
        selected, pending, diagnostic, enable = consume_control_commands(
            selected, pending, b"discharge\n"
        )
        self.assertEqual(selected, "reference_discharge")
        self.assertEqual(pending, b"")
        self.assertFalse(diagnostic)
        self.assertFalse(enable)

    def test_signed_register_and_shunt_conversions(self):
        self.assertEqual(sign_extend(0xFF, 8), -1)
        self.assertEqual(ina228_shunt_micro_volts(32_000 << 4), 10_000)
        self.assertEqual(ina228_shunt_micro_volts((-32_000 & 0xFFFFF) << 4), -10_000)
        self.assertEqual(current_milli_amp_from_shunt_micro_volts(10_000, 10_000), 1000)
        self.assertEqual(micro_volts_to_milli_volts(-10_500), -11)
        self.assertEqual(ina228_bus_milli_volts(round(3700 * 1000 / 195.3125) << 4), 3700)

    def test_sensor_temperature_conversions_keep_signed_thermal_values(self):
        self.assertEqual(tmp117_temperature_milli_celsius(3200), 25_000)
        self.assertEqual(ina228_die_temperature_milli_celsius((-128 & 0xFFFF)), -1000)

    def test_fresh_conversion_read_frame_and_optional_ambient_sensor(self):
        frame = read_frame(FakeRegisterBus(), 0x48, 0x49, 0x41, "test-run", 0, 25_000, None, "operator_marked", 10_000)
        self.assertEqual(frame["currentMilliAmp"], 1000)
        self.assertEqual(frame["shuntMilliVolt"], 10)
        self.assertEqual(frame["cellSurfaceMilliC"], 25_000)
        self.assertEqual(frame["ambientMilliC"], 22_000)
        self.assertEqual(frame["cellMilliVolt"], 3700)
        self.assertEqual(frame["ina228Status"], 0x0003)
        self.assertEqual(frame["ina228PostReadStatus"], 0x0003)
        self.assertEqual(frame["shuntResistanceMicroOhms"], 10_000)

        frame_without_ambient = read_frame(FakeRegisterBus(), 0x48, None, 0x41, "test-run", 0, 25_000, None, "operator_marked", 10_000)
        self.assertIsNone(frame_without_ambient["ambientMilliC"])

    def test_failed_conversion_readiness_diagnostic_or_sensor_identity_fails_closed(self):
        for bus in (FakeRegisterBus(status=0x0001), FakeRegisterBus(status=0x0023)):
            with self.subTest(bus=bus.values), self.assertRaises(OSError):
                read_frame(bus, 0x48, None, 0x41, "test-run", 0, 25_000, None, "operator_marked", 10_000)

        with self.assertRaisesRegex(OSError, "identity"):
            read_frame(FakeRegisterBus(device_id=0x1111), 0x48, None, 0x41, "test-run", 0, 25_000, None, "operator_marked", 10_000)

    def test_triggered_conversion_timeout_fails_closed(self):
        bus = FakeRegisterBus(status=0x0001)
        with self.assertRaisesRegex(OSError, "100 ms"):
            read_frame(bus, 0x48, None, 0x41, "test-run", 0, 25_000, None, "operator_marked", 10_000)
        self.assertEqual(bus.writes, [(0x41, INA228_ADC_CONFIG_REGISTER, INA228_EXPECTED_ADC_CONFIG)])

    def test_read_frame_retains_raw_registers_and_uses_triggered_snapshot(self):
        bus = FakeRegisterBus()
        frame = read_frame(bus, 0x48, None, 0x41, "test-run", 0, 25_000, None, "operator_marked", 10_000)
        self.assertEqual(frame["rawShuntRegister"], 32_000 << 4)
        self.assertEqual(frame["rawVbusRegister"], round(3700 * 1000 / 195.3125) << 4)
        self.assertEqual(frame["rawCellSurfaceRegister"], 3200)
        self.assertEqual(frame["rawDieTemperatureRegister"], 3456)
        self.assertEqual(bus.writes, [(0x41, INA228_ADC_CONFIG_REGISTER, INA228_EXPECTED_ADC_CONFIG)])
        self.assertEqual(INA228_EXPECTED_ADC_CONFIG, 0x7B68)
        self.assertEqual(bus.status_reads, 2)

        misconfigured = FakeRegisterBus()
        misconfigured.values[(0x41, INA228_CONFIG_REGISTER)] = 0x0010
        with self.assertRaisesRegex(OSError, "configuration"):
            read_frame(misconfigured, 0x48, None, 0x41, "test-run", 0, 25_000, None, "operator_marked", 10_000)

        readback_mismatch = FakeRegisterBus()
        readback_mismatch.values[(0x41, INA228_ADC_CONFIG_REGISTER)] = 0
        readback_mismatch.write_u16 = lambda _address, _register, _value: None
        with self.assertRaisesRegex(OSError, "ADC configuration readback"):
            read_frame(readback_mismatch, 0x48, None, 0x41, "test-run", 0, 25_000, None, "operator_marked", 10_000)

        with self.assertRaisesRegex(ValueError, "not configured"):
            read_frame(FakeRegisterBus(), 0x48, None, 0x41, "test-run", 0, 25_000, None, "operator_marked")


class FrameSafetyTests(unittest.TestCase):
    def test_status_fault_appearing_during_measurement_reads_invalidates_frame(self):
        bus = FakeRegisterBus(status_sequence=[0x0003, 0x0007])
        with self.assertRaisesRegex(OSError, "diagnostic fault appeared"):
            read_frame(bus, 0x48, None, 0x41, "test-run", 0, 25_000, None, "operator_marked", 10_000)

    def test_overrange_or_missing_surface_sensor_cannot_look_valid(self):
        out_of_range = valid_frame(0, 2517)
        self.assertIn("current-range", validate_monitor_frame(out_of_range))
        self.assertIn("current-range", json.loads(encode_serial_frame(out_of_range))["faults"])

        no_cell_temperature = valid_frame(0, 1000)
        no_cell_temperature["cellSurfaceMilliC"] = None
        self.assertIn("cell-surface-temperature-missing", validate_monitor_frame(no_cell_temperature))

        bad_post_read_status = valid_frame(0, 1000)
        bad_post_read_status["ina228PostReadStatus"] = 0x0007
        self.assertIn("ina228-post-read-status", validate_monitor_frame(bad_post_read_status))

        no_cell_voltage = valid_frame(0, 1000)
        no_cell_voltage["cellMilliVolt"] = None
        self.assertIn("cell-voltage-range-or-missing", validate_monitor_frame(no_cell_voltage))

    def test_sequence_and_monotonic_counter_gap_is_reported(self):
        frame = valid_frame(2, 1000)
        self.assertEqual(
            validate_stream_order(frame, 0, 200_000),
            ["clock-not-monotonic", "sequence-gap-or-replay"],
        )

    def test_current_integration_requires_complete_fault_free_consecutive_discharge_frames(self):
        two = [valid_frame(0, 1000), valid_frame(1, 1000)]
        self.assertAlmostEqual(discharged_current_integral_mah(two), 1000 * 0.1 / 3600)

        charging = [valid_frame(0, -1000), valid_frame(1, 1000)]
        with self.assertRaisesRegex(ValueError, "charging"):
            discharged_current_integral_mah(charging)

        gap = [valid_frame(0, 1000), valid_frame(2, 1000)]
        with self.assertRaisesRegex(ValueError, "Missing or intervening"):
            discharged_current_integral_mah(gap)

        huge_gap = [valid_frame(0, 1000), {**valid_frame(1, 1000), "monotonicUs": 1_000_001}]
        with self.assertRaisesRegex(ValueError, "time gap"):
            discharged_current_integral_mah(huge_gap)

        faulted = [valid_frame(0, 1000), {**valid_frame(1, 1000), "faults": ["i2c-error"]}]
        with self.assertRaisesRegex(ValueError, "Faulted"):
            discharged_current_integral_mah(faulted)


class SimulationTests(unittest.TestCase):
    def test_simulator_is_deterministic_and_marks_device_dropout(self):
        first = simulate("test-simulation", SAMPLE_COUNT, 7)
        second = simulate("test-simulation", SAMPLE_COUNT, 7)
        self.assertEqual(first, second)
        self.assertIn("simulation-only", SENSOR_LABEL)
        self.assertIn("i2c-error", first[7]["faults"])
        self.assertIn("ina228-status", first[7]["faults"])
        self.assertEqual(first[0]["cellMilliVolt"], 4150)
        self.assertEqual(first[0]["sequence"], 0)
        self.assertGreater(first[-1]["monotonicUs"], first[0]["monotonicUs"])

    def test_simulator_stops_after_injected_fault(self):
        frames = simulate("fault-test", SAMPLE_COUNT, None, fault_index=4)
        self.assertEqual(len(frames), 5)
        self.assertEqual(frames[-1]["sequence"], 4)
        self.assertIn("current-range", frames[-1]["faults"])

    def test_simulated_range_failure_is_not_cleared_or_smoothed(self):
        frames = simulate("fault-test", SAMPLE_COUNT, None)
        frame = {**frames[5], "currentMilliAmp": 3000}
        self.assertIn("current-range", validate_monitor_frame(frame))


if __name__ == "__main__":
    unittest.main()
