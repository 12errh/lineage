import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUp, Boxes, Check, Copy, GitCommitHorizontal, GitCompare, Globe2, Loader2, MessageCircle, ShieldQuestion, Sparkles, X } from "lucide-react";
import { useApp } from "../store";
import { ask, SUGGESTIONS, type ChatAnswer, type Scope } from "../lib/chat";
import { Parts, countUnits, sliceParts, useCiteNav } from "./Cites";
import AICitations, { type CitationSource } from "./AICitations";
import { IconButton, Kbd, SPRING, SPRING_FAST, Tag, useStream } from "./ui";
import { cn } from "../utils/cn";

interface Msg { id: number; role: "user" | "ai"; text?: string; a?: ChatAnswer; scope?: Scope }

function AiMessage({ a, onTick }: { a: ChatAnswer; onTick: () => void }) {
  const { llm } = useApp();
  const open = useCiteNav();
  const total = useMemo(() => countUnits(a.kind === "answer" ? [a.text] : a.parts), [a]);
  const [phase, setPhase] = useState(0);
  const modelCalled = a.usedModel;
  useEffect(() => { const t = [setTimeout(() => setPhase(1), 450), setTimeout(() => setPhase(2), 900)]; return () => t.forEach(clearTimeout); }, []);
  const stream = useStream(total, "a", { start: modelCalled ? 1000 : 700, per: 28 });
  useEffect(onTick, [stream.n, phase]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = sliceParts(a.kind === "answer" ? [a.text] : a.parts, stream.n).parts;
  const cited = useMemo(() => {
    if (a.kind !== "answer" || a.citations.length === 0) return null;
    const sources: CitationSource[] = [];
    const ids: string[] = [];
    const add = (source: CitationSource) => {
      if (ids.includes(source.id)) return;
      ids.push(source.id);
      sources.push(source);
    };
    for (const citation of a.citations.slice(0, 4)) {
      add({
        id: `sha:${citation.sha}`,
        title: `Commit ${citation.sha.slice(0, 7)}`,
        site: citation.sha.slice(0, 7),
        snippet: citation.files.length > 0 ? citation.files.slice(0, 3).join(" · ") : "Verified against the repository",
        type: "sha",
        value: citation.sha,
      });
      for (const file of citation.files.slice(0, 2)) {
        add({
          id: `file:${file}`,
          title: file.split("/").pop() ?? file,
          site: file.split("/").slice(-2).join("/"),
          snippet: file,
          type: "file",
          value: file,
          sha: citation.sha,
        });
      }
    }
    // The body renders as markdown; the citation chip row is its own part.
    return { parts: [{ text: a.text }, { text: "", cite: ids }], sources };
  }, [a]);
  const ai = llm.status === "reachable";
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(a.text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      /* Clipboard can be unavailable outside a secure context. */
    }
  };

  return (
    <div className="max-w-[92%]">
      {stream.n === 0 ? (
        <div className="flex items-center gap-2 text-[13px] text-ink-3" aria-live="polite">
          <Loader2 size={13} className="animate-spin text-brand" />
          {phase === 0 ? `Scope: ${a.scopeLabel}` : phase === 1 ? `Searching ${a.searched} ${a.searched === 1 ? "item" : "items"} · ${a.method}` : a.kind === "insufficient" ? "Checking evidence" : "Verifying citations"}
        </div>
      ) : a.kind === "insufficient" ? (
        <div className="rounded-[12px] border-[0.5px] border-line-strong bg-hover px-3.5 py-3">
          <div className="mb-1 flex items-center gap-1.5 text-[12.5px] font-semibold"><ShieldQuestion size={14} className="text-ink-3" />Not enough evidence</div>
          <p className="text-[13.5px] leading-[20px] text-ink-2"><Parts parts={shown} />{!stream.done && <span className="caret" />}</p>
        </div>
      ) : stream.done && cited ? (
        <AICitations parts={cited.parts} sources={cited.sources} onOpenSource={(source) => open(source.type, source.value, source.sha)} />
      ) : (
        <p className="text-[14px] leading-[22px]"><Parts parts={shown} />{!stream.done && <span className="caret" />}</p>
      )}
      {stream.done && (
        <motion.div initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} transition={SPRING} className="mt-2 flex flex-wrap items-center gap-1.5 text-[12px] text-ink-3">
          <Tag tone={a.kind === "insufficient" ? "neutral" : "ok"}>{a.kind === "insufficient" ? "No answer in evidence" : <><Check size={10} strokeWidth={3} />Citations verified</>}</Tag>
          <span>Searched {a.searched.toLocaleString()} · {a.method}</span>
          {a.kind === "answer" && <Tag tone={ai && a.usedModel ? "brand" : "neutral"}>{ai && a.usedModel ? <><Sparkles size={10} />AI</> : "Heuristic"}</Tag>}
          {a.kind === "answer" && (
            <button type="button" onClick={copy} aria-label={copied ? "Copied answer" : "Copy answer"}
              className="press ml-auto flex h-6 items-center gap-1 rounded-full border-[0.5px] border-line-strong bg-surface px-2 text-[11.5px] text-ink-3 hover:text-ink">
              {copied ? <Check size={11} /> : <Copy size={11} />}{copied ? "Copied" : "Copy"}
            </button>
          )}
        </motion.div>
      )}
    </div>
  );
}

export default function ChatDock() {
  const { chat, setChat, scope, setScopeKind, rangeScope, mod, sha, view, repo } = useApp();
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [val, setVal] = useState("");
  const [thinking, setThinking] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useRef(0);
  // The dock morphs through Motion layout projection, which does not emit animation
  // callbacks. Keep the expensive glass blur off for the morph window, then restore it.
  const [morphing, setMorphing] = useState(false);
  const exitSurface = useRef<HTMLElement | null>(null);
  const settleTimer = useRef(0);
  const holdSurface = (ms: number) => {
    setMorphing(true);
    window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => {
      setMorphing(false);
      exitSurface.current?.classList.remove("surface-animating");
      exitSurface.current = null;
    }, ms);
  };
  useLayoutEffect(() => {
    // AnimatePresence freezes the exiting panel with its previous className, so the
    // class prop alone never reaches the closing surface. Mark the live node directly.
    if (!chat) {
      const el = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Chat"]');
      if (el) { exitSurface.current = el; el.classList.add("surface-animating"); }
    }
    holdSurface(520);
    return () => window.clearTimeout(settleTimer.current);
  }, [chat]);
  // The dock glides to a new column when the workspace tab changes; keep the glass
  // blur off during the slide so the horizontal motion stays composited.
  const firstView = useRef(true);
  useEffect(() => {
    if (firstView.current) { firstView.current = false; return; }
    holdSurface(440);
  }, [view]);
  const [shift, setShift] = useState(0);
  useEffect(() => {
    const place = () => {
      if (window.innerWidth < 1024) { setShift(0); return; }
      const reserve = view === "history" ? 470 : view === "modules" ? 400 : 0;
      const panel = 600;
      const maxShift = Math.max(0, (window.innerWidth - panel) / 2 - 16);
      setShift(-Math.min(reserve / 2, maxShift));
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [view]);
  const morph = morphing ? "surface-animating" : undefined;
  const scroll = () => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; };

  useEffect(() => { if (chat) setTimeout(() => input.current?.focus(), 150); }, [chat]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "/" && !/input|textarea|select/i.test((e.target as HTMLElement).tagName)) { e.preventDefault(); setChat(true); }
      if (e.key === "Escape" && chat && !(e.target as HTMLElement).closest("[role=dialog]")) setChat(false);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [chat, setChat]);

  const send = async (q = val) => {
    const t = q.trim();
    if (!t || !repo || thinking) return;
    const namesRepo = /\b(repo|repository|project|codebase)\b/i.test(t);
    const deicticCommit =
      /\b(this|that|the)\s+(commit|change)\b/i.test(t) ||
      (!namesRepo && /\bwho\s+(authored|author\w*|wrote|made|committed)\s+(it|this|that)\b/i.test(t));
    const s: Scope = scope.kind === "global" && sha && deicticCommit ? { kind: "commit", sha } : scope;
    setMsgs((m) => [...m, { id: ++id.current, role: "user", text: t }]);
    setVal("");
    setThinking(true);
    setTimeout(scroll, 30);
    const a = await ask(t, s, repo.id);
    setMsgs((m) => [...m, { id: ++id.current, role: "ai", a, scope: s }]);
    setThinking(false);
    setTimeout(scroll, 30);
  };
  const changeScope = (k: Scope["kind"]) => {
    if (k !== scope.kind) setScopeKind(k);
  };

  const shortSha = sha ? sha.slice(0, 7) : "commit";
  const rangeLabel = rangeScope ? `${rangeScope.from.slice(0, 7)}..${rangeScope.to.slice(0, 7)}` : null;
  const scopes: { k: Scope["kind"]; label: string; icon: typeof Globe2; off?: boolean }[] = [
    { k: "global", label: "Repository", icon: Globe2 },
    { k: "commit", label: shortSha, icon: GitCommitHorizontal },
    { k: "module", label: mod ?? "module", icon: Boxes, off: !mod },
    ...(rangeLabel ? [{ k: "range" as const, label: rangeLabel, icon: GitCompare }] : []),
  ];
  // Modules keeps a control strip along the bottom edge; lift the dock above it.
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-30 flex justify-center px-3">
      <motion.div className="flex justify-center" animate={{ x: shift, y: view === "modules" ? -64 : 0 }} transition={SPRING}>
      <AnimatePresence mode="popLayout" initial={false}>
        {!chat ? (
          <motion.button key="pill" layoutId="dock" onClick={() => setChat(true)} transition={SPRING} style={{ borderRadius: 999 }}
            className={cn("material-thick shadow-pop press pointer-events-auto flex h-12 w-[min(440px,100%)] items-center gap-3 border-[0.5px] border-line-strong pr-3 pl-4 text-left text-[14px] text-ink-3 hover:text-ink", morph)}>
            <MessageCircle size={16} />Ask about this {scope.kind === "global" ? "repository" : scope.kind === "range" ? "range" : scope.kind}…<Kbd className="ml-auto">/</Kbd>
          </motion.button>
        ) : (
          <motion.div key="panel" layoutId="dock" transition={SPRING} style={{ borderRadius: 20 }} role="dialog" aria-label="Chat"
            className={cn("material-thick shadow-pop pointer-events-auto flex max-h-[min(620px,70vh)] w-[min(600px,100%)] flex-col overflow-hidden border-[0.5px] border-line-strong", morph)}>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.1 }} className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center gap-1.5 px-3 pt-3">
                <div className="flex items-center gap-0.5 rounded-full bg-hover p-0.5" role="tablist" aria-label="Chat scope">
                  {scopes.map((s) => (
                    <button key={s.k} role="tab" aria-selected={scope.kind === s.k} disabled={s.off} onClick={() => changeScope(s.k)} title={s.off ? "Select a module first" : `Scope to ${s.label}`}
                      className={cn("press relative flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12.5px] disabled:opacity-35", scope.kind === s.k ? "text-ink" : "text-ink-3 hover:text-ink")}>
                      {scope.kind === s.k && <motion.span layoutId="scope-pill" transition={SPRING_FAST} className="shadow-card absolute inset-0 rounded-full border-[0.5px] border-line-strong bg-surface" />}
                      <s.icon size={12} className="relative" /><span title={s.k === "commit" ? sha : s.k === "module" ? mod ?? undefined : undefined} className={cn("relative truncate", s.k === "module" ? "max-w-[112px]" : "", s.k !== "global" && "font-mono text-[11.5px]")}>{s.label}</span>
                    </button>
                  ))}
                </div>
                <IconButton label="Close chat" className="ml-auto" onClick={() => setChat(false)}><X size={16} /></IconButton>
              </div>

              <div ref={scroller} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4" aria-live="polite">
                {msgs.length === 0 && (
                  <div className="py-4 text-center">
                    <div className="mx-auto mb-3 grid size-10 place-items-center rounded-full bg-brand-soft text-brand"><Sparkles size={17} /></div>
                    <h3 className="text-[15px] font-semibold">Ask with receipts</h3>
                    <p className="mx-auto mt-1 max-w-[340px] text-[13px] leading-[19px] text-ink-3">Answers are grounded in {scope.kind === "global" ? "commit history and the module graph" : scope.kind === "commit" ? `commit ${shortSha} only` : scope.kind === "range" ? `the ${rangeLabel} range only` : `files in ${mod} only`}. If the evidence isn't there, I'll say so.</p>
                  </div>
                )}
                {thinking && (
                  <div className="flex items-center gap-2 text-[13px] text-ink-3" aria-live="polite">
                    <Loader2 size={13} className="animate-spin text-brand" />
                    Checking evidence in {scope.kind === "global" ? "the repository" : scope.kind === "commit" ? `commit ${sha?.slice(0, 7)}` : scope.kind === "range" ? `range ${rangeLabel}` : `module ${mod}`}…
                  </div>
                )}
                {msgs.map((m) =>
                  m.role === "user" ? (
                    <motion.div key={m.id} initial={{ opacity: 0, y: 8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={SPRING_FAST} className="flex justify-end">
                      <div className="max-w-[85%] rounded-[16px] rounded-br-[6px] bg-hover px-3.5 py-2 text-[14px] leading-[21px]">{m.text}</div>
                    </motion.div>
                  ) : (
                    <motion.div key={m.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={SPRING_FAST}><AiMessage a={m.a!} onTick={scroll} /></motion.div>
                  ),
                )}
              </div>

              <div className="scrollbar-none flex gap-1.5 overflow-x-auto px-3 pb-2">
                {SUGGESTIONS[scope.kind].map((s) => (
                  <button key={s} onClick={() => send(s)} className="press h-7 shrink-0 rounded-full border-[0.5px] border-line-strong bg-surface px-3 text-[12.5px] text-ink-2 hover:bg-hover hover:text-ink">{s}</button>
                ))}
              </div>
              <form onSubmit={(e) => { e.preventDefault(); send(); }} className="flex items-center gap-2 px-3 pb-3">
                <input ref={input} value={val} onChange={(e) => setVal(e.target.value)} placeholder={`Ask about ${scope.kind === "global" ? "the repository" : scope.kind === "commit" ? `commit ${shortSha}` : scope.kind === "range" ? `range ${rangeLabel}` : `${mod}`}…`} aria-label="Ask a question"
                  className="h-11 min-w-0 flex-1 rounded-full border-[0.5px] border-line-strong bg-surface px-4 text-[14px] outline-none placeholder:text-ink-4 focus:border-brand" />
                <button type="submit" disabled={!val.trim()} aria-label="Send" className="press grid size-11 shrink-0 place-items-center rounded-full bg-ink text-bg disabled:opacity-30"><ArrowUp size={17} /></button>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      </motion.div>
    </div>
  );
}
