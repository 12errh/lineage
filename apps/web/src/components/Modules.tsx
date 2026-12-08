import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronRight, CircleOff, FileCode2, Flame, Hand, Maximize2, Minus, Package, Plus, RefreshCcw, ShieldCheck, Sparkles, TriangleAlert } from "lucide-react";
import { useApp } from "../store";
import type { ModuleEdge, ModulePurpose } from "@raswar/shared";
import { getModulePurpose } from "../lib/api";
import { blastRadius, dependedOnBy, dependsOn, isCycleEdge, layoutModules } from "../lib/graph";
import { Segmented, Skeleton, SPRING, Tag } from "./ui";
import { cn } from "../utils/cn";

const NW = 150, NH = 58, GX = 186, GY = 124, PAD = 70;

export default function Modules() {
  const { mod, selectModule, modules: data, modulesState, modulesError, loadModules } = useApp();
  const modules = data?.modules ?? [];
  const edges = data?.edges ?? [];
  const [blast, setBlast] = useState<"on" | "off">("on");
  const [hover, setHover] = useState<{ e: ModuleEdge; x: number; y: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const [zoom, setZoom] = useState(1);
  const [viewKey, setViewKey] = useState(0);
  useEffect(() => { if (modulesState === "idle") loadModules(); }, [modulesState, loadModules]);
  const loading = modulesState === "idle" || modulesState === "loading";

  const L = useMemo(() => layoutModules(modules, edges), [modules, edges]);
  const byLayer = useMemo(() => {
    const m: Record<number, number> = {};
    L.nodes.forEach((n) => (m[n.layer] = (m[n.layer] ?? 0) + 1));
    return m;
  }, [L]);
  const W = Math.max(...Object.values(byLayer)) * GX + PAD * 2;
  const H = (L.layers - 1) * GY + NH + PAD * 2;
  const pos = useMemo(() => Object.fromEntries(L.nodes.map((n) => {
    const cnt = byLayer[n.layer];
    return [n.id, { x: W / 2 + (n.order - (cnt - 1) / 2) * GX, y: PAD + NH / 2 + n.layer * GY }];
  })), [L, byLayer, W]);
  const cycleEdges = useMemo(() => edges.filter((e) => isCycleEdge(edges, e)), [edges]);
  const cyc = useMemo(() => new Set(cycleEdges.flatMap((e) => [e.from, e.to])), [cycleEdges]);
  const blastSet = useMemo(() => (mod ? new Map(blastRadius(edges, mod).map((b) => [b.id, b.depth])) : new Map<string, number>()), [edges, mod]);

  const MIN_ZOOM = 0.12, MAX_ZOOM = 2.5;
  const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
  const fitZoom = () => {
    const el = wrap.current;
    if (!el) return 1;
    return clampZoom(Math.min((el.clientWidth - 96) / W, (el.clientHeight - 96) / H, 1.5));
  };
  const resetView = () => { setZoom(1); setViewKey((k) => k + 1); };
  const fitView = () => { setZoom(fitZoom()); setViewKey((k) => k + 1); };

  useEffect(() => {
    const el = wrap.current;
    if (!el || loading || modules.length === 0) return;
    setZoom(fitZoom());
  }, [modules, loading, W, H]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (!loading && modules.length > 0) setZoom(fitZoom());
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [loading, modules.length, W, H]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      setZoom((z) => clampZoom(z * (event.deltaY < 0 ? 1.12 : 1 / 1.12)));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [loading, modules.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const path = (e: ModuleEdge) => {
    const a = pos[e.from], b = pos[e.to];
    if (L.back.has(`${e.from}>${e.to}`) || b.y <= a.y) {
      const dx = NW / 2 + 54;
      const sgn = a.x >= W / 2 ? 1 : -1;
      return `M${a.x + sgn * NW / 2} ${a.y}C${a.x + sgn * dx} ${a.y} ${b.x + sgn * dx} ${b.y} ${b.x + sgn * (NW / 2 + 2)} ${b.y}`;
    }
    const y1 = a.y + NH / 2, y2 = b.y - NH / 2 - 2, m = (y2 - y1) / 2;
    return `M${a.x} ${y1}C${a.x} ${y1 + m} ${b.x} ${y2 - m} ${b.x} ${y2}`;
  };
  const state = (e: ModuleEdge) => {
    if (hover?.e === e) return "hover";
    if (!mod) return "idle";
    if (e.from === mod) return "out";
    if (e.to === mod) return "in";
    return "dim";
  };
  const stroke = { idle: "var(--line-strong)", hover: "var(--brand)", out: "#00818f", in: "#1656c6", dim: "var(--line)", cycle: "var(--warn)" } as const;

  return (
    <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_400px]">
      <section ref={wrap} className="relative min-h-[420px] overflow-hidden" aria-label="Module dependency graph"
        style={{ backgroundImage: "radial-gradient(var(--line-strong) 0.8px, transparent 0.8px)", backgroundSize: "22px 22px" }}>
        <div className="material shadow-card absolute top-4 left-4 z-10 flex flex-wrap items-center gap-3 rounded-[12px] border-[0.5px] border-line px-3 py-2 text-[12.5px]">
          <Segmented value={blast} onChange={setBlast} options={[{ v: "on", label: <span className="inline-flex items-center gap-1"><Flame size={12} />Blast radius</span> }, { v: "off", label: "Off" }]} />
          <span className="hidden items-center gap-3 text-ink-3 sm:flex">
            <span className="flex items-center gap-1.5"><i className="h-0.5 w-4 rounded bg-[#00818f]" />depends on</span>
            <span className="flex items-center gap-1.5"><i className="h-0.5 w-4 rounded bg-[#1656c6]" />depended on by</span>
            <span className="flex items-center gap-1.5"><i className="h-0 w-4 border-t-2 border-dashed border-warn" />cycle</span>
          </span>
          <span data-testid="graph-summary" className={cn("flex items-center gap-1.5 border-line pl-3 sm:border-l", cycleEdges.length ? "text-warn" : "text-ok")} title="Dependency and cycle check computed from import statements">
            {cycleEdges.length ? <RefreshCcw size={12} /> : <ShieldCheck size={12} />}
            {modules.length} modules · {edges.length} import{edges.length === 1 ? "" : "s"} · {cycleEdges.length ? `${cycleEdges.length} cycle edge${cycleEdges.length === 1 ? "" : "s"}` : "no cycles"}
          </span>
        </div>
        <div className="material pointer-events-none absolute bottom-4 left-4 z-10 flex items-center gap-1.5 rounded-full border-[0.5px] border-line px-3 py-1.5 text-[12px] text-ink-3"><Hand size={12} />Scroll to zoom · drag to pan · click a module</div>
        <div className="material shadow-card absolute right-4 bottom-4 z-10 flex items-center rounded-full border-[0.5px] border-line p-0.5 text-ink-2" role="group" aria-label="Zoom controls">
          <button onClick={() => setZoom((z) => clampZoom(z / 1.2))} aria-label="Zoom out" className="press grid size-7 place-items-center rounded-full hover:bg-hover"><Minus size={13} /></button>
          <button onClick={resetView} aria-label="Reset view" title="Reset to 100%" className="press min-w-12 rounded-full px-1 py-1 font-mono text-[11.5px] tabular-nums hover:bg-hover">{Math.round(zoom * 100)}%</button>
          <button onClick={() => setZoom((z) => clampZoom(z * 1.2))} aria-label="Zoom in" className="press grid size-7 place-items-center rounded-full hover:bg-hover"><Plus size={13} /></button>
          <span className="mx-0.5 h-3.5 w-px bg-line-strong" />
          <button onClick={fitView} aria-label="Fit to view" title="Fit graph to view" className="press grid size-7 place-items-center rounded-full hover:bg-hover"><Maximize2 size={12} /></button>
        </div>

        {modulesState === "error" ? (
          <div className="grid h-full place-items-center px-6 text-center">
            <div className="max-w-sm"><p className="text-[13px] leading-5 text-ink-3">{modulesError}</p><button onClick={loadModules} className="press mt-3 rounded-control-lg border-[0.5px] border-line-strong px-3 py-1.5 text-[12.5px] font-semibold hover:bg-hover">Retry</button></div>
          </div>
        ) : loading ? (
          <div className="grid h-full place-items-center"><div className="grid grid-cols-3 gap-8">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-14 w-36 rounded-[12px]" />)}</div></div>
        ) : modules.length === 0 ? (
          <div className="grid h-full place-items-center px-6 text-center"><p className="max-w-sm text-[13px] leading-5 text-ink-3">No supported source files were found. Lineage maps TypeScript, JavaScript, Python and Java today.</p></div>
        ) : (
          <div className="absolute inset-0 overflow-hidden">
          <div className="absolute top-1/2 left-1/2" style={{ transform: `translate(-50%, -50%) scale(${zoom})` }}>
          <motion.div key={viewKey} drag dragElastic={0.12} dragMomentum dragTransition={{ power: 0.25, timeConstant: 260 }} dragConstraints={{ left: -Math.max(240, W / 2), right: Math.max(240, W / 2), top: -Math.max(160, H / 2), bottom: Math.max(160, H / 2) }}
            onDragStart={() => { dragging.current = true; setHover(null); }} onDragEnd={() => setTimeout(() => (dragging.current = false), 0)}
            className="relative cursor-grab active:cursor-grabbing" style={{ width: W, height: H }} onClick={() => !dragging.current && selectModule(null)}>
            <svg className="absolute inset-0" width={W} height={H} fill="none">
              <defs>
                {(["out", "in", "idle", "dim", "hover", "cycle"] as const).map((k) => (
                  <marker key={k} id={`ar-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto">
                    <path d="M1.6 1.6 L8.9 5 L1.6 8.4 Z" fill={stroke[k]} stroke={stroke[k]} strokeWidth="0.6" strokeLinejoin="round" />
                  </marker>
                ))}
              </defs>
              {edges.map((e, i) => {
                const st = state(e);
                const cycle = isCycleEdge(edges, e);
                const d = path(e);
                const arrow = cycle && st === "idle" ? "cycle" : st;
                return (
                  <g key={`${e.from}>${e.to}`}>
                    <motion.path d={d} stroke={cycle && st === "idle" ? "var(--warn)" : stroke[st]} strokeWidth={st === "idle" || st === "dim" ? 1.5 : 2.25} strokeDasharray={cycle ? "5 4" : undefined} markerEnd={`url(#ar-${arrow})`}
                      initial={{ pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: st === "dim" ? 0.35 : 1 }} transition={{ duration: 0.6, delay: 0.2 + i * 0.03, ease: [0.4, 0, 0.2, 1] }} />
                    <path d={d} stroke="transparent" strokeWidth={16} style={{ cursor: "help" }}
                      aria-label={`${e.from} imports ${e.to}, ${e.evidence.length} evidence item${e.evidence.length === 1 ? "" : "s"}`}
                      onMouseMove={(ev) => { const r = wrap.current!.getBoundingClientRect(); setHover({ e, x: ev.clientX - r.left, y: ev.clientY - r.top }); }}
                      onMouseLeave={() => setHover(null)} onClick={(ev) => ev.stopPropagation()} />
                  </g>
                );
              })}
            </svg>
            {L.nodes.map((n) => {
              const m = modules.find((x) => x.id === n.id)!;
              const p = pos[n.id];
              const sel = mod === n.id;
              const depth = blast === "on" ? blastSet.get(n.id) : undefined;
              const connected = !mod || sel || edges.some((e) => (e.from === mod && e.to === n.id) || (e.to === mod && e.from === n.id));
              const dim = mod && !connected && depth === undefined;
              return (
                <motion.button key={n.id} initial={{ opacity: 0, scale: 0.85, y: 8 }} animate={{ opacity: dim ? 0.4 : 1, scale: 1, y: 0 }} transition={{ ...SPRING, delay: n.layer * 0.07 + n.order * 0.03 }}
                  whileHover={{ y: -2 }} whileTap={{ scale: 0.97 }} onClick={(ev) => { ev.stopPropagation(); if (!dragging.current) selectModule(sel ? null : n.id); }}
                  aria-pressed={sel} aria-label={`${m.label} module`} style={{ left: p.x - NW / 2, top: p.y - NH / 2, width: NW, height: NH }}
                  className={cn("absolute flex flex-col justify-center rounded-[12px] border-[0.5px] bg-surface px-3.5 text-left shadow-card transition-[border-color,box-shadow] duration-150 hover:border-ink-4",
                    sel ? "border-brand shadow-[0_0_0_3px_color-mix(in_oklab,var(--brand)_22%,transparent)]" : depth !== undefined ? "border-warn shadow-[0_0_0_3px_var(--warn-soft)]" : "border-line-strong")}>
                  <span className="flex items-center gap-1.5 text-[14px] font-semibold tracking-[-0.01em]">{m.label}{cyc.has(n.id) && <RefreshCcw size={11} className="text-warn" aria-label="in a dependency cycle" />}</span>
                  <span className="font-mono text-[11px] text-ink-3">{m.files.length} files · {m.loc} loc</span>
                  {depth !== undefined && <span className="absolute -top-2 -right-2 grid size-5 place-items-center rounded-full bg-warn text-[10px] font-bold text-white" style={{ background: "#d6a600" }}>{depth}</span>}
                </motion.button>
              );
            })}
          </motion.div>
          </div>
          </div>
        )}

        <AnimatePresence>
          {hover && (
            <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, transition: { duration: 0.08 } }} transition={{ duration: 0.12 }}
              className="material-thick shadow-pop pointer-events-none absolute z-20 w-[300px] rounded-[12px] border-[0.5px] border-line-strong p-3" style={{ left: Math.min(hover.x + 14, (wrap.current?.clientWidth ?? 600) - 316), top: hover.y + 14 }}>
              <div className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold">{hover.e.from}<ChevronRight size={12} className="text-ink-4" />{hover.e.to}<span className="ml-auto text-[11.5px] font-normal text-ink-3">{hover.e.evidence.length} import{hover.e.evidence.length > 1 ? "s" : ""}</span></div>
              <ul className="space-y-1.5">{hover.e.evidence.map((v) => <li key={v.file + v.line} className="font-mono text-[11.5px] leading-4"><span className="text-ink">{v.file}</span><span className="text-brand">:{v.line}</span><div className="text-ink-3">from “{v.spec}”</div></li>)}</ul>
              {isCycleEdge(edges, hover.e) && <div className="mt-2 flex items-center gap-1 text-[11.5px] text-warn"><RefreshCcw size={11} />Part of a cycle — shown once, not dropped</div>}
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      <div className="min-h-0 overflow-y-auto border-l-[0.5px] border-line bg-surface"><ModulePanel /></div>
    </div>
  );
}

function ModulePanel() {
  const { repo, mod, selectModule, modules: data } = useApp();
  const [open, setOpen] = useState<string | null>(null);
  const [purpose, setPurpose] = useState<ModulePurpose | null>(null);
  const [purposeState, setPurposeState] = useState<"idle" | "loading" | "error">("idle");
  const purposeCache = useRef(new Map<string, ModulePurpose>());
  const modules = data?.modules ?? [];
  const edges = data?.edges ?? [];
  const externals = data?.externals ?? [];
  const unsupported = data?.unsupported ?? [];
  const m = modules.find((x) => x.id === mod);
  const cycleEdges = edges.filter((e) => isCycleEdge(edges, e));

  useEffect(() => {
    if (!m || !repo) { setPurpose(null); setPurposeState("idle"); return; }
    const key = `${repo.id}:${m.id}`;
    const cached = purposeCache.current.get(key);
    if (cached) { setPurpose(cached); setPurposeState("idle"); return; }
    let cancelled = false;
    setPurpose(null);
    setPurposeState("loading");
    getModulePurpose(repo.id, m.id)
      .then((result) => {
        if (cancelled) return;
        purposeCache.current.set(key, result);
        setPurpose(result);
        setPurposeState("idle");
      })
      .catch(() => { if (!cancelled) setPurposeState("error"); });
    return () => { cancelled = true; };
  }, [repo?.id, m?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!m) {
    return (
      <div className="p-5">
        <h2 className="text-[19px] font-semibold tracking-[-0.02em]">Module map</h2>
        <p className="mt-1 text-[13px] leading-5 text-ink-3">Derived from import statements only. No model is involved in this graph.</p>
        <div className="mt-4 grid grid-cols-3 gap-2">
          {[["Modules", modules.length], ["Imports", edges.length], ["Cycle edges", cycleEdges.length]].map(([k, v]) => (
            <div key={k as string} className="rounded-control-lg bg-hover px-3 py-2"><div className="text-[17px] font-semibold tabular-nums">{v}</div><div className="text-[11.5px] text-ink-3">{k}</div></div>
          ))}
        </div>
        <div className={cn("mt-2 flex items-start gap-1.5 rounded-control-lg px-3 py-2 text-[12.5px] leading-[18px]", cycleEdges.length ? "bg-warn-soft text-warn" : "bg-ok-soft text-ok")}>
          {cycleEdges.length ? <RefreshCcw size={13} className="mt-0.5 shrink-0" /> : <ShieldCheck size={13} className="mt-0.5 shrink-0" />}
          <span>{cycleEdges.length ? `${cycleEdges.length} import edge${cycleEdges.length === 1 ? "" : "s"} close a loop; dashed amber edges mark them.` : "Cycle check found no dependency loops in this repository."}</span>
        </div>
        <h3 className="mt-6 mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase"><Package size={12} />External packages</h3>
        <div className="flex flex-wrap gap-1.5">{externals.map((x) => <Tag key={x.name} className="font-mono">{x.name}</Tag>)}</div>
        <p className="mt-2 text-[12px] text-ink-4">Externals aren't drawn as module edges.</p>
        <h3 className="mt-6 mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase"><CircleOff size={12} />Unsupported</h3>
        <div className="space-y-1.5">{unsupported.map((u) => <div key={u.lang} className="flex items-center justify-between rounded-control-lg border-[0.5px] border-line px-3 py-2 text-[13px]"><span>{u.lang}</span><span className="text-ink-3">{u.files} files not analysed</span></div>)}</div>
        <div className="mt-8 rounded-[12px] border-[0.5px] border-dashed border-line-strong px-4 py-6 text-center text-[13px] text-ink-3">Select a module to see what it depends on, what depends on it, and what breaks if you change it.</div>
      </div>
    );
  }

  const deps = dependsOn(edges, m.id), users = dependedOnBy(edges, m.id), br = blastRadius(edges, m.id);

  const EdgeList = ({ list, dir }: { list: ModuleEdge[]; dir: "out" | "in" }) => (
    <ul className="space-y-1">
      {list.map((e) => {
        const other = dir === "out" ? e.to : e.from;
        const k = `${dir}-${other}`;
        return (
          <li key={k} className="rounded-[10px] border-[0.5px] border-line">
            <div className="flex items-center">
              <button onClick={() => selectModule(other)} className="press flex h-9 min-w-0 flex-1 items-center gap-2 rounded-l-[10px] px-3 text-left text-[13px] font-semibold hover:bg-hover">{other}{isCycleEdge(edges, e) && <RefreshCcw size={11} className="text-warn" />}</button>
              <button onClick={() => setOpen(open === k ? null : k)} aria-expanded={open === k} className="press flex h-9 items-center gap-1 rounded-r-[10px] px-2.5 text-[12px] text-ink-3 hover:bg-hover">{e.evidence.length} evidence<motion.span animate={{ rotate: open === k ? 90 : 0 }}><ChevronRight size={12} /></motion.span></button>
            </div>
            <AnimatePresence initial={false}>{open === k && (
              <motion.ul initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={SPRING} className="overflow-hidden border-t-[0.5px] border-line">
                {e.evidence.map((v) => <li key={v.file + v.line} className="px-3 py-1.5 font-mono text-[11.5px] leading-4"><span>{v.file}</span><span className="text-brand">:{v.line}</span> <span className="text-ink-3">→ “{v.spec}”</span></li>)}
              </motion.ul>
            )}</AnimatePresence>
          </li>
        );
      })}
    </ul>
  );

  return (
    <motion.div key={m.id} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} transition={SPRING} className="p-5">
      <button onClick={() => selectModule(null)} className="press mb-3 text-[12.5px] text-ink-3 hover:text-ink">← All modules</button>
      <div className="flex items-center gap-2"><h2 className="text-[22px] font-semibold tracking-[-0.025em]">{m.label}</h2><Tag className="font-mono">{m.path}</Tag></div>
      <p className="mt-1.5 text-[13.5px] leading-5 text-ink-2">{m.kind} module · {m.files.length} files · {m.loc} lines. Imports are resolved from source, not guessed.</p>
      <div className="mt-4 grid grid-cols-4 gap-2">
        {[["Files", m.files.length], ["LOC", m.loc], ["Imports", deps.length], ["Used by", users.length]].map(([k, v]) => (
          <div key={k as string} className="rounded-control-lg bg-hover px-2.5 py-2"><div className="text-[16px] font-semibold tabular-nums">{v}</div><div className="text-[11px] text-ink-3">{k}</div></div>
        ))}
      </div>

      <section className="mt-5 rounded-control-lg border-[0.5px] border-line-strong bg-surface px-3.5 py-3">
        <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">
          <Sparkles size={12} className="text-brand" />Responsibility
          {purpose && <Tag className="ml-auto font-normal normal-case">{purpose.mode === "ai" ? "AI summary" : "Structural fallback"}</Tag>}
        </div>
        {purposeState === "loading" ? (
          <div className="space-y-1.5" aria-live="polite"><Skeleton className="h-3.5 w-full" /><Skeleton className="h-3.5 w-10/12" /></div>
        ) : purposeState === "error" ? (
          <p className="text-[13px] leading-5 text-ink-3">Couldn't summarize this module. The import graph still shows what it depends on.</p>
        ) : purpose ? (
          <>
            <p className="text-[13.5px] leading-5 text-ink">{purpose.purpose}</p>
            {purpose.citations.length > 0 && <p className="mt-1.5 font-mono text-[10.5px] text-ink-4">Grounded in {purpose.citations.length} file{purpose.citations.length === 1 ? "" : "s"}</p>}
          </>
        ) : (
          <p className="text-[13px] leading-5 text-ink-3">Select a module to see its responsibility.</p>
        )}
      </section>

      <section className="mt-6">
        <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase"><Flame size={12} className="text-warn" />Blast radius <span className="font-normal normal-case">· what breaks if this changes</span></h3>
        {br.length === 0 ? (
          <div className="flex items-start gap-2.5 rounded-[12px] bg-ok-soft px-3.5 py-3 text-[13px] leading-[19px] text-ok"><ShieldCheck size={16} className="mt-px shrink-0" /><span>Nothing depends on <strong className="font-semibold">{m.label}</strong>. Changes here can't ripple into other modules.</span></div>
        ) : (
          <>
            <div className="mb-2 flex items-center gap-1.5 text-[13px]"><TriangleAlert size={13} className="text-warn" /><strong className="font-semibold">{br.length}</strong> of {modules.length - 1} modules are affected, directly or transitively.</div>
            <ul className="space-y-1">
              {br.map((b) => (
                <li key={b.id}><button onClick={() => selectModule(b.id)} className="press flex h-9 w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[13px] hover:bg-hover">
                  <span className="grid size-5 place-items-center rounded-full bg-warn-soft text-[11px] font-bold text-warn">{b.depth}</span><span className="font-semibold">{b.id}</span>
                  <span className="text-[12px] text-ink-4">{b.depth === 1 ? "imports directly" : `via ${b.via}`}</span>
                  <span className="ml-auto h-1.5 rounded-full bg-warn/60" style={{ width: `${Math.max(10, 44 - b.depth * 12)}px` }} /></button></li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="mt-6"><h3 className="mb-2 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Depends on · {deps.length}</h3>{deps.length ? <EdgeList list={deps} dir="out" /> : <p className="text-[13px] text-ink-3">No internal imports — a leaf module.</p>}</section>
      <section className="mt-6"><h3 className="mb-2 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Depended on by · {users.length}</h3>{users.length ? <EdgeList list={users} dir="in" /> : <p className="text-[13px] text-ink-3">Nothing imports this module — an entry point.</p>}</section>

      <section className="mt-6">
        <h3 className="mb-2 text-[11px] font-semibold tracking-[0.05em] text-ink-3 uppercase">Files · {m.files.length}</h3>
        <ul className="space-y-0.5">
          {m.files.map((f) => (
            <li key={f} className="flex h-8 items-center gap-2 rounded-control-lg px-2"><FileCode2 size={13} className="shrink-0 text-ink-4" /><span className="truncate font-mono text-[12.5px]" title={f}>{f.slice(m.path.length + 1)}</span></li>
          ))}
        </ul>
      </section>
    </motion.div>
  );
}
