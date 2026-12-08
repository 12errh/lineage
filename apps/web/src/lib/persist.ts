import type { RepoSummary } from "./adapt";

export type PersistedView = "history" | "modules" | "insights";
export type PersistedTheme = "light" | "dark";
export type PersistedScopeKind = "global" | "commit" | "module";
export interface PersistedFilters {
  q: string;
  branch: string;
  author: string;
  path: string;
  range: "all" | "7" | "30";
}

export interface PersistedWorkspace {
  version: 1;
  repo: RepoSummary;
  view: PersistedView;
  sha: string;
  file: string | null;
  mod: string | null;
  filters: PersistedFilters;
  theme: PersistedTheme;
  scopeKind: PersistedScopeKind;
}

const VIEWS: PersistedView[] = ["history", "modules", "insights"];
const RANGES: PersistedFilters["range"][] = ["all", "7", "30"];
const SCOPES: PersistedScopeKind[] = ["global", "commit", "module"];

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const optionalText = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const oneOf = <T extends string>(value: unknown, allowed: T[], fallback: T): T =>
  typeof value === "string" && (allowed as string[]).includes(value) ? (value as T) : fallback;

function repoFrom(value: unknown): RepoSummary | null {
  if (!value || typeof value !== "object") return null;
  const repo = value as Record<string, unknown>;
  if (!text(repo.id) || !text(repo.url) || !text(repo.owner) || !text(repo.name)) return null;
  return {
    ...(repo as unknown as RepoSummary),
    id: text(repo.id),
    url: text(repo.url),
    owner: text(repo.owner),
    name: text(repo.name),
    status: "ready",
    defaultBranch: text(repo.defaultBranch) || "main",
  };
}

function filtersFrom(value: unknown): PersistedFilters {
  const filters = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    q: text(filters.q),
    branch: text(filters.branch),
    author: text(filters.author),
    path: text(filters.path),
    range: oneOf(filters.range, RANGES, "all"),
  };
}

/** Accepts only a complete, same-version payload; everything else falls back to a clean landing. */
export function parsePersistedWorkspace(raw: string | null): PersistedWorkspace | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const data = parsed as Record<string, unknown>;
  if (data.version !== 1) return null;
  const repo = repoFrom(data.repo);
  if (!repo) return null;
  return {
    version: 1,
    repo,
    view: oneOf(data.view, VIEWS, "history"),
    sha: text(data.sha),
    file: optionalText(data.file),
    mod: optionalText(data.mod),
    filters: filtersFrom(data.filters),
    theme: oneOf(data.theme, ["light", "dark"] as const, "light"),
    scopeKind: oneOf(data.scopeKind, SCOPES, "global"),
  };
}

export function serializePersistedWorkspace(state: PersistedWorkspace): string {
  return JSON.stringify(state);
}

const KEY = "lineage.workspace.v1";

export function loadWorkspace(): PersistedWorkspace | null {
  try {
    return parsePersistedWorkspace(window.localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export function saveWorkspace(state: PersistedWorkspace): void {
  try {
    window.localStorage.setItem(KEY, serializePersistedWorkspace(state));
  } catch {
    // Storage can be unavailable (private mode, quota); the app still works without reload restore.
  }
}

export function clearWorkspace(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}
