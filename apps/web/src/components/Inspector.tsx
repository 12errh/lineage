import type { GraphRow } from '@raswar/shared'
import { useState } from 'react'

interface Props {
  row: GraphRow | null
}

export function Inspector({ row }: Props) {
  const [copied, setCopied] = useState(false)

  async function copySha(sha: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(sha)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  return (
    <aside
      className="flex w-[360px] shrink-0 flex-col overflow-y-auto border-l border-[var(--border)] bg-[var(--surface)] p-6"
      aria-label="Commit inspector"
    >
      {row === null ? (
        <p className="text-sm leading-relaxed text-[var(--muted)]">Pick a commit on the graph to read its story.</p>
      ) : (
        <>
          <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--muted)]">Commit</p>
          <p className="mt-2 break-all font-mono text-[11.5px] text-[var(--muted)]">{row.sha}</p>
          <button
            type="button"
            onClick={() => void copySha(row.sha)}
            className="mt-2 self-start rounded-[4px] border border-[var(--border)] px-2 py-1 text-[11px] font-medium hover:bg-[var(--surface-2)]"
          >
            {copied ? 'Copied' : 'Copy SHA'}
          </button>

          <h2 className="mt-6 text-[20px] font-semibold leading-[1.25] tracking-[-0.011em]">{row.subject}</h2>

          <dl className="mt-6 space-y-3 border-t border-[var(--border)] pt-4 text-[13px]">
            <div>
              <dt className="text-[11px] uppercase tracking-[0.06em] text-[var(--muted)]">Author</dt>
              <dd className="mt-0.5">{row.author}</dd>
            </div>
            <div>
              <dt className="text-[11px] uppercase tracking-[0.06em] text-[var(--muted)]">Date</dt>
              <dd className="mt-0.5 font-mono text-[12px]">{new Date(row.date).toLocaleString()}</dd>
            </div>
            <div>
              <dt className="text-[11px] uppercase tracking-[0.06em] text-[var(--muted)]">Lane</dt>
              <dd className="mt-0.5 font-mono text-[12px]">L{row.lane}</dd>
            </div>
            {row.isMerge && (
              <div>
                <dt className="text-[11px] uppercase tracking-[0.06em] text-[var(--muted)]">Kind</dt>
                <dd className="mt-0.5">Merge commit</dd>
              </div>
            )}
          </dl>
        </>
      )}
    </aside>
  )
}
