# No-cell Pico and sensor bring-up SOP

| Field | Value |
| --- | --- |
| Document ID | `ECOCOIN-HW-SOP-NOCELL-001` |
| Revision | 0.3 draft |
| Status | **Blocked draft. Do not execute until every precondition is accepted and both independent no-cell pre-run authorization records are signed and accepted.** |
| Scope | No-cell, register-only electrical bring-up of the logger and sensor chain. |
| Out of scope | Cell connection, cycler connection, force-current testing, calibration approval, capacity testing, production integration, and settlement. |
| Phase outcomes | The operator sets `runDisposition` to `BLOCKED` or `PENDING_POST_RUN_REVIEW` before hashing the report. Only the second value is allowed after the diagnostic passes and all run artifacts are present. Independent post-run decisions live in separate signed records and do not edit the report. |
| Physical claim state | No report value promotes a gate. The checked-in POC snapshot remains `blocked` or `not_started`, and `physicalClaimsAllowed` remains `false`. The device diagnostic's `procedureApproved=false` is never changed. |

This procedure defines a no-cell, register-only check of the logger and sensor
chain. A successful run supports only review of those register diagnostics and
the run evidence. It does not establish cell absence, electrical isolation,
calibration, capacity, or approval for a cell or force-current test.

This draft does not authorize wiring or energizing a physical setup. Reviewer
signatures alone do not release it: the exact hardware, configuration, approved
methods, instrument records, and both phase-specific signatures below must be
present and match. The manifest distinguishes the pre-run
`no-cell-boundary-qualification-record` from the run-specific
`continuity-and-isolation-record`; the former must be accepted before
authorization, and the latter is produced during the run. If any precondition
is absent, unmatched, or unapproved, do not proceed and record `BLOCKED`.

## 1. Required preconditions

Do not begin until the physical-evidence manifest identifies and reviewers have
accepted the exact prerequisite artifacts below. The
[physical-evidence intake rules](HARDWARE-LIFECYCLE-PHYSICAL-EVIDENCE-INTAKE.md)
define attachment handling. For every artifact, record its
manifest ID, attachment path, revision, SHA-256, owner, and status. Drawings,
boundary methods, configurations, and calibration certificates must be
submitted and reviewed; Phase A authorization records must be accepted before
this SOP runs. A filename, verbal statement, or blank template is not a
submitted record.

| Manifest ID | Required pre-run evidence | Why it is required for this no-cell run |
| --- | --- | --- |
| `carrier-schematic-and-layout` | Purchased carrier part/lot, revision, schematic, layout, and BOM; each attachment identified by revision and SHA-256 | Identify the as-built sensor and logger connections and compare the assembly with its drawings. |
| `fixture-force-current-schematic` | Exact fixture boundary, disconnect points, returns, protection, earth/chassis, cycler terminals, revision, and SHA-256 | Identify the as-built boundaries and disconnection points. The external electrical force-current source remains disconnected; no operation of that source is part of this SOP. |
| `shunt-selection-and-rating` | The complete intake record: exact part/lot, resistance and measurement uncertainty, Kelvin routing, polarity, power/pulse/fault ratings, and signoff. If no shunt is installed, provide a reviewer-accepted, hash-pinned no-shunt disposition. | Identify the as-built sensing path. This SOP does not pass current through a shunt or approve current scaling. |
| `isolation-boundary-analysis` | Approved boundary method and test points, unintended-path analysis, instrument/range requirements, revision, and hash. | Define the boundary and approved qualification method. This record does not stand in for completed measurements. |
| `host-usb-isolation-configuration` | Exact host, USB CDC, isolation device/supply, evidence that USB VBUS is physically blocked or isolated from the logger/sensor supply, shields, earth state, instruments, connected-topology wiring, approved external evidence root, capture checkout/commit and source hashes, Python 3.12, a fresh per-run venv under `%LOCALAPPDATA%\EcoCoin\venvs\capture-<recordId>`, hash-pinned requirements-file hash, revision, and hash. | Bind the capture host, all connected power paths, full topology, capture recipe, and approved evidence location. A USB-disconnected continuity check alone is insufficient. |
| `no-cell-boundary-qualification-record` | Completed pre-run qualification of the exact as-built boundary and host/USB/instrument topology using the approved method and calibrated instruments; include raw readings, limits, instrument IDs, UTC time, operator, USB VBUS disposition and power-path readings/method where applicable, and attachment hashes. | Establish that the proposed connected topology and all power paths were qualified before Phase A authorization. No run observation may retroactively satisfy this record. |
| `no-cell-approved-supply-configuration` | Separately identified, hash-pinned isolated logger/sensor supply configuration covered by Phase A, stating its identity, voltage/current limits, expected startup range, monitoring method, and stop thresholds; explicitly state that USB VBUS is blocked/isolated and is not a supply source. | Bound no-cell power-up and stop decisions without inventing numeric values in this SOP. |
| `calibration-certificates` | In-date certificates and traceability for every instrument used, with serial number, applicable range, and attachment hashes | Show boundary and diagnostic instruments are in calibration for their intended use. |
| `approved-no-cell-commissioning-sop` | This revision, named operator, operator qualification reference, the safety/fixture owner's signed approval or signed non-applicability disposition, signed-record reference, and package hash | Bind procedure, operator, configuration, qualifications, and authenticated owner disposition. |
| `independent-reviewer-1-no-cell-pre-run-authorization` | First signed authorization naming the same immutable package hash and prerequisite record revisions | Confirm the documented no-cell procedure and setup before the run. |
| `independent-reviewer-2-no-cell-pre-run-authorization` | Second independent signed authorization naming the same package hash | Provide the independent second decision before the run. |

Pre-run reviewers must inspect the completed evidence in
`no-cell-boundary-qualification-record`, with its method and configuration
references in the accepted `isolation-boundary-analysis` and
`host-usb-isolation-configuration` records. They must also approve the exact
`no-cell-approved-supply-configuration`. The operator must separately create
the run-specific `continuity-and-isolation-record` from observations made during
this authorized run. Do not use the run-specific record to authorize the run
retroactively. When filling Phase A of the companion approval template, cite the
pre-run qualification attachments and their hashes in the
`no-cell-boundary-qualification-record` row; do not cite observations that this
SOP will produce during the run.

The manifest record IDs are `no-cell-boundary-qualification-record` for accepted
pre-run qualification and `continuity-and-isolation-record` for run-specific
observations. The independent approval template lists them in Phase A and Phase
B respectively. The pre-run gate requires the first; the run and post-run gates
require the second. This split does not itself release any gate.

The physical-evidence manifest is the index for these records. Reviewers must
sign the two pre-run authorization records only after checking the same
immutable artifact hashes, exact revisions, and closed conditions. A reviewer
cannot be the owner of the implementation under review; each reviewer records
their independence, relevant competence evidence, decision, conditions, time,
and signature reference. The safety/fixture owner must provide a signed approval
or signed non-applicability disposition for this exact no-cell configuration;
retain the signature, UTC time, package hash, and signed-record reference in the
approved SOP package. A qualified operator is the named person whose training
or competence evidence meets the criteria in the approved boundary method. If
that method defines no qualification criteria, the procedure remains blocked.

For this SOP, the **external electrical force-current source** means the
cycler output, cell/pack leads and return, and associated current-carrying
fixture terminals. All of them must remain disconnected. The procedure must be
run with **no cell, no battery pack, no charger, no cycler force terminals, and
no external electrical force-current source connected**. Cell absence must be
established physically by the approved disconnect method; this text and a
software response are not proof of disconnection.

## 2. Roles and stop authority

- **Operator:** performs the checklist, records raw observations, and stops on
  any unexpected condition. The operator must be named in the accepted
  `approved-no-cell-commissioning-sop` record and meet the qualifications
  specified by the approved boundary method.
- **Independent reviewer 1 and reviewer 2, before the run:** each checks the
  exact pre-run records and package hashes, records their own decision, and
  confirms independence from implementation. The two reviewer IDs and signed
  authorization artifacts must be distinct.
- **Independent reviewer 1 and reviewer 2, after the run:** each reviews the
  same immutable no-cell report, invocation sidecar, raw serial capture,
  continuity/isolation observations, deviations, and hashes. Post-run decisions
  are recorded separately and cannot substitute for pre-run authorization.
- **Safety / fixture owner:** is named in the approved SOP package and records
  a disposition for the exact no-cell configuration. The owner may stop work at
  any time; that veto does not replace either independent review phase.

Any operator may stop the work. A stop is not a failure of the operator; it is
the required fail-closed behavior.

## 3. Procedure

### 3.1 Freeze identity and evidence location

1. Confirm the physical-evidence manifest contains accepted, hashed records for
   all preconditions in Section 1. Record the exact manifest revision and
   SHA-256 in the run package.
2. Create a new record ID, for example `NOCELL-YYYYMMDD-HHMM-<operator>`.
   Use only letters, digits, and hyphens; the ID must be unique.
3. Record the SOP revision, approved repository commit, `diagnostic_probe.py`
   SHA-256, `monitor_core.py` SHA-256, logger firmware hash, carrier
   revision, fixture revision, shunt identity, and instrument IDs.
   Record how the expected logger firmware identity is bound to this device.
   If the logger cannot report its running firmware and the approved deployment
   evidence does not bind a firmware hash to this device, mark firmware identity
   `unverified` and do not make claims that depend on it.
4. Use the Phase A-approved external evidence root. The run command in Section
   3.5 creates a unique child directory and transcript before host setup; do not
   create or overwrite a prior run directory.
5. Photograph the assembled setup before power is applied, including all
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
5. Retrieve the accepted `no-cell-boundary-qualification-record` and verify its
   method, hardware revisions, and host/USB/instrument configuration IDs match
   this setup. Do not create or use run observations as pre-run qualification.

### 3.3 No-cell boundary verification

1. Reconfirm and record these operator observations in the run report's
   disconnect checklist, each with UTC time, operator ID, method/evidence
   reference, and run ID:
   - `CELL_DISCONNECTED=true`
   - `CYCLER_DISCONNECTED=true`
   - `FORCE_SOURCE_DISCONNECTED=true`
   These are operator attestations only; they are not software proof and do not
   replace the independently reviewed physical disconnect evidence.
2. Before attaching USB, select the exact approved host-link configuration from
   the `host-usb-isolation-configuration` record. Identify the USB isolation
   device, every shield and drain connection, the host's protective-earth state,
   and the approved physical VBUS block/isolation. This SOP requires VBUS to be
   blocked from powering the logger/sensor electronics. If that state is not
   explicitly evidenced in the approved configuration and pre-run boundary
   qualification, stop; do not attach USB. Use only the separately approved
   isolated logger/sensor supply described in Section 3.4.
3. With USB VBUS confirmed blocked and the complete data/isolation configuration
   installed, attach only the approved isolated USB data link, then confirm the tested topology
   matches the reviewed boundary record. Verify that no USB shield,
   programmer, oscilloscope, bench supply, scope probe, or other instrument
   creates an unapproved conductive path between the sensor island and
   Pico/USB/host or force-current reference. Record the exact setup and raw
   readings. A disconnected-USB continuity check does not qualify the
   USB-connected diagnostic setup.
4. Do not perform an additional isolation or withstand test outside the
   approved method. If the connected host topology is not explicitly covered by
   the completed pre-run qualification, stop and record `BLOCKED`; do not use
   this run to retroactively qualify the topology.

### 3.4 Power only the approved no-cell electronics

1. Reconfirm the approved isolated host-link configuration, the physical
   no-cell / no-cycler state, and the evidenced VBUS block before applying the
   logger/sensor supply. The approved isolated USB data link was attached in
   Section 3.3 only after VBUS blocking was verified.
   Never assume CDC data isolation also isolates VBUS. If VBUS is approved as a
   supply, this SOP does not apply; stop and obtain a separately controlled
   procedure and approval.
2. Retrieve the exact accepted `no-cell-approved-supply-configuration` and confirm it states
   voltage/current limits, expected startup range, monitoring method, and stop
   thresholds for this configuration. If the attachment is absent or not covered
   by Phase A, stop; do not power the electronics. This SOP does not select
   numeric supply limits.
3. Apply only the approved isolated low-voltage logger/sensor supply. USB VBUS
   remains physically blocked from the electronics. Do not energize a
   cell-current path.
4. Measure and record supply voltage/current using the approved instrument and
   compare the readings with the recorded expected range and stop thresholds.
   Stop immediately for an out-of-range value, smoke, smell, unexpected heat,
   bus contention, or protection activation. Identify each abnormal criterion
   and observed value in the run report.
5. Verify the logger firmware provenance evidence against the immutable Phase A
   package. The host command below independently verifies the diagnostic
   checkout and utility hashes. A manually typed hash is not proof of what is
   running on the logger.

### 3.5 Run register-only diagnostics

Phase A approves the capture recipe: approved repository commit, probe/core and
requirements-file hashes, Python 3.12, `pyserial==3.5`, exact hash-enforced
dependency-install command, capture-host identity, and external evidence root.
The approved recipe creates a new environment for this record ID at the path
below. An existing venv path is a record-ID collision and blocks setup; choose a
new unique ID rather than reusing or repairing that environment. On the approved
capture host, use one PowerShell session. The approved evidence root and immutable checkout must
already exist. The command creates the unique record directory and starts a
transcript before checking the checkout commit, source hashes, or capture
environment so setup failures are retained.

```powershell
$approvedEvidenceRoot = 'C:\approved\EcoCoin\HardwareEvidence' # Exact root approved in the Phase A host/USB record.
$checkoutRoot = 'C:\approved\Eco-Coin' # Exact immutable checkout approved in Phase A.
$approvedCommit = 'APPROVED-COMMIT-FROM-PHASE-A'
$approvedProbeSha256 = 'APPROVED-PROBE-SHA256-FROM-PHASE-A'
$approvedCoreSha256 = 'APPROVED-CORE-SHA256-FROM-PHASE-A'
$approvedRequirementsSha256 = 'APPROVED-CAPTURE-REQUIREMENTS-SHA256-FROM-PHASE-A'
$serialPort = 'COM4' # Port identified in the accepted host/USB configuration.
$operatorId = 'OPERATOR-IDENTIFIER'
$recordId = 'NOCELL-20261227-1200-OPERATOR-IDENTIFIER' # New, unique ID ending in the operator ID.
$captureVenv = Join-Path (Join-Path $env:LOCALAPPDATA 'EcoCoin\venvs') "capture-$recordId"
$isolationConfigurationId = 'HOST-USB-CONFIG-ID'
if ($recordId -notmatch '^NOCELL-[A-Za-z0-9-]+$') { throw 'Record ID is not path-safe.' }
if ([string]::IsNullOrWhiteSpace($operatorId) -or $operatorId -notmatch '^[A-Za-z0-9-]+$') { throw 'Operator ID is missing or not path-safe.' }
if ($recordId -notmatch ([regex]::Escape($operatorId) + '$')) { throw 'Record ID must end in the operator ID.' }
if (-not (Test-Path -LiteralPath $approvedEvidenceRoot -PathType Container)) { throw 'Phase A-approved evidence root is missing.' }
if (-not (Test-Path -LiteralPath $checkoutRoot -PathType Container)) { throw 'Approved checkout is missing.' }
$resolvedEvidenceRoot = (Resolve-Path -LiteralPath $approvedEvidenceRoot).Path.TrimEnd('\', '/')
$resolvedCheckoutRoot = (Resolve-Path -LiteralPath $checkoutRoot).Path.TrimEnd('\', '/')
$checkoutPrefix = $resolvedCheckoutRoot + [IO.Path]::DirectorySeparatorChar
$evidencePrefix = $resolvedEvidenceRoot + [IO.Path]::DirectorySeparatorChar
if ($resolvedEvidenceRoot.Equals($resolvedCheckoutRoot, [StringComparison]::OrdinalIgnoreCase) -or $resolvedEvidenceRoot.StartsWith($checkoutPrefix, [StringComparison]::OrdinalIgnoreCase) -or $resolvedCheckoutRoot.StartsWith($evidencePrefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'Approved evidence root must be outside the checkout and cannot contain it.' }
$evidenceDirectory = Join-Path $resolvedEvidenceRoot $recordId
if (Test-Path -LiteralPath $evidenceDirectory) { throw 'Evidence directory already exists; use a new record ID.' }
New-Item -ItemType Directory -Path $evidenceDirectory | Out-Null
$transcriptPath = Join-Path $evidenceDirectory 'no-cell-diagnostic.terminal.txt'
$startedAtUtc = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
$reportSummary = Join-Path $evidenceDirectory 'no-cell-commissioning-report.json'
$runSummary = [ordered]@{
    schemaVersion = 1
    recordId = $recordId
    operatorId = $operatorId
    startedAtUtc = $startedAtUtc
    completedAtUtc = $null
    diagnosticCompletedAtUtc = $null
    captureStoppedAtUtc = $null
    runDisposition = 'BLOCKED'
    runDispositionReason = 'Run evidence or operator closeout is incomplete.'
    evidenceRoot = $resolvedEvidenceRoot
    captureEnvironment = [ordered]@{ python = $null; pyserial = $null; requirementsSha256 = $approvedRequirementsSha256 }
    repositoryCommit = $approvedCommit
    diagnosticProbeSha256 = $approvedProbeSha256
    monitorCoreSha256 = $approvedCoreSha256
    diagnosticJson = 'no-cell-diagnostic.json'
    serialTranscript = 'no-cell-diagnostic.serial.jsonl'
    invocationSidecar = 'no-cell-diagnostic.invocation.jsonl'
    terminalTranscript = 'no-cell-diagnostic.terminal.txt'
    boundaryQualificationRecordId = 'no-cell-boundary-qualification-record'
    runBoundaryRecordId = 'continuity-and-isolation-record'
    probeExitCode = $null
    responseAccepted = $false
    disconnectChecklist = @(
        [ordered]@{ check = 'CELL_DISCONNECTED'; value = $null; operatorId = $operatorId; observedAtUtc = $null; method = $null; physicalEvidenceReference = $null; reviewerWitnessReferences = @() },
        [ordered]@{ check = 'CYCLER_DISCONNECTED'; value = $null; operatorId = $operatorId; observedAtUtc = $null; method = $null; physicalEvidenceReference = $null; reviewerWitnessReferences = @() },
        [ordered]@{ check = 'FORCE_SOURCE_DISCONNECTED'; value = $null; operatorId = $operatorId; observedAtUtc = $null; method = $null; physicalEvidenceReference = $null; reviewerWitnessReferences = @() }
    )
    boundaryObservations = [ordered]@{ qualificationRecordId = 'no-cell-boundary-qualification-record'; runRecordId = 'continuity-and-isolation-record'; attachments = @() }
    attachments = @()
    artifactSha256 = [ordered]@{}
}
[IO.File]::WriteAllText($reportSummary, (($runSummary | ConvertTo-Json -Depth 8) + [Environment]::NewLine), [Text.UTF8Encoding]::new($false))
$transcriptStarted = $false
try {
    Start-Transcript -LiteralPath $transcriptPath -NoClobber
    $transcriptStarted = $true
    $resolvedCaptureVenv = [IO.Path]::GetFullPath($captureVenv).TrimEnd('\', '/')
    $venvPrefix = $resolvedCaptureVenv + [IO.Path]::DirectorySeparatorChar
    if ($resolvedCaptureVenv.Equals($resolvedCheckoutRoot, [StringComparison]::OrdinalIgnoreCase) -or $resolvedCaptureVenv.StartsWith($checkoutPrefix, [StringComparison]::OrdinalIgnoreCase) -or $resolvedCheckoutRoot.StartsWith($venvPrefix, [StringComparison]::OrdinalIgnoreCase) -or $resolvedCaptureVenv.Equals($resolvedEvidenceRoot, [StringComparison]::OrdinalIgnoreCase) -or $resolvedCaptureVenv.StartsWith($evidencePrefix, [StringComparison]::OrdinalIgnoreCase) -or $resolvedEvidenceRoot.StartsWith($venvPrefix, [StringComparison]::OrdinalIgnoreCase)) { throw 'Capture environment must be separate from the checkout and evidence root.' }
    $actualCommit = (& git -C $checkoutRoot rev-parse HEAD).Trim()
    if ($LASTEXITCODE -ne 0 -or $actualCommit -ne $approvedCommit) { throw 'Checkout commit differs from Phase A.' }
    $probePath = Join-Path $checkoutRoot 'device\lifecycle_monitor\diagnostic_probe.py'
    $corePath = Join-Path $checkoutRoot 'device\lifecycle_monitor\monitor_core.py'
    $actualProbeSha256 = (Get-FileHash -LiteralPath $probePath -Algorithm SHA256).Hash.ToLowerInvariant()
    $actualCoreSha256 = (Get-FileHash -LiteralPath $corePath -Algorithm SHA256).Hash.ToLowerInvariant()
    $requirementsPath = Join-Path $checkoutRoot 'device\lifecycle_monitor\requirements-capture.txt'
    $actualRequirementsSha256 = (Get-FileHash -LiteralPath $requirementsPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actualProbeSha256 -ne $approvedProbeSha256 -or $actualCoreSha256 -ne $approvedCoreSha256 -or $actualRequirementsSha256 -ne $approvedRequirementsSha256) { throw 'Capture source or requirements hash differs from Phase A.' }
    $venvParent = Split-Path -Parent $captureVenv
    if (-not (Test-Path -LiteralPath $venvParent -PathType Container)) { New-Item -ItemType Directory -Path $venvParent | Out-Null }
    $python = Join-Path $captureVenv 'Scripts\python.exe'
    if (Test-Path -LiteralPath $captureVenv) { throw 'Capture environment already exists for this run ID; choose a new unique record ID.' }
    py -3.12 -m venv $captureVenv
    if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 is missing or virtual environment creation failed.' }
    if (-not (Test-Path -LiteralPath $python -PathType Leaf)) { throw 'Capture environment is incomplete.' }
    $pythonVersion = (& $python --version 2>&1 | Out-String).Trim()
    if ($pythonVersion -notmatch '^Python 3\.12\.') { throw 'Capture environment Python version differs from Phase A.' }
    & $python -m pip install --force-reinstall --require-hashes -r $requirementsPath
    if ($LASTEXITCODE -ne 0) { throw 'Hash-verified capture dependency installation failed.' }
    $serialVersion = (& $python -c "import serial; print(serial.VERSION)" 2>&1 | Out-String).Trim()
    if ($serialVersion -ne '3.5') { throw 'Capture environment pyserial version differs from Phase A.' }
    & $python -m pip check
    if ($LASTEXITCODE -ne 0) { throw 'Capture environment dependency check failed.' }
    Get-FileHash -LiteralPath $requirementsPath -Algorithm SHA256
    Get-FileHash -LiteralPath $probePath -Algorithm SHA256
    Get-FileHash -LiteralPath $corePath -Algorithm SHA256
    git -C $checkoutRoot rev-parse HEAD
    if ($LASTEXITCODE -ne 0) { throw 'Could not record the approved checkout commit.' }
    $serialLog = Join-Path $evidenceDirectory 'no-cell-diagnostic.serial.jsonl'
    $invocationRecord = Join-Path $evidenceDirectory 'no-cell-diagnostic.invocation.jsonl'
    $report = Join-Path $evidenceDirectory 'no-cell-diagnostic.json'
    & $python $probePath --port $serialPort --baud 115200 --timeout-seconds 10 --wait-ready --confirm-cell-disconnected --operator-id $operatorId --record-id $recordId --isolation-configuration-id $isolationConfigurationId --output $report --serial-log $serialLog --invocation-record $invocationRecord
    $runSummary.probeExitCode = $LASTEXITCODE
    if ($runSummary.probeExitCode -ne 0) { throw 'Diagnostic probe failed; preserve partial files and keep the run BLOCKED.' }
    $invocationEvents = @(Get-Content -LiteralPath $invocationRecord | ForEach-Object { $_ | ConvertFrom-Json })
    if ($invocationEvents.Count -lt 2) { throw 'Invocation sidecar has no completed response event.' }
    $lastInvocationEvent = $invocationEvents[-1]
    if ($lastInvocationEvent.event -ne 'diagnostic-response-received' -or $lastInvocationEvent.responseAccepted -ne $true -or [string]::IsNullOrWhiteSpace($lastInvocationEvent.deviceResponseRunId) -or $invocationEvents[0].recordId -ne $recordId -or $invocationEvents[0].operatorId -ne $operatorId -or $invocationEvents[0].isolationConfigurationId -ne $isolationConfigurationId) { throw 'Invocation sidecar does not accept the response and bind the approved operator, run, and isolation configuration.' }
    $deviceResponse = Get-Content -LiteralPath $report -Raw | ConvertFrom-Json
    foreach ($field in @('measurementProduced', 'cellConnectionVerified', 'isolationVerified', 'procedureApproved')) {
    if ($deviceResponse.$field -ne $false) { throw "Device diagnostic field $field must remain false." }
    }
    $runSummary.responseAccepted = $true
    $runSummary.captureEnvironment.python = $pythonVersion
    $runSummary.captureEnvironment.pyserial = $serialVersion
    $runSummary.deviceResponseRunId = $lastInvocationEvent.deviceResponseRunId
    $runSummary.diagnosticCompletedAtUtc = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    $runSummary.runDispositionReason = 'Diagnostic command passed; physical checklist, boundary observations, all artifact hashes, and post-run review remain to be completed.'
    [IO.File]::WriteAllText($reportSummary, (($runSummary | ConvertTo-Json -Depth 8) + [Environment]::NewLine), [Text.UTF8Encoding]::new($false))
    Write-Output "Run summary scaffold created: $reportSummary. It remains BLOCKED until operator closeout is complete."
} catch {
    $runSummary.runDisposition = 'BLOCKED'
    $runSummary.runDispositionReason = $_.Exception.Message
    $runSummary.captureStoppedAtUtc = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    [IO.File]::WriteAllText($reportSummary, (($runSummary | ConvertTo-Json -Depth 8) + [Environment]::NewLine), [Text.UTF8Encoding]::new($false))
    throw
} finally {
    $runSummary.captureStoppedAtUtc = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    try {
        [IO.File]::WriteAllText($reportSummary, (($runSummary | ConvertTo-Json -Depth 8) + [Environment]::NewLine), [Text.UTF8Encoding]::new($false))
    } finally {
        if ($transcriptStarted) { Stop-Transcript }
    }
}
```

The terminal transcript is `no-cell-diagnostic.terminal.txt`. The diagnostic
utility waits for `ECOCOIN_LIFECYCLE_MONITOR_READY`, records
direction-tagged received/transmitted bytes, and appends invocation events for
handled transport, serial, and timeout failures and returned responses. It
cannot guarantee an event for power loss, host termination, or every process
interruption. If the sidecar or serial transcript is absent or incomplete,
leave the run `BLOCKED` until reconciled against preserved host records; never
infer success. The sidecar's `cellDisconnectedAttestedByOperator=true` records
only the CLI flag. It is not proof of cell absence. The three disconnect
checklist fields and their physical evidence references remain in the run
report.

The probe invokes the existing host validator
`monitor_core.validate_diagnostic_response` from the approved checkout. The
approved diagnostic expectation is the `monitor_core.py` revision/hash in the
Phase A package; do not substitute an unreviewed expectation. Validation passes
only when the process exits with code 0 and the final
`diagnostic-response-received` sidecar event records `responseAccepted=true`.
Retain the report, sidecar, serial transcript, exit code, checkout commit, and
both source hashes. A missing or false acceptance field, nonzero exit, fault,
or unreconciled artifact blocks closeout. The response's
`procedureApproved=false` remains false permanently in the diagnostic report;
pre-run authorization and post-run review are external signed records.

At minimum, the response must meet the existing validator contract:

- schema and classification are accepted by the pinned `monitor_core.py`;
- the diagnostic result contains valid INA228 and TMP117 identities and the
  approved register settings;
- no fault is reported;
- `measurementProduced`, `cellConnectionVerified`, `isolationVerified`, and
  `procedureApproved` are all `false` in the device response;
- the invocation sidecar binds the operator, commissioning record, approved
  host/USB configuration, and device diagnostic `runId`;
- the final sidecar event records `responseAccepted=true` and the process exits
  with code 0;
- any missing failure or response event is reconciled, otherwise the run stays
  `BLOCKED`.

The false values are intentional. The invocation sidecar's
`cellDisconnectedAttestedByOperator=true` records only the operator's CLI flag;
it is not proof that a cell is absent. `physicalDisconnectionProof` and
`physicalIsolationProof` remain false and must not be edited to true.

### 3.6 Close out the run

1. Save the diagnostic JSON, raw serial log, direction-tagged invocation event
   record, terminal transcript, photographs, continuity/isolation record, and
   operator checklist.
2. De-energize the electronics and verify the no-cell / no-cycler state again.
3. Complete the report's disconnect checklist, observations, deviations, and
   attachment index. Compute SHA-256 for every run artifact other than the
   report itself and record those hashes in the report. Then compute the
   report's own SHA-256 and record it in the external manifest entry; a report
   cannot contain its own hash without a recursive digest. Set
   `completedAtUtc` and change `runDisposition` from `BLOCKED` to
   `PENDING_POST_RUN_REVIEW` only after required attachments and all report
   fields are complete and the diagnostic acceptance contract passes. If any
   item is absent or failed, leave it `BLOCKED` with a specific reason.
4. Submit the report, continuity/isolation observations, operator invocation
   attestation, and required raw artifacts as distinct manifest records, with
   each record's own owner, UTC timestamp, revision, attachment hashes, and
   storage path. The operator report's reference to an attachment does not
   submit that attachment's separate manifest record.
5. Obtain two new, independent no-cell post-run reviews of the same immutable
   report and artifacts. A reviewer may mark the run `BLOCKED` even when the
   register diagnostics pass. These reviews do not replace the pre-run
   authorization or authorize a cell/cycler test.
6. Do not connect a cell or external electrical force-current source as part of
   this SOP. A later energized procedure requires a new approved document and a
   passed release gate.

## 4. Immediate stop conditions

Stop, de-energize, preserve the evidence, and mark the run `BLOCKED` for any of
the following:

- a cell, pack, charger, cycler, or external electrical force-current source is connected or its state is
  uncertain;
- the physical carrier or fixture differs from the reviewed revision;
- the accepted pre-run boundary qualification does not match the as-run
  connected host, USB, instrument, or hardware configuration;
- the pre-run qualification or run-specific continuity/isolation record is
  missing, mismatched, or used for the wrong phase;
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

The operator report is a separate JSON file from the device diagnostic JSON.
The capture script writes a `BLOCKED` scaffold. Operator closeout fills the
following fields; the script never infers physical completion. Each attachment
is linked to its manifest ID, revision, owner, recorded UTC time, and SHA-256.
`artifactSha256` covers the listed attachments except the report file itself;
the report's own SHA-256 is stored in the external manifest. Each `attachments`
array item has exactly these fields:

```json
{
  "manifestId": "continuity-and-isolation-record",
  "path": "NOCELL-20261227-1200-OPERATOR-IDENTIFIER/continuity-raw.txt",
  "revision": "approved method/configuration revision",
  "owner": "OPERATOR-IDENTIFIER",
  "recordedAt": "2026-12-27T12:00:00Z",
  "sha256": "lowercase 64-character SHA-256 hex"
}
```

Use one array item per file. The `path` is relative to the approved evidence
root and must not point outside it. The linked manifest record separately
contains the record owner/time and the same per-file path, revision, and hash.
Do not include the report file itself in `attachments` or `artifactSha256`; put
its hash in the external `no-cell-commissioning-report` manifest record.

| Report field | Required contents |
| --- | --- |
| Run identity | Unique record ID, `startedAtUtc`, diagnostic completion time, operator-entered `completedAtUtc`, operator ID, SOP revision, private evidence-directory path, `runDisposition` (`BLOCKED` or `PENDING_POST_RUN_REVIEW`), and a specific disposition reason. |
| Disconnect checklist | Exactly three entries named `CELL_DISCONNECTED`, `CYCLER_DISCONNECTED`, and `FORCE_SOURCE_DISCONNECTED`; each has a Boolean `value`, operator ID, observed UTC time, method, physical evidence reference, and reviewer/witness references where required. `PENDING_POST_RUN_REVIEW` requires every value `true` and all supporting references present. |
| Pre-run package | Manifest revision/hash, immutable package hash, exact prerequisite record IDs/revisions/hashes, the two accepted pre-run signed decisions, and safety/fixture-owner disposition. |
| Hardware and host identity | Carrier, fixture, shunt identity or accepted not-installed disposition, instrument IDs, approved host/USB configuration ID, repository commit, Python and `pyserial` versions, `requirements-capture.txt`, `diagnostic_probe.py`, and `monitor_core.py` SHA-256 values. |
| Boundary and power observations | `boundaryObservations.qualificationRecordId` equals `no-cell-boundary-qualification-record`; `boundaryObservations.runRecordId` equals `continuity-and-isolation-record`; attach run-specific raw readings, supply/instrument configuration, applicable approved limits, and deviations. Do not claim the run record as pre-run qualification. |
| Diagnostic outcome | Diagnostic JSON, serial transcript, invocation sidecar, probe exit code, response acceptance result, validator/source revision and hashes, and all reported faults. |
| Closeout | De-energized final-state observations, raw attachments, attachment SHA-256 values, deviations/stops, and references to both independent post-run signed review records. Post-run reviewers do not edit the immutable operator report. |

## 6. Alternatives considered

- **Register-only no-cell diagnostics (selected for this SOP):** checks sensor
  identity, register settings, and diagnostic faults without enabling a
  measurement frame. This narrows what the run can establish but reduces the
  chance that uncommissioned firmware produces measurement-shaped output that
  could be mistaken for a qualified cell result.
- **Measurement-enabled firmware during initial bring-up (rejected by the
  author for this SOP):** could expose conversion and capture behavior sooner,
  but would produce measurement-shaped output before hardware, scaling, and
  metrology are qualified. That weakens the evidence boundary and is outside
  this no-cell diagnostic objective.
- **USB-disconnected continuity evidence as the only boundary evidence
  (rejected by the author):** is simpler to collect, but does not cover
  conductive paths introduced by the actual USB/host, shields, earth, and
  connected instruments. The exact connected topology must be qualified; the
  additional configuration records and review effort are the trade-off.
- **Virtual-only diagnostics (rejected as physical evidence):** are useful for
  software regression and remain in the software/virtual evidence set, but
  cannot demonstrate the as-built boundary, operator-observed disconnects,
  calibration, or physical instrument behavior. A virtual pass therefore does
  not satisfy a physical gate.

These alternatives document the scope choice only. None authorizes wiring,
cell connection, force-current operation, or execution of this unapproved draft.
