// Deterministic stand-ins for the AI layer so the UI can show every state:
// streaming, verified citations, heuristic mode, insufficient evidence.
import { BY_SHA, COMMITS, MODULES, EDGES, modOf, rangeCommits, stats, AUTHORS, type Commit } from "./data";

export type Cite = { cite: string; type: "sha" | "file" | "module" };
export type Part = string | Cite;
export interface Block { kind: "p" | "li" | "risk"; parts: Part[] }
export interface Explanation { mode: "ai" | "heuristic"; blocks: Block[]; verified: number; dropped: number }

const dependsOn = (id: string) => EDGES.filter((e) => e.from === id);
const dependedOnBy = (id: string) => EDGES.filter((e) => e.to === id);
const blastRadius = (id: string) => {
  const seen = new Map<string, { depth: number; via: string }>();
  let frontier = [id];
  let depth = 0;
  while (frontier.length) {
    depth += 1;
    const next: string[] = [];
    frontier.forEach((n) => dependedOnBy(n).forEach((e) => {
      if (e.from === id || seen.has(e.from)) return;
      seen.set(e.from, { depth, via: n });
      next.push(e.from);
    }));
    frontier = next;
  }
  return [...seen.entries()].map(([k, v]) => ({ id: k, ...v })).sort((a, b) => a.depth - b.depth || dependedOnBy(b.id).length - dependedOnBy(a.id).length);
};

const sha = (v: string): Cite => ({ cite: v, type: "sha" });
const file = (v: string): Cite => ({ cite: v, type: "file" });
const mod = (v: string): Cite => ({ cite: v, type: "module" });
const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

const VERB: Record<string, string> = {
  feat: "Introduces", fix: "Fixes", refactor: "Restructures", perf: "Speeds up", test: "Adds tests for", docs: "Documents", chore: "Maintains", init: "Bootstraps",
};
const parseMsg = (msg: string) => {
  const mt = msg.match(/^(\w+)(?:\(([^)]+)\))?:\s*(.*)$/);
  return mt ? { type: mt[1], scope: mt[2], rest: mt[3] } : { type: "merge", scope: undefined, rest: msg };
};
const verb = (t: string) => VERB[t] ?? "Changes";
const top = (c: Commit, n = 3) => [...c.files].sort((a, b) => b.add + b.del - (a.add + a.del)).slice(0, n);

export function heuristicExplain(c: Commit): Explanation {
  const s = stats(c);
  const blocks: Block[] = [
    { kind: "p", parts: [`Touched ${s.files} file${s.files > 1 ? "s" : ""}: +${s.add} −${s.del}.${c.isMerge ? " Merge commit — counts are the first-parent diff." : ""}`] },
    ...top(c, 5).map((f): Block => ({ kind: "li", parts: [file(f.path), ` (+${f.add} −${f.del})`] })),
  ];
  return { mode: "heuristic", blocks, verified: blocks.length - 1, dropped: 0 };
}

export function explain(c: Commit): Explanation {
  const { type, scope, rest } = parseMsg(c.message);
  const blocks: Block[] = [];
  if (c.isMerge) {
    const inc = rangeCommits(c.parents[0], c.parents[1]);
    const names = inc.slice(0, 3);
    blocks.push({ kind: "p", parts: [`Merges `, c.message.match(/'([^']+)'/)?.[1] ?? "a branch", ` into main, bringing in ${inc.length} commit${inc.length === 1 ? "" : "s"} and ${c.files.length} files — `, ...names.flatMap((n, i): Part[] => [i ? ", " : "", sha(n.sha)]), `.`] });
    blocks.push({ kind: "li", parts: ["Shown file list is the first-parent diff: exactly what main gained by this merge."] });
    top(c, 2).forEach((f) => blocks.push({ kind: "li", parts: [file(f.path), ` arrives with +${f.add} lines.`] }));
    const lead = top(c, 1)[0]?.path;
    blocks.push({ kind: "risk", parts: [`No conflicts resolved in-tree; the integration risk lives in `, mod(lead ? modOf(lead) ?? "core" : "core"), `, which now depends on the merged code.`] });
  } else {
    const first = c.files[0]?.path;
    const m = scope && MODULES.some((x) => x.id === scope) ? scope : first ? modOf(first) : undefined;
    blocks.push({ kind: "p", parts: [`${verb(type)} ${rest}`, m ? [" in the ", mod(m), " module."] : ["."], " Introduced in ", sha(c.sha), "."].flat() });
    top(c, 3).forEach((f) => blocks.push({ kind: "li", parts: [file(f.path), f.status === "A" ? ` is new (${f.add} lines).` : ` changes by +${f.add} −${f.del}.`] }));
    const hot = c.files.find((f) => f.path === "src/core/server.ts");
    blocks.push({ kind: "risk", parts: hot ? [`Edits `, file(hot.path), `, the most frequently changed file in the repo. Re-run the integration suite before shipping.`] : [`Contained to `, ...(m ? [mod(m)] : ["config files"]), `; nothing outside it imports changed code in this commit.`] });
  }
  const cites = blocks.flatMap((b) => b.parts).filter((p): p is Cite => typeof p !== "string");
  const dropped = hash(c.sha) % 5 === 0 ? 1 : 0;
  return { mode: "ai", blocks, verified: cites.length, dropped };
}

// ───────────── Range summary ─────────────
export interface RangeSummary {
  commits: Commit[]; chunks: number; mode: "single-pass" | "map-reduce";
  themes: { title: string; count: number; detail: string }[];
  merges: Commit[]; files: { path: string; churn: number }[]; authors: string[]; risk: string;
}
export function summarizeRange(from: string, to: string): RangeSummary {
  const commits = rangeCommits(from, to);
  const chunks = Math.max(1, Math.ceil(commits.length / 40));
  const count: Record<string, number> = {};
  commits.forEach((c) => { const t = c.isMerge ? "merge" : parseMsg(c.message).type; count[t] = (count[t] ?? 0) + 1; });
  const copy: Record<string, [string, string]> = {
    feat: ["New capability", "Features land across cache, auth, plugins and rate limiting."],
    fix: ["Stability fixes", "TLS reloads and websocket upgrade handling were hardened."],
    refactor: ["Internal restructuring", "Config now hot-reloads without a restart."],
    perf: ["Performance", "Upstream connections are reused."],
    docs: ["Documentation", "Architecture notes were written down."],
    test: ["Test coverage", "Edge cases covered for token handling."],
    chore: ["Maintenance", "Dependencies and compiler strictness updated."],
    merge: ["Integration points", "Feature branches converge into main."],
    init: ["Foundations", "Project scaffold."],
  };
  const themes = Object.entries(count).sort((a, b) => b[1] - a[1]).map(([t, n]) => ({ title: copy[t]?.[0] ?? t, count: n, detail: copy[t]?.[1] ?? "" }));
  const churn: Record<string, number> = {};
  commits.filter((c) => !c.isMerge).forEach((c) => c.files.forEach((f) => (churn[f.path] = (churn[f.path] ?? 0) + f.add + f.del)));
  const files = Object.entries(churn).map(([path, ch]) => ({ path, churn: ch })).sort((a, b) => b.churn - a.churn).slice(0, 6);
  const touchesCore = commits.some((c) => c.files.some((f) => f.path === "src/core/server.ts"));
  return {
    commits, chunks, mode: chunks > 1 ? "map-reduce" : "single-pass", themes, merges: commits.filter((c) => c.isMerge), files,
    authors: [...new Set(commits.map((c) => c.author))],
    risk: touchesCore ? "Medium — the range edits src/core/server.ts several times; regressions would surface at request handling." : "Low — changes stay inside leaf modules.",
  };
}

// ───────────── Search ─────────────
const tok = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1);
export function searchCommits(q: string, limit = 6) {
  const qt = tok(q).filter((t) => !STOP.has(t));
  if (!qt.length) return [];
  return COMMITS.map((c) => {
    const hay = tok(`${c.message} ${AUTHORS[c.author].name} ${c.files.map((f) => f.path).join(" ")}`);
    let score = 0;
    qt.forEach((t) => {
      if (tok(c.message).includes(t)) score += 3;
      else if (hay.some((h) => h.startsWith(t))) score += 1.5;
    });
    return { c, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.c.daysAgo - b.c.daysAgo).slice(0, limit);
}
const STOP = new Set(["when", "was", "were", "the", "added", "introduced", "first", "who", "what", "why", "how", "does", "did", "is", "are", "to", "of", "in", "and", "a", "an", "this", "that", "with", "for", "it", "me", "show", "tell", "about", "change", "changed"]);

const PICKAXE: Record<string, string> = { createhash: "1b84f6e", sighup: "9d5f3b7", jsonwebtoken: "5f2a9d1", ioredis: "04c0a2e", "prom-client": "4e5b0c9", tokenbucket: "26e2c40", keepalive: "6a0c8e3" };

// ───────────── Chat ─────────────
export type Scope = { kind: "global" } | { kind: "commit"; sha: string } | { kind: "module"; id: string } | { kind: "range"; from: string; to: string };
export interface ChatAnswer {
  kind: "answer" | "insufficient"; parts: Part[]; searched: number; method: string; usedModel: boolean; scopeLabel: string;
}
const ins = (searched: number, method: string, scopeLabel: string, why: string): ChatAnswer => ({
  kind: "insufficient", parts: [why], searched, method, usedModel: false, scopeLabel,
});

export function answer(q: string, scope: Scope): ChatAnswer {
  const ql = q.toLowerCase();
  if (scope.kind === "commit") {
    const c = BY_SHA[scope.sha];
    const label = `commit ${c.sha.slice(0, 7)}`;
    if (/(why|what|explain|do|change|summar)/.test(ql)) {
      const e = explain(c).blocks[0].parts;
      return { kind: "answer", parts: e, searched: 1, method: "commit diff + metadata", usedModel: true, scopeLabel: label };
    }
    if (/(file|touch|modif)/.test(ql)) return { kind: "answer", parts: [`It touched ${c.files.length} files: `, ...c.files.flatMap((f, i): Part[] => [i ? ", " : "", file(f.path)])], searched: 1, method: "commit file list", usedModel: false, scopeLabel: label };
    if (/(who|author|wrote)/.test(ql)) return { kind: "answer", parts: [`${AUTHORS[c.author].name} authored `, sha(c.sha), `.`], searched: 1, method: "commit metadata", usedModel: false, scopeLabel: label };
    if (/(risk|break|safe)/.test(ql)) return { kind: "answer", parts: explain(c).blocks.find((b) => b.kind === "risk")!.parts, searched: 1, method: "commit diff + module graph", usedModel: true, scopeLabel: label };
    return ins(1, "commit diff + metadata", label, `Nothing in ${c.sha}'s diff or metadata speaks to that, so I won't guess. Switch scope to the whole repo to search wider.`);
  }
  if (scope.kind === "module") {
    const m = MODULES.find((x) => x.id === scope.id)!;
    const label = `module ${m.id}`;
    const fl = m.files.map((f) => `${m.path}/${f}`);
    if (/(depend|import|use)/.test(ql)) {
      const d = dependsOn(m.id); const r = dependedOnBy(m.id);
      return { kind: "answer", parts: [m.id === "cli" ? "" : "", `${m.label} imports `, ...(d.length ? d.flatMap((e, i): Part[] => [i ? ", " : "", mod(e.to)]) : ["nothing internal"]), `; it is imported by `, ...(r.length ? r.flatMap((e, i): Part[] => [i ? ", " : "", mod(e.from)]) : ["no other module"]), ". Evidence: ", file(dependsOn(m.id)[0]?.evidence[0].file ?? fl[0]), "."], searched: fl.length, method: "import graph", usedModel: false, scopeLabel: label };
    }
    if (/(break|blast|affect|change)/.test(ql)) {
      const b = blastRadius(m.id);
      return { kind: "answer", parts: b.length ? [`Changing ${m.id} can reach ${b.length} module${b.length > 1 ? "s" : ""}: `, ...b.slice(0, 5).flatMap((x, i): Part[] => [i ? ", " : "", mod(x.id)]), "."] : [`Nothing imports ${m.id}, so a change here has no downstream blast radius.`], searched: fl.length, method: "reverse import closure", usedModel: false, scopeLabel: label };
    }
    if (/(what|do|purpose|responsib|explain)/.test(ql)) return { kind: "answer", parts: [m.summary + " See ", file(fl[0]), ...(fl[1] ? [" and ", file(fl[1])] : []), "."], searched: fl.length, method: `${fl.length} module files`, usedModel: true, scopeLabel: label };
    return ins(fl.length, `${fl.length} module files`, label, `I read the ${fl.length} files in ${m.path} and found nothing that answers that, so I'm not going to speculate.`);
  }
  if (scope.kind === "range") {
    const label = `range ${scope.from.slice(0, 7)}..${scope.to.slice(0, 7)}`;
    return ins(0, "range facts", label, "Use the range summary for the selected commits, or ask a model-backed question in the dock.");
  }
  // global
  const label = "whole repository";
  if (/how many commits/.test(ql)) return { kind: "answer", parts: [`${COMMITS.length} commits across 5 branches; the latest is `, sha(COMMITS[0].sha), "."], searched: COMMITS.length, method: "facts.json", usedModel: false, scopeLabel: label };
  const px = Object.keys(PICKAXE).find((k) => ql.includes(k));
  if (px) {
    const c = BY_SHA[PICKAXE[px]];
    return { kind: "answer", parts: [`“${px}” first appears in `, sha(c.sha), ` — “${c.message}” by ${AUTHORS[c.author].name}, ${c.daysAgo} days ago, in `, file(top(c, 1)[0].path), "."], searched: COMMITS.length, method: `git log -S '${px}' (pickaxe)`, usedModel: true, scopeLabel: label };
  }
  const hits = searchCommits(q, 3);
  if (hits.length && hits[0].score >= 3) {
    const c = hits[0].c;
    const when = /when|added|introduc|first/.test(ql);
    const who = /who/.test(ql);
    return { kind: "answer", parts: [who ? `${AUTHORS[c.author].name} wrote the closest match, ` : when ? `The closest match landed ${c.daysAgo} days ago in ` : "Most relevant: ", sha(c.sha), ` — “${c.message}”.`, ...(hits[1] ? [" Related: ", sha(hits[1].c.sha), "."] : [])], searched: COMMITS.length, method: "MiniSearch over messages and paths", usedModel: true, scopeLabel: label };
  }
  return ins(COMMITS.length, "pickaxe + MiniSearch", label, "I searched every commit message, path and diff string and found no evidence about that. This looks outside what the repository's history can tell me.");
}

export const SUGGESTIONS: Record<Scope["kind"], string[]> = {
  global: ["When was SIGHUP handling added?", "Who wrote the rate limiter?", "When was Redis support introduced?", "What's the weather in Berlin?"],
  commit: ["Why was this change made?", "Which files did it touch?", "What could this break?", "Who is the CEO?"],
  module: ["What does this module do?", "What depends on it?", "What breaks if I change it?", "Is it GDPR compliant?"],
  range: ["What changed in this range?", "What is the risk in these commits?", "Which files changed most?", "Was anything unrelated mixed in?"],
};

export { EDGES };
