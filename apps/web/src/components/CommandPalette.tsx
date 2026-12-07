import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Boxes, CornerDownLeft, GitCommitHorizontal, Lightbulb, MessageCircle, Moon, Search, Settings2, Sparkles, User, GitGraph } from "lucide-react";
import { useApp } from "../store";
import { AUTHORS } from "../lib/data";
import { searchCommits as searchApi } from "../lib/api";
import type { SearchHit } from "@raswar/shared";
import { Kbd, SPRING_FAST, useSurfaceMotion } from "./ui";
import { cn } from "../utils/cn";

interface Item { id: string; group: string; label: string; hint?: string; icon: typeof Search; run: () => void }

export default function CommandPalette() {
  const app = useApp();
  const { palette, setPalette } = app;
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const surfaceMotion = useSurfaceMotion(dialog);
  useEffect(() => { if (palette) { setQ(""); setIdx(0); setHits([]); } }, [palette]);

  useEffect(() => {
    if (!palette) return;
    const query = q.trim();
    const repoId = app.repo?.id;
    if (!query || !repoId) { setHits([]); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchApi(repoId, query, controller.signal)
        .then((response) => { if (!controller.signal.aborted) setHits(response.results); })
        .catch(() => { if (!controller.signal.aborted) setHits([]); });
    }, 120);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [q, palette, app.repo?.id]);

  const items = useMemo<Item[]>(() => {
    const close = () => setPalette(false);
    const go = (fn: () => void) => () => { close(); fn(); };
    const ql = q.toLowerCase().trim();
    const actions: Item[] = [
      { id: "a-h", group: "Go to", label: "History", icon: GitGraph, run: go(() => app.setView("history")) },
      { id: "a-m", group: "Go to", label: "Modules", icon: Boxes, run: go(() => app.setView("modules")) },
      { id: "a-i", group: "Go to", label: "Insights", icon: Lightbulb, run: go(() => app.setView("insights")) },
      { id: "a-r", group: "Actions", label: "Summarize a range…", icon: Sparkles, run: go(() => { app.setView("history"); app.setRange(true); }) },
      { id: "a-c", group: "Actions", label: "Ask a question", hint: "/", icon: MessageCircle, run: go(() => app.setChat(true)) },
      { id: "a-s", group: "Actions", label: "AI settings", icon: Settings2, run: go(() => app.setSettings(true)) },
      { id: "a-t", group: "Actions", label: "Toggle theme", icon: Moon, run: go(app.toggleTheme) },
    ].filter((a) => !ql || a.label.toLowerCase().includes(ql));
    if (!ql) return [...app.commits.slice(0, 4).map((c): Item => ({ id: c.sha, group: "Recent commits", label: c.message, hint: c.sha.slice(0, 7), icon: GitCommitHorizontal, run: go(() => app.selectCommit(c.sha)) })), ...actions];

    const commits = hits.map((hit): Item => ({ id: hit.sha, group: "Commits", label: hit.subject, hint: hit.sha.slice(0, 7), icon: GitCommitHorizontal, run: go(() => app.selectCommit(hit.sha)) }));
    const mods = (app.modules?.modules ?? []).filter((m) => m.label.toLowerCase().includes(ql)).map((m): Item => ({ id: "m-" + m.id, group: "Modules", label: m.label, hint: m.path, icon: Boxes, run: go(() => { app.setView("modules"); app.selectModule(m.id); }) }));
    const authors = Object.entries(AUTHORS).filter(([, a]) => a.name.toLowerCase().includes(ql)).map(([k, a]): Item => ({ id: "u-" + k, group: "Authors", label: `Commits by ${a.name}`, icon: User, run: go(() => { app.resetFilters(); app.setFilters({ author: k }); app.setView("history"); }) }));
    return [...commits, ...mods, ...authors, ...actions];
  }, [q, hits]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setIdx(0); }, [q]);
  useEffect(() => { list.current?.querySelector(`[data-i="${idx}"]`)?.scrollIntoView({ block: "nearest" }); }, [idx]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(items.length - 1, i + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); items[idx]?.run(); }
    else if (e.key === "Escape") setPalette(false);
  };

  let last = "";
  return (
    <AnimatePresence>
      {palette && (
        <motion.div className="fixed inset-0 z-[60] grid place-items-start justify-items-center bg-black/40 p-4 pt-[14vh]" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} onPointerDown={(e) => e.target === e.currentTarget && setPalette(false)}>
          <motion.div ref={dialog} role="dialog" aria-label="Command palette" initial={{ opacity: 0, scale: 0.97, y: -6 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.99, y: -3, transition: { duration: 0.1, ease: "easeOut" } }} transition={SPRING_FAST}
            {...surfaceMotion}
            style={{ transformOrigin: "top center" }}
            className="material-thick shadow-pop w-full max-w-[600px] overflow-hidden rounded-[18px] border-t border-white/40">
            <div className="flex h-14 items-center gap-3 border-b-[0.5px] border-line px-4">
              <Search size={17} className="text-ink-3" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} placeholder="Search commits, files, authors, modules…" aria-label="Search"
                className="h-full flex-1 bg-transparent text-[16px] outline-none placeholder:text-ink-4 focus-visible:outline-none" />
              <Kbd>esc</Kbd>
            </div>
            <div ref={list} className="max-h-[52vh] overflow-y-auto p-2" role="listbox">
              {items.length === 0 && <div className="px-4 py-10 text-center text-[13.5px] text-ink-3">No results for “{q}”. Try an author, a file path, or a keyword from a commit message.</div>}
              {items.map((it, i) => {
                const head = it.group !== last;
                last = it.group;
                return (
                  <div key={it.id + i}>
                    {head && <div className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-[0.05em] text-ink-4 uppercase">{it.group}</div>}
                    <button data-i={i} role="option" aria-selected={i === idx} onMouseMove={() => setIdx(i)} onClick={it.run}
                      className={cn("flex h-10 w-full items-center gap-3 rounded-[10px] px-3 text-left text-[14px]", i === idx ? "bg-hover" : "")}>
                      <it.icon size={15} className="shrink-0 text-ink-3" /><span className="min-w-0 flex-1 truncate">{it.label}</span>
                      {it.hint && <span className="font-mono text-[11.5px] text-ink-4">{it.hint}</span>}
                      {i === idx && <CornerDownLeft size={12} className="text-ink-4" />}
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="flex items-center gap-4 border-t-[0.5px] border-line px-4 py-2 text-[12px] text-ink-3"><span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd>navigate</span><span className="flex items-center gap-1"><Kbd>↵</Kbd>open</span><span className="ml-auto">Indexed with MiniSearch · {app.total || app.commits.length} commits</span></div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
