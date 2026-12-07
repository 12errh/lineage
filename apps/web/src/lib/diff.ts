import type { FileChange } from "./data";

export interface DiffLine { kind: "ctx" | "add" | "del" | "hunk"; text: string; a?: number; b?: number }
export interface Patch { lines: DiffLine[]; total: number; truncated: boolean }

const TS = [
  "import { createHash } from \"node:crypto\";", "export interface Entry<V> { value: V; expires: number; size: number }",
  "const entry = this.store.get(key);", "if (!entry || entry.expires < now) return undefined;", "this.store.delete(key);",
  "this.store.set(key, entry); // refresh recency", "while (this.bytes > this.max) this.evictOldest();", "const etag = createHash(\"sha1\").update(body).digest(\"hex\");",
  "return { ok: true, status: res.statusCode, headers };", "log.debug({ key, hit: Boolean(entry) }, \"cache lookup\");", "if (attempt >= opts.retries) throw lastError;",
  "const delay = Math.min(cap, base * 2 ** attempt) * (0.5 + Math.random() / 2);", "await sleep(delay);", "export function create(opts: Options) {",
  "  const state = new Map<string, Bucket>();", "  return async (req, res, next) => {", "    const key = opts.key(req);", "    const bucket = state.get(key) ?? refill(opts);",
  "    if (bucket.tokens < 1) return reject(res, bucket.retryAfter);", "    bucket.tokens -= 1;", "    state.set(key, bucket);", "    return next();", "  };", "}",
  "server.on(\"upgrade\", (req, socket, head) => handleUpgrade(req, socket, head));", "socket.once(\"close\", () => sockets.delete(socket));",
  "const route = table.resolve(normalize(req.url ?? \"/\"));", "if (!route) return respond(res, 404, \"no route\");", "const cfg = await loadConfig(path);",
  "const parsed = schema.safeParse(raw);", "if (!parsed.success) throw new ConfigError(parsed.error);", "watcher.on(\"change\", () => reload());", "export const VERSION = \"0.4.0\";",
];
const MD = ["# Architecture", "", "zen-proxy is a small reverse proxy built around a middleware pipeline.", "", "## Request flow", "1. The server accepts a connection.", "2. The router resolves the longest matching prefix.", "3. Middleware runs in declaration order.", "4. The upstream agent forwards the request.", "", "## Modules", "- `core` owns the HTTP lifecycle.", "- `cache` implements the policy layer."];
const JSON_ = ["{", "  \"name\": \"zen-proxy\",", "  \"version\": \"0.4.0\",", "  \"type\": \"module\",", "  \"scripts\": {", "    \"build\": \"tsc -p .\",", "    \"test\": \"vitest run\"", "  },", "  \"dependencies\": {", "    \"ioredis\": \"^5.4.1\",", "    \"yaml\": \"^2.5.0\"", "  }", "}"];

function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => ((h = Math.imul(h ^ (h >>> 15), 2246822519)), ((h >>> 13) ^ h) >>> 0) / 4294967296;
}

const cache = new Map<string, Patch>();
export const LIMIT = 400;

/** Deterministic stand-in for `GET /commits/:sha/diff?path=` */
export function patchFor(sha: string, file: FileChange): Patch {
  const key = sha + file.path;
  const hit = cache.get(key);
  if (hit) return hit;
  const r = rng(key);
  const pool = file.path.endsWith(".md") ? MD : file.path.endsWith(".json") ? JSON_ : TS;
  const line = (i: number) => pool[Math.floor(r() * pool.length + i) % pool.length];
  const all: DiffLine[] = [];
  if (file.status === "A") {
    all.push({ kind: "hunk", text: `@@ -0,0 +1,${file.add} @@` });
    for (let i = 0; i < file.add; i++) all.push({ kind: "add", text: line(i), b: i + 1 });
  } else {
    let a = 1 + Math.floor(r() * 10);
    let b = a;
    let add = file.add;
    let del = file.del;
    const hunks = Math.max(1, Math.min(6, Math.ceil((add + del) / 40)));
    for (let h = 0; h < hunks; h++) {
      const hAdd = h === hunks - 1 ? add : Math.ceil(add / (hunks - h));
      const hDel = h === hunks - 1 ? del : Math.ceil(del / (hunks - h));
      add -= hAdd; del -= hDel;
      all.push({ kind: "hunk", text: `@@ -${a},${hDel + 6} +${b},${hAdd + 6} @@` });
      for (let i = 0; i < 3; i++) all.push({ kind: "ctx", text: line(i + h), a: a++, b: b++ });
      for (let i = 0; i < hDel; i++) all.push({ kind: "del", text: line(i + 7), a: a++ });
      for (let i = 0; i < hAdd; i++) all.push({ kind: "add", text: line(i + 3), b: b++ });
      for (let i = 0; i < 3; i++) all.push({ kind: "ctx", text: line(i + 11), a: a++, b: b++ });
      a += 20; b += 20;
    }
  }
  const p: Patch = { lines: all.slice(0, LIMIT), total: all.length, truncated: all.length > LIMIT };
  cache.set(key, p);
  return p;
}
