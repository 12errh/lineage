export interface DiffLine { kind: "ctx" | "add" | "del" | "hunk"; text: string; a?: number; b?: number }
export interface ParsedPatch { lines: DiffLine[]; total: number }

export const LIMIT = 400;

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Parse `git diff --unified` output into renderable rows with old/new line numbers. */
export function parsePatch(patch: string): ParsedPatch {
  const lines: DiffLine[] = [];
  let a = 0;
  let b = 0;
  let inHunk = false;

  for (const raw of patch.split("\n")) {
    const hunk = HUNK.exec(raw);
    if (hunk) {
      inHunk = true;
      a = Number(hunk[1]);
      b = Number(hunk[2]);
      lines.push({ kind: "hunk", text: raw });
      continue;
    }
    if (!inHunk) continue;
    if (raw.startsWith("+")) lines.push({ kind: "add", text: raw.slice(1), b: b++ });
    else if (raw.startsWith("-")) lines.push({ kind: "del", text: raw.slice(1), a: a++ });
    else if (raw.startsWith(" ")) lines.push({ kind: "ctx", text: raw.slice(1), a: a++, b: b++ });
  }

  return { lines, total: lines.length };
}
