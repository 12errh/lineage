// UI-only fixture data modelled on a real repo (12errh/zen-proxy).
// Shapes mirror what the server's facts.json / module graph would return.

export interface FileChange {
  path: string;
  status: "A" | "M" | "D";
  add: number;
  del: number;
}
export interface Commit {
  sha: string;
  parents: string[];
  branch: string;
  author: string;
  daysAgo: number;
  message: string;
  files: FileChange[];
  isMerge: boolean;
  tag?: string;
  stats?: { files: number; add: number; del: number };
}

export const AUTHORS: Record<string, { name: string; email: string; hue: string }> = {
  mira: { name: "Mira Okafor", email: "mira@zen.dev", hue: "#00818f" },
  jonas: { name: "Jonas Weber", email: "jonas@zen.dev", hue: "#1656c6" },
  priya: { name: "Priya Nair", email: "priya@zen.dev", hue: "#c616bd" },
  eli: { name: "Eli Chen", email: "eli@zen.dev", hue: "#b8860b" },
};

/** Replaces the fixture roster with authors read from the live repository. */
export function adoptAuthors(next: Record<string, { name: string; email: string; hue: string }>): void {
  for (const key of Object.keys(AUTHORS)) delete AUTHORS[key];
  Object.assign(AUTHORS, next);
}

const m = (path: string, add: number, del: number): FileChange => ({ path, add, del, status: "M" });
const a = (path: string, add: number): FileChange => ({ path, add, del: 0, status: "A" });

type Raw = Omit<Commit, "isMerge">;

// Oldest → newest. Parents always precede children.
const RAW: Raw[] = [
  { sha: "a1f03c2", parents: [], branch: "main", author: "mira", daysAgo: 62, message: "init: scaffold zen-proxy", files: [a("package.json", 28), a("tsconfig.json", 18), a("src/core/server.ts", 64), a("src/cli/index.ts", 12)] },
  { sha: "b72e9d1", parents: ["a1f03c2"], branch: "main", author: "mira", daysAgo: 60, message: "feat(core): http server with graceful shutdown", files: [m("src/core/server.ts", 41, 6), a("src/core/shutdown.ts", 38)] },
  { sha: "c4d8a05", parents: ["b72e9d1"], branch: "main", author: "jonas", daysAgo: 57, message: "feat(router): path-prefix routing table", files: [a("src/router/table.ts", 72), a("src/router/match.ts", 55), m("src/core/server.ts", 9, 2)] },
  { sha: "d91b3e7", parents: ["c4d8a05"], branch: "main", author: "jonas", daysAgo: 55, message: "feat(config): yaml config loader with schema validation", files: [a("src/config/load.ts", 66), a("src/config/schema.ts", 48), a("zen.config.yaml", 14)] },
  { sha: "e05c7fa", parents: ["d91b3e7"], branch: "main", author: "mira", daysAgo: 52, message: "feat(middleware): request id + structured logging", files: [a("src/middleware/requestId.ts", 24), a("src/middleware/logger.ts", 58), m("src/core/server.ts", 7, 1)] },
  { sha: "f3a19b8", parents: ["e05c7fa"], branch: "feat/cache", author: "priya", daysAgo: 50, message: "feat(cache): in-memory LRU cache primitive", files: [a("src/cache/lru.ts", 94), a("src/cache/lru.test.ts", 71)] },
  { sha: "0a6d2c4", parents: ["e05c7fa"], branch: "main", author: "eli", daysAgo: 49, message: "feat(utils): retry with jittered backoff", files: [a("src/utils/retry.ts", 41), a("src/utils/sleep.ts", 6)] },
  { sha: "1b84f6e", parents: ["f3a19b8"], branch: "feat/cache", author: "priya", daysAgo: 47, message: "feat(cache): honor Cache-Control and ETag", files: [a("src/cache/policy.ts", 83), m("src/cache/lru.ts", 22, 9), a("src/middleware/cache.ts", 47)] },
  { sha: "2c9e7d0", parents: ["0a6d2c4"], branch: "main", author: "jonas", daysAgo: 46, message: "fix(router): normalize trailing slashes", files: [m("src/router/match.ts", 14, 5), a("src/router/match.test.ts", 33)] },
  { sha: "3d71a8b", parents: ["2c9e7d0", "1b84f6e"], branch: "main", author: "priya", daysAgo: 44, message: "Merge branch 'feat/cache'", files: [a("src/cache/lru.ts", 116), a("src/cache/policy.ts", 83), a("src/middleware/cache.ts", 47), a("src/cache/lru.test.ts", 71)] },
  { sha: "4e5b0c9", parents: ["3d71a8b"], branch: "main", author: "mira", daysAgo: 40, message: "feat(metrics): prometheus endpoint", files: [a("src/metrics/prom.ts", 77), m("src/core/server.ts", 12, 0), m("package.json", 1, 0)] },
  { sha: "5f2a9d1", parents: ["3d71a8b"], branch: "feat/auth", author: "jonas", daysAgo: 39, message: "feat(auth): JWT verification middleware", files: [a("src/auth/jwt.ts", 88), a("src/middleware/auth.ts", 36)] },
  { sha: "6a0c8e3", parents: ["4e5b0c9"], branch: "main", author: "eli", daysAgo: 37, message: "perf(core): reuse upstream keep-alive agents", files: [a("src/core/upstream.ts", 52), m("src/core/server.ts", 18, 24)] },
  { sha: "7b3d1f2", parents: ["5f2a9d1"], branch: "feat/auth", author: "jonas", daysAgo: 35, message: "feat(auth): API key store with rotation", files: [a("src/auth/apiKeys.ts", 97), m("src/auth/jwt.ts", 6, 2)] },
  { sha: "8c4e2a6", parents: ["6a0c8e3"], branch: "main", author: "mira", daysAgo: 33, message: "feat(cli): start and validate commands", files: [m("src/cli/index.ts", 44, 12), a("src/cli/validate.ts", 39), m("src/config/load.ts", 5, 1)] },
  { sha: "9d5f3b7", parents: ["8c4e2a6"], branch: "fix/tls", author: "eli", daysAgo: 31, message: "fix(tls): reload certificates on SIGHUP", files: [a("src/core/tls.ts", 61), m("src/core/server.ts", 15, 3)] },
  { sha: "ae6a4c8", parents: ["7b3d1f2"], branch: "feat/auth", author: "priya", daysAgo: 29, message: "test(auth): token expiry edge cases", files: [a("src/auth/jwt.test.ts", 120), m("src/auth/jwt.ts", 9, 4)] },
  { sha: "bf7b5d9", parents: ["8c4e2a6"], branch: "main", author: "jonas", daysAgo: 28, message: "docs: architecture overview", files: [a("docs/architecture.md", 142), m("README.md", 18, 7)] },
  { sha: "c08c6ea", parents: ["bf7b5d9", "ae6a4c8"], branch: "main", author: "jonas", daysAgo: 26, message: "Merge branch 'feat/auth'", files: [a("src/auth/jwt.ts", 103), a("src/auth/apiKeys.ts", 97), a("src/auth/jwt.test.ts", 120), a("src/middleware/auth.ts", 36)] },
  { sha: "d19d7fb", parents: ["9d5f3b7"], branch: "fix/tls", author: "eli", daysAgo: 24, message: "fix(tls): handle expired SNI certificate gracefully", files: [m("src/core/tls.ts", 28, 11), a("src/core/tls.test.ts", 54)] },
  { sha: "e2ae80c", parents: ["c08c6ea"], branch: "main", author: "priya", daysAgo: 22, message: "feat(plugins): plugin loader with lifecycle hooks", files: [a("src/plugins/loader.ts", 109), a("src/plugins/hooks.ts", 44), m("src/core/server.ts", 21, 3)] },
  { sha: "f3bf91d", parents: ["e2ae80c", "d19d7fb"], branch: "main", author: "eli", daysAgo: 20, message: "Merge branch 'fix/tls'", files: [a("src/core/tls.ts", 89), a("src/core/tls.test.ts", 54), m("src/core/server.ts", 15, 3)] },
  { sha: "04c0a2e", parents: ["f3bf91d"], branch: "main", author: "mira", daysAgo: 15, message: "feat(cache): redis backend adapter", files: [a("src/cache/redis.ts", 128), a("src/cache/index.ts", 24), m("package.json", 2, 0)] },
  { sha: "15d1b3f", parents: ["04c0a2e"], branch: "main", author: "priya", daysAgo: 11, message: "refactor(config): hot reload via fs watcher", files: [a("src/config/watch.ts", 63), m("src/config/load.ts", 31, 18), m("src/plugins/loader.ts", 12, 2)] },
  { sha: "26e2c40", parents: ["15d1b3f"], branch: "feat/ratelimit", author: "eli", daysAgo: 8, message: "feat(ratelimit): token bucket middleware", files: [a("src/ratelimit/bucket.ts", 91), a("src/middleware/rateLimit.ts", 52), a("src/ratelimit/bucket.test.ts", 76)] },
  { sha: "37f3d51", parents: ["15d1b3f"], branch: "main", author: "mira", daysAgo: 6, message: "fix(core): leak in websocket upgrade path", files: [m("src/core/server.ts", 9, 14), a("src/core/upgrade.ts", 33)] },
  { sha: "4804e62", parents: ["37f3d51", "26e2c40"], branch: "main", author: "eli", daysAgo: 3, message: "Merge branch 'feat/ratelimit' (#14)", files: [a("src/ratelimit/bucket.ts", 91), a("src/middleware/rateLimit.ts", 52), a("src/ratelimit/bucket.test.ts", 76)] },
  { sha: "5915f73", parents: ["4804e62"], branch: "main", author: "jonas", daysAgo: 1, message: "chore: bump deps, tighten tsconfig", tag: "v0.4.0", files: [m("package.json", 12, 12), m("package-lock.json", 612, 588), m("tsconfig.json", 5, 2), m(".github/workflows/ci.yml", 4, 1)] },
];

/** Newest-first, as the server's `order` would return. */
export const COMMITS: Commit[] = RAW.map((c) => ({ ...c, isMerge: c.parents.length > 1 })).reverse();
export const BY_SHA: Record<string, Commit> = Object.fromEntries(COMMITS.map((c) => [c.sha, c]));
export const BRANCHES = ["main", "feat/cache", "feat/auth", "fix/tls", "feat/ratelimit"];

export const REPO = {
  owner: "12errh",
  name: "zen-proxy",
  url: "https://github.com/12errh/zen-proxy",
  defaultBranch: "main",
  commits: COMMITS.length,
  branches: BRANCHES.length,
  contributors: Object.keys(AUTHORS).length,
  merges: COMMITS.filter((c) => c.isMerge).length,
};

export const fmtAgo = (d: number) => (d <= 1 ? "yesterday" : d < 14 ? `${d} days ago` : d < 60 ? `${Math.round(d / 7)} weeks ago` : `${Math.round(d / 30)} months ago`);
export const fmtDate = (d: number) => {
  const dt = new Date(Date.now() - d * 864e5);
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};
export const stats = (c: Commit) => c.stats ?? {
  files: c.files.length,
  add: c.files.reduce((s, x) => s + x.add, 0),
  del: c.files.reduce((s, x) => s + x.del, 0),
};

/** Commits reachable from `to` but not from `from` (git `from..to`). */
export function rangeCommits(from: string, to: string): Commit[] {
  const reach = (start: string) => {
    const seen = new Set<string>();
    const stack = [start];
    while (stack.length) {
      const s = stack.pop()!;
      if (seen.has(s) || !BY_SHA[s]) continue;
      seen.add(s);
      BY_SHA[s].parents.forEach((p) => stack.push(p));
    }
    return seen;
  };
  const a = reach(from);
  return [...reach(to)].filter((s) => !a.has(s)).map((s) => BY_SHA[s]).sort((x, y) => x.daysAgo - y.daysAgo);
}

// ───────────────── Modules ─────────────────
export interface Mod {
  id: string;
  label: string;
  path: string;
  files: string[];
  loc: number;
  summary: string;
}
export interface Evidence { file: string; line: number; spec: string }
export interface Edge { from: string; to: string; evidence: Evidence[] }

export const MODULES: Mod[] = [
  { id: "cli", label: "cli", path: "src/cli", loc: 118, files: ["index.ts", "validate.ts"], summary: "Command-line entry point. Parses flags, validates config, boots the server." },
  { id: "core", label: "core", path: "src/core", loc: 612, files: ["server.ts", "upstream.ts", "tls.ts", "upgrade.ts", "shutdown.ts", "tls.test.ts"], summary: "HTTP server, upstream agents, TLS reloads and websocket upgrades." },
  { id: "router", label: "router", path: "src/router", loc: 174, files: ["table.ts", "match.ts", "match.test.ts"], summary: "Longest-prefix route matching with trailing-slash normalization." },
  { id: "config", label: "config", path: "src/config", loc: 208, files: ["load.ts", "schema.ts", "watch.ts"], summary: "YAML loading, schema validation and hot reload through an fs watcher." },
  { id: "middleware", label: "middleware", path: "src/middleware", loc: 217, files: ["requestId.ts", "logger.ts", "cache.ts", "auth.ts", "rateLimit.ts"], summary: "Request pipeline stages: ids, logging, caching, auth and rate limits." },
  { id: "auth", label: "auth", path: "src/auth", loc: 320, files: ["jwt.ts", "apiKeys.ts", "jwt.test.ts"], summary: "JWT verification and API key storage with rotation." },
  { id: "cache", label: "cache", path: "src/cache", loc: 417, files: ["lru.ts", "policy.ts", "redis.ts", "index.ts", "lru.test.ts"], summary: "LRU primitive, HTTP cache policy and a Redis backend adapter." },
  { id: "ratelimit", label: "ratelimit", path: "src/ratelimit", loc: 167, files: ["bucket.ts", "bucket.test.ts"], summary: "Token-bucket limiter with per-key state." },
  { id: "plugins", label: "plugins", path: "src/plugins", loc: 167, files: ["loader.ts", "hooks.ts"], summary: "Dynamic plugin loader with lifecycle hooks." },
  { id: "metrics", label: "metrics", path: "src/metrics", loc: 77, files: ["prom.ts"], summary: "Prometheus exposition endpoint." },
  { id: "utils", label: "utils", path: "src/utils", loc: 47, files: ["retry.ts", "sleep.ts"], summary: "Small shared helpers: retry with jitter, sleep." },
];

const ev = (file: string, line: number, spec: string): Evidence => ({ file, line, spec });
export const EDGES: Edge[] = [
  { from: "cli", to: "core", evidence: [ev("src/cli/index.ts", 3, "../core/server")] },
  { from: "cli", to: "config", evidence: [ev("src/cli/index.ts", 4, "../config/load"), ev("src/cli/validate.ts", 2, "../config/schema")] },
  { from: "core", to: "router", evidence: [ev("src/core/server.ts", 5, "../router/table"), ev("src/core/server.ts", 6, "../router/match")] },
  { from: "core", to: "middleware", evidence: [ev("src/core/server.ts", 7, "../middleware/logger"), ev("src/core/server.ts", 8, "../middleware/requestId"), ev("src/core/server.ts", 9, "../middleware/cache")] },
  { from: "core", to: "config", evidence: [ev("src/core/server.ts", 4, "../config/load")] },
  { from: "core", to: "metrics", evidence: [ev("src/core/server.ts", 10, "../metrics/prom")] },
  { from: "core", to: "plugins", evidence: [ev("src/core/server.ts", 11, "../plugins/loader")] },
  { from: "core", to: "utils", evidence: [ev("src/core/upstream.ts", 2, "../utils/retry")] },
  { from: "middleware", to: "cache", evidence: [ev("src/middleware/cache.ts", 1, "../cache/policy"), ev("src/middleware/cache.ts", 2, "../cache/index")] },
  { from: "middleware", to: "auth", evidence: [ev("src/middleware/auth.ts", 1, "../auth/jwt"), ev("src/middleware/auth.ts", 2, "../auth/apiKeys")] },
  { from: "middleware", to: "ratelimit", evidence: [ev("src/middleware/rateLimit.ts", 1, "../ratelimit/bucket")] },
  { from: "auth", to: "config", evidence: [ev("src/auth/jwt.ts", 2, "../config/load")] },
  { from: "auth", to: "utils", evidence: [ev("src/auth/apiKeys.ts", 3, "../utils/sleep")] },
  { from: "cache", to: "utils", evidence: [ev("src/cache/redis.ts", 2, "../utils/retry")] },
  { from: "cache", to: "config", evidence: [ev("src/cache/index.ts", 3, "../config/load")] },
  { from: "ratelimit", to: "config", evidence: [ev("src/ratelimit/bucket.ts", 2, "../config/load")] },
  { from: "plugins", to: "core", evidence: [ev("src/plugins/loader.ts", 1, "../core/server"), ev("src/plugins/hooks.ts", 1, "../core/server")] },
  { from: "plugins", to: "config", evidence: [ev("src/plugins/loader.ts", 2, "../config/load")] },
  { from: "config", to: "plugins", evidence: [ev("src/config/watch.ts", 4, "../plugins/loader")] },
];
export const EXTERNALS = [
  { name: "yaml", used: 2 }, { name: "ioredis", used: 1 }, { name: "jsonwebtoken", used: 1 },
  { name: "prom-client", used: 1 }, { name: "zod", used: 1 }, { name: "commander", used: 1 },
];
export const UNSUPPORTED = [{ lang: "Shell", files: 3 }, { lang: "Ruby", files: 1 }];

export const modOf = (path: string): string | null => {
  const mt = path.match(/^src\/([^/]+)\//);
  return mt && MODULES.some((x) => x.id === mt[1]) ? mt[1] : null;
};
