# Public launch implementation specification

## Status

- **Decision authority:** owner approval recorded in [PUBLIC-LAUNCH-DECISIONS.md](PUBLIC-LAUNCH-DECISIONS.md).
- **Approved:** 30 December 2026.
- **Scope:** implementation-ready design for the approved public-launch defaults.
- **Launch state:** private evaluation remains active. No public registration, value-bearing recycling points, or fulfilled offers may be enabled by this document alone.

The EGM document templates referenced by `AGENTS.md` are unavailable in this checkout. This specification follows the repository's existing contract style and keeps product decisions, state transitions, migration work, and evidence gates separate.

## Invariants that every implementation must preserve

1. An owner recycling report, device telemetry, recycler-partner evidence, estimates, points, and delivery outcomes are different event types with different sources.
2. A device signature proves possession of the device credential only. It does not prove recycler approval or a physical handoff.
3. A point debit and signed receipt prove a ledger settlement. They do not prove delivery, donation, discount redemption, or a physical outcome.
4. Owner and operator authorization remain separate. Operators cannot search owners, devices, or individual account histories.
5. Settled history is append-only from the product's point of view. Corrections use explicit compensating records and preserve the source event.
6. Existing private-evaluation records remain readable and retryable after migrations. No migration may infer missing evidence, rewrite balances, or silently convert a self-report into partner evidence.

## 1. Recycling evidence and point issuance

### State model

The current owner action remains a self-reported event. Public value-bearing issuance adds a separate evidence state:

| State | Meaning | Allowed transition |
| --- | --- | --- |
| `owner_reported` | The owner declared that recycling occurred. | `under_review`, `disputed`, or remain self-reported. |
| `under_review` | A partner evidence record is awaiting validation. | `partner_confirmed`, `rejected`, or `disputed`. |
| `partner_confirmed` | An approved recycler partner supplied attributable evidence accepted by policy. | `disputed` or terminal for issuance eligibility. |
| `rejected` | Partner evidence failed validation or policy review. | A new evidence submission may create a new review record; the original remains. |
| `disputed` | The owner, partner, or operator opened a dispute. | `partner_confirmed` or `rejected` with an auditable resolution. |

`owner_reported` must never be relabeled as `partner_confirmed`. The private evaluation may continue to credit its existing disclosed self-report points; a public value-bearing settlement must require `partner_confirmed` and a funding allocation.

### Data changes

- Add an immutable recycling-evidence record keyed to the device, owner, source (`owner` or approved `partner`), status, timestamps, policy version, and bounded external reference.
- Store partner identity and approval status in a controlled issuer/partner registry. Do not accept arbitrary partner names from the browser.
- Add a settlement-policy/version field to any public recycling point transaction so later policy changes cannot reinterpret an old credit.
- Preserve the existing device `isRecycled` transition and owner report. Link it to the evidence record rather than replacing it.

### API and authorization

- Owner report: owner-scoped, idempotent, creates `owner_reported`, and cannot directly request `partner_confirmed` or a value-bearing credit.
- Partner submission: server-to-server or authenticated partner route; requires an approved partner credential, an external reference, bounded evidence metadata, and replay protection.
- Review/dispute: restricted to the approved review role; records the reviewer, reason, policy version, and resolution timestamp.
- Public point issuance: a transaction can settle only when the evidence state, partner, funding allocation, and point budget all pass in the same database transaction.

### Regression requirements

- Owner reports remain self-reported in every response and receipt.
- A device credential cannot create partner evidence.
- Duplicate partner submissions cannot award points twice.
- Rejected, disputed, and stale evidence cannot settle value-bearing points.
- Concurrent owner report, partner confirmation, and redemption attempts produce one consistent ledger result.

## 2. Funded offers and fulfillment

### Offer lifecycle

Replace the current `isActive`-only public meaning with explicit states:

| State | Entry condition | Exit condition |
| --- | --- | --- |
| `draft` | Operator creates the offer. | Funding/inventory and partner terms are attached. |
| `funded` | A funding or inventory reservation is recorded with an expiry and cap. | Operator publishes it or cancels it. |
| `active` | Funding, fulfiller, eligibility, support, expiry, and refund terms are valid. | Expiry, cancellation, or budget exhaustion. |
| `redeemed` | A settled point debit exists. | A fulfillment record is opened; the ledger receipt is immutable. |
| `fulfilled` | The fulfiller supplied a delivery or completion reference. | Terminal unless a separate dispute is opened. |
| `failed` | Fulfillment could not complete or the offer expired after debit. | Explicit compensating refund settles, or an operator dispute remains open. |
| `cancelled` / `expired` | Operator or policy ended availability. | No new debit; existing settled redemptions remain recoverable. |

### Data changes

- Extend offers with funding status, reserved amount or inventory, funding reference, fulfiller identity, eligibility terms, expiry, support route, and refund policy version.
- Add a redemption-fulfillment record keyed to the settled transaction. It contains only the minimum owner-facing delivery reference and bounded status history.
- Keep the signed redemption receipt separate from fulfillment status. Receipt state cannot be changed by a delivery callback.
- Add an immutable compensating transaction type or a dedicated settlement record for refunds. Never edit the original debit.

### API and authorization

- Public catalog returns only `active` offers with valid funding and future expiry.
- Operator catalog actions validate the funding reservation before activation.
- Redemption creates the existing idempotent debit and a `redeemed` fulfillment record atomically.
- Fulfiller callbacks are authenticated, replay-safe, and may move fulfillment only through allowed transitions.
- Failed fulfillment requires an explicit operator or policy-driven compensating settlement. It must be idempotent and preserve the original receipt.

### Pilot gate

Start with one named partner, one fixed budget, one offer, and a test path for success, expiry, delivery failure, duplicate callback, lost response, and refund. Do not activate real-value offers until all paths are witnessed in staging.

## 3. Invitation registration, verified email, recovery, and privacy

### Account states

Add explicit account-access state without changing the current owner session contract:

- `invited`: invitation token exists and has not expired or been consumed.
- `registered_unverified`: account exists but email ownership is not confirmed; no value-bearing flow is available.
- `verified`: email ownership is confirmed; normal invited-pilot access is available.
- `suspended`: sign-in and value operations are blocked by an explicit security action.
- `deletion_pending` / `deleted`: deletion workflow is tracked; source records required for financial or audit obligations are retained according to policy and removed from owner-facing access.

### Data changes

- Add a hashed, single-use invitation record with issuer, expiry, intended email if applicable, and consumption timestamp.
- Add a hashed, single-use email-verification token with expiry, purpose, attempt limits, and consumed timestamp.
- Add `emailVerifiedAt`, access state, and privacy-policy version acceptance to the owner account.
- Keep the current offline recovery code as a separate user-held factor. Store only its hash.
- Add export/deletion request records with status, requester, timestamps, retention/legal-hold decision, and completion evidence.

### API and rollout

- Registration requires a valid invitation while the pilot gate is active.
- A newly registered account must verify the email before device-value and redemption flows are enabled.
- Verification and recovery responses must not reveal whether another email is registered. Apply the existing shared limits plus token-specific limits.
- Add verified-email recovery only after an email provider, delivery monitoring, token TTL, abuse handling, and support procedure are selected. The offline code remains available; losing both factors has no promised self-service recovery path.
- Publish export, deletion, retention, abuse contact, and recovery limitations before opening the pilot.

### Regression requirements

- An invitation cannot be reused, guessed, or used after expiry.
- An unverified account cannot claim value-bearing codes, recycle for public-value points, or redeem funded offers.
- Email verification and recovery revoke sessions according to the existing account-version rules.
- Recovery and registration remain resistant to account enumeration and cross-instance rate-limit bypass.
- Deletion does not erase retained ledger, obligation, or audit evidence outside the approved retention policy.

## 4. Backup, restore, and signing-key recovery

### Approved operating targets

- **RPO:** at most 15 minutes.
- **RTO:** at most 4 hours.
- **Backup:** encrypted automated database backups with point-in-time recovery where supported.
- **Keys:** signing-key versions archived separately under separate access controls.
- **Restore:** isolated-destination rehearsal quarterly and after material database or signing-key changes.

### Evidence package

Every witnessed restore records the consistency point, backup identifier, source revision, restore destination, start/end times, observed loss window, recovery time, operator, and approval. Verification must include users, devices, transactions, redemptions, sessions, audit head/tail, hash integrity, retained obligations, dispositions, indexes, and receipt-key availability. The restored copy is restricted and disposed of under policy.

The current disposable restore drill remains useful local evidence but does not close this provider-witnessed gate.

## 5. Least-privilege administrator security

### Roles

Replace the public meaning of the shared `isAdmin` flag with explicit roles:

- `catalog_operator`: offer lifecycle, funding metadata, and fulfillment administration.
- `retirement_operator`: allowlisted historical metadata and password-confirmed dispositions.
- `ledger_auditor`: aggregate global ledger-integrity reads only.
- `access_administrator`: provisioning, revocation, role review, and emergency-access workflow; no owner/device history access.

Legacy `isAdmin` accounts must be migrated to an explicitly reviewed role set before public administration. During migration, keep the private evaluation's current behavior but do not treat the legacy flag as public-launch security evidence.

### Authentication and oversight

- Require individual administrator accounts and phishing-resistant MFA, preferably WebAuthn/passkeys.
- Remove administrator recovery through ordinary owner recovery. Require a separate access-administrator procedure with dual approval for emergency access.
- Record role grants, revocations, MFA enrollment, emergency access, and access reviews in an append-only operational audit.
- Review access at least quarterly and after personnel or partner changes.
- Preserve the existing API boundary: no owner lookup, device lookup, event-level sync filters, or individual account histories.

### Regression requirements

- Each role can access only its documented endpoints and actions.
- A catalog operator cannot dispose retired records; a retirement operator cannot edit offers; a ledger auditor cannot write.
- MFA is required for administrator sign-in and sensitive actions in the public environment.
- Revoking a role or emergency session invalidates access across instances.
- Existing operator privacy tests remain and expand to cover each role.

## Implementation order and gates

1. **Schema and authorization foundation:** account states, roles, invitations, evidence records, offer lifecycle fields, and migration/backfill behavior on an isolated restore.
2. **Recycling evidence:** owner/partner evidence transitions, review/dispute controls, and value-bearing settlement guard.
3. **Funded offers:** funding reservation, fulfillment record, delivery callbacks, and compensating settlement.
4. **Registration and privacy:** invitation pilot, email verification, recovery delivery, export/deletion, and abuse controls.
5. **Administrator security:** role migration, MFA, access administration, operational audit, and least-privilege tests.
6. **Operational evidence:** backup tier, witnessed restore, key archive recovery, alerts, staging isolation, deployed acceptance, and physical-phone checks.

Each phase requires typecheck, lint, focused tests, full tests, migration rehearsal, and an independent review of its state transitions before the next phase. Public registration and real-value offers remain disabled until F01–F05, F08–F09, F11, and F12 have their documented external evidence; F06, F07, and F13 must also be resolved before public point issuance or historical adjustment.
