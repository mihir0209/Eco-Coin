# Independent hardware approval record template

| Field | Value |
| --- | --- |
| Status | Template only; no reviewer approval has been supplied. |
| Purpose | Record separate independent authorization and review decisions for no-cell bring-up and any later cell/cycler test. |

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

For each artifact listed below, enter one row **per file**. Record the manifest
ID, approved evidence-root-relative path, attachment SHA-256, and revision/date.
Where a manifest record has multiple attachments, duplicate its row once for
each attachment.

Create a phase-specific UTF-8 `approval-package-index.json` with `schemaVersion`
set to `1`, the phase name, and an `attachments` array. Include every attachment
of every accepted non-reviewer record required by that phase gate and all its
prerequisite gates. Do not omit prerequisite packages such as the carrier,
fixture, isolation, host/USB, boundary qualification, shunt, calibration, or
earlier phase records. Each array item contains
`manifestId`, `path`, `sha256`, and `revision`; sort items by `manifestId`, then
path. The index covers only the immutable subject artifacts under review. It
excludes only the current phase's two reviewer records and the index itself.
If an owner disposition or earlier signed decision is a required accepted
manifest record, include every one of its attachments. This avoids omitting a
required dependency while keeping the two current signatures outside their own
package hash. Hash the exact saved index bytes with SHA-256. Each reviewer’s separate
signed decision artifact must cite that digest, their decision, UTC time,
conditions, and signature reference. Both decisions must cite the same index
digest; the reviewer records are then submitted under their own manifest IDs.
The package index is one phase-level control file at a shared path. Both
reviewer records list that same index path and hash as a control attachment;
each also lists its own `approval-decision.json` and detached Ed25519 signature
file. Exclude the shared index itself and the current phase's decision and
signature artifacts from the index's subject attachments. The index file's
digest is verified separately against both signed reviewer decisions and the
manifest hashes. Configure the validator
with `ECOCOIN_TRUSTED_REVIEWER_REGISTRY_PATH`. Its expected digest comes only
from the checked-in `docs/lifecycle-physical-trust-policy.json`; the registry
must be provisioned through the separately approved reviewer-identity process
and stored outside both the checkout and evidence root. The validator verifies
Ed25519 signatures over exact
decision-file bytes and rejects duplicate keys, aliases for the same principal,
owner/reviewer conflicts, and reviewers who are not separately registered.
Acceptance still requires the project to approve the registry, reviewer roles,
independence, and evidence content; a valid signature does not prove the physical
claims are true.

The external registry has exactly this schema (public keys are PEM-encoded
Ed25519 SubjectPublicKeyInfo; do not store private keys here):

```json
{
  "schema": "ecocoin.lifecycle-reviewer-trust-store.v1",
  "principals": [
    {
      "principalId": "OWNER-PRINCIPAL-1",
      "aliases": [],
      "organizationId": "OWNER-ORGANIZATION-1"
    }
  ],
  "reviewers": [
    {
      "reviewerId": "REVIEWER-1",
      "principalId": "REVIEWER-PRINCIPAL-1",
      "organizationId": "REVIEWER-ORGANIZATION-1",
      "independentFromImplementation": true,
      "competencyReference": "approved qualification record ID",
      "authorizedRecordIds": ["carrier-schematic-and-layout"],
      "authorizedPhases": ["no-cell-pre-run"],
      "publicKeyPem": "-----BEGIN PUBLIC KEY-----\\n...\\n-----END PUBLIC KEY-----\\n"
    }
  ]
}
```

The trust administrator must verify each identity, organization, independence
attestation, qualification evidence and its coverage of every authorized record
type/phase, and public-key fingerprint before updating
the policy digest to the reviewed registry SHA-256 and setting `status` to
`provisioned`. The two phase reviewers must map to different principals and
organizations; an ordinary evidence-acceptance reviewer must also be outside
the owner’s organization. Do not derive the expected registry digest from the
registry file being validated in the same untrusted evidence submission. The
checked-in policy remains unprovisioned until the identity package is approved;
accepted records cannot validate while its digest is null.

An accepted reviewer decision JSON has this exact schema; its final decision
must match the phase and `conditions` must be an empty array:

```json
{
  "schema": "ecocoin.lifecycle-review-decision.v1",
  "phase": "no-cell-pre-run",
  "decision": "approve",
  "conditions": [],
  "reviewerId": "REVIEWER-1",
  "owner": "approved record owner principal ID",
  "signedAtUtc": "2026-12-28T12:00:00Z",
  "approvalPackageIndexPath": "no-cell-pre-run/approval-package-index.json",
  "approvalPackageIndexSha256": "lowercase SHA-256 of the exact index file bytes",
  "signatureArtifactPath": "no-cell-pre-run/reviewer-1-signature.bin",
  "signatureReference": "approved external signature-verification record"
}
```

`reviewerId` is the trusted registry reviewer/key ID, not its mapped
`principalId`; it must exactly match the sole ID in that reviewer record’s
manifest `reviewerIds`. The validator maps that key ID to the trusted principal
for independence and organization checks. Sign the exact UTF-8 bytes of
`approval-decision.json` with the reviewer’s registered Ed25519 private key.
Store the raw 64-byte signature in the path listed by `signatureArtifactPath`;
the decision JSON itself lists its lowercase hex SHA-256 in that reviewer’s
manifest record. The signed `owner` value must be the trusted principal
responsible for the reviewer record, and must differ from the signing
reviewer’s trusted principal.

Use phase values/decisions: `no-cell-pre-run` / `approve`,
`no-cell-post-run` / `accept`, `cell-test-pre-run` / `authorize`, and
`cell-test-post-run` / `accept`. A conditional or blocking decision is not an
accepted reviewer record.

Every other manifest record marked `accepted` also requires its own
`record-acceptance.json` and detached `record-acceptance.sig` among that
record’s attachments. The acceptance JSON has exactly these fields:

```json
{
  "schema": "ecocoin.lifecycle-record-acceptance.v1",
  "recordId": "carrier-schematic-and-layout",
  "decision": "accept",
  "owner": "trusted-owner-principal-id",
  "reviewerId": "trusted-independent-reviewer-id",
  "signedAtUtc": "2026-12-28T12:00:00Z",
  "subjectAttachmentsSha256": "SHA-256 of canonical subject attachment metadata"
}
```

The subject digest is SHA-256 over compact UTF-8 JSON for an array sorted by
attachment path. Each array item has exactly `path`, `sha256`, and `revision`;
exclude only the acceptance JSON and signature files. Sign the exact acceptance
JSON bytes using that reviewer’s registered Ed25519 key. Keep the acceptance
signer distinct from the trusted owner principal. Here too, `reviewerId` is the
registry reviewer/key ID and must exactly match the manifest record’s sole
`reviewerIds` entry; the validator resolves that key ID to its principal for
ownership and organization checks.

## Phase A — no-cell pre-run authorization

Complete this phase after carrier, fixture, isolation, supply, and shunt reviews,
and before the no-cell SOP is executed. Do not require or claim a completed
no-cell report or run observations at this phase. Both reviewer records must
identify the same immutable package hash, exact revisions and attachment hashes.
The table is an illustrative row worksheet. The generated package index must
also include every attachment from the complete prerequisite-gate closure even
when no duplicate worksheet row is printed below.

| Manifest ID | Attachment path (relative to approved evidence root) | Attachment SHA-256 | Revision / date | Reviewer 1 initials | Reviewer 2 initials |
| --- | --- | --- | --- | --- | --- |
| `carrier-schematic-and-layout` |  |  |  |  |  |
| `carrier-schematic-and-layout` |  |  |  |  |  |
| `fixture-force-current-schematic` |  |  |  |  |  |
| `shunt-selection-and-rating` |  |  |  |  |  |
| `isolation-boundary-analysis` |  |  |  |  |  |
| `host-usb-isolation-configuration` |  |  |  |  |  |
| `no-cell-boundary-qualification-record` |  |  |  |  |  |
| `no-cell-approved-supply-configuration` |  |  |  |  |  |
| `shunt-selection-and-rating` |  |  |  |  |  |
| `approved-no-cell-commissioning-sop` |  |  |  |  |  |
| `calibration-certificates` |  |  |  |  |  |
| `calibration-certificates` |  |  |  |  |  |
| `calibration-certificates` |  |  |  |  |  |
| `calibration-certificates` |  |  |  |  |  |

Add rows for each additional file in a record. The generated package index,
rather than this worksheet's row count, is the machine-checked complete
attachment list.

The safety/fixture owner’s signed approval or signed non-applicability
disposition must be included in the approved SOP package with its UTC timestamp,
package hash, and signed-record reference. Reviewer initials do not replace this
owner signature.

### No-cell pre-run review questions

For each reviewer, answer `yes`, `no`, or `not applicable` and explain every
`no` or `not applicable`:

- Does the physical assembly match the submitted carrier and fixture drawings?
- Is the force-current loop complete, bounded, protected, and owner-approved?
- Is the isolation boundary explicit, testable, and free of unintended paths?
- Does the physical evidence verify that USB VBUS is blocked/isolated from the
  logger/sensor supply for this no-cell SOP?
- Is the shunt selected, rated, measured, and correctly routed?
- Does the approved SOP and diagnostic contract limit the no-cell scope to the
  claimed register diagnostics?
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
data, the diagnostic report, run-specific electrical boundary observations,
deviations, alarms, and all artifact hashes. Identify the completed
`no-cell-commissioning-report` and all attachments by SHA-256; pre-run
qualification and authorization cannot stand in for this review.
The Phase B worksheet is illustrative; the Phase B package index must contain
the entire transitive prerequisite-gate closure, including pre-run records and
the Phase A signed decisions, in addition to the run-specific evidence shown.

| Manifest ID | Attachment path (relative to approved evidence root) | Attachment SHA-256 | Revision / date | Reviewer 1 initials | Reviewer 2 initials |
| --- | --- | --- | --- | --- | --- |
| `approved-no-cell-commissioning-sop` |  |  |  |  |  |
| `no-cell-commissioning-report` |  |  |  |  |  |
| `no-cell-commissioning-report` |  |  |  |  |  |
| `no-cell-commissioning-report` |  |  |  |  |  |
| `no-cell-commissioning-report` |  |  |  |  |  |
| `no-cell-commissioning-report` |  |  |  |  |  |
| `no-cell-operator-invocation-attestation` |  |  |  |  |  |
| `continuity-and-isolation-record` |  |  |  |  |  |
| `no-cell-boundary-qualification-record` |  |  |  |  |  |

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
configuration and create new signed records. The proposed fixture evidence
belongs in `fixture-force-current-schematic`; the proposed energized procedure
and limits belong in `approved-energized-test-procedure`. The
`approved-fixture-and-external-cycler-test-record` is created only after a
separately authorized run and is not a Phase C prerequisite. The no-cell
authorization cannot be reused.
The Phase C worksheet is illustrative; the package index must include the entire
transitive prerequisite-gate closure, including prior phase decisions, every
required comparison record, and the accepted energized procedure. The proposed
fixture drawing remains the prerequisite `fixture-force-current-schematic`.

| Manifest ID | Attachment path (relative to approved evidence root) | Attachment SHA-256 | Revision / date | Reviewer 1 initials | Reviewer 2 initials |
| --- | --- | --- | --- | --- | --- |
| `fixture-force-current-schematic` |  |  |  |  |  |
| `approved-energized-test-procedure` |  |  |  |  |  |
| `current-comparison-record` |  |  |  |  |  |
| `voltage-comparison-record` |  |  |  |  |  |
| `temperature-comparison-record` |  |  |  |  |  |

| Reviewer | Cell/cycler pre-run decision (`authorize`, `authorize-with-conditions`, or `block`) | Conditions / blockers | Signed-record reference |
| --- | --- | --- | --- |
| Reviewer 1 |  |  |  |
| Reviewer 2 |  |  |  |

## Phase D — cell/cycler post-run review

After a separately authorized run, both reviewers create new signed reviews of
the completed test and its raw output. Identify the run record by SHA-256.
Neither pre-run authorization nor the no-cell post-run review substitutes for
this phase. The Phase D package index must include the entire transitive
prerequisite-gate closure and the completed cell/cycler run evidence.

| Manifest ID | Attachment path (relative to approved evidence root) | Attachment SHA-256 | Revision / date | Reviewer 1 initials | Reviewer 2 initials |
| --- | --- | --- | --- | --- | --- |
| `approved-fixture-and-external-cycler-test-record` |  |  |  |  |  |
| `approved-fixture-and-external-cycler-test-record` |  |  |  |  |  |
| `approved-fixture-and-external-cycler-test-record` |  |  |  |  |  |
| `approved-fixture-and-external-cycler-test-record` |  |  |  |  |  |
| `approved-fixture-and-external-cycler-test-record` |  |  |  |  |  |

| Reviewer | Cell/cycler post-run decision (`accept`, `accept-with-conditions`, or `block`) | Conditions / blockers | Signed-record reference |
| --- | --- | --- | --- |
| Reviewer 1 |  |  |  |
| Reviewer 2 |  |  |  |

All four phases remain blocked until their specific evidence and signatures
exist. No phase authorizes production use or turns software-only research into
physical evidence.
