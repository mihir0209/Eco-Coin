# Physical hardware evidence intake

| Field | Value |
| --- | --- |
| Status | Blocked intake template. |
| Canonical manifest | [`lifecycle-physical-evidence-manifest.json`](lifecycle-physical-evidence-manifest.json) |
| Release state | `physicalClaimsAllowed=false` |

This document tells the hardware owner exactly what must be supplied before
physical commissioning can advance. The repository currently contains none of
the required physical artifacts. The manifest is deliberately populated with
`missing` entries whose `artifacts` arrays are empty and whose `recordedAt` and
`owner` fields are null. No artifact hashes exist yet; this state records a
blocked gate, not a placeholder approval.

## Submission rules

1. Submit immutable files through the project’s approved evidence channel. Do
   not put private calibration certificates, serial numbers, or photographs in
   a public repository unless the project owner explicitly approves it.
2. Every file must be staged in the approved evidence directory outside the
   repository. Record its relative path in the tracked manifest and keep the
   absolute evidence-directory path private and outside the repository. Include
   a SHA-256, recorded UTC timestamp, owner, and revision.
3. A drawing revision, instrument ID, firmware hash, or procedure change creates
   a new evidence record. Do not replace a prior artifact in place.
4. A screenshot or verbal attestation is not a substitute for the source
   schematic, raw meter output, calibration certificate, or signed review.
5. The virtual bench report and NASA reference artifacts must not be attached as
   physical evidence. They remain software/research evidence only.
6. Every accepted non-reviewer record must include a signed
   `record-acceptance.json` and detached Ed25519 signature whose exact bytes
   verify against an authorized reviewer in the externally provisioned trust
   registry. Accepted phase-reviewer records instead require their phase-specific
   signed `approval-decision.json`, detached Ed25519 signature, and shared
   approval-package index; the validator checks these against the gate’s exact
   prerequisite closure. Configure the validator with the registry path; its
   independently approved SHA-256 is pinned in
   `docs/lifecycle-physical-trust-policy.json`. Store the registry outside both
   the checkout and evidence root. A manifest status or matching artifact hash
   alone does not establish reviewer acceptance.

For a future manifest with submitted/accepted files, invoke
`node scripts/validate-lifecycle-physical-evidence.js --evidence-root
<absolute-evidence-root> --trusted-reviewer-registry <absolute-registry-file>
`. The expected registry SHA-256 is loaded from
`docs/lifecycle-physical-trust-policy.json`, never from a caller argument or the
untrusted evidence package. Registry path may instead be set with
`ECOCOIN_TRUSTED_REVIEWER_REGISTRY_PATH`.

## Required intake items

| Manifest ID | Required submission | Unlocks |
| --- | --- | --- |
| `carrier-schematic-and-layout` | Purchased carrier schematic, PCB/layout revision, BOM, part/lot identity, and photos tied to the revision | Carrier schematic review |
| `fixture-force-current-schematic` | Complete cycler, fixture, cell, shunt, return, protection, earth/chassis, and terminal drawing | Fixture and force-loop review |
| `isolation-boundary-analysis` | Approved isolation topology, creepage/clearance, supply/isolator data, unintended-path analysis, and test method | Isolation and ground-boundary review |
| `host-usb-isolation-configuration` | Exact diagnostic host/USB CDC topology; evidence USB VBUS is physically blocked or isolated from the logger/sensor supply; isolation device, shield/earth treatment, connected instruments, wiring diagram, and boundary test evidence for the full connected configuration | Isolation and ground-boundary review |
| `no-cell-boundary-qualification-record` | Completed pre-run qualification of the exact as-built isolation boundary and connected host/USB/instrument topology using the approved method and calibrated instruments; raw readings, instrument IDs/ranges, limits, UTC time, operator, revisions, and hashes | Isolation and ground-boundary review; required before Phase A authorization |
| `no-cell-approved-supply-configuration` | Hash-pinned isolated logger/sensor supply setup covered by Phase A, with supply/isolation identity, voltage/current limits, expected startup range, monitoring method, stop thresholds, and configuration revision; explicitly states USB VBUS is blocked/isolated and is not a supply source | Independent no-cell pre-run authorization |
| `shunt-selection-and-rating` | Exact shunt part/lot, resistance and measurement uncertainty, Kelvin routing, polarity, power/pulse/fault ratings, and signoff. If absent, signed/hash-pinned no-shunt disposition | Carrier and current-path review |
| `approved-no-cell-commissioning-sop` | Signed revision with named qualified operator and safety/fixture-owner signed approval or non-applicability disposition, including UTC time, package hash, and signed-record reference | No-cell execution |
| `no-cell-commissioning-report` | Operator report with run disposition, raw serial log, terminal transcript, diagnostic JSON, invocation sidecar, photos, checklist, artifact index and hashes | No-cell bring-up and post-run review |
| `no-cell-operator-invocation-attestation` | Direction-tagged command record bound to the logger response run ID; it records only an operator invocation and does not prove disconnection | No-cell report completeness |
| `continuity-and-isolation-record` | Run-specific, raw continuity/isolation observations tied to the exact as-run configuration, UTC time, method, instruments and ranges, operator, deviations, and hashes | No-cell run and post-run review; it cannot satisfy pre-run qualification |
| `calibration-certificates` | In-date certificates and traceability for every current, voltage, temperature, continuity, and isolation instrument used | Metrology gate |
| `current-comparison-record` | Completed comparison against a traceable reference over the approved range and uncertainty budget | Current measurement gate |
| `voltage-comparison-record` | Completed voltage comparison against a traceable reference over the approved range and uncertainty budget | Voltage measurement gate |
| `temperature-comparison-record` | Completed temperature comparison with sensor placement, equilibration, reference, uncertainty, and limits | Temperature measurement gate |
| `approved-energized-test-procedure` | Separately controlled, signed cell/cycler procedure with exact fixture, force-source, protection limits, and stop criteria | Cell/cycler pre-run authorization |
| `approved-fixture-and-external-cycler-test-record` | A separately approved energized fixture/cycler record; not part of no-cell bring-up | Cell/cycler gate |
| `independent-reviewer-1-no-cell-pre-run-authorization` | Signed authorization of the exact no-cell SOP and setup before it is executed | No-cell pre-run gate |
| `independent-reviewer-2-no-cell-pre-run-authorization` | Second independent signed authorization of the same no-cell package | No-cell pre-run gate |
| `independent-reviewer-1-no-cell-post-run-review` | Signed review of the completed no-cell report, raw capture, and deviations | No-cell post-run gate |
| `independent-reviewer-2-no-cell-post-run-review` | Second independent signed review of the same no-cell run evidence | No-cell post-run gate |
| `independent-reviewer-1-cell-test-pre-run-authorization` | New signed authorization of an exact energized fixture/cycler procedure after no-cell review and metrology | Cell/cycler pre-run gate |
| `independent-reviewer-2-cell-test-pre-run-authorization` | Second independent signed authorization of the same energized test package | Cell/cycler pre-run gate |
| `independent-reviewer-1-post-run-review` | Signed review of the actual authorized cell/cycler test output and deviations | Cell/cycler post-run gate |
| `independent-reviewer-2-post-run-review` | Second independent signed review of the same completed cell/cycler test | Cell/cycler post-run gate |

## Gate progression

The `Unlocks` column and sequence below identify evidence prerequisites for
human review; they do not automatically advance a gate. This repository's
manifest is a **blocked intake snapshot**, and
the committed evidence summary must remain `physicalClaimsAllowed=false` even
when a separate validated release package later records a passed evidence gate.
`validateBlockedIntake` accepts `passed` only when every required record is
`accepted` and every prerequisite gate is `passed`; the status alone does not
authorize a cell, force-current, capacity, or production claim. The checked-in
manifest and POC evidence remain the current blocked snapshot until actual
evidence and signed review records are submitted.

The required order is:

```text
carrier + fixture drawings + shunt identity
        -> isolation / host topology + completed pre-run boundary qualification
        -> approved no-cell supply + calibration review
        -> two independent no-cell pre-run authorizations
        -> no-cell physical run and report
        -> two independent no-cell post-run reviews
        -> calibrated current/voltage/temperature comparisons
        -> two new independent cell/cycler pre-run authorizations
        -> separately approved cell/cycler procedure and run
        -> two new independent cell/cycler post-run reviews
```

No later artifact can repair a missing earlier gate. In particular, a passing
Wokwi run, a logger register response, or a software route-fence test does not
unlock any physical gate.

## Current state

The machine-checked manifest and the main lifecycle evidence record both say:

- all required physical artifacts are missing;
- all physical claims are disallowed;
- all nine phase-labelled physical gates remain blocked or not started (eight blocked and one not started);
- no physical operation, isolation, calibration, capacity, recycling, incentive,
  or approval claim may be made.
