# Working on Eco-Coin

Eco-Coin is a private evaluation app. Owners add devices, record recycling and spend points on evaluation offers. Describe health as reported, lifespan and CO₂ as estimates, recycling as self-reported and receipts as evidence of a points debit. The app has no collection or delivery service.

## Get started

Use Node.js 24 and `npm ci`. Follow [local setup](README.md#local-setup) for the database and receipt signing key. Run `npm run db` and `npm run dev` in separate terminals. The database command starts a persistent loopback replica set and may download MongoDB on first use.

The app uses the named database in `MONGODB_URI`. A connection failure stops the request. Only `MONGODB_URI=memory` in development or test starts a disposable database. [Demo seeding](README.md#optional-demo-fixtures) is explicit and inserts missing records only.

## Keep these contracts

- Use `@/` for project imports. The [code map](ONBOARDING.md#follow-a-request) covers the Next.js App Router, React components, TypeScript helpers and Mongoose models. Check [package.json](package.json) for dependency versions and commands.
- Use the same-origin helpers in `lib/api.ts` and validate responses in `lib/types.ts`. Initialize the dashboard through `GET /api/dashboard`. Load the QR decoder when the scanner opens.
- For browser writes, use `assertSameOrigin` and parse bounded JSON bodies with `lib/http.ts`. Resolve the account with `requireUser` or `requireAdmin` before accessing its records. These helpers connect to MongoDB. Use `connectDB()` directly for other database entry points. Return public fields and handle failures with `apiError`.
- Preserve [session versions, single-use recovery and shared attempt limits](FOUNDATION.md#identity-and-sessions). Keep credentials, cookies, full requests, connection strings and receipt signatures out of logs.
- Keep point movements in `lib/settlement.ts` and historical close-outs in `lib/retirement.ts`. Preserve the original owner, offer and retry key after an uncertain redemption. Preserve source records and committed results across migrations.
- Sign the full version-1 device envelope using `signSyncEnvelope` in `lib/device_auth.ts`. Follow the [sync contract](FOUNDATION.md#device-credentials-and-synchronization) for time limits, exact retries and transaction boundaries. Historical signature helpers exist only to verify old records.

## Verify changes

Run relevant Vitest files with `npm test -- tests/api/dashboard.test.ts` or use `npm run test:watch`. `npm test` discovers the full suite, including a disposable cold restore. Use [the release procedure](OPERATIONS.md#reproducible-local-gates) for type checking, lint, production build, HTTP and HTTPS browser checks. All smoke checks need a checkout without local Next.js environment files.
