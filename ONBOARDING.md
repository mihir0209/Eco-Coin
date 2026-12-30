# Eco-Coin onboarding

Start with [local setup](README.md#local-setup) and the [demo walkthrough](README.md#optional-demo-fixtures). The demo ends with one recycled device, three History entries, 200 points earned and 100 points available. Restart the database and app, sign in again and open the same receipt to check persistence.

## Follow a request

1. `app/page.tsx` is the public landing page. `app/login` and `app/register` share `components/account-form.tsx`; a successful session opens `/account` for owners and `/operator` for administrators. The owner page loads its own devices, earnings and transaction history from `GET /api/dashboard`.
2. `lib/api.ts` sends relative requests and checks responses against `lib/types.ts`. Browser writes require an exact same-origin `Origin` header. `lib/http.ts` bounds JSON requests and checks the external host and scheme against `ECOCOIN_ORIGIN` in production.
3. `lib/auth.ts` resolves the session and account. The signed-in owner determines which records a handler may access. `expectedOwnerId` lets a handler detect a tab that still displays the previous account. `publicUser` and `publicDevice` select the response fields.
4. `lib/settlement.ts` handles code claims, recycling and reward debits. MongoDB commits the related device, account and history changes together. After a write, the dashboard refreshes the balance and ignores outdated responses.

| Task | Code to start with | Regression coverage |
| --- | --- | --- |
| Account settings, password recovery and global sign-out | `components/account-settings.tsx`, `app/api/auth`, `lib/account.ts`, `lib/password.ts`, `lib/auth-limits.ts` | `tests/api/auth.test.ts`, `tests/api/recovery.test.ts` |
| Manual and QR claims | `components/register-device.tsx`, `app/api/devices/register`, `models/DeviceCode.ts` | `tests/api/devices.test.ts`, `scripts/smoke-browser.js` |
| Recycling and alert dismissal | `app/api/devices/recycle`, `app/api/notifications`, `lib/settlement.ts` | `tests/settlement.test.ts`, `tests/api/notifications.test.ts` |
| Earnings, transaction pages and receipts | `app/api/dashboard`, `app/api/transactions`, `lib/history.ts` | `tests/api/dashboard.test.ts`, `tests/api/transactions.test.ts` |
| Catalog and price-bound redemption | `app/api/rewards`, `models/Reward.ts`, `models/Transaction.ts`, `app/page.tsx` | `tests/api/rewards.test.ts`, `tests/adversarial/reward_double_spend.test.ts`, `scripts/smoke-browser.js` |
| Device reports | `app/api/sync`, `lib/device_auth.ts`, `lib/audit_ledger.ts` | `tests/device-auth.test.ts`, `tests/api/sync.test.ts`, `tests/audit-ledger.test.ts` |
| Database, demo, migration and release checks | `lib/mongodb.ts`, `scripts/local-db.js`, `scripts/seed-db.js`, `scripts/migrate-indexes.js`, `scripts/checkpoint.js`, `scripts/reconcile.js`, `scripts/preflight.js` | `tests/db.test.ts`, `tests/operator-commands.test.ts`, `tests/reconciliation.test.ts`, `tests/preflight.test.ts`, `tests/restore.test.ts` |

For a focused run, pass the file to Vitest, for example `npm test -- tests/api/rewards.test.ts`. Follow [Operations](OPERATIONS.md#reproducible-local-gates) for the full suite and disposable production checks.

## When a response goes missing

- **Device claim or recycling.** Refresh Devices and History. A manufacturer code can be claimed once, and a device can be marked recycled once. Both actions credit the stored device value. Recycling is an owner report.
- **Redemption.** The browser writes the reward ID, displayed price and retry key to `ecocoin_redemption:<ownerId>` before sending. A changed price is rejected before a debit; refresh the offer and make a new choice. Keep an uncertain request and retry from Rewards under the original account. A committed request returns the same receipt even if the offer has since closed. The dashboard fetches the current balance separately.
- **Device sync.** Rotate credentials on an active device before first use. `signSyncEnvelope` signs the complete canonical envelope. Retry the unchanged signed batch with valid credentials. See [device synchronization](FOUNDATION.md#device-credentials-and-synchronization) for freshness and replay rules.
- **Recovery.** If the password reset response is lost, try signing in with the new password first. A completed reset consumes the code and ends existing sessions. See [account access](README.md#account-access).

## Retirement operator request contract

Follow [the migration and provisioning procedure](OPERATIONS.md#existing-database-migration) before using an existing database. Sign in again after provisioning. The retirement API records a final decision about a historical obligation. It preserves the source document.

1. `GET /api/admin/retirement` lists the supported resource names. Use `GET /api/admin/retirement?resource=EnergyOrder` for up to 50 server-allowlisted metadata summaries. The response omits owner and beneficiary identifiers. Its opaque `next` cursor is bound to that resource; pass it as `after` to the same endpoint.
2. Review permitted terms and supporting consent evidence outside the operator page. Use the returned `snapshotHash`; the server binds each opaque payout reference to this complete historical snapshot and settlement policy.
3. Send `POST /api/admin/retirement` from the same-origin administrator session. Include the current password in the request only. For an eligible disposition, copy the snapshot's entire `payoutOptions[].reference` values into `payouts`. The server derives beneficiary and amount from the persisted record; clients cannot supply owner IDs or payout amounts.

```json
{
  "resource": "EnergyOrder",
  "recordId": "<historical ObjectId>",
  "snapshotHash": "<returned snapshotHash>",
  "reason": "<10 to 2000 characters>",
  "evidence": "<20 to 10000 characters>",
  "payouts": ["<opaque payoutOptions reference from this record snapshot>"],
  "password": "<current administrator password>"
}
```

Include the complete plan provided for this record, or an empty array if no plan is permitted. Payout references are opaque, record-bound and revalidated immediately before disposition. Historical collection counts describe records present, not disposition eligibility.

- A buy refund must equal `escrowCoinsLocked × remainingKwh / unitsKwh` for the recorded owner. Filled and remaining quantities must add up exactly. With 100 points held in the example, the record-bound plan returns 60 points. The API returns `409` and leaves a changed or stale order unresolved.
- An active stake follows its recorded maturity, yield and early withdrawal terms. A vault must allocate all unreleased funds within beneficiary limits. Sell orders and nominal or external records allow no core points.
- After an uncertain result, check the recorded disposition. An identical request returns the original journal with `idempotent: true`, including historical payouts that used rounding or more than four decimal places. A changed request for the same record returns `409`. The journal and all point changes commit together.

See [the settlement rules](FOUNDATION.md#retired-obligations), [implementation](lib/retirement.ts) and [regressions](tests/retirement.test.ts).

