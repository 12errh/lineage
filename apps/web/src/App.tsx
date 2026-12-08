import { useEffect, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { Info } from "lucide-react";
import { AppProvider, useApp } from "./store";
import Landing from "./components/Landing";
import { TopBar } from "./components/Shell";
import History from "./components/History";
import Modules from "./components/Modules";
import Insights from "./components/Insights";
import ChatDock from "./components/ChatDock";
import CommandPalette from "./components/CommandPalette";
import { RangeDialog } from "./components/RangeSummary";
import { SettingsDialog } from "./components/Settings";
import { Loader } from "./components/ui";

function Toast() {
  const { toast } = useApp();
  return (
    <div className="pointer-events-none fixed inset-x-0 top-16 z-[70] flex justify-center">
      <AnimatePresence>
        {toast && (
          <motion.div key={toast} initial={{ opacity: 0, y: -24, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -24, transition: { duration: 0.18 } }} transition={{ type: "spring", bounce: 0, duration: 0.35 }}
            className="material-thick shadow-pop flex items-center gap-2 rounded-full border-[0.5px] border-line-strong px-4 py-2 text-[13px]" role="status">
            <Info size={14} className="text-brand" />{toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Workspace() {
  const { view, restoring } = useApp();
  const [booting, setBooting] = useState(true);
  useEffect(() => {
    if (restoring) return;
    const t = setTimeout(() => setBooting(false), 900);
    return () => clearTimeout(t);
  }, [restoring]);
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg">
      <TopBar />
      <main className="relative flex min-h-0 flex-1 flex-col">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={view} className="flex min-h-0 flex-1 flex-col" initial={{ opacity: 0, y: 8, filter: "blur(4px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={{ type: "spring", bounce: 0, duration: 0.35 }}>
            {view === "history" ? <History /> : view === "modules" ? <Modules /> : <Insights />}
          </motion.div>
        </AnimatePresence>
      </main>
      <ChatDock />
      <RangeDialog />
      <SettingsDialog />
      <CommandPalette />
      <AnimatePresence>
        {booting && (
          <motion.div key="boot" className="fixed inset-0 z-[80] grid place-items-center bg-bg text-ink" initial={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.35 } }}>
            <Loader />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Root() {
  const { stage } = useApp();
  return (
    <>
      {stage === "landing" ? <Landing /> : <Workspace />}
      <Toast />
    </>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <AppProvider>
        <Root />
      </AppProvider>
    </MotionConfig>
  );
}
