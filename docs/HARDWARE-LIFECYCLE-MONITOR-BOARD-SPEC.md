# Hardware lifecycle laboratory monitor board v0.1

**Status:** engineering prototype specification and host-simulatable firmware scaffold; no board, sensor, enclosure, connector, isolation barrier, protection FET, calibrated fixture, or cell has been delivered or tested.

## Purpose

Build a deliberately instrumented, bench-only monitor to record one standardized cell-capacity test with source readings and sensor diagnostics. The Pico 2 is a data logger; it does not control a charger, switch cell current, balance a pack, talk to an Eco-Coin server, or claim sample verification.

## Selected lab-development hardware

- Controller/logger: Raspberry Pi Pico 2, RP2350, MicroPython v1.29.0 with matching `mpy-cross` mpy v6.3. It is powered from isolated low-voltage USB and is not connected to the battery-current reference.
- Sensor/current carrier: provisional INA228 address `0x41` (A1=GND, A0=VS) on the floating sensor bus. The selected carrier's address jumpers/pads must be continuity-checked against its schematic before connecting. A four-terminal 10 mΩ / 1 W Kelvin shunt is a candidate only; it is not selected or approved. At 2 A it has a nominal 20 mV drop and 40 mW dissipation, but those calculations do not qualify pulse, thermal, conductor, terminal, or fault ratings. Current scaling is disabled (`SHUNT_RESISTANCE_UOHM=None`) until a reviewed shunt configuration is supplied; do not change this constant from the candidate value without recording the exact part, measured/approved resistance and uncertainty, and signoff. Firmware checks CONFIG reset value `0x0000` (ADCRANGE=0, temperature compensation off) and writes and reads back triggered all-channel ADC_CONFIG `0x7B68` for each snapshot (default 1052 µs for bus, shunt, and temperature conversions). Verify silicon revision, register behavior, and VBUS wiring before use.
- Voltage and reference: until a native schematic review, leave the sensor carrier **unconnected to both cell and Pico**. Do not use this document as a force-current wiring diagram: the external cycler’s source/load terminals, cell return, force-current loop, and instrumentation/earth references are not specified here. The INA228’s Kelvin polarity, VBUS connection, and sensor-side reference relative to the cell must be derived from the exact carrier and fixture schematics. Positive current is intended to mean discharge, but that sign convention is not approved until verified using an isolated, current-limited source and reviewed wiring. VBUS is never a Pico input. Never join sensor-side and USB-side grounds unless the complete reviewed isolation design explicitly permits the path. Trace the purchased carrier's shunt population, VBUS net, terminal block, and exposed ground from its actual revision schematic before wiring.
- Digital boundary: a separately reviewed ISO1540 I²C barrier (or equivalent selected part) separates the floating INA228/TMP117 sensor bus from the Pico bus. Pico GP20/GP21 connect only to isolator-side SDA/SCL. Pull-ups, decoupling, and both supply returns remain on their corresponding power islands. An isolated DC/DC with adequate working voltage, creepage, clearance, capacitance, and transient ratings is a separate required component. A 2.5 kVrms / 4242 Vpk isolator component rating alone does not validate the full barrier, PCB, connectors, or enclosure.
- Temperature: provisional cell TMP117 address `0x48` (ADD0=GND); optional ambient `0x49` only if its ADD0 strap and same isolated bus are confirmed from the purchased carrier. Both device IDs must read `0x0117`. Mounting-point temperature is not calibrated core temperature.
- Wiring: keyed shrouded fixture harness, Kelvin sense separate from current conductors, strain relief, and fuse selected from fixture and cell fault current. There is no approved cell holder/pouch attachment, drawing, or physical test yet.
- Host interface: Pico USB CDC virtual serial at 115200 baud, one JSON line per frame using MicroPython `sys.stdin`/`sys.stdout`; this workflow does not use UART0/GP0/GP1. Copy `main.py`, `device_logger.py`, and `monitor_core.py` to the Pico filesystem; `main.py` starts the logger on boot. A separate host capture tool writes raw lines to JSONL; firmware does not upload, settle, or calculate future health.

### No-network host capture

Install the separately pinned host capture dependency in an isolated environment before connecting hardware (`pyserial==3.5`), confirm the reviewed shunt constant has been intentionally configured, and then run:

```text
py -3.12 -m pip install -r device/lifecycle_monitor/requirements-capture.txt
py -3.12 device/lifecycle_monitor/capture_monitor.py --port COM<n> --output C:\lab\run.jsonl --stage zero_current_check --interactive-stages
py -3.12 device/lifecycle_monitor/diagnostic_probe.py --port COM<n> --wait-ready --confirm-cell-disconnected --operator-id <approved-operator-id> --record-id <no-cell-record-id> --isolation-configuration-id <host-usb-configuration-id> --output C:\lab\commissioning.json --serial-log C:\lab\commissioning.serial.jsonl --invocation-record C:\lab\commissioning.invocation.json
```

The physical diagnostic command is not authorized by this prototype
specification. It requires a separately approved no-cell SOP and physical proof
that the cell and force source are disconnected. The parsed response and the
direction-tagged raw serial JSONL transcript must both be retained; the
software response does not attest cell absence or electrical isolation. See
[`HARDWARE-LIFECYCLE-NO-CELL-COMMISSIONING-SOP.md`](HARDWARE-LIFECYCLE-NO-CELL-COMMISSIONING-SOP.md)
and the blocked physical-evidence intake packet.

The capture process opens one local USB CDC serial port, writes each received line unchanged to a new JSONL file and raw `.serial` sidecar, and makes no network request. It requires the operator-marked stage order `zero_current_check` → `reference_charge` → `post_reference_charge_rest` → `reference_discharge` → `post_reference_discharge_rest`; repeated frames within a stage are allowed. Supply these markers in order with repeated `--stage` arguments or `STAGE <name>` commands on stdin with `--interactive-stages`. The logger starts in a no-measurement state. `COMMAND DIAGNOSTICS_ONLY` requests one register-only commissioning response; `COMMAND ENABLE_MEASUREMENTS` is the explicit opt-in for current-scaled frames and still fails closed while the shunt scale is unset. It stops at the first malformed, out-of-order, faulted or timed-out frame, and treats serial/filesystem errors or interruption as incomplete. Exit code 0 means only that a contiguous stream reached the terminal operator marker; it does not prove procedure compliance, calibration, cell-test validity, or measurement approval. The proposed 50–250 ms cadence acceptance interval is still pending fixture-owner approval and is not enforced by the capture tool. A stopped or interrupted capture is incomplete and requires raw-line and external-procedure review.

## Sourceable BOM baseline (one bench)

1. Raspberry Pi Pico 2 development board.
2. A bare INA228 sensor carrier deliberately designed for the floating island, or INA228EVM only after confirming the exact SENS063 revision has no attached USB/ground path that defeats isolation. INA228EVM's 10 mΩ R1 footprint is optional and unpopulated by default; verify the purchased revision and never infer a fitted shunt from the product name. Do not connect EVM grounds/address pins to the Pico until a schematic establishes reference and isolation.
3. 10 mΩ four-terminal shunt, 1 W, <=1% initial tolerance, specified pulse/temperature coefficient. Record vendor/part/lot and certificate where available; <=1% is not a calibration statement.
4. One TMP117 on the isolated cell-side bus. A second device requires a reviewed address/mux topology.
5. ISO1540 isolator with per-side pullups/decoupling, isolated DC/DC for the floating sensor island, separate low-voltage USB/logger supply, data-only path, and appropriately rated fixture connectors/fuse/harness.
6. A separately approved constant-current / CC-CV lab cycler and a commercial cell fixture. They are operator-owned external equipment and are not controlled by this board.

## Measurements and calibration

Log raw VSHUNT, VBUS, DIETEMP and DIAG_ALRT register values and scaled readings. Require `MEMSTAT=1` and `CNVRF=1` in the conversion-ready status word; preserve it as `ina228Status`. Each triggered snapshot clears CNVRF when ADC_CONFIG is written. Firmware polls DIAG_ALRT until CNVRF is set, saves that status word, then reads the measurement registers and DIAG_ALRT again. The second clear-on-read value is preserved as `ina228PostReadStatus` and checked for new diagnostic faults. The returned second word may still include CNVRF; the read clears it after the value is returned, and this field is not used as conversion-ready evidence. It does not prove simultaneous conversions or remove inter-register timing skew. Stop on unexpected alert/overflow bits. Confirm exact register/pin behaviour on the selected carrier revision before connecting the bridge; if its VBUS/sense relationship differs from the reviewed schematic, stop and review the actual schematic.

There is no enabled default shunt scale. A candidate 10 mΩ is not an approved BOM value and must not be treated as one. Before enabling current output, document the exact shunt part/revision, tolerance and temperature coefficient, the approved resistance used for scaling, the method/reference and uncertainty, and owner approval. Start characterization only after a separately confirmed zero-current state; record fixture IDs/results. Do not auto-zero a connected live-current circuit.

The first physical validation must compare at least 0, 0.5, 1.0, 1.5, and 2.0 A, in both current directions, at three defined thermal points, with repeated observations and stated uncertainty. Check source voltage at the fixture, logger supply independence, sensor saturations, shunt temperature coefficient/self heating, timestamp monotonicity, I²C faults, thermal-patch mounting and harness polarity. This qualifies data acquisition, not an estimator.

## Firmware telemetry frame v0.1

Every JSON line includes:

```json
{
  "schema":"ecocoin.lab-monitor.v0.1",
  "runId":"device-generated-128-bit-uuid",
  "sequence":0,
  "monotonicUs":0,
  "utc":null,
  "stage":"operator-marked-stage",
  "currentMilliAmp":0,
  "shuntResistanceMicroOhms":10000,
  "shuntMilliVolt":0,
  "cellMilliVolt":3700,
  "cellSurfaceMilliC":null,
  "ambientMilliC":null,
  "ina228Status":3,
  "ina228PostReadStatus":3,
  "faults":[]
}
```

The numeric shunt value in this illustrative frame is not the firmware default or an approved part value. The device keeps the scale unset and refuses to start until a reviewed resistance is explicitly configured. The post-read status may still show CNVRF in the returned register word; reading the diagnostic register clears it afterward.

Normal frames also preserve `rawShuntRegister`, `rawVbusRegister`, `rawCellSurfaceRegister`, and `rawDieTemperatureRegister` as unsigned register words, plus the unmodified `ina228Status` DIAG_ALRT word and `shuntResistanceMicroOhms` scale used. A fault frame may set unavailable raw values to `null`, but it retains the device-generated run ID, sequence, monotonic timestamp, configured scale when available, status word when readable, and an explicit fault code.

The current firmware emits `utc:null`; the host capture path preserves each device JSON line unchanged rather than injecting a timestamp. Device time is monotonic elapsed microseconds, not calendar time. Raw current sign is preserved: positive is intended to mean discharge, but this must be proven against the approved fixture polarity. `cellMilliVolt` is an INA228 VBUS reading, not an independent cycler voltage result. Firmware cannot label a run `capacity-reference-complete`. Stage is an operator annotation; the ordered markers and terminal capture status prove only that those labels were received in order. Only the external capacity procedure and independent evidence review decide whether a valid capacity reading exists.

## Safe stop conditions

Stop logging and mark the run invalid for any INA228 conversion overflow/diagnostic fault, I²C exception, non-monotonic clock or sequence, current outside +/-2.5 A, shunt voltage outside +/-25 mV, missing/invalid temperature sample, harness reversal, sensor-board disconnect, overtemperature limit reached, or file/serial loss. Do not silently replace, clamp, fill, or interpolate faulted samples. The external cycler/protection owns cell cutoff; firmware failure must not control cell power.

## Verification before a physical prototype

- Bytecode-compile the pure, hardware-interface-isolated firmware module with pinned MicroPython `mpy-cross`; run a CPython fake-register/clock/serial simulator for conversion scales, rollover and faults.
- Run static wiring/schematic review and verify the selected carrier's actual shunt value and INA228 gain/range before any current-bearing test.
- Test all stop/fault cases and a disconnected sensor; output must preserve raw errors, fault flags, sequence and timestamp.
- Benchmark capture against a traceable lab instrument; log uncertainty and residuals.
- Two qualified reviewers sign the schematic/risk boundary and physical test fixture. Only then may a lab operator run an approved cell test.

## Rollout boundary

The host must inspect accepted raw capture, verify the external procedure and compute a capacity summary. Manual transfer of a measured capacity into the browser notebook is a separate explicit user action. No firmware command can settle Eco-Coins or call an application API. A future signed-device uplink, cell/pack installation, prediction service or collection workflow requires a new reviewed specification, device identity/key plan, board power/thermal safety review, calibrated data and firmware threat model.
