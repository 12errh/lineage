import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../src/app'
import { makeMergeRepo } from './fixtures/makeRepo'
import { fetchAvatars } from '../src/core/avatars'

interface GhItem { author: { login: string; avatar_url: string } | null; commit: { author: { name: string; email: string } | null } }

const item = (name: string, email: string, avatar: string | null): GhItem => ({
  author: avatar ? { login: 'dev', avatar_url: avatar } : null,
  commit: { author: { name, email } },
})

const stub = (pages: GhItem[][]): typeof fetch => {
  let call = 0
  return vi.fn(async () => {
    const page = pages[Math.min(call, pages.length - 1)] ?? []
    call += 1
    return new Response(JSON.stringify(page), { status: 200 })
  }) as unknown as typeof fetch
}

describe('fetchAvatars', () => {
  it('keys avatars by lowercased git name and email, skipping unlinked accounts', async () => {
    const impl = stub([[
      item('Ada Lovelace', 'Ada@Example.com', 'https://avatars.githubusercontent.com/u/1'),
      item('Bob Stone', 'bob@example.com', null),
    ]])
    const map = await fetchAvatars('12errh', 'zen-proxy', impl)
    expect(map).toEqual({
      'ada lovelace': 'https://avatars.githubusercontent.com/u/1',
      'ada@example.com': 'https://avatars.githubusercontent.com/u/1',
    })
    expect(impl).toHaveBeenCalledTimes(1)
  })

  it('stops at a rate limit without throwing', async () => {
    const impl = vi.fn(async () => new Response('{}', { status: 403 })) as unknown as typeof fetch
    await expect(fetchAvatars('a', 'b', impl)).resolves.toEqual({})
  })

  it('pages until a short page, capped at five pages', async () => {
    const full = Array.from({ length: 100 }, (_, i) => item(`Dev ${i}`, `dev${i}@example.com`, `https://avatar/${i}`))
    const impl = stub([full, full, full, full, full, [item('Late', 'late@example.com', 'https://avatar/late')]])
    const map = await fetchAvatars('a', 'b', impl)
    expect(map['dev 0']).toBe('https://avatar/0')
    expect(impl).toHaveBeenCalledTimes(5)
    expect(map['late@example.com']).toBeUndefined()
  })
})

describe('avatars route', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  let base: string
  let repoId: string
  const originalCache = process.env.CACHE_DIR

  beforeAll(async () => {
    base = await mkdtemp(join(tmpdir(), 'raswar-avatars-'))
    process.env.CACHE_DIR = join(base, 'cache')
    process.env.ALLOW_LOCAL_REPOS = '1'
    const repoPath = makeMergeRepo(base)
    app = await buildApp()
    const created = await app.inject({ method: 'POST', url: '/api/repos', payload: { url: `file://${repoPath}` } })
    repoId = (created.json() as { repoId: string }).repoId
    for (let i = 0; i < 100; i++) {
      const snapshot = await app.inject({ method: 'GET', url: `/api/repos/${repoId}` })
      if ((snapshot.json() as { status: string }).status === 'ready') break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  })

  afterAll(async () => {
    await app.close()
    await rm(base, { recursive: true, force: true })
    process.env.CACHE_DIR = originalCache
  })

  it('serves avatars once and caches the upstream lookup', async () => {
    const impl = vi.fn(async () => new Response(JSON.stringify([{ author: { login: 'ada', avatar_url: 'https://avatars.githubusercontent.com/u/1' }, commit: { author: { name: 'Ada Lovelace', email: 'ada@example.com' } } }]), { status: 200 }))
    vi.stubGlobal('fetch', impl)
    const first = await app.inject({ method: 'GET', url: `/api/repos/${repoId}/avatars` })
    expect(first.statusCode).toBe(200)
    expect(first.json()).toMatchObject({ repoId, avatars: { 'ada lovelace': 'https://avatars.githubusercontent.com/u/1' } })
    await app.inject({ method: 'GET', url: `/api/repos/${repoId}/avatars` })
    expect(impl).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
  })

  it('rejects an unknown repository', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/repos/000000000000/avatars' })
    expect(response.statusCode).toBe(404)
  })
})
