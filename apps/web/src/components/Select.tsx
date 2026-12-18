import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "../utils/cn";
import { SPRING_FAST } from "./ui";

export type SelectOption = {
  value: string;
  label: string;
  /** Secondary line inside the menu. */
  hint?: string;
  /** Right-aligned mono detail inside the menu (sha, count). */
  meta?: string;
  /** Optional text shown on the trigger instead of `label`. */
  triggerLabel?: string;
  /** Options sharing a group render under one heading, in first-seen order. */
  group?: string;
};

type Props = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  variant?: "filter" | "field";
  /** Tints the filter trigger as an applied filter. */
  active?: boolean;
  placeholder?: string;
  className?: string;
};

type Place = { left: number; width: number; top?: number; bottom?: number; maxHeight: number; above: boolean };

const PANEL_MIN = 224;
const PANEL_MAX = 360;
const PANEL_GAP = 6;
const EDGE = 8;

function place(trigger: HTMLElement): Place {
  const r = trigger.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(Math.max(r.width, PANEL_MIN), PANEL_MAX, vw - EDGE * 2);
  const below = vh - r.bottom - EDGE;
  const above = r.top - EDGE;
  // Flip only when the menu genuinely fits better upwards.
  const up = below < 200 && above > below;
  return {
    left: Math.min(Math.max(EDGE, r.left), vw - width - EDGE),
    width,
    ...(up ? { bottom: vh - r.top + PANEL_GAP } : { top: r.bottom + PANEL_GAP }),
    maxHeight: Math.max(160, Math.min(320, (up ? above : below) - PANEL_GAP)),
    above: up,
  };
}

/**
 * The app's select: a native-sized trigger that opens a floating card. The card
 * is portalled so modal scroll containers cannot clip it.
 */
export function Select({ label, value, onChange, options, variant = "field", active = false, placeholder, className }: Props) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<Place | null>(null);
  const [activeIdx, setActiveIdx] = useState(-1);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const listId = `${id}-list`;

  const selectedIdx = options.findIndex((o) => o.value === value);
  const selected = selectedIdx >= 0 ? options[selectedIdx] : undefined;
  const groups = useMemo(() => {
    const out: { name?: string; items: { option: SelectOption; idx: number }[] }[] = [];
    options.forEach((option, idx) => {
      const tail = out[out.length - 1];
      if (tail && tail.name === option.group) tail.items.push({ option, idx });
      else out.push({ name: option.group, items: [{ option, idx }] });
    });
    return out;
  }, [options]);

  const measure = () => {
    if (triggerRef.current) setPos(place(triggerRef.current));
  };

  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    measure();
    setActiveIdx(selectedIdx >= 0 ? selectedIdx : options.findIndex((o) => o.value === ""));
    const onScroll = (e: Event) => { if (!panelRef.current?.contains(e.target as Node)) measure(); };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", measure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (triggerRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); triggerRef.current?.focus(); } };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  useEffect(() => {
    if (!open || activeIdx < 0) return;
    document.getElementById(`${id}-opt-${activeIdx}`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeIdx, id]);

  const commit = (idx: number) => {
    const option = options[idx];
    if (!option) return;
    onChange(option.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const move = (delta: number) => {
    if (!options.length) return;
    // Nothing active yet: ArrowDown starts at the top, ArrowUp at the bottom.
    const from = activeIdx >= 0 ? activeIdx : delta > 0 ? -1 : 0;
    setActiveIdx((from + delta + options.length) % options.length);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp":
        e.preventDefault();
        if (!open) { setOpen(true); return; }
        move(e.key === "ArrowDown" ? 1 : -1);
        return;
      case "Home":
        if (open) { e.preventDefault(); setActiveIdx(0); }
        return;
      case "End":
        if (open) { e.preventDefault(); setActiveIdx(options.length - 1); }
        return;
      case "Enter":
      case " ":
        e.preventDefault();
        if (open) { if (activeIdx >= 0) commit(activeIdx); }
        else setOpen(true);
        return;
      case "Escape":
        if (open) { e.preventDefault(); setOpen(false); }
        return;
      case "Tab":
        setOpen(false);
        return;
    }
  };

  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      role="combobox"
      aria-label={label}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={open ? listId : undefined}
      aria-activedescendant={open && activeIdx >= 0 ? `${id}-opt-${activeIdx}` : undefined}
      onClick={() => setOpen((v) => !v)}
      onKeyDown={onKeyDown}
      className={cn(
        "press inline-flex items-center gap-2 text-left outline-none",
        variant === "filter"
          ? "h-8 rounded-control-lg border-[0.5px] border-line-strong bg-surface pr-2 pl-2.5 text-[13px] text-ink-2 hover:bg-hover focus-visible:border-brand"
          : "h-9 w-full justify-between rounded-control-lg border-[0.5px] border-line-strong bg-surface px-2.5 text-[13px] focus-visible:border-brand",
        variant === "filter" && active && "border-brand text-brand",
        open && "border-brand",
        className,
      )}
    >
      <span className="truncate">{selected ? (selected.triggerLabel ?? selected.label) : (placeholder ?? label)}</span>
      <ChevronDown size={13} className={cn("shrink-0 text-ink-4 transition-transform duration-200", open && "rotate-180")} />
    </button>
  );

  const panel = createPortal(
    <AnimatePresence>
      {open && pos && (
        <motion.div
          ref={panelRef}
          role="listbox"
          id={listId}
          aria-label={label}
          data-select-panel
          initial={{ opacity: 0, y: pos.above ? 4 : -4, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: pos.above ? 2 : -2, scale: 0.985, transition: { duration: 0.12 } }}
          transition={SPRING_FAST}
          style={{ left: pos.left, width: pos.width, maxHeight: pos.maxHeight, top: pos.top, bottom: pos.bottom, transformOrigin: pos.above ? "bottom left" : "top left" }}
          className="fixed z-[70] overflow-y-auto overscroll-contain rounded-[12px] border-[0.5px] border-line-strong bg-surface p-1 shadow-pop"
        >
          <div>
            {groups.map((group, gi) => (
              <div key={group.name ?? `group-${gi}`}>
                {group.name && (
                  <div className="px-2 pt-2 pb-1 text-[10.5px] font-medium tracking-[0.08em] text-ink-4 uppercase">{group.name}</div>
                )}
                {group.items.map(({ option, idx }) => {
                  const isSelected = option.value === value;
                  return (
                    <button
                      key={option.value}
                      id={`${id}-opt-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      tabIndex={-1}
                      onPointerEnter={() => setActiveIdx(idx)}
                      onClick={() => commit(idx)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[13px]",
                        idx === activeIdx ? "bg-hover text-ink" : "text-ink-2",
                        isSelected && "text-ink",
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{option.label}</span>
                        {option.hint && <span className="block truncate text-[11.5px] text-ink-4">{option.hint}</span>}
                      </span>
                      {option.meta && <span className="shrink-0 font-mono text-[11px] text-ink-4 tabular-nums">{option.meta}</span>}
                      <span className="grid size-3.5 shrink-0 place-items-center">{isSelected && <Check size={13} className="text-brand" />}</span>
                    </button>
                  );
                })}
              </div>
            ))}
            {!options.length && <div className="px-2 py-2 text-[12.5px] text-ink-4">Nothing to choose yet.</div>}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );

  return <>{trigger}{panel}</>;
}
