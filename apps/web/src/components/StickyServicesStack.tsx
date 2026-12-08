import { useId, useRef, type ReactNode } from "react";
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useTransform,
} from "motion/react";
import { cn } from "../utils/cn";

const EDITORIAL_EASE: [number, number, number, number] = [0.16, 1, 0.3, 1];

const CARD_SURFACE = "bg-[#0f0e0c] text-[#f4f1ea] border-white/10";
const CARD_GRADIENT =
  "radial-gradient(75% 85% at 86% 14%, rgba(216, 212, 200, 0.10) 0%, rgba(216, 212, 200, 0.03) 52%, transparent 100%)";
const SPOTLIGHT = "rgba(216, 212, 200, 0.07)";
const MUTED = "text-white/52";

export interface StackItem {
  id: string;
  indexLabel: string;
  category: string;
  headline: string;
  description: string;
  capture: string;
  image: string;
  alt: string;
}

function NoiseTextureOverlay() {
  const filterId = useId();
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[2] overflow-hidden opacity-[0.24] mix-blend-overlay"
    >
      <svg className="h-full w-full">
        <filter id={filterId}>
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" stitchTiles="stitch" />
          <feColorMatrix type="saturate" values="0" />
        </filter>
        <rect width="100%" height="100%" filter={`url(#${filterId})`} />
      </svg>
    </div>
  );
}

function ServiceCard({
  item,
  index,
  total,
  prefersReducedMotion,
}: {
  item: StackItem;
  index: number;
  total: number;
  prefersReducedMotion: boolean;
}) {
  const cardRef = useRef<HTMLLIElement>(null);
  const headingId = useId();
  const isLast = index === total - 1;

  const spotlightX = useMotionValue(-520);
  const spotlightY = useMotionValue(-520);

  const { scrollYProgress } = useScroll({
    target: cardRef,
    offset: ["start start", "end start"],
  });

  // Lenis already smooths the scroll stream; a second spring here would add
  // visible trailing behind the finger while the cards dim and lift.
  const shouldDim = !prefersReducedMotion && !isLast;
  const overlayOpacity = useTransform(scrollYProgress, [0.08, 0.88], shouldDim ? [0, 1] : [0, 0]);
  const cardScale = useTransform(scrollYProgress, [0.08, 0.92], shouldDim ? [1, 0.968] : [1, 1]);
  const cardY = useTransform(scrollYProgress, [0.08, 0.92], shouldDim ? [0, -14] : [0, 0]);
  const numberParallaxY = useTransform(
    scrollYProgress,
    [0, 1],
    prefersReducedMotion ? [0, 0] : [0, -24],
  );

  return (
    <li ref={cardRef} className="sticky top-0 list-none" style={{ zIndex: index + 1 }}>
      <motion.article
        aria-labelledby={headingId}
        onPointerMove={(event) => {
          if (prefersReducedMotion) return;
          const rect = event.currentTarget.getBoundingClientRect();
          spotlightX.set(event.clientX - rect.left - 520);
          spotlightY.set(event.clientY - rect.top - 520);
        }}
        style={{ scale: cardScale, y: cardY, transformOrigin: "top center" }}
        className={cn(
          "group relative w-full overflow-hidden border-t will-change-transform",
          CARD_SURFACE,
          index > 0 && "shadow-[0_-18px_48px_rgba(0,0,0,0.55)]",
        )}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-20 h-px bg-gradient-to-r from-transparent via-white/20 to-transparent opacity-60"
        />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[1]" style={{ background: CARD_GRADIENT }} />
        {!prefersReducedMotion && (
          <motion.div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 z-[1] h-[1040px] w-[1040px] rounded-full opacity-0 transition-opacity duration-300 group-hover:opacity-100 group-hover:[will-change:transform]"
            style={{
              x: spotlightX,
              y: spotlightY,
              background: `radial-gradient(circle, ${SPOTLIGHT} 0%, transparent 55%)`,
            }}
          />
        )}
        <NoiseTextureOverlay />
        <motion.div
          aria-hidden="true"
          style={{ opacity: overlayOpacity }}
          className="pointer-events-none absolute inset-0 z-20 bg-[#050507]/70"
        />

        <div className="relative z-10 mx-auto grid w-full max-w-[1440px] grid-cols-1 gap-y-7 px-6 pt-9 pb-16 sm:px-10 sm:pt-11 sm:pb-24 md:grid-cols-12 md:gap-x-8">
          <div className="overflow-hidden md:col-span-2">
            <motion.span
              style={{ y: numberParallaxY }}
              initial={prefersReducedMotion ? false : { y: "45%", opacity: 0, filter: "blur(6px)" }}
              whileInView={{ y: "0%", opacity: 1, filter: "blur(0px)" }}
              viewport={{ once: true, amount: 0.12 }}
              transition={{ duration: 0.72, ease: EDITORIAL_EASE }}
              className="block text-[4.5rem] leading-[0.84] font-medium tracking-[-0.05em] text-white select-none tabular-nums sm:text-[6.5rem] lg:text-[8.75rem]"
              aria-hidden="true"
            >
              {item.indexLabel}
            </motion.span>
          </div>

          <div className="overflow-hidden md:col-span-2 md:pt-1">
            <motion.span
              initial={prefersReducedMotion ? false : { y: "100%", opacity: 0 }}
              whileInView={{ y: "0%", opacity: 1 }}
              viewport={{ once: true, amount: 0.12 }}
              transition={{ duration: 0.55, delay: 0.05, ease: EDITORIAL_EASE }}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[12px] font-medium tracking-[-0.01em] text-white/60 backdrop-blur-xs sm:text-[13px]"
            >
              <motion.span
                animate={prefersReducedMotion ? undefined : { scale: [1, 1.35, 1], opacity: [0.8, 1, 0.8] }}
                transition={{ duration: 2.4, repeat: Infinity, ease: "easeInOut" }}
                className="h-1.5 w-1.5 rounded-full bg-[#d8d4c8]"
              />
              {item.category}
            </motion.span>
          </div>

          <div className="flex flex-col md:col-span-8">
            <div className="overflow-hidden">
              <motion.h3
                id={headingId}
                initial={prefersReducedMotion ? false : { y: "32%", opacity: 0, filter: "blur(4px)" }}
                whileInView={{ y: "0%", opacity: 1, filter: "blur(0px)" }}
                viewport={{ once: true, amount: 0.12 }}
                transition={{ duration: 0.7, delay: 0.08, ease: EDITORIAL_EASE }}
                className="max-w-[720px] text-[1.75rem] leading-[1.06] font-medium tracking-[-0.035em] sm:text-[2.35rem] lg:text-[2.75rem]"
              >
                {item.headline}
              </motion.h3>
            </div>

            <motion.div
              initial={prefersReducedMotion ? false : { y: 18, scale: 0.96, opacity: 0 }}
              whileInView={{ y: 0, scale: 1, opacity: 1 }}
              viewport={{ once: true, amount: 0.12 }}
              transition={{ type: "spring", stiffness: 240, damping: 24, delay: 0.12 }}
              className="mt-7 mb-7"
            >
              <figure className="relative overflow-hidden rounded-[10px] border border-white/12 bg-[#080807] shadow-[0_24px_80px_-30px_rgba(0,0,0,0.9)]">
                <div className="relative aspect-[16/9] w-full overflow-hidden rounded-t-[10px]">
                  <img
                    src={item.image}
                    alt={item.alt}
                    width={1600}
                    height={900}
                    loading={index === 0 ? "eager" : "lazy"}
                    decoding="async"
                    className="absolute inset-0 h-full w-full object-cover object-top"
                  />
                  <div aria-hidden="true" className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/10" />
                </div>
                <figcaption className="flex items-center justify-between border-t border-white/10 px-3 py-2 font-mono text-[10px] tracking-[0.04em] text-white/35">
                  <span>{item.capture}</span>
                  <span className="hidden sm:inline">DARK WORKSPACE</span>
                </figcaption>
              </figure>
            </motion.div>

            <motion.p
              initial={prefersReducedMotion ? false : { y: 14, opacity: 0 }}
              whileInView={{ y: 0, opacity: 1 }}
              viewport={{ once: true, amount: 0.12 }}
              transition={{ duration: 0.62, delay: 0.18, ease: EDITORIAL_EASE }}
              className={cn("max-w-[620px] text-[13px] leading-[1.6] font-normal sm:text-[14px]", MUTED)}
            >
              {item.description}
            </motion.p>
          </div>
        </div>
      </motion.article>
    </li>
  );
}

export interface StickyServicesStackProps {
  sectionLabel?: string;
  sectionIntro?: ReactNode;
  items: StackItem[];
  className?: string;
  id?: string;
}

export function StickyServicesStack({
  sectionLabel = "02 / THE WORKSPACE",
  sectionIntro = "Everything the graph knows. In seven readings. Each frame below is a real capture of the workspace on the demo repository — in dark mode.",
  items,
  className,
  id = "features",
}: StickyServicesStackProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const sectionTitleId = useId();
  const containerRef = useRef<HTMLElement>(null);

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ["start start", "end end"],
  });

  return (
    <section
      ref={containerRef}
      id={id}
      aria-labelledby={sectionTitleId}
      className={cn("relative w-full bg-[#0f0e0c] font-sans text-white antialiased", className)}
    >
      {!prefersReducedMotion && (
        <motion.div
          aria-hidden="true"
          style={{ scaleX: scrollYProgress }}
          className="sticky top-0 z-50 h-[2px] w-full origin-left bg-gradient-to-r from-[#d8d4c8]/20 via-[#d8d4c8]/80 to-[#d8d4c8]/20"
        />
      )}

      <header className="mx-auto grid w-full max-w-[1440px] grid-cols-1 gap-y-4 px-6 pt-10 pb-14 sm:px-10 sm:pt-12 sm:pb-20 md:grid-cols-12 md:items-start md:gap-x-8">
        <div className="md:col-span-5">
          <h2 id={sectionTitleId} className="font-mono text-[11px] font-medium tracking-[0.14em] text-white/40">
            {sectionLabel}
          </h2>
        </div>
        <div className="md:col-span-7">
          <p className="max-w-[540px] text-[13.5px] leading-[1.55] font-medium tracking-[-0.01em] text-white/60">
            {sectionIntro}
          </p>
        </div>
      </header>

      <ol className="relative m-0 flex flex-col p-0">
        {items.map((item, index) => (
          <ServiceCard
            key={item.id}
            item={item}
            index={index}
            total={items.length}
            prefersReducedMotion={prefersReducedMotion}
          />
        ))}
      </ol>
    </section>
  );
}
