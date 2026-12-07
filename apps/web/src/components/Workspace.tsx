import type { CommitsResponse } from '@raswar/shared'
import { useEffect, useState } from 'react'
import { CommitGraph } from './CommitGraph'
import { Inspector } from './Inspector'
import { selectCommit, useSelectedCommit } from '../state/selection'

interface RepoSummary {
  id: string
  owner: string
  name: string
  commitCount?: number
  totalCommits?: number
  branchCount?: number
  defaultBranch?: string
}

type GraphState =
  | { status: 'loading' }
  | { status: 'ready'; model: CommitsResponse }
  | { status: 'error'; message: string }

interface Props {
  repo: RepoSummary
  onLeave: () => void
}

export function Workspace({ repo, onLeave }: Props) {
  const [state, setState] = useState<GraphState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const selected = useSelectedCommit()

  useEffect(() => {
    selectCommit(null)
    const controller = new AbortController()
    setState({ status: 'loading' })

    fetch(`/api/repos/${repo.id}/commits`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`The graph request failed with HTTP ${response.status}.`)
        return (await response.json()) as CommitsResponse
      })
      .then((model) => {
        if (!controller.signal.aborted) setState({ status: 'ready', model })
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState({ status: 'error', message: error instanceof Error ? error.message : 'The graph could not be read.' })
      })

    return () => controller.abort()
  }, [repo.id, attempt])

  const model = state.status === 'ready' ? state.model : null
  const selectedRow = model ? (model.rows.find((row) => row.sha === selected) ?? null) : null
  const branchNames = model ? [...new Set(model.refs.filter((ref) => !ref.isRemote).map((ref) => ref.name))] : []

  return (
    <div className="flex h-screen flex-col bg-[var(--bg)] text-[var(--fg)]">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-5">
        <div className="min-w-0">
          <p className="truncate text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">{repo.owner}</p>
          <h1 className="truncate text-[15px] font-semibold leading-tight tracking-[-0.011em]">{repo.name}</h1>
        </div>

        <span className="flex items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--success)]">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--success)]" />
          Ready
        </span>

        {repo.commitCount !== undefined && (
          <span className="font-mono text-[11px] tabular-nums text-[var(--muted)]">{repo.commitCount} commits</span>
        )}
        {repo.totalCommits !== undefined && repo.totalCommits !== repo.commitCount && (
          <span className="font-mono text-[11px] tabular-nums text-[var(--muted)]">{repo.totalCommits} all branches</span>
        )}

        {branchNames.slice(0, 4).map((name) => (
          <span
            key={name}
            className="max-w-[140px] truncate rounded-[4px] border border-[var(--border)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--muted)]"
          >
            {name}
          </span>
        ))}

        <span className="ml-auto hidden text-[11px] text-[var(--muted)] md:block">⌘ + scroll to zoom</span>
        <button
          type="button"
          onClick={onLeave}
          className="rounded-[6px] border border-[var(--border)] px-3 py-1.5 text-[12px] font-medium hover:bg-[var(--surface-2)]"
        >
          New repository
        </button>
      </header>

      <div className="flex min-h-0 flex-1">
        <section className="min-w-0 flex-1" aria-label="Commit history">
          {state.status === 'loading' && (
            <div role="status" className="space-y-2 p-6">
              {Array.from({ length: 12 }, (_, index) => (
                <div
                  key={index}
                  className="h-4 animate-pulse rounded bg-[var(--surface-2)] motion-reduce:animate-none"
                  style={{ width: `${82 - (index % 4) * 9}%` }}
                />
              ))}
            </div>
          )}

          {state.status === 'error' && (
            <div role="alert" className="m-6 rounded-[6px] border border-[var(--border)] bg-[var(--surface)] p-4">
              <p className="text-[var(--error)]">{state.message}</p>
              <button
                type="button"
                onClick={() => setAttempt((current) => current + 1)}
                className="mt-3 rounded-[6px] border border-[var(--border)] px-3 py-1.5 text-[12px] font-medium hover:bg-[var(--surface-2)]"
              >
                Retry
              </button>
            </div>
          )}

          {model && (
            <CommitGraph
              model={model}
              selected={selected}
              onSelect={(sha) => {
                selectCommit(sha)
              }}
            />
          )}
        </section>

        <Inspector row={selectedRow} />
      </div>
    </div>
  )
}
