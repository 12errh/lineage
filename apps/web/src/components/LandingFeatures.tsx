import { StickyServicesStack, type StackItem } from "./StickyServicesStack";

const FEATURES: StackItem[] = [
  {
    id: "history",
    indexLabel: "01",
    category: "HISTORY",
    headline: "Every change, in order.",
    description:
      "Lanes come from parent SHAs. Branches, authors, paths and search filter the same graph instead of redrawing a different story.",
    image: "/shots/history.webp",
    alt: "Lineage history view in dark mode with the commit graph, filters and selected commit",
    capture: "12errh/zen-proxy · history · selected commit",
  },
  {
    id: "explain",
    indexLabel: "02",
    category: "EXPLAIN",
    headline: "A commit, in plain words.",
    description:
      "Select a node and get a short account of what changed and why it matters. Every sentence keeps the SHA and file it came from.",
    image: "/shots/explain.webp",
    alt: "Lineage dark-mode explanation panel with a verified citation",
    capture: "12errh/zen-proxy · explain · cited answer",
  },
  {
    id: "modules",
    indexLabel: "03",
    category: "STRUCTURE",
    headline: "The map behind the folders.",
    description:
      "Imports become edges. Hover a module to see what it drags in, what depends on it, and where the cycles live.",
    image: "/shots/modules.webp",
    alt: "Lineage dark-mode module dependency graph with external packages",
    capture: "12errh/zen-proxy · modules · dependency evidence",
  },
  {
    id: "range",
    indexLabel: "04",
    category: "RANGE",
    headline: "A thousand commits, one page.",
    description:
      "Pick two points in history. Lineage reads the commits between them, chunks the long ranges, and keeps every theme tied to a SHA.",
    image: "/shots/range.webp",
    alt: "Lineage dark-mode range summary with themes, authors and commit counts",
    capture: "12errh/zen-proxy · range · summarized history",
  },
  {
    id: "chat",
    indexLabel: "05",
    category: "CHAT",
    headline: "Ask the repository.",
    description:
      "Scoped to a module or open to the whole clone. It searches commits and files first, and refuses when the evidence is not there.",
    image: "/shots/chat.webp",
    alt: "Lineage dark-mode chat answering with commit and file citations",
    capture: "12errh/zen-proxy · chat · citations verified",
  },
  {
    id: "insights",
    indexLabel: "06",
    category: "INSIGHTS",
    headline: "Where the work collects.",
    description:
      "Churn hotspots, files that change together, and a learning path through the module graph — all measured from the clone.",
    image: "/shots/insights.webp",
    alt: "Lineage dark-mode insights showing hotspots and co-change",
    capture: "12errh/zen-proxy · insights · computed locally",
  },
  {
    id: "settings",
    indexLabel: "07",
    category: "SETTINGS",
    headline: "Your model. Your key.",
    description:
      "Point Lineage at any OpenAI-compatible endpoint. Keys stay in memory for the session; the graph never depends on a model.",
    image: "/shots/settings.webp",
    alt: "Lineage dark-mode settings dialog for a runtime-configurable model",
    capture: "workspace · settings · runtime model",
  },
];

export function LandingFeatures() {
  return <StickyServicesStack items={FEATURES} />;
}
