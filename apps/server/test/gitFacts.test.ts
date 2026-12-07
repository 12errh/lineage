import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildFacts, countDefaultBranch, parseBodyLog, parseCommitLog, parseDiffLog, type Facts } from '../src/core/gitFacts'
import { makeBinaryRepo, makeMergeRepo, makeRenameRepo } from './fixtures/makeRepo'

function git(dir: string, args: string[]): string {
  return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' })
}

let root: string
let dir: string
let renameDir: string
let binaryDir: string

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'raswar-facts-'))
  dir = makeMergeRepo(root)
  renameDir = makeRenameRepo(root)
  binaryDir = makeBinaryRepo(root)
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

const input = (): { dir: string; url: string; owner: string; name: string } => ({
  dir,
  url: `file://${dir}`,
  owner: 'local',
  name: 'merge-repo',
})

describe('log parsing', () => {
  it('splits commit headers from a single log pass', () => {
    const sha = 'a'.repeat(40)
    const log = `\x1e${sha}\x1f\x1fAda Lovelace\x1fada@example.com\x1f2024-01-01T00:00:00Z\x1fAdd engine`
    const [commit] = parseCommitLog(log)
    expect(commit?.sha).toBe(sha)
    expect(commit?.parents).toEqual([])
    expect(commit?.author).toEqual({ name: 'Ada Lovelace', email: 'ada@example.com' })
    expect(commit?.subject).toBe('Add engine')
  })

  it('maps multi-line bodies by commit', () => {
    const sha = 'b'.repeat(40)
    const bodies = parseBodyLog(`\x1e${sha}\x1fFirst line\nSecond line\n`)
    expect(bodies.get(sha)).toBe('First line\nSecond line')
  })

  it('maps raw+numstat file changes per commit', () => {
    const sha = 'c'.repeat(40)
    const diff = `\x1e${sha}\n\n:100644 100644 aaaa bbbb A\tsrc/a.ts\n2\t0\tsrc/a.ts\n`
    const files = parseDiffLog(diff).get(sha)
    expect(files).toEqual([{ path: 'src/a.ts', additions: 2, deletions: 0, status: 'A' }])
  })
})

describe('buildFacts', () => {
  it('matches git rev-list --parents and marks the merge', async () => {
    const facts = await buildFacts(input())

    expect(facts.version).toBe(2)
    expect(facts.commits).toHaveLength(7)

    const expected = new Map(
      git(dir, ['rev-list', '--parents', '--all'])
        .trim()
        .split('\n')
        .map((line) => {
          const [sha = '', ...parents] = line.split(' ')
          return [sha, parents]
        }),
    )
    for (const commit of facts.commits) {
      expect(new Set(commit.parents)).toEqual(new Set(expected.get(commit.sha)))
      expect(commit.isMerge).toBe(commit.parents.length > 1)
    }

    const merge = facts.commits.find((commit) => commit.subject === 'M: merge feat/x')
    expect(merge?.isMerge).toBe(true)
    expect(merge?.parents).toHaveLength(2)
    expect(merge?.files.map((file) => file.path).sort()).toEqual(['d.txt', 'e.txt'])
    expect(merge?.stats.additions).toBeGreaterThan(0)
  })

  it('reports file statuses and first-parent stats for the root commit', async () => {
    const facts = await buildFacts(input())
    const rootCommit = facts.commits.find((commit) => commit.subject === 'A: initial layout')
    expect(rootCommit?.files).toEqual([{ path: 'a.txt', additions: 1, deletions: 0, status: 'A' }])
    expect(rootCommit?.stats).toEqual({ files: 1, additions: 1, deletions: 0 })
  })

  it('lists both sides of a rename instead of collapsing it', async () => {
    const facts = await buildFacts({ dir: renameDir, url: `file://${renameDir}`, owner: 'local', name: 'rename-repo' })
    const rename = facts.commits.find((commit) => commit.subject === 'R2: rename file')
    expect(rename?.files.map((file) => `${file.status} ${file.path}`).sort()).toEqual(['A new.txt', 'D old.txt'])
  })

  it('exposes a canonical order with every parent after its child', async () => {
    const facts = await buildFacts(input())
    expect(facts.order).toEqual(facts.commits.map((commit) => commit.sha))

    const position = new Map(facts.order.map((sha, index) => [sha, index]))
    for (const commit of facts.commits) {
      for (const parent of commit.parents) {
        expect(position.get(parent)).toBeGreaterThan(position.get(commit.sha) ?? -1)
      }
    }
  })

  it('maps remote branches and ignores origin/HEAD', async () => {
    const head = git(dir, ['rev-parse', 'HEAD']).trim()
    git(dir, ['update-ref', 'refs/remotes/origin/HEAD', head])
    git(dir, ['update-ref', 'refs/remotes/origin/main', head])

    const facts = await buildFacts(input(), { cache: false })
    const remotes = facts.branches.filter((branch) => branch.isRemote)
    expect(remotes.map((branch) => branch.name)).toEqual(['main'])
    expect(remotes[0]?.tipSha).toBe(head)

    git(dir, ['update-ref', '-d', 'refs/remotes/origin/HEAD'])
    git(dir, ['update-ref', '-d', 'refs/remotes/origin/main'])
  })

  it('records binary files without inventing line counts', async () => {
    const facts = await buildFacts({ dir: binaryDir, url: `file://${binaryDir}`, owner: 'local', name: 'binary-repo' }, { cache: false })
    expect(facts.commits[0]?.files).toEqual([{ path: 'logo.png', additions: 0, deletions: 0, status: 'A' }])
    expect(facts.commits[0]?.stats).toEqual({ files: 1, additions: 0, deletions: 0 })
  })

  it('lists branch tips and a newest-first topological order', async () => {
    const facts = await buildFacts(input())

    const expectedTips = git(dir, ['for-each-ref', '--format=%(refname)%09%(objectname)', 'refs/heads'])
      .trim()
      .split('\n')
      .map((line) => line.split('\t') as [string, string])

    const local = facts.branches.filter((branch) => !branch.isRemote)
    expect(local.map((branch) => branch.name).sort()).toEqual(['feat/x', 'main', 'orphan'])
    for (const [ref, tip] of expectedTips) {
      const name = ref.replace('refs/heads/', '')
      expect(local.find((branch) => branch.name === name)?.tipSha).toBe(tip)
    }

    const index = (subject: string): number => facts.commits.findIndex((commit) => commit.subject === subject)
    expect(index('M: merge feat/x')).toBeLessThan(index('C: main moved on'))
    expect(index('M: merge feat/x')).toBeLessThan(index('E: feature end'))
    expect(facts.commits[0]?.date ?? '').toBeTruthy()
  })

  it('derives the default branch and head, then caches facts.json', async () => {
    const facts: Facts = await buildFacts(input())
    expect(facts.repo.defaultBranch).toBe('main')
    expect(countDefaultBranch(facts)).toBe(6)
    expect(facts.repo.headSha).toBe(
      git(dir, ['rev-parse', '--verify', 'HEAD']).trim(),
    )

    const cached: unknown = JSON.parse(readFileSync(`${dir}.facts.json`, 'utf8'))
    expect(cached).toMatchObject({ version: 2, repo: { defaultBranch: 'main' }, order: facts.order })

    const again = await buildFacts(input())
    expect(again.commits).toHaveLength(facts.commits.length)

    writeFileSync(`${dir}.facts.json`, JSON.stringify({ version: 1 }))
    const rebuilt = await buildFacts(input())
    expect(rebuilt.order).toEqual(rebuilt.commits.map((commit) => commit.sha))
  })
})
