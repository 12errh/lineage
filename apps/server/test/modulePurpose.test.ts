import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ModuleGraphResponse, ModulePurpose } from '@raswar/shared'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import { resetLlmOverride } from '../src/config'
import { makeMultilangRepo } from './fixtures/makeRepo'

let base: string
let cacheDir: string
let url: string
let close: () => Promise<void>
let repoId: string
let appModule: ModuleGraphResponse['modules'][number]

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'raswar-purpose-'))
  cacheDir = await mkdtemp(join(tmpdir(), 'raswar-purpose-cache-'))
  process.env.CACHE_DIR = cacheDir
  process.env.ALLOW_LOCAL_REPOS = '1'
  delete process.env.LLM_API_KEY
  delete process.env.LLM_BASE_URL
  delete process.env.LLM_MODEL
  resetLlmOverride()

  const repoPath = makeMultilangRepo(base)
  const app = await buildApp()
  await app.listen({ host: '127.0.0.1', port: 0 })
  const address = app.server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  url = `http://127.0.0.1:${address.port}`
  close = () => app.close()

  const created = (await (
    await fetch(`${url}/api/repos`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: `file://${repoPath}` }),
    })
  ).json()) as { repoId?: string }
  if (!created.repoId) throw new Error('no repo id')
  repoId = created.repoId

  for (let attempt = 0; attempt < 400; attempt += 1) {
    const snapshot = (await (await fetch(`${url}/api/repos/${repoId}`)).json()) as { status: string }
    if (snapshot.status === 'ready') break
    await new Promise((resolve) => setTimeout(resolve, 25))
  }

  const graph = (await (await fetch(`${url}/api/repos/${repoId}/modules`)).json()) as ModuleGraphResponse
  const picked = graph.modules.find((module) => module.id === 'app')
  if (!picked) throw new Error('no app module')
  appModule = picked
})

afterAll(async () => {
  await close?.()
  await rm(base, { recursive: true, force: true })
  await rm(cacheDir, { recursive: true, force: true })
})

describe('module purpose', () => {
  it('describes a module from its files without a model key', async () => {
    const response = await fetch(`${url}/api/repos/${repoId}/modules/purpose`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ moduleId: appModule.id }),
    })
    const body = (await response.json()) as ModulePurpose
    expect(response.status).toBe(200)
    expect(body.repoId).toBe(repoId)
    expect(body.moduleId).toBe(appModule.id)
    expect(body.mode).toBe('heuristic')
    expect(body.purpose.length).toBeGreaterThan(20)
    expect(body.citations.length).toBeGreaterThan(0)
    for (const file of body.citations) expect(appModule.files).toContain(file)
  })

  it('returns MODULE_NOT_FOUND for a module outside the graph', async () => {
    const response = await fetch(`${url}/api/repos/${repoId}/modules/purpose`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ moduleId: 'not-a-module' }),
    })
    const body = (await response.json()) as { error?: { code: string } }
    expect(response.status).toBe(404)
    expect(body.error?.code).toBe('MODULE_NOT_FOUND')
  })
})
