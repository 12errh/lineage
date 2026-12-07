/**
 * Git stores whatever name the committer had configured, so one person can
 * appear as a login, a display name, and several noreply addresses. GitHub's
 * noreply addresses carry the login, which is the only deterministic bridge
 * between those identities. Nothing here guesses at identity beyond that.
 */
export interface Author {
  name: string
  email: string
}

interface Identity {
  name: string
  email: string
  count: number
}

interface CommitLike {
  author: Author
}

const cleanName = (name: string): string => name.trim().replace(/\s+/g, ' ')

const handleOf = (value: string): string => cleanName(value).toLowerCase()

const loginFromNoreply = (email: string): string | null => {
  const match = /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/i.exec(email.trim())
  return match?.[1] ? match[1].toLowerCase() : null
}

export function canonicalizeAuthors(commits: CommitLike[]): void {
  const identities = new Map<string, Identity>()
  for (const commit of commits) {
    const name = cleanName(commit.author.name)
    const email = commit.author.email.trim()
    const key = `${name.toLowerCase()}\0${email.toLowerCase()}`
    const identity = identities.get(key)
    if (identity) identity.count += 1
    else identities.set(key, { name, email, count: 1 })
  }

  const keys = [...identities.keys()]
  const indexByKey = new Map(keys.map((key, index) => [key, index]))
  const parents = keys.map((_, index) => index)
  const find = (index: number): number => {
    let root = index
    while (parents[root] !== root) root = parents[root] ?? root
    while (parents[index] !== root) {
      const next = parents[index] ?? root
      parents[index] = root
      index = next
    }
    return root
  }
  const union = (a: number, b: number): void => {
    const rootA = find(a)
    const rootB = find(b)
    if (rootA !== rootB) parents[Math.max(rootA, rootB)] = Math.min(rootA, rootB)
  }

  const owners = new Map<string, number>()
  const connect = (alias: string, index: number): void => {
    const owner = owners.get(alias)
    if (owner === undefined) owners.set(alias, index)
    else union(owner, index)
  }

  keys.forEach((key, index) => {
    const identity = identities.get(key)
    if (!identity) return
    connect(`email:${identity.email.toLowerCase()}`, index)
    connect(`name:${handleOf(identity.name)}`, index)
    const login = loginFromNoreply(identity.email)
    if (login) connect(`name:${login}`, index)
  })

  const groups = new Map<number, number[]>()
  keys.forEach((_, index) => {
    const root = find(index)
    const group = groups.get(root)
    if (group) group.push(index)
    else groups.set(root, [index])
  })

  const canonical = new Map<number, Author>()
  for (const group of groups.values()) {
    const ranked = group
      .map((index) => identities.get(keys[index] ?? ''))
      .filter((identity): identity is Identity => !!identity)
      .sort((a, b) => {
        const humanA = /\s/.test(a.name)
        const humanB = /\s/.test(b.name)
        if (humanA !== humanB) return humanA ? -1 : 1
        if (a.count !== b.count) return b.count - a.count
        return a.name.localeCompare(b.name)
      })
    const winner = ranked[0]
    if (!winner) continue
    const author: Author = { name: winner.name, email: winner.email }
    for (const index of group) canonical.set(index, author)
  }

  for (const commit of commits) {
    const key = `${cleanName(commit.author.name).toLowerCase()}\0${commit.author.email.trim().toLowerCase()}`
    const index = indexByKey.get(key)
    const author = index === undefined ? undefined : canonical.get(find(index))
    if (author) commit.author = { ...author }
  }
}
