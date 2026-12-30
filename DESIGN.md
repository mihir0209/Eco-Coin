---
name: "Eco-Coin Woven Device Record"
description: "Source-labeled device readings, self-reported recycling, and nontransferable account points."
colors:
  midnight-ink: "#091722"
  deep-blue-stock: "#102231"
  weave-rule: "#536676"
  cream-reading: "#f4efd9"
  cream-strong: "#f7f1df"
  muted-reading: "#c2c9c4"
  gold: "#ddb845"
  gold-hover: "#efcf63"
  gold-label: "#d7b667"
  dark-gold: "#aa852f"
  owner-paper: "#e8ece9"
  operator-paper: "#f4f5ef"
  body-ink: "#122632"
  body-muted: "#43525a"
  focus-ink: "#8b6e22"
  action-persimmon: "#ed613a"
  reference-cobalt: "#4269a8"
  destructive: "#bd3b28"
typography:
  display:
    fontFamily: "Host Grotesk Variable, Source Sans 3 Variable, sans-serif"
    fontSize: "clamp(44px, 4.6vw, 66px)"
    fontWeight: 700
    lineHeight: 0.98
    letterSpacing: "-0.045em"
  headline:
    fontFamily: "Host Grotesk Variable, Source Sans 3 Variable, sans-serif"
    fontSize: "clamp(26px, 3vw, 39px)"
    fontWeight: 750
    lineHeight: 1.08
    letterSpacing: "-0.04em"
  title:
    fontFamily: "Source Sans 3 Variable, sans-serif"
    fontSize: "19px"
    fontWeight: 720
    lineHeight: 1.2
  body:
    fontFamily: "Source Sans 3 Variable, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Source Sans 3 Variable, sans-serif"
    fontSize: "12px"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "0.08em"
rounded:
  control: "1px"
  button: "2px"
  dialog: "2px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  section: "32px"
components:
  button-primary:
    backgroundColor: "{colors.gold}"
    textColor: "{colors.midnight-ink}"
    rounded: "{rounded.button}"
    height: "45px"
    padding: "0 18px"
  button-primary-hover:
    backgroundColor: "{colors.gold-hover}"
  tab-indicator:
    backgroundColor: "{colors.gold}"
    height: "2px"
  input:
    backgroundColor: "#fffef8"
    textColor: "{colors.body-ink}"
    rounded: "{rounded.control}"
    height: "44px"
  woven-record:
    backgroundColor: "{colors.deep-blue-stock}"
    textColor: "{colors.cream-reading}"
    borderColor: "{colors.weave-rule}"
  dialog:
    backgroundColor: "#fbf9f0"
    textColor: "{colors.body-ink}"
    rounded: "{rounded.dialog}"
    padding: "24px"
---
# Design System: Eco-Coin Woven Device Record

## Overview

**Creative North Star: "The Woven Device Record"**

Eco-Coin reads like a device record unrolled over a dark, midnight-blue field. Closely spaced warp lines show that the four steps belong to one timeline; horizontal rules keep entries distinct. Gold identifies entry numbers, source labels, and actions. Cream carries the reading text. Operators use the same record language in a denser, neutral work surface.

The visual system labels account entries, device-reported measurements, owner-entered recycling, estimates, and ledger points by source. The owner workspace explains defaults and estimates next to the reading. Operator controls state their limitations near catalog, legacy-record, and integrity actions.

**Key Characteristics:**
- Midnight ink, tightly spaced warp rules, and a gold weft.
- Four chronological entries keep registration, device reports, recycling reports, and points visibly separate by source.
- Familiar forms, tabs, buttons, tables, and accessible dialogs.
- Reading defaults, estimates, nontransferable points, unfulfilled offers, and the limits of signed-ledger integrity remain legible.

## Colors

The landing and owner record palette pairs midnight ink and deep blue stock with cream reading text and muted gold.

### Primary
- **Midnight ink** (#091722): the public and owner record ground.
- **Deep-blue stock** (#102231): woven record panels and dark reading notes.
- **Weave rule** (#536676): borders and horizontal thread dividers.
- **Gold** (#ddb845): row numbers, source labels, and primary actions.
- **Cream reading** (#f4efd9): primary text on the record ground.
- **Muted reading** (#c2c9c4): supporting copy on dark surfaces.
- **Dark pine** (#29372d): research and legacy surfaces that retain the field-guide system.

### Secondary
- **Action persimmon** (#ed613a): owner-side actions such as Add device and Record recycling.

### Tertiary
- **Reference cobalt** (#4269a8): receipt and research accents where they remain in the existing workbench.

### Neutral
- **Field-guide ink** (#20251f): primary text and text on chartreuse or persimmon.
- **Pine primary foreground** (#f9f6eb): text and icons on the pine shell.
- **Warm paper** (#f3f0e5): the page background.
- **Reading sheet** (#fbf9f0): forms and dialog surfaces.
- **Input porcelain** (#fffef8): form fields and focused measurement controls.
- **Input edge** (#9fa496): account-field outlines.
- **Recycled stock** (#e7e5d9): tabs and supporting record surfaces.
- **Muted stock** (#e0ded2): secondary control and container surfaces.
- **Pine metadata** (#e6e6da): secondary research-header labels on dark pine.
- **Pine primary text** (#f5f2e6) and **pine route notes** (#edf0e4): ordered labels and supporting route copy on dark pine.
- **Soft action** (#ffb093): the explicit owner-report route label on dark pine.
- **Clear muted ink** (#50574d): explanatory copy.
- **Input control** (#77796e): reusable input color baseline.
- **Destructive red** (#bd3b28): errors and destructive feedback.
- **Stock divider** (#c9c7ba): borders and rules.
- **Research grid** (#e8ece7): understated plot grid lines.

**The Evidence Color Rule.** Gold identifies the woven record and actionable controls. Keep persimmon attached to owner-side actions. Never use either as evidence of a physical outcome.

## Typography

**Display Font:** Host Grotesk Variable (with system sans-serif fallback)
**Body Font:** Source Sans 3 Variable (with system sans-serif fallback)
**Label/Mono Font:** Source Sans 3 Variable; use a system monospace stack only for hashes and source identifiers.

**Character:** Compact bold headings echo the selected record composition. Body copy remains plain and legible; monospaced ledger digits are reserved for hashes and source identifiers.

### Hierarchy
- **Display** (Host Grotesk, weight 700, 66px at the 1440px reference): the public record statement.
- **Headline** (weight 750, `clamp(26px, 3vw, 39px)`, line-height 1.08): owner task and account-ledger headings.
- **Title** (weight 720, 19px): device and record titles.
- **Body** (weight 400, 13–15px, line-height 1.45–1.55): explanatory copy; keep long descriptions near 65–75 characters per line.
- **Label** (weight 700, 12px, tracking up to .08em): dataset names, evidence states, and compact metadata. Chart ticks and source hashes may use a smaller data-specific treatment.

## Layout

At the 1440×1020 desktop reference, keep the public navigation on a 1092px rule. The landing hero uses a 0.75/1.0 two-column split: the three-line statement on the left and a four-row woven record on the right. The source definitions begin immediately under the next horizontal rule. The owner record reuses the same weave above accessible device, history, and offer tabs. The operator workspace uses a compact role/sidebar rail and a wide, task-focused reading area.

At 1060px, tighten the desktop landing and operator columns. At 760px, stack the landing statement above the four-row thread and collapse operator navigation into a four-target bar. Keep source labels and record rows readable at 320px; never add horizontal scrolling.

Use an 8px spacing rhythm: 8px within control groups, 12–16px between related items, and 24–32px between sections. Preserve touch targets of at least 44px for form controls and important actions.

## Elevation & Depth

The interface is flat by default. Midnight ink, deep-blue stock, cream text, gold rules, and thin dividers establish grouping. Keep the soft, offset dialog shadow and the lighter research-panel shadow distinct; the woven grid is structure, not a glow or a shadow effect.

The public record rows use a restrained 420ms downward unroll with staggered 70ms offsets when motion is allowed. Reduced-motion users receive the settled record immediately.

### Shadow Vocabulary
- **Dialog** (`0 16px 60px rgb(21 28 21 / 22%)`): lifts account and action dialogs above their backdrop.
- **Research panel** (`0 3px 14px rgb(32 37 31 / 8%)`): lifts the reading surface just above warm paper.

## Shapes

Use square edges for brand marks, route stops, records, tabs, and main work surfaces. Keep buttons and dialog corners at 2px, and form fields at 1px. The only circular shape in the route graphic is the persimmon owner-report stamp, which identifies the owner-entered step.

## Components

### Buttons
- **Shape:** squared with a 2px corner.
- **Primary:** gold with midnight-ink text, a minimum 45px height, and 18px horizontal padding.
- **Hover / Focus:** lighten the gold action surface on hover. Show a clear 2px gold or dark-gold focus outline with offset.
- **Secondary / Ghost:** retain familiar outlines and text affordances on paper; balance and account controls stay readable on pine.

### Forms and dialogs
- Use a warm reading sheet, a clear 1px border, 44px fields, and readable labels.
- Dialogs use a solid reading-sheet background and a subdued backdrop. Keep task copy and error recovery inside the dialog.

### Tabs and route
- Tabs retain familiar labels and keyboard behavior, with a gold underline on the selected tab.
- The four route stops retain their order and names. Stop two explicitly reads “You report.” Never use the route to suggest Eco-Coin verified a handoff.

### Records and research
- Use open lists, dividers, readable tables, and tabular figures for account history and receipts.
- The research surface identifies the NASA source and license next to the selectable reference cells; keep its browser-local and experimental boundaries visible. Its reference-cell, notebook, model, origin and measurement controls use at least 44px hit areas; focus remains visible when the skip link moves focus to the workbench.

## Do's and Don'ts

- Do distinguish owner reports from device-reported values, estimates, settled receipts, and unverified lab notebook entries.
- Do label points as nontransferable and evaluation offers as unfulfilled listings.
- Do honor keyboard focus, reduced motion, and phone-width layouts.
- Don't imply collection, independently verified recycling, delivered rewards, cryptocurrency, or real-world product-life predictions.
- Don't turn the operator workspace into owner lookup, device lookup, or individual account history.
- Don't use a decorative halo, dense all-caps labeling, or generic nested-card scaffolds in place of a clear task hierarchy.
