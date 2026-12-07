import { resolve } from 'node:path'
import { AppError } from '../errors'

export type ParsedRepo =
  | { kind: 'remote'; key: string; url: string; owner: string; name: string }
  | { kind: 'local'; key: string; url: string; path: string }

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const NAME = /^[A-Za-z0-9._-]+$/

/**
 * Accepts https://github.com/<owner>/<repo> with a trailing slash, a .git
 * suffix, or extra path segments (e.g. /tree/main/src). Local paths and
 * file:// URLs are accepted only when ALLOW_LOCAL_REPOS=1 (tests, offline demos).
 */
export function parseRepoInput(raw: unknown, allowLocal: boolean): ParsedRepo {
  if (typeof raw !== 'string' || raw.trim() === '') throw new AppError('INVALID_URL', 'empty input')
  const input = raw.trim()

  if (allowLocal) {
    if (input.startsWith('file://')) {
      const path = resolve(decodeURIComponent(input.slice('file://'.length)))
      return { kind: 'local', key: `local:${path}`, url: input, path }
    }
    if (input.startsWith('/') || input.startsWith('./') || input.startsWith('../')) {
      const path = resolve(input)
      return { kind: 'local', key: `local:${path}`, url: input, path }
    }
  }

  let url: URL
  try {
    url = new URL(input)
  } catch {
    throw new AppError('INVALID_URL', 'not a URL')
  }

  if (url.protocol !== 'https:') throw new AppError('INVALID_URL', 'https required')
  if (url.hostname !== 'github.com' && url.hostname !== 'www.github.com') {
    throw new AppError('INVALID_URL', 'host must be github.com')
  }

  const segments = url.pathname.split('/').filter(Boolean)
  if (segments.length < 2) throw new AppError('INVALID_URL', 'owner and repository required')

  const owner = segments[0] ?? ''
  const name = (segments[1] ?? '').replace(/\.git$/, '')
  if (!OWNER.test(owner) || !NAME.test(name) || name === '.' || name === '..') {
    throw new AppError('INVALID_URL', 'bad owner or repository name')
  }

  const canonical = `https://github.com/${owner}/${name}`
  return { kind: 'remote', key: canonical.toLowerCase(), url: canonical, owner, name }
}
