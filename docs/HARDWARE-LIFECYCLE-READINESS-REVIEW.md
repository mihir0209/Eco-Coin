# Hardware lifecycle logger readiness review packet

**Revision:** 0.1, software-only draft  
**Disposition:** not approved for cell connection  
**Review owner:** unassigned  
**Independent reviewer 1:** unassigned  
**Independent reviewer 2:** unassigned  
**Purchased board/carrier revision:** not supplied  
**Calibration equipment IDs:** not supplied

**This revision remains a blocked engineering packet.** The no-cell sequence
below is not an approved procedure. Use the separately versioned
[`HARDWARE-LIFECYCLE-NO-CELL-COMMISSIONING-SOP.md`](HARDWARE-LIFECYCLE-NO-CELL-COMMISSIONING-SOP.md)
only after it has been approved and the preconditions in that SOP are met. No
cell or external force-current source is authorized by this packet.

The zero-context review disposition and findings are recorded in
[`HARDWARE-LIFECYCLE-EGM-REVIEW.md`](HARDWARE-LIFECYCLE-EGM-REVIEW.md).
Canonical EGM review standards remain unavailable in this checkout, so that
review is explicitly provisional and must be repeated against the supplied
standards.

This packet is the actionable handoff for schematic review and bench qualification. It records engineering intent and test criteria; it is not a wiring authorization, electrical safety approval, or evidence that a physical test has occurred.

## 1. Proposed system boundary

```text
EXTERNAL FORCE-CURRENT LOOP: NOT SPECIFIED IN THIS PACKET
  Copy the exact cycler + fixture + cell + shunt force wiring from
  the selected fixture owner's reviewed terminal drawing before use.
  No force terminal, return, earth reference, or current direction
  is authorized by this conceptual packet.

PROPOSED SENSING BOUNDARY (carrier wiring still TBD):
  Kelvin shunt sense pair ---> INA228 IN+ / IN− (polarity to be proven)
  cell-positive VBUS sense -> INA228 VBUS (exact carrier path TBD)
  sensor-side reference ----> INA228 GND / TMP117 GND / isolated DC/DC return
                                 |
                       FLOATING SENSOR ISLAND
                     INA228 + TMP117 sensors
                                 |
                        I²C digital isolator
                                 |
                  PICO-SIDE USB island: Pico 2
                   GP20/GP21, USB CDC to host
```

This is a conceptual signal boundary only, not a force-current schematic. The full cell/cycler/shunt current loop, cell-negative return, earth/chassis references, and measurement-instrument connections remain unresolved until the exact external fixture and carrier schematics are supplied. Do not wire from this drawing. The sensor island must not connect to a PC ground through the carrier, scope, programmer, shield, power supply, or another instrument unless the complete reviewed isolation design explicitly permits that path. Use an isolation-rated differential probe or an approved isolated measurement setup for cross-boundary validation.

## 2. Net-by-net schematic review checklist

| Net / item | Proposed connection | Required evidence before approval |
| --- | --- | --- |
| External force-current terminals | **Unspecified.** Fixture owner must document the complete cycler, cell, shunt, return and protection loop | Exact cycler and carrier drawings; owner-approved force wiring and fault analysis; no wiring from this packet |
| `INA228_IN+/IN−` | Proposed differential Kelvin sensing across the selected shunt; terminal polarity and positive-discharge sign are not approved | Exact carrier schematic/layout and four-wire routing; isolated current-source polarity check before any cell fixture |
| Sensor-side reference | INA228 GND, TMP117 GND and isolated-supply return are intended to share the sensor island; connection to cell/cycler return is TBD | Full schematic plus cycler earth/chassis analysis; confirm no unintended path to Pico/USB/host or external instruments |
| `CELL_POS_SENSE` | Proposed INA228 VBUS sense from cell-positive through the exact selected-carrier path | Carrier schematic/pinout; confirm absolute/transient limits and approved sensor-side reference |
| `SENSOR_3V3_FLOAT` | Isolated DC/DC output powers INA228/TMP117 and sensor-side pull-ups | Part number, working voltage, reinforced/basic insulation classification, creepage/clearance, capacitance and fault ratings |
| `ISO_SDA_SENSOR` / `ISO_SCL_SENSOR` | Sensor side of ISO1540 (or reviewed equivalent) | Pin-1 orientation, channel topology, per-side pull-ups, decoupling and default bus state |
| `PICO_SDA` / `PICO_SCL` | Pico 2 GP20/GP21 to isolator Pico side | Pico board revision pin map, pull-ups only on this side, no direct sensor-bus tie |
| `USB_GND` | Pico USB/logger return only | Continuity evidence showing no conductive path to any sensor-side or force-current return |
| INA228 `A1/A0` | Firmware expects A1=GND and A0=VS -> address `0x41` | Carrier strap/pad state checked against exact schematic; scanner log on no-cell bench |
| Cell TMP117 `ADD0` | Firmware expects ADD0=GND -> address `0x48` | Package/board strap checked; device ID `0x0117` read on sensor bus |
| Optional ambient TMP117 | Firmware permits address `0x49` | Independent ADD0 strap, sensor placement and same isolation boundary documented |
| Shunt element | Candidate 10 mΩ, 4-terminal, 1 W | Exact vendor, part, tolerance, TCR, pulse curve, mounting, terminal current and temperature-rise review |
| Protection and harness | External fixture owns cell cutoff; logger does not switch cell current | Fuse/current interruption and fault current calculations belong to fixture owner; connector keying and strain relief drawing |

**Mandatory drawing annotations:** isolation barrier boundary, board-side and sensor-side ground symbols, creepage/clearance dimensions, isolated power source, working-voltage category, external test equipment, shunt sense polarity, VBUS wiring, all address pins, connector pin numbers, and explicit “no conductive connection” notes.

## 3. Provisional BOM record

| Ref | Candidate | Status / acceptance evidence |
| --- | --- | --- |
| MCU | Raspberry Pi Pico 2 | Candidate; verify board revision, RP2350 MicroPython v1.29.0 image, USB CDC and GP20/GP21 mapping |
| Current monitor | INA228 bare carrier or TI INA228EVM SENS063 | Not selected. Confirm revision, fitted components, USB bridge/ground paths, shunt population and VBUS routing |
| Shunt | 10 mΩ, four-terminal, nominal 1 W | Not selected; do not order against value alone. Need TCR, pulse rating, footprint and fault analysis |
| Surface sensor | TMP117 carrier/package, ADD0=GND | Candidate; verify sensor/adhesive/insulation and mounting point |
| Digital isolation | ISO1540 or reviewed equivalent | Candidate; final part and isolation side assignment not approved |
| Isolated sensor supply | Isolated DC/DC plus local filtering | Not selected; insulation, working voltage and transient limits not reviewed |
| Protection/harness | Connector, keyed harness, fuse, strain relief | Not selected; fixture-owned fault interruption and ratings required |
| External instruments | Traceable current source/DMM, temperature reference, approved cycler | Not present; IDs and calibration certificates required |

## 4. Register and data-path assumptions to verify

- INA228 device ID register `0x3F` reads `0x2281` on the reference revision; firmware checks the upper 12-bit die ID `0x228`.
- INA228 CONFIG register `0x00` must read reset value `0x0000`: ADCRANGE=0, temperature compensation off.
- Firmware writes and reads back ADC_CONFIG `0x7B68` before each sample: triggered bus+shunt+temperature, default conversion-time fields (1052 µs each), default averaging. Confirm datasheet bit fields for the purchased silicon and verify an observed conversion-ready flag in the test setup.
- Writing ADC_CONFIG for a triggered conversion clears CNVRF. The logger polls DIAG_ALRT register `0x0B` until CNVRF is set and records that ready status as `ina228Status`. It then reads measurement registers and reads DIAG_ALRT a second time; that later word is recorded separately as `ina228PostReadStatus` and checked for trim-memory and diagnostic faults. The returned second word may still include CNVRF; the read clears that flag after the word is returned, and the second word is not used as the conversion-ready evidence. This second read does not establish a coherent snapshot across all channels; timing/skew and any alert behavior must be verified against the purchased silicon and actual measurement use. ADC_CONFIG mismatch, conversion timeout or either diagnostic fault invalidates the frame.
- VSHUNT, VBUS, TMP117 cell temperature and die temperature raw register words are retained. VBUS is cell voltage relative to INA228 sensor-side GND and does not establish the external cycler's voltage measurement or capacity result.
- TMP117 surface temperature is a fixture mounting-point reading. It is not cell-core temperature and is not a safety cutoff.

## 5. No-cell commissioning sequence

**Disposition: blocked draft; do not execute from this section.** The steps
below are retained as engineering intent only. The controlled, reviewable draft
SOP is [`HARDWARE-LIFECYCLE-NO-CELL-COMMISSIONING-SOP.md`](HARDWARE-LIFECYCLE-NO-CELL-COMMISSIONING-SOP.md).

1. Two reviewers mark up the exact carrier and full system schematic, including isolated supply, USB path, connector and externally powered instruments. No cell is present.
2. With no sensor carrier attached, boot the Pico and confirm USB CDC serial. Record the exact firmware source revision and hashes of the deployed `.mpy` files; this logger does not emit a firmware-version banner. Send nothing to production accounts or network services.
3. Attach the reviewed sensor subsystem only through its approved isolated interface; do not wire a sensor-side I²C carrier directly to Pico GPIO. Confirm sensor-side supply voltage/current, Pico-side supply, and absence of a conductive ground tie with approved methods.
4. Only after the SOP is approved and its no-cell physical preconditions are independently verified, run the host `diagnostic_probe.py` with `COMMAND DIAGNOSTICS_ONLY`. Preserve both the parsed JSON report and direction-tagged raw serial transcript. The report cannot establish cell disconnection or isolation; prove those separately with the reviewed fixture design and approved instruments. Any mismatch stops the test. The fixed 50–250 ms cadence target in this packet is proposed only; do not enforce it as a capture pass condition until the fixture owner approves it.
5. Inject disconnected INA228, disconnected cell TMP117, invalid ID, stuck conversion-ready, a diagnostic fault appearing during the second status read, malformed stage command, and USB disconnect. Each failure must preserve a fault record or incomplete raw sidecar and stop; it must never synthesize a valid measured frame.
6. Use known isolated low-voltage simulator inputs only if the carrier documentation explicitly allows them. Do not infer high-side/VBUS safety from an I²C-only check.

No-cell commissioning pass record:

| Item | Value / attachment | Reviewer |
| --- | --- | --- |
| Pico board/revision + UF2 SHA-256 | Pending | Pending |
| Firmware source revision + mpy hashes | Pending | Pending |
| Carrier vendor/part/revision + schematic | Pending | Pending |
| Isolated supply part + datasheet | Pending | Pending |
| USB/sensor-side ground-isolation result and method | Pending | Pending |
| INA228 address/ID/CONFIG/status raw capture | Pending | Pending |
| TMP117 address/ID/raw reading | Pending | Pending |
| Fault-injection raw captures | Pending | Pending |
| Reviewer signatures/date | Pending | Pending |

## 6. Proposed metrology plan (not yet performed)

### Equipment and setup

- Calibrated four-wire current source or current fixture capable of both polarities; current-reference accuracy and calibration interval recorded.
- Traceable DMM for cell-terminal and VBUS-reference comparison; calibrated temperature chamber/block plus traceable reference probe.
- Sensor carrier mounted in the final mechanical orientation with the proposed harness and cable length; log actual sensor and shunt temperatures.
- Use independent hardware current interruption. Pico firmware is a passive logger and cannot control charger cutoff.
- Record instrument IDs, calibration certificates/expiry, fixture ID, wiring photos, schematic revision, raw JSONL and `.serial` capture hashes, ambient conditions, operator, reviewer and every setup change.

### Current/voltage matrix

At each of the proposed fixture temperatures below, run zero and both polarities at **0, ±0.5, ±1.0, ±1.5 and ±2.0 A**. Use at least 10 stable readings after thermal settling per point and three independent disconnect/reconnect repetitions. At each point record reference current, reference voltage, raw VSHUNT/VBUS/status, scaled current/voltage, shunt temperature, supply rails, measurement interval and observed uncertainty. If the fixture cannot safely or accurately cover this full matrix, document the approved reduced matrix and its limits before the run. The proposed 50–250 ms cadence criterion is intentionally not enforced by the capture gate until fixture-owner approval; any changed approved interval must be recorded with the results.

### Temperature matrix

Use three controlled fixture temperatures: **0 °C, 25 °C, 50 °C** proposed. At each point record reference probe temperature and TMP117 reading after at least 10 minutes of equilibrium, with five readings at one-second spacing. These are a provisional characterization range, not a guaranteed cell operating envelope.

### Provisional review targets (must be approved by fixture owner)

- Current indication: absolute error no more than the greater of **10 mA or 1.0% of reading** over the matrix, with positive/negative polarity correct. This is a proposed logger acceptance target, not a calibration certificate or metrology claim.
- Voltage indication: absolute error no more than **10 mV** over the actual cell-terminal range. Confirm reference points match the sensor-side VBUS measurement and external DMM connection.
- Surface temperature indication: absolute error no more than **1.0 °C** against the reference probe at the documented sensor mounting location after equilibrium.
- Repeatability: standard deviation no more than **5 mA**, **2 mV**, **0.3 °C** at stable mid-range points; report every point even if a target fails.
- Sample cadence: 100 ms nominal, no unexplained sequence gaps, monotonic delta between **50 and 250 ms** during the bench test; any >1 s device gap must fault-stop.
- Any instrument uncertainty larger than a target makes that target unassessable, not passed. No rounding/clamping or hidden correction is allowed; retain raw words and report signed residuals.

These are proposed targets for review. A qualified metrology/fixture owner must approve or replace them with justified limits before collecting results.

### Results table (blank until physical tests)

| Point | Reference | Mean logger | Mean signed error | Max absolute error | Repeatability SD | Instrument uncertainty | Pass / fail / unassessable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 0 A, 25 °C | Pending | Pending | Pending | Pending | Pending | Pending | Pending |
| +0.5 A, 25 °C | Pending | Pending | Pending | Pending | Pending | Pending | Pending |
| −0.5 A, 25 °C | Pending | Pending | Pending | Pending | Pending | Pending | Pending |
| +1.0 A, 25 °C | Pending | Pending | Pending | Pending | Pending | Pending | Pending |
| −1.0 A, 25 °C | Pending | Pending | Pending | Pending | Pending | Pending | Pending |
| +1.5 A, 25 °C | Pending | Pending | Pending | Pending | Pending | Pending | Pending |
| −1.5 A, 25 °C | Pending | Pending | Pending | Pending | Pending | Pending | Pending |
| +2.0 A, 25 °C | Pending | Pending | Pending | Pending | Pending | Pending | Pending |
| −2.0 A, 25 °C | Pending | Pending | Pending | Pending | Pending | Pending | Pending |
| TMP117 surface at 0 °C | Pending | Pending | Pending | Pending | Pending | Pending | Pending |
| TMP117 surface at 25 °C | Pending | Pending | Pending | Pending | Pending | Pending | Pending |
| TMP117 surface at 50 °C | Pending | Pending | Pending | Pending | Pending | Pending | Pending |

## 7. First approved capacity test gate

Only after schematic and no-cell gates pass: fixture owner identifies the exact cell chemistry/format/condition and approved containment, external cycler program and cutoffs, charge/discharge procedure revision, rest periods, ambient limits, sample identity and independent abort procedure. The monitor logs stage annotations and raw registers; the external cycler remains the measurement/control authority. A physical run must be stopped for any logger fault, missing/stale frame, external instrument alarm, unexpected voltage/current/temperature, harness movement, or uncertainty about polarity/ground isolation.

Accepted capture review must verify a single run ID, contiguous sequence, monotonic cadence, healthy raw status, expected operator stages, no errors, complete raw sidecar, external cycler log, instrument IDs, procedure revision, fixture/cell IDs, and independent reviewer sign-off. Manual notebook entry remains a separate operator action and does not make the reading verified.

## 8. Required approvals

| Approval | Name / qualification | Date | Schematic revision / evidence |
| --- | --- | --- | --- |
| Electrical/isolation reviewer 1 | Pending | Pending | Pending |
| Electrical/isolation reviewer 2 | Pending | Pending | Pending |
| Metrology/fixture owner | Pending | Pending | Pending |
| Cell-test operator | Pending | Pending | Pending |

No approval may be inferred from passing host tests or this draft.

Use the controlled two-reviewer record in
[`HARDWARE-LIFECYCLE-INDEPENDENT-APPROVAL-TEMPLATE.md`](HARDWARE-LIFECYCLE-INDEPENDENT-APPROVAL-TEMPLATE.md).
The record must cite the same immutable, hashed evidence package for both
reviewers. The physical evidence intake and current blocked gate state are in
[`HARDWARE-LIFECYCLE-PHYSICAL-EVIDENCE-INTAKE.md`](HARDWARE-LIFECYCLE-PHYSICAL-EVIDENCE-INTAKE.md).
