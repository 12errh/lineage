import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, CircleAlert, Eye, EyeOff, KeyRound, Loader2, RefreshCw, RotateCcw, Settings2, X } from "lucide-react";
import type { LlmStatus } from "@raswar/shared";
import { useApp } from "../store";
import { Button, IconButton, SPRING_FAST, useSurfaceMotion } from "./ui";
import { applyLlmSettings, getLlmModels, resetLlmSettings } from "../lib/api";
import { cn } from "../utils/cn";
import { Select } from "./Select";

const MODELS = ["openai/gpt-oss-120b", "llama-3.3-70b-versatile", "qwen/qwen3-32b", "moonshotai/kimi-k2-instruct"];

export function AiStatusDot({ status }: { status: string }) {
  const c = status === "reachable" ? "bg-ok" : status === "unreachable" ? "bg-err" : status === "checking" ? "bg-warn" : "bg-ink-4";
  return (
    <span className="relative flex size-2">
      {status === "reachable" && <span className="absolute inset-0 rounded-full bg-ok" style={{ animation: "pulse-ring 2.4s ease-out infinite" }} />}
      <span className={cn("relative size-2 rounded-full", c)} />
    </span>
  );
}

export function SettingsDialog() {
  const { settings, setSettings, llm, setLlm, runtime, flash } = useApp();
  const ref = useRef<HTMLDivElement>(null);
  const surfaceMotion = useSurfaceMotion(ref);
  const [key, setKey] = useState("");
  const [show, setShow] = useState(false);
  const [model, setModel] = useState(llm.model || MODELS[0]);
  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [base, setBase] = useState(llm.baseUrl);
  useEffect(() => {
    if (!settings) return;
    setBase(llm.baseUrl);
    setModel(llm.model || MODELS[0]);
  }, [settings, llm.baseUrl, llm.model]);
  useEffect(() => {
    if (!settings) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setSettings(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settings, setSettings]);

  const fetchModels = async () => {
    setLoadingModels(true);
    try {
      const response = await getLlmModels();
      setModels(response.models);
      if (!response.models.includes(model)) setModel(response.models[0] ?? model);
    } catch (error) {
      flash(error instanceof Error ? error.message : "Couldn't list models from the provider.");
    } finally {
      setLoadingModels(false);
    }
  };
  const applyStatus = (status: LlmStatus) => {
    setLlm({
      baseUrl: status.baseUrl,
      model: status.model,
      provider: status.provider,
      status: status.configured ? (status.reachable ? "reachable" : "unreachable") : "none",
      keySource: status.keySource,
      overridden: status.overridden,
    });
    setBase(status.baseUrl);
    setModel(status.model);
  };
  const save = async () => {
    setLlm({ status: "checking", baseUrl: base });
    try {
      const response = await applyLlmSettings({ baseUrl: base, model, ...(key.trim() ? { apiKey: key.trim() } : {}) });
      applyStatus(response.llm);
      setKey("");
      flash(
        response.llm.reachable
          ? "Applied. The next request uses this configuration — no restart."
          : "Configuration saved, but the provider is unreachable.",
      );
    } catch (error) {
      setLlm({ status: "unreachable" });
      flash(error instanceof Error ? error.message : "Couldn't apply settings.");
    }
  };
  const reset = async () => {
    setResetting(true);
    setLlm({ status: "checking" });
    try {
      const response = await resetLlmSettings();
      applyStatus(response.llm);
      setKey("");
      flash(response.llm.configured ? "Runtime override cleared. Using .env again." : "Runtime override cleared. No key configured.");
    } catch (error) {
      setLlm({ status: "unreachable" });
      flash(error instanceof Error ? error.message : "Couldn't reset settings.");
    } finally {
      setResetting(false);
    }
  };

  return (
    <AnimatePresence>
      {settings && (
        <motion.div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.12 } }}
          onPointerDown={(event) => event.target === event.currentTarget && setSettings(false)}>
          <motion.div
            ref={ref}
            role="dialog" aria-modal="true" aria-labelledby="settings-title"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.985, y: 6, transition: { duration: 0.12, ease: "easeOut" } }}
            transition={SPRING_FAST}
            {...surfaceMotion}
            style={{ transformOrigin: "center" }}
            className="material-thick shadow-pop w-full max-w-[520px] overflow-y-auto rounded-[18px] border-t border-white/40"
          >
            <div className="flex items-start justify-between px-5 pt-5">
              <div className="flex items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-control-lg bg-brand-soft text-brand"><Settings2 size={17} /></span>
                <div>
                  <h2 id="settings-title" className="text-[16px] font-semibold tracking-[-0.01em]">Settings</h2>
                  <p className="mt-0.5 text-[13px] leading-5 text-ink-3">Model configuration for explanations and chat.</p>
                </div>
              </div>
              <IconButton label="Close settings" onClick={() => setSettings(false)}><X size={16} /></IconButton>
            </div>

            <div className="space-y-4 px-5 pt-5 pb-5">
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-[12px] font-semibold tracking-[0.04em] text-ink-3 uppercase">Provider</h3>
                  <span className="text-[12px] text-ink-4">OpenAI-compatible</span>
                </div>
                <label className="block">
                  <span className="mb-1 block text-[12px] text-ink-3">Base URL</span>
                  <input value={base} onChange={(e) => setBase(e.target.value)} placeholder="https://api.groq.com/openai/v1" autoComplete="off"
                    className="h-10 w-full rounded-control-lg border-[0.5px] border-line-strong bg-surface px-3 font-mono text-[12.5px] outline-none focus:border-brand" />
                </label>
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-[12px] text-ink-3">Model</span>
                    <button type="button" onClick={() => void fetchModels()} className="press inline-flex items-center gap-1 text-[12px] text-brand hover:underline">
                      {loadingModels ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} from /models
                    </button>
                  </div>
                  <Select label="Model" value={model} onChange={setModel}
                    options={(models.length ? models : [model, ...MODELS.filter((m) => m !== model)]).map((m) => ({ value: m, label: m }))} />
                </div>
                <label className="block">
                  <span className="mb-1 flex items-center gap-1 text-[12px] text-ink-3">
                    <KeyRound size={11} />API key
                    <span className="text-ink-4">
                      · {llm.keySource === "env" ? "using .env" : llm.keySource === "settings" ? "from Settings · memory only" : "held in memory only"}
                    </span>
                  </span>
                  <div className="relative">
                    <input type={show ? "text" : "password"} value={key} onChange={(e) => setKey(e.target.value)} placeholder="gsk_…" autoComplete="off"
                      className="h-10 w-full rounded-control-lg border-[0.5px] border-line-strong bg-surface pr-10 pl-3 font-mono text-[12.5px] outline-none focus:border-brand" />
                    <button type="button" aria-label={show ? "Hide key" : "Show key"} onClick={() => setShow((s) => !s)} className="press absolute top-1.5 right-1.5 grid size-7 place-items-center rounded-md text-ink-3 hover:bg-hover">
                      {show ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </label>
                <p className="text-[12px] leading-[18px] text-ink-4">
                  {llm.keySource === "env"
                    ? "A key from .env is active. Leave this empty to keep using it; paste a key only to override it for this server session."
                    : llm.keySource === "settings"
                      ? "A key from Settings is active for this server session. Leave this empty to keep it."
                      : "No key configured. Paste a provider key to enable AI; it is held in server memory and never written to disk."}
                </p>
                {llm.overridden && (
                  <div className="flex items-center justify-between gap-3 rounded-control-lg border-[0.5px] border-line-strong px-3 py-2 text-[12px]">
                    <span className="text-ink-3"><span className="font-medium text-ink-2">Settings override active.</span> Reset to fall back to .env.</span>
                    <button type="button" onClick={() => void reset()} disabled={resetting || llm.status === "checking"}
                      className="press inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-brand hover:underline disabled:opacity-50">
                      {resetting ? <Loader2 size={11} className="animate-spin" /> : <RotateCcw size={11} />} Use .env
                    </button>
                  </div>
                )}
              </section>

              <div className="flex items-center gap-2 rounded-control-lg bg-hover px-3 py-2.5 text-[12.5px]" role="status">
                <AiStatusDot status={llm.status} />
                <span className="text-ink-2">
                  {llm.status === "none" && "LLM not configured · heuristic mode"}
                  {llm.status === "checking" && "Checking reachability…"}
                  {llm.status === "reachable" && `${llm.provider} · ${llm.model} · reachable`}
                  {llm.status === "unreachable" && <span className="inline-flex items-center gap-1 text-err"><CircleAlert size={12} />unreachable · falling back to heuristic</span>}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between border-t-[0.5px] border-line px-5 py-3.5">
              <span className="font-mono text-[11.5px] text-ink-4">git {runtime.git || "—"} <Check size={10} className="inline text-ok" /> · node {runtime.node || "—"}</span>
              <Button variant="primary" onClick={() => void save()} disabled={llm.status === "checking"}>{llm.status === "checking" ? "Testing…" : "Save & test"}</Button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
