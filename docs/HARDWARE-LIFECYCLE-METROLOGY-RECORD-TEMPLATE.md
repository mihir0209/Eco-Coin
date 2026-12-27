# Hardware lifecycle metrology record template

**Status:** template only; contains no measurements and is not calibration evidence
**Applies to:** current, voltage, and temperature comparison gates

Complete one controlled record per comparison campaign. The approved hardware
review must define the ranges, target points, acceptance limits, test order,
uncertainty method, and environmental conditions before a result can be marked
passed. This template intentionally does not invent tolerances.

## Record identity

| Field | Entry |
| --- | --- |
| Record ID |  |
| Date/time and timezone |  |
| Operator |  |
| Independent reviewer |  |
| Procedure ID and revision |  |
| Logger source revision / SHA-256 |  |
| Logger firmware / composite UF2 SHA-256 |  |
| Carrier part and revision |  |
| Fixture part and revision |  |
| Shunt part, lot, and approved resistance |  |
| Ambient temperature / humidity |  |
| Evidence directory |  |

## Instrument and traceability register

| Quantity | Instrument model | Serial number | Range / resolution | Calibration certificate | Calibrated through | Traceability / uncertainty |
| --- | --- | --- | --- | --- | --- | --- |
| Current |  |  |  |  |  |  |
| Voltage |  |  |  |  |  |  |
| Temperature |  |  |  |  |  |  |
| Continuity / isolation, if used |  |  |  |  |  |  |

Attach the original certificates. Record certificate SHA-256 values in the
physical-evidence manifest; an instrument model alone is insufficient.

## Comparison data

Use the approved test points and units. Do not backfill missing readings.

| Quantity | Point ID | Reference setpoint | Reference reading | Logger raw value | Logger converted value | Difference | Combined uncertainty | Approved limit | Pass/fail | Raw attachment |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| Current |  |  |  |  |  |  |  |  |  |  |
| Voltage |  |  |  |  |  |  |  |  |  |  |
| Temperature |  |  |  |  |  |  |  |  |  |  |

## Required analysis

- State the reference instrument and why it is traceable for the tested range.
- State how logger raw registers were converted and which shunt resistance was
  used.
- Include repeatability, reference uncertainty, logger uncertainty, shunt
  uncertainty, resolution, and any environmental contribution.
- Explain every outlier and retain the raw data rather than deleting it.
- State whether the approved limit was defined before the readings were taken.
- Identify any range, polarity, thermal, overload, or saturation condition that
  was not exercised.

## Disposition and signatures

| Decision | Name | Role | Date/time | Signature or signed-record reference |
| --- | --- | --- | --- | --- |
| Operator attestation |  |  |  |  |
| Independent review 1 |  |  |  |  |
| Independent review 2 |  |  |  |  |
| Hardware owner disposition |  |  |  |  |

Until every required field and attachment is complete, the record disposition
is `BLOCKED` and it cannot unlock a physical gate.
