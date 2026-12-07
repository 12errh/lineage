import { useRef, useState } from "react";
import {
  motion,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
} from "motion/react";
import { ArrowUpRight } from "lucide-react";
import { cn } from "../utils/cn";

/**
 * The section after the hero: three specimen readings of what Lineage
 * computes. Hover/focus/tap a column to inspect its trail; the sheet dims
 * the other two so the eye stays on one instrument at a time.
 */

const COLUMNS = [
  {
    index: "01",
    kicker: "HISTORY",
    title: "The order of things.",
    body: "Parents decide the lanes. Merges curve back to the branch that caused them. No model draws this.",
    meta: "6,453 commits · 7 lanes",
    note: "expressjs/express · main · computed from parents",
  },
  {
    index: "02",
    kicker: "STRUCTURE",
    title: "Who depends on whom.",
    body: "Import statements become edges. The map is built from the files themselves, never from folder names.",
    meta: "imports resolved · 0 guesses",
    note: "apps/web/src/lib/api.ts → packages/shared · line 1",
  },
  {
    index: "03",
    kicker: "EVIDENCE",
    title: "Claims with coordinates.",
    body: "The answer is allowed to refuse. When it speaks, every citation is checked against the clone.",
    meta: "2 citations · verified",
    note: "checked 4bfe3d70 · apps/server/src/ai/verify.ts",
  },
] as const;

function CommitSpecimen({ active }: { active: boolean }) {
  const paths = [
    "M28 20 V208",
    "M28 44 C28 60 86 54 86 76 V208",
    "M28 72 V208",
    "M86 76 V100 C86 118 28 108 28 124 V208",
    "M28 146 C28 158 144 152 144 170 V208",
    "M86 132 V208",
    "M144 170 V208",
  ];
  const nodes = [
    [28, 20, false], [28, 44, false], [86, 76, true], [28, 72, false],
    [28, 124, false], [86, 132, false], [144, 170, true], [28, 146, false],
    [28, 190, false], [86, 190, false],
  ] as const;

  return (
    <div className="relative h-full w-full">
      <svg viewBox="0 0 180 220" className="h-full w-full" aria-hidden="true">
        <g stroke="rgba(232,226,214,0.07)" strokeWidth="0.5">
          {[36, 72, 108, 144, 180].map((x) => <path key={x} d={`M${x} 0 V220`} />)}
          {[28, 64, 100, 136, 172, 208].map((y) => <path key={y} d={`M0 ${y} H180`} />)}
        </g>
        <g fill="none" strokeWidth="1">
          {paths.map((d) => (
            <path
              key={d}
              d={d}
              stroke={active ? "rgba(232,226,214,0.62)" : "rgba(232,226,214,0.22)"}
              strokeDasharray="1 3"
              style={{ transition: "stroke 300ms ease" }}
            />
          ))}
        </g>
        {nodes.map(([x, y, merge], i) => (
          <g key={`${x}-${y}-${i}`}>
            <circle
              cx={x} cy={y} r={merge ? 4.5 : 3.5}
              fill={merge ? "#181713" : active && i === 4 ? "#e8e2d6" : "#a8a294"}
              stroke={active && i === 4 ? "#e8e2d6" : "rgba(232,226,214,0.35)"}
              strokeWidth="1"
              style={{ transition: "fill 300ms ease, stroke 300ms ease" }}
            />
            {active && i === 4 ? (
              <motion.circle
                cx={x} cy={y} r="9" fill="none" stroke="#e8e2d6"
                initial={{ opacity: 0, scale: 0.6 }}
                animate={{ opacity: 0.5, scale: 1 }}
                transition={{ duration: 0.5 }}
              />
            ) : null}
          </g>
        ))}
        <g fill={active ? "#e8e2d6" : "#8d877b"} fontSize="6.5" fontFamily="ui-monospace, monospace" letterSpacing="0.08em">
          <text x="152" y="22">MAIN</text>
          <text x="96" y="72">FEAT</text>
        </g>
      </svg>
      <motion.div
        initial={false}
        animate={{ opacity: active ? 1 : 0, y: active ? 0 : 4 }}
        transition={{ duration: 0.25 }}
        className="absolute right-0 bottom-1 left-0 border-t border-[#e8e2d6]/15 pt-2 font-mono text-[10px] leading-[15px] text-[#c9c2b4]"
      >
        <span className="text-[#8d877b]">fix(router): preserve mount path</span><br />
        9d8f2e1 · +12 −4
      </motion.div>
    </div>
  );
}

function ModuleSpecimen({ active }: { active: boolean }) {
  const edges = [
    [100, 104, 48, 66], [100, 104, 152, 66], [100, 104, 48, 168],
    [100, 104, 156, 160], [48, 66, 48, 168], [152, 66, 156, 160],
  ] as const;
  const nodes = [
    [100, 104, "api", 1], [48, 66, "shared", 0], [152, 66, "ai", 0],
    [48, 168, "web", 0], [156, 160, "core", 0],
  ] as const;
  return (
    <div className="relative h-full w-full">
      <svg viewBox="0 0 200 220" className="h-full w-full" aria-hidden="true">
        <g stroke="rgba(232,226,214,0.07)" strokeWidth="0.5">
          <circle cx="100" cy="112" r="76" fill="none" />
          <circle cx="100" cy="112" r="48" fill="none" />
          <path d="M100 8 V216 M8 112 H192" />
        </g>
        {edges.map(([x1, y1, x2, y2], i) => (
          <motion.path
            key={i}
            d={`M${x1} ${y1} L${x2} ${y2}`}
            stroke={active ? "rgba(232,226,214,0.46)" : "rgba(232,226,214,0.16)"}
            strokeWidth={active && i === 0 ? 1.4 : 0.8}
            strokeDasharray={i === 0 && active ? "0" : "2 3"}
            style={{ transition: "stroke 300ms ease, stroke-width 300ms ease" }}
          />
        ))}
        {nodes.map(([x, y, label, hub]) => (
          <g key={label}>
            <circle
              cx={x} cy={y} r={hub ? 17 : 13}
              fill={hub ? (active ? "#e8e2d6" : "#c9c2b4") : "#181713"}
              stroke={hub ? "none" : active ? "rgba(232,226,214,0.55)" : "rgba(232,226,214,0.28)"}
              strokeWidth="0.8"
              style={{ transition: "fill 300ms ease, stroke 300ms ease" }}
            />
            <text
              x={x} y={y + 2.5} textAnchor="middle" fontSize="6.5"
              fontFamily="ui-monospace, monospace"
              fill={hub ? "#181713" : "#a8a294"}
            >
              {label}
            </text>
          </g>
        ))}
        {active ? (
          <motion.g initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.3 }}>
            <rect x="12" y="196" width="138" height="17" fill="#181713" stroke="rgba(232,226,214,0.22)" strokeWidth="0.5" />
            <text x="18" y="207" fontSize="6" fontFamily="ui-monospace, monospace" fill="#e8e2d6">
              api.ts → types.ts
            </text>
          </motion.g>
        ) : null}
      </svg>
    </div>
  );
}

function EvidenceSpecimen({ active }: { active: boolean }) {
  return (
    <div className="relative flex h-full flex-col justify-between font-mono text-[10px] leading-[16px]">
      <div>
        <div className="text-[#8d877b]">Q — when did range caching change?</div>
        <motion.div
          className="mt-2 text-[#d8d2c5]"
          animate={{ opacity: active ? 1 : 0.82 }}
        >
          In <span className="border-b border-[#d8d2c5]/40 pb-px">4bfe3d7</span>, range
          answers gained per-chunk verification and a cache keyed by the range.
        </motion.div>
      </div>
      <div className="mt-4">
        <div className="mb-2 h-px w-full bg-[#e8e2d6]/12">
          <motion.div
            className="h-px bg-[#e8e2d6]/60"
            animate={{ width: active ? "100%" : "38%" }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {["4bfe3d7", "ai/verify.ts"].map((c, i) => (
            <motion.span
              key={c}
              animate={{ opacity: active ? 1 : 0.6, y: active ? 0 : 2 }}
              transition={{ delay: i * 0.06, duration: 0.2 }}
              className="border border-[#e8e2d6]/25 px-1.5 py-0.5 text-[9px] text-[#d8d2c5]"
            >
              {c}
            </motion.span>
          ))}
        </div>
        <div className="mt-2 text-[9px] text-[#8d877b]">
          {active ? "2 / 2 citations found in the clone" : "citation check ready"}
        </div>
      </div>
    </div>
  );
}

export function LandingReadout({ onDemo }: { onDemo: () => void }) {
  const [active, setActive] = useState<number | null>(null);
  const reduce = useReducedMotion();
  const sheet = useRef<HTMLDivElement>(null);
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const glow = useMotionTemplate`radial-gradient(520px circle at ${mx}px ${my}px, rgba(232,226,214,0.06), transparent 68%)`;

  const move = (event: React.MouseEvent<HTMLDivElement>) => {
    const r = sheet.current?.getBoundingClientRect();
    if (!r) return;
    mx.set(event.clientX - r.left);
    my.set(event.clientY - r.top);
  };

  return (
    <section className="relative z-10 border-t border-white/10 px-6 py-24 sm:py-32">
      <div className="mx-auto max-w-[1200px]">
        <div className="flex items-center justify-between font-mono text-[10px] tracking-[0.16em] text-white/45">
          <span>01 / THE READOUT</span>
          <span className="hidden sm:block">COMPUTED FROM THE CLONE</span>
        </div>

        <div className="mt-10 grid items-end gap-8 lg:grid-cols-[1fr_auto]">
          <motion.h2
            initial={reduce ? false : { opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: "-80px" }}
            transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
            className="max-w-[760px] text-[38px] leading-[1.04] font-medium tracking-[-0.04em] text-white sm:text-[56px]"
          >
            History has a shape.<br />
            <span className="text-white/40">Lineage reads it.</span>
          </motion.h2>
          <p className="max-w-[270px] text-[13.5px] leading-[21px] text-white/50 lg:pb-2">
            Three instruments, one clone. Order, dependency and evidence are measured from the repository itself.
          </p>
        </div>

        <motion.div
          initial={reduce ? false : { opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-60px" }}
          transition={{ duration: 0.8, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
          className="mt-14"
        >
          <div
            ref={sheet}
            onMouseMove={move}
            onMouseLeave={() => setActive(null)}
            className="relative isolate overflow-hidden border-y border-white/15 bg-[#151412]/60"
          >
            <motion.div aria-hidden className="pointer-events-none absolute inset-0 -z-10" style={{ background: glow }} />

            <div className="flex h-10 min-w-0 items-center justify-between gap-4 border-b border-white/10 px-4 font-mono text-[10px] tracking-[0.12em] text-white/45 sm:px-5">
              <span className="truncate">
                {active === null ? "SPECIMEN SHEET · SELECT A COLUMN" : `${COLUMNS[active].index} / ${COLUMNS[active].kicker} — ${COLUMNS[active].note}`}
              </span>
              <span className="hidden shrink-0 text-white/30 sm:block">NO MODEL IN THE LOOP</span>
            </div>

            <div className="grid lg:grid-cols-3">
              {COLUMNS.map((col, i) => {
                const on = active === i;
                return (
                  <button
                    key={col.index}
                    type="button"
                    aria-pressed={on}
                    onMouseEnter={() => setActive(i)}
                    onFocus={() => setActive(i)}
                    onClick={() => setActive(i)}
                    className={cn(
                      "group relative flex flex-col border-white/10 px-5 pt-5 pb-5 text-left outline-none transition-opacity duration-300 lg:min-h-[430px] lg:border-l lg:first:border-l-0",
                      i > 0 && "border-t lg:border-t-0",
                      active !== null && !on ? "opacity-45" : "opacity-100",
                    )}
                  >
                    <div className="flex items-center justify-between font-mono text-[10px] tracking-[0.14em] text-white/45">
                      <span>{col.index}</span>
                      <span className={cn("transition-colors", on ? "text-white/70" : "text-white/30")}>{col.kicker}</span>
                    </div>

                    <div className="mt-5 h-[220px] w-full">
                      {i === 0 ? <CommitSpecimen active={on} /> : i === 1 ? <ModuleSpecimen active={on} /> : <EvidenceSpecimen active={on} />}
                    </div>

                    <div className="mt-auto pt-5">
                      <h3 className="text-[19px] font-medium tracking-[-0.02em] text-white">{col.title}</h3>
                      <p className="mt-2 max-w-[330px] text-[13px] leading-[20px] text-white/50">{col.body}</p>
                      <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3 font-mono text-[10px] text-white/45">
                        <span>{col.meta}</span>
                        <motion.span animate={{ opacity: on ? 1 : 0, x: on ? 0 : -3 }} transition={{ duration: 0.2 }} className="text-white/55">
                          INSPECTING
                        </motion.span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 font-mono text-[10px] text-white/45">
            <span>SPECIMEN · expressjs/express + this repository · your clone will differ</span>
            <button onClick={onDemo} className="press inline-flex items-center gap-1 text-white/55 hover:text-white">
              Read the demo repo <ArrowUpRight size={12} />
            </button>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
