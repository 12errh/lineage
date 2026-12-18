import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode, type RefObject } from "react";
import { cn } from "../utils/cn";
import { AUTHORS } from "../lib/data";

/** House spring: critically damped (bounce 0). Reserve bounce for momentum-carrying gestures. */
export const SPRING = { type: "spring", bounce: 0, duration: 0.4 } as const;
export const SPRING_FAST = { type: "spring", bounce: 0, duration: 0.28 } as const;
export const SPRING_SHEET = { type: "spring", bounce: 0.15, duration: 0.45 } as const;

/**
 * Drop the expensive backdrop filter while a glass surface is moving, then restore it.
 * The timer is a safety net for interrupted exits, where Motion never reports completion.
 */
export function useSurfaceMotion(ref: RefObject<HTMLElement | null>) {
  const timer = useRef<number | undefined>(undefined);
  const settle = () => {
    window.clearTimeout(timer.current);
    ref.current?.classList.remove("surface-animating");
  };
  const start = () => {
    ref.current?.classList.add("surface-animating");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(settle, 600);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return {
    onAnimationStart: start,
    onAnimationComplete: settle,
    onLayoutAnimationStart: start,
    onLayoutAnimationComplete: settle,
  };
}

export function Logo({ size = 22, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size * 1.06} viewBox="0 0 45 48" className={className} aria-hidden>
      <rect x="0" y="4" width="45" height="9" rx="4.5" className="loader-bar" fill="currentColor" style={{ animation: "none", opacity: 1 }} />
      <rect x="0" y="19.5" width="31" height="9" rx="4.5" fill="currentColor" style={{ opacity: 0.7 }} />
      <rect x="0" y="35" width="17" height="9" rx="4.5" fill="currentColor" style={{ opacity: 0.4 }} />
    </svg>
  );
}

export function Loader({ className }: { className?: string }) {
  return (
    <svg width="45" height="48" viewBox="0 0 45 48" className={className} aria-label="Loading">
      <g fill="#dcdcd8" opacity=".5">
        <rect x="0" y="4" width="45" height="9" rx="4.5" /><rect x="0" y="19.5" width="31" height="9" rx="4.5" /><rect x="0" y="35" width="17" height="9" rx="4.5" />
      </g>
      <rect className="loader-bar" x="0" y="4" width="45" height="9" rx="4.5" fill="currentColor" />
      <rect className="loader-bar" x="0" y="19.5" width="31" height="9" rx="4.5" fill="currentColor" />
      <rect className="loader-bar" x="0" y="35" width="17" height="9" rx="4.5" fill="currentColor" />
    </svg>
  );
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "pill" | "inverse"; size?: "sm" | "md" | "lg" };
export function Button({ variant = "secondary", size = "md", className, ...p }: BtnProps) {
  const v = {
    primary: "bg-ink text-bg hover:opacity-90",
    inverse: "bg-white text-sand-900 hover:bg-sand-100",
    secondary: "bg-surface text-ink border-[0.5px] border-line-strong hover:bg-hover shadow-card",
    ghost: "text-ink-2 hover:bg-hover hover:text-ink",
    pill: "bg-surface text-ink-2 border-[0.5px] border-line-strong hover:bg-hover hover:text-ink rounded-full",
  }[variant];
  const s = { sm: "h-7 px-2.5 text-[13px] gap-1.5", md: "h-8 px-3 text-[13px] gap-1.5", lg: "h-11 px-5 text-[15px] gap-2" }[size];
  return <button {...p} className={cn("press inline-flex shrink-0 select-none items-center justify-center rounded-control-lg font-medium whitespace-nowrap disabled:opacity-40", v, s, className)} />;
}

export function IconButton({ label, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button aria-label={label} title={label} {...p} className={cn("press inline-flex size-8 items-center justify-center rounded-control-lg text-ink-3 hover:bg-hover hover:text-ink", className)}>
      {children}
    </button>
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return <kbd className={cn("inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border-[0.5px] border-line-strong bg-surface-2 px-1 font-sans text-[11px] leading-none font-medium text-ink-3", className)}>{children}</kbd>;
}

export function Tag({ tone = "neutral", children, className }: { tone?: "neutral" | "brand" | "ok" | "warn" | "err" | "info"; children: ReactNode; className?: string }) {
  const t = { neutral: "bg-hover text-ink-2", brand: "bg-brand-soft text-brand", ok: "bg-ok-soft text-ok", warn: "bg-warn-soft text-warn", err: "bg-err-soft text-err", info: "bg-info-soft text-info" }[tone];
  return <span className={cn("inline-flex h-5 items-center gap-1 rounded-tag px-1.5 text-[12px] leading-none font-medium whitespace-nowrap", t, className)}>{children}</span>;
}

export function Avatar({ id, src, size = 20 }: { id: string; src?: string; size?: number }) {
  const a = AUTHORS[id] ?? { name: id, email: "", hue: "#6b6b6b" };
  const [broken, setBroken] = useState(false);
  if (src && !broken) {
    return <img src={src} alt={a.name} title={a.name} width={size} height={size} loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="shrink-0 rounded-full object-cover ring-1 ring-black/10" style={{ width: size, height: size }} />;
  }
  return (
    <span title={a.name} className="inline-flex shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white" style={{ width: size, height: size, background: a.hue, fontSize: size * 0.42 }}>
      {a.name.split(" ").map((x) => x[0]).join("")}
    </span>
  );
}

export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div className={cn("skeleton", className)} style={style} aria-hidden />;
}

export function Segmented<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: { v: T; label: ReactNode }[]; className?: string }) {
  return (
    <div role="tablist" className={cn("inline-flex rounded-control-lg bg-hover p-0.5", className)}>
      {options.map((o) => (
        <button key={o.v} role="tab" aria-selected={value === o.v} onClick={() => onChange(o.v)}
          className={cn("press h-7 rounded-[6px] px-2.5 text-[13px] font-medium", value === o.v ? "bg-surface text-ink shadow-card" : "text-ink-3 hover:text-ink")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Streams `total` units over time; restartable and cancelled on unmount. */
export function useStream(total: number, key: string, { start = 600, per = 38, enabled = true } = {}) {
  const [n, setN] = useState(0);
  const [runId, setRun] = useState(0);
  useEffect(() => {
    setN(0);
    if (!enabled) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let i = 0;
    let t: number;
    const tick = () => { i += 1; setN(i); if (i < total) t = window.setTimeout(tick, per); };
    t = window.setTimeout(reduce ? () => setN(total) : tick, reduce ? 150 : start);
    return () => window.clearTimeout(t);
  }, [key, total, runId, enabled, start, per]);
  return { n, done: n >= total, restart: () => setRun((r) => r + 1) };
}

export function useOutside(ref: React.RefObject<HTMLElement | null>, onOut: () => void, on = true) {
  useEffect(() => {
    if (!on) return;
    const h = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (target?.closest?.("[data-select-panel]")) return;
      if (ref.current && !ref.current.contains(e.target as Node)) onOut();
    };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onOut(); };
    document.addEventListener("pointerdown", h);
    document.addEventListener("keydown", k);
    return () => { document.removeEventListener("pointerdown", h); document.removeEventListener("keydown", k); };
  }, [ref, onOut, on]);
}

export function useCopy() {
  const [copied, set] = useState<string | null>(null);
  const t = useRef<number>(0);
  return { copied, copy: (v: string) => { navigator.clipboard?.writeText(v).catch(() => {}); set(v); window.clearTimeout(t.current); t.current = window.setTimeout(() => set(null), 1400); } };
}
