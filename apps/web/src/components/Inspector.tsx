import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { BadgeCheck, Check, ChevronRight, Copy, GitMerge, Info, RotateCw, Sparkles, TriangleAlert } from "lucide-react";
import { useApp } from "../store";
import { fmtDate, stats, type Commit, type FileChange } from "../lib/data";
import { authorKey } from "../lib/adapt";
import { explainCommit, type Explanation as ExplanationResult } from "../lib/api";
import { LIMIT, parsePatch } from "../lib/diff";
import { CiteChip } from "./Cites";
import { Avatar, Button, Segmented, SPRING, Skeleton, Tag, useCopy, useStream } from "./ui";
import { cn } from "../utils/cn";

// ───────── Diff ─────────
function Diff({ sha, file }: { sha: string; file: FileChange }) {
  const { patches, loadPatch } = useApp();
  const state = patches[`${sha}:${file.path}`];
  useEffect(() => { loadPatch(sha, file.path); }, [sha, file.path]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state || state.status === "loading") return (
    <div className="space-y-2 p-3" aria-busy aria-label="Loading patch">{[70, 90, 55, 80, 40].map((w, i) => <Skeleton key={i} className="h-3.5" style={{ width: `${w}%` }} />)}</div>
  );
  if (state.status === "error") return (
    <div className="flex items-start gap-2 p-3 font-sans text-[12.5px] leading-[18px] text-ink-2">
      <TriangleAlert size={14} className="mt-px shrink-0 text-err" />
      <span className="flex-1">{state.error}</span>
      <Button size="sm" variant="ghost" onClick={() => loadPatch(sha, file.path, true)}><RotateCw size={12} />Retry</Button>
    </div>
  );
  if (state.data.binary) return (
    <div className="flex items-center gap-2 p-3 font-sans text-[12.5px] text-ink-2"><Info size={14} className="text-ink-3" />Binary file — changes are not shown.</div>
  );

  const p = parsePatch(state.data.patch);
  if (p.lines.length === 0) return <div className="p-3 font-sans text-[12.5px] text-ink-2">No textual changes for this path.</div>;

  return (
    <div className="overflow-x-auto font-mono text-[12px] leading-[19px]">
      <table className="w-full min-w-max border-collapse">
        <tbody>
          {p.lines.map((l, i) =>
            l.kind === "hunk" ? (
              <tr key={i}><td colSpan={3} className="bg-info-soft px-3 py-0.5 text-info select-none">{l.text}</td></tr>
            ) : (
              <tr key={i} style={{ background: l.kind === "add" ? "var(--diff-add)" : l.kind === "del" ? "var(--diff-del)" : undefined }}>
                <td className="w-9 pr-2 pl-2 text-right text-[11px] text-ink-4 select-none" style={{ background: l.kind === "del" ? "var(--diff-del-gutter)" : undefined }}>{l.a ?? ""}</td>
                <td className="w-9 pr-2 text-right text-[11px] text-ink-4 select-none" style={{ background: l.kind === "add" ? "var(--diff-add-gutter)" : undefined }}>{l.b ?? ""}</td>
                <td className="pr-4 pl-1 whitespace-pre"><span className={cn("mr-2 inline-block w-2 select-none", l.kind === "add" ? "text-ok" : l.kind === "del" ? "text-err" : "text-transparent")}>{l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}</span>{l.text}</td>
              </tr>
            ),
          )}
        </tbody>
      </table>
      {state.data.truncated && (
        <div className="flex items-center gap-2 border-t-[0.5px] border-line bg-warn-soft px-3 py-2 font-sans text-[12.5px] text-warn">
          <TriangleAlert size={13} />Truncated — showing the first {LIMIT} lines.
        </div>
      )}
    </div>
  );
}

function FileRow({ sha, f, open, onToggle }: { sha: string; f: FileChange; open: boolean; onToggle: () => void }) {
  const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/") + 1) : "";
  const name = f.path.slice(dir.length);
  const tot = f.add + f.del || 1;
  return (
    <div className="overflow-hidden rounded-[10px] border-[0.5px] border-line bg-surface">
      <button onClick={onToggle} aria-expanded={open} className="press flex h-10 w-full items-center gap-2 px-2.5 text-left hover:bg-hover">
        <motion.span animate={{ rotate: open ? 90 : 0 }} transition={SPRING}><ChevronRight size={14} className="text-ink-4" /></motion.span>
        <span className={cn("grid size-[18px] place-items-center rounded-[4px] text-[10px] font-bold", f.status === "A" ? "bg-ok-soft text-ok" : f.status === "D" ? "bg-err-soft text-err" : "bg-warn-soft text-warn")}>{f.status}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]"><span className="text-ink-4">{dir}</span>{name}</span>
        <span className="font-mono text-[11.5px] tabular-nums"><span className="text-ok">+{f.add}</span> <span className="text-err">−{f.del}</span></span>
        <span className="flex h-1.5 w-10 overflow-hidden rounded-full bg-hover"><span className="bg-ok" style={{ width: `${(f.add / tot) * 100}%` }} /><span className="bg-err" style={{ width: `${(f.del / tot) * 100}%` }} /></span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={SPRING} className="overflow-hidden">
            <div className="max-h-[420px] overflow-y-auto border-t-[0.5px] border-line"><Diff sha={sha} file={f} /></div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ───────── Explanation ─────────
function useSteps(key: string, count: number, ms: number, enabled: boolean) {
  const [s, setS] = useState(0);
  useEffect(() => {
    setS(0);
    if (!enabled) return;
    const ids = Array.from({ length: count }, (_, i) => window.setTimeout(() => setS(i + 1), ms * (i + 1)));
    return () => ids.forEach(clearTimeout);
  }, [key, count, ms, enabled]);
  return s;
}

function Explain({ c }: { c: Commit }) {
  const { llm, setSettings, repo } = useApp();
  const [state, setState] = useState<{ status: "loading" | "ready" | "error"; data?: ExplanationResult }>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!repo) return;
    const controller = new AbortController();
    setState({ status: "loading" });
    explainCommit(repo.id, c.sha, controller.signal)
      .then((data) => setState({ status: "ready", data }))
      .catch(() => { if (!controller.signal.aborted) setState({ status: "error" }); });
    return () => controller.abort();
  }, [repo, c.sha, attempt]);

  const data = state.status === "ready" ? state.data : undefined;
  const ai = data ? data.mode === "ai" : llm.status === "reachable";
  const words = useMemo(() => (data ? data.text.split(/(\s+)/) : []), [data]);
  const total = useMemo(() => (data ? data.text.split(/\s+/).filter(Boolean).length : 0), [data]);
  const stream = useStream(total, `${c.sha}:${attempt}:${data?.mode ?? "pending"}`, { start: data?.mode === "ai" ? 120 : 0, per: 24 });
  const visible = data ? words.slice(0, stream.n * 2).join("") : "";
  const step = useSteps(`${c.sha}:${attempt}`, 3, 420, state.status === "loading");
  const steps = ["Reading the diff within the prompt budget", "Resolving citations against repository facts", "Writing the explanation"];
  const retry = () => setAttempt((value) => value + 1);

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <Tag tone={ai ? "brand" : "neutral"}>{ai ? <><Sparkles size={11} />AI · {llm.model}</> : <><Info size={11} />Heuristic</>}</Tag>
        <Button size="sm" variant="ghost" onClick={retry} disabled={state.status === "loading"}><RotateCw size={12} />Retry</Button>
      </div>

      {state.status === "loading" && (
        <ol className="space-y-2 py-1" aria-live="polite">
          {steps.map((t, i) => (
            <li key={t} className={cn("flex items-center gap-2.5 text-[13px] transition-colors", i <= step ? "text-ink" : "text-ink-4")}>
              <span className="grid size-4 place-items-center">{i < step ? <Check size={13} className="text-ok" strokeWidth={3} /> : i === step ? <span className="size-2 animate-pulse rounded-full bg-brand" /> : <span className="size-1.5 rounded-full bg-line-strong" />}</span>{t}
            </li>
          ))}
        </ol>
      )}

      {state.status === "error" && (
        <div className="flex items-start gap-2 rounded-control-lg border-[0.5px] border-line bg-surface px-3 py-2.5 text-[12.5px] leading-[18px] text-ink-2">
          <TriangleAlert size={14} className="mt-px shrink-0 text-err" />
          <span className="flex-1">The explanation could not be loaded. Check the server and retry.</span>
          <Button size="sm" variant="ghost" onClick={retry}><RotateCw size={12} />Retry</Button>
        </div>
      )}

      {data && (
        <>
          <div className="whitespace-pre-line text-[14px] leading-[22px] text-ink">
            {visible}
            {!stream.done && stream.n > 0 && <span className="caret" />}
          </div>

          {stream.done && (
            <>
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                {data.citations.map((cite) => (
                  <span key={cite.sha} className="inline-flex flex-wrap items-center gap-1">
                    <CiteChip type="sha" v={cite.sha} label={cite.sha.slice(0, 7)} />
                    {cite.files.slice(0, 4).map((file) => <CiteChip key={file} type="file" v={file} />)}
                    {cite.files.length > 4 && <span className="text-[11.5px] text-ink-4">+{cite.files.length - 4} files</span>}
                  </span>
                ))}
              </div>

              <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={SPRING} className="mt-4 space-y-1.5 border-t-[0.5px] border-line pt-3 text-[12.5px] text-ink-3">
                <div className="flex items-center gap-1.5"><BadgeCheck size={14} className="text-ok" />{data.citations.length} citation{data.citations.length === 1 ? "" : "s"} verified against repository facts</div>
                {data.cached && <div className="flex items-center gap-1.5"><Info size={13} className="text-ink-4" />Served from the explanation cache</div>}
                {data.mode === "heuristic" && (
                  llm.status === "reachable"
                    ? <div className="flex items-center gap-1.5"><TriangleAlert size={13} className="text-warn" />The model answer could not be verified, so facts only are shown.</div>
                    : <div className="flex items-center gap-1.5"><Info size={13} className="text-ink-4" />No model is configured, so this shows verifiable facts only. <button onClick={() => setSettings(true)} className="text-brand underline-offset-2 hover:underline">Add a key</button></div>
                )}
              </motion.div>
            </>
          )}
        </>
      )}
    </div>
  );
}

// ───────── Inspector ─────────
function InspectorLoading() {
  return (
    <div className="space-y-4 p-5" aria-busy>
      <div className="skeleton h-6 w-28" /><div className="skeleton h-6 w-4/5" /><div className="skeleton h-4 w-1/2" />
      <div className="grid grid-cols-3 gap-2"><div className="skeleton h-14" /><div className="skeleton h-14" /><div className="skeleton h-14" /></div>
      <div className="skeleton h-4 w-full" /><div className="skeleton h-4 w-11/12" /><div className="skeleton h-4 w-3/4" />
    </div>
  );
}

export function Inspector() {
  const { sha, selectCommit, file, setFile, bySha, details, loadDetail, authors, avatars, repo } = useApp();
  const loaded = bySha[sha];
  const state = details[sha];
  const [tab, setTab] = useState<"explain" | "files">("explain");
  const { copied, copy } = useCopy();
  useEffect(() => { if (sha) loadDetail(sha); }, [sha]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (file) setTab("files"); }, [file, sha]);
  useEffect(() => { if (!file) setTab("explain"); }, [sha]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sha) return <div className="p-5 text-[13px] text-ink-3">Select a commit from the graph to inspect it.</div>;
  if (!loaded && state?.status === "error") {
    return (
      <div className="p-5 text-[13px] leading-5 text-ink-3">
        <div>{state.error}</div>
        <Button size="sm" className="mt-3" onClick={() => loadDetail(sha, true)}><RotateCw size={12} />Retry</Button>
      </div>
    );
  }
  const detail = state?.status === "ready" ? state.data : undefined;
  if (!loaded && !detail) return <InspectorLoading />;
  const c: Commit = loaded ?? {
    sha,
    parents: detail!.parents,
    lane: 0,
    branch: repo?.defaultBranch ?? "",
    author: authorKey(detail!.author.name),
    daysAgo: Math.max(0, Math.floor((Date.now() - Date.parse(detail!.date)) / 86_400_000)),
    message: detail!.subject,
    files: detail!.files.map((f) => ({ path: f.path, add: f.additions, del: f.deletions, status: f.status === "A" ? "A" : f.status === "D" ? "D" : "M" })),
    isMerge: detail!.isMerge,
    stats: {
      files: detail!.files.length,
      add: detail!.files.reduce((sum, f) => sum + f.additions, 0),
      del: detail!.files.reduce((sum, f) => sum + f.deletions, 0),
    },
  };
  const files: FileChange[] = state?.status === "ready"
    ? state.data.files.map((f) => ({ path: f.path, add: f.additions, del: f.deletions, status: f.status === "A" ? "A" : f.status === "D" ? "D" : "M" }))
    : [];
  const fileCount = state?.status === "ready" ? files.length : (c.stats?.files ?? 0);
  const enriched = state?.status === "ready" ? { ...c, files } : c;
  const knownStats = c.stats !== undefined || state?.status === "ready";
  const s = stats(enriched);

  return (
    <aside className="flex h-full min-h-0 flex-col" aria-label="Commit inspector">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={sha} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.08 } }} transition={{ type: "spring", bounce: 0, duration: 0.3 }} className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 px-5 pt-5">
            <div className="flex items-center gap-2">
              <button onClick={() => copy(c.sha)} className="press inline-flex h-6 items-center gap-1.5 rounded-tag bg-hover px-2 font-mono text-[12px] text-ink-2 hover:text-ink" aria-label="Copy SHA">
                {c.sha.slice(0, 7)}{copied === c.sha ? <Check size={11} className="text-ok" /> : <Copy size={11} className="text-ink-4" />}
              </button>
              {c.isMerge && <Tag tone="info"><GitMerge size={11} />Merge</Tag>}
              <Tag tone="neutral" className="font-mono">{c.branch}</Tag>
              {c.tag && <Tag tone="warn">{c.tag}</Tag>}
            </div>
            <h2 className="mt-3 text-[19px] leading-[26px] font-semibold tracking-[-0.02em] text-balance">{c.message}</h2>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-ink-3">
              <Avatar id={c.author} src={avatars[(authors[c.author]?.name ?? c.author).toLowerCase()]} size={18} /><span className="text-ink-2">{authors[c.author]?.name ?? c.author}</span><span className="text-ink-4">·</span>{fmtDate(c.daysAgo)}
            </div>
            {c.parents.length > 0 && (
              <div className="mt-3 flex items-center gap-1.5 text-[12.5px] text-ink-3">
                <span>{c.parents.length > 1 ? "Parents" : "Parent"}</span>
                {c.parents.map((p, i) => (
                  <button key={p} onClick={() => selectCommit(p)} className="press h-5 rounded-tag border-[0.5px] border-line-strong bg-surface px-1.5 font-mono text-[11.5px] text-ink-2 hover:border-brand hover:text-brand">
                    {p.slice(0, 7)}{c.isMerge && <span className="ml-1 text-ink-4">{i === 0 ? "first parent" : "merged"}</span>}
                  </button>
                ))}
              </div>
            )}

            <div className="mt-4 grid grid-cols-3 gap-2">
              {[["Files", knownStats ? s.files : "…", "text-ink"], ["Added", knownStats ? `+${s.add}` : "…", "text-ok"], ["Removed", knownStats ? `−${s.del}` : "…", "text-err"]].map(([k, v, cl]) => (
                <div key={k as string} className="rounded-control-lg bg-hover px-3 py-2"><div className={cn("text-[17px] leading-6 font-semibold tracking-[-0.02em] tabular-nums", cl as string)}>{v}</div><div className="text-[11.5px] text-ink-3">{k}</div></div>
              ))}
            </div>
            <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-hover"><motion.span className="bg-ok" initial={{ width: 0 }} animate={{ width: `${knownStats ? (s.add / (s.add + s.del || 1)) * 100 : 0}%` }} transition={SPRING} /><span className="flex-1 bg-err" /></div>

            {c.isMerge && (
              <div className="mt-3 flex items-start gap-2 rounded-control-lg bg-info-soft px-3 py-2 text-[12.5px] leading-[18px] text-info">
                <GitMerge size={14} className="mt-px shrink-0" />
                <span>Counts and files are the <strong className="font-semibold">first-parent diff</strong> — exactly what <span className="font-mono">{c.parents[0]?.slice(0, 7)}</span> gained from this merge.</span>
              </div>
            )}
            <Segmented className="mt-4" value={tab} onChange={setTab} options={[{ v: "explain", label: <span className="inline-flex items-center gap-1.5"><Sparkles size={12} />Explain</span> }, { v: "files", label: `Files · ${fileCount}` }]} />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-24">
            {tab === "explain" ? <Explain key={c.sha} c={enriched} /> : (
              <div className="space-y-2">
                {state?.status === "error" && (
                  <div className="flex items-start gap-2 rounded-control-lg bg-hover px-3 py-2.5 text-[12.5px] leading-[18px] text-ink-2">
                    <TriangleAlert size={14} className="mt-px shrink-0 text-err" /><span className="flex-1">{state.error}</span>
                    <Button size="sm" variant="ghost" onClick={() => loadDetail(sha, true)}><RotateCw size={12} />Retry</Button>
                  </div>
                )}
                {(!state || state.status === "loading") && files.length === 0 && [0, 1, 2].map((i) => <Skeleton key={i} className="h-10 rounded-[10px]" />)}
                {files.map((f) => <FileRow key={f.path} sha={c.sha} f={f} open={file === f.path} onToggle={() => setFile(file === f.path ? null : f.path)} />)}
                {(state?.status === "ready" || files.length > 0) && <p className="px-1 pt-1 text-[12px] text-ink-4">Patches load on demand and truncate at {LIMIT} lines.</p>}
              </div>
            )}
          </div>
        </motion.div>
      </AnimatePresence>
    </aside>
  );
}
