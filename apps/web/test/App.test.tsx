// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

const SNAPSHOT = {
  id: 'abc123def456',
  url: 'https://github.com/12errh/zen-proxy',
  owner: '12errh',
  name: 'zen-proxy',
  status: 'ready',
  commitCount: 128,
  defaultBranch: 'main',
  sizeBytes: 11_000_000,
}

function submit(url: string): void {
  fireEvent.change(screen.getByLabelText(/public github repository/i), { target: { value: url } })
  fireEvent.click(screen.getByRole('button', { name: /read repository/i }))
}

beforeEach(() => {
  FakeEventSource.instances = []
  vi.stubGlobal('EventSource', FakeEventSource)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('App intake', () => {
  it('renders the URL form', () => {
    render(<App />)
    expect(screen.getByLabelText(/public github repository/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /read repository/i })).toBeTruthy()
  })

  it('follows a clone from POST through SSE to the repository summary', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ repoId: 'abc123def456', cached: false }))
      .mockResolvedValueOnce(jsonResponse(SNAPSHOT))
      .mockResolvedValueOnce(
        jsonResponse({
          repoId: 'abc123def456',
          total: 2,
          shown: 2,
          truncated: false,
          laneCount: 1,
          defaultBranch: 'main',
          headSha: 'c2',
          rows: [
            { sha: 'c2', lane: 0, subject: 'Second commit', author: 'Rehan', date: '2026-01-02T00:00:00Z', isMerge: false },
            { sha: 'c1', lane: 0, subject: 'First commit', author: 'Rehan', date: '2026-01-01T00:00:00Z', isMerge: false },
          ],
          edges: [{ from: 'c2', to: 'c1', fromLane: 0, toLane: 0, kind: 'parent' }],
          refs: [{ name: 'main', tipSha: 'c2', isRemote: false }],
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    render(<App />)
    submit('https://github.com/12errh/zen-proxy')

    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1))
    const source = FakeEventSource.instances[0]!
    expect(source.url).toBe('/api/repos/abc123def456/events')

    source.emit('phase', { phase: 'cloning', percent: 40 })
    expect(await screen.findByText('Cloning repository')).toBeTruthy()
    expect(screen.getByText(/40%/)).toBeTruthy()

    source.emit('done', { status: 'ready' })
    expect(await screen.findByText('Ready')).toBeTruthy()
    expect(screen.getByText('zen-proxy')).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Second commit by Rehan' })).toBeTruthy()
    expect(screen.getByText('128 commits')).toBeTruthy()
    expect(source.closed).toBe(true)
    expect(fetchMock).toHaveBeenCalledWith('/api/repos/abc123def456')
    expect(fetchMock).toHaveBeenLastCalledWith('/api/repos/abc123def456/commits', expect.anything())
  })

  it('shows the server rejection message instead of starting a stream', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            error: {
              code: 'INVALID_URL',
              message: "That doesn't look like a GitHub repository URL.",
              hint: 'Paste a public URL like https://github.com/owner/repo.',
            },
          },
          400,
        ),
      ),
    )

    render(<App />)
    submit('https://gitlab.com/owner/repo')

    expect(await screen.findByText("That doesn't look like a GitHub repository URL.")).toBeTruthy()
    expect(screen.getByText('INVALID_URL')).toBeTruthy()
    expect(FakeEventSource.instances).toHaveLength(0)
  })

  it('closes the stream and explains an SSE error event', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse({ repoId: 'abc123def456', cached: false })))

    render(<App />)
    submit('https://github.com/secret/repo')

    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1))
    const source = FakeEventSource.instances[0]!
    source.emit('error', {
      error: { code: 'PRIVATE', message: 'This repository is private.', hint: 'Use a public one.' },
    })

    expect(await screen.findByText('This repository is private.')).toBeTruthy()
    expect(source.closed).toBe(true)
  })

  it('reports an unreachable server', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')))

    render(<App />)
    submit('https://github.com/owner/repo')

    expect(await screen.findByText('Cannot reach the server.')).toBeTruthy()
    expect(screen.getByText('NETWORK')).toBeTruthy()
  })
})
