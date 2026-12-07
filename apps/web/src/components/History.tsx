import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useDragControls, type PanInfo } from "motion/react";
import { ChevronDown, FileSearch, ListFilter, Search, Sparkles, X } from "lucide-react";
import { useApp, NO_FILTERS } from "../store";
import { AUTHORS } from "../lib/data";
import { CommitList } from "./CommitGraph";
import { Inspector } from "./Inspector";
import { Button, Kbd, Segmented, SPRING } from "./ui";

function useMedia(q: string) {
  const [m, setM] = useState(() => window.matchMedia(q).matches);
  useEffect(() => { const mm = window.matchMedia(q); const h = () => setM(mm.matches); mm.addEventListener("change", h); return () => mm.removeEventListener("change", h); }, [q]);
  return m;
}

function Select({ value, onChange, label, options }: { value: string; onChange: (v: string) => void; label: string; options: { v: string; l: string }[] }) {
  return (
    <label className="relative inline-flex">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}
        className="press h-8 appearance-none rounded-control-lg border-[0.5px] border-line-strong bg-surface pr-7 pl-2.5 text-[13px] text-ink-2 outline-none hover:bg-hover focus-visible:border-brand data-[active=true]:border-brand data-[active=true]:text-brand" data-active={!!value}>
        <option value="">{label}</option>
        {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
      </select>
      <ChevronDown size={13} className="pointer-events-none absolute top-2.5 right-2 text-ink-4" />
    </label>
  );
}

function FilterBar({ shown, total }: { shown: number; total: number }) {
  const { filters, setFilters, resetFilters, setRange, branches, authors } = useApp();
  const active = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);
  return (
    <div className="shrink-0 space-y-2 px-4 pt-4 pb-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Search size={14} className="absolute top-[9px] left-2.5 text-ink-4" />
          <input value={filters.q} onChange={(e) => setFilters({ q: e.target.value })} placeholder="Search messages, authors, files…" aria-label="Search commits"
            className="h-8 w-full rounded-control-lg border-[0.5px] border-line-strong bg-surface pr-3 pl-8 text-[13px] outline-none placeholder:text-ink-4 focus:border-brand" />
        </div>
        <Button onClick={() => setRange(true)}><Sparkles size={13} />Summarize range</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ListFilter size={14} className="text-ink-4" />
        <Select value={filters.branch} onChange={(v) => setFilters({ branch: v })} label="Branch" options={branches.map((b) => ({ v: b, l: b }))} />
        <Select value={filters.author} onChange={(v) => setFilters({ author: v })} label="Author" options={Object.entries(authors).map(([k, a]) => ({ v: k, l: a.name }))} />
        <div className="relative">
          <FileSearch size={13} className="absolute top-[9px] left-2 text-ink-4" />
          <input value={filters.path} onChange={(e) => setFilters({ path: e.target.value })} placeholder="Path, e.g. cache/" aria-label="Filter by path"
            className="h-8 w-[150px] rounded-control-lg border-[0.5px] border-line-strong bg-surface pr-2 pl-7 font-mono text-[12px] outline-none placeholder:font-sans placeholder:text-ink-4 focus:border-brand" />
        </div>
        <Segmented value={filters.range} onChange={(v) => setFilters({ range: v })} options={[{ v: "all", label: "All time" }, { v: "30", label: "30d" }, { v: "7", label: "7d" }]} />
        <AnimatePresence>
          {active && (
            <motion.button initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={SPRING} onClick={resetFilters}
              className="press inline-flex h-8 items-center gap-1 rounded-control-lg px-2 text-[13px] text-ink-3 hover:bg-hover hover:text-ink"><X size={13} />Clear</motion.button>
          )}
        </AnimatePresence>
        <span className="ml-auto flex items-center gap-2 text-[12.5px] text-ink-3" aria-live="polite">
          <span className="tabular-nums">{shown} of {total} commits</span>
          <span className="hidden items-center gap-1 xl:flex"><Kbd>j</Kbd><Kbd>k</Kbd>navigate</span>
        </span>
      </div>
    </div>
  );
}

function Sheet({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const controls = useDragControls();
  const end = (_: unknown, i: PanInfo) => {
    // Project where the flick would come to rest (Apple's deceleration projection, rate 0.998).
    const projected = i.offset.y + (i.velocity.y / 1000) * 0.998 / (1 - 0.998);
    if (projected > 220) onClose();
  };
  return (
    <>
      <motion.div className="fixed inset-0 z-40 bg-black/30" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} />
      <motion.div drag="y" dragControls={controls} dragListener={false} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: 0.04, bottom: 0.8 }} onDragEnd={end}
        initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }} transition={{ type: "spring", bounce: 0.1, duration: 0.45 }}
        className="material-thick shadow-pop fixed inset-x-0 bottom-0 z-50 flex h-[82vh] flex-col rounded-t-[20px] border-t-[0.5px] border-white/40">
        <div className="flex h-7 shrink-0 cursor-grab touch-none justify-center pt-2.5 active:cursor-grabbing" onPointerDown={(e) => controls.start(e)}><span className="h-1 w-9 rounded-full bg-line-strong" /></div>
        <div className="min-h-0 flex-1">{children}</div>
      </motion.div>
    </>
  );
}

export default function History() {
  const { filters, sha, commits, authors, graph } = useApp();
  const [first, setFirst] = useState(false);
  const [sheet, setSheet] = useState(false);
  const wide = useMedia("(min-width: 1024px)");
  const loading = graph === "loading";

  useEffect(() => {
    if (graph !== "ready") return;
    setFirst(true);
    const t = setTimeout(() => setFirst(false), 1200);
    return () => clearTimeout(t);
  }, [graph]);

  const list = useMemo(() => {
    const q = filters.q.toLowerCase().trim();
    return commits.filter((c) =>
      (!filters.branch || c.branch === filters.branch) &&
      (!filters.author || c.author === filters.author) &&
      (!filters.path || c.files.some((f) => f.path.toLowerCase().includes(filters.path.toLowerCase()))) &&
      (filters.range === "all" || c.daysAgo <= Number(filters.range)) &&
      (!q || `${c.message} ${c.sha} ${(authors[c.author]?.name ?? c.author)} ${c.files.map((f) => f.path).join(" ")}`.toLowerCase().includes(q)));
  }, [filters, commits, authors]);

  useEffect(() => { if (!wide) setSheet(true); }, [sha]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!wide) setSheet(false); }, [wide]);

  return (
    <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_470px]">
      <section className="flex min-h-0 flex-col" aria-label="Commit history">
        <FilterBar shown={list.length} total={commits.length} />
        <div className="min-h-0 flex-1 overflow-y-auto"><CommitList commits={list} loading={loading} firstPaint={first} /></div>
      </section>
      {wide ? (
        <div className="min-h-0 border-l-[0.5px] border-line bg-surface">{loading ? <InspectorSkeleton /> : <Inspector />}</div>
      ) : (
        <AnimatePresence>{sheet && <Sheet onClose={() => setSheet(false)}><Inspector /></Sheet>}</AnimatePresence>
      )}
    </div>
  );
}

function InspectorSkeleton() {
  return (
    <div className="space-y-4 p-5" aria-busy>
      <div className="skeleton h-6 w-28" /><div className="skeleton h-6 w-4/5" /><div className="skeleton h-4 w-1/2" />
      <div className="grid grid-cols-3 gap-2"><div className="skeleton h-14" /><div className="skeleton h-14" /><div className="skeleton h-14" /></div>
      <div className="skeleton h-4 w-full" /><div className="skeleton h-4 w-11/12" /><div className="skeleton h-4 w-3/4" />
    </div>
  );
}
