interface GithubCommit {
  author: { login: string; avatar_url: string } | null
  commit: { author: { name: string; email: string } | null }
}

/**
 * GitHub commit pages carry both the linked account (avatar_url) and the
 * git author name/email, which is the only exact mapping to our facts.
 * A cosmetic lookup: any upstream failure returns what we have so far and
 * the UI keeps its initials.
 */
export async function fetchAvatars(owner: string, name: string, fetchImpl: typeof fetch = fetch): Promise<Record<string, string>> {
  const avatars: Record<string, string> = {}
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/commits?per_page=100&page=`
  try {
    for (let page = 1; page <= 5; page++) {
      const response = await fetchImpl(`${base}${page}`, {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'lineage-hackathon' },
        signal: AbortSignal.timeout(8000),
      })
      if (!response.ok) break
      const items = (await response.json()) as GithubCommit[]
      if (!Array.isArray(items) || items.length === 0) break
      for (const item of items) {
        const avatar = item.author?.avatar_url
        const author = item.commit.author
        if (!avatar || !author) continue
        if (author.name) avatars[author.name.trim().toLowerCase()] = avatar
        if (author.email) avatars[author.email.trim().toLowerCase()] = avatar
      }
      if (items.length < 100) break
    }
  } catch {
    // avatars are decoration; a timeout or rate limit must not fail the page
  }
  return avatars
}
