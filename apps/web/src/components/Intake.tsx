import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Check, CircleAlert, GitBranch, Loader2, RotateCcw, Zap } from "lucide-react";
import { ApiError, createRepo, getRepo, type RepoSnapshot } from "../lib/api";
import { useApp } from "../store";
import { SPRING } from "./ui";
import { cn } from "../utils/cn";

interface Failure { code: string; title: string; body: string }
const TITLES: Record<string, string> = {
  INVALID_URL: "That doesn't look like a repository URL",
  NOT_FOUND: "We couldn't find that repository",
  PRIVATE: "That repository is private",
  EMPTY: "This repository has no commits yet",
  TOO_LARGE: "This repository is too large",
  GIT_MISSING: "Git is missing on the server",
  NETWORK: "The connection dropped",
  BAD_REQUEST: "The request was malformed",
  NOT_READY: "The repository is still processing",
  LLM_UNAVAILABLE: "The language model is unavailable",
};
const describe = (code: string, message: string, hint = ""): Failure => ({
  code,
  title: TITLES[code] ?? "Something went wrong",
  body: [message, hint].filter(Boolean).join(" "),
});
const INVALID: Failure = describe("INVALID_URL", "Paste a public https://github.com/owner/name link. Credentials in URLs and non-GitHub hosts are rejected.");
const PHASES = [
  { id: "validate", label: "Validate URL", log: "github.com · public only" },
  { id: "clone", label: "Clone repository", log: "git clone · depth-free history" },
  { id: "facts", label: "Read git facts", log: "commits · parents · authors · diffs" },
];

export const SAMPLES = [
  { label: "12errh/zen-proxy", url: "https://github.com/12errh/zen-proxy" },
  { label: "expressjs/express", url: "https://github.com/expressjs/express" },
  { label: "acme/does-not-exist", url: "https://github.com/acme/does-not-exist" },
  { label: "Not a URL", url: "zen proxy" },
];

export interface IntakeState {
  url: string;
  setUrl: Dispatch<SetStateAction<string>>;
  status: "idle" | "running" | "error" | "ready";
  step: number;
  code: string | null;
  failure: Failure | null;
  cached: boolean;
  repo: (RepoSnapshot & { defaultBranch: string }) | null;
  submit: (u?: string) => void;
  reset: () => void;
}

export function useIntake(): IntakeState {
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState<"idle" | "running" | "error" | "ready">("idle");
  const [step, setStep] = useState(0);
  const [cached, setCached] = useState(false);
  const [repo, setRepo] = useState<(RepoSnapshot & { defaultBranch: string }) | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const source = useRef<EventSource | null>(null);
  const sequence = useRef(0);

  const close = () => { source.current?.close(); source.current = null; };
  useEffect(() => () => { sequence.current += 1; close(); }, []);

  const submit = (u = url) => {
    const v = u.trim();
    setUrl(v);
    setFailure(null);
    close();
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/.test(v)) {
      setFailure(INVALID);
      setStatus("error");
      return;
    }

    const id = ++sequence.current;
    const fail = (f: Failure) => {
      if (id !== sequence.current) return;
      close();
      setFailure(f);
      setStatus("error");
    };

    setRepo(null);
    setStatus("running");
    setStep(0);
    setCached(false);

    void (async () => {
      try {
        const created = await createRepo(v);
        if (id !== sequence.current) return;
        setCached(created.cached);
        if (created.cached) setStep(2);

        const events = new EventSource(`/api/repos/${encodeURIComponent(created.repoId)}/events`);
        source.current = events;

        events.addEventListener("phase", (event) => {
          if (id !== sequence.current) return;
          const data = JSON.parse((event as MessageEvent<string>).data) as { phase: string };
          if (data.phase === "cloning") setStep(1);
          else if (data.phase === "cloned") setStep(2);
        });

        events.addEventListener("error", (event) => {
          if (id !== sequence.current) return;
          const raw = (event as MessageEvent<string>).data;
          if (!raw) {
            fail(describe("NETWORK", "The connection to the server dropped.", "Check that the API is running, then retry."));
            return;
          }
          const data = JSON.parse(raw) as { error: { code: string; message: string; hint: string } };
          fail(describe(data.error.code, data.error.message, data.error.hint));
        });

        events.addEventListener("done", () => {
          if (id !== sequence.current) return;
          events.close();
          source.current = null;
          setStep(PHASES.length);
          void (async () => {
            try {
              const snapshot = await getRepo(created.repoId);
              if (id !== sequence.current) return;
              setRepo({ ...snapshot, defaultBranch: snapshot.defaultBranch ?? "main" });
              setStatus("ready");
            } catch (error) {
              fail(describe(error instanceof ApiError ? error.code : "NETWORK", error instanceof Error ? error.message : "Could not read the repository summary."));
            }
          })();
        });
      } catch (error) {
        fail(describe(error instanceof ApiError ? error.code : "NETWORK", error instanceof Error ? error.message : "The request failed.", error instanceof ApiError ? error.hint : ""));
      }
    })();
  };

  const reset = () => {
    sequence.current += 1;
    close();
    setStatus("idle");
    setFailure(null);
    setRepo(null);
  };
  return { url, setUrl, status, step, code: failure?.code ?? null, failure, cached, repo, submit, reset };
}

export function IntakePanel({ intake, onOpen }: { intake: IntakeState; onOpen: () => void }) {
  const { status, step, failure, cached, submit, reset, url, repo } = intake;
  const app = useApp();
  const repoId = status === "ready" ? repo?.id : undefined;
  const loadInsights = app.loadInsights;
  useEffect(() => { if (repoId) loadInsights(repoId); }, [repoId, loadInsights]);
  const path = app.insights?.learningPath.slice(0, 3) ?? [];
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      {status !== "idle" && (
        <motion.div
          key={status === "running" ? "run" : status}
          layout
          initial={{ opacity: 0, y: 14, scale: 0.98, filter: "blur(6px)" }}
          animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
          exit={{ opacity: 0, y: -8, scale: 0.99, filter: "blur(4px)", transition: { duration: 0.15 } }}
          transition={SPRING}
          className="gborder mx-auto mt-5 w-full max-w-[640px] overflow-hidden rounded-[16px] bg-white/[0.045] text-left backdrop-blur-xl"
        >
          {status === "running" && (
            <div className="p-5" role="status" aria-live="polite">
              <div className="mb-4 flex items-center justify-between">
                <div className="flex items-center gap-2 text-[13px] text-white/70"><GitBranch size={14} />{url.replace("https://", "")}</div>
                {cached && <span className="inline-flex h-5 items-center gap-1 rounded-tag bg-white/10 px-1.5 text-[12px] text-white/80"><Zap size={11} />cached · skipping clone</span>}
              </div>
              <ol className="space-y-1">
                {PHASES.map((p, i) => {
                  const done = i < step || (cached && i === 1 && step > 1);
                  const active = i === step;
                  return (
                    <li key={p.id} className={cn("flex items-center gap-3 rounded-control-lg px-2 py-1.5 transition-colors", active && "bg-white/[0.06]")}>
                      <span className="grid size-5 place-items-center">
                        {done ? <motion.span initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={SPRING} className="grid size-[18px] place-items-center rounded-full bg-[#7fd99a] text-sand-900"><Check size={12} strokeWidth={3} /></motion.span>
                          : active ? <Loader2 size={16} className="animate-spin text-white" />
                          : <span className="size-1.5 rounded-full bg-white/25" />}
                      </span>
                      <span className={cn("text-[14px]", done || active ? "text-white" : "text-white/40")}>{p.label}</span>
                      <span className={cn("ml-auto truncate font-mono text-[11.5px] transition-opacity", active || done ? "text-white/45 opacity-100" : "opacity-0")}>
                        {cached && i === 1 ? "cache hit · repo-9f2c1a" : p.log}
                      </span>
                    </li>
                  );
                })}
              </ol>
              <div className="mt-4 h-[3px] overflow-hidden rounded-full bg-white/10">
                <motion.div className="h-full rounded-full bg-white" animate={{ width: `${((step + 1) / PHASES.length) * 100}%` }} transition={SPRING} />
              </div>
            </div>
          )}

          {status === "error" && failure && (
            <div className="p-5" role="alert">
              <div className="flex items-start gap-3">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-[#e03a4b]/20 text-[#ff7e8b]"><CircleAlert size={16} /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[15px] font-semibold text-white">{failure.title}</h3>
                    <code className="rounded-tag bg-white/10 px-1.5 py-0.5 font-mono text-[11px] text-white/70">{failure.code}</code>
                  </div>
                  <p className="mt-1 text-[13px] leading-[19px] text-white/55">{failure.body}</p>
                  <div className="mt-4 flex gap-2">
                    <button onClick={reset} className="press inline-flex h-8 items-center gap-1.5 rounded-control-lg bg-white px-3 text-[13px] text-sand-900"><RotateCcw size={13} />Try another URL</button>
                    <button onClick={() => submit("https://github.com/12errh/zen-proxy")} className="press inline-flex h-8 items-center rounded-control-lg px-3 text-[13px] text-white/70 hover:bg-white/10 hover:text-white">Use the demo repo</button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {status === "ready" && repo && (
            <div className="p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="grid size-5 place-items-center rounded-full bg-[#7fd99a] text-sand-900"><Check size={12} strokeWidth={3} /></span>
                  <h3 className="text-[15px] font-semibold text-white">{repo.owner}/{repo.name} is ready</h3>
                </div>
                <span className="text-[12px] text-white/45">{cached ? "from cache" : "cloned just now"}</span>
              </div>
              <div className="mt-4 grid grid-cols-4 gap-2">
                {[
                  ["Commits", repo.commitCount ?? repo.totalCommits ?? 0],
                  ["All branches", repo.totalCommits ?? repo.commitCount ?? 0],
                  ["Branches", repo.branchCount ?? 0],
                  ["Size", repo.sizeBytes ? `${(repo.sizeBytes / 1048576).toFixed(1)} MB` : "—"],
                ].map(([k, v]) => (
                  <div key={k as string} className="rounded-control-lg bg-white/[0.06] px-3 py-2">
                    <div className="text-[20px] leading-6 font-semibold tracking-[-0.02em] text-white tabular-nums">{v}</div>
                    <div className="text-[12px] text-white/45">{k}</div>
                  </div>
                ))}
              </div>
              {path.length > 0 && (
                <div className="mt-4">
                  <div className="text-[11px] tracking-[0.14em] text-white/35 uppercase">Start here</div>
                  <div className="mt-1 space-y-0.5">
                    {path.map((p, i) => (
                      <button key={p.id} onClick={() => app.enterWorkspace(repo, p.id)} className="press flex w-full items-center gap-2 rounded-control px-2 py-1 text-left hover:bg-white/[0.06]">
                        <span className="text-[11px] text-white/30 tabular-nums">{i + 1}</span>
                        <span className="truncate text-[13px] text-white/85">{p.id}</span>
                        <span className="ml-auto shrink-0 text-[11.5px] text-white/40">{p.fanIn === 0 ? "entry point" : `${p.fanIn} importer${p.fanIn === 1 ? "" : "s"}`}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <button onClick={onOpen} className="press mt-5 inline-flex h-10 w-full items-center justify-center gap-2 rounded-control-lg bg-white text-[14px] font-semibold text-sand-900 hover:bg-sand-100">
                Open workspace <ArrowRight size={15} />
              </button>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
