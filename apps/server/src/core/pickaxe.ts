import { execGit } from '../util/exec'

const WHEN = /when\s+(?:was|were)\s+(.+?)\s+(?:first\s+)?(?:added|introduced|created)/i

/** Extract the literal in `when was <literal> added` questions, if any. */
export function pickaxeNeedle(question: string): string | undefined {
  const match = WHEN.exec(question)
  if (!match?.[1]) return undefined
  const needle = match[1]
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/^(?:the|a|an)\s+/i, '')
    .trim()
  if (needle.length < 2 || needle.length > 120) return undefined
  return needle
}

/** The oldest commit reachable from `branch` whose diff adds or removes `needle`. */
export async function pickaxeFirst(dir: string, needle: string, branch: string, timeoutMs?: number): Promise<string | undefined> {
  try {
    const output = await execGit(
      ['-C', dir, 'log', '--reverse', '--format=%H', '-S', needle, branch],
      timeoutMs ? { timeoutMs } : {},
    )
    return output
      .split('\n')
      .map((line) => line.trim())
      .find((line) => /^[0-9a-f]{40}$/.test(line))
  } catch {
    return undefined
  }
}
