import { describe, expect, it } from 'vitest'
import { canonicalizeAuthors } from '../src/core/authors'

const commit = (name: string, email: string) => ({ author: { name, email } })

describe('author canonicalization', () => {
  it('merges the same person across a login, a real name and a noreply login', () => {
    const commits = [
      commit('12errh', 'rehanmazhar082@gmail.com'),
      commit('Rehan Mazhar', '156629063+12errh@users.noreply.github.com'),
      commit('12errh', '12errh@users.noreply.github.com'),
    ]

    canonicalizeAuthors(commits)

    expect(commits.map((c) => c.author.name)).toEqual(['Rehan Mazhar', 'Rehan Mazhar', 'Rehan Mazhar'])
    expect(new Set(commits.map((c) => c.author.email)).size).toBe(1)
  })

  it('merges aliases that share an email and prefers the human name', () => {
    const commits = [
      commit('ErfanBagheri404', 'mrenmityerf@gmail.com'),
      commit('Erfan Bagheri', 'mrenmityerf@gmail.com'),
    ]

    canonicalizeAuthors(commits)

    expect(commits.map((c) => c.author.name)).toEqual(['Erfan Bagheri', 'Erfan Bagheri'])
  })

  it('keeps unrelated accounts with different emails and logins apart', () => {
    const commits = [
      commit('Marat Nusurov', '25770331+mnusurov@users.noreply.github.com'),
      commit('Just253', '70507145+Just253@users.noreply.github.com'),
      commit('zen-proxy model-sync bot', 'model-sync[bot]@users.noreply.github.com'),
    ]

    canonicalizeAuthors(commits)

    expect(commits.map((c) => c.author.name)).toEqual([
      'Marat Nusurov',
      'Just253',
      'zen-proxy model-sync bot',
    ])
  })
})
