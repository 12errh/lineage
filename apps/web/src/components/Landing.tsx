import { lazy, Suspense } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ArrowRight, Boxes, GitCommitHorizontal, MessageSquareQuote, ShieldCheck, Search, ArrowUpRight } from "lucide-react";
import { useApp } from "../store";
import shot from "../../assets/shot.png";
import { IntakePanel, SAMPLES, useIntake } from "./Intake";
import { Logo, SPRING } from "./ui";
import { cn } from "../utils/cn";

const WaveGridBackground = lazy(() => import("./WaveGridBackground"));
// A coarser grid keeps the fill rate sane on phones while still reading as waves.
const GRID_SIZE = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 768px)").matches ? 24 : 34;
// jsdom and WebGL-less browsers keep the static gradient; never pay to load three there.
const CAN_RENDER_WAVE_GRID = typeof window !== "undefined" && typeof window.WebGLRenderingContext !== "undefined";

const rise = (i: number) => ({
  initial: { opacity: 0, y: 18, filter: "blur(8px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)" },
  transition: { type: "spring" as const, bounce: 0, duration: 0.7, delay: 0.08 * i },
});

function Showcase() {
  return (
    <div className="gborder gborder-thick relative mx-auto w-full max-w-[1180px] rounded-[20px] bg-white/[0.035] p-1.5 backdrop-blur-xl">
      <div className="overflow-hidden rounded-[15px] bg-[#111110]">
        <img src={shot} width={1366} height={730} alt="Lineage workspace showing a real commit graph, module map, and cited explanation"
          className="block w-full" />
      </div>
    </div>
  );
}

const FEATURES = [
  { icon: GitCommitHorizontal, n: "01", title: "A real commit graph", body: "Lanes computed from parent links, not guessed. Merges visibly converge, and a merge's file list is exactly what it brought in.",
    demo: <div className="flex items-center gap-1.5 font-mono text-[11.5px] text-white/50"><span className="rounded-tag bg-white/10 px-1.5 py-0.5 text-white/80">parent links</span>→ lanes · merges converge</div> },
  { icon: Boxes, n: "02", title: "A module map with receipts", body: "Dependencies come from import statements. Hover any edge to see the file, the line, and the specifier that created it.",
    demo: <div className="font-mono text-[11.5px] text-white/50"><span className="text-white/80">file.ts:12</span> → import specifier</div> },
  { icon: MessageSquareQuote, n: "03", title: "Answers that cite their work", body: "Every claim links to a commit or a file. Citations are verified against the repo; unverifiable ones are dropped, not shown.",
    demo: <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-white/60"><span className="inline-flex items-center gap-1 rounded-tag bg-white/10 px-1.5 py-0.5 font-mono text-white/85"><ShieldCheck size={11} className="text-[#7fd99a]" />verified citation</span>or refused</div> },
];

export default function Landing() {
  const { enterWorkspace, llm, runtime } = useApp();
  const intake = useIntake();
  const reduceMotion = useReducedMotion();
  const open = () => { if (intake.repo) enterWorkspace(intake.repo); };

  return (
    <div className="hero-bg grain relative min-h-screen overflow-x-hidden text-white">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[760px] overflow-hidden [mask-image:linear-gradient(to_bottom,#000_0%,#000_58%,transparent_100%)]">
        {!reduceMotion && CAN_RENDER_WAVE_GRID && (
          <Suspense fallback={null}>
            <WaveGridBackground
              gridSize={GRID_SIZE}
              colorBase="#13272a"
              background="#0b1213"
              colorHigh="#7fd0d9"
              waveAmplitude={0.5}
              waveSpeed={5.5}
              waveFrequency={1.15}
              waveWidth={3.2}
              waveMaxHeight={0.55}
              waveJitter={0.16}
              className="opacity-80"
            />
          </Suspense>
        )}
      </div>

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
          git {runtime.git || "—"} ✓ · {llm.status === "reachable" ? `${llm.provider} · ${llm.model} · ready` : llm.status === "checking" ? "checking LLM…" : "LLM not configured · heuristic mode"}
        </motion.div>
      </header>

      <section className="relative z-10 px-6 pb-24" id="how">
        <motion.div initial={{ opacity: 0, y: 40 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "-80px" }} transition={{ type: "spring", bounce: 0, duration: 0.9 }}>
          <Showcase />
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
          <div className="flex items-center gap-2"><Logo size={14} />Lineage — read any repository like a story</div>
          <div>No LLM touches the graph or the module map. Ever.</div>
        </div>
      </footer>
    </div>
  );
}
