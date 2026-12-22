# Release and recovery operations

## Release boundary

Use this runbook for a private evaluation. [Foundation](FOUNDATION.md#current-to-target-gap-register) tracks the business and deployment decisions that remain open for a public service. The local checks use disposable data and do not publish anything.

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

Each smoke check starts and stops its own processes. The HTTP and browser fixtures award 100 points at claim and recycling; the 50-point offer leaves 150 and one redemption entry. The restart drill uses the persistent demo's 100-point offer and leaves 100. In the browser run, the offer price changes before a click, an older pending request checks for a receipt without spending, and malformed device credit is shown as unavailable. Two same-owner tabs then retry a saved request while its rejection response is held; only one request may be submitted. When both tabs click a valid offer while its response is held, one saved intent must produce exactly one HTTP request and one debit. The browser loses that committed response, reloads, switches accounts and resets the original password before retrying. The retry must return the same receipt, the second account must stay at zero and the receipt must still open after 21 newer entries push it onto the third page.

Operator rehearsal commands need access to a named, isolated replica set. They are not part of the no-credentials local release gates above. For example, after setting `MONGODB_URI` to the isolated restore URI in the process environment, run `npm run db:reconcile` for a read-only aggregate report or `npm run ops:preflight` after migration. Capture a checkpoint to a new file and verify it against the restored target with `npm run db:checkpoint -- capture <new-file>` and `npm run db:checkpoint -- verify <file>`. Do not put credentials on the command line, overwrite an existing checkpoint or store checkpoint metadata only alongside the backup.

[GitHub Actions](.github/workflows/core.yml) uses read-only repository permissions, the npm cache and no application secrets. It runs on pull requests, pushes to `main` or the CI-only branch `chore/private-evaluation-hosted-ci`, and manual dispatch. The CI-only branch uses push-triggered checks of its head revision because the replacement history conflicts with remote `main`; do not merge the retired commits to obtain a PR merge ref. Confirm the hosted result on the exact published revision separately.

Before any push, inspect connected deployment integrations. The [Vercel configuration](vercel.json) disables automatic deployments for this CI-only branch; other branches are unchanged. Publishing a draft PR can trigger previews even when no deployment was requested. Cancel or remove any unintended preview through the provider before treating the CI-only release boundary as satisfied.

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

Local `main` replaces 17 achievement commits with `435b96b`, whose parent is `1bad33c`. Remote-tracking refs, checkpoints, reflogs, the recovery bundle and GitHub may retain the originals. Keep recovery material available.

The owner authorized publication of `chore/private-evaluation-hosted-ci` and a draft PR for hosted CI only. Updating remote `main`, merging, and staging or production deployment remain on hold. The first branch push triggered the existing Vercel preview integration; follow the containment guidance above rather than treating that preview as authorized staging.

If replacement of remote `main` is later authorized, first inspect the live remote tip. Coordinate other clones and protect concurrent remote work with an explicit expected SHA and force-with-lease. Do not push with `--mirror`, push checkpoint refs or use an unconditional force. Other clones need to move to the replacement history without merging the old achievement commits back into `main`.
