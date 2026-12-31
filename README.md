# Eco-Coin

Eco-Coin is a private evaluation app for tracking devices, recording recycling and spending account points. It uses Next.js, server-side sessions and a MongoDB replica set.

The repository also includes gated public-launch foundations for partner evidence, funded fulfillment, privacy export/deletion, and WebAuthn operator MFA. Those foundations remain disabled by default and do not constitute external partner, backup, physical-device or production acceptance evidence.

| Tab | What you can do |
| --- | --- |
| **Devices** | Enter a manufacturer code or scan its QR, check reported values and confirm a recycling report for any active device you own. |
| **History** | Check your balance, recycling records and point changes. Choose **Load older entries** to go back ten at a time and **View receipt** to see a settled redemption. |
| **Rewards** | Check earnings and spend points on evaluation offers. A redemption deducts points and creates a signed receipt. |

Health and performance start at 100 until the device reports them. Remaining life and CO₂ savings are estimates. Recycling is self-reported. Eco-Coin does not collect devices, verify recycling, issue cryptocurrency, or deliver goods, discounts or donations.

## Requirements

- Node.js 24 LTS and npm.
- MongoDB configured as a replica set (or an Atlas deployment supporting transactions).
- Next.js 15 and React 19 are included in the lockfile. The app bundles Playfair Display and Source Sans 3 locally.

## Local setup

```sh
npm ci
```

For development, copy [`.env.example`](.env.example) to `.env.local`. Set `MONGODB_URI` explicitly and set `ATTESTATION_SECRET` to an independently generated secret of at least 32 random bytes. Keep both private. For a disposable production check, follow [the release steps](OPERATIONS.md#reproducible-local-gates) in a checkout without these environment files.

For a persistent development database, run the following in a separate terminal.

```sh
npm run db
```

This starts one loopback-only replica-set member using WiredTiger storage in `./data/db`. The example environment uses this URI.

```text
mongodb://127.0.0.1:27017/ecocoin?replicaSet=ecocoin-local
```

The first run may download MongoDB. To use a different directory or port, set `LOCAL_DB_PATH` or `MONGODB_PORT` in the database process environment before the first start. Match the URI to that port. Reuse the same directory and port on restart. The runner checks the saved replica set and waits until it can accept writes. If the port is occupied or differs from the saved address, startup stops.

Once the database is ready, start Next.js.

```sh
npm run dev
```

Open http://localhost:3000 and register an account. Camera access needs localhost or HTTPS and browser permission. Manual entry works without camera access.

## Account access

Sign-in and registration create a seven-day session with an HTTP-only cookie. **Sign out** ends this session. **Account settings → Sign out everywhere** asks for your current password and ends all your sessions.

1. To prepare for a forgotten password, open **Account settings → Create recovery code** and confirm your password. Save the code privately offline. It appears once. Replacing or removing it invalidates the previous code.
2. On the sign-in page, choose **Use a recovery code**. Enter the account email, your saved code and a new password. Spaces and hyphens in the code are optional.
3. A successful reset consumes the code and signs you out everywhere. Sign in again and create a new code if you want to keep recovery enabled.

There is no reset email. Losing both the password and the code leaves no self-service recovery path. Administrator accounts cannot use recovery codes.

## Optional demo fixtures

To try the full flow on a dedicated development replica set, set `ECOCOIN_DEMO_SEED=1`, `DEMO_EMAIL` and a unique `DEMO_PASSWORD` of 12–1024 characters in `.env.local` or the process environment. Then run the seed command once.

```sh
npm run seed
```

The command inserts missing fixtures only. Rerunning it preserves existing passwords, balances, claimed codes, edited or deactivated offers and timestamps. It refuses production and `memory` mode. There is no automatic seeding.

With fresh fixtures, sign in to the demo account and check the balance after each step.

1. In **Devices → Add device**, enter `DEMODEV1-0100` once. The balance rises from 0 to 100.
2. Choose **Record recycling** and confirm the demo report. The device moves permanently to **History** and the balance reaches 200.
3. In **Rewards**, redeem **Demo redemption receipt** for 100. History shows three entries and 100 remaining points.

If a response is lost, check **Devices** and **History** for a claim or recycling report. For a redemption, keep browser storage intact and choose **Rewards → Retry pending redemption** in the original browser and account. It reuses the saved request so a committed debit returns its original receipt.

## Product API

The browser uses relative URLs. Send JSON objects with `Content-Type: application/json` and the exact same-origin `Origin` header for browser writes. Normal responses use `{ success: true, data: ... }` and failures use `{ success: false, error: ... }`. The session determines the owner. `expectedOwnerId` checks that the account displayed when the action began is still signed in.

| Route | Contract |
| --- | --- |
| `POST /api/auth/register`, `POST /api/auth/login` | Create an account or sign in. New passwords require 8–1024 characters. |
| `GET /api/auth/session`, `POST /api/auth/logout` | Read the current profile or revoke the current session. |
| `POST /api/auth/account` | Send `{ action, expectedOwnerId, password }`. Actions are `create-code` (also replaces), `remove-code` and `sign-out-all`. |
| `POST /api/auth/recover` | Send `{ email, code, password }` with the saved 48-character code and new password. Sign in separately. |
| `GET /api/dashboard` | Owner profile, active and recycled devices, earnings, ten recent transactions and `hasOlderTransactions`. |
| `GET /api/users`, `PUT /api/users` | Read the current profile or update name/avatar. |
| `GET /api/devices`, `PUT /api/devices` | Read owned devices or rename one. |
| `POST /api/devices/register` | The dashboard sends `{ code, expectedOwnerId }`. The owner check is optional for older clients. Each code credits once. |
| `POST /api/devices/recycle` | Send `{ deviceId }` to record recycling and credit once per device. |
| `POST /api/devices/credentials` | Send `{ deviceId, password }` to rotate an active device's secret. The response shows the new secret once. |
| `GET /api/notifications`, `PUT /api/notifications` | Read alerts or dismiss one with `{ id, isRead: true }`. |
| `GET /api/transactions` | `limit` accepts 1–100, default 100. When `hasMore` is true, pass the last entry’s `_id` as `before`. Keep the same optional `type` filter. |
| `GET /api/rewards` | Read active offers with valid prices. Pass `id` to read one offer. |
| `POST`, `PUT`, `DELETE /api/rewards` | Administrators can create, edit or deactivate an offer. Send `costInCoins` as a nonnegative safe integer, including zero. Use `id` in the update body or the delete query. |
| `POST /api/rewards/redeem` | New browser requests send `{ rewardId, idempotencyKey, expectedOwnerId, expectedCost }`; retry the same key and displayed price. A changed price returns `412` without a debit. Older clients may omit `expectedCost`; explicit `null` only checks for an existing receipt. |
| `POST /api/sync`, `GET /api/sync` | Submit a signed device batch or read an owner-scoped ledger. Administrator `GET` returns aggregate global integrity status only and accepts no filters. See [the sync contract](FOUNDATION.md#device-credentials-and-synchronization). |

Administrators use `/operator` for evaluation offer management, allowlisted historical dispositions and global ledger-integrity status. The operator workspace does not provide owner lookup, device lookup or individual account history. See [operator request contracts](ONBOARDING.md#retirement-operator-request-contract).

Authentication limits are shared across instances using MongoDB. A `429` response includes `Retry-After` in seconds. See [identity and sessions](FOUNDATION.md#identity-and-sessions) for the attempt budgets.

Historical offers with invalid prices stay in the database. They are hidden from the catalog and cannot be redeemed. A retry of an already settled redemption returns its original receipt.

## Accounting and release checks

After configuring the database migration, `MONGODB_URI`, `ECOCOIN_ORIGIN` and `ATTESTATION_SECRET` privately, run `npm run ops:preflight` to check deployment configuration, transaction reads and migration-owned indexes. `npm run db:reconcile` prints aggregate-only counts for balances, offers and historical buy orders; it never adjusts records. Capture a restore checkpoint to a new file with `npm run db:checkpoint -- capture <checkpoint-file>` and compare a restored database with `npm run db:checkpoint -- verify <checkpoint-file>`. Keep that checkpoint outside the database backup.

After a build, `npm run smoke:restart` rehearses reseeding and recovering a receipt across an application and persistent database restart. `npm run smoke:browser` checks changed displayed prices, saved redemption requests and unusable historical device credits over local HTTPS.

For a deployed app, set only `ECOCOIN_ORIGIN` and run `npm run ops:ingress` for credential-free HTTPS reachability and anonymous authentication checks. It follows no redirects and changes no business records. A provider sign-in gate is a failed check, not app acceptance. This does not test the database or signed-in workflows; see [the ingress procedure](OPERATIONS.md#deployed-ingress-check).

## Administration and retained obligations

Back up an existing database and [rehearse the migration](OPERATIONS.md#existing-database-migration) before serving it. Both operator commands read `MONGODB_URI` directly from the process environment. Provisioning requires an existing account.

```sh
npm run db:migrate
npm run admin:provision -- email@example.com
```

Migration prepares redemption, history and authentication expiry indexes. Provisioning clears the account’s recovery code and revokes all sessions while preserving its password and balance. Historical obligations remain available through the [administrator retirement API](ONBOARDING.md#retirement-operator-request-contract). New fractional buy refunds require reconciliation and cannot be rounded down.

## Database modes and operations

Every persistent `MONGODB_URI` must name one database in its path. A host alone, `/` or `authSource` alone is insufficient. Connection failures never switch databases.

`MONGODB_URI=memory` explicitly starts an empty disposable replica set in development or test only. Use a persistent replica set for the demo seed and a separately managed database for deployment.

For deployment, set `ECOCOIN_ORIGIN` to the exact external HTTPS origin, such as `https://evaluation.example.test`, including any nonstandard port and omitting the trailing slash. Preserve that host and scheme through the proxy. `npm start` runs the production build. Secure cookies require HTTPS. Keep signing keys available for historical receipt verification.

## Verification and deployment

Run `npm run typecheck`, `npm run lint` and `npm test`. Vitest uses disposable databases. The full suite includes the cold restore drill, which also runs separately with `npm run test:restore`.

After `npm run build`, run `npm run smoke:production` for HTTP checks and `npm run smoke:browser` for two-instance HTTPS checks. The browser check needs OpenSSL and Playwright Chromium. Both checks refuse local Next.js environment files and start their own servers.

See [Operations](OPERATIONS.md) for the exact commands and staging procedure, [Onboarding](ONBOARDING.md) for the code map, [Foundation](FOUNDATION.md) for product rules and open decisions, and [Platform redesign](PLATFORM-REDESIGN.md) for the architecture choices.
