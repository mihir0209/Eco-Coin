# Product

## Users and jobs

- **Account owners** register devices with a manufacturer code or QR code, review device-reported health and performance, record their own recycling report, review point changes and receipts, and redeem points against evaluation offers.
- **Lifecycle researchers** inspect a local-only research workbench built around a published reference-capacity series and notebooks whose measurements are operator-entered and unverified. **Administrators** manage evaluation listings, allowlisted retired-record dispositions, and global signed-ledger integrity.

## Purpose and position

Eco-Coin is a private evaluation for keeping device history, self-reported recycling events, and nontransferable account points together. It connects device records and reported recycling to an account history without presenting that history as independent proof of physical recycling.

## Capabilities

- Owners can register and review their own devices, record recycling, view history, inspect settled redemption receipts, manage account recovery, and redeem points against evaluation offers.
- The lifecycle research workbench supports local exploration of a fixed reference series and locally saved operator notebooks.
- The operator workspace exposes only offer management, allowlisted retired-record dispositions, their limited historical metadata, and global ledger integrity. It does not provide owner lookup, device lookup, or individual account histories.

## Constraints and evidence

- Device health and performance begin at 100 until a device reports values; the record labels when readings were received. Remaining life and CO2 savings are estimates.
- Recycling reports are owner-entered. Eco-Coin does not collect devices or independently verify recycling.
- Points are nontransferable account entries, not cryptocurrency. Redeeming points records a debit and receipt; the app does not deliver goods, discounts, or donations.
- The research workbench is available only in the explicitly enabled local development environment. Research, virtual, and experimental results do not establish physical hardware operation or approval.
- Keep physical lifecycle gates fail-closed until real evidence and approved independent review are supplied.

## Platform

- Web application built with Next.js, React, and TypeScript. Account data is served through authenticated APIs backed by MongoDB.
- Support desktop and mobile browsers, keyboard navigation, visible focus, readable contrast, and reduced-motion preferences.
