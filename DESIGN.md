---
name: "Eco-Coin Field Guide"
description: "A personal record for device care, owner-reported recycling, and evaluation points."
colors:
  pine: "#29372d"
  pine-hover: "#3b4b3d"
  ink: "#20251f"
  pine-primary-foreground: "#f9f6eb"
  paper: "#f3f0e5"
  sheet: "#fbf9f0"
  input-surface: "#fffef8"
  input-edge: "#9fa496"
  input: "#77796e"
  stock: "#e7e5d9"
  muted: "#e0ded2"
  divider: "#c9c7ba"
  deep-rule: "#aaa99b"
  research-forest: "#405647"
  pine-meta: "#e6e6da"
  pine-soft-text: "#f5f2e6"
  pine-route-note: "#edf0e4"
  action-soft: "#ffb093"
  muted-ink: "#50574d"
  route-chartreuse: "#d7f263"
  route-chartreuse-hover: "#cbe34f"
  route-line: "#a5be65"
  route-outline: "#99ac75"
  route-stamp: "#ff875f"
  action-persimmon: "#ed613a"
  action-persimmon-hover: "#dc4d2a"
  destructive: "#bd3b28"
  research-grid: "#e8ece7"
  reference-cobalt: "#4269a8"
typography:
  display:
    fontFamily: "Source Sans 3 Variable, sans-serif"
    fontSize: "clamp(40px, 4.7vw, 60px)"
    fontWeight: 760
    lineHeight: 0.94
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "Source Sans 3 Variable, sans-serif"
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
  data:
    fontFamily: "Playfair Display Variable, Georgia, serif"
    fontSize: "21px"
    fontWeight: 500
    lineHeight: 1.12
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
  small: "4px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  section: "32px"
components:
  button-primary:
    backgroundColor: "{colors.action-persimmon}"
    textColor: "{colors.ink}"
    rounded: "{rounded.button}"
    height: "45px"
    padding: "0 17px"
  button-primary-hover:
    backgroundColor: "{colors.action-persimmon-hover}"
  tab-indicator:
    backgroundColor: "{colors.action-persimmon}"
    height: "2px"
  input:
    backgroundColor: "{colors.input-surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "44px"
  route-diagram:
    accentColor: "{colors.route-chartreuse}"
    lineColor: "{colors.route-line}"
    outlineColor: "{colors.route-outline}"
  record-surface:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    borderColor: "{colors.divider}"
  dialog:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    rounded: "{rounded.dialog}"
    padding: "24px"
---

# Design System: Eco-Coin Field Guide

## Overview

**Creative North Star: "The Neighborhood Tool-Library Field Guide"**

Eco-Coin reads like a useful record at a neighborhood service counter. Pine establishes the shell; warm recycled-stock tones make account and research records easy to read; a chartreuse route connects real owner actions; persimmon marks an action; and cobalt identifies references and receipts. Compact, expressive sans-serif headings give owner screens a confident welcome while dense tables and evidence notes stay restrained and direct.

The visual system separates recorded events, device-reported measurements, owner-entered recycling reports, and estimates through ordinary labels and clear hierarchy. The research surface keeps its source, local-only boundary, experimental threshold, forecast unit, and limitations adjacent to its controls.

**Key Characteristics:**
- Workshop-counter palette and squared paper forms.
- The four-stop route makes the owner-reporting step explicit.
- Familiar tabs, forms, buttons, tables, and accessible dialogs.
- Honest estimates and evidence boundaries stay legible.

## Colors

The palette pairs dark pine with warm paper, chartreuse wayfinding, persimmon actions, and a quiet cobalt evidence mark.

### Primary
- **Dark pine** (#29372d): account and research headers and the owner route surface.
- **Route chartreuse** (#d7f263): the branded mark, active specimen, points stop, and route accents.
- **Route line** (#a5be65) and **route outline** (#99ac75): dotted route connector and pine stop borders.
- **Route stamp** (#ff875f): owner-report icon against its persimmon ring.

### Secondary
- **Action persimmon** (#ed613a): primary actions, the owner-report marker, and the research-only banner.
- **Soft owner report** (#ffb093): the owner-action label within the pine route.

### Tertiary
- **Reference cobalt** (#4269a8): receipt and research accents, report notes, and focus indication.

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

**The Evidence Color Rule.** Use cobalt for references and receipts. Keep action orange attached to an actionable control or an explicit research warning.

## Typography

**Display Font:** Source Sans 3 Variable (with system sans-serif fallback)
**Body Font:** Source Sans 3 Variable (with system sans-serif fallback)
**Label/Mono Font:** Source Sans 3 Variable; use a system monospace stack only for hashes and source identifiers.

**Character:** Bold, tightly tracked sans-serif headings make owner screens immediately welcoming. Body text is compact and highly legible; serif numerals in the research surface lend measured data a quieter editorial cadence.

### Hierarchy
- **Display** (weight 760, `clamp(40px, 4.7vw, 60px)`, line-height .94): the dashboard route statement.
- **Headline** (weight 750, `clamp(26px, 3vw, 39px)`, line-height 1.08): owner task and account-ledger headings.
- **Title** (weight 720, 19px): device and record titles.
- **Body** (weight 400, 13–15px, line-height 1.45–1.55): explanatory copy; keep long descriptions near 65–75 characters per line.
- **Label** (weight 700, 12px, tracking up to .08em): dataset names, evidence states, and compact metadata. Chart ticks and source hashes may use a smaller data-specific treatment.

## Layout

At desktop widths, center the owner workspace in a 1260px maximum-width container. Place the route statement and four equal route stops in a two-column hero; put owner tabs and the first device heading directly below. Keep record details dense but well separated, with tabular figures and plain, open ledgers.

At 900px, reduce the two-column proportions to fit. At 720px, the route statement stacks above its four equal-width stops. At 390px and below, keep the wordmark, full points balance, notification, and account actions on one aligned row with 44px action targets; route notes give way to the four route labels. Keep local-only status and version metadata on a separate line in the research header on phones. Stack the research selection rail above the reading surface below 720px.

Use an 8px spacing rhythm: 8px within control groups, 12–16px between related items, and 24–32px between sections. Preserve touch targets of at least 44px for form controls and important actions.

## Elevation & Depth

The interface is flat by default. Warm stock-on-paper tonal differences and thin rules establish grouping. Keep the soft, offset dialog shadow and the lighter research-panel shadow distinct; the chartreuse route is a connector, not a glow or a shadow effect.

### Shadow Vocabulary
- **Dialog** (`0 16px 60px rgb(21 28 21 / 22%)`): lifts account and action dialogs above their backdrop.
- **Research panel** (`0 3px 14px rgb(32 37 31 / 8%)`): lifts the reading surface just above warm paper.

## Shapes

Use square edges for brand marks, route stops, records, tabs, and main work surfaces. Keep buttons and dialog corners at 2px, and form fields at 1px. The only circular shape in the route graphic is the persimmon owner-report stamp, which identifies the owner-entered step.

## Components

### Buttons
- **Shape:** squared with a 2px corner.
- **Primary:** persimmon with ink text, a minimum 45px height, and 17px horizontal padding.
- **Hover / Focus:** darken the action surface on hover. Show a clear 2px cobalt or pine focus outline with offset.
- **Secondary / Ghost:** retain familiar outlines and text affordances on paper; balance and account controls stay readable on pine.

### Forms and dialogs
- Use a warm reading sheet, a clear 1px border, 44px fields, and readable labels.
- Dialogs use a solid reading-sheet background and a subdued backdrop. Keep task copy and error recovery inside the dialog.

### Tabs and route
- Tabs retain familiar labels and keyboard behavior, with a persimmon underline on the selected tab.
- The four route stops retain their order and names. Stop two explicitly reads “You report.” Never use the route to suggest Eco-Coin verified a handoff.

### Records and research
- Use open lists, dividers, readable tables, and tabular figures for account history and receipts.
- The research surface identifies the NASA source and license next to the selectable reference cells; keep its browser-local and experimental boundaries visible. Its reference-cell, notebook, model, origin and measurement controls use at least 44px hit areas; focus remains visible when the skip link moves focus to the workbench.

## Do's and Don'ts

- Do distinguish owner reports from device-reported values, estimates, settled receipts, and unverified lab notebook entries.
- Do label points as nontransferable and evaluation offers as unfulfilled listings.
- Do honor keyboard focus, reduced motion, and phone-width layouts.
- Don't imply collection, independently verified recycling, delivered rewards, cryptocurrency, or real-world product-life predictions.
- Don't add an administrative dashboard for API/operator workflows.
- Don't use a decorative halo, dense all-caps labeling, or generic nested-card scaffolds in place of a clear task hierarchy.
