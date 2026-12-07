# UI — Apple-style, light default

Initial direction, to be iterated. The reference is **a native macOS developer tool**, not a marketing site: dense, quiet, keyboard-first, with translucent chrome and motion that starts from the pointer.

Rules here are binding until changed in this file. Every value below is a token in `apps/web/src/styles/tokens.css`; components never hardcode a colour, radius, or duration.

## Layout

```
┌──────────────┬────────────────────────────────────┬──────────────┐
│ rail 260px   │ graph canvas (scrolls)             │ inspector    │
│ translucent  │                                    │ 360px        │
│              │  ●──●──●  feat/x                   │ solid card   │
│ repo         │      ╲                             │ commit /     │
│ branches     │       ●──●  main                  │ module /     │
│ filters      │                                    │ range        │
│              │                                    │              │
└──────────────┴────────────────────────────────────┴──────────────┘
                                    chat dock (floating, bottom-right)
```

- The rail is translucent and content scrolls **under** it; no 1px divider — fade a mask where content meets chrome.
- The inspector is a solid card that slides in from the trailing edge. Same edge out. `transform-origin` is the selected node, so it reads as growing from the thing you clicked.
- The chat dock is a 56px pill that expands to 380×560. It never covers the graph's selected node; it repositions instead.
- Light is the default; toggle persists in `localStorage`.

## Tokens

| Token | Light | Dark |
|---|---|---|
| `--bg` | `#F5F5F7` | `#131315` |
| `--surface` | `#FFFFFF` | `#1C1C1E` |
| `--surface-2` | `#FBFBFD` | `#242426` |
| `--fg` | `#1D1D1F` | `#F5F5F7` |
| `--muted` | `#6E6E73` | `#98989D` |
| `--border` | `rgba(0,0,0,.08)` | `rgba(255,255,255,.10)` |
| `--accent` | `#0071E3` | `#0A84FF` |
| `--success` | `#1D8A4A` | `#30D158` |
| `--warning` | `#B25000` | `#FF9F0A` |
| `--error` | `#D70015` | `#FF453A` |

Lane colours (Apple system palette, legible in both modes): `--c1 #0071E3`, `--c2 #FF9500`, `--c3 #30B0C7`, `--c4 #AF52DE`, `--c5 #34C759`, `--c6 #FF2D55`. Lanes are assigned in branch order and never recolour when filtering — a branch keeps its colour.

Spacing: 4 · 8 · 12 · 16 · 24 · 32 · 48. Radii: 6 (controls) · 10 (cards) · 14 (popovers/sheets). Shadows are layered and low-alpha; a card is `0 1px 2px rgba(0,0,0,.04), 0 8px 24px rgba(0,0,0,.06)`.

## Type

System stack, because it already ships optical sizing and tracking tables:

```css
--font-ui: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
--font-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace;
```

| Role | Size / weight | Tracking | Leading |
|---|---|---|---|
| Page title | 28 / 600 | `-0.02em` | 1.15 |
| Section | 20 / 600 | `-0.011em` | 1.25 |
| Body / UI | 13 / 400 | `0` | 1.45 |
| Caption / meta | 11 / 500 | `+0.01em` | 1.35 |
| Code, SHAs | 11.5 mono | `0` | 1.5, `tabular-nums` |

Tracking is **size-specific** — never one value for all sizes. Emphasis comes from weight, not size. Spacing is in `rem` so Dynamic Type-like zoom scales the layout too.

## Materials

```css
.rail {
  background: color-mix(in srgb, var(--surface) 72%, transparent);
  backdrop-filter: blur(24px) saturate(180%);
  border-right: 1px solid var(--border);
}
```

- Chrome (rail, sticky graph header) is translucent; content scrolls under it, with a soft mask instead of a hard divider.
- Never stack a light translucent surface on another — legibility collapses.
- Larger surfaces read thicker: stronger blur and deeper shadow than a chip.
- Dim to focus (dimming scrim behind the chat on narrow screens), separate to keep flow (inspector offset, no scrim).
- `@media (prefers-reduced-transparency: reduce)` → solid `--surface`, no blur.

## Motion

The interface is fluid because it starts from the on-screen value, inherits velocity, and can be reversed mid-flight. Use `motion` (springs), **not** CSS transitions, for anything a user can grab or interrupt.

| Interaction | Spring | Notes |
|---|---|---|
| Press feedback | `scale(0.97)`, 100 ms ease-out | fires on `pointerdown`, not click |
| Selection / focus move | response `0.3`, damping `1.0` | critically damped, no overshoot |
| Inspector in/out | response `0.35`, damping `1.0` | from the clicked node's origin |
| Popover / sheet | response `0.4`, damping `0.8` | bounce **only** because a gesture opened it |
| Chat dock expand | response `0.35`, damping `0.9` | drag-release carries velocity |
| Node hover | `1.06`, 120 ms | transform only |
| List entrance | 20 ms stagger, max 6 | never re-animate on filter |
| Graph drag-scroll | — | 1:1 tracking, project momentum on release |

Rules:

1. **Respond on pointer-down.** Every button, node, and row highlights before release.
2. **Interruptible.** Never lock input during a transition. An interrupted animation starts from the *presentation* value (read the live transform), never the logical target — otherwise it jumps.
3. **Velocity handoff.** On release, pass pointer velocity to the spring (`velocity` in px/s). No seam between drag and animation.
4. **Momentum projection.** Pick the landing point from `current + (v/1000)·d/(1−d)`, `d = 0.998` — never snap from the release point.
5. **Rubber-band.** Past the graph's edges, resistance grows: `(o·dim·0.55)/(dim + 0.55·|o|)`. Never a hard stop.
6. **Symmetry.** Whatever slides in from the right leaves to the right.
7. **Hints.** Intermediate frames point toward the outcome (inspector grows toward the node's lane).
8. **Composite only.** Animate `transform` and `opacity`; `will-change` only after a measured drop.

```css
@media (prefers-reduced-motion: reduce) {
  .inspector { transition: opacity 150ms ease; transform: none !important; }
  .node:hover { transform: none; }
}
@media (prefers-contrast: more) {
  .rail { background: var(--surface); backdrop-filter: none; border-right-color: var(--fg); }
}
```

## Components

| Component | States | Notes |
|---|---|---|
| Intake field | idle · focused · invalid · cloning (phase + %) | One input, one button. Errors inline under the field, with the hint from the error taxonomy. |
| Rail repo header | ready · stale cache | owner/name, default-branch pill, commit count; an "All branches · N refs" row when other refs hold extra commits |
| Branch list | hover · active · unmerged | colour dot matches the lane colour exactly |
| Graph node | default · hover · selected · dimmed (filtered out) | 10px dot; merges are hollow rings; selected gets a 2px accent ring + label card |
| Graph canvas | loading · ready · capped ("newest 1500") | drag to scroll; `⌘/Ctrl + scroll` to zoom (0.5–1.5) |
| Inspector | commit · module · range · empty | sticky header with SHA + copy; tabs for Files / Explanation / Chat |
| Diff | loading · ready · binary · truncated | per-file accordion, `diff2html`, 400-line cap with a visible note |
| Module card | default · selected · no dependents | in/out counts as two numbers, never one ambiguous number |
| Blast radius list | ranked · empty | "N modules depend on this, directly or transitively" |
| Chat | idle · streaming · insufficient · error | scope chip above the composer; citation chips clickable |
| AI settings | saved · testing · invalid key | base URL, model chosen from `/models`, key held in memory and never redisplayed |
| Citation chip | hover · visited | mono 11.5px SHA + file; click selects the commit and scrolls it into view |
| Toast | info · error | bottom-centre, one at a time, 4 s |

**Streaming:** text appears token-by-token with no layout shift (reserve the block, `min-height` per line count). `aria-live="polite"` on the answer, `aria-busy` while streaming.

**Skeletons:** 1.2 s shimmer; under reduced motion, a static `--surface-2` block. Never a spinner where the shape is known.

**Empty states** say what to do next, not that something is empty: e.g. "This module has no dependents — nothing else imports it."

## Keyboard

`⌘K` command palette · `j`/`k` next/prev commit · `Enter` open inspector · `Esc` close inspector/dock · `[`/`]` prev/next file in diff · `/` focus search. Focus is always visible: 2px `--accent` ring, 2px offset. The graph is a listbox for assistive tech, nodes are options, selection is `aria-selected`.

## What the judges see in 30 seconds

1. Paste a URL → progress with honest phase labels → graph.
2. Graph is legible at a glance: lanes, a merge converging, branch pills.
3. Click a commit → inspector slides in from that node, showing files and a streaming explanation whose citations resolve.
4. Switch to Modules → graph with both directions and a blast radius number.
5. Ask the dock something, click a citation, land back on the right commit.
