import MiniSearch from 'minisearch'
import type { Facts } from './gitFacts'

export interface SearchDoc {
  sha: string
  subject: string
  author: string
  files: string
  date: string
  isMerge: boolean
}

export type SearchIndex = MiniSearch<SearchDoc>

export function buildSearchIndex(facts: Facts): SearchIndex {
  const index = new MiniSearch<SearchDoc>({
    idField: 'sha',
    fields: ['subject', 'author', 'files'],
    storeFields: ['subject', 'author', 'date', 'isMerge'],
    searchOptions: {
      boost: { subject: 3 },
      prefix: true,
      fuzzy: 0.2,
      combineWith: 'AND',
    },
  })

  index.addAll(
    facts.commits.map((commit) => ({
      sha: commit.sha,
      subject: commit.subject,
      author: `${commit.author.name} ${commit.author.email}`,
      files: commit.files.map((file) => file.path).join(' '),
      date: commit.date,
      isMerge: commit.isMerge,
    })),
  )

  return index
}
