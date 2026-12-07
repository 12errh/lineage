/** Wire contracts shared by the server and the web app. */

export interface HealthResponse {
  node: string
  git: { version: string }
  llm: { configured: boolean; model: string }
  cacheDir: string
}

export interface GraphRow {
  sha: string
  parents: string[]
  lane: number
  subject: string
  author: string
  date: string
  isMerge: boolean
  stats: { files: number; additions: number; deletions: number }
}

export interface GraphEdge {
  from: string
  to: string
  fromLane: number
  toLane: number
  kind: 'parent' | 'merge'
}

export interface GraphRef {
  name: string
  tipSha: string
  isRemote: boolean
}

export interface CommitsResponse {
  repoId: string
  total: number
  shown: number
  truncated: boolean
  laneCount: number
  rows: GraphRow[]
  edges: GraphEdge[]
  refs: GraphRef[]
  defaultBranch: string
  headSha: string
}
