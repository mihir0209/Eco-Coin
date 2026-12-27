# Hardware lifecycle EGM review record

**Revision:** 0.2 draft
**Review type:** provisional adversarial self-review of the lifecycle research, virtual bench, and physical-readiness package
**Disposition:** **physical commissioning BLOCKED; canonical EGM review NOT COMPLETED**
**Review date:** 2026-12-27
**Reviewer:** OpenCode implementation review (not independent)
**Independent zero-context reviewer:** not run; canonical EGM standards unavailable
**Independent hardware reviewers:** unassigned

This is a review record, not an independent EGM review or hardware approval. It was produced because the
repository's EGM pointer files resolve to `/data/home/elephant-goldfish-model/`,
which is unavailable in this Windows checkout. The referenced
`.agents/resources/document_standards/` and `.agents/skills/` contents could not
be loaded. This record therefore applies the repository's stated Elephant /
Goldfish intent and the evidence boundaries visible in the checkout, but it
must be re-reviewed against the canonical EGM standards when those standards
are supplied.

## 1. Elephant context retained

The following invariants are carried forward from the existing specifications,
tests, and evidence manifest:

1. The lifecycle workbench is local software evidence. It must not read or
   change production accounts, sessions, databases, balances, device sync, or
   settlement.
2. NASA RW9/RW10/RW11/RW12 reference research is separate from B0005/B0006/
   B0007/B0018 and from any future physical cell result.
3. The 80% threshold is experimental and is expressed as an observed
   reference-measurement occasion, not cycle life, EFC, elapsed time, or product
   lifetime.
4. Wokwi output is software-only virtual-device evidence. It does not prove
   cell absence, electrical isolation, calibration, measurement capacity,
   recycling, incentives, physical operation, or test approval.
5. The live logger's diagnostics command is register-only. A physical response
   must not be accepted as a measurement result or as proof of a physical
   boundary.
6. Physical gates remain blocked until the exact fixture/carrier package,
   reviewed procedure, no-cell evidence, traceable metrology, and independent
   approvals exist.

## 2. Zero-context hostile findings

| ID | Finding | Severity | Required disposition |
| --- | --- | --- | --- |
| EGM-HW-001 | The canonical EGM document standards and review skills are unavailable through the repository pointer files. | blocker | Supply the standards or mount them at the documented paths, then repeat this review. |
| EGM-HW-002 | `HARDWARE-LIFECYCLE-READINESS-REVIEW.md` is a conceptual boundary, not a force-current schematic. It does not specify terminals, returns, earth/chassis paths, protection, or an approved isolation implementation. | blocker | Add the purchased carrier and fixture drawings with revisions, hashes, BOM, and owner review. |
| EGM-HW-003 | The shunt is only a candidate; current scaling is disabled and no selected part, measured resistance, thermal rating, pulse rating, or uncertainty is supplied. | blocker | Submit the selected shunt data sheet, part/lot, Kelvin layout, rating analysis, resistance measurement, and approval. |
| EGM-HW-004 | No physical continuity, isolation, withstand, or unintended-ground-path record exists. A virtual shared ground cannot satisfy this gate. | blocker | Execute the approved no-cell electrical checks and retain instrument IDs, ranges, readings, uncertainty, and raw records. |
| EGM-HW-005 | No calibrated current, voltage, or temperature comparison exists. | blocker | Provide in-date calibration certificates and a completed comparison record whose limits come from an approved plan. |
| EGM-HW-006 | The no-cell diagnostic utility exists, but the physical procedure has no approved revision, operator record, raw serial log, photographs, or independent signoff. | blocker | Approve the SOP, execute it with no cell or force source connected, and archive the complete report package. |
| EGM-HW-007 | Review ownership and both independent hardware reviewers are unassigned. | blocker | Name reviewers who are independent of the implementation and record signed decisions. |
| EGM-HW-008 | The current virtual evidence could be misread as physical commissioning if its classification is separated from the report. | major | Keep the software-only classification, false physical flags, and physical-evidence manifest together; reject any claim that promotes virtual output to physical evidence. |
| EGM-HW-009 | The software route fence and production isolation tests do not establish isolation of a sensor island, carrier, cycler, cell, or host instrument. | major | Keep software and electrical isolation as separate gates with separate evidence. |
| EGM-HW-010 | The repository has a canonical intake schema but no supplied physical artifacts bound to it. | major | Stage real, immutable evidence files outside the repository; record each relative path, SHA-256, time, owner, and reviewer in `lifecycle-physical-evidence-manifest.json`. |
| EGM-HW-011 | A host-connected USB CDC diagnostic can create an isolation path not covered by an unpowered / USB-disconnected continuity check. | blocker | Approve and test the exact USB/host/isolation-device, shield, host-earth, and instrument configuration; record it in `host-usb-isolation-configuration`; repeat boundary tests in the connected configuration. |
| EGM-HW-012 | The operator CLI flag is not independent proof that the cell is disconnected. | major | Preserve it only as an operator command-line attestation linked to the diagnostic run; require separate physical checklist, photos, and independent review. |
| EGM-HW-013 | One manifest record may contain multiple files, each with its own revision and digest. | major | Represent every attachment separately as `{path, sha256, revision}` and hash-validate every staged file outside the repository. |
| EGM-HW-014 | Authorization and review occur at different times for both no-cell commissioning and any later energized test. | major | Keep distinct two-reviewer no-cell pre-run, no-cell post-run, cell/cycler pre-run, and cell/cycler post-run records; require the no-cell post-run review before metrology and a new cell-test authorization. |
| EGM-HW-015 | Non-finite diagnostic timeouts could make the host wait without bound. | major | Reject non-finite and non-positive timeouts before opening a serial port. |

## 3. Threat model and fail-closed sentinels

| Threat | Unsafe outcome | Sentinel required before a gate can advance |
| --- | --- | --- |
| Wrong carrier revision or pinout | Sensor or force wiring is energized contrary to the review | Carrier schematic/layout revision and hash match the purchased hardware; visual and continuity inspection recorded. |
| Hidden conductive path across the boundary | USB, scope, programmer, supply, shield, or chassis defeats the intended isolation | Approved isolation analysis plus measured continuity/isolation record using an approved method. |
| Wrong shunt polarity or value | Current sign, scaling, dissipation, or fault behavior is wrong | Selected part and Kelvin routing approved; polarity and resistance independently checked before any cell connection. |
| Cell or cycler accidentally connected during bring-up | Uncontrolled energy or an invalid no-cell claim | Physical disconnect checklist, photos, terminal state, and operator/reviewer attestations. |
| Logger starts measuring before commissioning is approved | Unreviewed data is treated as a test result | Diagnostics-only command; no measurement frame; current scaling remains disabled until the approved configuration exists. |
| Stale firmware or stale report | Evidence cannot be reproduced or bound to the tested source | Firmware, source, report, fixture, and instrument hashes/identities are recorded in the package. |
| Synthetic or virtual result promoted to physical result | Unsupported safety, capacity, calibration, or approval claim | Manifest status remains blocked and `physicalClaimsAllowed` remains false until all required artifacts exist. |

## 4. Review verdict

### Existing software evidence

The recorded local research workbench, NASA artifact checks, host logger checks,
MicroPython compilation, Wokwi logger integration, route fence, and
browser/production regressions passed within their existing software/virtual
scope. This record does not issue a new EGM `READY` verdict because the
canonical review standards and an independent reviewer are unavailable.

### Physical scope

**BLOCKED.** No cell, cycler, fixture, carrier, selected shunt, calibrated
instrument record, no-cell physical report, or independent approval is present.
No one may connect a cell or external force source using this repository as the
sole authorization.

## 5. Resolution order

1. Supply or restore the canonical EGM standards and repeat the review.
2. Supply the exact carrier and fixture package, select the shunt, and complete
   the schematic, protection, USB/host, and isolation-boundary review.
3. Approve the boundary-check method and provide in-date certificates for all
   instruments it and the no-cell run will use.
4. Approve the exact no-cell SOP revision and setup; obtain two independent
   no-cell pre-run authorizations before the run.
5. Execute the no-cell bring-up and the SOP's approved boundary checks with no
   cell or force source connected; archive the raw continuity/isolation data
   and complete report.
6. Obtain two independent no-cell post-run reviews of that exact report and
   boundary evidence.
7. Execute traceable current, voltage, and temperature comparisons under an
   approved plan with calibrated references.
8. Prepare the separately controlled energized-test procedure and obtain two
   new independent cell/cycler pre-run authorizations.
9. Only under that separate authorization may a cell/cycler test be run; obtain
   two new post-run reviews of its completed evidence.

## 6. Drift controls

- Any change to the carrier, shunt, isolator, supply, firmware, diagnostic
  schema, fixture, instrument, or procedure creates a new review input.
- A changed attachment must receive a new SHA-256 and must not overwrite the
  prior evidence record.
- The physical-evidence manifest is intentionally blocked and machine-checked;
  adding a filename without a real artifact, hash, and reviewer does not advance
  a gate.
- The virtual bench and NASA reference artifacts must remain labeled as
  software/research evidence in every report that cites them.
