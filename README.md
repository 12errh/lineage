# Lineage — Git History Explorer

Make an unfamiliar repository understandable in five minutes: its commit graph, what each change did, how its modules depend on each other, and a chatbot that answers **with citations from the repository itself**.

## Requirements

- Node.js **22, 24, or 26+** (dependency-cruiser excludes 23/25; developed on 26)
- Git **2.30+** on `PATH`
- Optional, for the dependency map: Python 3, JDK (`jdeps`)

## Run

```bash
npm install
cp .env.example .env        # add your LLM key (optional)
npm run dev                 # API :8787, web :5173
```

If :8787 is taken, set `PORT` (shell or `.env`) and both the API and the web proxy move with it.

Open http://localhost:5173 and paste a public GitHub URL, e.g.
`https://github.com/12errh/zen-proxy`.

Bun is an optional accelerator: `bun install && bun run dev` was tested green on Bun 1.4.4 (Fastify, SSE, Vite, Vitest, dependency-cruiser). The canonical, judge-facing path is npm; nothing requires Bun.

Without an API key everything still works: explanations fall back to a
deterministic `heuristic` mode, and the chat reports that AI is unavailable.
If evaluation provides different LLM access, paste the base URL, model and key
in **Settings → AI**; they are held in memory only.

## Commands

```bash
npm run dev        # both apps, hot reload
npm run verify     # typecheck + tests (the gate)
npm run test       # tests only
npm run build      # production build
```

## What it does

| Area | Detail |
|---|---|
| Intake | Clone from the URL with full history, cached on disk by URL hash |
| Graph | Real DAG from `git log`: every parent, merge edges, branch lanes, filter by branch/author/date/path, search |
| Inspector | Author, date, message, changed files, lazy per-file diff (merges use the first-parent diff) |
| Explanations | Per-commit and per-range, streamed; every claim cites a real SHA/file; refuses when the evidence is thin |
| Modules | Import-derived module graph (JS/TS, Python, Java), bidirectional, with file:line evidence, plus blast radius |
| Chat | Scoped to a commit/range/module or global; retrieval over the git history; clickable citations |
| Extras | Hotspots, co-change coupling, guided learning path |

## Limits (disclosed in the UI)

- Repositories are accepted up to **50 MB** (the evaluation limit). Larger inputs are rejected with `TOO_LARGE`. Histories of any size are parsed; the graph renders at most the newest 1500 commits, with a visible note.
- Dependency analysis covers JavaScript/TypeScript, Python and Java. Other files are shown in the module map as folder structure, marked unsupported.
- The module map describes the **default branch** only.

## UI

The shipped Lineage design — Host Grotesk, warm sand neutrals, teal accent, dark
landing and light workspace — lives in `apps/web`. Intake, the commit graph and the
commit inspector are wired to the API; screens for later slices (modules, chat,
range summaries, settings) stay visibly mocked until their slice ships. The rules
for replacing them without changing the design are in [`docs/UI.md`](docs/UI.md).
Screenshot: [`shots/lineage-history.png`](shots/lineage-history.png).

## Architecture

```
URL → clone → facts.json → graph / modules / search index → UI
                               └── LLM (prose only) → citation verifier
```

The commit graph and the dependency map are computed from Git and import
statements — never by a model. Full detail: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
Contributors and agents start at [`AGENTS.md`](AGENTS.md).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `GIT_MISSING` | Install git and restart |
| Clone times out | Repository is too large for the 180 s budget |
| `LLM_UNAVAILABLE` | Check `LLM_API_KEY`/`LLM_BASE_URL`; `/api/health` shows reachability |
| Stale repository | Delete `~/.cache/raswar/<hash>` or set `CACHE_DIR` |

## Licence

MIT.
