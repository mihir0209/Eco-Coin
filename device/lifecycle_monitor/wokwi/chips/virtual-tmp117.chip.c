#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include "wokwi-api.h"

enum {
  TMP117_DEFAULT_ADDRESS = 0x48,
  REG_TEMPERATURE = 0x00,
  REG_DEVICE_ID = 0x0F,
};

typedef struct {
  uint32_t address_control;
  uint32_t temperature_control;
  uint32_t device_id_control;
  uint8_t register_pointer;
  uint8_t write_phase;
  uint8_t read_phase;
  uint8_t latched_size;
  uint16_t latched_value;
} chip_state_t;

static uint8_t configured_address(chip_state_t *chip) {
  uint32_t address = attr_read(chip->address_control);
  if (address < 0x48 || address > 0x49) return TMP117_DEFAULT_ADDRESS;
  return (uint8_t)address;
}

static bool on_i2c_connect(void *user_data, uint32_t address, bool read) {
  chip_state_t *chip = (chip_state_t *)user_data;
  chip->read_phase = 0;
  if (!read) chip->write_phase = 0;
  return address == configured_address(chip);
}

static bool on_i2c_write(void *user_data, uint8_t value) {
  chip_state_t *chip = (chip_state_t *)user_data;
  if (chip->write_phase == 0) {
    chip->register_pointer = value;
    chip->write_phase = 1;
  }
  return true;
}

static uint8_t on_i2c_read(void *user_data) {
  chip_state_t *chip = (chip_state_t *)user_data;
  if (chip->read_phase == 0) {
    chip->latched_size = 2;
    if (chip->register_pointer == REG_DEVICE_ID) {
      chip->latched_value = (uint16_t)attr_read(chip->device_id_control);
    } else if (chip->register_pointer == REG_TEMPERATURE) {
      float temperature_c = attr_read_float(chip->temperature_control);
      int32_t raw = (int32_t)(temperature_c * 128.0f);
      chip->latched_value = (uint16_t)raw;
    } else {
      chip->latched_value = 0;
    }
  }
  uint8_t shift = (uint8_t)((chip->latched_size - chip->read_phase - 1) * 8);
  uint8_t value = (uint8_t)((chip->latched_value >> shift) & 0xFF);
  chip->read_phase++;
  if (chip->read_phase >= chip->latched_size) {
    chip->register_pointer++;
    chip->read_phase = 0;
  }
  return value;
}

static void on_i2c_disconnect(void *user_data) {
  (void)user_data;
}

void chip_init(void) {
  chip_state_t *chip = calloc(1, sizeof(chip_state_t));
  if (!chip) return;
  chip->address_control = attr_init("address", TMP117_DEFAULT_ADDRESS);
  chip->temperature_control = attr_init_float("temperatureC", 25.0f);
  chip->device_id_control = attr_init("deviceId", 0x0117);
  i2c_config_t config = {
    .user_data = chip,
    .address = 0,
    .scl = pin_init("SCL", INPUT_PULLUP),
    .sda = pin_init("SDA", INPUT_PULLUP),
    .connect = on_i2c_connect,
    .read = on_i2c_read,
    .write = on_i2c_write,
    .disconnect = on_i2c_disconnect,
  };
  i2c_init(&config);
}
