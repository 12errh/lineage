import { describe, expect, it, beforeEach, afterAll } from 'vitest'
import { buildApp } from '../src/app'

const originalKey = process.env.LLM_API_KEY

beforeEach(() => {
  delete process.env.LLM_API_KEY
})

afterAll(() => {
  if (originalKey === undefined) delete process.env.LLM_API_KEY
  else process.env.LLM_API_KEY = originalKey
})

describe('GET /api/health', () => {
  it('reports node, git and unconfigured LLM', async () => {
    const app = await buildApp()
    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' })

      expect(response.statusCode).toBe(200)
      const body = response.json()
      expect(body.node).toBe(process.version)
      expect(body.git.version).toMatch(/^git \d+\.\d+/)
      expect(body.llm).toMatchObject({ configured: false, keySource: 'none', overridden: false })
      expect(typeof body.llm.model).toBe('string')
      expect(body.cacheDir).toContain('raswar')
    } finally {
      await app.close()
    }
  })

  it('reports configured LLM without leaking the key', async () => {
    process.env.LLM_API_KEY = 'test-key-do-not-leak'
    const app = await buildApp()
    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' })

      expect(response.statusCode).toBe(200)
      expect(response.json().llm.configured).toBe(true)
      expect(response.body).not.toContain('test-key-do-not-leak')
    } finally {
      await app.close()
    }
  })
})
