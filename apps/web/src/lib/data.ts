// Shared shapes for the commit graph and the live author registry.
// Every value here comes from a real repository at runtime; there are no fixtures.

export interface FileChange {
  path: string;
  status: "A" | "M" | "D";
  add: number;
  del: number;
}

export interface Commit {
  sha: string;
  parents: string[];
  /** Lane from the server's authoritative commit-graph layout. */
  lane: number;
  branch: string;
  author: string;
  daysAgo: number;
  message: string;
  files: FileChange[];
  isMerge: boolean;
  tag?: string;
  stats?: { files: number; add: number; del: number };
}

export interface Author {
  name: string;
  email: string;
  hue: string;
}

/**
 * Live directory filled by `adaptCommits` from the loaded repository. Components
 * read it by author key; it starts empty so no fixture author can leak into a view.
 */
export const AUTHORS: Record<string, Author> = {};

/** Replaces the roster with authors read from the live repository. */
export function adoptAuthors(next: Record<string, Author>): void {
  resetAuthors();
  Object.assign(AUTHORS, next);
}

/** Empties the roster when switching repositories. */
export function resetAuthors(): void {
  for (const key of Object.keys(AUTHORS)) delete AUTHORS[key];
}

export const fmtAgo = (d: number) => (d <= 1 ? "yesterday" : d < 14 ? `${d} days ago` : d < 60 ? `${Math.round(d / 7)} weeks ago` : `${Math.round(d / 30)} months ago`);
export const fmtDate = (d: number) => {
  const dt = new Date(Date.now() - d * 864e5);
  return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
};
export const stats = (c: Commit) => c.stats ?? {
  files: c.files.length,
  add: c.files.reduce((s, x) => s + x.add, 0),
  del: c.files.reduce((s, x) => s + x.del, 0),
};
