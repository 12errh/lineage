import { useMemo } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ArrowRight, Boxes, GitCommitHorizontal, MessageSquareQuote, ShieldCheck, Search, ArrowUpRight } from "lucide-react";
import { useApp } from "../store";
import { COMMITS, EDGES } from "../lib/data";
import { edgePath, layoutLanes, laneColor } from "../lib/lanes";
import { IntakePanel, SAMPLES, useIntake } from "./Intake";
import { Logo, SPRING } from "./ui";
import { cn } from "../utils/cn";

const rise = (i: number) => ({
  initial: { opacity: 0, y: 18, filter: "blur(8px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)" },
  transition: { type: "spring" as const, bounce: 0, duration: 0.7, delay: 0.08 * i },
});

function GraphPreview() {
  const reduce = useReducedMotion();
  const list = COMMITS.slice(0, 15);
  const L = useMemo(() => layoutLanes(list), []); // eslint-disable-line react-hooks/exhaustive-deps
  const o = { rowH: 34, laneW: 16, x0: 18, y0: 22 };
  const w = o.x0 * 2 + (L.laneCount - 1) * o.laneW;
  return (
    <div className="gborder gborder-thick relative mx-auto w-full max-w-[860px] rounded-[20px] bg-white/[0.035] p-1.5 backdrop-blur-xl">
      <div className="overflow-hidden rounded-[15px] bg-[#111110]/80">
        <div className="flex h-10 items-center gap-2 border-b-[0.5px] border-white/10 px-4">
          <span className="size-2.5 rounded-full bg-white/15" /><span className="size-2.5 rounded-full bg-white/15" /><span className="size-2.5 rounded-full bg-white/15" />
          <span className="mx-auto font-mono text-[11.5px] text-white/40">12errh/zen-proxy · main</span>
          <span className="w-10" />
        </div>
        <div className="relative px-2 py-2" style={{ height: o.y0 + list.length * o.rowH - 4 }}>
          <svg className="absolute top-2 left-2" width={w} height={o.y0 + list.length * o.rowH} fill="none" aria-hidden>
            {L.edges.map((e, i) => (
              <motion.path key={i} d={edgePath(e, { ...o, y0: o.y0 - 12 })} stroke={laneColor(e.lane)} strokeWidth={2} strokeLinecap="round"
                initial={reduce ? false : { pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: 0.9 }}
                transition={{ duration: 0.5, delay: 0.5 + e.fromRow * 0.06, ease: [0.4, 0, 0.2, 1] }} />
            ))}
            {L.rows.map((r, i) => (
              <motion.circle key={r.sha} cx={o.x0 + r.lane * o.laneW} cy={o.y0 - 12 + i * o.rowH} r={COMMITS[i].isMerge ? 5 : 4} fill={COMMITS[i].isMerge ? "#111110" : laneColor(r.lane)} stroke={laneColor(r.lane)} strokeWidth={2}
                initial={reduce ? false : { scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} style={{ transformOrigin: `${o.x0 + r.lane * o.laneW}px ${o.y0 - 12 + i * o.rowH}px` }}
                transition={{ type: "spring", bounce: 0, duration: 0.4, delay: 0.55 + i * 0.06 }} />
            ))}
          </svg>
          {list.map((c, i) => (
            <motion.div key={c.sha} initial={reduce ? false : { opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ ...SPRING, delay: 0.55 + i * 0.06 }}
              className="absolute right-2 left-2 flex items-center gap-3 text-[13px]" style={{ top: o.y0 - 12 + i * o.rowH - 12, height: 24, paddingLeft: w + 8 }}>
              <span className="truncate text-white/85">{c.message}</span>
              {c.isMerge && <span className="hidden h-[18px] items-center rounded-tag bg-white/10 px-1.5 text-[11px] text-white/60 sm:inline-flex">merge</span>}
              <span className="ml-auto font-mono text-[11.5px] text-white/35">{c.sha}</span>
            </motion.div>
          ))}
        </div>
        <div className="pointer-events-none absolute inset-x-1.5 bottom-1.5 h-24 rounded-b-[15px] bg-gradient-to-t from-[#111110] to-transparent" />
      </div>
    </div>
  );
}

const FEATURES = [
  { icon: GitCommitHorizontal, n: "01", title: "A real commit graph", body: "Lanes computed from parent links, not guessed. Merges visibly converge, and a merge's file list is exactly what it brought in.",
    demo: <div className="flex items-center gap-1.5 font-mono text-[11.5px] text-white/50"><span className="rounded-tag bg-white/10 px-1.5 py-0.5 text-white/80">3d71a8b</span>merge · +4 files · first-parent</div> },
  { icon: Boxes, n: "02", title: "A module map with receipts", body: "Dependencies come from import statements. Hover any edge to see the file, the line, and the specifier that created it.",
    demo: <div className="font-mono text-[11.5px] text-white/50"><span className="text-white/80">{EDGES[0].evidence[0].file}:{EDGES[0].evidence[0].line}</span> → {EDGES[0].evidence[0].spec}</div> },
  { icon: MessageSquareQuote, n: "03", title: "Answers that cite their work", body: "Every claim links to a commit or a file. Citations are verified against the repo; unverifiable ones are dropped, not shown.",
    demo: <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-white/60">added in <span className="inline-flex items-center gap-1 rounded-tag bg-white/10 px-1.5 py-0.5 font-mono text-white/85"><ShieldCheck size={11} className="text-[#7fd99a]" />9d5f3b7</span></div> },
];

export default function Landing() {
  const { enterWorkspace, llm, runtime } = useApp();
  const intake = useIntake();
  const open = () => { if (intake.repo) enterWorkspace(intake.repo); };

  return (
    <div className="hero-bg grain relative min-h-screen overflow-x-hidden text-white">
      <div className="hero-grid" />

      <nav className="relative z-10 mx-auto flex h-16 max-w-[1200px] items-center justify-between px-6">
        <div className="flex items-center gap-2.5"><Logo size={18} /><span className="text-[16px] font-semibold tracking-[-0.02em]">Lineage</span></div>
        <div className="hidden items-center gap-1 text-[14px] text-white/60 sm:flex">
          {["How it works", "Modules", "Answers"].map((l) => <a key={l} href={`#${l.split(" ")[0].toLowerCase()}`} className="press rounded-control-lg px-3 py-1.5 hover:bg-white/10 hover:text-white">{l}</a>)}
        </div>
        <button onClick={() => { intake.setUrl(SAMPLES[0].url); intake.submit(SAMPLES[0].url); }} className="press gborder inline-flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-4 text-[13px] text-white hover:bg-white/15">
          Try the demo repo <ArrowUpRight size={13} />
        </button>
      </nav>

      <header className="relative z-10 mx-auto max-w-[1200px] px-6 pt-16 pb-14 text-center sm:pt-24">
        <motion.div {...rise(0)} className="gborder mx-auto mb-7 inline-flex h-7 items-center gap-2 rounded-full bg-white/[0.06] pr-3 pl-1 text-[12.5px] text-white/70">
          <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-sand-900">New</span>Range summaries and blast radius
        </motion.div>
        <motion.h1 {...rise(1)} className="mx-auto max-w-[900px] text-[44px] leading-[1.02] font-medium tracking-[-0.045em] sm:text-[72px]">
          Read a repository's history <span className="text-white/45">like a story.</span>
        </motion.h1>
        <motion.p {...rise(2)} className="mx-auto mt-6 max-w-[560px] text-[17px] leading-[26px] text-white/60">
          Paste a GitHub URL. Get a real commit graph, an import-derived module map, and answers that cite the commits and files they came from.
        </motion.p>

        <motion.form {...rise(3)} onSubmit={(e) => { e.preventDefault(); intake.submit(); }} className="relative mx-auto mt-9 w-full max-w-[640px]">
          <div className="gborder gborder-thick group flex h-[60px] items-center gap-2 rounded-full bg-white/[0.07] pr-2 pl-5 backdrop-blur-xl transition-colors focus-within:bg-white/[0.1]">
            <Search size={17} className="shrink-0 text-white/40" />
            <input value={intake.url} onChange={(e) => intake.setUrl(e.target.value)} aria-label="Repository URL" placeholder="https://github.com/owner/repo" spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-[16px] text-white outline-none placeholder:text-white/35 focus-visible:outline-none" />
            <button type="submit" disabled={intake.status === "running"} className="press inline-flex h-11 items-center gap-1.5 rounded-full bg-white px-5 text-[14px] font-semibold text-sand-900 hover:bg-sand-100 disabled:opacity-60">
              Analyze <ArrowRight size={14} />
            </button>
          </div>
        </motion.form>

        <motion.div {...rise(4)} className="mt-4 flex flex-wrap items-center justify-center gap-2 text-[12.5px] text-white/45">
          <span>Try</span>
          {SAMPLES.map((s, i) => (
            <button key={s.label} onClick={() => { intake.setUrl(s.url); intake.submit(s.url); }}
              className={cn("press h-6 rounded-full border-[0.5px] px-2.5 hover:bg-white/10 hover:text-white", i === 0 ? "border-white/25 text-white/80" : "border-white/10 text-white/50")}>
              {s.label}
            </button>
          ))}
        </motion.div>

        <IntakePanel intake={intake} onOpen={open} />

        <motion.div {...rise(5)} className="mt-6 inline-flex items-center gap-2 font-mono text-[11.5px] text-white/35">
          <span className="relative flex size-1.5"><span className="absolute inset-0 rounded-full bg-[#7fd99a]" style={{ animation: "pulse-ring 2s ease-out infinite" }} /><span className="size-1.5 rounded-full bg-[#7fd99a]" /></span>
          git {runtime.git || "—"} ✓ · {llm.status === "reachable" ? `${llm.provider} · ${llm.model} · reachable` : llm.status === "checking" ? "checking LLM…" : "LLM not configured"} · heuristic mode
        </motion.div>
      </header>

      <section className="relative z-10 px-6 pb-24" id="how">
        <motion.div initial={{ opacity: 0, y: 40 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "-80px" }} transition={{ type: "spring", bounce: 0, duration: 0.9 }}>
          <GraphPreview />
        </motion.div>
      </section>

      <section className="relative z-10 mx-auto max-w-[1200px] px-6 pb-28" id="modules">
        <div className="mb-10 max-w-[560px]">
          <h2 className="text-[36px] leading-[1.08] font-medium tracking-[-0.035em]">Built for the first hour in an unfamiliar codebase.</h2>
          <p className="mt-3 text-[16px] leading-6 text-white/55">Three views, one selection. Click a commit and the module graph, the explanation and the chat all follow you.</p>
        </div>
        <div className="grid gap-4 md:grid-cols-3" id="answers">
          {FEATURES.map((f, i) => (
            <motion.article key={f.n} initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "-60px" }} transition={{ type: "spring", bounce: 0, duration: 0.7, delay: i * 0.08 }}
              whileHover={{ y: -3 }} className="gborder group flex flex-col rounded-[16px] bg-white/[0.04] p-6 backdrop-blur-xl">
              <div className="mb-10 flex items-center justify-between">
                <span className="grid size-9 place-items-center rounded-control-lg bg-white/10 text-white"><f.icon size={17} /></span>
                <span className="font-mono text-[12px] text-white/30">{f.n}</span>
              </div>
              <h3 className="text-[18px] leading-6 font-semibold tracking-[-0.015em]">{f.title}</h3>
              <p className="mt-2 flex-1 text-[14px] leading-[21px] text-white/55">{f.body}</p>
              <div className="mt-6 rounded-control-lg bg-black/25 px-3 py-2.5">{f.demo}</div>
            </motion.article>
          ))}
        </div>
      </section>

      <footer className="landing-footer relative z-10 border-t-[0.5px] border-white/10">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-6 py-8 text-[13px] text-white/40">
          <div className="flex items-center gap-2"><Logo size={14} />Lineage · UI prototype</div>
          <div>No LLM touches the graph or the module map. Ever.</div>
        </div>
      </footer>
    </div>
  );
}
