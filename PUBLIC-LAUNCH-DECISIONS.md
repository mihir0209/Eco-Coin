# Public launch decisions — approved defaults

The owner approved all five defaults on 30 December 2026. The approval authorizes implementation planning and specification work; it does not authorize a public launch or change the private evaluation's behavior.

## Approved decisions

| Area | Approved default | Decision owner | Gate |
| --- | --- | --- | --- |
| Recycling evidence and points | Keep owner reports explicitly self-reported. For any points with external value, require an approved recycler partner to submit a separate, attributable handoff record; retain owner report and partner evidence as distinct events. Define exception review, disputes, retention, and the point budget before issuance. Device signatures alone do not qualify as recycler evidence. | Product owner + recycler partner | F01; no value-bearing recycling issuance until the evidence and funding contract is tested. |
| Offer funding and fulfillment | Keep current offers disclosed as evaluation-only. For a public pilot, accept only offers with funds or inventory reserved before listing, a named fulfiller, eligibility and expiry terms, delivery tracking, a support path, and a tested compensating refund/reversal process. Limit the pilot to one partner and a fixed budget. A debit receipt remains proof of the ledger debit, not proof of delivery. | Product owner + catalog operator + partner | F02; block real redemptions until end-to-end fulfillment and failure/refund cases pass. |
| Registration, recovery, and privacy | Launch by invitation first. Verify email ownership before enabling account/device value flows; retain shared rate limits and session revocation. Keep the single-use offline recovery code as a user-held recovery factor and add a verified-email recovery route with abuse controls before open registration. Publish account export/deletion, retention, and abuse-contact rules. Do not promise recovery when both factors are lost. | Product owner + security/privacy owner | F03; public registration remains closed until flows, delivery, deletion, and traffic handling are accepted in deployment. |
| Backups and restore | Do not rely on the current Atlas M0 configuration, which reports provider backups disabled. Approved starting targets: RPO at most 15 minutes and RTO at most 4 hours; use encrypted automated backups with point-in-time recovery where supported, plus a separately controlled signing-key archive. Verify a restore to an isolated destination quarterly and after material database/key changes. Record actual loss window, recovery time, obligations, audit continuity, and receipt-key availability. | Database operator + service owner | F05; demonstrate the approved targets on the selected production tier before broader use. |
| Administrator security | Replace the shared `isAdmin` authority with least-privilege roles for catalog/offer operations and retired-record dispositions; keep global ledger integrity aggregate and read-only. Require individual accounts, phishing-resistant MFA where available, invite-only provisioning, periodic access review, and an audited emergency-access process. Preserve the existing ban on owner/device lookup and individual histories. | Security owner + service owner | F09; role separation, MFA, recovery, and audit behavior must be implemented and tested before public administration. |

## Related launch prerequisites

- **Manufacturer-code issuance (F06):** name authorized issuers, define point budgets and code distribution, and provide revocation and audit before issuing public codes.
- **Point precision and reconciliation (F07):** define precision, opening balances, adjustment authority, and correction records before points acquire external value.
- **Operations (F04, F08, F11):** retain per-revision deployed acceptance, verify alert delivery and on-call ownership, agree privacy retention, and name database, DNS, and fulfillment operators.
- **Physical acceptance (F12):** complete deployed phone and camera checks; simulated-camera coverage is not physical-device evidence.

## Review record

| Decision | Status | Date | Scope |
| --- | --- | --- | --- |
| All five defaults above | `approved` | 2026-12-30 | Proceed to implementation specification and staging planning. |

The named recycler, fulfillment partner, issuer, email provider, database tier, and operational owners still need to be selected. Those are execution inputs, not reversals of the approved defaults. Until the implementation and evidence gates close, keep the private-evaluation disclosures and do not expand public registration or advertise funded rewards.

The implementation-ready state transitions, data changes, API rules, migration order, and regression requirements are in [Public launch implementation](PUBLIC-LAUNCH-IMPLEMENTATION.md).
