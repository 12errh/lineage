import { execGit } from '../util/exec'
import type { CommitFact } from './gitFacts'

export const DIFF_LINE_LIMIT = 400

export interface PatchResult {
  patch: string
  truncated: boolean
  binary: boolean
}

const BINARY = /^(?:Binary files .* differ|GIT binary patch)$/m

/** Unified patch for one path. Merges use the first parent, root commits use --root. */
export async function commitPatch(
  dir: string,
  commit: CommitFact,
  path: string,
  limit = DIFF_LINE_LIMIT,
): Promise<PatchResult> {
  const parent = commit.parents[0]
  const prefix = ['-C', dir, '-c', 'color.ui=false']
  const args = parent
    ? [...prefix, 'diff', '--no-ext-diff', '--unified=3', parent, commit.sha, '--', path]
    : [...prefix, 'show', '--format=', '--no-ext-diff', '--unified=3', '--root', commit.sha, '--', path]
  const raw = await execGit(args)
  const binary = BINARY.test(raw)
  const lines = raw.split('\n')
  const truncated = lines.length > limit
  return {
    patch: truncated ? lines.slice(0, limit).join('\n') : raw,
    truncated,
    binary,
  }
}
