import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AUTHORS, resetAuthors, type Commit } from "./lib/data";
import { adaptCommits, authorEntry, authorKey, type RepoSummary } from "./lib/adapt";
import { createRepo, deepenRepo, getAuthors, getAvatars, getCommitDetail, getCommitDiff, getCommits, getHealth, getInsights, getModules, getRepo, type RepoSnapshot } from "./lib/api";
import { clearWorkspace, loadWorkspace, saveWorkspace } from "./lib/persist";
import type { CommitDetail, FileDiff, GraphRow, InsightsResponse, ModuleGraphResponse } from "@raswar/shared";
import type { Scope } from "./lib/chat";

export type View = "history" | "modules" | "insights";
export interface Filters { q: string; branch: string; author: string; path: string; range: "all" | "7" | "30" }
export const NO_FILTERS: Filters = { q: "", branch: "", author: "", path: "", range: "all" };
export interface LLM { baseUrl: string; model: string; provider: string; status: "none" | "checking" | "reachable" | "unreachable"; keySource: "env" | "settings" | "none"; overridden: boolean }
export type GraphState = "idle" | "loading" | "ready" | "error";
export type LoadState<T> = { status: "loading" } | { status: "ready"; data: T } | { status: "error"; error: string };

interface Ctx {
  stage: "landing" | "workspace";
  setStage: (s: "landing" | "workspace") => void;
  repo: RepoSummary | null;
  enterWorkspace: (repo: RepoSummary, moduleId?: string) => void;
  commits: Commit[];
  total: number;
  oldestSha: string;
  loadingMore: boolean;
  hasMore: boolean;
  loadMore: () => void;
  deepening: boolean;
  deepenHistory: () => Promise<void>;
  bySha: Record<string, Commit>;
  branches: string[];
  authors: typeof AUTHORS;
  avatars: Record<string, string>;
  graph: GraphState;
  graphError: string | null;
  modules: ModuleGraphResponse | null;
  modulesState: "idle" | "loading" | "ready" | "error";
  modulesError: string | null;
  loadModules: () => void;
  insights: InsightsResponse | null;
  insightsState: "idle" | "loading" | "ready" | "error";
  insightsError: string | null;
  loadInsights: (repoIdOverride?: string) => void;
  details: Record<string, LoadState<CommitDetail>>;
  patches: Record<string, LoadState<FileDiff>>;
  loadDetail: (sha: string, force?: boolean) => void;
  loadPatch: (sha: string, path: string, force?: boolean) => void;
  view: View; setView: (v: View) => void;
  sha: string; selectCommit: (sha: string, file?: string) => void;
  file: string | null; setFile: (f: string | null) => void;
  mod: string | null; selectModule: (id: string | null) => void;
  filters: Filters; setFilters: (f: Partial<Filters>) => void; resetFilters: () => void;
  theme: "light" | "dark"; toggleTheme: () => void;
  palette: boolean; setPalette: (b: boolean) => void;
  range: boolean; setRange: (b: boolean) => void;
  chat: boolean; setChat: (b: boolean) => void;
  scope: Scope; setScopeKind: (k: Scope["kind"]) => void;
  rangeScope: { from: string; to: string } | null; setRangeScope: (r: { from: string; to: string } | null) => void;
  llm: LLM; setLlm: (l: Partial<LLM>) => void;
  runtime: { node: string; git: string };
  settings: boolean; setSettings: (b: boolean) => void;
  toast: string | null; flash: (m: string) => void;
  restoring: boolean;
}
function filterParams(filters: Filters): Record<string, string> {
  const params: Record<string, string> = {};
  if (filters.q.trim()) params.q = filters.q.trim();
  if (filters.branch) params.branch = filters.branch;
  if (filters.author) params.author = AUTHORS[filters.author]?.name ?? filters.author;
  if (filters.path.trim()) params.path = filters.path.trim();
  if (filters.range !== "all") {
    const days = Number(filters.range);
    params.since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  }
  return params;
}

const COMMIT_PAGE_SIZE = 500;

const C = createContext<Ctx>(null!);
export const useApp = () => useContext(C);

export function AppProvider({ children }: { children: ReactNode }) {
  const [saved] = useState(loadWorkspace);
  const [restoring, setRestoring] = useState(Boolean(saved?.repo));
  const restoredSha = useRef(saved?.sha ?? "");
  const [stage, setStage] = useState<Ctx["stage"]>(saved?.repo ? "workspace" : "landing");
  const [repo, setRepo] = useState<RepoSummary | null>(saved?.repo ?? null);
  const [commits, setCommits] = useState<Commit[]>([]);
  const [total, setTotal] = useState(0);
  const [oldestSha, setOldestSha] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [deepening, setDeepening] = useState(false);
  const [bySha, setBySha] = useState<Record<string, Commit>>({});
  const rowsRef = useRef<GraphRow[]>([]);
  const nextOffsetRef = useRef(0);
  const totalRef = useRef(0);
  const moreAbortRef = useRef<AbortController | null>(null);
  const loadingMoreRef = useRef(false);
  const [branches, setBranches] = useState<string[]>([]);
  const [authors, setAuthors] = useState<Ctx["authors"]>(AUTHORS);
  const [avatars, setAvatars] = useState<Record<string, string>>({});
  const [graph, setGraph] = useState<GraphState>("idle");
  const [graphError, setGraphError] = useState<string | null>(null);
  const [modules, setModules] = useState<ModuleGraphResponse | null>(null);
  const [modulesState, setModulesState] = useState<Ctx["modulesState"]>("idle");
  const [modulesError, setModulesError] = useState<string | null>(null);
  const modulesInflight = useRef(false);
  const [insights, setInsights] = useState<InsightsResponse | null>(null);
  const [insightsState, setInsightsState] = useState<Ctx["insightsState"]>("idle");
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const insightsInflight = useRef(false);
  const [details, setDetails] = useState<Record<string, LoadState<CommitDetail>>>({});
  const [patches, setPatches] = useState<Record<string, LoadState<FileDiff>>>({});
  const detailInflight = useRef(new Set<string>());
  const patchInflight = useRef(new Set<string>());
  const [view, setView] = useState<View>(saved?.view ?? "history");
  const [sha, setSha] = useState(saved?.sha ?? "");
  const [file, setFile] = useState<string | null>(saved?.file ?? null);
  const [mod, setMod] = useState<string | null>(saved?.mod ?? null);
  const [filters, setF] = useState<Filters>(saved?.filters ?? NO_FILTERS);
  const [theme, setTheme] = useState<"light" | "dark">(() => saved?.theme ?? (window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ? "dark" : "light"));
  const [palette, setPalette] = useState(false);
  const [range, setRange] = useState(false);
  const [chat, setChat] = useState(false);
  const [scopeKind, setScopeKind] = useState<Scope["kind"]>(saved?.scopeKind ?? "global");
  const [rangeScope, setRangeScope] = useState<{ from: string; to: string } | null>(null);
  const [settings, setSettings] = useState(false);
  const [llm, setL] = useState<LLM>({ baseUrl: "https://api.groq.com/openai/v1", model: "", provider: "groq", status: "checking", keySource: "none", overridden: false });
  const [runtime, setRuntime] = useState({ node: "", git: "" });
  const [toast, setToast] = useState<string | null>(null);
  const initialized = useRef(false);
  const shaRef = useRef("");

  useEffect(() => {
    let alive = true;
    void getHealth()
      .then((health) => {
        if (!alive) return;
        setRuntime({ node: health.node, git: health.git.version });
        setL({
          baseUrl: health.llm.baseUrl,
          model: health.llm.model,
          provider: health.llm.provider,
          status: !health.llm.configured ? "none" : health.llm.reachable ? "reachable" : "unreachable",
          keySource: health.llm.keySource,
          overridden: health.llm.overridden,
        });
      })
      .catch(() => {
        if (alive) setL((previous) => ({ ...previous, status: "none" }));
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!saved?.repo) {
      setRestoring(false);
      return;
    }
    let cancelled = false;
    const waitReady = async (repoId: string): Promise<RepoSnapshot> => {
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const snapshot = await getRepo(repoId);
        if (snapshot.status === "ready") return snapshot;
        if (snapshot.status === "error") throw new Error("repository restore failed");
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      throw new Error("repository restore timed out");
    };
    void (async () => {
      try {
        let snapshot: RepoSnapshot;
        try {
          snapshot = await getRepo(saved.repo.id);
        } catch {
          // The API cache is memory-only; recreate it from the saved URL after a server restart.
          const created = await createRepo(saved.repo.url);
          snapshot = await waitReady(created.repoId);
        }
        if (cancelled) return;
        if (snapshot.status !== "ready") snapshot = await waitReady(snapshot.id);
        if (cancelled) return;
        resetAuthors();
        setAuthors({});
        setRepo({ ...snapshot, defaultBranch: snapshot.defaultBranch ?? saved.repo.defaultBranch });
        setStage("workspace");
        setRestoring(false);
      } catch {
        if (cancelled) return;
        clearWorkspace();
        setRepo(null);
        setStage("landing");
        setRestoring(false);
      }
    })();
    return () => { cancelled = true; };
    // The snapshot is read once on mount; later saves must not restart the restore.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  shaRef.current = sha;

  useEffect(() => {
    // Workspace honours the system theme; landing is always dark.
    document.documentElement.classList.toggle("dark", stage === "landing" || theme === "dark");
  }, [theme, stage]);

  useEffect(() => {
    if (restoring) return;
    if (stage === "workspace" && repo) {
      saveWorkspace({ version: 1, repo, view, sha, file, mod, filters, theme, scopeKind: scopeKind === "range" ? "global" : scopeKind });
    } else if (stage === "landing") {
      clearWorkspace();
    }
  }, [stage, repo, view, sha, file, mod, filters, theme, scopeKind, restoring]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const flash = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast((t) => (t === m ? null : t)), 2400); }, []);
  const selectCommit = useCallback((s: string, f?: string) => { setSha(s); setFile(f ?? null); setView("history"); }, []);
  const loadDetail = useCallback((s: string, force = false) => {
    const repoId = repo?.id;
    if (!repoId) return;
    if (!force && details[s]) return;
    if (detailInflight.current.has(s)) return;
    detailInflight.current.add(s);
    setDetails((prev) => ({ ...prev, [s]: { status: "loading" } }));
    void getCommitDetail(repoId, s)
      .then((data) => { detailInflight.current.delete(s); setDetails((prev) => ({ ...prev, [s]: { status: "ready", data } })); })
      .catch((error: unknown) => {
        detailInflight.current.delete(s);
        setDetails((prev) => ({ ...prev, [s]: { status: "error", error: error instanceof Error ? error.message : "commit unavailable" } }));
      });
  }, [repo, details]);
  const loadPatch = useCallback((s: string, path: string, force = false) => {
    const repoId = repo?.id;
    if (!repoId) return;
    const key = `${s}:${path}`;
    if (!force && patches[key]) return;
    if (patchInflight.current.has(key)) return;
    patchInflight.current.add(key);
    setPatches((prev) => ({ ...prev, [key]: { status: "loading" } }));
    void getCommitDiff(repoId, s, path)
      .then((data) => { patchInflight.current.delete(key); setPatches((prev) => ({ ...prev, [key]: { status: "ready", data } })); })
      .catch((error: unknown) => {
        patchInflight.current.delete(key);
        setPatches((prev) => ({ ...prev, [key]: { status: "error", error: error instanceof Error ? error.message : "patch unavailable" } }));
      });
  }, [repo, patches]);
  const loadModules = useCallback(() => {
    const repoId = repo?.id;
    if (!repoId || restoring || modulesInflight.current) return;
    modulesInflight.current = true;
    setModulesState("loading");
    setModulesError(null);
    void getModules(repoId)
      .then((data) => { setModules(data); setModulesState("ready"); })
      .catch((error: unknown) => { setModulesState("error"); setModulesError(error instanceof Error ? error.message : "module graph unavailable"); })
      .finally(() => { modulesInflight.current = false; });
  }, [repo, restoring]);
  useEffect(() => {
    if (stage !== "workspace" || !repo || restoring) return;
    let cancelled = false;
    getAvatars(repo.id)
      .then((data) => { if (!cancelled) setAvatars((prev) => ({ ...prev, ...data.avatars })); })
      .catch(() => { /* initials stay */ });
    void getAuthors(repo.id)
      .then((data) => {
        if (cancelled) return;
        const roster: typeof AUTHORS = {};
        for (const author of data.authors) roster[authorKey(author.name)] = authorEntry(author.name, author.email);
        Object.assign(AUTHORS, roster);
        setAuthors({ ...AUTHORS });
      })
      .catch(() => { /* page authors still populate the roster */ });
    return () => { cancelled = true; };
  }, [stage, repo, restoring]);

  const loadInsights = useCallback((repoIdOverride?: string) => {
    const repoId = repoIdOverride ?? repo?.id;
    if (!repoId || restoring || insightsInflight.current) return;
    insightsInflight.current = true;
    setInsightsState("loading");
    setInsightsError(null);
    void getInsights(repoId)
      .then((data) => { setInsights(data); setInsightsState("ready"); })
      .catch((error: unknown) => { setInsightsState("error"); setInsightsError(error instanceof Error ? error.message : "insights unavailable"); })
      .finally(() => { insightsInflight.current = false; });
  }, [repo, restoring]);
  const scope: Scope = scopeKind === "commit"
    ? { kind: "commit", sha }
    : scopeKind === "module" && mod
      ? { kind: "module", id: mod }
      : scopeKind === "range" && rangeScope
        ? { kind: "range", from: rangeScope.from, to: rangeScope.to }
        : { kind: "global" };

  const enterWorkspace = useCallback((next: RepoSummary, moduleId?: string) => {
    setRepo(next);
    setStage("workspace");
    setView(moduleId ? "modules" : "history");
    setMod(moduleId ?? null);
    setGraph("loading");
    setGraphError(null);
    setDetails({});
    setPatches({});
    setModules(null);
    setModulesState("idle");
    setModulesError(null);
    modulesInflight.current = false;
    setInsights(null);
    setInsightsState("idle");
    setInsightsError(null);
    insightsInflight.current = false;
    detailInflight.current.clear();
    patchInflight.current.clear();
    setF(NO_FILTERS);
    setSha("");
    setFile(null);
    setTotal(0);
    setOldestSha("");
    rowsRef.current = [];
    nextOffsetRef.current = 0;
    totalRef.current = 0;
    moreAbortRef.current?.abort();
    moreAbortRef.current = null;
    loadingMoreRef.current = false;
    setLoadingMore(false);
    setDeepening(false);
    resetAuthors();
    setAuthors({});
    setAvatars({});
    setRangeScope(null);
    setScopeKind((kind) => (kind === "range" ? "global" : kind));
    initialized.current = false;
    restoredSha.current = "";
  }, []);

  useEffect(() => {
    if (!repo || stage !== "workspace" || restoring) return;
    const controller = new AbortController();
    const params = filterParams(filters);
    const delay = filters.q.trim() ? 220 : 0;
    moreAbortRef.current?.abort();
    moreAbortRef.current = null;
    loadingMoreRef.current = false;
    setLoadingMore(false);
    rowsRef.current = [];
    nextOffsetRef.current = 0;
    totalRef.current = 0;
    const timer = window.setTimeout(() => {
      setGraph("loading");
      const pageParams = { ...params, limit: String(COMMIT_PAGE_SIZE), offset: "0" };
      void getCommits(repo.id, pageParams, controller.signal)
        .then((response) => {
          if (controller.signal.aborted) return;
          rowsRef.current = response.rows;
          nextOffsetRef.current = response.rows.length;
          totalRef.current = response.total;
          const adapted = adaptCommits(response, Date.now(), { mergeAuthors: true });
          setCommits(adapted.commits);
          setBySha(adapted.bySha);
          setBranches(adapted.branches);
          setAuthors({ ...AUTHORS });
          setTotal(response.total);
          setOldestSha(response.oldestSha);
          if (!initialized.current) {
            initialized.current = true;
            const remembered = restoredSha.current;
            restoredSha.current = "";
            if (remembered && adapted.bySha[remembered]) setSha(remembered);
            else {
              setSha(response.headSha);
              if (remembered) setFile(null);
            }
          } else if (!adapted.bySha[shaRef.current]) {
            const next = adapted.commits[0]?.sha ?? "";
            if (next !== shaRef.current) setSha(next);
            if (!next) setFile(null);
          }
          setGraph("ready");
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          setGraph("error");
          setGraphError(error instanceof Error ? error.message : "graph unavailable");
          flash("Could not load the commit graph");
        });
    }, delay);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      moreAbortRef.current?.abort();
      moreAbortRef.current = null;
      loadingMoreRef.current = false;
    };
  }, [repo, stage, filters, flash, restoring]);

  const loadMore = useCallback(() => {
    const repoId = repo?.id;
    if (!repoId || stage !== "workspace" || restoring || loadingMoreRef.current) return;
    if (nextOffsetRef.current >= totalRef.current) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    const controller = new AbortController();
    moreAbortRef.current = controller;
    const params = {
      ...filterParams(filters),
      limit: String(COMMIT_PAGE_SIZE),
      offset: String(nextOffsetRef.current),
    };
    void getCommits(repoId, params, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        const known = new Set(rowsRef.current.map((row) => row.sha));
        const fresh = response.rows.filter((row) => !known.has(row.sha));
        rowsRef.current = [...rowsRef.current, ...fresh];
        nextOffsetRef.current += response.rows.length;
        totalRef.current = response.total;
        const adapted = adaptCommits(response, Date.now(), { mergeAuthors: true, rows: rowsRef.current });
        setCommits(adapted.commits);
        setBySha(adapted.bySha);
        setBranches(adapted.branches);
        setAuthors({ ...AUTHORS });
        setTotal(response.total);
        setOldestSha(response.oldestSha);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) flash(error instanceof Error ? error.message : "Could not load more commits");
      })
      .finally(() => {
        if (moreAbortRef.current === controller) {
          moreAbortRef.current = null;
          loadingMoreRef.current = false;
          setLoadingMore(false);
        }
      });
  }, [repo, stage, restoring, filters, flash]);

  const deepenHistory = useCallback(async () => {
    const repoId = repo?.id;
    if (!repoId || deepening) return;
    setDeepening(true);
    try {
      const snapshot = await deepenRepo(repoId);
      setRepo((prev) => prev ? { ...prev, ...snapshot, defaultBranch: snapshot.defaultBranch ?? prev.defaultBranch } : prev);
      flash("Loaded older history");
    } catch (error) {
      flash(error instanceof Error ? error.message : "Could not load older history");
    } finally {
      setDeepening(false);
    }
  }, [repo, deepening, flash]);

  const value = useMemo<Ctx>(() => ({
    stage, setStage, repo, enterWorkspace, commits, total, oldestSha, loadingMore, hasMore: commits.length < total, loadMore, deepening, deepenHistory, bySha, branches, authors, avatars, graph, graphError, modules, modulesState, modulesError, loadModules, insights, insightsState, insightsError, loadInsights,
    view, setView, sha, selectCommit, file, setFile, mod, selectModule: setMod,
    details, patches, loadDetail, loadPatch,
    filters, setFilters: (f) => setF((p) => ({ ...p, ...f })), resetFilters: () => setF(NO_FILTERS),
    theme, toggleTheme: () => setTheme((t) => (t === "dark" ? "light" : "dark")),
    palette, setPalette, range, setRange, chat, setChat, scope,
    setScopeKind: (k) => setScopeKind(k === "module" && !mod ? "global" : k),
    rangeScope, setRangeScope,
    llm, setLlm: (l) => setL((p) => ({ ...p, ...l })), runtime, settings, setSettings, toast, flash, restoring,
  }), [stage, repo, enterWorkspace, commits, total, oldestSha, loadingMore, loadMore, deepening, deepenHistory, bySha, branches, authors, avatars, graph, graphError, modules, modulesState, modulesError, loadModules, insights, insightsState, insightsError, loadInsights, view, sha, file, mod, filters, theme, palette, range, chat, scope.kind, rangeScope, llm, settings, toast, selectCommit, flash, details, patches, loadDetail, loadPatch, restoring]); // eslint-disable-line react-hooks/exhaustive-deps

  return <C.Provider value={value}>{children}</C.Provider>;
}
