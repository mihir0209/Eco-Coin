# Eco-Coin onboarding

## Scope

Eco-Coin is a focused device-and-points application. Its supported flows are cookie-session login/registration/logout, manufacturer code registration, owner-scoped device/alert/history views, recycling records, signed device sync and idempotent catalog redemption. Start with [README.md](README.md) for Node.js 24, persistent replica-set setup, environment variables and explicit demo fixtures.

Do not describe reported device values as live monitoring, AI inference or guaranteed remaining life. CO₂ is an estimate. Eco-Coins are database-backed application points. Neither the hash-linked audit records nor redemption signatures are a blockchain. The application does not collect devices, independently verify physical recycling, send donations or fulfill merchant discounts.

## Request flow

The App Router UI in `app/page.tsx` uses relative same-origin helpers in `lib/api.ts`. A server session determines the owner. Browser storage holds only a pending redemption intent, never login identity or authority. Registration/login set the HTTP-only cookie, `/api/auth/session` restores the profile, and logout revokes it. Cookie mutations require an exact same-origin `Origin` header.

Route handlers authenticate before reading or mutating owner resources. Profile/device writes accept only their supported fields; generic browser balance, counter, owner and administrator updates are not supported. Server-side password hashes use the shared scrypt helper. A legacy plaintext password is migrated only after successful password verification.

`lib/settlement.ts` owns point movements. Registration claims the manufacturer code and credits the account in one transaction. Recycling, alerts and point history are updated together. Sync invokes the same recycling settlement within the batch transaction. Catalog redemption uses an owner/key uniqueness constraint and returns the original settlement when the same logical request is repeated. The browser writes its pending reward/key before sending and retains it across uncertain responses and reloads; do not regenerate a key on retry. A successful redemption is a recorded points debit and receipt, not proof of external reward fulfillment.

Device secrets are not returned by device reads or registration. The password-confirmed credential rotation endpoint returns a new secret once. Store it securely on the device and use the versioned canonical signing protocol implemented by `lib/device_auth.ts`; old or unrotated credentials must not bypass that protocol. Hash-chain audit data has the integrity limits of the database and signing-key custody, not public-chain finality.

## File map

- `app/login`, `app/register`, `app/page.tsx`: account forms and dashboard.
- `components/register-device.tsx`: manual and camera registration with cleanup when the scanner closes or changes tabs. Camera access requires HTTPS or localhost and browser permission.
- `app/api/auth`, `lib/auth.ts`, `lib/password.ts`, `models/Session.ts`: authentication/session lifecycle.
- `lib/http.ts`: request parsing, owner-safe errors and origin validation.
- `app/api/devices`, `notifications`, `dashboard`, `users`, `transactions`, `rewards`: focused owner-scoped product routes.
- `lib/settlement.ts`, `models/Transaction.ts`: atomic points operations and redemption idempotency.
- `app/api/sync`, `lib/device_auth.ts`, `lib/audit_ledger.ts`: signed device batches and audit history.
- `lib/mongodb.ts`: explicit connection lifecycle, no automatic fallback or demo seed.
- `scripts/local-db.js`: opt-in persistent loopback replica-set daemon. It fails on startup/port errors and does not erase storage on shutdown.
- `scripts/seed-db.js`, `scripts/seed-db-fn.js`, `lib/seed.ts`: explicit additive demo fixtures. Importing them does not connect, seed or launch a daemon.
- `tests`: scoped unit/integration tests using disposable databases. Never use operational data for test execution.

## Existing databases and administration

Before serving an existing database, take a backup and run `npm run db:migrate`. Resolve failures deliberately, not by dropping collections. Provision an administrator only with the trusted `npm run admin:provision -- email@example.com` operator command. No UI signup/profile field can grant that role.

Retired experimental collections remain historical records, not active engines. The administrator-only `/api/admin/retirement` API supports retained-resource/record reads through `GET` and explicit dispositions through `POST`. Approval requires password reauthentication and an exact raw-record snapshot hash. Approved bounded payouts settle once with immutable receipts and atomic account/transaction updates. It does not guess refunds or silently zero outstanding obligations. Preserve records and approval evidence; see the route's allowlisted resources and validation contract before operating it.

## Local development invariants

Use the locked patched Next.js 15/React 19 dependency set on Node.js 24. `npm run db` keeps one WiredTiger replica member under `./data/db`; it may download a MongoDB binary on first run. A URI must name the intended database explicitly. There is no availability-triggered fallback and no automatic seeding. Only nonproduction `MONGODB_URI=memory` opts into an empty disposable in-process replica set.

The standalone demo seed also requires `ECOCOIN_DEMO_SEED=1`, `DEMO_EMAIL`, `DEMO_PASSWORD` (at least 12 characters), and a persistent replica-set URI. Existing records/passwords are never reset. The single demo reward discloses that it has no external fulfillment or cash value. Register `DEMODEV1-0100` once to exercise the manufacturer flow, or create a new normal account without fixtures.

To check a change, select its tests and direct callers rather than the entire suite. Production builds require the package's normal build process and deployment configuration; tests/builds alone are not a security or operational readiness certification.

## Retirement operator request contract

`GET /api/admin/retirement` lists the fixed allowlisted original model names. `GET /api/admin/retirement?resource=<model-name>&after=<ObjectId>` pages through 50 redacted records with their `snapshotHash` and final disposition; omit `after` for the first page. Use the returned snapshot, not a reconstructed record.

`POST /api/admin/retirement` accepts exactly:

```json
{
  "resource": "<allowlisted original model name>",
  "recordId": "<historical ObjectId>",
  "snapshotHash": "<returned snapshotHash>",
  "reason": "<10 to 2000 characters>",
  "evidence": "<20 to 10000 characters>",
  "payouts": [{ "userId": "<beneficiary ObjectId>", "amount": 0 }],
  "password": "<current administrator password>"
}
```

Send it only over the authenticated same-origin operator session. The numeric zero above is illustrative, not a payout recommendation. Stake payouts are bounded by persisted terms, including early-withdrawal penalties; EnergyOrder payouts by remaining escrow; EcoVault allocation must account for all unreleased funding to persisted beneficiaries. Nominal or external-only types have zero core-point payout and require external evidence. The API preserves the source record and records a final, unique journal; a disposition cannot be repeated or changed. Do not infer a refund or remove a historical record to work around validation.

The administrator provisioning CLI takes only the existing account email as its positional argument; no password belongs in command-line arguments. Both provisioning and migration use the explicitly configured `MONGODB_URI`.

