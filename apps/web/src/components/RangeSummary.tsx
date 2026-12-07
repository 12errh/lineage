import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Check, ChevronDown, GitMerge, Loader2, ShieldAlert, Sparkles, X } from "lucide-react";
import { useApp } from "../store";
import { AUTHORS, COMMITS } from "../lib/data";
import { summarizeRange, type RangeSummary as RS } from "../lib/ai";
import { Avatar, Button, IconButton, SPRING, SPRING_FAST, Tag, useOutside } from "./ui";
import { CiteChip } from "./Cites";

function RefSelect({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="block min-w-0 flex-1">
      <span className="mb-1 block text-[12px] text-ink-3">{label}</span>
      <span className="relative block">
        <select value={value} onChange={(e) => onChange(e.target.value)} className="h-9 w-full appearance-none truncate rounded-control-lg border-[0.5px] border-line-strong bg-surface pr-7 pl-2.5 text-[13px] outline-none focus:border-brand">
          {COMMITS.map((c) => <option key={c.sha} value={c.sha}>{c.sha} · {c.message}</option>)}
        </select>
        <ChevronDown size={13} className="pointer-events-none absolute top-3 right-2.5 text-ink-4" />
      </span>
    </label>
  );
}

export function RangeDialog() {
  const { range, setRange } = useApp();
  const [from, setFrom] = useState("c08c6ea");
  const [to, setTo] = useState(COMMITS[0].sha);
  const [state, setState] = useState<"idle" | "running" | "done">("idle");
  const [step, setStep] = useState(0);
  const [res, setRes] = useState<RS | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, () => setRange(false), range);
  const preview = useMemo(() => summarizeRange(from, to), [from, to]);
  useEffect(() => { if (!range) { setState("idle"); setRes(null); } }, [range]);

  const run = () => {
    setState("running"); setStep(0);
    const total = preview.chunks + 1;
    let i = 0;
    const tick = () => { i++; setStep(i); if (i >= total) { setRes(preview); setState("done"); } else setTimeout(tick, 650); };
    setTimeout(tick, 650);
  };
  const stepsLabel = preview.mode === "map-reduce" ? [...Array.from({ length: preview.chunks }, (_, i) => `Summarizing chunk ${i + 1} of ${preview.chunks}`), "Reducing chunk summaries"] : ["Reading 1 pass of commit metadata and diffs", "Writing summary"];

  return (
    <AnimatePresence>
      {range && (
        <motion.div className="fixed inset-0 z-50 grid place-items-start justify-items-center overflow-y-auto bg-black/35 p-4 pt-[8vh] backdrop-blur-[2px]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.15 } }}>
          <motion.div ref={ref} role="dialog" aria-label="Range summary" initial={{ opacity: 0, scale: 0.95, y: -8, filter: "blur(10px)" }} animate={{ opacity: 1, scale: 1, y: 0, filter: "blur(0px)" }} exit={{ opacity: 0, scale: 0.97, filter: "blur(6px)", transition: { duration: 0.14 } }} transition={SPRING_FAST}
            style={{ transformOrigin: "top center" }} className="material-thick shadow-pop w-full max-w-[640px] rounded-[18px] border-t border-white/40">
            <div className="flex items-center justify-between px-5 pt-4">
              <div className="flex items-center gap-2"><span className="grid size-7 place-items-center rounded-control-lg bg-brand-soft text-brand"><Sparkles size={14} /></span><h2 className="text-[16px] font-semibold tracking-[-0.01em]">Summarize a range</h2></div>
              <IconButton label="Close" onClick={() => setRange(false)}><X size={16} /></IconButton>
            </div>
            <div className="px-5 pt-4 pb-5">
              <div className="flex items-end gap-2">
                <RefSelect label="From (exclusive)" value={from} onChange={setFrom} />
                <span className="grid h-9 place-items-center text-ink-4"><ArrowRight size={14} /></span>
                <RefSelect label="To (inclusive)" value={to} onChange={setTo} />
              </div>
              <div className="mt-3 flex items-center justify-between text-[12.5px] text-ink-3">
                <span><span className="font-mono">{from}..{to}</span> · <strong className="font-semibold text-ink">{preview.commits.length}</strong> commits · {preview.mode === "single-pass" ? "single pass (≤ 40)" : `map-reduce · ${preview.chunks} chunks`}</span>
                <Button variant="primary" onClick={run} disabled={state === "running" || preview.commits.length === 0}>
                  {state === "running" ? <><Loader2 size={13} className="animate-spin" />Summarizing</> : state === "done" ? "Run again" : "Summarize"}
                </Button>
              </div>

              {state === "idle" && preview.commits.length === 0 && (
                <div className="mt-4 rounded-control-lg bg-hover px-4 py-6 text-center text-[13px] text-ink-3">No commits in this range. The “from” commit must be an ancestor of “to”.</div>
              )}

              {state === "running" && (
                <ol className="mt-4 space-y-2 rounded-control-lg bg-hover px-4 py-3" aria-live="polite">
                  {stepsLabel.map((t, i) => (
                    <li key={t} className="flex items-center gap-2.5 text-[13px]" style={{ opacity: i <= step ? 1 : 0.4 }}>
                      {i < step ? <Check size={13} className="text-ok" strokeWidth={3} /> : i === step ? <Loader2 size={13} className="animate-spin text-brand" /> : <span className="size-1.5 rounded-full bg-line-strong" />}{t}
                    </li>
                  ))}
                </ol>
              )}

              {state === "done" && res && (
                <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={SPRING} className="mt-4 max-h-[48vh] space-y-5 overflow-y-auto pr-1">
                  <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                    <Tag tone="brand"><Sparkles size={11} />{res.mode}</Tag>
                    <Tag>{res.commits.length} commits</Tag><Tag>{res.merges.length} merges</Tag>
                    <span className="ml-1 flex -space-x-1">{res.authors.map((a) => <span key={a} className="rounded-full ring-2 ring-surface"><Avatar id={a} size={20} /></span>)}</span>
                    <span className="text-ink-3">{res.authors.map((a) => AUTHORS[a].name.split(" ")[0]).join(", ")}</span>
                  </div>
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
                  {res.merges.length > 0 && (
                    <section>
                      <h3 className="mb-2 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Merges in range</h3>
                      <ul className="space-y-1.5 text-[13px]">
                        {res.merges.map((m) => <li key={m.sha} className="flex items-center gap-2"><GitMerge size={13} className="text-info" /><CiteChip type="sha" v={m.sha} /><span className="truncate text-ink-2">{m.message}</span></li>)}
                      </ul>
                    </section>
                  )}
                  <section>
                    <h3 className="mb-2 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Most-touched files</h3>
                    <ul className="space-y-1.5">
                      {res.files.map((f) => (
                        <li key={f.path} className="flex items-center gap-3 text-[12.5px]">
                          <span className="min-w-0 flex-1 truncate font-mono">{f.path}</span>
                          <span className="h-1.5 w-24 overflow-hidden rounded-full bg-hover"><motion.span className="block h-full rounded-full bg-brand" initial={{ width: 0 }} animate={{ width: `${(f.churn / res.files[0].churn) * 100}%` }} transition={SPRING} /></span>
                          <span className="w-10 text-right font-mono text-[11.5px] text-ink-3 tabular-nums">{f.churn}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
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
