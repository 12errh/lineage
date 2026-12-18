// @vitest-environment jsdom
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CommitDetail, CommitsResponse, FileDiff, InsightsResponse, ModuleGraphResponse, SearchResponse } from '@raswar/shared'
import App from '../src/App'

type Listener = (event: MessageEvent<string>) => void

class FakeEventSource {
  static instances: FakeEventSource[] = []
  url: string
  closed = false
  private listeners = new Map<string, Listener[]>()

  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }

  addEventListener(type: string, listener: Listener): void {
    const list = this.listeners.get(type) ?? []
    list.push(listener)
    this.listeners.set(type, list)
  }

  close(): void {
    this.closed = true
  }

  emit(type: string, data: unknown): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data: JSON.stringify(data) } as MessageEvent<string>)
    }
  }
}

const HEAD = 'b'.repeat(40)
const PARENT = 'a'.repeat(40)

const SNAPSHOT = {
  id: 'repo-1',
  url: 'https://github.com/12errh/zen-proxy',
  owner: '12errh',
  name: 'zen-proxy',
  status: 'ready',
  commitCount: 2,
  totalCommits: 2,
  branchCount: 1,
  defaultBranch: 'main',
  sizeBytes: 1_500_000,
}

const GRAPH: CommitsResponse = {
  repoId: 'repo-1',
  total: 2,
  shown: 2,
  offset: 0,
  truncated: false,
  laneCount: 1,
  defaultBranch: 'main',
  headSha: HEAD,
  oldestSha: PARENT,
  rows: [
    { sha: HEAD, parents: [PARENT], lane: 0, subject: "Merge branch 'feat/x'", author: 'Ada Lovelace', date: '2026-12-06T10:00:00Z', isMerge: true, stats: { files: 4, additions: 219, deletions: 0 } },
    { sha: PARENT, parents: [], lane: 0, subject: 'feat: real commit', author: 'Grace Hopper', date: '2026-12-01T10:00:00Z', isMerge: false, stats: { files: 2, additions: 12, deletions: 3 } },
  ],
  edges: [{ from: HEAD, to: PARENT, fromLane: 0, toLane: 0, kind: 'parent' }],
  refs: [{ name: 'main', tipSha: HEAD, isRemote: false }],
}

const MODULES: ModuleGraphResponse = {
  repoId: 'repo-1',
  modules: [
    { id: 'app', label: 'app', path: 'app', files: ['app/src/main.ts', 'app/src/alias.ts'], loc: 30, kind: 'TypeScript' },
    { id: 'lib', label: 'lib', path: 'lib', files: ['lib/src/store.ts'], loc: 12, kind: 'TypeScript' },
  ],
  edges: [{ from: 'app', to: 'lib', weight: 2, evidence: [{ file: 'app/src/main.ts', line: 1, spec: '../lib/src/store' }] }],
  externals: [{ name: 'express', usedBy: ['app'] }],
  unsupported: [],
}

const INSIGHTS: InsightsResponse = {
  repoId: 'repo-1',
  hotspots: [{ path: 'src/core.ts', commits: 2, churn: 15, additions: 12, deletions: 3, authors: ['Ada Lovelace'], sha: HEAD, date: '2026-12-06T10:00:00Z' }],
  cochanges: [{ a: 'src/core.ts', b: 'src/cli.ts', n: 3, ratio: 1, aEdits: 3, bEdits: 3, sha: HEAD }],
  learningPath: [
    { id: 'app', depth: 0, fanIn: 0, fanOut: 1, churn: 15 },
    { id: 'lib', depth: 1, fanIn: 1, fanOut: 0, churn: 0 },
  ],
}

const DETAIL: CommitDetail = {
  sha: HEAD,
  subject: "Merge branch 'feat/x'",
  body: '',
  author: { name: 'Ada Lovelace', email: 'ada@example.com' },
  date: '2026-12-06T10:00:00Z',
  parents: [PARENT],
  isMerge: true,
  files: [{ path: 'src/core.ts', additions: 12, deletions: 3, status: 'M' }],
}

const PARENT_DETAIL: CommitDetail = {
  sha: PARENT,
  subject: 'feat: real commit',
  body: '',
  author: { name: 'Grace Hopper', email: 'grace@example.com' },
  date: '2026-12-01T10:00:00Z',
  parents: [],
  isMerge: false,
  files: [{ path: 'src/core.ts', additions: 12, deletions: 3, status: 'M' }],
}

const DIFF: FileDiff = {
  sha: HEAD,
  path: 'src/core.ts',
  patch: '@@ -1,2 +1,3 @@\n const before = 0;\n+const next = 1;\n-const gone = 2;',
  truncated: false,
  binary: false,
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function stubFetch(): void {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === '/api/repos' && init?.method === 'POST') {
      expect(JSON.parse(String(init.body))).toEqual({ url: 'https://github.com/12errh/zen-proxy' })
      return jsonResponse({ repoId: 'repo-1', cached: false })
    }
    if (url === '/api/health') {
      return jsonResponse({ node: '26.13.1', git: { version: '2.56.1' }, llm: { configured: true, baseUrl: 'https://api.groq.com/openai/v1', model: 'env-model', provider: 'groq', reachable: true, keySource: 'env', overridden: false }, cacheDir: '/tmp/cache' })
    }
    if (url === '/api/settings/llm/models') return jsonResponse({ models: ['runtime-model', 'other-model'] })
    if (url === '/api/settings/llm' && init?.method === 'PUT') {
      const payload = JSON.parse(String(init.body)) as { baseUrl: string; model: string; apiKey?: string }
      expect(payload).toEqual({ baseUrl: 'https://api.groq.com/openai/v1', model: 'runtime-model', apiKey: 'runtime-key' })
      return jsonResponse({ applied: true, llm: { configured: true, baseUrl: payload.baseUrl, model: payload.model, provider: 'groq', reachable: true, keySource: 'settings', overridden: true } })
    }
    if (url === '/api/settings/llm' && init?.method === 'DELETE') {
      return jsonResponse({ applied: true, llm: { configured: true, baseUrl: 'https://api.groq.com/openai/v1', model: 'env-model', provider: 'groq', reachable: true, keySource: 'env', overridden: false } })
    }
    if (url === '/api/repos/repo-1') return jsonResponse(SNAPSHOT)
    if (url === '/api/repos/repo-1/commits') return jsonResponse(GRAPH)
    if (url === '/api/repos/repo-1/modules') return jsonResponse(MODULES)
    if (url === '/api/repos/repo-1/insights') return jsonResponse(INSIGHTS)
    if (url === '/api/repos/repo-1/authors') return jsonResponse({ repoId: 'repo-1', authors: [{ name: 'Ada Lovelace', email: 'ada@example.com' }, { name: 'Grace Hopper', email: 'grace@example.com' }] })
    if (url === '/api/repos/repo-1/avatars') return jsonResponse({ repoId: 'repo-1', avatars: { 'ada lovelace': 'https://avatars.githubusercontent.com/u/1' } })
    if (url === '/api/repos/repo-1/cancel' && init?.method === 'POST') return jsonResponse({ cancelled: true })
    if (url.startsWith('/api/repos/repo-1/commits?')) {
      const params = new URL(url, 'http://test').searchParams
      if (params.get('q') === 'real') {
        return jsonResponse({ ...GRAPH, total: 1, shown: 1, laneCount: 1, headSha: PARENT, rows: [GRAPH.rows[1]!], edges: [] })
      }
      return jsonResponse(GRAPH)
    }
    if (url.startsWith('/api/repos/repo-1/search?')) {
      const query = new URL(url, 'http://test').searchParams.get('q') ?? ''
      const body: SearchResponse = {
        repoId: 'repo-1',
        query,
        results: [{ sha: PARENT, subject: 'feat: real commit', author: 'Grace Hopper', date: '2026-12-01T10:00:00Z', isMerge: false, score: 4 }],
      }
      return jsonResponse(body)
    }
    if (url === `/api/repos/repo-1/commits/${HEAD}`) return jsonResponse(DETAIL)
    if (url === `/api/repos/repo-1/commits/${PARENT}`) return jsonResponse(PARENT_DETAIL)
    if (url === `/api/repos/repo-1/commits/${HEAD}/diff?path=src%2Fcore.ts`) return jsonResponse(DIFF)
    if (url === '/api/repos/repo-1/chat' && init?.method === 'POST') {
      expect(JSON.parse(String(init.body))).toEqual({ question: 'When was the merge added?', scope: { kind: 'global' } })
      return jsonResponse({
        answer: 'The merge **first appears** in commit `bbbbbbb` and joins feat/x.\n\n- It touches `src/core.ts`\n- See [the change](https://example.com/change)',
        citations: [{ sha: HEAD, files: ['src/core.ts'] }],
        insufficient: false,
        mode: 'ai',
        searched: 2,
      })
    }
    if (url === '/api/repos/repo-1/explain/commit' && init?.method === 'POST') {
      expect(JSON.parse(String(init.body))).toEqual({ sha: HEAD })
      const final = { sha: HEAD, text: 'The commit rewrites the core file src/core.ts.', citations: [{ sha: HEAD, files: ['src/core.ts'] }], mode: 'ai', confidence: 'high', cached: false }
      return new Response(`event: progress\ndata: {}\n\nevent: progress\ndata: {}\n\nevent: final\ndata: ${JSON.stringify(final)}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } })
    }
    return jsonResponse({ error: { code: 'NOT_FOUND', message: 'missing', hint: '' } }, 404)
  }))
}

async function analyze(): Promise<void> {
  fireEvent.change(screen.getByLabelText('Repository URL'), { target: { value: 'https://github.com/12errh/zen-proxy' } })
  fireEvent.click(screen.getByRole('button', { name: /Analyze/ }))
  await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1))
  const events = FakeEventSource.instances[0]!
  events.emit('phase', { phase: 'cloning', percent: 0 })
  events.emit('phase', { phase: 'cloned', percent: 100 })
  events.emit('done', { repoId: 'repo-1' })
}

configure({ asyncUtilTimeout: 5000 })

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  vi.spyOn(Storage.prototype, 'getItem').mockReturnValue(null)
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('scrollTo', vi.fn())
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null as never)
  vi.stubGlobal('ResizeObserver', class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  })
  FakeEventSource.instances = []
  vi.stubGlobal('EventSource', FakeEventSource)
  stubFetch()
  vi.stubGlobal('IntersectionObserver', class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): [] { return [] }
  })
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: query.includes('1024'),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('repository intake', () => {
  it('clones, reads facts, then opens a graph built from the API', async () => {
    render(<App />)
    await analyze()

    expect(await screen.findByText(/zen-proxy is ready/)).toBeTruthy()
    expect(screen.getByText('1.4 MB')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Open workspace/ }))

    expect((await screen.findAllByText("Merge branch 'feat/x'")).length).toBeGreaterThan(0)
    expect(screen.getByText('feat: real commit')).toBeTruthy()
    expect(screen.getAllByText(/Grace/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Ada Lovelace/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/\+219/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/\+12/).length).toBeGreaterThan(0)
    expect(screen.getAllByText('bbbbbbb').length).toBeGreaterThan(0)
    expect(FakeEventSource.instances[0]!.closed).toBe(true)

    fireEvent.click(await screen.findByRole('tab', { name: /Files/ }))
    fireEvent.click(await screen.findByText('core.ts'))
    expect(await screen.findByText('const next = 1;')).toBeTruthy()
    expect(screen.getByText('const before = 0;')).toBeTruthy()
  })

  it('answers a repository-scoped question from the chat endpoint', async () => {
    render(<App />)
    await analyze()
    fireEvent.click(await screen.findByRole('button', { name: /Open workspace/ }))
    await screen.findAllByText("Merge branch 'feat/x'")

    const pill = screen.getByText(/Ask about this repository/).closest('button')
    expect(pill).toBeTruthy()
    fireEvent.click(pill!)

    await screen.findByRole('dialog', { name: 'Chat' })
    fireEvent.click(screen.getByRole('tab', { name: /Repository/ }))
    fireEvent.change(screen.getByLabelText('Ask a question'), { target: { value: 'When was the merge added?' } })
    fireEvent.click(screen.getByLabelText('Send'))

    const dialog = screen.getByRole('dialog', { name: 'Chat' })
    await waitFor(() => expect(dialog.textContent).toContain('first appears in commit bbbbbbb'), { timeout: 4000 })
    await waitFor(() => expect(dialog.textContent).toContain('Searched 2'), { timeout: 4000 })
    expect(await screen.findByRole('button', { name: '2 sources' })).toBeTruthy()

    expect(dialog.querySelector('strong')?.textContent).toBe('first appears')
    expect(dialog.querySelector('code')?.textContent).toBe('bbbbbbb')
    expect(screen.getByRole('link', { name: 'the change' }).getAttribute('href')).toBe('https://example.com/change')

    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    fireEvent.click(screen.getByRole('button', { name: 'Copy answer' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining('first appears')))
    expect(await screen.findByRole('button', { name: 'Copied answer' })).toBeTruthy()
  })

  it('filters commits through the API and selects a palette search hit', async () => {
    render(<App />)
    await analyze()
    fireEvent.click(await screen.findByRole('button', { name: /Open workspace/ }))
    expect((await screen.findAllByText("Merge branch 'feat/x'")).length).toBeGreaterThan(0)

    fireEvent.change(screen.getByLabelText('Search commits'), { target: { value: 'real' } })
    await waitFor(() => expect(screen.queryByText("Merge branch 'feat/x'")).toBeNull())
    expect(screen.getAllByText('feat: real commit').length).toBeGreaterThan(0)
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/commits?q=real'), expect.anything())

    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    const dialog = await screen.findByRole('dialog', { name: 'Command palette' })
    fireEvent.change(within(dialog).getByLabelText('Search'), { target: { value: 'real' } })
    const option = await within(dialog).findByRole('option', { name: /feat: real commit/ })
    fireEvent.click(option)

    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/search?q=real'), expect.anything()))
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes(`/api/repos/repo-1/commits/${PARENT}`))).toBe(true))
  })

  it('opens the dropdown card and selects a filter by keyboard', async () => {
    render(<App />)
    await analyze()
    fireEvent.click(await screen.findByRole('button', { name: /Open workspace/ }))

    const author = screen.getByRole('combobox', { name: 'Author' })
    fireEvent.click(author)
    const list = await screen.findByRole('listbox', { name: 'Author' })
    expect(within(list).getAllByRole('option').length).toBeGreaterThan(1)

    fireEvent.keyDown(author, { key: 'ArrowDown' })
    await waitFor(() => expect(author.getAttribute('aria-activedescendant')).toContain('opt-1'))
    fireEvent.keyDown(author, { key: 'Enter' })
    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/commits?author='), expect.anything()))
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Author' }).textContent).not.toBe('Author'))
  })

  it('renders the real module graph and its evidence in the workspace', async () => {
    render(<App />)
    await analyze()
    fireEvent.click(await screen.findByRole('button', { name: /Open workspace/ }))
    expect((await screen.findAllByText("Merge branch 'feat/x'")).length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: 'Modules' }))
    const app = await screen.findByRole('button', { name: 'app module' })
    expect(fetch).toHaveBeenCalledWith('/api/repos/repo-1/modules')
    const summary = await screen.findByTestId('graph-summary')
    expect(summary.textContent).toContain('2 modules · 1 import')
    expect(summary.textContent).toContain('no cycles')
    fireEvent.click(app)
    expect(await screen.findByText('TypeScript module · 2 files · 30 lines. Imports are resolved from source, not guessed.')).toBeTruthy()
    expect(screen.getByText('Depends on · 1')).toBeTruthy()
    expect(screen.getByText('Depended on by · 0')).toBeTruthy()
    expect(screen.getByText(/Nothing depends on/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'lib' }))
    expect(await screen.findByText('Depended on by · 1')).toBeTruthy()
    expect(screen.getByText(/modules are affected/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /1 evidence/ }))
    expect(await screen.findByText('app/src/main.ts')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '← All modules' }))
    expect(await screen.findByText('express')).toBeTruthy()

    const reset = screen.getByRole('button', { name: 'Reset view' })
    const before = reset.textContent
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
    expect(reset.textContent).not.toBe(before)
    fireEvent.click(reset)
    expect(reset.textContent).toBe('100%')
    fireEvent.click(screen.getByRole('button', { name: 'Fit to view' }))
    expect(reset.textContent).not.toBe('100%')
  })

  it('renders hotspots and the learning path from the API', async () => {
    render(<App />)
    await analyze()
    expect(await screen.findByText('Start here')).toBeTruthy()
    expect(fetch).toHaveBeenCalledWith('/api/repos/repo-1/insights')
    fireEvent.click(await screen.findByRole('button', { name: /Open workspace/ }))
    await screen.findAllByText("Merge branch 'feat/x'")
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/repos/repo-1/avatars'))
    expect((await screen.findAllByAltText('Ada Lovelace')).length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('button', { name: 'Insights' }))
    expect((await screen.findAllByText('core.ts')).length).toBeGreaterThan(0)
    expect(fetch).toHaveBeenCalledWith('/api/repos/repo-1/insights')
    expect(screen.getByText('3 shared commits')).toBeTruthy()
    expect(screen.getByText('Follow the imports')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Entry point/ }))
    expect(await screen.findByText('← All modules')).toBeTruthy()
  })

  it('renders the served explanation with verified citations', async () => {
    render(<App />)
    await analyze()
    fireEvent.click(await screen.findByRole('button', { name: /Open workspace/ }))
    expect(await screen.findByText('The commit rewrites the core file src/core.ts.', undefined, { timeout: 3000 })).toBeTruthy()
    expect(fetch).toHaveBeenCalledWith('/api/repos/repo-1/explain/commit', expect.objectContaining({ method: 'POST' }))
    expect(await screen.findByText('1 citation verified against repository facts')).toBeTruthy()
  })

  it('cancels a running analysis from the landing page', async () => {
    render(<App />)
    fireEvent.change(screen.getByLabelText('Repository URL'), { target: { value: 'https://github.com/12errh/zen-proxy' } })
    fireEvent.click(screen.getByRole('button', { name: /Analyze/ }))
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/repos/repo-1/cancel', { method: 'POST' }))
    expect(FakeEventSource.instances[0]!.closed).toBe(true)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull())
    expect((screen.getByRole('button', { name: /Analyze/ }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('lists remote branches and the full author roster in filters', async () => {
    const baseFetch = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.startsWith('/api/repos/repo-1/commits?')) {
        return jsonResponse({ ...GRAPH, refs: [...GRAPH.refs, { name: 'feat/x', tipSha: PARENT, isRemote: true }] })
      }
      if (url === '/api/repos/repo-1/authors') {
        return jsonResponse({ repoId: 'repo-1', authors: [{ name: 'Older Author', email: 'older@example.com' }] })
      }
      return baseFetch(input, init)
    })

    render(<App />)
    await analyze()
    fireEvent.click(await screen.findByRole('button', { name: /Open workspace/ }))
    await screen.findAllByText("Merge branch 'feat/x'")

    fireEvent.click(screen.getByRole('combobox', { name: 'Branch' }))
    const branchList = await screen.findByRole('listbox', { name: 'Branch' })
    expect(within(branchList).getByRole('option', { name: /feat\/x/ })).toBeTruthy()
    fireEvent.keyDown(document, { key: 'Escape' })

    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/repos/repo-1/authors'))
    fireEvent.click(screen.getByRole('combobox', { name: 'Author' }))
    const authorList = await screen.findByRole('listbox', { name: 'Author' })
    expect(within(authorList).getByRole('option', { name: /Older Author/ })).toBeTruthy()
  })

  it('loads inspector details for a search hit outside the loaded commit page', async () => {
    const baseFetch = vi.mocked(fetch).getMockImplementation()!
    const oldSha = 'd'.repeat(40)
    const oldDetail: CommitDetail = { ...PARENT_DETAIL, sha: oldSha, subject: 'old: off-page commit' }
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.startsWith('/api/repos/repo-1/search?')) {
        return jsonResponse({ repoId: 'repo-1', query: 'old', results: [{ sha: oldSha, subject: 'old: off-page commit', author: 'Grace Hopper', date: '2026-11-01T10:00:00Z', isMerge: false, score: 5 }] })
      }
      if (url === `/api/repos/repo-1/commits/${oldSha}`) return jsonResponse(oldDetail)
      if (url === '/api/repos/repo-1/explain/commit' && init?.method === 'POST') {
        const final = { sha: oldSha, text: 'Facts only.', citations: [], mode: 'heuristic', confidence: 'low', cached: false }
        return new Response(`event: final\ndata: ${JSON.stringify(final)}\n\n`, { status: 200, headers: { 'content-type': 'text/event-stream' } })
      }
      return baseFetch(input, init)
    })

    render(<App />)
    await analyze()
    fireEvent.click(await screen.findByRole('button', { name: /Open workspace/ }))
    await screen.findAllByText("Merge branch 'feat/x'")
    fireEvent.keyDown(window, { key: 'k', metaKey: true })
    const palette = await screen.findByRole('dialog', { name: 'Command palette' })
    fireEvent.change(within(palette).getByLabelText('Search'), { target: { value: 'old' } })
    fireEvent.click(await within(palette).findByRole('option', { name: /old: off-page commit/ }))

    await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringContaining(`/api/repos/repo-1/commits/${oldSha}`)))
    expect(await screen.findByText('old: off-page commit')).toBeTruthy()
    expect(screen.queryByText('This commit is not on the loaded graph.')).toBeNull()
  })

  it('keeps the range summary dialog open while choosing refs', async () => {
    render(<App />)
    await analyze()
    fireEvent.click(await screen.findByRole('button', { name: /Open workspace/ }))
    await screen.findAllByText("Merge branch 'feat/x'")
    fireEvent.click(screen.getByRole('button', { name: 'Summarize range' }))
    const dialog = await screen.findByRole('dialog', { name: 'Range summary' })
    const from = within(dialog).getByRole('combobox', { name: 'From (exclusive)' })
    fireEvent.click(from)
    const list = await screen.findByRole('listbox', { name: 'From (exclusive)' })
    const option = within(list).getByRole('option', { name: /main/ })
    fireEvent.pointerDown(option)
    fireEvent.click(option)
    expect(screen.getByRole('dialog', { name: 'Range summary' })).toBeTruthy()
    expect(within(dialog).getByRole('combobox', { name: 'From (exclusive)' }).textContent).toContain('main')
  })

  it('shows a shallow history window and requests older history', async () => {
    const baseFetch = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input)
      if (url === '/api/repos/repo-1') return jsonResponse({ ...SNAPSHOT, shallow: true })
      if (url.startsWith('/api/repos/repo-1/commits?')) return jsonResponse({ ...GRAPH, shallow: true })
      if (url === '/api/repos/repo-1/deepen' && init?.method === 'POST') {
        return jsonResponse({ ...SNAPSHOT, shallow: true, totalCommits: 4 })
      }
      return baseFetch(input, init)
    })

    render(<App />)
    await analyze()
    fireEvent.click(await screen.findByRole('button', { name: /Open workspace/ }))
    await screen.findAllByText("Merge branch 'feat/x'")
    expect(screen.getByText('recent window')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Load older history' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/repos/repo-1/deepen', { method: 'POST' }))
  })

  it('rejects a non-GitHub URL without calling the API', () => {
    render(<App />)
    fireEvent.change(screen.getByLabelText('Repository URL'), { target: { value: 'zen proxy' } })
    fireEvent.click(screen.getByRole('button', { name: /Analyze/ }))
    expect(screen.getByText(/doesn't look like a repository URL/)).toBeTruthy()
    expect(fetch).not.toHaveBeenCalledWith('/api/repos', expect.anything())
  })

  it('loads older commits on demand and appends them to the graph', async () => {
    const baseFetch = vi.mocked(fetch).getMockImplementation()!
    const older = { sha: 'c'.repeat(40), parents: [], lane: 0, subject: 'feat: older commit', author: 'Ada Lovelace', date: '2026-11-01T10:00:00Z', isMerge: false, stats: { files: 1, additions: 1, deletions: 0 } }
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.startsWith('/api/repos/repo-1/commits?')) {
        const params = new URL(url, 'http://test').searchParams
        if (params.get('offset') === '2') {
          return jsonResponse({ ...GRAPH, total: 3, shown: 1, offset: 2, truncated: false, rows: [older], edges: [] })
        }
        return jsonResponse({ ...GRAPH, total: 3, shown: 2, offset: 0, truncated: true })
      }
      return baseFetch(input, init)
    })

    render(<App />)
    await analyze()
    fireEvent.click(await screen.findByRole('button', { name: /Open workspace/ }))
    expect((await screen.findAllByText("Merge branch 'feat/x'")).length).toBeGreaterThan(0)
    expect(screen.getByText('2 of 3 commits')).toBeTruthy()

    fireEvent.click(await screen.findByRole('button', { name: /Load older commits/ }))
    expect(await screen.findByText('feat: older commit')).toBeTruthy()
    await waitFor(() => expect(screen.queryByRole('button', { name: /Load older commits/ })).toBeNull())
    expect(screen.getByText('3 of 3 commits')).toBeTruthy()
  })

  it('applies AI settings through the server and updates the settings status', async () => {
    render(<App />)
    await analyze()
    fireEvent.click(await screen.findByRole('button', { name: /Open workspace/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Settings' }))
    const dialog = screen.getByRole('dialog', { name: 'Settings' })
    fireEvent.click(within(dialog).getByText(/from \/models/))
    const select = within(dialog).getByRole('combobox', { name: 'Model' })
    fireEvent.click(select)
    fireEvent.click(await screen.findByRole('option', { name: 'runtime-model' }))
    await waitFor(() => expect(select.textContent).toContain('runtime-model'))
    fireEvent.change(within(dialog).getByPlaceholderText('gsk_…'), { target: { value: 'runtime-key' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save & test' }))
    await waitFor(() => expect(within(dialog).getByText(/groq · runtime-model · reachable/)).toBeTruthy())
    expect(within(dialog).getByText('Settings override active.')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: /Use \.env/ }))
    await waitFor(() => expect(within(dialog).getByText(/groq · env-model · reachable/)).toBeTruthy())
    expect(within(dialog).getByText(/using \.env/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close settings' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull())
  })
})
