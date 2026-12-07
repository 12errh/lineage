import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ModuleGraphResponse } from '@raswar/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import { buildModuleGraph } from '../src/core/moduleGraph'
import { makeMultilangRepo, makeNodeNextRepo, makeSrcLayoutRepo } from './fixtures/makeRepo'

let base: string
let repoPath: string

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'raswar-modules-'))
  repoPath = makeMultilangRepo(base)
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

describe('buildModuleGraph', () => {
  it('maps NodeNext .js specifiers onto TypeScript sources', async () => {
    const dir = makeNodeNextRepo(base)
    const graph = await buildModuleGraph(dir)
    expect(graph.edges).toContainEqual(
      expect.objectContaining({
        from: 'tests',
        to: 'lib/src',
        evidence: [expect.objectContaining({ file: 'tests/use.test.ts', line: 1, spec: '../lib/src/index.js' })],
      }),
    )
  })
  it('resolves absolute Python imports through a src/ layout', async () => {
    const dir = makeSrcLayoutRepo(base)
    const graph = await buildModuleGraph(dir)
    expect(graph.modules.map((module) => module.id).sort()).toEqual(['src/pyapp', 'tests'])
    expect(graph.edges).toContainEqual(
      expect.objectContaining({
        from: 'tests',
        to: 'src/pyapp',
        evidence: [expect.objectContaining({ file: 'tests/test_app.py', line: 1, spec: 'pyapp.core' })],
      }),
    )
  })

  it('aggregates modules by path segment and keeps import evidence', async () => {
    const graph = await buildModuleGraph(repoPath)

    expect(graph.modules.map((module) => module.id).sort()).toEqual(['app', 'lib', 'pyapi', 'pyshared', 'services', 'shared'])
    const app = graph.modules.find((module) => module.id === 'app')
    expect(app).toMatchObject({ path: 'app', kind: 'TypeScript' })
    expect(app?.files).toContain('app/src/main.ts')
    expect(app?.loc).toBeGreaterThan(0)

    const edge = graph.edges.find((candidate) => candidate.from === 'app' && candidate.to === 'lib')
    expect(edge?.weight).toBe(2)
    expect(edge?.evidence).toEqual(
      expect.arrayContaining([
        { file: 'app/src/main.ts', line: 1, spec: '../../lib/src/store' },
        { file: 'app/src/alias.ts', line: 1, spec: '@lib/store' },
      ]),
    )
  })

  it('represents a cycle once per direction instead of dropping it', async () => {
    const graph = await buildModuleGraph(repoPath)
    expect(graph.edges.some((edge) => edge.from === 'app' && edge.to === 'lib')).toBe(true)
    expect(graph.edges.some((edge) => edge.from === 'lib' && edge.to === 'app')).toBe(true)
    expect(graph.edges.filter((edge) => edge.from === edge.to)).toEqual([])
  })

  it('resolves Python and Java imports across modules', async () => {
    const graph = await buildModuleGraph(repoPath)

    const python = graph.edges.find((edge) => edge.from === 'pyapi' && edge.to === 'pyshared')
    expect(python?.evidence).toEqual([{ file: 'pyapi/api.py', line: 1, spec: 'pyshared.util' }])

    const java = graph.edges.find((edge) => edge.from === 'services' && edge.to === 'shared')
    expect(java?.evidence).toEqual([{ file: 'services/src/com/acme/svc/Api.java', line: 3, spec: 'com.acme.shared.Core' }])
  })

  it('lists external packages and unsupported languages without edges', async () => {
    const graph = await buildModuleGraph(repoPath)
    expect(graph.edges.map((edge) => `${edge.from}>${edge.to}`)).not.toContain('app>express')
    expect(graph.externals.map((entry) => entry.name)).toEqual(expect.arrayContaining(['express', 'com.google.common.collect.Lists']))
    expect(graph.externals.find((entry) => entry.name === 'express')?.usedBy).toContain('app')
    expect(graph.unsupported).toEqual([{ lang: 'Shell', files: 1 }])
  })
})

describe('GET /api/repos/:id/modules', () => {
  beforeEach(async () => {
    process.env.CACHE_DIR = await mkdtemp(join(tmpdir(), 'raswar-modules-cache-'))
    process.env.ALLOW_LOCAL_REPOS = '1'
  })

  it('serves the module graph for a ready repository', async () => {
    const app = await buildApp()
    await app.listen({ host: '127.0.0.1', port: 0 })
    const address = app.server.address()
    if (!address || typeof address === 'string') throw new Error('no port')
    const url = `http://127.0.0.1:${address.port}`

    const created = (await (await fetch(`${url}/api/repos`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: `file://${repoPath}` }),
    })).json()) as { repoId: string }

    for (let attempt = 0; attempt < 400; attempt += 1) {
      const snapshot = (await (await fetch(`${url}/api/repos/${created.repoId}`)).json()) as { status: string }
      if (snapshot.status === 'ready') break
      await new Promise((resolve) => setTimeout(resolve, 25))
    }

    const response = await fetch(`${url}/api/repos/${created.repoId}/modules`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as ModuleGraphResponse
    expect(body.repoId).toBe(created.repoId)
    expect(body.modules.map((module) => module.id)).toContain('pyapi')
    expect(body.edges.some((edge) => edge.from === 'services' && edge.to === 'shared')).toBe(true)

    await app.close()
  })
})
