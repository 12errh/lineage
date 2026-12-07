import { useEffect, useMemo } from "react";
import { motion } from "motion/react";
import { ArrowRight, Flame, GitCompareArrows, Route } from "lucide-react";
import { useApp } from "../store";
import { Avatar, SPRING, Tag } from "./ui";

const card = (i: number) => ({ initial: { opacity: 0, y: 16 }, animate: { opacity: 1, y: 0 }, transition: { ...SPRING, delay: i * 0.07 } });

export default function Insights() {
  const {
    selectCommit, setView, selectModule,
    insights, insightsState, insightsError, loadInsights,
    modules: graph, modulesState, loadModules,
    authors, avatars,
  } = useApp();
  const modules = graph?.modules ?? [];
  const hot = insights?.hotspots ?? [];
  const pairs = insights?.cochanges ?? [];
  const path = insights?.learningPath ?? [];
  const maxChurn = hot[0]?.churn ?? 0;

  useEffect(() => { if (insightsState === "idle") loadInsights(); }, [insightsState, loadInsights]);
  useEffect(() => { if (modulesState === "idle") loadModules(); }, [modulesState, loadModules]);

  const moduleInfo = useMemo(() => new Map(modules.map((m) => [m.id, m])), [modules]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[1180px] px-5 py-8 sm:px-8">
        <h1 className="text-[28px] leading-8 font-semibold tracking-[-0.03em]">Insights</h1>
        <p className="mt-1 max-w-[560px] text-[14px] leading-5 text-ink-3">Computed from git facts and the import graph — no model, same answer every time.</p>
        {insightsState === "loading" && <p className="mt-2 text-[12.5px] text-ink-4">Computing insights…</p>}
        {insightsState === "error" && (
          <p className="mt-2 text-[12.5px] text-ink-3">Insights unavailable: {insightsError}{" "}
            <button onClick={() => loadInsights()} className="underline underline-offset-2 hover:text-ink">retry</button>
          </p>
        )}

        <div className="mt-7 grid gap-4 lg:grid-cols-5">
          <motion.section {...card(0)} className="shadow-card rounded-[16px] border-[0.5px] border-line bg-surface p-5 lg:col-span-3">
            <header className="mb-4 flex items-center gap-2"><span className="grid size-7 place-items-center rounded-control-lg bg-err-soft text-err"><Flame size={14} /></span><div><h2 className="text-[15px] leading-5 font-semibold">Hotspots</h2><p className="text-[12.5px] text-ink-3">Files ranked by churn (lines added + removed)</p></div></header>
            {hot.length === 0 ? <p className="px-2.5 py-6 text-[12.5px] text-ink-4">{insightsState === "loading" ? "Reading history…" : "No file churn in this history yet."}</p> : (
              <ol className="space-y-1">
                {hot.map((h, i) => (
                  <li key={h.path}>
                    <button onClick={() => selectCommit(h.sha, h.path)} className="row-pill press group flex w-full items-center gap-3 px-2.5 py-2 text-left">
                      <span className="w-4 text-[12px] text-ink-4 tabular-nums">{i + 1}</span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-mono text-[12.5px]">{h.path}</div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-hover"><motion.div className="h-full rounded-full" style={{ background: `color-mix(in oklab, #e03a4b ${40 + (h.churn / maxChurn) * 60}%, #d6a600)` }} initial={{ width: 0 }} animate={{ width: `${(h.churn / maxChurn) * 100}%` }} transition={{ ...SPRING, delay: 0.15 + i * 0.05 }} /></div>
                      </div>
                      <div className="hidden w-14 text-right sm:block"><div className="text-[13px] font-semibold tabular-nums">{h.churn}</div><div className="text-[11px] text-ink-4">{h.commits} commits</div></div>
                      <span className="flex -space-x-1">{h.authors.slice(0, 3).map((a) => <span key={a} className="rounded-full ring-2 ring-surface"><Avatar id={a} src={avatars[a.toLowerCase()]} size={18} /></span>)}</span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </motion.section>

          <motion.section {...card(1)} className="shadow-card rounded-[16px] border-[0.5px] border-line bg-surface p-5 lg:col-span-2">
            <header className="mb-4 flex items-center gap-2"><span className="grid size-7 place-items-center rounded-control-lg bg-info-soft text-info"><GitCompareArrows size={14} /></span><div><h2 className="text-[15px] leading-5 font-semibold">Co-change</h2><p className="text-[12.5px] text-ink-3">Edited together ≥ 3 times</p></div></header>
            {pairs.length === 0 ? <p className="text-[12.5px] leading-5 text-ink-4">{insightsState === "loading" ? "Comparing commits…" : "No file pair changed together three or more times."}</p> : (
              <ul className="space-y-3">
                {pairs.map((p) => (
                  <li key={p.a + p.b} className="rounded-[10px] border-[0.5px] border-line p-3">
                    <div className="font-mono text-[11.5px] leading-4 text-ink-2"><div className="truncate">{p.a}</div><div className="truncate text-ink-4">+ {p.b}</div></div>
                    <div className="mt-2.5 flex items-center gap-2 text-[12px] text-ink-3">
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-hover"><motion.span className="block h-full rounded-full bg-info" initial={{ width: 0 }} animate={{ width: `${p.ratio * 100}%` }} transition={SPRING} /></span>
                      <span className="tabular-nums">{Math.round(p.ratio * 100)}%</span><Tag tone="info">{p.n}×</Tag>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </motion.section>
        </div>

        <motion.section {...card(2)} className="shadow-card mt-4 rounded-[16px] border-[0.5px] border-line bg-surface p-5">
          <header className="mb-5 flex items-center gap-2"><span className="grid size-7 place-items-center rounded-control-lg bg-brand-soft text-brand"><Route size={14} /></span><div><h2 className="text-[15px] leading-5 font-semibold">Learning path</h2><p className="text-[12.5px] text-ink-3">Entry points first, leaves last. Deterministic.</p></div></header>
          {path.length === 0 ? <p className="text-[12.5px] text-ink-4">{modulesState === "loading" ? "Laying out modules…" : "No supported modules found for a reading path."}</p> : (
            <ol className="relative grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
              {path.map((p, i) => {
                const m = moduleInfo.get(p.id);
                return (
                  <li key={p.id}>
                    <button onClick={() => { setView("modules"); selectModule(p.id); }} className="row-pill press group flex w-full items-center gap-3 px-2.5 py-2.5 text-left">
                      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-hover text-[12px] font-semibold tabular-nums group-hover:bg-ink group-hover:text-bg">{i + 1}</span>
                      <div className="min-w-0 flex-1"><div className="text-[13.5px] font-semibold">{m?.label ?? p.id}</div><div className="truncate text-[12px] text-ink-3">{p.fanIn === 0 ? "Entry point" : `Imported by ${p.fanIn}`} · imports {p.fanOut} · {m?.loc ?? 0} loc{p.churn > 0 ? ` · churn ${p.churn}` : ""}</div></div>
                      <ArrowRight size={13} className="shrink-0 text-ink-4 opacity-0 transition-opacity group-hover:opacity-100" />
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </motion.section>

        <div className="mt-4 flex flex-wrap items-center gap-2 text-[12.5px] text-ink-3">
          Contributors:{Object.entries(authors).map(([k, a]) => <span key={k} className="inline-flex items-center gap-1.5 rounded-full bg-hover py-0.5 pr-2.5 pl-0.5"><Avatar id={k} src={avatars[a.name.toLowerCase()]} size={18} />{a.name}</span>)}
        </div>
      </div>
    </div>
  );
}
