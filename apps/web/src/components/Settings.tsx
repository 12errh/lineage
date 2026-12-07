import { useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, CircleAlert, Eye, EyeOff, KeyRound, Loader2, RefreshCw } from "lucide-react";
import { useApp } from "../store";
import { Button, SPRING_FAST, useOutside } from "./ui";
import { cn } from "../utils/cn";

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

export function SettingsPopover() {
  const { settings, setSettings, llm, setLlm, flash } = useApp();
  const ref = useRef<HTMLDivElement>(null);
  const [key, setKey] = useState("");
  const [show, setShow] = useState(false);
  const [model, setModel] = useState(llm.model || MODELS[0]);
  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [base, setBase] = useState(llm.baseUrl);
  useOutside(ref, () => setSettings(false), settings);

  const fetchModels = () => { setLoadingModels(true); setTimeout(() => { setModels(MODELS); setLoadingModels(false); }, 700); };
  const save = () => {
    setLlm({ status: "checking", baseUrl: base });
    setTimeout(() => {
      const ok = key.trim().length > 8 && !/bad|fake|wrong/i.test(key);
      let provider = "custom";
      try { provider = new URL(base).hostname.split(".").slice(-2, -1)[0]; } catch { /* ignore */ }
      setLlm(ok ? { status: "reachable", model, provider } : { status: "unreachable", model: "", provider });
      flash(ok ? "Applied. Next request uses the new key — no restart." : "Couldn't reach the provider. Check the key and base URL.");
    }, 900);
  };

  return (
    <AnimatePresence>
      {settings && (
        <motion.div
          ref={ref}
          role="dialog" aria-label="AI settings"
          initial={{ opacity: 0, scale: 0.94, filter: "blur(10px)" }}
          animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
          exit={{ opacity: 0, scale: 0.96, filter: "blur(6px)", transition: { duration: 0.14 } }}
          transition={SPRING_FAST}
          style={{ transformOrigin: "top right" }}
          className="material-thick shadow-pop absolute top-[calc(100%+8px)] right-0 z-50 w-[360px] max-w-[calc(100vw-24px)] rounded-[14px] border-t border-white/40 p-4"
        >
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[14px] font-semibold">Settings · AI</h3>
            <span className="text-[12px] text-ink-3">OpenAI-compatible</span>
          </div>
          <div className="space-y-3">
            <label className="block">
              <span className="mb-1 block text-[12px] text-ink-3">Base URL</span>
              <input value={base} onChange={(e) => setBase(e.target.value)} className="h-9 w-full rounded-control-lg border-[0.5px] border-line-strong bg-surface px-3 font-mono text-[12.5px] outline-none focus:border-brand" />
            </label>
            <div>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-[12px] text-ink-3">Model</span>
                <button onClick={fetchModels} className="press inline-flex items-center gap-1 text-[12px] text-brand hover:underline">
                  {loadingModels ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />} from /models
                </button>
              </div>
              <select value={model} onChange={(e) => setModel(e.target.value)} className="h-9 w-full rounded-control-lg border-[0.5px] border-line-strong bg-surface px-2.5 text-[13px] outline-none focus:border-brand">
                {(models.length ? models : [model, ...MODELS.filter((m) => m !== model)]).map((m) => <option key={m}>{m}</option>)}
              </select>
            </div>
            <label className="block">
              <span className="mb-1 flex items-center gap-1 text-[12px] text-ink-3"><KeyRound size={11} />API key <span className="text-ink-4">· held in memory only</span></span>
              <div className="relative">
                <input type={show ? "text" : "password"} value={key} onChange={(e) => setKey(e.target.value)} placeholder="gsk_…" autoComplete="off"
                  className="h-9 w-full rounded-control-lg border-[0.5px] border-line-strong bg-surface pr-9 pl-3 font-mono text-[12.5px] outline-none focus:border-brand" />
                <button type="button" aria-label={show ? "Hide key" : "Show key"} onClick={() => setShow((s) => !s)} className="press absolute top-1 right-1 grid size-7 place-items-center rounded-md text-ink-3 hover:bg-hover">
                  {show ? <EyeOff size={14} /> : <Eye size={14} />}
                </button>
              </div>
            </label>
          </div>

          <div className="mt-4 flex items-center gap-2 rounded-control-lg bg-hover px-3 py-2 text-[12.5px]" role="status">
            <AiStatusDot status={llm.status} />
            <span className="text-ink-2">
              {llm.status === "none" && "LLM not configured · heuristic mode"}
              {llm.status === "checking" && "Checking reachability…"}
              {llm.status === "reachable" && `${llm.provider} · ${llm.model} · reachable`}
              {llm.status === "unreachable" && <span className="inline-flex items-center gap-1 text-err"><CircleAlert size={12} />unreachable · falling back to heuristic</span>}
            </span>
          </div>
          <div className="mt-3 flex items-center justify-between">
            <span className="font-mono text-[11.5px] text-ink-4">git 2.56 <Check size={10} className="inline text-ok" /> · node 22</span>
            <Button variant="primary" onClick={save} disabled={llm.status === "checking"}>{llm.status === "checking" ? "Testing…" : "Save & test"}</Button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
