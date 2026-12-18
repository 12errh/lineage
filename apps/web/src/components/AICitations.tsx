/**
 * Adapted from KokonutUI "AI Inline Citations" v1.0.0 (MIT).
 * https://kokonutui.com/docs/ai/ai-citations
 *
 * Changed for Lineage: no demo data, no external links, project tokens, and
 * citations open the inspector instead of a URL.
 */

import { ArrowUpRight, ChevronDown } from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "../utils/cn";
import { Markdown } from "./Markdown";

export interface CitationSource {
  id: string;
  title: string;
  /** Short label shown in the chip and source row, e.g. a short sha. */
  site?: string;
  /** Evidence shown in the hover card. */
  snippet?: string;
  type: "sha" | "file";
  value: string;
  sha?: string;
}

export interface AnswerPart {
  text: string;
  /** Ids of the sources that back this text. A chip follows it. */
  cite?: string[];
}

interface AICitationsProps {
  parts: AnswerPart[];
  sources: CitationSource[];
  className?: string;
  onOpenSource: (source: CitationSource) => void;
}

const EASE_OUT = [0.23, 1, 0.32, 1] as const;
const CARD_WIDTH = 288;
const OPEN_DELAY_MS = 120;
const CLOSE_DELAY_MS = 90;
/** After a preview closes, the next one within this window opens at once. */
const WARM_MS = 400;
/** Height to assume for a preview that hasn't been measured yet. */
const CARD_GUESS = 200;
const LAST_WORD = /\S+\s*$/;

const siteOf = (source: CitationSource) => source.site ?? source.title;

/** Soft tints for the monograms. A source keeps its tint everywhere it shows. */
const MONOGRAM_TINTS = [
  "bg-brand-soft text-brand",
  "bg-ok-soft text-ok",
  "bg-warn-soft text-warn",
  "bg-info-soft text-info",
  "bg-err-soft text-err",
];

function siteTints(sources: CitationSource[]) {
  const tints = new Map<string, string>();
  for (const source of sources) {
    const site = siteOf(source);
    if (!tints.has(site))
      tints.set(site, MONOGRAM_TINTS[tints.size % MONOGRAM_TINTS.length]);
  }
  return tints;
}

function Monogram({
  source,
  tint,
  className,
}: {
  source: CitationSource;
  tint?: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-[4px] text-[9px] font-semibold uppercase",
        tint ?? MONOGRAM_TINTS[0],
        className,
      )}
    >
      {source.type === "sha" ? "C" : "F"}
    </span>
  );
}

interface Preview {
  /** Index of the cited part the chip belongs to. */
  part: number;
  x: number;
  y: number;
  /** Opens under the chip when there is no room above it on screen. */
  below: boolean;
}

/**
 * Opens a preview after a short hover, and lets it glide from chip to chip
 * without re-entering while the user moves along a sentence.
 */
function usePreview() {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [warm, setWarm] = useState(false);
  const openTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);
  const lastClosed = useRef(0);

  const clear = useCallback(() => {
    clearTimeout(openTimer.current ?? undefined);
    clearTimeout(closeTimer.current ?? undefined);
  }, []);

  const show = useCallback(
    (next: Preview, immediate = false) => {
      clear();
      const isWarm =
        preview !== null || Date.now() - lastClosed.current < WARM_MS;
      if (immediate || isWarm) {
        setWarm(preview !== null);
        setPreview(next);
        return;
      }
      openTimer.current = window.setTimeout(() => {
        setWarm(false);
        setPreview(next);
      }, OPEN_DELAY_MS);
    },
    [preview, clear],
  );

  const hide = useCallback(
    (immediate = false) => {
      clear();
      const close = () => {
        lastClosed.current = Date.now();
        setPreview(null);
      };
      if (immediate) {
        close();
        return;
      }
      closeTimer.current = window.setTimeout(close, CLOSE_DELAY_MS);
    },
    [clear],
  );

  useEffect(() => clear, [clear]);

  return { preview, warm, show, hide };
}

export default function AICitations({
  parts,
  sources,
  className,
  onOpenSource,
}: AICitationsProps) {
  const { preview, warm, show, hide } = usePreview();
  const [hoveredSource, setHoveredSource] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const previewId = useId();
  const listId = useId();

  const byId = new Map(sources.map((source) => [source.id, source]));
  const tints = siteTints(sources);
  // Sources numbered in the order the answer first cites them.
  const order: string[] = [];
  for (const part of parts) {
    for (const id of part.cite ?? []) {
      if (!order.includes(id) && byId.has(id)) order.push(id);
    }
  }
  const cited = order
    .map((id) => byId.get(id))
    .filter((source): source is CitationSource => Boolean(source));

  const cardRef = useRef<HTMLDivElement>(null);
  const cardHeight = useRef(CARD_GUESS);
  const place = (index: number, chip: HTMLElement): Preview => {
    const rect = chip.getBoundingClientRect();
    const width = Math.min(CARD_WIDTH, window.innerWidth - 16);
    const left = rect.left + rect.width / 2 - width / 2;
    // The preview portals to the body, so it cannot be clipped by the chat
    // scroller. Open below when there is no room above.
    const below = rect.top < cardHeight.current + 16;
    return {
      part: index,
      x: Math.min(Math.max(8, left), window.innerWidth - width - 8),
      y: below ? rect.bottom + 8 : rect.top - 8,
      below,
    };
  };

  // Remember how tall the open preview is, to decide the next one's side.
  useLayoutEffect(() => {
    if (preview && cardRef.current)
      cardHeight.current = cardRef.current.offsetHeight;
  });

  const active = preview ? parts[preview.part] : null;
  const activeSources = (active?.cite ?? [])
    .map((id) => byId.get(id))
    .filter((source): source is CitationSource => Boolean(source));

  // Escape, or a press anywhere but a chip, closes a preview opened by
  // keyboard or tap. iOS doesn't focus a tapped button, so blur alone would
  // leave a tapped preview open.
  useEffect(() => {
    if (!preview) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide(true);
    };
    const onPointer = (event: PointerEvent) => {
      if (!(
        event.target instanceof Element &&
        event.target.closest("[data-citation-chip]")
      ))
        hide(true);
    };
    const onScroll = () => hide(true);
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [preview, hide]);

  return (
    <MotionConfig reducedMotion="user">
      <div className={cn("relative w-full", className)}>
        <div className="text-pretty text-[14px] leading-[22px] text-ink">
          {parts.map((part, index) => {
            const partSources = (part.cite ?? [])
              .map((id) => byId.get(id))
              .filter((source): source is CitationSource => Boolean(source));
            if (partSources.length === 0)
              return <Markdown key={index} text={part.text} />;

            const first = partSources[0]!;
            const isActive = preview?.part === index;
            const isLinked = partSources.some(
              (source) => source.id === hoveredSource,
            );
            // The claim a chip supports lights up while it's previewed.
            const claim = cn(
              "rounded-[3px] underline decoration-1 underline-offset-4 transition-[background-color,text-decoration-color] duration-150",
              isActive || isLinked
                ? "bg-brand-soft underline decoration-brand/50"
                : "bg-transparent underline decoration-transparent",
            );
            // The last word rides with the chip, so a chip never starts a
            // line on its own.
            const tail = part.text.match(LAST_WORD)?.[0].trimEnd() ?? "";
            const head = part.text.slice(0, part.text.length - tail.length);
            return (
              <span key={index}>
                {head && <span className={claim}>{head}</span>}
                <span className="whitespace-nowrap">
                  {tail && <span className={claim}>{tail}</span>}
                  {"\u00a0"}
                  <button
                    aria-describedby={isActive ? previewId : undefined}
                    aria-label={`Sources: ${partSources.map(siteOf).join(", ")}`}
                    className={cn(
                      "inline-flex h-5 translate-y-[-1px] items-center gap-1 rounded-full py-0 pr-1.5 pl-0.5 align-middle text-[11px] font-medium outline-hidden transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-brand/40",
                      isActive || isLinked
                        ? "bg-ink text-bg"
                        : "bg-hover text-ink-2 hover:bg-line",
                    )}
                    data-citation-chip=""
                    onBlur={() => hide(true)}
                    // Focus already opened it for mouse and keyboard; a tap
                    // on touch opens it here. Blur or Escape closes it.
                    onClick={(event) =>
                      show(place(index, event.currentTarget), true)
                    }
                    onFocus={(event) =>
                      show(place(index, event.currentTarget), true)
                    }
                    onPointerEnter={(event) => {
                      if (event.pointerType === "mouse")
                        show(place(index, event.currentTarget));
                    }}
                    onPointerLeave={(event) => {
                      if (event.pointerType === "mouse") hide();
                    }}
                    type="button"
                  >
                    <Monogram
                      className="size-4 rounded-full"
                      source={first}
                      tint={tints.get(siteOf(first))}
                    />
                    {siteOf(first)}
                    {partSources.length > 1 && (
                      <span className="opacity-60">
                        +{partSources.length - 1}
                      </span>
                    )}
                  </button>
                </span>
              </span>
            );
          })}
        </div>

        {/* One preview for every chip. It glides between chips once open,
            and fades in fresh after a pause. */}
        {createPortal(
          <AnimatePresence>
            {preview && activeSources.length > 0 && (
              <motion.div
                animate={{ opacity: 1, scale: 1, x: preview.x, y: preview.y }}
                className="pointer-events-none fixed top-0 left-0 z-50"
                exit={{
                  opacity: 0,
                  scale: 0.97,
                  transition: { duration: 0.1, ease: EASE_OUT },
                }}
                id={previewId}
                initial={{
                  opacity: 0,
                  scale: 0.97,
                  x: preview.x,
                  y: preview.y,
                }}
                role="tooltip"
                style={{
                  transformOrigin: "50% 0%",
                  width: Math.min(CARD_WIDTH, window.innerWidth - 16),
                }}
                transition={{
                  opacity: { duration: 0.14, ease: EASE_OUT },
                  scale: { duration: 0.14, ease: EASE_OUT },
                  x: warm
                    ? { duration: 0.22, ease: EASE_OUT }
                    : { duration: 0 },
                  y: warm
                    ? { duration: 0.22, ease: EASE_OUT }
                    : { duration: 0 },
                }}
              >
                <div
                  className={cn(
                    "rounded-card border-[0.5px] border-line-strong bg-surface p-1 shadow-pop",
                    !preview.below && "-translate-y-full",
                  )}
                  ref={cardRef}
                >
                  <AnimatePresence initial={false} mode="popLayout">
                    <motion.div
                      animate={{ opacity: 1, filter: "blur(0px)" }}
                      exit={{ opacity: 0, filter: "blur(2px)" }}
                      initial={{ opacity: 0, filter: "blur(2px)" }}
                      key={preview.part}
                      transition={{ duration: 0.16, ease: EASE_OUT }}
                    >
                      {activeSources.map((source) => (
                        <div
                          className="rounded-control-lg p-2.5"
                          key={source.id}
                        >
                          <div className="flex items-center gap-1.5 text-xs text-ink-3">
                            <Monogram
                              source={source}
                              tint={tints.get(siteOf(source))}
                            />
                            <span className="truncate">{siteOf(source)}</span>
                            <span className="ml-auto shrink-0 tabular-nums">
                              {order.indexOf(source.id) + 1}
                            </span>
                          </div>
                          <p className="mt-1.5 text-sm leading-snug font-medium text-ink">
                            {source.title}
                          </p>
                          {source.snippet && (
                            <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-ink-3">
                              {source.snippet}
                            </p>
                          )}
                        </div>
                      ))}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )}

        {cited.length > 0 && (
          <div className="mt-2">
            <button
              aria-controls={listId}
              aria-expanded={listOpen}
              className="group/sources flex items-center gap-2 rounded-full py-1 pr-2.5 pl-1 text-xs text-ink-3 outline-hidden transition-colors duration-150 hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand/40"
              onClick={() => setListOpen((open) => !open)}
              type="button"
            >
              <span className="flex -space-x-1">
                {cited.slice(0, 4).map((source) => (
                  <Monogram
                    className="size-5 rounded-full ring-2 ring-surface"
                    key={source.id}
                    source={source}
                    tint={tints.get(siteOf(source))}
                  />
                ))}
              </span>
              {cited.length} source{cited.length === 1 ? "" : "s"}
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  "size-3.5 text-ink-4 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)]",
                  listOpen && "rotate-180",
                )}
              />
            </button>
            <AnimatePresence initial={false}>
              {listOpen && (
                <motion.ol
                  animate={{ height: "auto", opacity: 1 }}
                  className="overflow-hidden"
                  exit={{ height: 0, opacity: 0 }}
                  id={listId}
                  initial={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.22, ease: EASE_OUT }}
                >
                  {cited.map((source, index) => (
                    <li className="pt-1 first:pt-2" key={source.id}>
                      <button
                        className="group/source flex w-full items-center gap-2.5 rounded-control-lg px-2 py-1.5 text-left outline-hidden transition-colors duration-150 hover:bg-hover focus-visible:ring-2 focus-visible:ring-brand/40"
                        onBlur={() => setHoveredSource(null)}
                        onClick={() => onOpenSource(source)}
                        onFocus={() => setHoveredSource(source.id)}
                        onPointerEnter={() => setHoveredSource(source.id)}
                        onPointerLeave={() => setHoveredSource(null)}
                        type="button"
                      >
                        <span className="w-3 shrink-0 text-right text-xs text-ink-4 tabular-nums">
                          {index + 1}
                        </span>
                        <Monogram
                          source={source}
                          tint={tints.get(siteOf(source))}
                        />
                        <span className="min-w-0 flex-1 truncate text-sm text-ink">
                          {source.title}
                        </span>
                        <span className="hidden shrink-0 text-xs text-ink-4 sm:inline">
                          {source.site}
                        </span>
                        <ArrowUpRight
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-ink-4 transition-colors duration-150 group-hover/source:text-ink-2"
                        />
                      </button>
                    </li>
                  ))}
                </motion.ol>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>
    </MotionConfig>
  );
}
