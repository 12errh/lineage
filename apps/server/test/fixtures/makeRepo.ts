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

/** Six top-level modules across TypeScript, Python and Java, with a cycle, an alias and externals. */
export function makeMultilangRepo(base: string): string {
  const dir = join(base, 'multilang-repo')
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-b', 'main'])

  const files: Record<string, string> = {
    'tsconfig.json': JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@lib/*': ['lib/src/*'] } } }) + '\n',
    'app/src/main.ts': 'import { store } from "../../lib/src/store";\nimport express from "express";\nexport const boot = () => [store, express];\n',
    'app/src/alias.ts': 'import { store } from "@lib/store";\nexport const aliased = store;\n',
    'lib/src/store.ts': 'import { boot } from "../../app/src/main";\nexport const store = boot;\n',
    'pyapi/__init__.py': '',
    'pyapi/api.py': 'import pyshared.util\nfrom .local import helper\n',
    'pyapi/local.py': 'helper = 1\n',
    'pyshared/__init__.py': '',
    'pyshared/util.py': 'def util():\n    return 1\n',
    'shared/src/com/acme/shared/Core.java': 'package com.acme.shared;\n\npublic class Core {}\n',
    'services/src/com/acme/svc/Api.java': 'package com.acme.svc;\n\nimport com.acme.shared.Core;\nimport com.google.common.collect.Lists;\n\npublic class Api {}\n',
    'script.sh': '#!/bin/sh\necho hello\n',
  }
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  git(dir, ['add', '-A'], '2024-01-01T00:00:00Z')
  git(dir, ['commit', '-m', 'ML: three-language fixture'], '2024-01-01T00:00:00Z')
  return dir
}

/** Python `src/` layout: absolute imports must resolve without the src prefix. */
export function makeSrcLayoutRepo(base: string): string {
  const dir = join(base, 'srclayout-repo')
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-b', 'main'])
  const files: Record<string, string> = {
    'src/pyapp/__init__.py': 'from .core import run\n',
    'src/pyapp/core.py': 'def run():\n    return 1\n',
    'tests/test_app.py': 'import pyapp.core\n\n\ndef test_run():\n    assert pyapp.core.run() == 1\n',
  }
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  git(dir, ['add', '-A'], '2024-01-01T00:00:00Z')
  git(dir, ['commit', '-m', 'PY: src layout'], '2024-01-01T00:00:00Z')
  return dir
}

/** NodeNext-style import: `import ... from "./x.js"` resolving to a .ts source. */
export function makeNodeNextRepo(base: string): string {
  const dir = join(base, 'nodenext-repo')
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-b', 'main'])
  const files: Record<string, string> = {
    'lib/src/index.ts': 'export const value = 1\n',
    'tests/use.test.ts': 'import { value } from "../lib/src/index.js"\nexport const used = value\n',
  }
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(dir, path, '..'), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  git(dir, ['add', '-A'], '2024-01-01T00:00:00Z')
  git(dir, ['commit', '-m', 'NN: nodenext'], '2024-01-01T00:00:00Z')
  return dir
}

/** A single-branch history with `count` sequential commits, built in one fast-import pass. */
export function makeManyCommitsRepo(base: string, count = 1501): string {
  const dir = join(base, `many-repo-${count}`)
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-b', 'main'])
  const chunks: string[] = []
  const start = Date.UTC(2024, 0, 1) / 1000
  for (let index = 1; index <= count; index += 1) {
    const message = `${index}: step ${index}`
    const content = `value ${index}\n`
    chunks.push(
      `commit refs/heads/main\n` +
        `mark :${index}\n` +
        `committer Raswar Test <test@raswar.dev> ${start + index} +0000\n` +
        `data ${Buffer.byteLength(message)}\n${message}\n` +
        (index > 1 ? `from :${index - 1}\n` : '') +
        `M 644 inline step.txt\ndata ${Buffer.byteLength(content)}\n${content}\n`,
    )
  }
  execFileSync('git', ['fast-import', '--quiet'], { cwd: dir, input: chunks.join(''), stdio: ['pipe', 'pipe', 'pipe'] })
  return dir
}

/** A single-branch history with `count` sequential commits. */
export function makeLinearRepo(base: string, count = 45): string {
  const dir = join(base, `linear-repo-${count}`)
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '-b', 'main'])
  for (let index = 1; index <= count; index += 1) {
    const date = new Date(Date.UTC(2024, 0, 1 + index)).toISOString()
    commit(dir, `${index}: step ${index}`, `step-${index}.txt`, `value ${index}\n`, date)
  }
  return dir
}
