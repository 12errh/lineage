import { useEffect, useRef, useState } from 'react'

interface ErrorInfo {
  code: string
  message: string
  hint: string
}

interface RepoSummary {
  id: string
  url: string
  owner: string
  name: string
  status: string
  commitCount?: number
  totalCommits?: number
  branchCount?: number
  defaultBranch?: string
  sizeBytes?: number
}

type View =
  | { kind: 'intake' }
  | { kind: 'working'; phase: string; percent?: number }
  | { kind: 'ready'; repo: RepoSummary }
  | { kind: 'error'; error: ErrorInfo }

const PHASE_LABEL: Record<string, string> = {
  queued: 'Queued',
  cloning: 'Cloning repository',
  cloned: 'Indexing history',
  ready: 'Ready',
}

function isErrorInfo(value: unknown): value is ErrorInfo {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Record<string, unknown>
  return typeof candidate.code === 'string' && typeof candidate.message === 'string' && typeof candidate.hint === 'string'
}

function formatSize(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export default function App() {
  const [view, setView] = useState<View>({ kind: 'intake' })
  const [url, setUrl] = useState('')
  const stream = useRef<EventSource | null>(null)

  useEffect(() => () => stream.current?.close(), [])

  async function readRepository(input: string): Promise<void> {
    stream.current?.close()
    setView({ kind: 'working', phase: 'queued' })

    let response: Response
    try {
      response = await fetch('/api/repos', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: input }),
      })
    } catch {
      setView({
        kind: 'error',
        error: { code: 'NETWORK', message: 'Cannot reach the server.', hint: 'Is `npm run dev` running on :8787?' },
      })
      return
    }

    const body: unknown = await response.json().catch(() => null)
    if (!response.ok) {
      const error = body && typeof body === 'object' && 'error' in body ? body.error : undefined
      setView({
        kind: 'error',
        error: isErrorInfo(error)
          ? error
          : { code: 'UNKNOWN', message: 'The server rejected that URL.', hint: 'Retry with a public GitHub repository URL.' },
      })
      return
    }

    const repoId =
      body && typeof body === 'object' && 'repoId' in body && typeof body.repoId === 'string' ? body.repoId : undefined
    if (!repoId) {
      setView({ kind: 'error', error: { code: 'UNKNOWN', message: 'The server returned no repository.', hint: 'Retry.' } })
      return
    }

    const events = new EventSource(`/api/repos/${repoId}/events`)
    stream.current = events

    events.addEventListener('phase', (event) => {
      const data: unknown = JSON.parse((event as MessageEvent<string>).data)
      if (!data || typeof data !== 'object' || !('phase' in data) || typeof data.phase !== 'string') return
      const phase = data.phase
      const percent = 'percent' in data && typeof data.percent === 'number' ? data.percent : undefined
      setView((current) =>
        current.kind === 'working' ? { kind: 'working', phase, ...(percent !== undefined ? { percent } : {}) } : current,
      )
    })

    events.addEventListener('done', async () => {
      events.close()
      stream.current = null
      try {
        const summary = await fetch(`/api/repos/${repoId}`)
        const repo = (await summary.json()) as RepoSummary
        setView({ kind: 'ready', repo })
      } catch {
        setView({
          kind: 'error',
          error: { code: 'NETWORK', message: 'The clone finished, but the summary was lost.', hint: 'Retry the same URL.' },
        })
      }
    })

    events.addEventListener('error', (event) => {
      const raw = (event as MessageEvent<string>).data
      if (!raw) return
      const parsed: unknown = JSON.parse(raw)
      const error = parsed && typeof parsed === 'object' && 'error' in parsed ? parsed.error : undefined
      if (isErrorInfo(error)) {
        events.close()
        stream.current = null
        setView({ kind: 'error', error })
      }
    })
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-10">
      <section className="w-full max-w-[520px] rounded-[10px] border border-[var(--border)] bg-[var(--surface)] p-8 shadow-[0_1px_2px_rgba(0,0,0,.04),0_8px_24px_rgba(0,0,0,.06)]">
        <header className="mb-6">
          <h1 className="text-[28px] font-semibold leading-[1.15] tracking-[-0.02em]">Raswar</h1>
          <p className="mt-1 text-[var(--muted)]">Read a repository. See its story.</p>
        </header>

        {view.kind === 'intake' && (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void readRepository(url)
            }}
            className="space-y-3"
          >
            <label className="block text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--muted)]" htmlFor="repo-url">
              Public GitHub repository
            </label>
            <input
              id="repo-url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="https://github.com/owner/repo"
              autoComplete="off"
              spellCheck={false}
              className="w-full rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2 font-mono text-[12.5px] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/20"
            />
            <button
              type="submit"
              className="w-full rounded-[6px] bg-[var(--accent)] px-3 py-2 text-[13px] font-medium text-white transition-opacity hover:opacity-90"
            >
              Read repository
            </button>
            <p className="pt-1 text-[11.5px] text-[var(--muted)]">
              Raswar clones it live, parses the full Git history, and never sends code to the model without a reason.
            </p>
          </form>
        )}

        {view.kind === 'working' && (
          <div role="status" aria-live="polite" className="space-y-3">
            <p className="font-medium">{PHASE_LABEL[view.phase] ?? view.phase}</p>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]">
              <div
                className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-300"
                style={{ width: `${view.percent ?? (view.phase === 'cloned' ? 92 : 12)}%` }}
              />
            </div>
            <p className="font-mono text-[11.5px] text-[var(--muted)]">
              {url.trim() || 'repository'} {view.percent !== undefined ? `· ${view.percent}%` : ''}
            </p>
          </div>
        )}

        {view.kind === 'error' && (
          <div role="alert" className="space-y-3">
            <div className="rounded-[6px] border border-[var(--border)] bg-[var(--surface-2)] p-4">
              <p className="font-medium text-[var(--error)]">{view.error.message}</p>
              <p className="mt-1 text-[var(--muted)]">{view.error.hint}</p>
              <p className="mt-2 font-mono text-[11px] text-[var(--muted)]">{view.error.code}</p>
            </div>
            <button
              type="button"
              onClick={() => setView({ kind: 'intake' })}
              className="rounded-[6px] border border-[var(--border)] px-3 py-2 text-[13px] font-medium hover:bg-[var(--surface-2)]"
            >
              Try another repository
            </button>
          </div>
        )}

        {view.kind === 'ready' && (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">{view.repo.owner}</p>
                <h2 className="text-[20px] font-semibold leading-[1.25] tracking-[-0.011em]">{view.repo.name}</h2>
              </div>
              <span className="flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--success)]">
                <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--success)]" />
                Ready
              </span>
            </div>
            <dl className="divide-y divide-[var(--border)] border-y border-[var(--border)] font-mono text-[11.5px] tabular-nums">
              {view.repo.commitCount !== undefined && (
                <div className="flex justify-between py-2">
                  <dt className="text-[var(--muted)]">Commits</dt>
                  <dd>{view.repo.commitCount}</dd>
                </div>
              )}
              {view.repo.totalCommits !== undefined && view.repo.totalCommits !== view.repo.commitCount && (
                <div className="flex justify-between py-2">
                  <dt className="text-[var(--muted)]">All branches</dt>
                  <dd>
                    {view.repo.totalCommits}
                    {view.repo.branchCount !== undefined ? ` · ${view.repo.branchCount} refs` : ''}
                  </dd>
                </div>
              )}
              {view.repo.defaultBranch && (
                <div className="flex justify-between py-2">
                  <dt className="text-[var(--muted)]">Default branch</dt>
                  <dd>{view.repo.defaultBranch}</dd>
                </div>
              )}
              {view.repo.sizeBytes !== undefined && (
                <div className="flex justify-between py-2">
                  <dt className="text-[var(--muted)]">Size</dt>
                  <dd>{formatSize(view.repo.sizeBytes)}</dd>
                </div>
              )}
            </dl>
            <button
              type="button"
              onClick={() => {
                setUrl('')
                setView({ kind: 'intake' })
              }}
              className="rounded-[6px] border border-[var(--border)] px-3 py-2 text-[13px] font-medium hover:bg-[var(--surface-2)]"
            >
              Read another repository
            </button>
          </div>
        )}
      </section>
    </main>
  )
}
