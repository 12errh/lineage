# UI — Lineage

The shipped visual language, and the rule for keeping it honest as slices land.

The design source is the Lineage prototype now installed in `apps/web`. It uses
**Host Grotesk**, a warm "sand" neutral ramp and a teal brand, with a dark
marketing/intake surface and a light workspace. The token sheet is
`apps/web/src/index.css`; components must use those CSS variables and Tailwind
theme names, never raw hex values.

## Screens

| Screen | Status |
|---|---|
| Landing + intake | **wired** to `POST /api/repos`, SSE phases and the repo snapshot |
| History graph | **wired** to `GET /api/repos/:id/commits`; real SHAs, parents, lanes, refs, authors, per-commit ± stats |
| Inspector (commit) | **wired**: identity, date, parents, real stats; file list comes from the first-parent diff and each patch is fetched lazily (400-line cap); Explain calls the streaming endpoint and renders verified citation chips, with a deterministic fallback when the model is unavailable |
| Search + branch/author/date/path filters | **wired**: the filter bar drives `GET /commits` (220 ms debounce on text); lanes are recomputed for the filtered set; the ⌘K palette queries `/api/search` |
| Modules | **wired** to `GET /api/repos/:id/modules`; module nodes, edges, evidence counts, externals and unsupported languages are real; inspector panel shows kind/LOC/files and real deps; canvas has drag-pan, wheel/button zoom (35–250%), fit and reset |
| Settings (nav gear) | **wired**: a centered modal owns all model configuration — base URL, model, and key; “from /models” lists the provider’s live models; Save applies `PUT /api/settings/llm` and reports reachability without a restart; key stays memory-only |
| Insights | **wired** to `GET /api/repos/:id/insights`: hotspots are real churn with the newest touching commit, co-change pairs carry confidence, the learning path is layered entry-first; hotspot rows open History at that commit/file and path rows open the module |
| Range summary | **wired** to `POST /api/repos/:id/explain/range`: picker resolves ancestry, streamed progress, verified citations, AI or heuristic text |
| Chat | **wired** to `POST /api/repos/:id/chat`: commit and module scopes inline exact evidence, render verified citation chips, and refuse without a model call when the question has no matching evidence; repository scope searches the whole index and shows how many commits it searched |

Dropdowns use the custom `Select` card (`components/Select.tsx`): a same-size trigger (filter pill or 36px field), a portalled 12px surface with hairline border and `--shadow-pop`, a selected check, optional group headings and metadata, arrow/Home/End/Enter/Escape handling, and viewport-aware placement that flips above the trigger when space is short. Native `<select>` is not used.

Avatars are real GitHub profile images resolved once per repo through `/avatars`; if GitHub cannot be reached the initials chip remains, and a failed image load falls back to it.

## Layout

- Landing opens on a dark hero: statement, one URL field, real sample repos,
  and the runtime status line. A warm-sand ASCII dither field sits behind it,
  drifting slowly and resolving around the cursor; reduced motion paints one
  static frame.
- Below it, a specimen sheet states what the clone is measured for — history,
  structure, evidence — as three ruled instruments. Hover, focus or tap a
  column to inspect its trail; the sheet dims the others. Specimens are labelled
  (`expressjs/express` and this repository), never presented as live results.
- Workspace is a three-zone layout: 420px history column with the graph,
  flexible main canvas, and a 384px sticky inspector.
- Chrome is light (paper surface, hairline borders); the graph is the only
  place with saturated colour.
- At narrow widths the inspector stacks under the graph; the chat dock stays a
  floating pill.

## Tokens (summary)

| Token | Value |
|---|---|
| `--bg` / `--surface` | warm off-white / white |
| `--ink` / `--ink-2` / `--ink-3` | sand-900 / sand-700 / sand-600 |
| `--brand` | `#00818f` (dark mode `#7fd0d9`) |
| `--line` | sand-200 hairline |
| Radii | tag 4 · control 6 · card 12 |
| Lane colours | graph-local palette `--c1…--c6`, stable per branch |
| Type | Host Grotesk for UI, mono for SHAs and code |

Dark mode is a class on `<html>`; landing is always dark, workspace honours the
store theme.

## Motion

- Press feedback starts on `pointerdown`, not click.
- Inspector/history selection and screen changes use short eased transitions;
  no animation is required to understand a state change.
- Reduced motion removes transforms and slides, keeps opacity.
- Do not animate on every filter change; animate the first paint only.

## Mock-replacement policy (binding)

1. A screen backed by an implemented API **must** use real data; mock arrays are
   deleted from that path.
2. A screen belonging to a future slice stays as designed, visibly mocked, and is
   replaced only when its slice is green. Do not partially wire it.
3. Replacement must not change the visual design: same typography, spacing,
   colours, and component structure. Data shape changes go in `lib/adapt.ts`,
   not in JSX.
4. Every replacement updates this table and adds a flow test with mocked HTTP /
   SSE. SVG layout is verified in the browser, not jsdom.

## Keyboard

`j`/`k` move selection · `Enter` opens the inspector · `⌘K` palette · `/` opens
chat · `Esc` closes overlays. Focus is always visible.
