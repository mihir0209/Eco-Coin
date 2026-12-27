# No-cell Pico and sensor bring-up SOP

**Document ID:** ECOCOIN-HW-SOP-NOCELL-001
**Revision:** 0.1 draft
**Status:** **not approved for execution until the required reviewers sign the approval record**
**Scope:** no-cell, register-only electrical bring-up of the logger and sensor chain
**Out of scope:** cell connection, cycler connection, force-current testing, calibration approval, capacity testing, production integration, and settlement

This procedure is a controlled draft for review. It does not authorize wiring
or energizing a physical setup. The exact carrier and fixture schematics,
isolation design, instrument list, and safety review must be attached before
execution. If any precondition is unavailable, stop and record `BLOCKED`.

## 1. Required preconditions

Do not begin until all of these are present in the physical-evidence package:

- purchased carrier part number, revision, schematic, layout, BOM, and SHA-256;
- exact fixture/cycler terminal drawing and force-current schematic;
- reviewed isolation and ground-boundary analysis;
- selected shunt part, resistance, rating, Kelvin routing, and polarity plan;
- approved revision of this SOP and named operator;
- calibrated instruments with serial numbers, ranges, calibration certificate
  IDs, expiry dates, and traceability;
- independent hardware reviewer assignments;
- an approved method for proving the cell, charger, cycler, and external force
  source are disconnected;
- an evidence directory outside the repository for raw serial output,
  photographs, measurements, and signed records.

Before any action in this SOP, the exact isolation/ground-boundary analysis,
USB/host configuration, approved boundary test method, and applicable instrument
calibration certificates must be in the evidence package. Two independent
reviewers must then sign the no-cell pre-run authorization records for this SOP
revision and exact configuration. The no-cell run includes the authorized
boundary checks; this SOP does not authorize an unreviewed test method or choose
test values.

The procedure must be run with **no cell, no battery pack, no charger, no
cycler force terminals, and no external force source connected**. The absence
of a cell must be established physically by the approved disconnect method;
this text and a software response are not proof of disconnection.

## 2. Roles and stop authority

- **Operator:** performs the checklist, records raw observations, and stops on
  any unexpected condition.
- **Independent reviewer 1:** reviews the schematic, no-cell evidence, and
  diagnostic report.
- **Independent reviewer 2:** repeats or independently checks the electrical
  boundary and metrology evidence.
- **Safety owner / fixture owner:** owns the external force-current loop and
  may veto the procedure at any time.

Any operator may stop the work. A stop is not a failure of the operator; it is
the required fail-closed behavior.

## 3. Procedure

### 3.1 Freeze identity and evidence location

1. Create a new record ID, for example `NOCELL-YYYYMMDD-HHMM-<operator>`.
2. Record the SOP revision, logger source revision, firmware hash, carrier
   revision, fixture revision, shunt identity, and instrument IDs.
3. Create a new evidence directory outside the repository. Do not overwrite an
   earlier run. Record the directory path and later its SHA-256 manifest.
4. Photograph the assembled setup before power is applied, including all
   terminals, connectors, jumpers, labels, and the visible disconnected cell /
   cycler state.

### 3.2 De-energized inspection

1. Remove USB, sensor power, charger power, cycler power, and all cell leads.
2. Apply the approved lockout / disconnect method for the fixture and record
   its identifier.
3. Inspect for loose conductors, exposed energized terminals, reversed
   connectors, missing covers, damaged insulation, incorrect jumpers, or any
   unapproved instrument lead.
4. Compare the physical assembly to the approved carrier and fixture drawings.
   Stop if the revision, connector, terminal, or net identity is uncertain.
5. Follow the exact continuity/isolation method in the approved
   `isolation-boundary-analysis`, using only its specified instrument, ranges,
   limits, and qualified operator. Record raw readings, setup, instrument IDs,
   and observations as the `continuity-and-isolation-record` for this run. If
   the method does not cover the as-built setup or connected host topology,
   stop; do not proceed to sensor power or diagnostics.

### 3.3 No-cell boundary verification

1. Reconfirm the operator-observed `CELL_DISCONNECTED=true`,
   `CYCLER_DISCONNECTED=true`, and `FORCE_SOURCE_DISCONNECTED=true` states and
   retain the observations in the report.
2. Before attaching USB or a host, select the exact approved host-link
   configuration from the `host-usb-isolation-configuration` record. Identify
   the USB isolation device or approved isolated host supply, every shield and
   drain connection, and the host's protective-earth state. If no approved
   configuration explicitly covers USB CDC to the intended host and every
   instrument in the diagnostic configuration, stop; do not attach the host.
3. With that complete configuration installed, confirm the tested topology
   matches the reviewed boundary record. Verify that no USB shield,
   programmer, oscilloscope, bench supply, scope probe, or other instrument
   creates an unapproved conductive path between the sensor island and
   Pico/USB/host or force-current reference. Record the exact setup and raw
   readings. A disconnected-USB continuity check does not qualify the
   USB-connected diagnostic setup.
4. Do not perform an additional isolation or withstand test outside the
   approved method as part of this step. If
   the setup requires a new boundary test, stop and obtain a separately
   approved method and review before continuing.

### 3.4 Power only the approved no-cell electronics

1. Reconfirm the approved isolated host-link configuration and the physical
   no-cell / no-cycler state immediately before connection.
2. Apply only the approved isolated low-voltage supply to the logger/sensor
   electronics. Do not energize a cell-current path.
3. Observe for heat, smell, smoke, unexpected current, bus contention, or
   protection activation. Stop immediately for any abnormal behavior.
4. Confirm the logger source and firmware identity before sending a command.

### 3.5 Run register-only diagnostics

From the separate host capture environment, choose the approved serial port and
a new evidence directory outside the repository:

```powershell
$serialPort = 'COM4' # Replace with the serial port identified in the approved setup record.
$operatorId = 'OPERATOR-IDENTIFIER' # Use the approved operator identifier from the run record.
$recordId = 'NOCELL-RECORD-ID' # Use the newly created commissioning record ID.
$isolationConfigurationId = 'HOST-USB-CONFIG-ID' # Use the released host/USB isolation configuration ID.
$evidenceDirectory = Join-Path $env:LOCALAPPDATA 'EcoCoin\HardwareEvidence\NOCELL-RECORD-ID'
New-Item -ItemType Directory -Path $evidenceDirectory
py -3.12 device/lifecycle_monitor/diagnostic_probe.py --port $serialPort --baud 115200 --timeout-seconds 10 --wait-ready --confirm-cell-disconnected --operator-id $operatorId --record-id $recordId --isolation-configuration-id $isolationConfigurationId --output (Join-Path $evidenceDirectory 'no-cell-diagnostic.json') --serial-log (Join-Path $evidenceDirectory 'no-cell-diagnostic.serial.jsonl') --invocation-record (Join-Path $evidenceDirectory 'no-cell-diagnostic.invocation.json')
```

Retain the terminal transcript, raw serial capture, parsed report, and
invocation record. The invocation record captures only the operator's
command-line attestation and run linkage; it is not independent evidence of
physical cell absence or electrical isolation. The host validator must accept the report. The expected semantic
conditions are:

- schema is `ecocoin.lab-monitor-commissioning.v0.1`;
- the response is `register-diagnostics-only`;
- the INA228 and both TMP117 identities and expected register settings pass
  the shared validator;
- no fault is reported;
- `measurementProduced` is `false`;
- `cellConnectionVerified` is `false`;
- `isolationVerified` is `false` because software cannot prove it;
- `procedureApproved` is `false` until the signed review is complete.
- the invocation sidecar identifies the operator, commissioning record,
  approved host/USB isolation configuration, and device diagnostic `runId`;
- invocation events record failures before device readiness as well as returned
  diagnostic frames.

The false values are intentional. The invocation sidecar's
`cellDisconnectedAttestedByOperator=true` records only the operator's CLI flag;
it is not proof that a cell is absent. `physicalDisconnectionProof` and
`physicalIsolationProof` remain false and must not be edited to true.

### 3.6 Close out the run

1. Save the diagnostic JSON, raw serial log, direction-tagged invocation event
   record, terminal transcript, photographs,
   continuity/isolation record, and operator checklist.
2. De-energize the electronics and verify the no-cell / no-cycler state again.
3. Compute SHA-256 for each immutable artifact and record the values in the
   physical-evidence manifest.
4. Obtain two new, independent no-cell post-run reviews of the same immutable
   report and artifacts. A reviewer may mark the run `BLOCKED` even when the
   register diagnostics pass. These reviews do not replace the pre-run
   authorization or authorize a cell/cycler test.
5. Do not connect a cell or force source as part of this SOP. A later energized
   procedure requires a new approved document and a passed release gate.

## 4. Immediate stop conditions

Stop, de-energize, preserve the evidence, and mark the run `BLOCKED` for any of
the following:

- a cell, pack, charger, cycler, or force source is connected or its state is
  uncertain;
- the physical carrier or fixture differs from the reviewed revision;
- an unapproved conductive path or instrument connection is found;
- any register identity, address, configuration, status, or fault differs from
  the approved diagnostic expectation;
- a measurement frame is produced during diagnostics;
- the logger reports a startup, I²C, filesystem, or transport fault;
- unexpected heat, current, smell, smoke, arcing, damage, or protection action
  occurs;
- a calibration certificate is expired, missing, or does not cover the used
  range;
- an operator or reviewer cannot reproduce an observation from the raw record.

## 5. Required report contents

The completed report must identify the operator, the two pre-run authorization
records and two post-run review records, date/time and timezone, SOP revision,
source/firmware hashes, hardware revisions, instrument
IDs, disconnected-state evidence, every raw measurement, diagnostic JSON,
serial log, photographs, stop/pass decisions, and attachment SHA-256 values.
No completed report currently exists in this repository.
