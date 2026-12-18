# Architecture

## Shape

```mermaid
flowchart LR
  U[Browser] -->|REST + SSE| F[Fastify :8787]
  F --> RS[repoStore]
  RS --> C[clone]
  C --> G[(cache/repo.git)]
  F --> GF[gitFacts] --> J[(facts.json)]
  F --> MG[moduleGraph] --> M[(modules.json)]
  F --> IDX[searchIndex<br/>MiniSearch]
  F --> AI[ai/provider] --> L[(llm-cache.json)]
  AI --> V[verify]
  F -->|static| W[built SPA]
```

One process. No database. No queue. Every expensive artefact is a JSON file on disk keyed by repository URL hash, so restarting the server never re-clones.

```
~/.cache/raswar/<sha256(url)>/
  repo.git/          bare clone, all branches
  facts.json         commits, parents, refs, per-commit file stats
  modules.json       module graph with evidence
  llm-cache.json     key (model|prompt-hash) -> validated response
  meta.json          url, owner, name, defaultBranch, clonedAt, version
```

## Process rules

- **Runtime is Node.js 22/24/26+, canonical.** Bun 1.4.4 runs the whole stack (Fastify inject + SSE, dependency-cruiser, Vite React build, Vitest) and is allowed for local speed (`bun install`, `bun run dev`), but no code path may depend on Bun, and npm is the judge-facing route.
- Only `src/server.ts` binds a port. Tests call `buildApp()` and use `app.inject()`.
- All git access through `util/exec.ts`: `execFile('git', [...args])`, 4-slot concurrency queue, `GIT_TERMINAL_PROMPT=0`; timeouts are off by default (`GIT_TIMEOUT_MS`) and the output buffer is `GIT_MAX_BUFFER_MB` (default 512 MB).
- All LLM access through `ai/provider.ts`: 45 s timeout, 2 retries with 500 ms/1500 ms backoff, temperature 0.2. JSON is requested in the prompt and parsed locally; one repair retry, no `response_format` field (some providers reject it with `json_validate_failed`).
- LLM credentials are layered: `.env` is the deployment default, and an optional `PUT /api/settings/llm` override lives in memory. An environment key is used automatically; Settings only overrides fields it supplies. `DELETE /api/settings/llm` clears the override. `health` reports presence, key source (`env` / `settings` / `none`), override state and reachability, never the value.
- Long operations stream over SSE. Nothing batch-blocks the HTTP thread.

## Web client

- Vite + React 19 + Tailwind v4, one process, one SPA served by Fastify in production.
- `apps/web` is also the shipped visual prototype: `index.css` holds the design tokens
  (Host Grotesk, warm sand ramp, teal brand) and every screen keeps the prototype's
  layout.
- `src/store.tsx` owns stage, repo snapshot, selection, filters, theme and the graph
  fetch; `src/lib/api.ts` is the only HTTP client; `src/lib/adapt.ts` maps
  `CommitsResponse` into the view model (`Commit`, authors, branch tips).
- The commit graph is custom SVG driven by `src/lib/lanes.ts`; the server's
  `core/lanes.ts` remains the contract the API tests check. Rendering is verified in
  a browser because jsdom does not lay out SVG.
- Large histories are loaded in pages of 500 (`limit` + `offset`) and the list and SVG
  graph are virtualized: only visible rows and intersecting edges are mounted, and
  scrolling near the bottom (or the footer button) loads the next page.
- Screens whose slice has shipped are wired to the API. Screens for future slices
  (modules, chat, range summary, settings) stay as designed mocks and are replaced
  slice by slice without visual changes (`docs/UI.md`).
- Repository snapshots now report `sizeBytes` on both clone and cache adoption, so
  the ready card is honest after a restart.

## Data model

### `facts.json`

```jsonc
{
  "version": 2,
  "repo": { "url": "...", "owner": "...", "name": "...", "defaultBranch": "main", "headSha": "..." },
  "branches": [{ "name": "main", "tipSha": "...", "isRemote": true }],
  "commits": [{
    "sha": "40-hex", "parents": ["..."], "isMerge": true,
    "author": { "name": "...", "email": "..." },
    "date": "2026-01-01T12:00:00Z",
    "subject": "...", "body": "...",
    "files": [{ "path": "src/a.ts", "additions": 12, "deletions": 3, "status": "M" }],
    "stats": { "files": 1, "additions": 12, "deletions": 3 }
  }],
  "order": ["sha..."]          // date-order, newest first — canonical row order
}
```

**Authors are canonicalized** by email and by the login embedded in GitHub noreply addresses, so one person never appears twice under a login and a display name. **Merge commits carry first-parent file stats** (`git log --diff-merges=first-parent`). A plain log leaves a merge's `--numstat` empty; without this, every merge looks like it changed nothing and the graph lies.

### `modules.json`

```jsonc
{
  "version": 1,
  "root": "main",
  "modules": [{ "id": "src/api", "path": "src/api", "files": 14, "loc": 2310, "kind": "js" }],
  "edges": [{ "from": "src/api", "to": "src/core", "weight": 9,
              "evidence": [{ "file": "src/api/routes.ts", "line": 4, "spec": "../core/store" }] }],
  "externals": [{ "name": "fastify", "usedBy": ["src/api"] }],
  "unsupported": ["vendor/"]
}
```

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | node, git version, LLM configured/reachable, cache dir |
| PUT | `/api/settings/llm` | `{baseUrl, model, apiKey?}` — memory-only override, never written to disk |
| GET | `/api/settings/llm/models` | Live model ids from the configured provider |
| POST | `/api/repos` | `{url}` → `{repoId, cached}`; starts a clone, or returns the existing id without cloning |
| POST | `/api/repos/:id/cancel` | Abort an in-progress clone/facts run (`AbortSignal`), kill git children, remove the partial cache; `{cancelled}` |
| POST | `/api/repos/:id/deepen` | Fetch one more shallow history window (`--deepen=SHALLOW_DEPTH`) for a partial clone, rebuild metadata facts, return the refreshed snapshot |
| GET | `/api/repos/:id/events` | SSE: `phase`, `percent`, `done`, `error`; a ready repo replays `done` immediately |
| GET | `/api/repos/:id` | summary + status; `commitCount` counts the default branch, `totalCommits`/`branchCount` count all refs |
| GET | `/api/repos/:id/authors` | canonical author roster (name, email) from facts, ordered by commit count |
| GET | `/api/repos/:id/commits` | `branch, author, since, until, path, q, limit, offset` → nodes + lanes + `oldestSha` + `shallow`; metadata rows report `statsAvailable: false`; full history by default, `limit` + `offset` page it with stable global lanes |
| GET | `/api/repos/:id/commits/:sha` | detail + file list; metadata-only repos load body and first-parent file stats for this commit on demand |
| GET | `/api/repos/:id/commits/:sha/diff` | `?path=` → patch (max 400 lines, `truncated: true`) |
| GET | `/api/repos/:id/modules` | graph + externals |
| POST | `/api/repos/:id/modules/purpose` | `{moduleId}` → purpose prose + citations; structural fallback without AI |
| GET | `/api/repos/:id/insights` | hotspots, co-change pairs, deterministic learning path |
| GET | `/api/repos/:id/avatars` | git author name/email → GitHub avatar URL; best-effort, cached, initials fallback |
| GET | `/api/repos/:id/search` | `?q=&limit=` → ranked commits (subject > author > paths); default 20 |
| POST | `/api/repos/:id/explain/commit` | `{sha}` → SSE progress events → final `{text, citations, mode, confidence, cached}` |
| POST | `/api/repos/:id/explain/range` | `{from,to}` → SSE progress → summary; client disconnect aborts resolve/map-reduce; embedded lists capped (500 commits, 50 merges) with full counts |
| POST | `/api/repos/:id/chat` | `{question, scope}` → `{answer, citations, insufficient}` |

Avatars come from the public GitHub commits API (≤5 pages of 100), keyed by the git author name and email, resolved once per repo. A rate limit, timeout or unlinked commit returns `{}`; the UI keeps its initials.

Errors: `{ error: { code, message, hint } }` with the taxonomy in `docs/PRD.md`.

## Algorithms

### 1. Facts extraction (three parallel `git log` passes)

```
git log --all --topo-order --date-order \
  --format=%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%cI%x1f%s
git log --all --format=%x1e%H%x1f%b
git log --all --topo-order --date-order \
  --diff-merges=first-parent --no-renames --numstat --raw --format=%x1e%H
```

Record separator `\x1e`, field separator `\x1f`. `%P` gives **all** parents, so merges are identified without extra calls. `--diff-merges=first-parent` gives merge commits the same file stats as `git diff-tree -m --first-parent`, inside the log pass — no per-commit spawn. `--no-renames` is explicit because porcelain `git log` enables rename detection by default, which would collapse an A+D pair into one R record. The three passes run concurrently; a 6.4k-commit history parses in ~4 s.

Snapshot counts: `commitCount` is the default branch's reachable count (`git rev-list --count HEAD`); `totalCommits` and `branchCount` cover every ref and are shown as "All branches" only when they differ.

### 2. Lane layout (pure function, `core/lanes.ts`)

Input: `facts.order`, `facts.commits`. Output: `{ rows: [{sha, lane}], edges: [{from, to, fromLane, toLane, kind}], laneCount }`. Parents outside the order are dropped, so a filtered view compacts instead of dangling; freed lanes are reused by the next new branch.

```
lanes := []                       // lane i expects lanes[i] as its next sha
for sha in order (newest first):
  lane := index of sha in lanes, else append new lane
  for p in parents(sha):
     if p already occupies a lane → connect(sha, p)
     else if p is first parent → lanes[lane] = p
     else → newLane = append(p); connect(sha, p, curve)
  if lanes[lane] resolved and has no unvisited children → free lane
```

Tested as a table: linear, fork, diamond merge, crisscross, orphan branch, single commit. The API ships server-computed lanes from `core/lanes.ts`, the only layout authority; the UI maps those row lanes to SVG edges for the filtered window, so topology is never re-derived in the browser.

### 3. Module graph

Module = first path segment containing source files; if that yields <3 modules, second segment. Monorepos: `packages/*`, `apps/*` are treated as the module level.

- **JS/TS:** `dependency-cruiser` v18 (ESM-only) extracts specifiers from an explicit file list; it does not resolve `tsconfig` paths, so alias resolution is ours: `paths` from tsconfig/jsconfig, relative resolution with extensions/index, plus `require`/dynamic `import()`. Evidence line numbers come from the source text.
- **Python:** `^(?:from\s+([\w.]+)|import\s+([\w.]+))` with relative-dot handling, mapped to `.py` / `__init__.py` under the repo root.
- **Java:** `^(?:import|package)\s+([\w.]+);` mapped by the longest `package` prefix declared in the repo.
- Unmatched or external specifiers → `externals`, never invented edges.
- Skips: `.git`, `node_modules`, `dist`, `build`, `vendor`, `.venv`, `target`, `__pycache__`, dotdirs. Budgets: 20k files, 1 MB per file, 64 MB total read.

### 4. Blast radius

Reverse closure over the module graph, BFS with a visited set (cycle-safe), bounded at 500 nodes:

```
affected = modules m where path(dependsOn) contains target
rank by (direct dependents desc, weight desc, churn desc)
```

### 5. Insights

Computed once per repo, cached next to the module graph, no model involved.

- **Hotspots:** churn = additions + deletions over non-merge commits; lockfiles excluded; top 8 by churn, then commits; each entry carries the newest commit touching the file so the UI can open it.
- **Co-change:** pairs of files edited in the same non-merge commit (commits up to 200 files); included only at ≥3 co-edits. `ratio = co-edits / min(edits of either file)` — 1.0 means they always move together. Top 6 by co-edits, then ratio.
- **Learning path:** entry points (no importers) first, then each imported module one layer deeper; cycles resolve to depth 0 on the back edge. Within a layer: more importers, more churn, then id. The order never changes for the same facts.

### 6. Retrieval before generation

`/commits` filters apply to the whole history before pagination: `branch` keeps ancestors of the ref tip; `author` matches name or email exactly; `since`/`until` are inclusive `YYYY-MM-DD`; `path` matches touched files (including deletions); `q` is a case-insensitive substring over subject, author name/email, SHA and touched paths. `total` is the filtered count, and lanes are recomputed on the returned order so a filtered graph compacts instead of dangling. The UI debounces `q` by 220 ms and moves the selection to the first row when the selected commit falls out of the filter.

The chatbot never asks the model to remember the repository.

1. **Scoped** (commit/range/module selected): the exact facts of that scope are inlined — small, complete, no retrieval error.
2. **Global:** "when was <literal> added" runs `git log -S<literal> --reverse` on the default branch (pickaxe) and takes the first commit whose diff adds or removes that literal. Every other question goes through MiniSearch over `subject + author + touched paths` (boost subject, fuzzy 0.2, prefix, AND), built when facts are read; the top 8 commits supply ~180 tokens of facts each. The answer reports `searched: <default-branch commit count>`.
3. **Overview:** "summarize this repo" / "what does this project do" skips retrieval and builds an overview pack — default-branch and total commit counts, branch count, top authors by commits, and the 10 most recent commits. Citation scope is those commits.
4. Keyword search tries `AND` first and retries `OR` when it returns nothing, so one absent word does not turn an answerable question into a refusal.
5. If pickaxe finds nothing and no commit scores → `insufficient: true` without calling the model. Refusal is cheaper and correct.

### 7. Citation verification (the correctness guard)

Every model response must be JSON:

```json
{ "answer": "...", "citations": [{ "sha": "...", "files": ["..."] }], "confidence": "high|low", "insufficient": false }
```

Then verify, in code:

- Drop any citation whose SHA is not a 7–40 hex prefix that resolves uniquely to a commit in `facts`; citations are always emitted with the full SHA.
- Drop any file path not present in that commit's file list (or the module's file list).
- If the answer text contains a hex token or backticked path that is not a verified citation → remove the claim, set `confidence: low`.
- If zero citations survive and the question was factual → return `insufficient: true` with the reason.
- Cache only **verified** responses.

This is the difference between "an AI feature" and "an AI feature that scored correctness marks".

### 8. Explanation generation

```
commit:  facts(commit, ≤2000 chars of patch, ≤40 hunks) → prose, 3–5 sentences
range:   if commits ≤ 40 → one pass over digests
         else → map plain-text chunk summaries of 20 commits (no hashes, no citations), then one reduce pass that must cite verified commits; UI shows the chunk count
```

Prompt contract: describe *what changed*; state *why* only if the commit message says why; name files; no speculation; if the patch is truncated, say which files were not analysed.

The route emits progress events, then a single final. A missing key or provider failure falls back to a deterministic explanation built from the commit facts (mode `heuristic`), so every commit still answers with real files and ± counts. An answer the verifier cannot ground is dropped and falls back the same way; an explicit model refusal is returned as `insufficient` with the model's explanation rather than replaced by closest matches. Verifier output is cached by prompt hash, so a refusal is only reused for identical evidence.

## Caching and performance

| Cost | Mitigation |
|---|---|
| Clone | Repos with GitHub-reported size ≤ `LARGE_REPO_SIZE_KB` (450 MB) are full-cloned; larger repos (Linux kernel 6.5 GB) use `--bare --filter=blob:none --depth=SHALLOW_DEPTH --single-branch --no-tags`, keeping ~10k commits in ~45 MB. A remote clone exceeding `CLONE_MAX_MB` aborts and falls back to the shallow clone. |
| Clone memory/disk failures | Disk-full/OOM clone errors map to `TOO_LARGE` instead of `NETWORK`; `CLONE_TIMEOUT_MS` remains opt-in. |
| `git log` parse (≤ 10k commits) | Three passes (`buildFacts`) with full body/diff facts and `facts.json` cache; cached on disk. |
| Metadata-only facts (> 10k commits or shallow partial) | One `git log` metadata pass (`buildMetaFacts`) with no diff stream and no giant facts file. 86k commits (git/git) ≈ 17 MB log, ~5 s, ~100 MB heap; Linux shallow 10k ≈ 4 s. |
| Diff per commit | Full facts keep per-commit files; metadata mode loads body + first-parent `--numstat --raw` for one commit on demand (partial clones lazy-fetch only needed blobs). |
| Large-repo insights | Streams one `git log --numstat` pass over the most recent `INSIGHTS_WINDOW` (4,000) non-merge commits; pair generation skipped for commits touching >200 files; shallow partial repos return empty hotspots/co-changes instantly instead of lazy blob fetches. |
| LLM | disk cache keyed by `sha256(model|prompt)`; SSE progress while the provider works; deterministic heuristic when it is unavailable; range map-reduce skipped above 40 chunks or when file lists are unavailable |
| Rendering | no commit cap; every matching commit is reachable. The UI pages requests (500 rows), virtualizes rows/SVG edges, hides unknown per-row stats, and reports partial pages via `truncated`/`offset`. Shallow windows show a **recent window** badge and **Load older history** action. |
| Range summary | metadata-only histories report exact counts/themes/authors/merges with an explicit "file-level churn not computed" note and risk "Not assessed"; client abort stops resolve/map-reduce; embedded lists capped (500 commits / 50 merges) with full counts preserved |
| Filters | web loads all branch refs and the full canonical author roster independently of the 500-commit page; metadata path filters use literal case-insensitive git pathspec `git log --full-history -- <path>` (fast tree pruning) and abort superseded requests on disconnect; citations/search hits outside loaded pages resolve through `/commits/:sha` |
| Modules | Full clones use dependency-cruiser + source reads; shallow partial clones list the tree (`ls-tree`) for modules/unsupported counts without per-file blob fetches |

## Security

- URL allowlist: `https://github.com/…` only (plus `file://` and local paths when `ALLOW_LOCAL_REPOS=1`, used by tests and offline demos).
- No shell interpolation anywhere; `execFile` with arrays.
- Path traversal guard on every path derived from a repo: resolve, then require the result to stay inside the clone dir.
- Cloned content is never executed, never served as HTML, always escaped/rendered as text.
- `.env` is gitignored; `/api/health` reports whether a key exists, never its value.

## Failure modes

| Failure | Behaviour |
|---|---|
| No `git` binary | Health check fails; clone returns `GIT_MISSING` with install hint |
| Private / 404 repo | `PRIVATE` / `NOT_FOUND`, no retry loop |
| Clone hangs / user cancels | `POST /cancel` or a disconnected SSE listener aborts the clone/facts `AbortSignal`, kills git children, cleans the cache; the next URL can start immediately |
| Repository exceeds host RAM/disk | Large repos switch to shallow blobless partial clone + metadata-only facts; disk-full/OOM clone failures return `TOO_LARGE`; Railway Free is 512 MB RAM / 1 GB ephemeral disk |
| Shallow history limit | Snapshot and commits responses carry `shallow: true`; UI labels `recent window` and `POST /deepen` fetches older generations in steps; no silent truncation |
| LLM down / no key | Deterministic explanation, labelled `heuristic`; chat answers "AI is unavailable" plus the deterministic facts it *can* state |
| Evaluation supplies different LLM access | Enter base URL, model and key in Settings (memory only); nothing else changes. No key ⇒ heuristic paths |
| LLM returns prose, not JSON | One repair retry ("return JSON only"), then heuristic fallback |
| LLM declines for lack of evidence | Answer shown as `insufficient` with the model's explanation; never replaced by nearest commits |
| Malformed facts.json | Discard, re-extract from clone |
| Repository has no dependency structure | Empty map with an explanation, not an error |
