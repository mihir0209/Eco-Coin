#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include "wokwi-api.h"

enum {
  INA228_ADDRESS = 0x41,
  REG_CONFIG = 0x00,
  REG_ADC_CONFIG = 0x01,
  REG_VSHUNT = 0x04,
  REG_VBUS = 0x05,
  REG_DIETEMP = 0x06,
  REG_DIAG_ALRT = 0x0B,
  REG_DEVICE_ID = 0x3F,
};

typedef struct {
  uint16_t config;
  uint16_t adc_config;
  uint16_t status;
  uint16_t conversion_poll_count;
  uint16_t device_id;
  uint16_t status_fault_mask;
  int32_t shunt_voltage_uv;
  uint16_t bus_voltage_mv;
  uint8_t register_pointer;
  uint8_t write_phase;
  uint8_t read_phase;
  uint8_t write_data[2];
  uint8_t latched_size;
  uint32_t latched_value;
  uint32_t bus_voltage_control;
  uint32_t shunt_voltage_control;
  uint32_t device_id_control;
  uint32_t status_fault_control;
} chip_state_t;

static uint8_t register_size(uint8_t register_pointer) {
  return register_pointer == REG_VSHUNT || register_pointer == REG_VBUS ? 3 : 2;
}

static void latch_register(chip_state_t *chip) {
  uint8_t register_pointer = chip->register_pointer;
  chip->latched_size = register_size(register_pointer);
  chip->latched_value = 0;

  if (register_pointer == REG_CONFIG) {
    chip->latched_value = chip->config;
  } else if (register_pointer == REG_ADC_CONFIG) {
    chip->latched_value = chip->adc_config;
  } else if (register_pointer == REG_DEVICE_ID) {
    chip->device_id = (uint16_t)attr_read(chip->device_id_control);
    chip->latched_value = chip->device_id;
  } else if (register_pointer == REG_DIAG_ALRT) {
    chip->conversion_poll_count++;
    if (chip->conversion_poll_count >= 2) chip->status |= 0x0002;
    chip->status_fault_mask = (uint16_t)attr_read(chip->status_fault_control) & 0x0EFC;
    chip->latched_value = chip->status | chip->status_fault_mask;
  } else if (register_pointer == REG_VSHUNT) {
    chip->shunt_voltage_uv = (int32_t)attr_read_float(chip->shunt_voltage_control);
    chip->latched_value = ((uint32_t)(chip->shunt_voltage_uv / 0.3125) & 0xFFFFF) << 4;
  } else if (register_pointer == REG_VBUS) {
    chip->bus_voltage_mv = (uint16_t)attr_read(chip->bus_voltage_control);
    chip->latched_value = ((uint32_t)(chip->bus_voltage_mv * 1000.0 / 195.3125) & 0xFFFFF) << 4;
  } else if (register_pointer == REG_DIETEMP) {
    chip->latched_value = 3200;
  }
}

static bool on_i2c_connect(void *user_data, uint32_t address, bool read) {
  chip_state_t *chip = (chip_state_t *)user_data;
  chip->read_phase = 0;
  if (!read) chip->write_phase = 0;
  return address == INA228_ADDRESS;
}

static uint8_t on_i2c_read(void *user_data) {
  chip_state_t *chip = (chip_state_t *)user_data;
  if (chip->read_phase == 0) latch_register(chip);
  uint8_t shift = (uint8_t)((chip->latched_size - chip->read_phase - 1) * 8);
  uint8_t value = (uint8_t)((chip->latched_value >> shift) & 0xFF);
  chip->read_phase++;
  if (chip->read_phase >= chip->latched_size) {
    if (chip->register_pointer == REG_DIAG_ALRT) chip->status &= (uint16_t)~0x0002;
    chip->register_pointer++;
    chip->read_phase = 0;
  }
  return value;
}

static bool on_i2c_write(void *user_data, uint8_t value) {
  chip_state_t *chip = (chip_state_t *)user_data;
  if (chip->write_phase == 0) {
    chip->register_pointer = value;
    chip->write_phase = 1;
    return true;
  }
  if (chip->register_pointer != REG_CONFIG && chip->register_pointer != REG_ADC_CONFIG) return true;
  if (chip->write_phase == 1) {
    chip->write_data[0] = value;
    chip->write_phase = 2;
    return true;
  }
  if (chip->write_phase == 2) {
    chip->write_data[1] = value;
    uint16_t register_value = ((uint16_t)chip->write_data[0] << 8) | chip->write_data[1];
    if (chip->register_pointer == REG_CONFIG) chip->config = register_value;
    if (chip->register_pointer == REG_ADC_CONFIG) {
      chip->adc_config = register_value;
      chip->status &= (uint16_t)~0x0002;
      chip->conversion_poll_count = 0;
    }
    chip->write_phase = 3;
  }
  return true;
}

static void on_i2c_disconnect(void *user_data) {
  (void)user_data;
}

void chip_init(void) {
  chip_state_t *chip = calloc(1, sizeof(chip_state_t));
  if (!chip) return;
  chip->bus_voltage_control = attr_init("busVoltageMv", 3700);
  chip->shunt_voltage_control = attr_init_float("shuntVoltageUv", 0);
  chip->device_id_control = attr_init("deviceId", 0x2281);
  chip->status_fault_control = attr_init("statusFaultMask", 0);
  chip->device_id = 0x2281;
  chip->status = 0x0001;
  i2c_config_t config = {
    .user_data = chip,
    .address = INA228_ADDRESS,
    .scl = pin_init("SCL", INPUT_PULLUP),
    .sda = pin_init("SDA", INPUT_PULLUP),
    .connect = on_i2c_connect,
    .read = on_i2c_read,
    .write = on_i2c_write,
    .disconnect = on_i2c_disconnect,
  };
  i2c_init(&config);
}
