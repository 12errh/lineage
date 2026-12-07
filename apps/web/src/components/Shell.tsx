import { motion } from "motion/react";
import { Boxes, GitGraph, Lightbulb, MessageCircle, Moon, Search, Sun } from "lucide-react";
import { useApp, type View } from "../store";
import { REPO } from "../lib/data";
import { IconButton, Kbd, Logo, SPRING, Tag } from "./ui";
import { AiStatusDot, SettingsPopover } from "./Settings";
import { cn } from "../utils/cn";

const TABS: { v: View; label: string; icon: typeof GitGraph }[] = [
  { v: "history", label: "History", icon: GitGraph },
  { v: "modules", label: "Modules", icon: Boxes },
  { v: "insights", label: "Insights", icon: Lightbulb },
];

export function TopBar() {
  const { view, setView, setStage, theme, toggleTheme, setPalette, llm, settings, setSettings, chat, setChat, repo } = useApp();
  const owner = repo?.owner ?? REPO.owner;
  const name = repo?.name ?? REPO.name;
  const branch = repo?.defaultBranch ?? REPO.defaultBranch;
  return (
    <header className="material relative z-30 flex h-14 shrink-0 items-center gap-3 border-b-[0.5px] border-line px-3 sm:px-4">
      <button onClick={() => setStage("landing")} className="press flex items-center gap-2 rounded-control-lg px-1.5 py-1 hover:bg-hover" aria-label="Back to start">
        <Logo size={16} className="text-ink" />
      </button>
      <div className="hidden min-w-0 items-center gap-2 text-[14px] md:flex">
        <span className="text-ink-4">{owner}</span><span className="text-ink-4">/</span>
        <span className="truncate font-semibold tracking-[-0.01em]">{name}</span>
        <Tag tone="brand" className="font-mono">{branch}</Tag>
      </div>

      <nav className="mx-auto flex items-center gap-0.5 rounded-full bg-hover p-0.5" aria-label="Views">
        {TABS.map((t) => (
          <button key={t.v} onClick={() => setView(t.v)} aria-current={view === t.v}
            className={cn("press relative flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px]", view === t.v ? "text-ink" : "text-ink-3 hover:text-ink")}>
            {view === t.v && <motion.span layoutId="tab-pill" transition={SPRING} className="shadow-card absolute inset-0 rounded-full border-[0.5px] border-line-strong bg-surface" />}
            <t.icon size={14} className="relative" /><span className="relative hidden sm:inline">{t.label}</span>
          </button>
        ))}
      </nav>

      <div className="flex items-center gap-1.5">
        <button onClick={() => setPalette(true)} className="press hidden h-8 items-center gap-2 rounded-control-lg border-[0.5px] border-line-strong bg-surface pr-1.5 pl-2.5 text-[13px] text-ink-3 hover:bg-hover lg:flex">
          <Search size={13} />Search commits, files…<span className="ml-6 flex gap-0.5"><Kbd>⌘</Kbd><Kbd>K</Kbd></span>
        </button>
        <IconButton label="Search" className="lg:hidden" onClick={() => setPalette(true)}><Search size={16} /></IconButton>

        <div className="relative">
          <button onClick={() => setSettings(!settings)} aria-expanded={settings} className="press flex h-8 items-center gap-2 rounded-control-lg px-2.5 text-[13px] text-ink-2 hover:bg-hover">
            <AiStatusDot status={llm.status} />
            <span className="hidden max-w-[150px] truncate sm:inline">{llm.status === "reachable" ? llm.model : llm.status === "checking" ? "Checking…" : "AI off"}</span>
          </button>
          <SettingsPopover />
        </div>

        <IconButton label={theme === "dark" ? "Switch to light" : "Switch to dark"} onClick={toggleTheme}>
          <motion.span key={theme} initial={{ rotate: -60, opacity: 0, scale: 0.6 }} animate={{ rotate: 0, opacity: 1, scale: 1 }} transition={SPRING}>
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </motion.span>
        </IconButton>
        <button onClick={() => setChat(!chat)} aria-pressed={chat}
          className={cn("press flex h-8 items-center gap-1.5 rounded-control-lg px-3 text-[13px]", chat ? "bg-hover text-ink" : "bg-ink text-bg hover:opacity-90")}>
          <MessageCircle size={14} />Ask
        </button>
      </div>
    </header>
  );
}
