"""Hardware-independent INA228 telemetry conversion and frame validation."""

import math

try:
    import ujson as json
except ImportError:
    import json

INA228_VSHUNT_REGISTER = 0x04
INA228_VBUS_REGISTER = 0x05
INA228_DIETEMP_REGISTER = 0x06
INA228_CONFIG_REGISTER = 0x00
INA228_ADC_CONFIG_REGISTER = 0x01
INA228_DIAG_ALRT_REGISTER = 0x0B
INA228_DEVICE_ID_REGISTER = 0x3F
INA228_EXPECTED_DEVICE_ID = 0x0228
INA228_EXPECTED_CONFIG = 0x0000
INA228_EXPECTED_ADC_CONFIG = 0x7B68
INA228_HEALTHY_MEMORY_MASK = 0x0001
INA228_CONVERSION_READY_MASK = 0x0002
# Bits 2–7 contain limits; bits 9–11 report math, charge, and energy overflow.
INA228_DIAGNOSTIC_FAULT_MASK = 0x0EFC
INA228_VSHUNT_LSB_UV = 0.3125
TMP117_TEMPERATURE_REGISTER = 0x00
TMP117_ID_REGISTER = 0x0F
TMP117_EXPECTED_ID = 0x0117
MAX_ABS_CURRENT_MA = 2500
MAX_ABS_SHUNT_MV = 25
MAX_CELL_VOLTAGE_MV = 5000
MAX_CELL_SURFACE_MC = 60000
MIN_CELL_SURFACE_MC = -20000
MAX_AMBIENT_MC = 60000
MIN_AMBIENT_MC = -20000
SHUNT_RESISTANCE_UOHM = None
VALID_STAGES = (
    "simulation",
    "operator_marked",
    "zero_current_check",
    "reference_charge",
    "post_reference_charge_rest",
    "reference_discharge",
    "post_reference_discharge_rest",
)
OPERATOR_STAGES = VALID_STAGES[1:]
REFERENCE_TEST_STAGES = (
    "zero_current_check",
    "reference_charge",
    "post_reference_charge_rest",
    "reference_discharge",
    "post_reference_discharge_rest",
)
COMMISSIONING_COMMAND = b"COMMAND DIAGNOSTICS_ONLY"
MEASUREMENT_ENABLE_COMMAND = b"COMMAND ENABLE_MEASUREMENTS"


class RegisterBus:
    """Narrow I²C interface shared by the device and host simulator."""

    def read_u16(self, address, register):
        raise NotImplementedError

    def read_u24(self, address, register):
        raise NotImplementedError

    def write_u16(self, address, register, value):
        raise NotImplementedError


def stage_transition_error(previous_stage, next_stage):
    if previous_stage is None:
        return None if next_stage in ("operator_marked", REFERENCE_TEST_STAGES[0]) else "capture must begin at operator_marked or zero_current_check"
    if next_stage == previous_stage:
        return None
    if previous_stage == "operator_marked":
        expected_stage = REFERENCE_TEST_STAGES[0]
    else:
        try:
            stage_index = REFERENCE_TEST_STAGES.index(previous_stage)
        except ValueError:
            return "simulation or an unknown stage cannot enter a reference test capture"
        if stage_index == len(REFERENCE_TEST_STAGES) - 1:
            return "frame follows the terminal reference-test stage"
        expected_stage = REFERENCE_TEST_STAGES[stage_index + 1]
    if next_stage != expected_stage:
        return f"stage transition must advance to {expected_stage}"
    return None


def inspect_sensor_chain(bus, tmp117_address, ambient_tmp117_address, ina228_address, i2c_addresses=None):
    """Inspect identities and register configuration without deriving measurements."""
    device_id = bus.read_u16(ina228_address, INA228_DEVICE_ID_REGISTER)
    if device_id >> 4 != INA228_EXPECTED_DEVICE_ID:
        raise OSError("INA228 identity check failed.")
    tmp117_id = bus.read_u16(tmp117_address, TMP117_ID_REGISTER)
    if tmp117_id != TMP117_EXPECTED_ID:
        raise OSError("TMP117 identity check failed.")
    ambient_id = None
    if ambient_tmp117_address is not None:
        ambient_id = bus.read_u16(ambient_tmp117_address, TMP117_ID_REGISTER)
        if ambient_id != TMP117_EXPECTED_ID:
            raise OSError("Ambient TMP117 identity check failed.")

    configuration = bus.read_u16(ina228_address, INA228_CONFIG_REGISTER)
    if configuration != INA228_EXPECTED_CONFIG:
        raise OSError("INA228 configuration register does not match the provisional reset setting.")
    bus.write_u16(ina228_address, INA228_ADC_CONFIG_REGISTER, INA228_EXPECTED_ADC_CONFIG)
    adc_configuration = bus.read_u16(ina228_address, INA228_ADC_CONFIG_REGISTER)
    if adc_configuration != INA228_EXPECTED_ADC_CONFIG:
        raise OSError("INA228 ADC configuration readback does not match the triggered snapshot setting.")
    status = 0
    conversion_ready = False
    for _ in range(100):
        status = bus.read_u16(ina228_address, INA228_DIAG_ALRT_REGISTER)
        if not status & INA228_HEALTHY_MEMORY_MASK:
            raise OSError("INA228 trim-memory status is not healthy during diagnostics.")
        if status & INA228_DIAGNOSTIC_FAULT_MASK:
            raise OSError("INA228 reports an alert/overflow diagnostic during diagnostics.")
        if status & INA228_CONVERSION_READY_MASK:
            conversion_ready = True
            break
        if hasattr(bus, "sleep_ms"):
            bus.sleep_ms(1)
    if not conversion_ready:
        raise OSError("INA228 diagnostic triggered conversion did not become ready within 100 ms.")
    if i2c_addresses is None:
        i2c_addresses = [ina228_address, tmp117_address]
        if ambient_tmp117_address is not None:
            i2c_addresses.append(ambient_tmp117_address)

    return {
        "mode": "register-diagnostics-only",
        "ina228DeviceId": device_id,
        "cellTmp117DeviceId": tmp117_id,
        "ambientTmp117DeviceId": ambient_id,
        "ina228Configuration": configuration,
        "ina228AdcConfiguration": adc_configuration,
        "ina228Status": status,
        "conversionReadyObserved": True,
        "i2cAddresses": i2c_addresses,
        "measurementProduced": False,
        "currentScaleConfigured": False,
        "isolationVerified": False,
        "cellConnectionVerified": False,
        "procedureApproved": False,
    }


def validate_diagnostic_response(response):
    faults = []
    if not isinstance(response, dict):
        return ["diagnostic-response-not-object"]
    if response.get("schema") != "ecocoin.lab-monitor-commissioning.v0.1":
        faults.append("diagnostic-schema-invalid")
    if response.get("classification") != "no-cell commissioning; no measured current, voltage, temperature, or capacity result":
        faults.append("diagnostic-classification-invalid")
    if not isinstance(response.get("runId"), str) or not response["runId"]:
        faults.append("diagnostic-run-id-invalid")
    if isinstance(response.get("sequence"), bool) or not isinstance(response.get("sequence"), int) or response["sequence"] < 0:
        faults.append("diagnostic-sequence-invalid")
    if isinstance(response.get("monotonicUs"), bool) or not isinstance(response.get("monotonicUs"), int) or response["monotonicUs"] < 0:
        faults.append("diagnostic-timestamp-invalid")
    for field in ("measurementProduced", "procedureApproved", "isolationVerified", "cellConnectionVerified"):
        if response.get(field) is not False:
            faults.append(field + " must remain false in diagnostic mode")
    result = response.get("result")
    if response.get("fault") is None:
        if not isinstance(result, dict):
            faults.append("diagnostic-result-missing")
        else:
            ina228_id = result.get("ina228DeviceId")
            if isinstance(ina228_id, bool) or not isinstance(ina228_id, int) or ina228_id >> 4 != INA228_EXPECTED_DEVICE_ID:
                faults.append("diagnostic-ina228-id-invalid")
            if result.get("cellTmp117DeviceId") != TMP117_EXPECTED_ID:
                faults.append("diagnostic-cell-tmp117-id-invalid")
            if result.get("ina228Configuration") != INA228_EXPECTED_CONFIG:
                faults.append("diagnostic-ina228-config-invalid")
            if result.get("ina228AdcConfiguration") != INA228_EXPECTED_ADC_CONFIG:
                faults.append("diagnostic-ina228-adc-config-invalid")
            if result.get("mode") != "register-diagnostics-only":
                faults.append("diagnostic-mode-invalid")
            if result.get("conversionReadyObserved") is not True:
                faults.append("diagnostic-conversion-ready-not-observed")
            addresses = result.get("i2cAddresses")
            if (not isinstance(addresses, list) or 0x41 not in addresses or 0x48 not in addresses or
                    any(isinstance(address, bool) or not isinstance(address, int) for address in addresses)):
                faults.append("diagnostic-i2c-addresses-invalid")
            status = result.get("ina228Status")
            if (isinstance(status, bool) or not isinstance(status, int) or
                    not status & INA228_HEALTHY_MEMORY_MASK or not status & INA228_CONVERSION_READY_MASK):
                faults.append("diagnostic-ina228-status-invalid")
            elif status & INA228_DIAGNOSTIC_FAULT_MASK:
                faults.append("diagnostic-ina228-status-fault")
            if result.get("measurementProduced") is not False:
                faults.append("diagnostic-result-contains-measurement")
            if result.get("currentScaleConfigured") is not False:
                faults.append("diagnostic-current-scale-claim-invalid")
            for field in ("measurementProduced", "isolationVerified", "cellConnectionVerified", "procedureApproved"):
                if result.get(field) is not False:
                    faults.append("diagnostic-result-" + field + "-must-remain-false")
            if result.get("ambientTmp117DeviceId") is not None and result.get("ambientTmp117DeviceId") != TMP117_EXPECTED_ID:
                faults.append("diagnostic-ambient-tmp117-id-invalid")
            measurement_fields = (
                "currentMilliAmp",
                "shuntMilliVolt",
                "rawShuntMicroVolt",
                "rawShuntRegister",
                "cellMilliVolt",
                "rawVbusRegister",
                "cellSurfaceMilliC",
                "rawCellSurfaceRegister",
                "ambientMilliC",
                "capacityMicroAh",
            )
            if any(field in result for field in measurement_fields):
                faults.append("diagnostic-result-contains-measurement-fields")
    else:
        if not isinstance(response.get("fault"), str) or not response["fault"]:
            faults.append("diagnostic-fault-invalid")
        if result is not None:
            faults.append("faulted-diagnostic-must-not-include-result")
        faults.append("diagnostic-reported-fault")
    return faults


def parse_operator_stage(line):
    if isinstance(line, bytes):
        try:
            line = line.decode("ascii")
        except UnicodeError:
            return None
    if not isinstance(line, str):
        return None
    parts = line.strip().split()
    if len(parts) == 1 and parts[0] in OPERATOR_STAGES:
        return parts[0]
    if len(parts) == 2 and parts[0].upper() == "STAGE" and parts[1] in OPERATOR_STAGES:
        return parts[1]
    return None


def consume_stage_commands(selected, pending, incoming):
    if isinstance(incoming, str):
        incoming = incoming.encode("utf-8")
    combined = pending + incoming
    last_newline = combined.rfind(b"\n")
    if last_newline < 0:
        return selected, combined[-128:]

    commands = combined[: last_newline + 1].split(b"\n")
    for command in commands:
        stage = parse_operator_stage(command)
        if stage is not None:
            selected = stage
    return selected, combined[last_newline + 1 :][-128:]


def consume_control_commands(selected, pending, incoming):
    if isinstance(incoming, str):
        incoming = incoming.encode("utf-8")
    combined = pending + incoming
    last_newline = combined.rfind(b"\n")
    if last_newline < 0:
        return selected, combined[-256:], False, False

    commissioning_requested = False
    measurements_enabled = False
    commands = combined[: last_newline + 1].split(b"\n")
    for command in commands:
        command = command.strip()
        if command == COMMISSIONING_COMMAND:
            commissioning_requested = True
            continue
        if command == MEASUREMENT_ENABLE_COMMAND:
            measurements_enabled = True
            continue
        stage = parse_operator_stage(command)
        if stage is not None:
            selected = stage
    return selected, combined[last_newline + 1 :][-256:], commissioning_requested, measurements_enabled


def sign_extend(value, bits):
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= bits <= 32:
        raise ValueError("Register value and signed width must be exact integers.")
    mask = (1 << bits) - 1
    normalized = value & mask
    sign = 1 << (bits - 1)
    return normalized - (1 << bits) if normalized & sign else normalized


def round_signed(value):
    if not math.isfinite(value):
        raise ValueError("A telemetry conversion produced a non-finite number.")
    return int(math.floor(value + 0.5)) if value >= 0 else int(math.ceil(value - 0.5))


def micro_volts_to_milli_volts(value):
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("Shunt microvolts must be an integer.")
    return round_signed(value / 1000)


def current_milli_amp_from_shunt_micro_volts(value, shunt_resistance_uohm):
    if isinstance(value, bool) or not isinstance(value, int) or isinstance(shunt_resistance_uohm, bool):
        raise ValueError("Shunt conversion requires exact integer units.")
    if not isinstance(shunt_resistance_uohm, int) or shunt_resistance_uohm <= 0:
        raise ValueError("Shunt resistance must be a positive integer number of micro-ohms.")
    return round_signed(value * 1000 / shunt_resistance_uohm)


def ina228_shunt_micro_volts(raw_register):
    # INA228 VSHUNT is a signed 20-bit result left-justified in a 24-bit register.
    return round_signed(sign_extend(raw_register, 24) / 16 * INA228_VSHUNT_LSB_UV)


def ina228_bus_milli_volts(raw_register):
    # VBUS is an unsigned 20-bit result left-justified in the 24-bit register.
    if isinstance(raw_register, bool) or not isinstance(raw_register, int) or not 0 <= raw_register <= 0xFFFFFF:
        raise ValueError("INA228 bus-voltage raw register must be an unsigned 24-bit integer.")
    return round_signed((raw_register >> 4) * 195.3125 / 1000)


def ina228_die_temperature_milli_celsius(raw_register):
    # DIETEMP is a signed 16-bit register with 7.8125 m°C per LSB.
    return round_signed(sign_extend(raw_register, 16) * 7.8125)


def tmp117_temperature_milli_celsius(raw_register):
    # TMP117 is a signed 16-bit register with 7.8125 m°C per LSB.
    return round_signed(sign_extend(raw_register, 16) * 7.8125)


def validate_monitor_frame(frame):
    faults = []
    if frame.get("stage") not in VALID_STAGES:
        faults.append("stage-unmarked")
    sequence = frame.get("sequence")
    timestamp = frame.get("monotonicUs")
    if isinstance(sequence, bool) or not isinstance(sequence, int) or sequence < 0:
        faults.append("sequence-invalid")
    if isinstance(timestamp, bool) or not isinstance(timestamp, int) or timestamp < 0:
        faults.append("timestamp-invalid")
    if isinstance(timestamp, int) and not isinstance(timestamp, bool) and timestamp > 0xFFFFFFFFFFFFFFFF:
        faults.append("timestamp-range")
    current = frame.get("currentMilliAmp")
    shunt = frame.get("shuntMilliVolt")
    if isinstance(current, bool) or not isinstance(current, int) or abs(current) > MAX_ABS_CURRENT_MA:
        faults.append("current-range")
    if isinstance(shunt, bool) or not isinstance(shunt, int) or abs(shunt) > MAX_ABS_SHUNT_MV:
        faults.append("shunt-range")
    status = frame.get("ina228Status")
    if isinstance(status, bool) or not isinstance(status, int):
        faults.append("ina228-status-invalid")
    elif (not status & INA228_HEALTHY_MEMORY_MASK or not status & INA228_CONVERSION_READY_MASK or
          status & INA228_DIAGNOSTIC_FAULT_MASK):
        faults.append("ina228-status")
    post_read_status = frame.get("ina228PostReadStatus")
    if isinstance(post_read_status, bool) or not isinstance(post_read_status, int):
        faults.append("ina228-post-read-status-invalid")
    elif not post_read_status & INA228_HEALTHY_MEMORY_MASK or post_read_status & INA228_DIAGNOSTIC_FAULT_MASK:
        faults.append("ina228-post-read-status")
    shunt_resistance = frame.get("shuntResistanceMicroOhms")
    if (isinstance(shunt_resistance, bool) or not isinstance(shunt_resistance, int) or
            shunt_resistance <= 0):
        faults.append("shunt-scale-unconfigured")
    if frame.get("cellSurfaceMilliC") is None:
        faults.append("cell-surface-temperature-missing")
    for key, low, high in (
        ("cellSurfaceMilliC", MIN_CELL_SURFACE_MC, MAX_CELL_SURFACE_MC),
        ("ambientMilliC", MIN_AMBIENT_MC, MAX_AMBIENT_MC),
    ):
        value = frame.get(key)
        if value is not None and (isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high):
            faults.append(f"{key}-range")
    cell_milli_volt = frame.get("cellMilliVolt")
    if cell_milli_volt is None or isinstance(cell_milli_volt, bool) or not isinstance(cell_milli_volt, int) or not 0 <= cell_milli_volt <= MAX_CELL_VOLTAGE_MV:
        faults.append("cell-voltage-range-or-missing")
    for field, maximum in (
        ("rawShuntRegister", 0xFFFFFF),
        ("rawVbusRegister", 0xFFFFFF),
        ("rawCellSurfaceRegister", 0xFFFF),
        ("rawDieTemperatureRegister", 0xFFFF),
    ):
        raw = frame.get(field)
        if raw is None and frame.get("faults"):
            continue
        if isinstance(raw, bool) or not isinstance(raw, int) or not 0 <= raw <= maximum:
            faults.append(f"{field}-missing-or-range")
    if not isinstance(frame.get("faults"), list) or frame["faults"]:
        faults.append("reported-fault")
    return faults


def read_frame(
    bus,
    tmp117_address,
    ambient_tmp117_address,
    ina228_address,
    run_id,
    sequence,
    monotonic_us,
    utc,
    stage,
    shunt_resistance_uohm=SHUNT_RESISTANCE_UOHM,
):
    if (isinstance(shunt_resistance_uohm, bool) or not isinstance(shunt_resistance_uohm, int) or
            shunt_resistance_uohm <= 0):
        raise ValueError("Approved shunt resistance is not configured; current scaling is disabled.")

    device_id = bus.read_u16(ina228_address, INA228_DEVICE_ID_REGISTER)
    if device_id >> 4 != INA228_EXPECTED_DEVICE_ID:
        raise OSError("INA228 identity check failed.")
    tmp117_id = bus.read_u16(tmp117_address, TMP117_ID_REGISTER)
    if tmp117_id != TMP117_EXPECTED_ID:
        raise OSError("TMP117 identity check failed.")

    configuration = bus.read_u16(ina228_address, INA228_CONFIG_REGISTER)
    if configuration != INA228_EXPECTED_CONFIG:
        raise OSError("INA228 configuration register does not match the provisional wide-range, uncompensated shunt setting.")
    bus.write_u16(ina228_address, INA228_ADC_CONFIG_REGISTER, INA228_EXPECTED_ADC_CONFIG)
    if bus.read_u16(ina228_address, INA228_ADC_CONFIG_REGISTER) != INA228_EXPECTED_ADC_CONFIG:
        raise OSError("INA228 ADC configuration readback does not match the triggered snapshot setting.")
    status = 0
    conversion_ready = False
    for _ in range(100):
        status = bus.read_u16(ina228_address, INA228_DIAG_ALRT_REGISTER)
        if not status & INA228_HEALTHY_MEMORY_MASK:
            raise OSError("INA228 trim-memory status is not healthy.")
        if status & INA228_DIAGNOSTIC_FAULT_MASK:
            raise OSError("INA228 diagnostics report an out-of-range or math fault.")
        if status & INA228_CONVERSION_READY_MASK:
            conversion_ready = True
            break
        if hasattr(bus, "sleep_ms"):
            bus.sleep_ms(1)
    if not conversion_ready:
        raise OSError("INA228 triggered conversion did not become ready within 100 ms.")
    raw_shunt = bus.read_u24(ina228_address, INA228_VSHUNT_REGISTER)
    shunt_micro_volts = ina228_shunt_micro_volts(raw_shunt)
    shunt_milli_volts = micro_volts_to_milli_volts(shunt_micro_volts)
    current_milli_amp = current_milli_amp_from_shunt_micro_volts(shunt_micro_volts, shunt_resistance_uohm)
    raw_vbus = bus.read_u24(ina228_address, INA228_VBUS_REGISTER)
    cell_milli_volt = ina228_bus_milli_volts(raw_vbus)
    raw_cell_surface = bus.read_u16(tmp117_address, TMP117_TEMPERATURE_REGISTER)

    ambient_milli_celsius = None
    if ambient_tmp117_address is not None:
        raw_ambient = bus.read_u16(ambient_tmp117_address, TMP117_TEMPERATURE_REGISTER)
        ambient_milli_celsius = tmp117_temperature_milli_celsius(raw_ambient)

    raw_die_temperature = bus.read_u16(ina228_address, INA228_DIETEMP_REGISTER)
    post_read_status = bus.read_u16(ina228_address, INA228_DIAG_ALRT_REGISTER)
    if not post_read_status & INA228_HEALTHY_MEMORY_MASK:
        raise OSError("INA228 trim-memory status became unhealthy during the measurement reads.")
    if post_read_status & INA228_DIAGNOSTIC_FAULT_MASK:
        raise OSError("INA228 diagnostic fault appeared during the measurement reads.")
    frame = {
        "schema": "ecocoin.lab-monitor.v0.1",
        "runId": run_id,
        "sequence": sequence,
        "monotonicUs": monotonic_us,
        "utc": utc,
        "stage": stage,
        "currentMilliAmp": current_milli_amp,
        "shuntMilliVolt": shunt_milli_volts,
        "rawShuntRegister": raw_shunt,
        "rawVbusRegister": raw_vbus,
        "rawShuntMicroVolt": shunt_micro_volts,
        "shuntResistanceMicroOhms": shunt_resistance_uohm,
        "cellMilliVolt": cell_milli_volt,
        "cellSurfaceMilliC": tmp117_temperature_milli_celsius(raw_cell_surface),
        "rawCellSurfaceRegister": raw_cell_surface,
        "ambientMilliC": ambient_milli_celsius,
        "ina228Status": status,
        "ina228PostReadStatus": post_read_status,
        "ina228DieMilliC": ina228_die_temperature_milli_celsius(raw_die_temperature),
        "rawDieTemperatureRegister": raw_die_temperature,
        "faults": [],
    }
    frame["faults"] = validate_monitor_frame(frame)
    return frame


def encode_serial_frame(frame):
    faults = validate_monitor_frame(frame)
    encoded_frame = dict(frame)
    reported_faults = frame.get("faults")
    if not isinstance(reported_faults, list):
        reported_faults = []
    encoded_frame["faults"] = sorted(set(reported_faults + faults))
    return json.dumps(encoded_frame) + "\r\n"


def validate_stream_order(frame, previous_sequence, previous_monotonic_us):
    faults = validate_monitor_frame(frame)
    sequence = frame.get("sequence")
    timestamp = frame.get("monotonicUs")
    if not isinstance(sequence, int) or isinstance(sequence, bool) or sequence != previous_sequence + 1:
        faults.append("sequence-gap-or-replay")
    if not isinstance(timestamp, int) or isinstance(timestamp, bool) or timestamp <= previous_monotonic_us:
        faults.append("clock-not-monotonic")
    elif previous_monotonic_us >= 0 and timestamp - previous_monotonic_us > 1_000_000:
        faults.append("clock-gap-over-one-second")
    return sorted(set(faults))


def discharged_current_integral_mah(frames, maximum_sample_gap_us=1_000_000):
    discharge = [frame for frame in frames if frame.get("stage") == "reference_discharge"]
    if len(discharge) < 2:
        raise ValueError("At least two samples in one operator-marked reference discharge are required.")
    total_twice_micro_milli_amp_seconds = 0
    for frame in discharge:
        frame_faults = validate_monitor_frame(frame)
        if frame_faults:
            raise ValueError("Faulted or invalid samples cannot be integrated: " + ", ".join(frame_faults))
        if frame["currentMilliAmp"] < 0:
            raise ValueError("Negative current is charging; discharge integral is not defined.")
    for previous, current in zip(discharge, discharge[1:]):
        if current["sequence"] != previous["sequence"] + 1:
            raise ValueError("Missing or intervening telemetry frame; do not integrate across it.")
        elapsed_us = current["monotonicUs"] - previous["monotonicUs"]
        if elapsed_us <= 0 or elapsed_us > maximum_sample_gap_us:
            raise ValueError("Reference-discharge time gap is missing, reversed, or over one second.")
        pair_milli_amp = previous["currentMilliAmp"] + current["currentMilliAmp"]
        total_twice_micro_milli_amp_seconds += pair_milli_amp * elapsed_us
    # mA * µs / 1e6 = mA*s; mA*s / 3600 = mAh.
    return total_twice_micro_milli_amp_seconds / 2_000_000 / 3600

