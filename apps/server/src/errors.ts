export type ErrorCode =
  | 'INVALID_URL'
  | 'NOT_FOUND'
  | 'PRIVATE'
  | 'EMPTY'
  | 'TOO_LARGE'
  | 'GIT_MISSING'
  | 'NETWORK'
  | 'LLM_UNAVAILABLE'
  | 'BAD_REQUEST'
  | 'NOT_READY'
  | 'COMMIT_NOT_FOUND'
  | 'MODULE_NOT_FOUND'
  | 'FILE_NOT_FOUND'
  | 'RANGE_INVALID'
  | 'RANGE_EMPTY'
  | 'RANGE_NOT_ANCESTOR'
  | 'INTERNAL'

interface ErrorSpec {
  status: number
  message: string
  hint: string
}

const TAXONOMY: Record<ErrorCode, ErrorSpec> = {
  INVALID_URL: {
    status: 400,
    message: "That doesn't look like a GitHub repository URL.",
    hint: 'Paste a public URL like https://github.com/owner/repo.',
  },
  NOT_FOUND: {
    status: 404,
    message: 'Repository not found, or it has been renamed.',
    hint: 'Check the owner and repository name, then retry.',
  },
  PRIVATE: {
    status: 403,
    message: 'This repository is private. Lineage only reads public repositories.',
    hint: 'Use a public repository, or make this one public.',
  },
  EMPTY: {
    status: 422,
    message: 'This repository has no commits yet.',
    hint: 'Push at least one commit, then retry.',
  },
  TOO_LARGE: {
    status: 413,
    message: 'This repository exceeded the server storage or clone budget.',
    hint: 'Retry with the shallow history window, or run a larger self-hosted server for full clone coverage.',
  },
  GIT_MISSING: {
    status: 500,
    message: 'Git is not installed or not on PATH.',
    hint: 'Install git and make sure `git --version` works.',
  },
  NETWORK: {
    status: 502,
    message: "Couldn't reach GitHub. Check the connection and retry.",
    hint: 'GitHub could not be reached, or the clone was interrupted.',
  },
  LLM_UNAVAILABLE: {
    status: 503,
    message: 'The language model is unavailable.',
    hint: 'Deterministic facts are still shown.',
  },
  NOT_READY: {
    status: 409,
    message: 'This repository is still being processed.',
    hint: 'Wait for the ready event, then retry.',
  },
  BAD_REQUEST: {
    status: 400,
    message: 'The request is missing or malformed.',
    hint: 'Send JSON with the expected fields.',
  },
  COMMIT_NOT_FOUND: {
    status: 404,
    message: 'That commit is not in this repository.',
    hint: 'Reload the graph and pick a commit from it.',
  },
  FILE_NOT_FOUND: {
    status: 404,
    message: 'That file is not part of this commit.',
    hint: 'Pick a file from the commit’s file list.',
  },
  MODULE_NOT_FOUND: {
    status: 404,
    message: 'That module is not part of this repository graph.',
    hint: 'Reload the module graph and pick a module from it.',
  },
  RANGE_INVALID: {
    status: 400,
    message: 'That range cannot be resolved.',
    hint: 'Pick two commits or refs that exist in this repository.',
  },
  RANGE_EMPTY: {
    status: 400,
    message: 'Those two points are the same commit, so the range is empty.',
    hint: 'Pick an earlier start or a later end.',
  },
  RANGE_NOT_ANCESTOR: {
    status: 400,
    message: 'The start of the range is not an ancestor of the end.',
    hint: 'The picker offers reachable commits; pick a start the end descends from.',
  },
  INTERNAL: {
    status: 500,
    message: 'Something went wrong on the server.',
    hint: 'Retry once; if it persists, reload the repository.',
  },
}

export class AppError extends Error {
  readonly code: ErrorCode
  readonly status: number
  readonly hint: string

  constructor(code: ErrorCode, detail?: string) {
    const spec = TAXONOMY[code]
    super(detail ? `${spec.message} (${detail})` : spec.message)
    this.name = 'AppError'
    this.code = code
    this.status = spec.status
    this.hint = spec.hint
  }
}

export interface ErrorBody {
  error: { code: ErrorCode; message: string; hint: string }
}

export function errorBody(error: AppError): ErrorBody {
  return { error: { code: error.code, message: error.message, hint: error.hint } }
}
