import { useEffect, useRef } from "react";
import { motion } from "motion/react";
import Lenis from "lenis";
import { ArrowRight, ArrowUpRight, Search } from "lucide-react";
import { useApp } from "../store";
import { IntakePanel, SAMPLES, useIntake } from "./Intake";
import { Logo, SPRING_FAST } from "./ui";
import { cn } from "../utils/cn";
import { AsciiDitherMedia } from "./AsciiDitherBackground";
import { LandingFeatures } from "./LandingFeatures";
import HalftoneWordmarkFooter from "./ui/halftone-wordmark-footer";

// A coarser cell keeps the glyph count (and fill rate) sane on phones.
const CELL_SIZE = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 768px)").matches ? 22 : 15;

const FOOTER_COLUMNS = [
  {
    title: "Product",
    links: [
      { label: "Analyze a repository", href: "#intake-panel" },
      { label: "Try zen-proxy", href: SAMPLES[0].url },
    ],
  },
  {
    title: "Source",
    links: [
      { label: "GitHub", href: "https://github.com/12errh/lineage" },
      { label: "README", href: "https://github.com/12errh/lineage#readme" },
      { label: "MIT license", href: "https://github.com/12errh/lineage/blob/main/LICENSE" },
    ],
  },
  {
    title: "Docs",
    links: [
      { label: "PRD", href: "https://github.com/12errh/lineage/blob/main/docs/PRD.md" },
      { label: "Architecture", href: "https://github.com/12errh/lineage/blob/main/docs/ARCHITECTURE.md" },
      { label: "Plan", href: "https://github.com/12errh/lineage/blob/main/docs/PLAN.md" },
    ],
  },
];

function GitHubMark({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
    </svg>
  );
}

const rise = (i: number) => ({
  initial: { opacity: 0, y: 16, filter: "blur(6px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)" },
  transition: { type: "spring" as const, bounce: 0, duration: 0.66, delay: 0.07 * i },
});

export default function Landing() {
  const { enterWorkspace } = useApp();
  const intake = useIntake();
  const landingRef = useRef<HTMLDivElement>(null);
  const lenisRef = useRef<Lenis | null>(null);

  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    if (reduced) return;

    const lenis = new Lenis({
      autoRaf: true,
      lerp: 0.1,
      wheelMultiplier: 0.9,
      touchMultiplier: 1.2,
      smoothWheel: true,
      syncTouch: false,
      anchors: false,
    });
    lenisRef.current = lenis;

    const root = landingRef.current;
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;

      // The supplied footer owns its own back-to-top handler; take it over so
      // native smooth scrolling cannot fight Lenis for the scroll position.
      if (event.target.closest(".hwf-up")) {
        event.preventDefault();
        event.stopPropagation();
        lenis.scrollTo(0, { duration: 1.1 });
        return;
      }

      const anchor = event.target.closest<HTMLAnchorElement>('a[href^="#"]');
      if (!anchor) return;
      const selector = anchor.getAttribute("href");
      if (!selector || selector === "#") return;
      const target = document.querySelector<HTMLElement>(selector);
      if (!target) return;
      event.preventDefault();
      lenis.scrollTo(target, { offset: selector === "#intake-panel" ? 0 : -24, duration: 1.05 });
    };
    root?.addEventListener("click", onClick, true);

    return () => {
      root?.removeEventListener("click", onClick, true);
      lenis.destroy();
      lenisRef.current = null;
    };
  }, []);

  const open = () => { if (intake.repo) enterWorkspace(intake.repo); };
  const revealIntake = () => {
    window.setTimeout(() => {
      const target = document.getElementById("intake-panel");
      if (!target) return;
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
      const margin = 32;
      const rect = target.getBoundingClientRect();
      const vh = window.innerHeight;
      const maxScroll = document.documentElement.scrollHeight - vh;
      if (rect.top >= margin && rect.bottom <= vh - margin) return;
      const absTop = window.scrollY + rect.top;
      const absBottom = absTop + rect.height;
      // Taller than the viewport: align its top. Otherwise scroll only far
      // enough to reveal the whole form — never center it or overshoot.
      const next = rect.height > vh - margin * 2
        ? absTop - margin
        : absBottom - vh + margin;
      window.scrollTo({
        top: Math.min(maxScroll, Math.max(0, next)),
        behavior: reduced ? "auto" : "smooth",
      });
    }, 120);
  };
  const analyze = (u?: string) => { intake.submit(u); revealIntake(); };

  return (
    <div ref={landingRef} className="hero-bg grain relative min-h-screen overflow-x-clip text-white">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-0 h-[760px] overflow-hidden [mask-image:linear-gradient(to_bottom,#000_0%,#000_58%,transparent_100%)]">
        <AsciiDitherMedia
          mode="ascii"
          cellSize={CELL_SIZE}
          cursorRadius={150}
          className="text-[#d8d4c8] opacity-30"
        />
      </div>

      <nav className="relative z-10 mx-auto flex h-16 max-w-[1200px] items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-2.5"><Logo size={18} /><span className="text-[16px] font-semibold tracking-[-0.02em]">Lineage</span></div>
        <div className="flex items-center gap-2">
          <motion.a href="https://github.com/12errh/lineage" target="_blank" rel="noreferrer"
            aria-label="Lineage on GitHub" title="Lineage on GitHub"
            initial={false} whileHover={{ y: -1, rotate: -5 }} whileTap={{ scale: 0.9 }} transition={SPRING_FAST}
            className="press gborder inline-flex size-9 items-center justify-center rounded-full bg-white/10 text-white/65 hover:bg-white/15 hover:text-white">
            <GitHubMark size={16} />
          </motion.a>
          <button onClick={() => { intake.setUrl(SAMPLES[0].url); analyze(SAMPLES[0].url); }} className="press gborder inline-flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-4 text-[13px] text-white hover:bg-white/15">
            Try the demo repo <ArrowUpRight size={13} />
          </button>
        </div>
      </nav>

      <header
        className="relative z-10 mx-auto min-h-[calc(100svh-64px)] max-w-[1200px] px-6 pt-16 pb-20 text-center sm:pt-24"
      >
        <motion.h1 {...rise(0)} className="mx-auto max-w-[900px] text-[44px] leading-[1.02] font-medium tracking-[-0.045em] sm:text-[72px]">
          Read a repository's history <span className="text-white/45">like a story.</span>
        </motion.h1>
        <motion.p {...rise(1)} className="mx-auto mt-6 max-w-[560px] text-[17px] leading-[26px] text-white/60">
          Paste a GitHub URL. Get a real commit graph, an import-derived module map, and answers that cite the commits and files they came from.
        </motion.p>

        <motion.form {...rise(2)} onSubmit={(e) => { e.preventDefault(); analyze(); }} className="relative mx-auto mt-9 w-full max-w-[640px]">
          <div className="gborder gborder-thick group flex h-[60px] items-center gap-2 rounded-full bg-white/[0.07] pr-2 pl-5 backdrop-blur-xl transition-colors focus-within:bg-white/[0.1]">
            <Search size={17} className="shrink-0 text-white/40" />
            <input value={intake.url} onChange={(e) => intake.setUrl(e.target.value)} aria-label="Repository URL" placeholder="https://github.com/owner/repo" spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-[16px] text-white outline-none placeholder:text-white/35 focus-visible:outline-none" />
            <button type="submit" disabled={intake.status === "running"} className="press inline-flex h-11 items-center gap-1.5 rounded-full bg-white px-5 text-[14px] font-semibold text-sand-900 hover:bg-sand-100 disabled:opacity-60">
              Analyze <ArrowRight size={14} />
            </button>
          </div>
        </motion.form>

        <motion.div {...rise(3)} className="mt-4 flex flex-wrap items-center justify-center gap-2 text-[12.5px] text-white/45">
          <span>Try</span>
          {SAMPLES.map((s, i) => (
            <button key={s.label} onClick={() => { intake.setUrl(s.url); analyze(s.url); }}
              className={cn("press h-6 rounded-full border-[0.5px] px-2.5 hover:bg-white/10 hover:text-white", i === 0 ? "border-white/25 text-white/80" : "border-white/10 text-white/50")}>
              {s.label}
            </button>
          ))}
        </motion.div>

        <div id="intake-panel" className={cn("scroll-mt-24", intake.status === "running" && "min-h-[360px]")}>
          <IntakePanel intake={intake} onOpen={open} />
        </div>

      </header>

      <LandingFeatures />

      <HalftoneWordmarkFooter
        wordmark="lineage"
        label="Lineage"
        meta="©2026 · Read any repository like a story"
        columns={FOOTER_COLUMNS}
        preset="night"
        palette={{ background: "#0b0b0a", ink: "#e9e4da", warm: "#7fd0d9" }}
        height="clamp(360px, 52vw, 560px)"
        dotGap={6}
        radius={90}
        grain={0.55}
        fontFamily='"Host Grotesk", ui-sans-serif, system-ui, sans-serif'
        fontWeight={700}
        className="relative z-10 border-t-[0.5px] border-white/10"
      />
    </div>
  );
}
