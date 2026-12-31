# Release and recovery operations

## Release boundary

Use this runbook for the evaluation app, including its owner-approved Vercel production deployment. A provider's Production label does not establish readiness for valuable rewards or a public service. [Foundation](FOUNDATION.md#current-to-target-gap-register) tracks those remaining business and operational decisions. The local checks use disposable data and do not publish anything.

## Reproducible local gates

Use Node.js 24 LTS and npm. Start from a checkout without operational credentials or a running dev server. All smoke checks refuse `.env`, `.env.local`, `.env.production` and `.env.production.local` because Next.js would load them into the test servers. `.env.example` can stay. No account, database or signing key needs to be supplied.

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run smoke:production
npm run smoke:restart
npm exec -- playwright install chromium --only-shell
npm run smoke:browser
npm audit --omit=dev
```

The first run may download npm packages, MongoDB and Chromium. The production build bundles its fonts from npm. The browser check needs OpenSSL with `req -addext` on `PATH`, or the OpenSSL installation in Git for Windows. On Linux, `npm exec -- playwright install --with-deps chromium --only-shell` also installs browser system dependencies. The advisory check needs registry access.

| Check | What it establishes |
| --- | --- |
| `npm test` | Vitest runs all discovered tests. `tests/setup.ts` selects disposable replica sets. The suite includes migration reruns, insert-only seed behavior and a cold restore. |
| `npm run smoke:production` | One production server and a fresh replica set exercise account creation, login, origin checks, owner isolation, one-time claim and recycling, redemption retry and logout over loopback HTTP. This client forwards cookies manually. |
| `npm run smoke:restart` | Restarts the persistent WiredTiger demo replica and production app, verifies the saved replica configuration before reseeding, and recovers the same signed receipt without changing the original account or records. |
| `npm run smoke:browser` | Chromium uses local HTTPS with two production servers sharing one disposable database and a generated signing key. It exercises Secure cookies, shared registration limits, camera denial, a simulated QR camera, scanner cleanup, price changes, saved and legacy requests, invalid device credits, missing Web Locks, overlapping same-owner tab reservations and retries, interrupted redemption, account switching, recovery, history and global sign-out. |
| `npm run smoke:browser -- --screenshots` | Runs the same browser check and writes masked images to the temporary directory printed at startup. Inspect the 320, 375, 768 and 1440 pixel views, including dialogs and expanded receipts. |
| `npm run db:reconcile` | Reads one consistent database snapshot and prints counts only for balance classes, invalid reward prices and historical buy-order dispositions. It never writes or recommends an automatic adjustment. |
| `npm run db:checkpoint -- capture <new-file>` / `verify <file>` | Captures collection names, counts and separate raw-BSON document/index digests without record contents. Verification reports only the number of changed collections. The checkpoint file must be new for capture and stored separately from the backup. |
| `npm run ops:preflight` | After migration, checks the exact HTTPS origin, signing-key length, named database, real transaction read and only the indexes owned by `db:migrate`. It is read-only. |
| `npm run ops:reinstate-evidence-offsets` | Dry-runs missing ledger reinstatements for rejected partner evidence that already has a dispute reversal and prior debt offsets. It never changes owner balances. |
| `npm run ops:ingress` | Uses only `ECOCOIN_ORIGIN` for three credential-free HTTPS GETs. Requires HTML on `/login` and uncached authentication errors on the session and dashboard endpoints. Redirects fail instead of following a provider sign-in or a different host. |
| `npm run ops:launch-gate` | Fails closed unless public-mode configuration explicitly enables invitation registration, privacy acceptance, partner-evidence issuance and funded fulfillment. It does not claim partner, backup, physical-device or deployment evidence. |

Each smoke check starts and stops its own processes. The HTTP and browser fixtures award 100 points at claim and recycling; the 50-point offer leaves 150 and one redemption entry. The restart drill uses the persistent demo's 100-point offer and leaves 100. In the browser run, the offer price changes before a click, an older pending request checks for a receipt without spending, and malformed device credit is shown as unavailable. Two same-owner tabs then retry a saved request while its rejection response is held; only one request may be submitted. When both tabs click a valid offer while its response is held, one saved intent must produce exactly one HTTP request and one debit. The browser loses that committed response, reloads, switches accounts and resets the original password before retrying. The retry must return the same receipt, the second account must stay at zero and the receipt must still open after 21 newer entries push it onto the third page.

Operator rehearsal commands need access to a named, isolated replica set. They are not part of the no-credentials local release gates above. For example, after setting `MONGODB_URI` to the isolated restore URI in the process environment, run `npm run db:reconcile` for a read-only aggregate report or `npm run ops:preflight` after migration. Capture a checkpoint to a new file and verify it against the restored target with `npm run db:checkpoint -- capture <new-file>` and `npm run db:checkpoint -- verify <file>`. Do not put credentials on the command line, overwrite an existing checkpoint or store checkpoint metadata only alongside the backup.

For the one-time evidence-ledger repair, first run `npm run ops:reinstate-evidence-offsets` against the intended isolated database and review the dry-run counts. If the history contains matching records, run `npm run db:migrate` and then `npm run ops:reinstate-evidence-offsets -- --apply`. The backfill inserts one positive reinstatement per missing offset and does not alter owner balances; it is safe to rerun after a partial process failure.

[GitHub Actions](.github/workflows/core.yml) uses read-only repository permissions, the npm cache and no application secrets. It runs on pull requests, pushes to `main` or the CI-only branch `chore/private-evaluation-hosted-ci`, and manual dispatch. Hosted CI passed on `c4794bf02c814691965ee22bbe14c1566e8a7f30`, both [before](https://github.com/mihir0209/Eco-Coin/actions/runs/51093769375) and [after](https://github.com/mihir0209/Eco-Coin/actions/runs/51101596655) it became `main`. The preview-disabled CI branch remains available for release follow-up checks.

Before any push, inspect connected deployment integrations. The [Vercel configuration](vercel.json) disables automatic deployments for the CI-only branch; `main` retains the existing Vercel production integration. On 22 December 2026 the owner accepted the existing deployments and continuation on production. Do not cancel or remove them as part of this release follow-up. Do not treat an apparently unused deployment as an empty database.

### Public-launch foundations

The repository now contains gated foundations for the next tranche:

- `POST /api/devices/report-recycling` records an owner report as `owner_reported`; it never issues public-value points.
- `POST /api/partner/evidence` accepts only approved-partner bearer credentials and replay-safe external references.
- `GET/POST /api/admin/evidence` separates review from issuance. Issuance requires confirmed partner evidence, verified owner email and remaining partner point budget.
- `POST /api/admin/partners` creates an approved partner credential once; store the returned credential outside the repository.
- `POST /api/admin/funding` reserves and activates funded offers with expiry, named fulfiller, eligibility, support and refund-policy fields.
- The public pilot currently accepts only reserved inventory units. Cash-backed reservations remain blocked until the points-to-currency conversion and reconciliation policy is approved.
- `POST /api/partner/fulfillment` accepts replay-safe callbacks bound to the reserved partner; `POST /api/admin/fulfillment/refund` creates a compensating refund transaction without editing the original debit.
- `POST /api/auth/privacy/export` and `/api/auth/privacy/delete` provide owner-scoped privacy workflows; `/privacy` publishes retention and recovery limits.
- `/operator/mfa` and the `/api/auth/mfa/*` routes provide WebAuthn enrollment and step-up verification for public operator sessions.
- Before changing `ECOCOIN_ACCESS_MODE` to `public_pilot`, provision at least two reviewed access administrators while the service remains private-evaluation-only. Each administrator signs in, opens `/operator/mfa`, and requests initial enrollment. A different access administrator approves the request at `POST /api/admin/mfa-enrollment`; the target enters the one-time grant on `/operator/mfa`. The first administrator may enroll after the second is provisioned, then approve the second administrator’s request. Existing-credential recovery must be opened by a different administrator and approved by a third distinct administrator; approval revokes all credentials and sessions before issuing its one-time grant. The private-evaluation-only `mfa-bootstrap` provisioning command is a one-time fallback for a named reviewed operator with a distinct reviewed access-administrator reviewer; keep its reference and grant outside the repository.
- Production launch-approval signing uses Ed25519 and requires the deployed build to pin the SHA-256 fingerprint of the independently controlled public key in `scripts/launch-approval.js`. The fingerprint is intentionally unset in this checkout, so production public approval fails closed. Test signing keys are accepted only when `NODE_ENV=test`.
- Set `ECOCOIN_ABUSE_CONTACT` to a monitored, owner-approved pilot abuse contact and `ECOCOIN_PRIVACY_POLICY_VERSION` when publishing a policy update. Invitation registration requires a checked privacy-acceptance checkbox and stores the accepted version.

These routes are implementation foundations. Keep `ECOCOIN_PUBLIC_VALUE_ISSUANCE` and `ECOCOIN_FUNDED_FULFILLMENT` disabled until the external F01/F02/F03/F05/F06/F07/F09/F12 evidence package is approved. Run `npm run ops:launch-gate` in the target environment before considering configuration complete.

Vercel reported a completed Production deployment of `c4794bf` at [the deployment URL](https://eco-coin-bv8hkobhw-mihir0209s-projects.vercel.app). Anonymous HTTPS requests to `/`, `/login`, `/api/auth/session` and `/api/dashboard` redirected to the provider sign-in gate. This confirms the provider responded, not that Eco-Coin, its database or authenticated workflows passed acceptance. No production account or record was changed by these checks.

### Hosted evaluation — 23 December 2026

The owner-approved canonical app is **https://eco-coin-bice.vercel.app**. A fresh, free Atlas M0 replica set now holds the named evaluation database. Its index migration and transaction preflight passed before fixtures were created. No previous database contents or old Vercel secret values were reused. Vercel and the package manifest both select Node.js 24; production installs use `npm ci`. [Hosted CI](https://github.com/mihir0209/Eco-Coin/actions/runs/51268829841) passed for the first fresh release, `3a83c41dec95b85df04ece57abf6bb5234fa89cb`.

The initial live HTTP exercise established secure sign-in, rejection of missing/foreign write origins, one-use device registration and recycling, a 50-point redemption, retrying its original receipt without another debit, three matching History entries, password recovery, rejection of a reused recovery code and session revocation. It also found that successful sign-out lacked an explicit cache directive; the logout handler now sets `Cache-Control: no-store`, with regressions for present and absent sessions. Each published revision still needs ingress and authenticated acceptance. Exact deployment identifiers, revisions, timestamps and final acceptance state are retained in the owner-only release manifest.

The evaluation began with three clearly labeled, non-fulfilling offers and seven privately generated device codes. The live exercise consumed one code and left the dedicated account with 150 points, one self-reported recycled device, three immutable transactions and six unused codes. Preserve those transactions and the existing receipt during follow-up checks. Do not reseed, reset balances or generate another debit to repeat acceptance. Account access, its offline recovery code and unused device codes belong in the protected recovery bundle, never this repository.

The owner approved public Atlas network ingress for Vercel's dynamic egress; TLS and a database-scoped user remain required. The temporary catalog administrator was demoted and its sessions revoked. Atlas owner-email alerts are configured for no primary, blocked writes and connection utilization; delivery has not been witnessed. M0 reports provider backup disabled. A provider-witnessed backup/restore and physical-phone camera acceptance remain open. This deployment is an evaluation, not a valuable-reward or public-service readiness claim.

## Deployed ingress check

Set `ECOCOIN_ORIGIN` in the process environment to the operator-approved canonical HTTPS origin, with no path, query, credentials or trailing slash, then run:

```sh
npm run ops:ingress
```

Use a trusted Node.js 24 runtime without TLS-disabling settings or custom request preloads. The command does not load environment files, import application/database modules, accept credentials, send cookies, submit writes or follow redirects. It makes at most three fixed GETs, stops at the first failure, limits each request and body read to ten seconds, and caps each API body at 4 KiB. Output never includes the supplied origin, response bodies, redirect targets or raw network errors. Provider access logs and other incidental request effects may still occur.

Passing means `/login` returned HTTP 200 HTML and both `/api/auth/session` and `/api/dashboard` returned the expected `401` authentication error with `Cache-Control: no-store`. HTML alone does not prove page identity or usability. The anonymous API handlers reject missing session cookies before connecting to MongoDB; a passing probe therefore does **not** establish database health, deployment version, authenticated workflows, write-origin handling, phone-camera support, monitoring or restore readiness.

A provider-protected deployment fails this check. Use the approved canonical app origin if it differs, or have the owner complete acceptance through normal authorized provider access. Do not disable protection or supply bypass tokens to make the probe green. The older deployment checked on 22 December stopped at this provider boundary; the canonical alias passed all three ingress requests on 23 December after the fresh deployment.

The 22 December 2026 run against the recorded deployment exited with status 1 at its first redirect and sent no subsequent checks. This was the expected provider-boundary result, not a passing app-health check.

## Staging setup and production-mode browser acceptance

Give staging and production separate databases, credentials, signing keys and device data. Verify database TLS, network access and replica-set transaction support. Configure the following values privately for each application instance in the same environment.

| Variable | Required value |
| --- | --- |
| `MONGODB_URI` | The intended replica set with one explicit database in the URI path. The app, migration, administrator provisioning and demo seed reject a host alone, `/` or `authSource` alone. |
| `ATTESTATION_SECRET` | A signing key generated from at least 32 random bytes. Keep the same key across instances and retain access to previous keys for receipt verification. |
| `ECOCOIN_ORIGIN` | The exact public-facing HTTPS origin, including any nonstandard port and no trailing slash, such as `https://evaluation.example.test`. The HTTP check uses a generated `127.0.0.1` origin on loopback. |

Start the build with `npm start` behind the intended HTTPS proxy. Preserve the external host and scheme and normalize forwarding headers there. Verify that the app accepts requests from the configured origin and rejects browser writes from a missing or different origin. Verify the actual proxy handles host, port, protocol and forwarding information correctly. Keep staging access private.

Use dedicated evaluation accounts and devices to check the deployed build.

- Register, sign out, try a wrong password, sign in again and reload. Confirm that the profile returns without credential fields. Confirm the [shared limits](FOUNDATION.md#identity-and-sessions) apply across instances.
- Set up a recovery code and use it once. Check that both browsers require sign-in and the old code stops working. Save a new code. Check that **Sign out everywhere** also ends both sessions.
- Register a designated one-use manufacturer code. Confirm one device, one earn transaction and the expected points. Repeat the claim and check the balance stays the same. On a physical phone, check camera permission, denial, manual entry, QR scanning and camera shutdown after closing the dialog.
- Verify another account cannot view/mutate the device. Rotate credentials with password, reject the previous key, submit a correctly signed bounded batch and confirm historical hashes remain verifiable.
- Record recycling once and confirm one recycle transaction and alert dismissal. A repeated report must leave the balance unchanged.
- Redeem a disclosed evaluation offer. Deliberately interrupt the successful response using browser network tooling, reload and retry the persisted pending action. Confirm exactly one debit, the original receipt, no pending lock after confirmation and refreshed current balance.
- Leave a pending redemption in account A's tab, switch another tab to account B, then retry from A's stale tab. It must reject the account mismatch without debiting B or deleting A's pending intent. Sign back into A and confirm the original result with its original key.
- Read older entries and open a settled receipt. Check that the evaluation copy explains self-reports, estimated values and the limits of redemption.

Record the source and artifact identifiers, runtime, command results, environment name, migration and backup IDs, observed proxy behavior and operator in a restricted release record. Omit credentials, recovery codes, signatures, connection strings and raw requests.

## Existing database migration

1. Stop application writes and scheduled writers. Inventory collections, indexes, counts, retired obligations and the current audit tail and head. Confirm the target database name privately.
2. Take a consistent, encrypted backup using the chosen database provider's supported snapshot/transaction-consistency procedure. Establish the restore destination and signing-key recovery procedure before changing indexes. Ordinary collection-by-collection dumps without consistency guarantees are not sufficient evidence.
3. Restore that backup into an isolated destination under separate credentials. Keep restored user data out of CI and public test instances.
4. Run `npm run db:migrate` with the restore URI in the process environment. It checks duplicate per-owner redemption keys, creates the replacement unique index, adds the `(userId, timestamp, _id)` history index and the authentication counter expiry index, then removes the obsolete global unique redemption index. Stop on duplicate keys or incompatible indexes and reconcile them while preserving every record.
5. Run the migration twice on the isolated restore. Verify unchanged record counts, preserved unrelated indexes, correct uniqueness, original transaction and receipt data and retained obligations. Test malformed and duplicate histories separately on disposable copies. See `tests/operator-commands.test.ts` for examples.
6. On the isolated restore, run `npm run db:reconcile` for aggregate classification. Review source records and evidence for any unresolved balance or order; this report does not infer opening balances or authorize payouts. Verify original audit hashes and the head. Flag fractional buy refunds that return `409` and historical offers with [invalid prices](FOUNDATION.md#points-and-redemption). The migration leaves those records intact.
7. Run `npm run ops:preflight` against the migrated isolated restore. It requires the exact production HTTPS origin and signing key and verifies a transaction read and migration-owned indexes without writing.
8. After the restore rehearsal, run the same migration on the intended database during the write freeze. To grant administrator access to an existing account, use `npm run admin:provision -- existing-account-email`. Provisioning removes its recovery code, advances its session version and deletes existing sessions atomically. Sign in again. No password goes into CLI arguments.
9. Run `npm run ops:preflight` against the intended migrated database before deployment. Confirm the URI points to the intended named database.
10. Deploy the exact approved artifact, run private acceptance through the actual ingress, then re-enable writers and observe error/latency/duplicate-conflict rates. If a gate fails, keep writes stopped until the rollback decision is explicit.

## Backup, restore and rollback

Run `npm run test:restore` to isolate the local restore drill. It stops a disposable single-member WiredTiger replica set and starts separate copies one at a time on the original loopback port. The drill and `npm run db` share a launcher that initializes a replica set only when MongoDB reports `NotYetInitialized`. The CLI checkpoint has a versioned, strict format and refuses overwrites; verification does not reconnect Mongoose or repair a damaged restore.

Before reconnecting Mongoose, the driver checks the saved replica identity, configuration version, members and settings. It compares raw BSON and index definitions with a saved inventory. The incomplete copy must reveal a missing audit head, lost unresolved order, missing redemption index and changed balance. The intact copy must preserve receipts, sync and retirement retries, allow a new debit and honor session revocation.

That drill covers stopped test data. For a live deployment, use the provider's consistent snapshot and restore procedure. Never copy an active database directory as a substitute for a backup.

The operator sets tolerable data loss (RPO), recovery time (RTO), retention, backup frequency, encrypted storage and access rules, an on-call contact and a restore schedule. Back up database state and signing-key versions using separate access controls. Verifying historical receipts requires the corresponding keys.

For a witnessed restore, record the backup consistency point and duration. Restore to a separate destination. Verify users, devices, transactions, counters, redeemed keys and results, audit head and tail, hash integrity, retained obligations, dispositions and uniqueness constraints. Confirm old-session handling and key availability. Compare measured data loss and recovery time with the approved targets. Restrict access to the restored data and dispose of the copy under policy.

Prefer application rollback only to a known schema/protocol-compatible artifact. An old vulnerable build or the retired experimental version is not an approved rollback. If no compatible rollback exists, keep writes frozen and roll forward a reviewed fix. Do not recreate a global unique idempotency index when cross-owner duplicate keys now legitimately exist. Do not delete settled transactions, clear pending browser intents, regenerate retry keys or issue compensating points without approved reconciliation.

Before switching to any restored database, account for all acknowledged writes since the backup, outside settlements and key changes. Retired records may carry outstanding obligations even after their source code is gone.

## Monitoring and incidents

Before public access, configure bounded metrics for availability, latency, authentication failures, settlement failure/conflict rates, DB transaction failures, audit-integrity failures and backup age. Thresholds and alert routing must be tested against the actual deployment. `ECOCOIN_REQUEST_LOGS=1` optionally writes one JSON event per API handler with a generated request ID, fixed route, allowlisted method, HTTP status, monotonic duration and bounded outcome. It is disabled by default and does not include user identifiers. Do not log passwords, session tokens, secrets, signatures, raw payloads or database URIs. These request events are not a metrics, alerting or incident pipeline.

If a compromise is suspected, pause affected writes, preserve restricted evidence, revoke affected access and assess device and receipt-key exposure. Signing-key rotation currently has no versioned verification contract. Preserve prior keys privately. Reconcile uncertain settlements with the original keys, results and transactions. Follow the operator's privacy and incident procedures.

## Local history replacement and publication

On 22 December 2026 the owner authorized replacement of remote `main` with the validated evaluation revision `c4794bf02c814691965ee22bbe14c1566e8a7f30`; [PR #2](https://github.com/mihir0209/Eco-Coin/pull/2) is merged. Subsequent release changes use ordinary commits. The old history may remain in other clones, remote-tracking refs, checkpoints, reflogs, recovery bundles and GitHub objects. Keep recovery material available and coordinate other clones before they push.

Hosted CI passed on the replacement revision. The owner subsequently accepted the existing Vercel deployments and continued production releases. This does not close the database migration, backup, authenticated acceptance, funding or fulfillment gates. Do not seed, migrate, reconcile by writing, rotate keys or change production records merely because the app is thought to be unused.

The history replacement used an exact expected remote SHA with `--force-with-lease`. Do not repeat it. Coordinate other clones by moving them to the replacement history without merging the old achievement commits back into `main`; inspect any divergent work before deciding whether it belongs in the evaluation.
