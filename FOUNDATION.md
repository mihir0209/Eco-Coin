# Eco-Coin foundation contract

## Status and scope

This contract describes the current private evaluation. See [README](README.md) to run it, [Platform redesign](PLATFORM-REDESIGN.md) for architecture decisions and [Operations](OPERATIONS.md) for release and recovery procedures.

An owner can register a device, review reported values, record recycling and spend account points. A public service would need independent evidence of physical recycling, an issuer for manufacturer codes and a funded way to deliver rewards. Those decisions are open.

### Actors and authority

| Actor | Authority | Not authorized |
| --- | --- | --- |
| Anonymous visitor | Register, sign in or reset a password with a saved owner code | Select a session owner, mint points, grant roles |
| Account owner | Read own data, rename devices, claim a code, declare recycling, redeem, manage recovery, revoke sessions, rotate own device credentials | Edit balances/health/roles directly, inspect another owner, certify recycling |
| Device credential holder | Submit a version-1 HMAC batch for that device | Act for another device or account, change point value or owner |
| Catalog administrator | Manage active catalog through authenticated admin routes | Assert that a debit proves delivery |
| Retirement administrator | Export allowlisted history and approve bounded, password-confirmed final dispositions | Delete original evidence, invent core credit from nominal external positions |
| Trusted database operator | Provision admin and migrate indexes via explicit CLI | Treat database access as an ordinary product role |

One `isAdmin` flag grants both administrative roles and access to the complete sync audit. An owner can obtain their own device secret, so a valid device signature cannot establish independent recycler approval.

## Product decisions

- Eco-Coins are nontransferable application points. They have no cash conversion, external settlement or carbon certification.
- A trusted operator provisions manufacturer codes in the database. There is currently no manufacturer identity, import approval or issuance console. The suffix/value is not independently validated against a manufacturer.
- Claiming a code credits its stored value once. Declaring its device recycled credits that device value once more. This evaluation policy has no external funding behind it.
- Recycling is irreversible. Owners can confirm a recycling report for any active device. Health is informational. Neither the dashboard nor the signed device path verifies physical recycling.
- Health and performance start at 100. Battery health starts at 100 where applicable. Device reports can change those metrics. Registration sets the lifespan estimate to `36+ months`. Each recycling report adds an estimated 0.5 kg to the CO₂ counter. The app does not measure emissions or predict lifespan.
- Catalog redemption commits points and a signed settlement receipt. There is no shipment, coupon, donation, stock reservation, refund or fulfillment state. Only clearly disclosed evaluation offers may be used until those contracts exist.
- Historical records, balances and obligations survive source retirement. Git history changes have no effect on stored data.

## Domain transitions and invariants

### Identity and sessions

Registration hashes the password with scrypt. Successful password verification also migrates legacy plaintext. The browser receives a seven-day HTTP-only, SameSite=Strict cookie with Secure enabled in production. The server stores a token hash, expiry and account version. It checks expiry, version and the account's current role on every authenticated request. Older accounts and sessions default to version zero.

- **Current session.** Sign out deletes the current session and clears the cookie.
- **All sessions.** Password-confirmed sign-out everywhere, password recovery and administrator provisioning each increment the account version and delete the account’s sessions in one transaction. A login that finishes late with an older version cannot restore access. Provisioning also clears any recovery code.
- **Recovery.** An ordinary owner can confirm their password to create, replace or remove one single-use offline code. The server returns 24 random bytes as 48 hexadecimal characters once and stores only the SHA-256 hash. An email plus the saved code can reset the password. Reset consumes the code, revokes all sessions and requires a fresh sign-in. There is no emailed reset link, administrator self-recovery or fallback for a lost password and code.
- **Shared limits.** Each fixed five-minute window permits 10 login, 4 registration and 6 recovery attempts per normalized email, plus 12 password confirmations per account ID. Each operation also has a shared limit of 200 attempts per minute. MongoDB counters include successful attempts and store a digest of the identity. Excess attempts return `429` with `Retry-After`. Window boundaries and session expiry work independently of delayed database cleanup.

See `lib/auth.ts`, `lib/account.ts`, `lib/auth-limits.ts`, `lib/password.ts` and `scripts/provision-admin.js`. The auth, recovery, user and operator tests cover these transitions. `scripts/smoke-browser.js` checks registration limits across two servers and revocation across two browser contexts.

### Manufacturer code and device

The dashboard sends the displayed owner ID with each manual or QR claim. The session determines ownership. A changed account returns `409` before the claim. Older clients may omit this check. One transaction claims the code, creates the device, increments the owner’s registration count and balance, and records an earn entry. An unknown code returns `404` and a duplicate returns `409`. If the response is lost, check Devices and History before trying again.

Recording recycling sets the timestamp, credits points, increments the recycling and CO₂ counters, records the transaction and dismisses the device's alerts together. The browser and signed sync use the same settlement function. Repeating the action cannot credit again. A rename changes only the name. `devicesOwned` counts all registrations. The dashboard counts active devices separately.

See `lib/settlement.ts`, `app/api/devices`, `models/DeviceCode.ts`, `tests/api/devices.test.ts` and `tests/settlement.test.ts`.

### Device credentials and synchronization

An active device needs password-confirmed rotation before its first sync. Rotation sets the protocol version and timestamp, returns a fresh 32-byte secret once and invalidates the prior secret. Registration and device lists omit secrets. There is no separate revocation endpoint. Sync cannot return a recycled device to active use.

`POST /api/sync` accepts `{envelope:{version:1,deviceId,timestamp,nonce,events:[{type,payload,timestamp,nonce}]},signature}`. HMAC-SHA256 covers the complete canonical envelope with the `eco-coin-sync-v1` prefix. The maximum size is 256 KiB with 1–100 events. Every nonce is unique and 16–128 characters long. Timestamps use integer milliseconds. New envelopes must be within ±300 seconds of server time. Events may be up to 30 days old or 300 seconds ahead. Metrics must be finite and within 0–100. A batch cannot supply an owner or point value.

The batch and event audits, device changes, points and stored response commit or abort together. Envelope and event nonces share a global namespace. An exact committed retry with valid credentials returns the original result even after the freshness window expires. Changed content, cross-device nonce reuse or partial overlap rejects the whole batch. After credential rotation, check the original result with the owner before resubmission.

The transactional audit head serializes appends. Preserve historical canonicalization, hash formulas and signed empty objects. Integrity checking detects inconsistencies with stored hashes. It cannot detect a database administrator rewriting both data and hashes consistently.

Owner `GET /api/sync` remains scoped to devices owned by the signed-in account. Administrator `GET /api/sync` accepts no query parameters and returns only aggregate global integrity status; it does not return event rows or a device filter. An unavailable integrity check is explicitly `unknown`, never a zero-count or valid result.

See `lib/device_auth.ts`, `lib/audit_ledger.ts`, `app/api/sync/route.ts`, `tests/device-auth.test.ts`, `tests/audit-ledger.test.ts`, `tests/api/sync.test.ts` and the device tests in `tests/adversarial`.

### Points and redemption

Settlement functions own point changes. Registration and recycling use stored values. The stored numeric balance can include historical fractional credits. Reconstructing it from incomplete history would lose information.

**Offer prices** must be numbers from 0 through `Number.MAX_SAFE_INTEGER` in whole points. Catalog creation, price edits, listing, lookup and new redemptions apply the same rule. `models/Reward.ts` preserves the stored value without numeric casting, so a malformed BSON object, `true` or `"100"` cannot become a price. Invalid historical rows stay intact and unavailable for new redemptions. A committed retry uses its original settlement.

**Earnings** sum positive `earn` and `recycle` entries with settled or absent legacy status. They exclude pending and failed entries, spending and credits labeled `Legacy disposition: `. Month boundaries use server time. **Balance** comes directly from the owner record. **History** shows transactions including non-earning entries. The dashboard loads ten entries, then `lib/history.ts` retrieves older rows by timestamp and ID in descending order. The cursor must belong to the same owner and filter. Retry keys and internal settlement snapshots stay out of the listing.

A redemption is identified by `(owner, idempotencyKey)`. With an available offer, sufficient balance and signing configuration, the debit, settled transaction, reward snapshot and HMAC receipt commit together. The same owner, key and reward return the stored result even after deactivation. A different reward with the same owner and key conflicts. Another owner can use the same key independently.

The browser saves the reward, displayed whole-point price and key per owner before sending. Same-owner tabs coordinate reservations and submissions through the Web Locks API and the shared pending record; browsers without Web Locks cannot safely start or retry a redemption. A new request must match that expected price inside the debit transaction; a changed price returns `412` without spending points and the catalog refreshes. Existing API clients may omit the price for compatibility. Older saved browser requests send explicit `null`, which can restore an existing receipt but cannot create a new debit. A stale tab submitting after an account switch receives `409` and retains the pending request. An uncertain result blocks new redemptions in that dashboard. Reloading or resetting a password leaves the request recoverable in the same browser. Retry the original key under the original owner. The stored `newBalance` describes the time of settlement, so the dashboard refreshes the current balance. A historical incomplete receipt requires operator reconciliation.

Malformed stored device credits are not coerced. They are shown as unavailable and cannot be recycled until reviewed; a malformed manufacturer award aborts the entire claim. Legitimate zero and historical fractional credits remain valid.

See `lib/settlement.ts`, `models/Transaction.ts`, `app/page.tsx`, the dashboard, transaction and reward API tests, `tests/adversarial/reward_double_spend.test.ts` and the [browser procedure](OPERATIONS.md#reproducible-local-gates).

### Retired obligations

An administrator reviews the historical snapshot, prior partial writes, external settlements and beneficiary agreement before a password-confirmed [final disposition](ONBOARDING.md#retirement-operator-request-contract). Original records remain intact. A stale snapshot, missing beneficiary, invalid amount or incompatible retry leaves no partial credit. Identical concurrent requests settle once. An exact retry of a previously committed disposition returns its original journal even when an older rule allowed a rounded or higher-precision payout.

- New payouts allow up to four decimal places. Validation converts decimal amounts to integer ten-thousandths. Active stakes retain the original maturity, yield and 15% early-withdrawal terms, including their original cent calculations.
- Buy refunds require consistent quantities and an exact whole result for `escrowCoinsLocked × remainingKwh / unitsKwh`. For example, `100 × 6 / 10` returns 60. `101 × 6 / 10` would owe 60.6, so the API returns `409` without creating a journal or credit. No second disposition can pay a rounding difference. Sell orders receive no core points.
- Vaults must allocate all unreleased funding within the stored beneficiary caps. Other nominal and external records cannot issue core points.

See `lib/retirement.ts`, `app/api/admin/retirement/route.ts` and `tests/retirement.test.ts`. The API cannot independently verify written approval or consent.

## Trust boundaries and security requirements

| Boundary | Existing control | Required operational evidence or gap |
| --- | --- | --- |
| Browser -> routes | Server cookie, owner scope, field allowlists, bounded JSON, configured production origin and same-origin writes | Verify external Host and protocol handling through the deployed proxy |
| Anonymous -> authentication | Password verification, shared counters and single-use owner recovery | Evaluate real traffic limits, email ownership, recovery without a code and administrator recovery |
| Credential holder -> device | Canonical versioned HMAC, exact identity, bounded batches, nonce uniqueness | Secret custody, revocation response and physical evidence are separate |
| Routes -> MongoDB | Transactions, uniqueness, explicit URI, fail closed | Replica set, least-privilege users, network isolation, TLS, backup restore proof |
| Operator -> admin | Trusted CLI, per-request role, disposition password | Controlled operator identity, access review, admin MFA/segregation not implemented |
| Database -> receipts/audit | Stored response and HMAC/hash linkage | Key custody, versioning and independently held checkpoints |
| History -> retirement credits | Allowlist, snapshots, caps, unique journal | Independently held approvals and partial-write reconciliation |

Never log passwords, cookies, device secrets, signatures, raw bodies, signing keys or credential-bearing URIs. Operational telemetry should use request ID, route, status, duration and bounded error class. Redact user identifiers according to the chosen privacy policy. The application does not yet provide a complete operational event/alert pipeline.

## Current-to-target gap register

Status is deliberately distinct from priority. A document or passing test does not close a deployment or business gate.

| ID | Priority / state | Evidence and consequence | Exit criterion / accountable role |
| --- | --- | --- | --- |
| F01 | P0 / decision approved; implementation and evidence required | Self-reports and signed device events can award recycling points without a recycler | Implement the approved evidence, recycler identity, review, dispute and funding policy before valuable rewards |
| F02 | P0 / decision approved; implementation and evidence required | The receipt records the points spent. The app has no delivery service. | Implement funded offers, stock, delivery, expiry, disputes and compensating refunds; test fulfillment before real offers |
| F03 | P0 / policy approved; implementation and deployment evidence required | Shared limits and owner recovery passed local two-instance acceptance | Implement invitation, ownership verification, recovery, deletion and traffic policy; accept them in deployment |
| F04 | P0 / broader deployment evidence required | The owner-approved canonical Vercel app uses fresh named Atlas M0 storage, TLS and fresh scoped credentials/origin/signing configuration. Anonymous ingress and live account/device/receipt/recovery flows were exercised on 23 December 2026. | Operator retains exact per-revision acceptance in the private manifest and demonstrates staging isolation before broader use; a provider response alone is not app acceptance |
| F05 | P0 / targets approved; provider recovery evidence required | The disposable cold restore drill passed locally. The new free Atlas M0 reports provider backup disabled. | Establish the approved backup targets and controls, witness restoration, measure recovery time and loss window, and verify obligations and signing keys |
| F06 | P1 / specification required for public launch | A trusted database operator supplies codes | Product/operator defines issuers, point budgets, code distribution, revocation and audit |
| F07 | P1 / design required | Historical balances include fractional credits and lack an opening checkpoint | Finance/operator establishes precision, adjustment authorization and reconciliation while preserving source evidence |
| F08 | P1 / operational integration required | Atlas owner-email alerts are configured for no primary, blocked writes and connection utilization, but delivery is unwitnessed. Incident ownership and privacy retention remain open. | Operator verifies alert delivery and sets on-call contact, data retention/export/deletion/hold policy and incident drills |
| F09 | P1 / policy approved; implementation and test required | One admin role, no MFA or administrator self-recovery | Implement and test privilege separation, phishing-resistant multi-factor authentication and administrator recovery |
| F10 | Complete / hosted execution passed | [Hosted core release gates](https://github.com/mihir0209/Eco-Coin/actions/runs/51268829841) passed on the first fresh deployment source, `3a83c41dec95b85df04ece57abf6bb5234fa89cb` | Retain run evidence for the published revision; rerun after material changes |
| F11 | P1 / operators and partners unresolved | Vercel production hosting accepted; database operator, DNS ownership and fulfillment partners unspecified | Owner identifies operators, remaining providers and any required communications service |
| F12 | P1 / physical-phone acceptance open | Local Chromium covers response loss, reload, account switching and password reset. The deployed HTTPS HTTP exercise preserved the original receipt across retries and account recovery. | Complete per-revision deployed acceptance and exercise real phone cameras; HTTP and simulated-camera checks are not physical-phone evidence |
| F13 | P1 / operator reconciliation required | New fractional buy refunds stop before any write. Existing journals stay retrievable. | Finance/operator reviews affected orders and agrees on treatment of fractions with beneficiaries |

The approved defaults and accountable decision owners for F01–F09 and related launch prerequisites are in [Public launch decisions](PUBLIC-LAUNCH-DECISIONS.md). Approval closes the decision step; implementation and external evidence gates remain open.

## Implementation readiness

The [local release procedure](OPERATIONS.md#reproducible-local-gates) runs the full suite, cold restore, production build, repeatable persistent demo restart and disposable HTTP and HTTPS checks without operational credentials. A read-only aggregate reconciliation report, restore checkpoint and deployment preflight are available for operator rehearsals. Those results apply to the private evaluation.

`npm run ops:ingress` adds credential-free checks through the deployed HTTPS origin. It rejects provider redirects rather than counting them as app acceptance. Its anonymous requests do not establish database readiness or replace signed-in acceptance, a provider restore or physical-phone checks.

Before enabling public point issuance, recycling verification or fulfillment, implement the approved F01–F03, F05 and F09 policies, resolve F06/F07, translate them into state transitions and migrations, and use independent review to check the specification. Keep the evaluation disclosures until the corresponding external operations exist.

The repository’s `.agents/resources` and `.agents/skills` point to unavailable Linux paths in this checkout. Independent reviews covered the decisions below. The referenced EGM document templates were unavailable.

## Independent review resolutions

- Stale-tab review led to owner checks before settlement and a browser test that recovers a committed receipt after a session change. Account versions also invalidate sessions created late from a pre-reset login.
- Accounting review found a fractional buy refund that could close at 60 instead of 60.6. The exact-remainder check now stops that disposition. Earnings tests distinguish 220 earned points from an inflated 390 that included pending, failed and legacy adjustments.
- Release review led to disposable fixtures, isolated child environments, a separate HTTPS browser check and a cold restore comparison before Mongoose can recreate missing indexes. The restore test checks the saved replica configuration and detects a missing audit head, lost outstanding order, dropped redemption index and changed balance.
- Integration review found that preflight needed to reject non-simple index collation. Owner-flow reviews also found overlapping tab reservations and retries; the browser now holds an owner-scoped Web Lock through submission and definitive cleanup, and a busy tab submits nothing. Regressions cover changed index collation and held redemption responses across shared-storage tabs.
- Zero-context review of the ingress-check proposal required streamed-byte limits, bounded cleanup, precise MIME/cache directives and sanitized outer errors. Those controls are implemented and tested. The check labels HTML reachability narrowly, never bypasses provider protection and makes no database-health claim. The EGM templates remain unavailable in this checkout.
