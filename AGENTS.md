# AGENTS.md — Lineage

**Lineage is a web tool that makes an unfamiliar GitHub repository understandable in under five minutes**: its commit graph, what each change did, how its modules depend on each other, and a chatbot that answers with citations from the repository itself.

Read this file first. It is the entry point for both humans and agents. Then read, in order:

| # | Doc | Answers |
|---|---|---|
| 1 | [`docs/PRD.md`](docs/PRD.md) | What the judges score, what "correct" means, what is out of scope |
| 2 | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | How the system is built, data shapes, algorithms, failure modes |
| 3 | [`docs/PLAN.md`](docs/PLAN.md) | The current slice, its tests, and the definition of done |
| 4 | [`docs/UI.md`](docs/UI.md) | Shipped visual system and the mock-replacement policy |
| 5 | [`README.md`](README.md) | How a judge runs it |

---

## Non-negotiables

These come from the rulebook and override any convenience.

1. **The commit graph and the dependency map are computed deterministically** from Git and from import statements. An LLM never produces, corrects, or reorders them.
2. **Every chatbot answer cites commits or files that exist in that repository.** If the evidence is insufficient, the answer says so. A wrong citation is worse than a refusal.
3. **Nothing is hardcoded for a particular repository.** The demo repo must be just another input.
4. **AI only writes prose** — explanations, summaries, module purposes. It never decides structure.
5. **No third-party analysis service.** Every graph, count, and edge is computed locally from the clone.
6. **LLM access is runtime-configurable.** A key comes from `.env` or is entered in Settings (memory only). The app stays fully usable with no key: evaluation access is announced at the opening ceremony, so we never depend on our own.
7. **No API key in the repository.** `.env` is gitignored; `.env.example` documents the keys.
8. **`npm install && npm run dev` must work on a clean machine** and reach a usable view in under five minutes.
9. **Supported languages are JS/TS, Python, Java.** Anything else degrades to folder structure and must not crash.

---

## Commands

```bash
npm install              # root, installs all workspaces
npm run dev              # server :8787 + web :5173
npm run verify           # typecheck + unit + api tests  (THE gate)
npm run test             # vitest, no typecheck
npm run test -- <file>   # one file
npm run build            # production build of both apps
```

`npm run verify` is the only definition of "green". A slice is not done until it passes **and** the slice's surface is reachable in the browser.

**Runtime.** Node.js **22, 24, or 26+** (dependency-cruiser excludes 23/25) is canonical: every command above and the judging instructions assume npm. Bun ≥1.3 is an optional accelerator — `bun install` then `bun run dev|test|verify` tested green on 1.4.4 (Fastify inject + SSE, dependency-cruiser, Vite React build, Vitest) — but there are no Bun-only APIs, no `bun:test` imports, and no script that requires Bun to run. If a Bun run and an npm run disagree, npm is right.

---

## Repository map

```
apps/server/               Fastify API — all git, parsing, retrieval, LLM calls
  src/app.ts               buildApp(): returns the Fastify instance; tests use app.inject()
  src/server.ts            listen(); the only file that binds a port
  src/routes/              thin HTTP layer; no business logic
  src/core/                repoStore · clone · gitFacts · lanes · moduleGraph · searchIndex · insights
  src/ai/                  provider · prompts · verify · cache
  src/util/                exec (git runner + queue) · sse · errors
  test/fixtures/           real git repos built from code, not committed
apps/web/                  Vite + React 19 + Tailwind v4 — the shipped Lineage UI
  src/components/          landing · intake · history graph · inspector · dock · later-slice mocks
  src/lib/                 api client · commit adapter · graph geometry · mock data for later slices
  src/store.tsx            one UI store (stage, repo, selection, filters, theme, intake, graph)
packages/shared/           types.ts — the API contract, imported by both apps
docs/                      the four documents above
scripts/                   demo cache prewarm · dev helpers
```

**Data flow:** `URL → clone → facts.json → (graph | modules | index) → UI`; the LLM sits only on the right edge, behind `ai/provider.ts`.

---

## The TDD contract

Every slice in `docs/PLAN.md` runs the same loop, and the loop is not optional.

1. **Red** — write the test first and watch it fail for the *right* reason. If it passes, the test is wrong.
2. **Green** — the smallest implementation that satisfies it.
3. **Refactor** — no behaviour change; `npm run verify` stays green.
4. **Demo** — the slice's surface is visible in the running app, not just asserted in a test.

Rules that keep this honest:

- **Pure functions before UI.** Lane layout, module graph, blast radius, retrieval and citation verification are dependency-free modules with their own tests. UI consumes their output; the UI is never the first place logic is tested.
- **Fixtures are real repositories.** `test/fixtures/makeRepo.ts` builds a git repo in a temp dir (branches, merges, an unmerged branch, a binary file, an empty commit). No mocks of git — we test against the real binary.
- **No network in tests.** The LLM is replaced by `test/helpers/fakeLlm.ts`, a local HTTP server speaking the OpenAI wire format.
- **`app.inject()` only.** Tests never open a socket.
- **One slice, one test file.** Do not start slice N+1 while slice N's demo is broken.

---

## Conventions

- TypeScript `strict`. No `any` in exported signatures. Types shared with the web app live in `packages/shared`.
- **Every subprocess goes through `util/exec.ts`**: argument arrays only (never a shell string), 4-slot concurrency queue, per-call timeout. This is both a security rule and a stability rule.
- **Every LLM call goes through `ai/provider.ts`.** Routes never call `fetch` directly.
- Errors are `AppError(code, message, hint)`; routes render `{ error: { code, message, hint } }`. Never leak stack traces to the UI.
- Persisted JSON carries `version: 1` and is discarded on version mismatch.
- Never log patches or prompts with file contents; log sizes and hashes.
- **The UI is frozen while it is wired.** A screen backed by a shipped slice must use real data; screens for future slices stay as designed until their slice lands. Never change the visual design while replacing mock data — map API shapes in `lib/adapt.ts`. Rules: `docs/UI.md`.
- Dependencies must be pure JS/WASM with a permissive licence. **Banned:** native modules (`better-sqlite3`, `nodegit`, `tree-sitter`), and AI-generated diagrams.

---

## When something is unclear

- Product question → `docs/PRD.md` is the authority; if the answer is not there, ask before inventing behaviour.
- Data-shape question → `docs/ARCHITECTURE.md`, section "Data model".
- Visual question → `docs/UI.md`.
- Anything else → prefer the boring option that keeps the graph and citations correct.

## Current state

Slices 0–4 are green (`npm run verify`, 40 tests). The Lineage design prototype is
installed under `apps/web`; intake, history graph and commit inspector read the real
API. Modules, Insights, Chat, Range, Settings and the command palette remain mock
until their slices land. Next: slice 5 (inspector files and diffs). See `docs/PLAN.md`.
