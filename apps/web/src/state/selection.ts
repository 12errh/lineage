import { useSyncExternalStore } from 'react'

let selected: string | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function selectCommit(sha: string | null): void {
  if (selected === sha) return
  selected = sha
  for (const listener of listeners) listener()
}

export function useSelectedCommit(): string | null {
  return useSyncExternalStore(subscribe, () => selected)
}
