import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const IDENT = {
  GIT_AUTHOR_NAME: 'Raswar Test',
  GIT_AUTHOR_EMAIL: 'test@raswar.dev',
  GIT_COMMITTER_NAME: 'Raswar Test',
  GIT_COMMITTER_EMAIL: 'test@raswar.dev',
}

function git(cwd: string, args: string[], date = '2024-01-01T00:00:00Z'): string {
  return execFileSync('git', args, {
    cwd,
    env: { ...process.env, ...IDENT, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    stdio: 'pipe',
    encoding: 'utf8',
  })
}

function commit(cwd: string, message: string, file: string, content: string, date: string): void {
  writeFileSync(join(cwd, file), content)
  git(cwd, ['add', '--', file], date)
  git(cwd, ['commit', '-m', message], date)
}

/**
 * main:      A — B — C ——— M (merge of feat/x)
 * feat/x:            └ D — E ┘
 * orphan:    O (own root, never merged)
 */
export function makeMergeRepo(base: string): string {
  const dir = join(base, 'merge-repo')
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-b', 'main'])

  commit(dir, 'A: initial layout', 'a.txt', 'alpha\n', '2024-01-01T00:00:00Z')
  commit(dir, 'B: add domain', 'b.txt', 'beta\n', '2024-01-02T00:00:00Z')

  git(dir, ['checkout', '-b', 'feat/x'])
  commit(dir, 'D: feature start', 'd.txt', 'delta\n', '2024-01-03T00:00:00Z')
  commit(dir, 'E: feature end', 'e.txt', 'epsilon\n', '2024-01-04T00:00:00Z')

  git(dir, ['checkout', 'main'])
  commit(dir, 'C: main moved on', 'c.txt', 'gamma\n', '2024-01-05T00:00:00Z')
  git(dir, ['merge', '--no-ff', '-m', 'M: merge feat/x', 'feat/x'], '2024-01-06T00:00:00Z')

  git(dir, ['checkout', '--orphan', 'orphan'])
  for (const file of ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt']) rmSync(join(dir, file), { force: true })
  commit(dir, 'O: orphan root', 'o.txt', 'omicron\n', '2024-01-07T00:00:00Z')

  git(dir, ['checkout', 'main'])
  return dir
}

export function makeRenameRepo(base: string): string {
  const dir = join(base, 'rename-repo')
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-b', 'main'])
  commit(dir, 'R1: add old name', 'old.txt', 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\n', '2024-01-01T00:00:00Z')
  git(dir, ['mv', 'old.txt', 'new.txt'], '2024-01-02T00:00:00Z')
  git(dir, ['commit', '-m', 'R2: rename file'], '2024-01-02T00:00:00Z')
  return dir
}

export function makeBinaryRepo(base: string): string {
  const dir = join(base, 'binary-repo')
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-b', 'main'])
  writeFileSync(join(dir, 'logo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x00, 0x00, 0x01]))
  git(dir, ['add', '--', 'logo.png'], '2024-01-01T00:00:00Z')
  git(dir, ['commit', '-m', 'G1: add a binary'], '2024-01-01T00:00:00Z')
  return dir
}

export function makeLargeRepo(base: string, megabytes = 51): string {
  const dir = join(base, 'large-repo')
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-b', 'main'])
  commit(dir, 'L: big file', 'big.bin', Buffer.alloc(megabytes * 1024 * 1024, 7).toString('latin1'), '2024-01-01T00:00:00Z')
  return dir
}

export function makeEmptyBareRepo(base: string): string {
  const dir = join(base, 'empty.git')
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '--bare'])
  return dir
}

export function makeBigDiffRepo(base: string): string {
  const dir = join(base, 'bigdiff-repo')
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-b', 'main'])
  const lines = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}\n`).join('')
  commit(dir, 'B1: seed fifty lines', 'big.txt', lines(50), '2024-01-01T00:00:00Z')
  commit(dir, 'B2: rewrite to five hundred', 'big.txt', lines(500), '2024-01-02T00:00:00Z')
  return dir
}
