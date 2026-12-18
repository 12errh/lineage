# Implementation Plan — vertical slices, strict TDD

Each slice is a **working piece of the product**, not a layer of it. A slice ends with something you can open in a browser and show to a judge, plus tests that would fail if it broke.

**Loop per slice:** write the failing test → watch it fail for the right reason → implement → green → `npm run verify` → demo it in the browser → commit.

A slice is **done** only when all five hold:

1. Its tests were red before the implementation and are green after.
2. `npm run verify` passes (typecheck + all tests).
3. The slice's surface is reachable by clicking, with no console errors.
4. It works on the fixture repo **and** on `https://github.com/12errh/zen-proxy`.
5. `AGENTS.md` invariants still hold (especially: no LLM in the graph or the module map).

| # | Slice | Ends with |
|---|---|---|
| 0 | Walking skeleton | `npm run dev` → page shows git + LLM health |
| 1 | Repo intake | Paste URL → progress → repo ready |
| 2 | Git facts | `facts.json` on disk, correct on a merge fixture |
| 3 | Lane math | Pure layout function, table-tested |
| 4 | Commit graph | Real DAG rendered, clickable |
| 5 | Inspector + diffs | Commit detail, lazy per-file patch |
| 6 | Filter + search | Find a commit by author/file/message |
| 7 | Module graph | Import-derived map with evidence |
| 8 | Module inspector + blast radius | "What breaks if I change this" |
| 9 | LLM plumbing | Provider, cache, citation verifier (offline fake) |
| 10 | Commit explanation | Streaming prose with verified citations |
| 11 | Range summary | Two refs → one summary, map-reduce |
| 12 | Chat, scoped | Answers about the selected thing, or refuses |
| 13 | Chat, global | "When was X added?" with pickaxe retrieval |
| 14 | Extras | Hotspots, co-change, learning path |
| 15 | Polish | States, a11y, README, demo cache, video |

After slice 4 the prototype UI was installed wholesale under `apps/web` (name: Lineage).
Working screens are wired to the API; every other screen stays a visual mock until its
slice lands. This does not reorder any slice — slices 0–10 remain the shippable core.

Slices 0–10 are the **shippable core**. 11–13 are required by the spec. 14 is the creativity budget. 15 is not optional — it is 15 marks of UI/UX.

## Progress

- [x] Slice 0 — Walking skeleton
- [x] Slice 1 — Repo intake (fixture, zen-proxy, Claude-BugHunter; counts match `git rev-list`)
- [x] Slice 2 — Git facts (merge/rename/binary fixtures; validated on zen-proxy + 6 unknown repos)
- [x] Slice 3 — Lane math (8 table tests; 10.4k-commit history lays out in 47 ms)
- [x] Slice 4 — Commit graph (API equals facts+lanes; 128 dots and merges rendered on zen-proxy; click + keyboard select fills the inspector)
- [x] Slice 5 — Inspector and diffs (real file lists from first-parent diffs; lazy patches truncated at 400 lines; 8 server tests + flow test; merge `a96c00b` shows 2 files, +236 −0)
- [x] UI migration — Lineage design prototype installed in `apps/web`; intake, graph, inspector, filters, palette, modules, insights, settings and chat wired through slice 12 with no visual change (policy in `docs/UI.md`)
- [x] Slice 6 — Filter + search (branch reachability, author/date/path/message filters, lanes recomputed on the filtered set; MiniSearch over subject/author/paths; 7 server tests + web flow test; browser: 128 → 38 of 38)
- [x] Slice 7 — Module graph (six-module TS/Python/Java fixture; dependency-cruiser specifiers + own alias resolution; externals split; cycles once; 5 server tests + web flow test; zen-proxy renders 4 modules, 1 edge, Shell unsupported)
- [x] Slice 8 — Module inspector and blast radius (reverse closure tested for transitivity, dedupe, cycles, ranking, empty result; panel shows files/LOC, both edge directions with evidence, blast-radius depth counts; browser: zen-proxy.mjs ← test and test → zen-proxy.mjs)
- [x] Slice 9 — LLM plumbing (fake OpenAI-compatible server: JSON mode + one repair retry, 500 backoff, disk cache, verifier drops fabricated SHA/path, runtime override; Settings→AI loads live `/models` and applies without restart; health shows groq · openai/gpt-oss-120b · reachable; 12 new server tests + settings flow test)
- [x] Slice 12 — Scoped chat (commit/module evidence packs, intent-aware refusal before the model when no content word matches, scoped citation verification, deterministic facts fallback, model refusals propagated; 8 server tests; browser commit-scope answer cited `models.json`)
- [x] Slice 13 — Global chat (pickaxe `git log -S` for "when was X added", MiniSearch keyword retrieval with an AND→OR fallback, repository-overview intent (counts, top authors, recent commits), refusal before any model call when nothing matches, `searched N` line; scope switch in the dock; 7 server tests + flow test; browser: zen-proxy 128 commits, pickaxe answer for `text/event-stream` and a live repo summary, both with verified citations)
- [x] Slice 10 — Commit explanation (SSE progress then one verified final; provider down or no key falls back to a deterministic explanation with real files and ± counts; only verified answers enter the disk cache; Explain panel streams text and renders citation chips; 5 server tests + flow test; browser: zen-proxy `models.json` explained by groq, 1 verified citation)
- [x] Slice 11 — Range summary (exact `A..B` sets, merged `base..tip`, empty/backwards/unrelated rejected before streaming; ≤40 single pass, >40 map-reduce chunks; themes, merges, top files and risk verified server-side; dialog streams progress, then themes/merges/files/risk with citation chips; 7 server tests + 3 SSE-client tests; browser: zen-proxy 128 commits, map-reduce 7 chunks, heuristic fallback)

---

## Slice 0 — Walking skeleton

**Test first:** `GET /api/health` → `200 {node, git: {version}, llm: {configured: false}}`.
**Build:** npm workspaces (`apps/server`, `apps/web`, `packages/shared`); Fastify `buildApp()`; Vite + React + Tailwind; one page rendering the health payload.
**Demo:** open `:5173`, see `git 2.56 ✓ · LLM not configured`.
**Note:** `util/exec.ts` lands here with its concurrency test — every later slice depends on it.

## Slice 1 — Repo intake

**Test first (API):**
- `POST /api/repos {url:'https://github.com/x/y'}` → validates, returns id, SSE emits `phase: cloned`.
- `INVALID_URL`, `EMPTY`, `NOT_FOUND` each return their code (fixtures: a bare repo with zero commits, a missing path).
- Second POST for the same URL returns the cached repo without re-cloning.

**Build:** URL parser, `repoStore`, `clone.ts` (full clone, optional timeout, `GIT_TERMINAL_PROMPT=0`), SSE endpoint, intake UI with progress.
**Demo:** paste a URL, watch phases, land on "ready".
**Fixture:** `makeRepo.ts` builds repos in a tmp dir; `ALLOW_LOCAL_REPOS=1` in tests only.

## Slice 2 — Git facts

**Test first:** against a fixture with `main`, `feat/x` (2 commits, unmerged), and one merge commit:
- commit count and parent lists match `git rev-list --parents`;
- the merge is `isMerge: true` **and carries the first-parent diff stats of the fixture's merge** (the fixture guarantees a non-empty change);
- branch tips match `git for-each-ref`;
- `order` is newest-first and topological enough to render.

**Build:** `core/gitFacts.ts` — three `git log` passes (headers, bodies, `--diff-merges=first-parent --numstat --raw --no-renames`), `\x1e`/`\x1f` parsing, JSON cache with version check; 6.4k commits index in ~4 s.
**Demo:** `/api/repos/:id` reports the right counts; `facts.json` inspectable.

## Slice 3 — Lane math (pure)

**Test first:** table-driven `core/lanes.test.ts` — linear (1 lane), fork (2 lanes), diamond merge (edge returns to parent lane), crisscross, orphan branch, single commit. Assert lane index and edge endpoints, never pixels.
**Build:** `core/lanes.ts`.
**Demo:** none yet — this slice is the guarantee that slice 4 cannot lie.

## Slice 4 — Commit graph

**Test first:** `GET /commits` equals `buildFacts` + `layoutLanes` on the same repo (server test), and the app test drives intake → ready → graph with a mocked commits response. Rendering itself is verified in the browser (jsdom cannot be trusted with SVG layout).
**Build:** custom SVG renderer driven by the server's `layoutLanes` row lanes (the only layout authority), in a scroll container with ctrl/⌘-scroll zoom and drag pan; sticky right-hand inspector; node click → selection store.
**Demo:** the DAG of `zen-proxy`, merges visibly converging; click any commit.

## Slice 5 — Inspector and diffs

**Test first:** `GET /commits/:sha` returns files with ± counts; for a merge, the file list is the first-parent diff; `GET /commits/:sha/diff?path=` truncates at 400 lines and sets `truncated`.
**Build:** lazy fetch — file list first, patch only for the opened file; `diff2html` rendering; add/delete colouring; keyboard `j/k` navigation.
**Demo:** open a merge commit, see exactly what came in.

## Slice 6 — Filter and search

**Test first:** `GET /commits?author=&path=&q=` filters the set and **recomputes lanes on the filtered set**; MiniSearch returns the known commit first for a message keyword.
**Build:** filter bar (branch, author, date range, path), MiniSearch index built at facts time, `/api/search`, command palette (`⌘K`).
**Demo:** judged task 2 — find a commit by author or file, in seconds.

## Slice 7 — Module graph

**Test first:** on a three-language fixture (JS app with aliased imports, Python package, Java package):
- expected edges appear with evidence `{file, line, spec}`;
- external packages land in `externals`, not as module edges;
- cycles are represented once, not dropped;
- unsupported language → `unsupported[]`, no crash.
**Build:** `core/moduleGraph.ts` — dependency-cruiser for JS/TS, regex for Python/Java, module-level aggregation, path resolution.
**Demo:** `/modules` renders the real graph with the prototype's layered SVG layout (no dagre); edges hoverable with evidence counts, externals and unsupported languages listed beside it.

## Slice 8 — Module inspector and blast radius

**Test first:** reverse closure is transitive, cycle-safe, deduped, and ranked; a module with no dependents returns an empty list, not an error.
**Build:** module panel — files, LOC, depends-on / depended-on-by, blast radius list with counts.
**Demo:** judged task 4 — both directions, plus "what breaks".

## Slice 9 — LLM plumbing

**Test first (fake OpenAI-compatible server, no network):**
- JSON response parsed; malformed response triggers exactly one repair retry;
- 500 → retry with backoff, then heuristic mode;
- cache hit issues no second request;
- verifier drops a fabricated SHA and a fabricated path; zero surviving citations on a factual question ⇒ `insufficient: true`;
- `PUT /api/settings/llm` applies on the next request without a restart, and `/api/health` never returns the key.

**Build:** `ai/provider.ts`, `ai/cache.ts`, `ai/verify.ts`, `PUT /api/settings/llm`, Settings → AI popover (base URL, model picked from `/models`, key held in memory only), `/api/health` reports model + reachability, `.env.example`.
**Demo:** health page shows `LLM: groq · openai/gpt-oss-120b · reachable`; paste a different key in Settings and watch reachability flip.

## Slice 10 — Commit explanation

**Test first:** SSE emits ≥2 progress events then a final object; the final object's citations all resolve against facts; with no key the mode is `heuristic` and it still names files and ± counts.
**Build:** prompt with diff hunk budget, streaming route, explanation panel, retry button, cache.
**Demo:** judged task 3a.

## Slice 11 — Range summary

**Test first:** `A..B` commit set is exact; a merged branch's `base..tip` range is exact too; ≤40 commits uses one pass; >40 chunks into map-reduce and reports chunk count; merge commits inside the range are described as merges.
**Build:** range picker (two refs), progress, structured summary (themes, risk, files touched).
**Demo:** judged task 3b.

## Slice 12 — Chat, scoped

**Test first:** question in commit scope cites only that commit; question in module scope cites only that module's files; question in range scope cites only commits inside `from..to` and never the excluded start; a question with no matching evidence returns `insufficient` **without** calling the model.
**Build:** chat dock, scope chip, citation chips that navigate the graph, streaming answer, "Ask about this range" action on a summary; module detail `purpose` with a Responsibility card (2 purpose tests + range chat test; browser: zen-proxy range `42fa94a..5b6d909` answered from the range, 127 commits searched).
**Demo:** judged task 5a.

## Slice 13 — Chat, global

**Test first:** "when was <known string> added" resolves to the right commit via pickaxe; keyword question resolves via MiniSearch; out-of-scope question refuses.
**Build:** retrieval, scope switch, "searched N commits" transparency line.
**Demo:** judged task 5b and 5c (the unanswerable one).

## Slice 14 — Extras

**Test first:** hotspots rank by churn; co-change pairs require ≥3 co-edits and report a ratio; learning path is deterministic and ranks entry points above leaves.
**Build:** an "Insights" view + the learning path on the repo landing state.
**Demo:** 20 creativity marks.

- [x] Slice 14 — `GET /api/repos/:id/insights` (hotspots over non-merge churn with newest commit, co-change pairs at ≥3 with confidence ratio, layered learning path entry-first, cached per repo); `Insights` view reads the endpoint, hotspot rows open the touching commit, path rows open the module, contributors come from real authors; 6 server tests + 1 flow test; the ready card previews the top three path entries and opens the module; browser: zen-proxy churn 6507/6368/1852, four-module path, all interactions

## Slice 15 — Polish

Skeletons, empty states, error states, reduced-motion, focus rings, dark toggle, README, `scripts/prewarm.ts` (build a cache entry for the demo repo), 2–3 min video, ≤10 slides, and the exported AI usage record (full chat history, unedited).

---

## Fixtures

`apps/server/test/fixtures/makeRepo.ts` — builds a real repo in `os.tmpdir()`, deterministic SHAs via fixed author/date env vars:

```
main:      A — B — C ——— M (merge of feat/x)
feat/x:          └ D — E ┘
orphan:    O            (never merged, own root)
broken:    (bare, zero commits)
multilang: js/ + py/ + java/ with imports and one cycle
```

Tests never mock git. If a test needs a merge, the fixture creates a merge.

## Verify commands

```bash
npm run verify                        # the gate
npm run test -- lanes                 # one file
npm run test -- --watch               # loop while implementing
npx tsx scripts/prewarm.ts <url>      # fill the cache for a demo
```

## If time runs short

Ship slices 0–13 and 15. Cut 14 first, then the range summary's map-reduce (single-pass only, with a stated limit). Never cut: citation verification, merge file stats, filter/search, error states.
