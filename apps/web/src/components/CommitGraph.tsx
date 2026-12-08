import { memo, useEffect, useMemo, useRef } from "react";
import { motion, useReducedMotion } from "motion/react";
import { GitMerge, SearchX } from "lucide-react";
import { useApp } from "../store";
import { AUTHORS, fmtAgo, stats, type Commit } from "../lib/data";
import { deriveEdges, edgePath, laneColor } from "../lib/lanes";
import { Avatar, Button, Skeleton, Tag } from "./ui";
import { cn } from "../utils/cn";

const ROW = 56;
const LANE = 16;
const PAD = 22;

function Graph({ commits, selected, animate }: { commits: Commit[]; selected: string; animate: boolean }) {
  const reduce = useReducedMotion();
  const L = useMemo(() => deriveEdges(commits), [commits]);
  const w = PAD * 2 + (L.laneCount - 1) * LANE;
  const o = { rowH: ROW, laneW: LANE, x0: PAD, y0: ROW / 2 };
  const selRow = commits.findIndex((c) => c.sha === selected);
  // Lift the graph above row highlights so hover/selection backgrounds cannot cover the lane dots.
  return (
    <svg className="pointer-events-none absolute top-0 left-0 z-10" width={w} height={commits.length * ROW} fill="none" aria-hidden>
      {L.edges.map((e) => (
        <motion.path key={`${commits[e.fromRow].sha}-${commits[e.toRow].sha}`} d={edgePath(e, o)} stroke={laneColor(e.lane)} strokeWidth={2} strokeLinecap="round"
          initial={animate && !reduce ? { pathLength: 0 } : false} animate={{ pathLength: 1 }}
          transition={{ duration: 0.45, delay: animate ? Math.min(e.fromRow * 0.03, 0.8) : 0, ease: [0.4, 0, 0.2, 1] }} opacity={selRow >= 0 && (e.fromRow === selRow || e.toRow === selRow) ? 1 : 0.7} />
      ))}
      {L.rows.map((r, i) => {
        const c = commits[i];
        const cx = PAD + r.lane * LANE;
        const cy = ROW / 2 + i * ROW;
        const isSel = c.sha === selected;
        return (
          <g key={c.sha}>
            <motion.circle cx={cx} cy={cy} animate={{ r: isSel ? 11 : 0, opacity: isSel ? 0.22 : 0 }} transition={{ type: "spring", bounce: 0, duration: 0.3 }} fill={laneColor(r.lane)} />
            <circle cx={cx} cy={cy} r={c.isMerge ? 6 : 5} fill={c.isMerge ? "var(--surface)" : laneColor(r.lane)} stroke={laneColor(r.lane)} strokeWidth={2.2} />
            {c.isMerge && <circle cx={cx} cy={cy} r={1.8} fill={laneColor(r.lane)} />}
          </g>
        );
      })}
    </svg>
  );
}
const GraphM = memo(Graph);

export function CommitList({ commits, loading, firstPaint }: { commits: Commit[]; loading: boolean; firstPaint: boolean }) {
  const { sha, selectCommit, resetFilters, avatars } = useApp();
  const listRef = useRef<HTMLDivElement>(null);
  const L = useMemo(() => deriveEdges(commits), [commits]);
  const w = PAD * 2 + (L.laneCount - 1) * LANE;
  const tips = useMemo(() => {
    const m = new Map<string, string>();
    const seen = new Set<string>();
    commits.forEach((c) => { if (!seen.has(c.branch)) { seen.add(c.branch); m.set(c.sha, c.branch); } });
    return m;
  }, [commits]);

  // j / k navigation
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (/input|textarea|select/i.test(t.tagName) || e.metaKey || e.ctrlKey) return;
      const dir = e.key === "j" || e.key === "ArrowDown" ? 1 : e.key === "k" || e.key === "ArrowUp" ? -1 : 0;
      if (!dir || !commits.length) return;
      e.preventDefault();
      const i = commits.findIndex((c) => c.sha === sha);
      const n = commits[Math.max(0, Math.min(commits.length - 1, (i < 0 ? 0 : i + dir)))];
      selectCommit(n.sha);
      listRef.current?.querySelector(`[data-sha="${n.sha}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [commits, sha, selectCommit]);

  if (loading) {
    return (
      <div className="space-y-1 p-3" aria-busy>
        {Array.from({ length: 9 }).map((_, i) => (
          <div key={i} className="flex h-[56px] items-center gap-4 px-3">
            <Skeleton className="size-3 rounded-full" />
            <div className="flex-1 space-y-2"><Skeleton className="h-3.5" style={{ width: `${45 + ((i * 17) % 40)}%` } as React.CSSProperties} /><Skeleton className="h-3 w-1/4" /></div>
            <Skeleton className="h-3 w-14" />
          </div>
        ))}
      </div>
    );
  }
  if (!commits.length) {
    return (
      <div className="grid h-full place-items-center p-10 text-center">
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="max-w-[320px]">
          <div className="mx-auto mb-4 grid size-12 place-items-center rounded-full bg-hover text-ink-3"><SearchX size={20} /></div>
          <h3 className="text-[15px] font-semibold">No commits match</h3>
          <p className="mt-1 text-[13px] leading-[19px] text-ink-3">Nothing in this repository matches every filter you've set. Lanes are recomputed for the filtered set, so loosen one and the graph returns.</p>
          <Button className="mt-4" onClick={resetFilters}>Clear filters</Button>
        </motion.div>
      </div>
    );
  }
  return (
    <div ref={listRef} role="listbox" aria-label="Commits" className="relative p-3" style={{ minHeight: commits.length * ROW + 24 }}>
      <div className="relative" style={{ height: commits.length * ROW }}>
        <GraphM commits={commits} selected={sha} animate={firstPaint} />
        {commits.map((c, i) => {
          const s = stats(c);
          const lane = L.rows[i].lane;
          return (
            <div key={c.sha} data-sha={c.sha} data-selected={c.sha === sha} role="option" aria-selected={c.sha === sha} tabIndex={-1}
              onPointerDown={() => selectCommit(c.sha)}
              className="row-pill absolute right-0 left-0 flex cursor-pointer items-center gap-3 pr-3" style={{ top: i * ROW + 2, height: ROW - 4, paddingLeft: w + 4 }}>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-[14px] font-medium tracking-[-0.005em]">{c.message}</span>
                  {c.isMerge && <Tag tone="neutral" className="gap-0.5"><GitMerge size={10} />merge</Tag>}
                  {tips.has(c.sha) && <span className="inline-flex h-5 items-center rounded-tag px-1.5 font-mono text-[11px] font-medium text-white" style={{ background: laneColor(lane) }}>{tips.get(c.sha)}</span>}
                  {c.tag && <Tag tone="warn">{c.tag}</Tag>}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5 text-[12.5px] text-ink-3">
                  <Avatar id={c.author} src={avatars[(AUTHORS[c.author]?.name ?? c.author).toLowerCase()]} size={14} />{(AUTHORS[c.author]?.name ?? c.author).split(" ")[0]}<span className="text-ink-4">·</span>{fmtAgo(c.daysAgo)}
                </div>
              </div>
              <div className="hidden shrink-0 items-center gap-3 text-right sm:flex">
                <span className="font-mono text-[12px] tabular-nums"><span className="text-ok">+{s.add}</span> <span className="text-err">−{s.del}</span></span>
                <span className={cn("w-[52px] font-mono text-[12px]", c.sha === sha ? "text-ink" : "text-ink-4")}>{c.sha.slice(0, 7)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
