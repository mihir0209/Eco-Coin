"""Entry point bundled after monitor_core.py and run through Wokwi's raw REPL."""

import ujson
from machine import I2C, Pin

INA228_ADDRESS = 0x41
CELL_TMP117_ADDRESS = 0x48
AMBIENT_TMP117_ADDRESS = 0x49


class I2CRegisterBus:
    """Small Pico I2C adapter for the bundled shared diagnostic routine."""

    def __init__(self, i2c):
        self.i2c = i2c

    def read_u16(self, address, register):
        data = self.i2c.readfrom_mem(address, register, 2)
        return (data[0] << 8) | data[1]

    def write_u16(self, address, register, value):
        self.i2c.writeto_mem(address, register, bytes((value >> 8, value & 0xFF)))

    def sleep_ms(self, duration):
        import time

        time.sleep_ms(duration)


i2c = I2C(0, scl=Pin(21), sda=Pin(20), freq=400_000)
addresses = i2c.scan()
result = inspect_sensor_chain(
    I2CRegisterBus(i2c),
    CELL_TMP117_ADDRESS,
    AMBIENT_TMP117_ADDRESS if AMBIENT_TMP117_ADDRESS in addresses else None,
    INA228_ADDRESS,
    addresses,
)
response = {
    "schema": "ecocoin.lab-monitor-commissioning.v0.1",
    "classification": "no-cell commissioning; no measured current, voltage, temperature, or capacity result",
    "runId": "wokwi-virtual-register-probe",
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
validation_errors = validate_diagnostic_response(response)
if validation_errors:
    raise RuntimeError("diagnostic response validation failed: " + "; ".join(validation_errors))
print(ujson.dumps(response))
