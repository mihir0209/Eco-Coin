# Lifecycle monitor virtual bench

**Classification:** software-only register and firmware integration model  
**Physical status:** no physical device, cell, carrier, isolation barrier, cycler, calibration, or metrology result

This package exercises the INA228/TMP117 register protocol, MicroPython logger command path, diagnostic response contract, and fail-closed cases without requiring hardware. It cannot establish physical cell absence, USB/sensor isolation, carrier wiring, sensor accuracy, thermal behavior, shunt resistance, or capacity.

## Deterministic host model

From the repository root:

```text
py -3.12 device/lifecycle_monitor/run_virtual_commissioning.py
py -3.12 -m unittest discover -s device/lifecycle_monitor -p "test_*.py" -v
```

The scenarios include a healthy register path plus missing TMP117, invalid INA228 ID, non-reset CONFIG, ADC_CONFIG readback mismatch, diagnostic fault, and stuck conversion-ready cases. Every negative case must fail closed. The report labels all output as a software register model and sets `measurementProduced`, `isolationVerified`, `cellConnectionVerified`, and `procedureApproved` to false.

## Synthetic conversion matrix

Run:

```text
py -3.12 device/lifecycle_monitor/run_virtual_metrology.py
```

This exercises the signed shunt, VBUS and TMP117 conversion formulas over the proposed current, voltage and temperature points with synthetic quantization. Its report explicitly says `physicalMeasurement: false`, `calibrationClaim: false`, `traceableReferencePresent: false`, and `approvedShunt: false`. Passing this matrix demonstrates deterministic software math only.

## Wokwi Pico 2 integration model

Wokwi supports the Pico 2/RP2350, MicroPython project files, and custom I²C slave chips. The repository contains the custom-chip source and pin definitions under [`device/lifecycle_monitor/wokwi`](/C:/Users/mihir/Projects/Eco-Coin/device/lifecycle_monitor/wokwi), but generated WASM and UF2 files stay outside the repository.

Install or obtain the pinned Wokwi CLI v0.29.1, then prepare a new output directory:

```text
py -3.12 scripts/prepare-lifecycle-wokwi.py \
  --output C:\lab\ecocoin-wokwi \
  --wokwi-cli C:\tools\wokwi-cli.exe
```

The preparation script:

- copies `monitor_core.py` and the one-shot probe entrypoint;
- downloads the pinned Pico 2 MicroPython v1.29.0 UF2 from a commit-pinned Wokwi template and verifies SHA-256;
- compiles the virtual INA228 and TMP117 custom I²C chips with Wokwi CLI.

The run script executes the shared `inspect_sensor_chain` and `validate_diagnostic_response` routines on the Pico 2 through `mpremote`'s RFC2217 raw-REPL connection, without writing files to the simulated Pico filesystem. The probe's small Pico I²C adapter uses the same bus/register operations as the logger.

The diagram includes 4.7 kΩ SDA/SCL pull-ups for the virtual shared bus. It intentionally uses a shared virtual ground and does not represent the required real isolation boundary.

Install the hash-pinned RFC2217 bridge client and run the integration probe with:

```text
py -3.12 -m pip install --require-hashes -r device/lifecycle_monitor/requirements-wokwi.txt
py -3.12 scripts/run-lifecycle-wokwi.py --project C:\lab\ecocoin-wokwi --wokwi-cli C:\tools\wokwi-cli.exe --output C:\lab\wokwi-register-probe.json
```

Wokwi cloud execution requires a `WOKWI_CLI_TOKEN`; the token is not stored in this repository. The recorded Wokwi CLI v0.29.1 raw-REPL run returned INA228 ID `0x2281`, cell and ambient TMP117 IDs `0x0117`, CONFIG `0x0000`, ADC_CONFIG `0x7B68`, status `0x0003`, and scan addresses `0x41`, `0x48`, `0x49`. Its serial log also records `OSError: 28` while the UF2's `_boot.py` mounts simulated flash. The diagnostic executes over raw REPL without filesystem writes; this is not a successful normal MicroPython filesystem/application boot. It proves that the shared register diagnostic routines execute under Pico 2 MicroPython against the custom I²C models. The probe invokes the shared sensor inspection and commissioning-response validators, but it does not execute the USB-CDC logger loop or prove physical behavior.

The Wokwi diagram intentionally connects the virtual sensor models directly to Pico I²C and a common virtual ground. It does **not** model the proposed isolation barrier, floating sensor supply, force-current loop, cell, or external cycler. Treat it as a firmware/register integration bench only.

## Remote-lab options

- [IIT Bombay Virtual Labs](https://iitb.vlabs.co.in/) offers simulation and predefined remote experiments. Its published service description does not establish access to a custom INA228/cycler fixture or calibrated raw telemetry for this package.
- [THM MICRO](https://micro.mni.thm.de/en/) offers remote embedded-system boards. Its [cooperation/access page](https://micro.mni.thm.de/en/cooperation) says external users currently need a THM guest account and THM network/VPN access; its published hardware is not this INA228/TMP117/Pico rig.
- [Battery Test Labs](https://www.batterytestlabs.com/) advertises cloud-controlled battery cyclers and a cell-install/service onboarding process. It could provide external cycler data, but it does not automatically validate this repository’s proposed logger, carrier wiring, or isolation boundary.
- [Wokwi](https://docs.wokwi.com/guides/micropython) provides the Pico 2 and custom [I²C device API](https://docs.wokwi.com/chips-api/i2c) used by this software integration model. Wokwi does not model the physical isolation barrier or metrology fixture here.

Those services are possible future evidence sources. None replaces the exact carrier schematic review or independent physical approvals required by [`HARDWARE-LIFECYCLE-READINESS-REVIEW.md`](/C:/Users/mihir/Projects/Eco-Coin/docs/HARDWARE-LIFECYCLE-READINESS-REVIEW.md).
