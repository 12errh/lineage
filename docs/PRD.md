# PRD — Lineage (Git History Explorer)

Source of truth: `docs/RASathon 1.0 — Problem Statement.pdf`. This file distils it into things that can be tested. When this file and the PDF disagree, the PDF wins.

## The user

A developer who joined a team and has days, not weeks, to become useful in a repository they have never seen. They need four answers:

1. **Where do I start?** — hundreds of files, thin docs.
2. **How do the parts connect, and what breaks if I change one?**
3. **How did the project get here?** — branches, merges, `update files`.
4. **Who changed this, when, and what did it do?**

## The product

A locally-run web app. Input: a public GitHub repository URL. Output: an interactive commit graph, plain-English explanations of commits and ranges, a module dependency map, and a chatbot grounded in the repository.

## Five components — acceptance criteria

Each criterion is written so it can become a test. **✱** marks a point judges explicitly probe.

### 3.1 Repository input

- [ ] Accepts `https://github.com/<owner>/<repo>` (tolerates trailing slash, `.git`, extra path segments).
- [ ] Retrieves source **and full Git history** — not the GitHub API's file tree.
- [ ] Processes the repository **live from the URL**; the only pre-existing state is a cache of that same URL. No analysis ships with the app.
- [ ] Shows progress during clone and parse (phase, percentage where known).
- [ ] Rejects with a distinct, human message: invalid URL · not found · inaccessible/private · empty · clone timeout · network failure · `git` missing.
- [ ] Supports repositories beyond the evaluation envelope (100 commits/branch, 10 branches, 50 MB) with **no repository-size or commit-count cap**.
- [ ] ✱ A repository becomes explorable from the URL alone, in under 5 minutes.
- [ ] Second visit to the same URL is instant (disk cache).

### 3.2 Commit and branch graph

- [ ] ✱ Real DAG from Git: commits ordered topologically, branch lanes visible, **merge commits show all parents and the converging edges**.
- [ ] Covers **all branches**, not only the default.
- [ ] Branch names and tips labelled; unmerged branches visible.
- [ ] Never silently truncates history: all matching commits are returned by default; an explicit request limit is reported as truncated.
- [ ] Selecting a commit shows author, date, message (subject + body), and changed files with ± line counts.
- [ ] ✱ At least one navigation aid: **filter** (branch / author / date / path) or page. We ship filter *and* search.
- [ ] A commit list or plain timeline is **not** sufficient — the graph is the requirement.
- [ ] Selecting the youngest commit on another branch works, and so does any merge commit.
- [ ] Degrades: 1 branch, 0 merges, 1000 commits, 1 commit.

### 3.3 Change explanations

- [ ] Per-commit plain-English explanation, grounded in the real diff and message.
- [ ] ✱ Per-range summary for any two refs (branch, tag, commit), including a merged branch's base..tip.
- [ ] States a *reason* only when the commit message states one; otherwise describes the change without inventing intent.
- [ ] Long diffs are truncated with an explicit "not analysed" note.
- [ ] Generation streams progress; a failed generation is retryable and never blocks the rest of the UI.
- [ ] With no LLM configured: deterministic explanation (files, ± counts, message, merge shape) labelled `heuristic`.

### 3.4 Dependency map

- [ ] ✱ Module-level graph (top-level folder, or package dir in a monorepo) built from **import statements**, not from AI.
- [ ] ✱ Bidirectional: for any module, what it depends on **and** what depends on it.
- [ ] ✱ Clicking a module shows its files and an AI-written purpose derived from those files.
- [ ] Default branch only (stated in the UI).
- [ ] Each edge carries evidence: file path, line, raw import line.
- [ ] External packages are listed separately from internal modules.
- [ ] Cycles are rendered, not hidden or infinite-looped.
- [ ] Unsupported languages fall back to folder structure with a visible note.

### 3.5 Chatbot

- [ ] Plain-language questions about a commit, a range, or a module: what changed, **who** changed it, **when**, and what it depends on.
- [ ] ✱ Every answer cites commits and/or files; citations are clickable and navigate the graph.
- [ ] ✱ Says "not enough information" rather than inventing — one of the five judged questions is deliberately unanswerable.
- [ ] "Why" questions answered only when a commit message states the reason; the answer names the message it used.
- [ ] Questions with no selection work ("when was the retry feature added?") — extra credit in the rulebook, shipped as core.
- [ ] Answers spanning several commits or modules are supported, each part cited.
- [ ] Scope is explicit in the UI: global · commit · range · module.
- [ ] LLM access is runtime-configurable: `.env` or a key entered in Settings (memory only), because evaluation access is announced at the opening ceremony.

## Additional features (4 + 4 marks, shared)

Up to three are scored, each judged like a core feature — works, correct, helps a newcomer — and they only count once the core is complete. Each must work on any repository, derived from real repository data.

- [ ] **Blast radius** — reverse-transitive dependents of a module, ranked, with file counts. Directly answers "what breaks if I change one".
- [ ] **Hotspots & co-change** — most-churned files, and file pairs that always change together (logical coupling invisible in the import graph).
- [ ] **Guided learning path** — an ordered "start here" reading list derived from churn, centrality and recency, one line of rationale each.

## Scoring map

| Criterion | Marks | Where it is earned |
|---|---|---|
| Functional completeness | 20 | Every component demonstrably works on an unseen repo |
| Correctness | 20 | Graph matches `git log --graph`; citations resolve; modules match imports |
| Creativity / originality | 20 | The selection-free chatbot, the three extras fitting together, citation UX |
| UI/UX | 15 | Readable graph, obvious state, fast first paint, no dead ends |
| Code quality | 10 | Architecture in `docs/ARCHITECTURE.md` actually followed |
| Presentation | 5 | Demo video + slides |
| Prompt quality | 10 | The AI chat history used to build this — keep it, do not clean it |

**A feature that exists but is wrong earns completeness and loses correctness.** Prefer five correct features over eight approximate ones.

## The five judged tasks (rehearse these)

The judges disclose five questions, easy to hard (the first bullet counts twice):

1. **Two scoped questions** about a selected commit, range, or module — what changed, who, when; the merge and the side-branch commit must be right.
2. **One find-it-yourself** question — locate a given commit, an author's work, or a file change using the graph, filter, and search.
3. **One spanning question** — spanning several commits or modules, answered with each part cited.
4. **One unanswerable question** — for example a "why" question that no commit message explains; the tool must say so. Invented references are penalised heavily.

The graph's correctness is checked directly: an edge that is missing, or a merge shown as a straight line, loses Correctness marks even if the UI looks right.

## Submission

Source, `README.md` with setup and run instructions, a **2–3 minute demo video**, **at most 10 slides**, and the **complete AI usage record** — the raw chat history of every AI tool used. Judges score prompt quality from that record and cannot assess what is missing, so it is never trimmed, summarized, or cleaned up. The deadline is a hard freeze.

## Non-goals

- Authentication, multi-user, sharing, persistence across machines.
- Editing repositories, resolving conflicts, CI integration.
- Languages beyond JS/TS, Python, Java.
- Function-level call graphs, semantic code search, embeddings.
- Any analysis that requires an LLM to be *right* about structure.

## Error taxonomy (UI copy lives here)

| Code | Trigger | User sees |
|---|---|---|
| `INVALID_URL` | Not a GitHub repo URL | "That doesn't look like a GitHub repository URL." |
| `NOT_FOUND` | 404 from GitHub / clone fails "not found" | "Repository not found, or it has been renamed." |
| `PRIVATE` | Auth required | "This repository is private. Lineage only reads public repositories." |
| `EMPTY` | No commits | "This repository has no commits yet." |
| `TOO_LARGE` | Clone exceeds optional `CLONE_TIMEOUT_MS` | "The repository clone timed out." |
| `GIT_MISSING` | `git` not on PATH | "Git is not installed or not on PATH." |
| `NETWORK` | Offline / DNS | "Couldn't reach GitHub. Check the connection and retry." |
| `LLM_UNAVAILABLE` | No key / 5xx / timeout | Deterministic fallback, labelled as such. Never blocks. |
