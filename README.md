# Eco-Coin

Eco-Coin is a Next.js application for registering manufacturer-coded devices, reviewing reported health, recording recycling, earning account points and redeeming a catalog of rewards. It uses server-side cookie sessions and a MongoDB replica set.

Health values and remaining-life labels are reported estimates, not AI predictions. CO₂ totals are bookkeeping estimates, not measured or certified environmental outcomes. Recording recycling does not arrange collection or independently verify physical recycling. Eco-Coins are application points, not cryptocurrency. Redemption records a points debit and a signed receipt; it does not implement a payment, merchant coupon, donation transfer or external fulfillment service. A catalog operator must describe any separate fulfillment arrangements honestly.

## Requirements

- Node.js 24 LTS and npm.
- MongoDB configured as a replica set (or an Atlas deployment supporting transactions).
- Next.js 15 and React 19, using the patched versions in the lockfile. Install the locked dependency set rather than overriding peer dependencies.

## Local setup

```sh
npm ci
```

Copy `.env.example` to `.env.local`. Set `MONGODB_URI` explicitly and set `ATTESTATION_SECRET` to an independently generated secret of at least 32 bytes. Keep environment files and secrets out of version control.

For a persistent development database, run this in a separate terminal:

```sh
npm run db
```

This starts one loopback-only replica-set member using WiredTiger storage in `./data/db`. The default URI is:

```text
mongodb://127.0.0.1:27017/ecocoin?replicaSet=ecocoin-local
```

An occupied port or database startup failure stops the command. It never selects a different database, seeds records or falls back to temporary storage. `LOCAL_DB_PATH` and `MONGODB_PORT` can explicitly override the storage path and port. Back up existing data before changing database configuration; do not point concurrent processes at one storage directory. The MongoDB binary may need to download on first use, so this is not guaranteed to work offline.

```sh
npm run dev
```

Open http://localhost:3000 and register an account. Login and registration create a seven-day, HTTP-only session cookie. Logout revokes the current session. Production requires HTTPS for its secure cookie. Browser API requests are relative, same-origin requests; no public API host setting is needed. Cookie mutations require an exact same-origin `Origin` header, including in non-browser clients.

## Optional demo fixtures

Seeding is never automatic. Only use demo fixtures in a disposable development database. Configure `ECOCOIN_DEMO_SEED=1`, a valid `DEMO_EMAIL`, and a unique `DEMO_PASSWORD` of at least 12 characters in your local environment, then run:

```sh
npm run seed
```

The command requires an explicit persistent replica-set URI and refuses production and `memory` mode. It adds a demo account only if that email is absent, one clearly labeled demo redemption reward, and manufacturer code `DEMODEV1-0100` only where absent. Existing accounts, passwords, balances and records are not reset or deleted. Every newly created password is scrypt-hashed. No credentials are built into the UI or seeded on import. Register the demo code from My Devices; it can be claimed only once. There are no invented devices, transaction history or environmental totals.

## Product API

Normal responses use `{ success: true, data: ... }`; failures use `{ success: false, error: ... }`. Requests are scoped to the session owner, not a browser-supplied user ID.

- `POST /api/auth/register`, `POST /api/auth/login`: account/session creation.
- `GET /api/auth/session`, `POST /api/auth/logout`: current profile/session revocation.
- `GET /api/dashboard`: current-owner devices, balance, counters and recent transactions.
- `GET /api/users`, `PUT /api/users`: current profile; update name/avatar only.
- `GET /api/devices`, `PUT /api/devices`: owned devices; rename only.
- `POST /api/devices/register`: `{ code }`; atomic single-claim registration and credit.
- `POST /api/devices/recycle`: `{ deviceId }`; atomic recording and credit, once per device.
- `POST /api/devices/credentials`: `{ deviceId, password }`; password-confirmed rotation returning the new device secret once. Device lists do not disclose secrets.
- `GET /api/notifications`, `PUT /api/notifications`: owner alerts; `{ id, isRead: true }` dismisses an alert, not a timed snooze.
- `GET /api/transactions`: owner point history.
- `GET /api/rewards`: active catalog. Catalog writes require administrator authority.
- `POST /api/rewards/redeem`: `{ rewardId, idempotencyKey }`; atomic debit and receipt. Reuse the same key for the same logical action after a timeout or unknown response. The dashboard persists the pending action per account before sending, including across reloads, and blocks new redemptions until confirmation. Do not clear browser storage to bypass an unresolved action.
- `POST /api/sync`: authenticated, versioned signed device batches; not an anonymous balance or telemetry writer.

## Administration and retained obligations

Administrator authority is provisioned only by the trusted operator CLI, never by registration/profile fields:

```sh
npm run admin:provision -- email@example.com
```

Use the explicit migration CLI before serving an existing database:

```sh
npm run db:migrate
```

Follow the CLI's validation/errors; do not drop collections or overwrite historical records to bypass migration failures. Back up the configured database first. Experimental product engines are retired, but historical records and outstanding obligations are retained.

`/api/admin/retirement` is administrator-only: `GET` enumerates retained resources or records, and `POST` records an explicit operator-approved disposition. Disposition requires password reauthentication and the exact historical snapshot hash. Approved payouts are bounded, credited atomically with immutable unique settlement receipts and point transactions. Balances/refunds are not inferred from ambiguous historical data. Review the retained record and approval evidence before disposition; this is not an automatic refund service. No public dashboard or user registration grants this authority.

Disposition body: `{resource, recordId, snapshotHash, reason, evidence, payouts:[{userId, amount}], password}`. `GET ?resource=<original model name>&after=<last ObjectId>` pages 50 records with secret fields redacted and their snapshot hashes. Reasons must be 10–2000 characters; reconciliation/consent evidence 20–10000. At most 40 distinct beneficiaries; positive amounts with at most four decimal places. Review previous partial writes and outside settlements first. Active stakes retain original maturity/yield/15% early-withdrawal terms; no owner is forced into early withdrawal. Buy-order refunds are bounded by the original remaining escrow; sell orders receive no coins. Vault close-out must explicitly allocate all unreleased funding within recorded beneficiary limits. LP, bond, bridge and other nominal/external records can record external disposition evidence but cannot mint core points. Original documents are never rewritten or deleted.

Both operator commands require an explicitly configured `MONGODB_URI` in their process environment. Provisioning revokes existing sessions without changing the password or balance. Index migration stops on duplicate per-user redemption keys, creates the replacement compound unique index before removing the obsolete global key index, and preserves every transaction and unrelated index. Neither command automatically repairs disputed history.

Device sync accepts only `{envelope:{version:1,deviceId,timestamp,nonce,events:[{type,payload,timestamp,nonce}]},signature}`. Timestamps are integer milliseconds. The HMAC covers the complete canonical envelope, including device identity, all event types, nonces, payloads and timestamps. Legacy credentials must be rotated through the owner/password endpoint before sync; historical audit hashes are not rewritten. Cross-device reuse, payload/type substitution and replay with altered contents are rejected. Batch settlement and its audit/head updates commit or abort together.

## Database modes and operations

The application fails closed if `MONGODB_URI` is absent or unavailable. A configured URI is used as supplied, including its database name. It does not silently select another database. `MONGODB_URI=memory` is an explicit disposable replica-set opt-in only for development/test; it starts empty and is prohibited in production. Do not use it for durable user data. Production and seed operations must use a separately managed persistent database with appropriate credentials, backups and network access controls.

Source modules do not seed or start CLI daemons on import. Connection failure messages omit URI credentials. Keep signing keys private; do not rotate them casually if outstanding receipts need verification.

## Verification and deployment

The repository uses Vitest. Run scoped tests against its disposable test database, never production data; test setup explicitly opts into isolated replica sets. The connector tests use mocks to exercise configuration failures without contacting a configured database. Static checks and production build use the package scripts:

Run `npm run typecheck` and `npm run lint` for static gates. Run the relevant files with `npm test -- tests/api/auth.test.ts` (or other scoped paths); test setup overrides database configuration with disposable replica sets. MongoDB binary downloads may be needed on the first run.

```sh
npm run build
npm start
```

A build or passing test is not security certification. Review deployment-specific authentication, abuse controls, database access, backup/restore and secret handling before making a service public.
