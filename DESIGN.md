---
name: Arno
description: An agent-first money interface with an iridescent presence and computed receipts.
colors:
  ground: "#0e0f0c"
  surface: "#171814"
  surface-raised: "#22241e"
  surface-high: "#2c2f27"
  hairline: "rgba(255, 255, 255, 0.08)"
  ink: "#f6f7f0"
  ink-secondary: "#a3a79a"
  ink-tertiary: "#82867a"
  action-lime: "#d4ff3a"
  action-hover: "#e2ff74"
  lime-ink: "#111209"
  user-cobalt: "#2b59ff"
  teal: "#1ec8a5"
  positive: "#3ee07f"
  warning: "#ff8a3d"
  due: "#ff6a2b"
  sun: "#ffd23a"
  negative: "#ff5a4f"
typography:
  display:
    fontFamily: '"Bricolage Grotesque", ui-sans-serif, system-ui, sans-serif'
    fontSize: "clamp(56px, 7vw, 104px)"
    fontWeight: 800
    lineHeight: 0.9
    letterSpacing: "-0.065em"
  headline:
    fontFamily: '"Bricolage Grotesque", ui-sans-serif, system-ui, sans-serif'
    fontSize: "32px"
    fontWeight: 800
    letterSpacing: "-0.04em"
  title:
    fontFamily: '"Bricolage Grotesque", ui-sans-serif, system-ui, sans-serif'
    fontSize: "clamp(28px, 3vw, 40px)"
    fontWeight: 800
    lineHeight: 1.1
    letterSpacing: "-0.035em"
  body:
    fontFamily: '"Bricolage Grotesque", ui-sans-serif, system-ui, sans-serif'
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
  mono:
    fontFamily: '"JetBrains Mono", "Bricolage Grotesque", ui-monospace, monospace'
rounded:
  control: "14px"
  card: "18px"
  tile: "24px"
  large: "28px"
  goal: "30px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  xxl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.action-lime}"
    textColor: "{colors.lime-ink}"
    rounded: "{rounded.control}"
    padding: "9px 16px"
  button-primary-hover:
    backgroundColor: "{colors.action-hover}"
  button-ghost:
    backgroundColor: "rgba(118, 118, 128, 0.16)"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "30px"
  tile:
    rounded: "{rounded.tile}"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "9px 12px"
  badge:
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.pill}"
    padding: "2px 8px"
---

# Design system: Arno

## Overview

**Creative North Star: "The living agent."** The agent is the product, and money is what it works
on. An iridescent orb, a generous composer, confident type, and computed verdicts give the agent
its presence. A dark olive ground holds an expressive interface that stays exact about financial
evidence. This file records the reusable visual system as built. Page structure and routes live in
[`docs/arno/specs/web-interface.md`](docs/arno/specs/web-interface.md).

- A near-black olive ground with three tonal surfaces.
- Self-hosted Bricolage Grotesque, with JetBrains Mono for identifiers and measurements.
- Lime for actions and verdicts, cobalt for the user's messages, a mesh for lead figures, and one
  iridescent orb.
- Large rounded objects, readable evidence, and explicit unknown states.
- The conversation stays mounted while you explore your money.

### Where styles live

Styling is hand-written CSS in eight files under `web/src/`. Each owns an area:

- `styles.css`: tokens and base elements.
- `shell.css`: the rail, tab bar, page frames, Ask, and recaps.
- `aui.css`: the chat thread.
- `chat/flow.css`: Flow View.
- `chat/first-run.css`: first-run setup.
- `panels/Activity.css`, `panels/MoneyViews.css`, and `panels/Settings.css`: those panels.

Tokens are the `:root` custom properties in `styles.css`. Tailwind 4 supplies its theme and
utilities, without preflight, only for the shadcn and assistant-ui components in
`web/src/components/`. Their tokens sit in a second `:root` in `aui.css`.

**Add a style to the stylesheet that owns its area, and use tokens.** Don't add a stylesheet, a
token set, inline hex colors, or a styling library; a new stylesheet goes through the weight rule
in `AGENTS.md`.

Build from what's installed:

- `radix-ui` for dialogs, tabs, hover cards, and confirms.
- `lucide-react` for icons, `recharts` for charts, and `motion` for animation.
- `@xyflow/react` for Flow.
- `@assistant-ui/*` for the chat runtime and tool UI.
- shadcn's `components/ui/` for primitives, and `components/ai-elements/` for citations.

## Colors

Lime carries the agent's action, and cobalt carries the user's voice. Teal joins them in the mesh.
Positive, due, warning, and negative keep their own semantic colors.

| Design token | CSS variable | | Design token | CSS variable |
|---|---|---|---|---|
| ground | `--bg` | | action-lime | `--lime` |
| surface | `--surface` | | action-hover | `--lime-hover` |
| surface-raised | `--surface-2` | | lime-ink | `--lime-ink` |
| surface-high | `--surface-3` | | user-cobalt | `--you` |
| hairline | `--line` | | teal | `--cyan` |
| ink | `--text` | | positive | `--green` |
| ink-secondary | `--sub` | | warning | `--orange` |
| ink-tertiary | `--ter` | | due / sun / negative | `--due` / `--sun` / `--red` |

The radial gradient `--mesh` runs through lime, soft green, teal, and cobalt. It fills lead
summary cells, the cash tile, and receivables, all with dark text. The conic gradient `--iris` is
the orb's material. Neither gradient encodes a probability. `--blue` and `--blue-hover` are
compatibility names that resolve to lime.

- **The two-voices rule.** Primary actions use lime with dark ink. User message bubbles use cobalt
  with white text.
- **The evidence rule.** Color can emphasize a result, but its amount, direction, date, and
  uncertainty stay readable as text. Cash on hand never means money that's free to spend.

## Typography

Bricolage Grotesque sets the whole interface, large figures included. Its heavy weights and tight
tracking give answers their presence. JetBrains Mono is for serials, dense dates, code, and
machine text, with Bricolage as its rupee-glyph fallback. Both fonts ship from `web/public/fonts`.

- The recap figure is the display size, and Ask's title follows the `title` token.
- Area headings are 32px, and body copy is 15px.
- Amounts use tabular numerals and Indian grouping. Long names wrap, and explanations stay near
  65–75 characters per line.
- Create hierarchy with weight and size. Keep tracking at -0.04em or looser. The recap figure
  (-0.065em) is the only exception, and older tight labels aren't a template.

## Layout

An 84px icon rail frames the desktop. It holds six destinations: Ask, Chats, Money, Activity,
Recaps, and Settings.

- Money's tabs are Timeline, Accounts, Schedules, Goals, and People.
- Activity's tabs are Ledger, Imports, and Inbox.
- Data pages use 32px gutters and scroll in their own container. Area headings and pill tabs stay
  in view while the content scrolls.
- At 900px and below, the rail becomes a bottom tab bar: Ask, Money, Activity, Recaps, and
  More (Settings). Chats opens from the thread's history.
- Phone layouts use 16px gutters, reserve the bar's height and safe area, and stack their content.
  Wide tables scroll inside their own region.

Spacing follows 4, 8, 12, 16, 24, and 32px steps. Tiles sit 16px apart, and a section has more
space above its heading than below it.

## Elevation & Depth

Tonal surfaces do most of the separating, and hairlines divide rows, table sections, and the rail.
Shadows lift only the composer, dialogs, and sheets. The orb's glow belongs to the orb, so don't
add halos to controls.

Hover and focus respond quickly. Selection, the caret, scrollbars, and focus rings all come from
the same palette.

## Shapes

- **Controls:** default buttons and fields use 14px corners (`--radius-sm`).
- **Pills (99–999px):** tabs, view toggles, chips, citations, badges, Ask links, and
  `.pill-button`.
- **Cards:** `.card` uses 18px.
- **Tiles:** tiles, movements, chat cards, and inbox items use `--radius` (24px).
- **Large surfaces:** the timeline, stories, people tiles, and upload surfaces use 28px.
- **Goal tiles:** 30px.
- **User bubble:** cobalt, with a tighter lower corner.
- **Icons:** Lucide draws functional icons, and SVG draws rings, timelines, and charts.

## Components

### The orb

One iridescent orb (`Orb.tsx`) stands for the agent. It appears in the rail, on Ask, at sign-in,
and in Flow View, and still orbs mark agent notes in Recaps, Accounts, Goals, and Inbox. The orb
spins and breathes only while the agent is present or working, and only while it's on screen. It
runs faster while thinking. Reduced motion stops it.

### Chat and widgets

The thread renders tool results as grounded widgets from native chat parts (`chat/widgets/`):

- `MetricHero`, `InteractiveChart`, `WaterfallChart`, and `ComparisonMatrix` through the registry.
- `AffordabilityLab`, `BreakdownTable`, `TimelineStrip`, `GoalProgressRing`, `StoryCard`,
  `ImportReviewWidget`, and `ActionConfirmCard`.

A widget shows only figures that its tool returned. A thread offers a chat or Flow toggle, and
Flow draws each turn as an `@xyflow/react` graph. Citations open as hover cards, for both web sources
and ledger rows.

### Receipts and affordability

A computed receipt gives the verdict, the chance the floor holds, and the lowest median with its
date. `AffordabilityLab` pairs those figures with a gauge, the median curve, and the P10–P90 range.
An unknown starting balance suppresses the forecast, and an unset floor suppresses its
probability.

### Money objects

- **Accounts:** the cash tile carries the mesh. Credit-card tiles alternate cobalt and
  orange-to-sun faces by position.
- **People:** tiles show who owes whom.
- **Goals:** each goal leads with an SVG progress ring and a date backed by the projection.

Every tile shows actual ledger and statement facts.

### Activity and settings

A movement opens in a Radix dialog with a prominent amount, the evidence, and its balanced legs.
Imports start with an upload surface, followed by history and review. Agent memory lives in
Settings, with explicit edit, enable or disable, and delete actions.

### Loading, empty, and error states

Skeletons shaped like the layout (`Skeleton.tsx`, `components/ui/skeleton.tsx`) reserve space on
first load, and a refresh keeps the existing data on screen. An empty panel explains what's missing
and offers an Ask action. An error stays beside the affected section with a recovery control. A
missing balance, target, date, or forecast stays explicit.

## Do's and Don'ts

- Do keep the orb as the agent's only visual presence.
- Do pair every displayed amount with its meaning and source.
- Do use dark ink on lime and mesh surfaces.
- Do preserve keyboard focus, native controls, and reduced-motion behavior.
- Do distinguish a projection range from individual simulated runs.
- Don't invent balances, completion dates, payment states, or memory types.
- Don't add lasting writes or submit chat prompts as a styling shortcut.
- Don't put real financial data in committed mockups or fixtures.
- Don't restore the superseded system-font, blue-action, four-area design.
- Don't add kicker labels above headings or decorative side stripes.
