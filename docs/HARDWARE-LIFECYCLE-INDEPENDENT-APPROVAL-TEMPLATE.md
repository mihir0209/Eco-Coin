# Independent hardware approval record template

**Status:** template only; no reviewer approval has been supplied
**Purpose:** record separate independent authorization and review decisions for no-cell bring-up and any later cell/cycler test

Each reviewer must review the same immutable evidence package and record a
separate decision. A reviewer cannot approve from the virtual bench report or a
software test alone.

## Reviewer identity

| Field | Reviewer 1 | Reviewer 2 |
| --- | --- | --- |
| Name |  |  |
| Organization / role |  |  |
| Independence from implementation |  |  |
| Relevant hardware / safety competence |  |  |
| Date/time and timezone |  |  |
| Signed-record reference |  |  |

## Phase A — no-cell pre-run authorization

Complete this phase after carrier, fixture, isolation, and shunt reviews, and
before the no-cell SOP is executed. Do not require or claim a completed
no-cell report at this phase.

| Artifact | SHA-256 | Revision / date | Reviewer 1 initials | Reviewer 2 initials |
| --- | --- | --- | --- | --- |
| Carrier schematic and layout |  |  |  |  |
| Fixture force-current schematic |  |  |  |  |
| Isolation boundary analysis |  |  |  |  |
| Shunt selection and rating |  |  |  |  |
| Approved no-cell SOP |  |  |  |  |
| Current calibration certificates and approved ranges |  |  |  |  |
| Voltage calibration certificates and approved ranges |  |  |  |  |
| Temperature calibration certificates and approved ranges |  |  |  |  |
| Continuity / isolation instrument calibration certificates, where applicable |  |  |  |  |
| Continuity / isolation record |  |  |  |  |

### No-cell pre-run review questions

For each reviewer, answer `yes`, `no`, or `not applicable` and explain every
`no` or `not applicable`:

- Does the physical assembly match the submitted carrier and fixture drawings?
- Is the force-current loop complete, bounded, protected, and owner-approved?
- Is the isolation boundary explicit, testable, and free of unintended paths?
- Is the shunt selected, rated, measured, and correctly routed?
- Does the no-cell report prove only the claimed register diagnostics?
- Are all raw files immutable, hashed, and reproducible?
- Are there any unresolved safety, polarity, thermal, grounding, or evidence
  gaps?
- Does this authorization explicitly apply only to the no-cell procedure and
  exact host/USB/instrument configuration listed here?

### No-cell pre-run decision

| Reviewer | Decision (`approve`, `approve-with-conditions`, or `block`) | Conditions / blockers |
| --- | --- | --- |
| Reviewer 1 |  |  |
| Reviewer 2 |  |  |

The no-cell pre-run gate remains `BLOCKED` unless both reviewers independently
authorize the same immutable package and all conditions are closed. This
authorization applies only to the no-cell SOP and exact setup listed.

## Phase B — no-cell post-run evidence review

Complete a new signed record after the authorized no-cell run. Review raw logger
data, the diagnostic report, electrical boundary observations, deviations,
alarms, and all artifact hashes. Identify the completed no-cell report by
SHA-256; pre-run authorization cannot stand in for this review.

| Artifact | SHA-256 | Revision / date | Reviewer 1 initials | Reviewer 2 initials |
| --- | --- | --- | --- | --- |
| Approved no-cell SOP revision |  |  |  |  |
| Completed no-cell commissioning report |  |  |  |  |
| Raw logger capture and diagnostics |  |  |  |  |
| Continuity / isolation observations |  |  |  |  |
| Deviations / alarms / stop records |  |  |  |  |

| Reviewer | No-cell post-run decision (`accept`, `accept-with-conditions`, or `block`) | Conditions / blockers | Signed-record reference |
| --- | --- | --- | --- |
| Reviewer 1 |  |  |  |
| Reviewer 2 |  |  |  |

The no-cell post-run gate remains `BLOCKED` unless both reviewers independently
review the same completed-run evidence. This review does not authorize any cell
connection, external force source, or energized cycler test.

## Phase C — separate cell/cycler pre-run authorization

Only after no-cell post-run review and traceable current, voltage, and
temperature comparisons are complete, prepare a new package for any proposed
cell/cycler test. Both reviewers must inspect the exact proposed procedure,
fixture, protection limits, stop conditions, and external force-source
configuration and create new signed records. The no-cell authorization cannot
be reused.

| Artifact | SHA-256 | Revision / date | Reviewer 1 initials | Reviewer 2 initials |
| --- | --- | --- | --- | --- |
| Approved energized test procedure |  |  |  |  |
| Fixture and force-current configuration |  |  |  |  |
| Current / voltage / temperature comparison records |  |  |  |  |
| Protection and stop-limit review |  |  |  |  |

| Reviewer | Cell/cycler pre-run decision (`authorize`, `authorize-with-conditions`, or `block`) | Conditions / blockers | Signed-record reference |
| --- | --- | --- | --- |
| Reviewer 1 |  |  |  |
| Reviewer 2 |  |  |  |

## Phase D — cell/cycler post-run review

After a separately authorized run, both reviewers create new signed reviews of
the completed test and its raw output. Identify the run record by SHA-256.
Neither pre-run authorization nor the no-cell post-run review substitutes for
this phase.

| Artifact | SHA-256 | Revision / date | Reviewer 1 initials | Reviewer 2 initials |
| --- | --- | --- | --- | --- |
| Approved fixture/cycler procedure revision |  |  |  |  |
| Completed fixture/cycler test record |  |  |  |  |
| Raw cycler and instrument output |  |  |  |  |
| Raw logger capture and diagnostics |  |  |  |  |
| Deviations / alarms / stop records |  |  |  |  |

| Reviewer | Cell/cycler post-run decision (`accept`, `accept-with-conditions`, or `block`) | Conditions / blockers | Signed-record reference |
| --- | --- | --- | --- |
| Reviewer 1 |  |  |  |
| Reviewer 2 |  |  |  |

All four phases remain blocked until their specific evidence and signatures
exist. No phase authorizes production use or turns software-only research into
physical evidence.
