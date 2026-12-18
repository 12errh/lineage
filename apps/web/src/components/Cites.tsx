import { BadgeCheck, FileText, GitCommitHorizontal, Boxes } from "lucide-react";
import { useApp } from "../store";
import type { Part } from "../lib/chat";
import { cn } from "../utils/cn";

export function useCiteNav() {
  const { selectCommit, setView, selectModule, sha, details } = useApp();
  return (type: "sha" | "file" | "module", v: string, commit?: string) => {
    if (type === "sha") selectCommit(v);
    else if (type === "module") { setView("modules"); selectModule(v); }
    else {
      const target = commit ?? sha;
      if (target) selectCommit(target, v);
      else {
        const found = Object.entries(details).find(([, state]) => state.status === "ready" && state.data.files.some((f) => f.path === v));
        if (found) selectCommit(found[0], v);
      }
    }
  };
}

export function CiteChip({ type, v, verified = true, label, commit }: { type: "sha" | "file" | "module"; v: string; verified?: boolean; label?: string; commit?: string }) {
  const open = useCiteNav();
  const Icon = type === "sha" ? GitCommitHorizontal : type === "file" ? FileText : Boxes;
  const go = () => open(type, v, commit);
  const text = label ?? (type === "file" ? v.split("/").slice(-2).join("/") : type === "sha" ? v.slice(0, 7) : v);
  return (
    <button
      onClick={go}
      title={verified ? `Verified against repo facts · ${v}` : "Unverifiable"}
      className={cn("press mx-0.5 inline-flex h-[20px] translate-y-[-1px] items-center gap-1 rounded-tag border-[0.5px] px-1.5 align-middle text-[12px] leading-none font-medium hover:border-brand hover:text-brand",
        "border-line-strong bg-surface text-ink-2", type !== "module" && "font-mono text-[11.5px]")}
    >
      <Icon size={11} className="text-ink-4" />
      {text}
      {verified && <BadgeCheck size={11} className="text-ok" />}
    </button>
  );
}

export function Parts({ parts }: { parts: Part[] }) {
  return (
    <>
      {parts.map((p, i) => (typeof p === "string" ? <span key={i}>{p}</span> : <CiteChip key={i} type={p.type} v={p.cite} commit={p.commit} />))}
    </>
  );
}

/** Reveal `n` words across parts — citations count as one unit. */
export function sliceParts(parts: Part[], n: number): { parts: Part[]; used: number } {
  const out: Part[] = [];
  let used = 0;
  for (const p of parts) {
    if (used >= n) break;
    if (typeof p !== "string") { out.push(p); used += 1; continue; }
    const words = p.split(/(\s+)/);
    let s = "";
    for (const w of words) {
      if (used >= n) break;
      s += w;
      if (w.trim()) used += 1;
    }
    out.push(s);
  }
  return { parts: out, used };
}
export const countUnits = (parts: Part[]) => parts.reduce<number>((s, p) => s + (typeof p === "string" ? p.split(/\s+/).filter(Boolean).length : 1), 0);
