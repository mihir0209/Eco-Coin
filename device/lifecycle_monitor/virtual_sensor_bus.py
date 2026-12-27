"""Deterministic INA228/TMP117 register model for software-only bench tests.

This model is not a physical instrument or metrology reference. It models only
the register behavior needed to exercise the firmware's diagnostic path.
"""

from __future__ import annotations

from dataclasses import dataclass

from monitor_core import (
    INA228_ADC_CONFIG_REGISTER,
    INA228_CONFIG_REGISTER,
    INA228_DIAG_ALRT_REGISTER,
    INA228_EXPECTED_ADC_CONFIG,
    INA228_EXPECTED_CONFIG,
    INA228_VBUS_REGISTER,
    INA228_VSHUNT_REGISTER,
    INA228_DIETEMP_REGISTER,
    INA228_DEVICE_ID_REGISTER,
    TMP117_EXPECTED_ID,
    TMP117_ID_REGISTER,
    TMP117_TEMPERATURE_REGISTER,
)

INA228_ADDRESS = 0x41
CELL_TMP117_ADDRESS = 0x48
AMBIENT_TMP117_ADDRESS = 0x49


@dataclass(frozen=True)
class VirtualSensorFaults:
    missing_addresses: frozenset[int] = frozenset()
    ina228_device_id: int = 0x2281
    tmp117_device_id: int = TMP117_EXPECTED_ID
    ina228_config: int = INA228_EXPECTED_CONFIG
    ina228_adc_config_readback: int | None = None
    ina228_status: int = 0x0001
    conversion_ready_after_polls: int = 1
    stuck_conversion: bool = False


class VirtualSensorBus:
    """Minimal register-level I²C model with visible transaction history."""

    def __init__(self, faults: VirtualSensorFaults | None = None):
        self.faults = faults or VirtualSensorFaults()
        self.registers = {
            (INA228_ADDRESS, INA228_DEVICE_ID_REGISTER): self.faults.ina228_device_id,
            (INA228_ADDRESS, INA228_CONFIG_REGISTER): self.faults.ina228_config,
            (INA228_ADDRESS, INA228_ADC_CONFIG_REGISTER): self.faults.ina228_adc_config_readback,
            (INA228_ADDRESS, INA228_DIAG_ALRT_REGISTER): self.faults.ina228_status,
            (INA228_ADDRESS, INA228_VSHUNT_REGISTER): 0,
            (INA228_ADDRESS, INA228_VBUS_REGISTER): round(3700 * 1000 / 195.3125) << 4,
            (INA228_ADDRESS, INA228_DIETEMP_REGISTER): 27_000 // 8,
            (CELL_TMP117_ADDRESS, TMP117_ID_REGISTER): self.faults.tmp117_device_id,
            (CELL_TMP117_ADDRESS, TMP117_TEMPERATURE_REGISTER): 3200,
            (AMBIENT_TMP117_ADDRESS, TMP117_ID_REGISTER): TMP117_EXPECTED_ID,
            (AMBIENT_TMP117_ADDRESS, TMP117_TEMPERATURE_REGISTER): 2816,
        }
        self.writes: list[tuple[int, int, int]] = []
        self.reads: list[tuple[int, int]] = []
        self.conversion_polls = 0

    def scan(self) -> list[int]:
        return [
            address
            for address in (INA228_ADDRESS, CELL_TMP117_ADDRESS, AMBIENT_TMP117_ADDRESS)
            if address not in self.faults.missing_addresses
        ]

    def read_u16(self, address: int, register: int) -> int:
        self.reads.append((address, register))
        if address in self.faults.missing_addresses:
            raise OSError("virtual I2C address is disconnected")
        value = self.registers.get((address, register))
        if value is None:
            raise OSError("virtual register is unavailable")
        if address == INA228_ADDRESS and register == INA228_DIAG_ALRT_REGISTER:
            self.conversion_polls += 1
            ready_at = self.faults.conversion_ready_after_polls
            if not self.faults.stuck_conversion and ready_at > 0 and self.conversion_polls >= ready_at:
                value |= 0x0002
            else:
                value &= ~0x0002
            self.registers[(address, register)] = value & ~0x0002
        return value

    def read_u24(self, address: int, register: int) -> int:
        self.reads.append((address, register))
        if address in self.faults.missing_addresses:
            raise OSError("virtual I2C address is disconnected")
        value = self.registers.get((address, register))
        if value is None:
            raise OSError("virtual register is unavailable")
        return value

    def write_u16(self, address: int, register: int, value: int) -> None:
        self.writes.append((address, register, value))
        if address in self.faults.missing_addresses:
            raise OSError("virtual I2C address is disconnected")
        if address == INA228_ADDRESS and register == INA228_ADC_CONFIG_REGISTER:
            readback = self.faults.ina228_adc_config_readback
            self.registers[(address, register)] = INA228_EXPECTED_ADC_CONFIG if readback is None else readback
            self.conversion_polls = 0
            self.registers[(address, INA228_DIAG_ALRT_REGISTER)] = self.faults.ina228_status & ~0x0002

    def sleep_ms(self, _duration: int) -> None:
        return None
