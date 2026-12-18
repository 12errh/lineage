import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Check, GitMerge, Loader2, MessageCircle, ShieldAlert, Sparkles, X } from "lucide-react";
import type { RangeSummaryResult } from "@raswar/shared";
import { useApp } from "../store";
import { ApiError, explainRange, type RangeProgress } from "../lib/api";
import { Avatar, Button, IconButton, SPRING, SPRING_FAST, Tag, useOutside, useSurfaceMotion } from "./ui";
import { CiteChip } from "./Cites";
import { Select } from "./Select";

function RefSelect({ label, value, onChange, includeOldest = false }: { label: string; value: string; onChange: (v: string) => void; includeOldest?: boolean }) {
  const { commits, branches, oldestSha } = useApp();
  const oldestMissing = includeOldest && oldestSha !== "" && !branches.includes(oldestSha) && !commits.some((c) => c.sha === oldestSha);
  const options = [
    ...(oldestMissing ? [{ value: oldestSha, label: "Oldest commit in the filtered history", meta: oldestSha.slice(0, 7), triggerLabel: `${oldestSha.slice(0, 7)} · Oldest commit in the filtered history`, group: "History" }] : []),
    ...branches.map((branch) => ({ value: branch, label: branch, group: "Branches" })),
    ...commits.map((c) => ({
      value: c.sha,
      label: c.message,
      meta: c.sha.slice(0, 7),
      triggerLabel: `${c.sha.slice(0, 7)} · ${c.message}`,
      group: "Commits",
    })),
  ];
  return (
    <div className="block min-w-0 flex-1">
      <span className="mb-1 block text-[12px] text-ink-3">{label}</span>
      <Select label={label} value={value} onChange={onChange} options={options} />
    </div>
  );
}

function progressLabel(progress: RangeProgress): string {
  switch (progress.stage) {
    case "facts":
      return progress.commits ? `Reading ${progress.commits} commits in range` : "Resolving the commits in range";
    case "chunk":
      return `Summarizing chunk ${progress.index ?? 1} of ${progress.total ?? 1}`;
    case "reduce":
      return "Reducing chunk summaries";
    case "verify":
      return "Verifying citations";
    case "writing":
      return "Writing summary";
    default:
      return progress.stage;
  }
}

export function RangeDialog() {
  const { range, setRange, repo, commits, authors, avatars, setChat, setScopeKind, setRangeScope } = useApp();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [state, setState] = useState<"idle" | "running" | "done" | "error">("idle");
  const [progress, setProgress] = useState<RangeProgress[]>([]);
  const [res, setRes] = useState<RangeSummaryResult | null>(null);
  const [error, setError] = useState<{ message: string; hint: string } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const surfaceMotion = useSurfaceMotion(ref);
  const abort = useRef<AbortController | null>(null);
  const close = () => { abort.current?.abort(); setRange(false); };
  useOutside(ref, close, range);

  useEffect(() => {
    if (!range) {
      abort.current?.abort();
      setState("idle");
      setRes(null);
      setError(null);
      setProgress([]);
      return;
    }
    setFrom(commits.at(-1)?.sha ?? "");
    setTo(commits[0]?.sha ?? "");
    setState("idle");
    setRes(null);
    setError(null);
    setProgress([]);
  }, [range]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async () => {
    if (!repo || !from || !to) return;
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setState("running");
    setProgress([]);
    setRes(null);
    setError(null);
    try {
      const result = await explainRange(repo.id, from, to, (event) => setProgress((prev) => [...prev, event]), controller.signal);
      if (controller.signal.aborted) return;
      setRes(result);
      setState("done");
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError({ message: cause instanceof Error ? cause.message : "The summary failed.", hint: cause instanceof ApiError ? cause.hint : "" });
      setState("error");
    }
  };

  const askAboutRange = () => {
    if (!res) return;
    setRangeScope({ from: res.from, to: res.to });
    setScopeKind("range");
    close();
    setChat(true);
  };

  const authorKey = (email: string) => Object.entries(authors).find(([, a]) => a.email === email)?.[0] ?? email
  const busy = state === "running"

  return (
    <AnimatePresence>
      {range && (
        <motion.div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }}>
          <motion.div ref={ref} role="dialog" aria-label="Range summary" initial={{ opacity: 0, scale: 0.96, y: -6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.985, y: -4, transition: { duration: 0.12, ease: "easeOut" } }} transition={SPRING_FAST}
            {...surfaceMotion}
            style={{ transformOrigin: "center" }} className="material-thick shadow-pop max-h-[calc(100dvh-2rem)] w-full max-w-[640px] overflow-y-auto rounded-[18px] border-t border-white/40">
            <div className="flex items-center justify-between px-5 pt-4">
              <div className="flex items-center gap-2"><span className="grid size-7 place-items-center rounded-control-lg bg-brand-soft text-brand"><Sparkles size={14} /></span><h2 className="text-[16px] font-semibold tracking-[-0.01em]">Summarize a range</h2></div>
              <IconButton label="Close" onClick={close}><X size={16} /></IconButton>
            </div>
            <div className="px-5 pt-4 pb-5">
              <div className="flex items-end gap-2">
                <RefSelect label="From (exclusive)" value={from} onChange={setFrom} includeOldest />
                <span className="grid h-9 place-items-center text-ink-4"><ArrowRight size={14} /></span>
                <RefSelect label="To (inclusive)" value={to} onChange={setTo} />
              </div>
              <div className="mt-3 flex items-center justify-between gap-3 text-[12.5px] text-ink-3">
                <span className="truncate"><span className="font-mono">{from.slice(0, 7)}..{to.slice(0, 7)}</span> · runs locally on the commits between them</span>
                <Button variant="primary" onClick={() => void run()} disabled={busy || !from || !to}>
                  {busy ? <><Loader2 size={13} className="animate-spin" />Summarizing</> : state === "done" ? "Run again" : "Summarize"}
                </Button>
              </div>

              {state === "idle" && (
                <div className="mt-4 rounded-control-lg bg-hover px-4 py-6 text-center text-[13px] text-ink-3">Pick two revisions. The “from” commit is excluded and must be an ancestor of “to”.</div>
              )}

              {state === "running" && (
                <ol className="mt-4 space-y-2 rounded-control-lg bg-hover px-4 py-3" aria-live="polite">
                  {progress.map((event, i) => (
                    <li key={`${event.stage}-${i}`} className="flex items-center gap-2.5 text-[13px]" style={{ opacity: i === progress.length - 1 ? 1 : 0.55 }}>
                      {i < progress.length - 1 ? <Check size={13} className="text-ok" strokeWidth={3} /> : <Loader2 size={13} className="animate-spin text-brand" />}{progressLabel(event)}
                    </li>
                  ))}
                  {progress.length === 0 && <li className="flex items-center gap-2.5 text-[13px]"><Loader2 size={13} className="animate-spin text-brand" />Resolving the commits in range</li>}
                </ol>
              )}

              {state === "error" && error && (
                <div role="alert" className="mt-4 flex gap-2.5 rounded-control-lg bg-warn-soft px-3.5 py-3 text-[13px] leading-5"><ShieldAlert size={15} className="mt-0.5 shrink-0 text-warn" /><div><div className="mb-0.5 font-semibold text-warn">Could not summarize</div>{error.message}{error.hint && <div className="mt-0.5 text-ink-3">{error.hint}</div>}</div></div>
              )}

              {state === "done" && res && (
                <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={SPRING} className="mt-4 max-h-[48vh] space-y-5 overflow-y-auto pr-1">
                  <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                    <Tag tone="brand"><Sparkles size={11} />{res.mode === "single-pass" ? "single pass" : res.aiMode === "ai" ? `map-reduce · ${res.chunks} chunks` : "map-reduce"}</Tag>
                    <Tag>{res.aiMode === "ai" ? "AI" : "heuristic"}</Tag>
                    <Tag>{res.count} commits</Tag><Tag>{res.mergeCount} merges</Tag>
                    <span className="ml-1 flex -space-x-1">{res.authors.slice(0, 4).map((a) => <span key={a.email} className="rounded-full ring-2 ring-surface"><Avatar id={authorKey(a.email)} src={avatars[a.email.toLowerCase()]} size={20} /></span>)}</span>
                    <span className="text-ink-3">{res.authors.slice(0, 3).map((a) => a.name.split(" ")[0]).join(", ")}</span>
                    <Button onClick={askAboutRange} className="ml-auto"><MessageCircle size={13} />Ask about this range</Button>
                  </div>
                  <section>
                    <h3 className="mb-2 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Summary</h3>
                    <p className="text-[13px] leading-5 text-ink-2">{res.text}</p>
                  </section>
                  <section>
                    <h3 className="mb-2 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Themes</h3>
                    <ul className="space-y-2">
                      {res.themes.map((t, i) => (
                        <motion.li key={t.title} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ ...SPRING, delay: i * 0.05 }} className="flex items-start gap-3">
                          <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-hover text-[12px] font-semibold tabular-nums">{t.count}</span>
                          <div><div className="text-[14px] font-semibold">{t.title}</div><div className="text-[13px] leading-[19px] text-ink-3">{t.detail}</div></div>
                        </motion.li>
                      ))}
                    </ul>
                  </section>
                  {res.mergeCount > 0 && (
                    <section>
                      <h3 className="mb-2 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Merges in range</h3>
                      <ul className="space-y-1.5 text-[13px]">
                        {res.merges.map((m) => <li key={m.sha} className="flex items-center gap-2"><GitMerge size={13} className="text-info" /><CiteChip type="sha" v={m.sha} /><span className="truncate text-ink-2">{m.subject}</span></li>)}
                      </ul>
                      {res.mergeCount > res.merges.length && <p className="mt-2 text-[12px] text-ink-4">Showing the first {res.merges.length} of {res.mergeCount} merge commits.</p>}
                    </section>
                  )}
                  {res.files.length > 0 && (
                    <section>
                      <h3 className="mb-2 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Most-touched files</h3>
                      <ul className="space-y-1.5">
                        {res.files.map((f) => (
                          <li key={f.path} className="flex items-center gap-3 text-[12.5px]">
                            <span className="min-w-0 flex-1 truncate font-mono">{f.path}</span>
                            <span className="h-1.5 w-24 overflow-hidden rounded-full bg-hover"><motion.span className="block h-full w-full origin-left rounded-full bg-brand" initial={{ scaleX: 0 }} animate={{ scaleX: f.churn / res.files[0]!.churn }} transition={SPRING} /></span>
                            <span className="w-10 text-right font-mono text-[11.5px] text-ink-3 tabular-nums">{f.churn}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                  <div className="flex gap-2.5 rounded-control-lg bg-warn-soft px-3.5 py-3 text-[13px] leading-5"><ShieldAlert size={15} className="mt-0.5 shrink-0 text-warn" /><div><div className="mb-0.5 text-[11px] font-semibold tracking-[0.04em] text-warn uppercase">Risk</div>{res.risk}</div></div>
                </motion.div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
