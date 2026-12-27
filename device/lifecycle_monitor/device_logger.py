"""Pico 2 MicroPython adapter; formatting and storing files are host-controlled."""

import os
import sys
import time
import ubinascii
import ujson
import uselect
from machine import I2C, Pin

from monitor_core import (
    COMMISSIONING_COMMAND,
    INA228_DIAG_ALRT_REGISTER,
    MEASUREMENT_ENABLE_COMMAND,
    SHUNT_RESISTANCE_UOHM,
    consume_control_commands,
    inspect_sensor_chain,
    read_frame,
)
from logger_output import write_line

INA228_ADDRESS = 0x41
CELL_TMP117_ADDRESS = 0x48
AMBIENT_TMP117_ADDRESS = 0x49
SAMPLE_PERIOD_MS = 100
READY_BANNER = b"ECOCOIN_LIFECYCLE_MONITOR_READY"


def emit_message(output, message):
    write_line(output, message)


class I2CRegisterBus:
    def __init__(self, i2c):
        self.i2c = i2c

    def read_u16(self, address, register):
        data = self.i2c.readfrom_mem(address, register, 2)
        return (data[0] << 8) | data[1]

    def read_u24(self, address, register):
        data = self.i2c.readfrom_mem(address, register, 3)
        return (data[0] << 16) | (data[1] << 8) | data[2]

    def write_u16(self, address, register, value):
        self.i2c.writeto_mem(address, register, bytes((value >> 8, value & 0xFF)))

    def sleep_ms(self, duration):
        time.sleep_ms(duration)


def read_register(i2c, address, register, width):
    data = i2c.readfrom_mem(address, register, width)
    result = 0
    for byte in data:
        result = (result << 8) | byte
    return result


def emit_fault(output, run_id, sequence, monotonic_us, fault, status=0, stage="operator_marked"):
    frame = {
        "schema": "ecocoin.lab-monitor.v0.1",
        "runId": run_id,
        "sequence": sequence,
        "monotonicUs": monotonic_us,
        "utc": None,
        "stage": stage,
        "currentMilliAmp": None,
        "shuntMilliVolt": None,
        "rawShuntRegister": None,
        "rawShuntMicroVolt": None,
        "shuntResistanceMicroOhms": SHUNT_RESISTANCE_UOHM,
        "rawVbusRegister": None,
        "cellMilliVolt": None,
        "cellSurfaceMilliC": None,
        "rawCellSurfaceRegister": None,
        "ambientMilliC": None,
        "ina228Status": status,
        "ina228PostReadStatus": None,
        "ina228DieMilliC": None,
        "rawDieTemperatureRegister": None,
        "faults": [fault],
    }
    write_line(output, ujson.dumps(frame))


def emit_frame(output, frame):
    write_line(output, ujson.dumps(frame))


def emit_diagnostic_frame(output, run_id, sequence, monotonic_us, stage, result=None, fault=None):
    frame = {
        "schema": "ecocoin.lab-monitor-commissioning.v0.1",
        "classification": "no-cell commissioning; no measured current, voltage, temperature, or capacity result",
        "runId": run_id,
        "sequence": sequence,
        "monotonicUs": monotonic_us,
        "utc": None,
        "stage": stage,
        "result": result,
        "fault": fault,
        "cellConnectionVerified": False,
        "isolationVerified": False,
        "measurementProduced": False,
        "procedureApproved": False,
    }
    write_line(output, ujson.dumps(frame))


def commands_from_usb(input_stream, poller, selected, pending):
    commissioning_requested = False
    measurements_enabled = False
    while poller.poll(0):
        incoming = input_stream.read(1)
        if not incoming:
            break
        if isinstance(incoming, str):
            incoming = incoming.encode("ascii", "ignore")
        selected, pending, diagnostic, enable = consume_control_commands(selected, pending, incoming)
        commissioning_requested = commissioning_requested or diagnostic
        measurements_enabled = measurements_enabled or enable
    return selected, pending, commissioning_requested, measurements_enabled


def run_diagnostic_commissioning(output, run_id, sequence, monotonic_us, i2c, stage):
    addresses = i2c.scan()
    bus = I2CRegisterBus(i2c)
    try:
        result = inspect_sensor_chain(
            bus,
            CELL_TMP117_ADDRESS,
            AMBIENT_TMP117_ADDRESS if AMBIENT_TMP117_ADDRESS in addresses else None,
            INA228_ADDRESS,
            addresses,
        )
        emit_diagnostic_frame(output, run_id, sequence, monotonic_us, stage, result=result)
    except Exception as error:
        emit_diagnostic_frame(
            output,
            run_id,
            sequence,
            monotonic_us,
            stage,
            fault="diagnostic-check-failed: " + str(error),
        )


def start():
    output = sys.stdout
    run_id = ubinascii.hexlify(os.urandom(16)).decode("ascii")
    sequence = 0
    monotonic_us = 0
    selected_stage = "operator_marked"
    try:
        i2c = I2C(0, scl=Pin(21), sda=Pin(20), freq=400_000)
        input_stream = sys.stdin
        poller = uselect.poll()
        poller.register(input_stream, uselect.POLLIN)
        led = Pin("LED", Pin.OUT, value=0)
    except Exception:
        emit_fault(output, run_id, sequence, monotonic_us, "startup-i2c-error", stage=selected_stage)
        raise

    emit_message(output, READY_BANNER.decode("ascii"))
    previous_ticks_us = time.ticks_us()
    pending_command = b""
    measurements_enabled = False
    measurement_clock_started = False
    while True:
        try:
            selected_stage, pending_command, commissioning_requested, enable_requested = commands_from_usb(
                input_stream, poller, selected_stage, pending_command
            )
            measurements_enabled = measurements_enabled or enable_requested
            if commissioning_requested:
                run_diagnostic_commissioning(
                    output,
                    run_id,
                    sequence,
                    monotonic_us,
                    i2c,
                    selected_stage,
                )
                led.value(0)
                break
            if not measurements_enabled:
                time.sleep_ms(25)
                continue
            if (isinstance(SHUNT_RESISTANCE_UOHM, bool) or not isinstance(SHUNT_RESISTANCE_UOHM, int) or
                    SHUNT_RESISTANCE_UOHM <= 0):
                raise RuntimeError("Configure reviewed shunt resistance before enabling measurements.")
            if not measurement_clock_started:
                previous_ticks_us = time.ticks_us()
                measurement_clock_started = True
            time.sleep_ms(SAMPLE_PERIOD_MS)
            current_ticks_us = time.ticks_us()
            elapsed_us = time.ticks_diff(current_ticks_us, previous_ticks_us)
            if elapsed_us <= 0 or elapsed_us > 1_000_000:
                fault = "monotonic-clock" if elapsed_us <= 0 else "sample-gap"
                emit_fault(output, run_id, sequence, monotonic_us, fault, stage=selected_stage)
                raise OSError("MicroPython sample clock failed or exceeded the one-second frame-gap limit.")
            monotonic_us += elapsed_us
            previous_ticks_us = current_ticks_us
            addresses = i2c.scan()
            ambient_present = AMBIENT_TMP117_ADDRESS in addresses
            frame = read_frame(
                I2CRegisterBus(i2c),
                CELL_TMP117_ADDRESS,
                AMBIENT_TMP117_ADDRESS if ambient_present else None,
                INA228_ADDRESS,
                run_id,
                sequence,
                monotonic_us,
                None,
                selected_stage,
                SHUNT_RESISTANCE_UOHM,
            )
        except Exception as error:
            fault = "sensor-read-error"
            if isinstance(error, RuntimeError) and str(error) == "Configure reviewed shunt resistance before enabling measurements.":
                fault = "shunt-scale-unconfigured"
            code = getattr(error, "errno", None)
            if code is not None:
                fault = "sensor-read-" + str(code)
            status = 0
            try:
                status = read_register(i2c, INA228_ADDRESS, INA228_DIAG_ALRT_REGISTER, 2)
            except Exception:
                status = 0
            try:
                emit_fault(output, run_id, sequence, monotonic_us, fault, status, selected_stage)
            except Exception:
                pass
            led.value(1)
            raise

        emit_frame(output, frame)
        if frame["faults"]:
            led.value(1)
            break
        if frame["stage"] == "post_reference_discharge_rest":
            break

        sequence += 1


if __name__ == "__main__":
    start()
