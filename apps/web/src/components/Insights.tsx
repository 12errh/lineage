import { useEffect, useMemo, type ReactNode } from "react";
import { motion } from "motion/react";
import { ArrowRight, Flame, GitCompareArrows, Route } from "lucide-react";
import type { CoChangePair, Hotspot } from "@raswar/shared";
import { useApp } from "../store";
import { Avatar, SPRING } from "./ui";

const card = (i: number) => ({ initial: { opacity: 0, y: 16 }, animate: { opacity: 1, y: 0 }, transition: { ...SPRING, delay: i * 0.07 } });
const DAY = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });

function shortDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : DAY.format(date);
}

function splitPath(path: string): { name: string; dir: string } {
  const cut = path.lastIndexOf("/");
  return cut < 0 ? { name: path, dir: "" } : { name: path.slice(cut + 1), dir: path.slice(0, cut + 1) };
}

function FileName({ path, size = "md" }: { path: string; size?: "sm" | "md" }) {
  const { name, dir } = splitPath(path);
  return (
    <div className="flex min-w-0 items-baseline gap-1.5" title={path}>
      <span className={`truncate font-mono font-medium text-ink ${size === "sm" ? "text-[12px]" : "text-[13px]"}`}>{name}</span>
      {dir && <span className="truncate font-mono text-[10.5px] text-ink-4">{dir}</span>}
    </div>
  );
}

function SectionHeading({ index, icon, title, children }: { index: string; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <header className="flex items-start gap-3">
      <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-[9px] bg-hover text-ink-2" aria-hidden>{icon}</span>
      <div className="min-w-0">
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-[10.5px] tracking-[0.08em] text-ink-4">{index}</span>
          <h2 className="text-[15px] leading-5 font-semibold text-ink">{title}</h2>
        </div>
        <p className="mt-1 max-w-[720px] text-[12.5px] leading-[1.55] text-ink-3">{children}</p>
      </div>
    </header>
  );
}

function HotspotRow({ item, rank, onOpen, avatars }: { item: Hotspot; rank: number; onOpen: () => void; avatars: Record<string, string> }) {
  const added = item.additions ?? 0;
  const removed = item.deletions ?? 0;
  const total = item.churn || 1;
  return (
    <li className="border-t border-line first:border-t-0">
      <button
        onClick={onOpen}
        title={`Open the latest commit touching ${item.path}`}
        className="group grid w-full grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-3 px-5 py-3.5 text-left transition-colors hover:bg-hover/55 focus-visible:bg-hover/55 focus-visible:outline-none"
      >
        <span className="pt-1 font-mono text-[10.5px] text-ink-4 tabular-nums">{String(rank).padStart(2, "0")}</span>
        <div className="min-w-0">
          <FileName path={item.path} />
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-ink-3">
            <span>{item.commits} commit{item.commits === 1 ? "" : "s"}</span>
            {item.date && <><span className="text-ink-4">·</span><span>last change {shortDate(item.date)}</span></>}
            {item.authors.length > 0 && <>
              <span className="text-ink-4">·</span>
              <span className="flex items-center gap-1" aria-label={item.authors.join(", ")}>
                <span className="flex -space-x-1">{item.authors.slice(0, 3).map((author) => <span key={author} className="rounded-full ring-2 ring-surface"><Avatar id={author} src={avatars[author.toLowerCase()]} size={16} /></span>)}</span>
                {item.authors.length > 3 && <span className="text-[10.5px] text-ink-4">+{item.authors.length - 3}</span>}
              </span>
            </>}
          </div>
          <div className="mt-2 flex h-1.5 max-w-[480px] overflow-hidden rounded-full bg-hover" aria-hidden>
            <motion.span className="block h-full bg-ok" initial={{ width: 0 }} animate={{ width: `${Math.max(added > 0 ? 2 : 0, (added / total) * 100)}%` }} transition={{ ...SPRING, delay: 0.1 + rank * 0.03 }} />
            <motion.span className="block h-full bg-err" initial={{ width: 0 }} animate={{ width: `${Math.max(removed > 0 ? 2 : 0, (removed / total) * 100)}%` }} transition={{ ...SPRING, delay: 0.1 + rank * 0.03 }} />
          </div>
        </div>
        <div className="min-w-[72px] text-right">
          <div className="text-[15px] leading-5 font-semibold tabular-nums">{item.churn.toLocaleString()}</div>
          <div className="mt-0.5 text-[10px] uppercase tracking-[0.07em] text-ink-4">lines moved</div>
          <div className="mt-1 font-mono text-[10.5px] tabular-nums"><span className="text-ok">+{added.toLocaleString()}</span> <span className="text-err">−{removed.toLocaleString()}</span></div>
        </div>
      </button>
    </li>
  );
}

function PairCard({ pair, onOpen, index }: { pair: CoChangePair; onOpen: () => void; index: number }) {
  return (
    <motion.li {...card(index)}>
      <button
        onClick={onOpen}
        title={`Open the commit that last changed both ${pair.a} and ${pair.b}`}
        className="group flex h-full w-full flex-col rounded-[12px] border-[0.5px] border-line bg-surface p-3.5 text-left transition-colors hover:border-brand-line hover:bg-brand-soft/25 focus-visible:border-brand-line focus-visible:outline-none"
      >
        <div className="flex w-full items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1.5">
            <FileName path={pair.a} size="sm" />
            <div className="flex items-center gap-1.5 pl-0.5 text-[10px] font-medium uppercase tracking-[0.08em] text-ink-4"><span className="h-px w-3 bg-line-strong" />changed together</div>
            <FileName path={pair.b} size="sm" />
          </div>
          <ArrowRight size={13} className="mt-0.5 shrink-0 text-ink-4 opacity-0 transition-opacity group-hover:opacity-100" />
        </div>
        <div className="mt-auto w-full pt-3">
          <div className="flex items-baseline justify-between gap-2 text-[11.5px]">
            <span className="font-medium text-ink-2">{pair.n} shared commit{pair.n === 1 ? "" : "s"}</span>
            <span className="text-ink-3">{Math.round(pair.ratio * 100)}% together</span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-hover">
            <motion.span className="block h-full rounded-full bg-info" initial={{ width: 0 }} animate={{ width: `${Math.min(100, pair.ratio * 100)}%` }} transition={{ ...SPRING, delay: 0.18 + index * 0.04 }} />
          </div>
          <p className="mt-1.5 font-mono text-[10px] text-ink-4">{pair.aEdits ?? pair.n}× / {pair.bEdits ?? pair.n}× file edits</p>
        </div>
      </button>
    </motion.li>
  );
}

function PathButton({ rank, label, path, detail, onOpen }: { rank: number; label: string; path: string; detail: string; onOpen: () => void }) {
  return (
    <li>
      <button onClick={onOpen} className="group row-pill press flex w-full items-start gap-2.5 px-2 py-2.5 text-left">
        <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-hover font-mono text-[10.5px] font-semibold text-ink-2 tabular-nums group-hover:bg-ink group-hover:text-bg">{String(rank).padStart(2, "0")}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold text-ink">{label}</div>
          <div className="truncate font-mono text-[10.5px] text-ink-4">{path}</div>
          <div className="mt-0.5 text-[11px] leading-4 text-ink-3">{detail}</div>
        </div>
        <ArrowRight size={13} className="mt-1.5 shrink-0 text-ink-4 opacity-0 transition-opacity group-hover:opacity-100" />
      </button>
    </li>
  );
}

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

  useEffect(() => { if (insightsState === "idle") loadInsights(); }, [insightsState, loadInsights]);
  useEffect(() => { if (modulesState === "idle") loadModules(); }, [modulesState, loadModules]);

  const moduleInfo = useMemo(() => new Map(modules.map((m) => [m.id, m])), [modules]);
  const stages = useMemo(() => {
    if (path.length === 0) return [];
    const depths = [...new Set(path.map((step) => step.depth))].sort((a, b) => a - b);
    const first = depths[0] ?? 0;
    const second = depths[1];
    const rank = new Map(path.map((step, i) => [step.id, i + 1]));
    const groups = [
      { title: "Start here", note: "Nothing inside the repo imports these. Safe places to begin.", items: path.filter((step) => step.depth === first) },
      { title: "Follow the imports", note: "The direct dependencies of those doorways.", items: second === undefined ? [] : path.filter((step) => step.depth === second) },
      { title: "Go deeper", note: "The rest of the import chain, in reading order.", items: second === undefined ? [] : path.filter((step) => step.depth > second) },
    ];
    return groups.filter((group) => group.items.length > 0).map((group) => ({ ...group, items: group.items.map((step) => ({ step, rank: rank.get(step.id) ?? 0 })) }));
  }, [path]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-[1180px] px-5 py-8 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-6 border-b-[0.5px] border-line pb-6">
          <div>
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.15em] text-brand">Repository intelligence</div>
            <h1 className="mt-2 text-[30px] leading-[1.1] font-semibold tracking-[-0.035em]">The shape of the work</h1>
            <p className="mt-2 max-w-[570px] text-[13.5px] leading-[1.55] text-ink-3">Three deterministic views of the same history: where change concentrates, what moves together, and where a newcomer should start. Open any row for its evidence.</p>
          </div>
          <dl className="grid min-w-[290px] grid-cols-3 overflow-hidden rounded-[12px] border-[0.5px] border-line bg-line" aria-label="Insights summary">
            {[["Hot files", hot.length], ["Change pairs", pairs.length], ["Reading steps", path.length]].map(([label, value]) => (
              <div key={label} className="bg-surface px-3 py-3">
                <dt className="text-[10px] font-medium uppercase tracking-[0.06em] text-ink-4">{label}</dt>
                <dd className="mt-1 text-[20px] leading-6 font-semibold tabular-nums">{insights ? value : "—"}</dd>
              </div>
            ))}
          </dl>
        </div>

        {(insightsState === "loading" || insightsError) && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-ink-3" role="status">
            {insightsState === "loading" && <><span className="size-1.5 animate-pulse rounded-full bg-brand" />Computing insights locally…</>}
            {insightsError && <>Insights unavailable: {insightsError}{" "}<button onClick={() => loadInsights()} className="underline underline-offset-2 hover:text-ink">retry</button></>}
          </div>
        )}

        <motion.section {...card(0)} className="shadow-card mt-5 overflow-hidden rounded-[16px] border-[0.5px] border-line bg-surface">
          <div className="p-5 pb-4">
            <SectionHeading index="01" icon={<Flame size={15} />} title="Where change concentrates">
              Files with the most added and removed lines. High churn is not a warning — it marks the code this team touches most. The bar shows added versus removed lines.
            </SectionHeading>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 pl-11 text-[10.5px] text-ink-4">
              <span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-ok" />added</span>
              <span className="flex items-center gap-1.5"><span className="size-1.5 rounded-full bg-err" />removed</span>
              <span className="ml-auto">Ranked by total lines moved · merges and lockfiles excluded</span>
            </div>
          </div>
          {hot.length === 0 ? (
            <p className="border-t-[0.5px] border-line px-5 py-8 text-[12.5px] text-ink-4">{insightsState === "loading" ? "Reading history…" : "No file churn in this history yet."}</p>
          ) : (
            <ol>{hot.map((item, i) => <HotspotRow key={item.path} item={item} rank={i + 1} avatars={avatars} onOpen={() => selectCommit(item.sha, item.path)} />)}</ol>
          )}
        </motion.section>

        <motion.section {...card(1)} className="shadow-card mt-4 rounded-[16px] border-[0.5px] border-line bg-surface p-5">
          <SectionHeading index="02" icon={<GitCompareArrows size={15} />} title="What moves together">
            These files changed in the same commits, again and again. That is a clue to a hidden dependency — not an import edge. Higher percentages mean the pair is more predictable.
          </SectionHeading>
          {pairs.length === 0 ? (
            <p className="mt-4 text-[12.5px] leading-5 text-ink-4">{insightsState === "loading" ? "Comparing commits…" : "No file pair changed together three or more times."}</p>
          ) : (
            <ul className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {pairs.map((pair, i) => <PairCard key={pair.a + pair.b} pair={pair} index={i} onOpen={() => selectCommit(pair.sha, pair.a)} />)}
            </ul>
          )}
          <p className="mt-3 text-[10.5px] leading-4 text-ink-4">Measured across commits that changed 2 or more files. Import edges are shown in Modules.</p>
        </motion.section>

        <motion.section {...card(2)} className="shadow-card mt-4 rounded-[16px] border-[0.5px] border-line bg-surface p-5">
          <SectionHeading index="03" icon={<Route size={15} />} title="A route in, from the outside">
            A reading order for onboarding, derived from import edges and edit history. Work through one stage at a time; each module opens its own explanation.
          </SectionHeading>
          {path.length === 0 ? (
            <p className="mt-4 text-[12.5px] text-ink-4">{modulesState === "loading" ? "Laying out modules…" : "No supported modules found for a reading path."}</p>
          ) : (
            <div className="mt-4 grid gap-4 md:grid-cols-3">
              {stages.map((stage) => (
                <section key={stage.title} className="rounded-[12px] border-[0.5px] border-line bg-surface-2/40 p-3">
                  <div className="flex items-baseline justify-between gap-2 px-1">
                    <h3 className="text-[12.5px] font-semibold text-ink">{stage.title}</h3>
                    <span className="font-mono text-[10px] text-ink-4">{stage.items.length}</span>
                  </div>
                  <p className="mt-0.5 px-1 text-[10.5px] leading-4 text-ink-4">{stage.note}</p>
                  <ol className="mt-2 space-y-0.5">
                    {stage.items.map(({ step, rank }) => {
                      const module = moduleInfo.get(step.id);
                      const detail = step.fanIn === 0
                        ? "Entry point — nothing inside the repo imports it."
                        : `Imported by ${step.fanIn} module${step.fanIn === 1 ? "" : "s"} · imports ${step.fanOut} · ${module?.loc ?? 0} loc`;
                      return <PathButton key={step.id} rank={rank} label={module?.label ?? step.id} path={module?.path ?? step.id} detail={detail} onOpen={() => { setView("modules"); selectModule(step.id); }} />;
                    })}
                  </ol>
                </section>
              ))}
            </div>
          )}
        </motion.section>

        <div className="mt-6 flex flex-wrap items-center gap-2 border-t-[0.5px] border-line pt-4 text-[12px] text-ink-3">
          <span className="mr-1 font-medium text-ink-2">Contributors</span>
          {Object.entries(authors).map(([key, author]) => (
            <span key={key} className="inline-flex items-center gap-1.5 rounded-full bg-hover py-0.5 pr-2.5 pl-0.5">
              <Avatar id={key} src={avatars[author.name.toLowerCase()]} size={18} />{author.name}
            </span>
          ))}
          <span className="ml-auto text-[10.5px] text-ink-4">Same inputs, same answer every time.</span>
        </div>
      </div>
    </div>
  );
}
