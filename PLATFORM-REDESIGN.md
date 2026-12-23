# Eco-Coin platform redesign

Eco-Coin keeps one Next.js application and one MongoDB replica set. The private evaluation lets an owner register a device, report recycling and follow the points through to a receipt. The [foundation contract](FOUNDATION.md) defines the rules. [Onboarding](ONBOARDING.md#follow-a-request) maps those rules to source files and tests.

## What an owner can do

1. **Devices** opens first. Enter a manufacturer code or open the QR scanner. The dashboard distinguishes default health values from device reports. Owners can confirm recycling for any active device they own. The report is permanent and self-reported.
2. **History** shows the balance, point changes, recycling records and confirmations. The first ten transactions arrive with the dashboard. Older pages use the last entry’s timestamp and ID to keep the order stable when several entries share a timestamp. Settled redemptions with a signature have an expandable receipt.
3. **Rewards** shows earned points and evaluation offers. A redemption records the points spent. When a response goes missing, the original account can retry the saved request in the same browser and recover the receipt. The app has no delivery or donation service.

Account settings, sign-in and registration share the same password and session rules. Ordinary owners can create a single-use offline recovery code. Anyone with a signed-in account can confirm their password to sign out everywhere. Administrator provisioning and historical settlements use operator commands and the administrator API.

## Delivery phases

The first four phases cover work that can be proved with disposable accounts and databases. The [decision register](FOUNDATION.md#current-to-target-gap-register) assigns the remaining decisions to the people who can make them. The private evaluation can run while those decisions are open.

| Phase | Depends on | Work and completion test | State |
| --- | --- | --- | --- |
| 1. Protect the points shown to owners | Existing settlement contract | Bind a new debit to the exact price shown. Reject changed prices without spending; preserve committed and older receipt retries. Reject malformed device credits without changing settlement records and keep the dashboard usable. | Complete — local |
| 2. Preserve the accounting evidence | Existing retirement and restore contracts | Classify historical balances, invalid offers and open orders without changing records. Compare an isolated restore with a saved, versioned checkpoint. Detect altered BSON, index options/order and missing or extra collections before starting the app. | Complete — local |
| 3. Prepare the deployment checks | Existing migration and request contracts | Run a read-only preflight after migration. Demonstrate failures on an incompatible database or indexes. Verify opt-in request logs contain only fixed, bounded operational labels and preserve responses. | Complete — local |
| 4. Rehearse the integrated release | Phases 1–3 | Run the [local gates](OPERATIONS.md#reproducible-local-gates). Cover price changes and interrupted requests over HTTPS. Restart the demo database and app, reseed, sign in and recover the same receipt. | Complete — local |
| 5. Rehearse deployment and recovery | Phase 4 and an operator-selected host | Choose isolated environments and operators (F04/F11), witness a provider restore (F05), exercise alerts and retention (F08), run hosted CI on the authorized revision (F10) and verify ingress and real phone cameras (F12). | Canonical Vercel app deployed with fresh named Atlas M0 storage. Hosted CI passed on `3a83c41`; ingress and account/device/receipt/recovery flows were exercised on 23 December 2026. Follow-up acceptance checks the sign-out cache-header fix without resetting settlements. Provider restore, witnessed alert delivery and phone checks remain open |
| 6. Decide public operation | Phase 2 evidence and owner decisions | Agree on opening balances, precision and outstanding fractions (F07/F13), identity and administrator policies (F03/F09), issuer authority, recycler evidence and funded delivery (F01/F02/F06). Review each approved change and rehearse it on staging before public use. | Needs operating agreements |

Phases 1–3 have independent implementations. Phase 4 checks them together, including a repeatable restart of the persistent demo. Finance and product decisions can proceed while staging is prepared. A passing local check establishes only the behavior listed for its phase.

**Release evidence, 22 December 2026:** 183 tests passed across 25 files; TypeScript, ESLint, production build, HTTP smoke, persistent restart, two-instance HTTPS browser acceptance with screenshots, and production dependency audit (zero findings) passed locally and in two hosted CI runs on `c4794bf02c814691965ee22bbe14c1566e8a7f30`. The owner accepted the existing Vercel Production deployment and continued releases. Anonymous checks reached Vercel's sign-in gate, not the application. Provider restore, deployed authenticated acceptance and physical-phone camera acceptance remain unverified.

**Ingress follow-up, local evidence:** 230 tests passed across 27 files, including 47 new probe and anonymous-route cases. TypeScript, ESLint, production build, HTTP/restart/two-instance HTTPS browser smokes and the production dependency audit (zero findings) passed. The deployed probe exited with status 1 at the provider redirect, as intended; it did not follow the redirect or report application acceptance. Hosted evidence for this follow-up must identify its own revision.

**Fresh hosted evaluation, 23 December 2026:** [Operations](OPERATIONS.md#hosted-evaluation--23-december-2026) records the canonical app, fresh storage and live workflow observations. The dedicated account retains its three committed transactions, original receipt and 150-point balance; six private device codes remain. Exact release identifiers and final per-revision acceptance state are held in the owner-only manifest. This is not evidence of physical recycling, provider restoration or a phone camera.

Final integration regressions hold responses while two same-owner tabs attempt a redemption or retry. They verify one request, no debit for a rejected attempt, one debit for a committed attempt and receipt recovery after the response is lost. A browser without Web Locks submits no request and saves no new intent. Independent re-review found no remaining functional blocker in that coordination flow; the rendered error and pending states fit the checked widths.

## Why the application stays together

A single database transaction can update a device, the owner’s balance, the transaction history and any affected alerts. Splitting those writes across services would require a way to detect and repair partial settlements. The same database also coordinates attempt limits and session revocation across application instances.

| Decision | Implementation | Reason |
| --- | --- | --- |
| Load the owner’s dashboard once | `GET /api/dashboard` returns the profile, devices, earnings and first transaction page. Alerts and offers load separately. The scanner loads on demand. | A slow catalog or camera request can’t delay the first device view. |
| Resolve identity on the server | Browser writes use bounded bodies and same-origin checks. Production checks the configured `ECOCOIN_ORIGIN`. Sessions identify the owner. A displayed owner ID can detect an account change. | A tab can keep showing the previous account after another tab signs in. |
| Share account state | MongoDB tracks [attempt limits and session versions](FOUNDATION.md#identity-and-sessions). Password recovery consumes the saved code and revokes sessions in one transaction. Administrator accounts cannot use recovery codes. | Signing in on a different instance must respect the same limits and revocations. |
| Keep one recycling operation | The dashboard and signed device batches call `recycleDevice` inside a transaction. Device sync also stores the batch result and linked audit entries. | Two reports of the same event can credit the owner only once. An owner can obtain the device key, so a signature alone cannot prove physical recycling. |
| Separate balance from earnings | The owner record holds the balance. Earnings count qualifying registration and recycling credits. History also shows spending, pending or failed entries and legacy adjustments. | Historical balances can include fractional credits and opening amounts absent from transaction history. |
| Validate prices and preserve receipts | Offers require [whole, nonnegative point prices](FOUNDATION.md#points-and-redemption). Invalid historical offers stay stored and hidden. A retry checks the original owner, key and offer before reading the current catalog. | A changed offer cannot alter an existing settlement. A lost response cannot cause a second debit when retried with the same key. |
| Preserve historical obligations | A [password-confirmed disposition](ONBOARDING.md#retirement-operator-request-contract) records the source snapshot, evidence and payouts. Exact retries return the original journal. | A final disposition can happen only once. An obligation of 60.6 points must stay open until an operator resolves the fraction. |
| Reopen saved databases in place | The local runner and restore drill use the saved member address and wait for a writable primary. Demo seeding only inserts missing records. | A restart or seed rerun must preserve the replica configuration, claimed codes, accounts and receipts. |

## Alternatives considered

| Approach | Decision |
| --- | --- |
| Simplify wording and navigation alone | Clearer labels help, but they cannot correct inaccurate earnings or restore an interrupted redemption. |
| Keep the Next.js and MongoDB core | **Chosen for evaluation.** It preserves existing data and gives the dashboard, sync and operator tools a common transaction boundary. |
| Extract a separate accounting service | Revisit if independent operation justifies the migration. Reconcile an opening balance and agree on precision and adjustment rules first. |
| Connect issuers, recyclers and merchants | Requires approved issuers, physical evidence rules, funding, delivery and dispute handling. |
| Build an organization reporting product | Requires a confirmed customer, organization access model, measurement method and reporting standard. |

## What the local checks prove

The [release procedure](OPERATIONS.md#reproducible-local-gates) runs the full test suite, a production build, a persistent restart rehearsal, an HTTP workflow and a two-instance HTTPS browser workflow. The browser check verifies that same-owner clicks in two tabs create one request and debit, rejects changed displayed prices, preserves older saved requests, displays unusable historical credits without settling them, and follows a committed redemption through a lost response, reload, account switch, password reset and retry. It also opens the original receipt on the third page of History.

The [cold restore drill](OPERATIONS.md#backup-restore-and-rollback) compares the saved replica configuration, raw BSON and index definitions before the application reconnects. It detects BSON type changes, index key order/options, missing or extra collections and damaged records, then checks that a complete copy accepts new writes and returns prior settlements.

The [deployed ingress check](OPERATIONS.md#deployed-ingress-check) sends only three fixed, credential-free GETs and refuses redirects. It distinguishes the expected anonymous app responses from provider protection or unexpected pages without printing bodies or following sign-in links. Regression tests cover origin validation, request options, response contracts, streamed size bounds, deadlines, cleanup and errors; route tests verify anonymous rejection before database access. It does not replace authenticated acceptance or database preflight.

The [open decisions](FOUNDATION.md#current-to-target-gap-register) cover the operating model, public account policy, issuer authority, recycler evidence, funded fulfillment and historical reconciliation. Deployment evidence still needs acceptance through the intended HTTPS proxy, a phone camera and a witnessed restore from the database provider.

## References

- [OWASP Application Security Verification Standard](https://owasp.org/www-project-application-security-verification-standard/)
- OWASP API Security guidance on [object access](https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/) and [property access](https://owasp.org/API-Security/editions/2023/en/0xa3-broken-object-property-level-authorization/)
- [NIST SP 800-63B-4, Authentication and Authenticator Management](https://pages.nist.gov/800-63-4/sp800-63b.html)
