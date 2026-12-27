# Hardware lifecycle PoC review history

This file records review findings and scope changes for [`HARDWARE-LIFECYCLE-POC.md`](HARDWARE-LIFECYCLE-POC.md). The active document is the only implementation specification. Review history is not approval to expand scope.

The lifecycle hardware/virtual-bench review is recorded separately in
[`HARDWARE-LIFECYCLE-EGM-REVIEW.md`](HARDWARE-LIFECYCLE-EGM-REVIEW.md). Its
software scope is ready within its stated limits; physical commissioning is
blocked. The canonical EGM standards remain unavailable through the pointer
files in this checkout, so the provisional review must be repeated against
those standards when supplied.

## Evidence-driven scope changes

- The initial throughput/EFC direction was withdrawn. NASA RW9/RW10/RW11/RW12 include thousands of singleton randomized-discharge steps and irregular gaps; the downloaded sample history does not support defensible time-integrated throughput from the current scratch parser. EFC, cycle-life and calendar-life claims are excluded.
- NASA's B0005/B0006/B0007/B0018 aging archive was kept distinct from the RW9/RW10/RW11/RW12 randomized-use archive. The latter is the sole source for this offline case study.
- The preliminary four-cell trend was sparse and had a large RW12 miss. This is reported as a weak exploratory baseline, not a validated RUL model or product feature.
- The current scope is limited to checksum-pinned reference-capacity extraction and descriptive walk-forward evaluation. Signed events, account/session access, app APIs/UI, MongoDB, hardware, pickup, incentives and settlement are deferred to separately reviewed work.

## Independent hostile review: first clean specification

**Verdict:** BLOCKED. Findings:

1. The proposed database fence did not establish isolation of session resolution/startup.
2. Signed event and derived artifact contracts were incomplete.
3. Baseline enrollment did not bind the source cell/file/hash.
4. Archive member mapping, source units/sign, exact dependency versions and full baseline evidence were incomplete.
5. Canonical JSON digest bytes did not settle the trailing-newline rule.
6. Group medians had no even-count definition.

**Resolution:** remove product/app/database/signature scope from v1; make the source-cell-hash mapping explicit; define exact extraction, integer quantization, artifact schema and JCS bytes; define all even medians. These changes were made in the active specification.

## Independent hostile review: offline specification revision

**Verdict:** BLOCKED. Findings:

1. Artifact reference-date serialization was not unique.
2. A version-only dependency pin did not bound floating-point reproduction to a platform/build.
3. Right-censored series lacked exact origin/status/error accounting.

**Resolution:** specify timezone-free `YYYY-MM-DDTHH:MM:SS`; pin the Windows Server 2025 x86-64 build and exact wheel SHA-256s; enumerate every censored origin, aggregate statuses outside horizon bins, and exclude them from MAE denominators; add a no-crossing fixture. These changes were made in the active specification and implementation.

## Independent hostile review: initial benchmark implementation

**Verdict:** BLOCKED. Findings:

1. The pure prefix estimator lacked the specified sticky threshold status.
2. Focused tests did not yet cover exact JCS/date bytes, OLS, quantization, latest-window behavior and several promised edge conditions.
3. The canonical output hash had been run but was not recorded in the active spec/evidence.

**Resolution:** use exact integer cross-multiplication for prefix threshold status; add boundary/serialization/OLS/latest-25 tests; publish series and report SHA-256 in the active spec. The subsequent re-review checked those changes.

## Independent hostile review: completed offline benchmark

**Verdict:** READY for the offline benchmark only. The fresh review checked current spec/code/manifest/requirements/tests and found the platform/help wording consistent, step-field checks correctly placed before exact reference selection, source shape/date handling aligned, noisy/rebound fixtures asserting expected values, crossed-series metrics using distinct cells and checking nonzero interpolation and interval-distance macro values, and digest/hash consistency across the reviewed files. It did not run the benchmark or independently recalculate the digests; the canonical run and tests were executed separately and the results are recorded in the active specification.

**Scope boundary:** this verdict makes no finding on a future application, API, session/database design, signed-device telemetry, hardware/firmware, NGO collection, incentives or settlement. Those are not implemented or authorized by this offline benchmark review.

## Repository review-instruction availability

The checked-in `.agents/resources`, `.agents/skills`, and `.agents/agents` entries point to `/data/home/elephant-goldfish-model/...` paths that are not present in this Windows checkout. The requested EGM review skill could not be loaded from the available skill catalog. The independent reviews above provide adversarial review rounds, but they do not substitute for the missing repository-specific standards text.

## Implementation-level hostile review: local workbench and logger scaffold

**Review date:** 2026-12-26

**Verdict:** READY within the explicitly local browser-workbench and host-simulated logger scope; **BLOCKED for physical cell connection or production use**.

### Adversarial checks completed

1. Route access was exercised with production plus opt-in, development opt-out, and preview environments. Each denied request returned 404 before the client workbench rendered. The allowed launcher is IPv4 loopback-only and overrides the child database setting with `MONGODB_URI=memory`.
2. The browser lifecycle was exercised through notebook creation, six manually-entered readings including the exact 80% boundary, reload persistence, local-storage pagination, 360 CSS-pixel overflow checking, and request inspection. The browser made no API or external-origin requests.
3. Notebook writes retain a stale cross-tab draft guard, exact integer µAh parsing, storage limits, raw recovery handling, and explicit operator acknowledgement. Direct local-storage mutation is used only by the smoke test to exercise a long ledger; it is not an application write path.
4. Firmware host tests cover INA228/TMP117 conversion, device identity, ADC configuration, raw register retention, diagnostic readiness, range faults, sequence/time gaps, current integration rejection, deterministic simulation, and stop-after-fault behavior. The current MicroPython sources compile with the pinned `mpy-cross` binary.
5. Host capture tests cover run-ID changes, sequence gaps, non-monotonic timestamps, malformed JSON, fault frames, strict stage commands, the required ordered reference-test stage sequence, frames following the terminal stage, and serial I/O failures. The `.serial` sidecar preserves received lines; JSONL contains validated device frames only. A zero exit status means only a contiguous stream reached the operator-marked terminal stage; it is not procedure or measurement approval.
6. The extractor now compares the set of MATLAB archive members with the manifest after ZIP CRC and archive digest checks; an unmapped member is rejected. Canonical fixture and report digests remain pinned.

### Residual blockers

- No physical Pico, INA228 carrier, TMP117, isolation barrier, schematic, cell fixture, calibrated source, or external cycler is present. No physical monitoring or calibration claim is supported.
- The INA228 configuration, bus-sense relationship, I²C address pins, isolator, power islands, protection, creepage/clearance, and connector arrangement still require review against the selected carrier's actual schematic before any cell is connected.
- Real serial capture, instrument comparison, temperature mounting, current polarity, and stop-condition behavior remain untested on hardware. The simulator and fake-register tests cannot close those physical verification gates.

## Software-only virtual bench extension

**Review date:** 2026-12-26  
**Verdict:** READY for deterministic host-model and virtual-firmware integration checks; **BLOCKED for physical claims**.

- The no-cell diagnostic command reports only I²C identities, CONFIG/ADC_CONFIG readback and conversion-ready status. It sets cell-connection, isolation, measurement and procedure approval fields false.
- The deterministic virtual register model passes the healthy path and fail-closed missing-sensor, identity, configuration, ADC readback, diagnostic-status and conversion-timeout scenarios.
- The synthetic conversion matrix exercises signed current, VBUS and TMP117 conversion math. Its report is explicitly not calibration or physical evidence.
- Wokwi custom INA228/TMP117 I²C chips compile and pass diagram lint with Wokwi CLI v0.29.1. A preformatted LittleFS image is embedded sparsely in the pinned Pico 2 MicroPython v1.29.0 UF2 so `_boot.py` mounts the simulator-provided flash data. The normal Eco-Coin `main.py` logger starts, emits its USB-CDC ready banner, receives `COMMAND DIAGNOSTICS_ONLY`, and reports INA228 ID `0x2281`, cell and ambient TMP117 IDs `0x0117`, CONFIG `0x0000`, ADC_CONFIG `0x7B68`, status `0x0003`, and addresses `0x41`, `0x48`, `0x49`. Measurements and all physical/procedure claims remain false. This is virtual firmware, filesystem, USB-CDC, and I²C integration evidence only.

These additions do not close the physical blockers above and do not authorize cell connection, calibration, capacity testing, or production use.
