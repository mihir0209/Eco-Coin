# Physical hardware evidence intake

**Status:** blocked intake template
**Canonical manifest:** [`lifecycle-physical-evidence-manifest.json`](lifecycle-physical-evidence-manifest.json)
**Release state:** `physicalClaimsAllowed=false`

This document tells the hardware owner exactly what must be supplied before
physical commissioning can advance. The repository currently contains none of
the required physical artifacts. The manifest is deliberately populated with
`missing` entries and null hashes; that state is evidence of a blocked gate,
not a placeholder approval.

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

## Required intake items

| Manifest ID | Required submission | Unlocks |
| --- | --- | --- |
| `carrier-schematic-and-layout` | Purchased carrier schematic, PCB/layout revision, BOM, part/lot identity, and photos tied to the revision | Carrier schematic review |
| `fixture-force-current-schematic` | Complete cycler, fixture, cell, shunt, return, protection, earth/chassis, and terminal drawing | Fixture and force-loop review |
| `isolation-boundary-analysis` | Approved isolation topology, creepage/clearance, supply/isolator data, unintended-path analysis, and test method | Isolation and ground-boundary review |
| `host-usb-isolation-configuration` | Exact diagnostic host/USB CDC topology, isolation device or supply, shield/earth treatment, connected instruments, wiring diagram, and boundary test evidence for the full connected configuration | Isolation and ground-boundary review |
| `shunt-selection-and-rating` | Exact shunt part, resistance measurement/uncertainty, Kelvin routing, power/pulse/fault ratings, polarity, and signoff | Current scaling and polarity review |
| `approved-no-cell-commissioning-sop` | Signed revision of the no-cell SOP with named operator and reviewers | No-cell execution |
| `no-cell-commissioning-report` | Completed report, raw serial log, terminal transcript, photos, diagnostic JSON, and hashes | No-cell bring-up |
| `no-cell-operator-invocation-attestation` | Direction-tagged command record bound to the logger response run ID; it records only an operator invocation and does not prove disconnection | No-cell report completeness |
| `continuity-and-isolation-record` | Raw de-energized continuity, boundary, and any approved withstand measurements | Electrical boundary gate |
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

The required order is:

```text
carrier + fixture drawings
        -> isolation / shunt review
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
