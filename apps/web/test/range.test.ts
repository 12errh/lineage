import { describe, expect, it, vi } from 'vitest'
import { ApiError, explainRange } from '../src/lib/api'

function sseResponse(parts: string[]): Response {
  const encoder = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part))
      controller.close()
    },
  })
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

describe('explainRange', () => {
  it('reports progress and returns the final summary, even across split reads', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => sseResponse([
      'event: progress\ndata: {"stage":"facts","percent":0,"commits":3}\n\nevent: pro',
      'gress\ndata: {"stage":"verify","percent":90}\n\nevent: final\ndata: {"count":3,"mode":"single-pass"}\n\n',
    ])))
    const stages: string[] = []
    const result = await explainRange('repo', 'a', 'b', (progress) => stages.push(progress.stage))
    expect(result).toEqual({ count: 3, mode: 'single-pass' })
    expect(stages).toEqual(['facts', 'verify'])
  })

  it('turns an SSE error into an ApiError', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => sseResponse([
      'event: error\ndata: {"code":"RANGE_EMPTY","message":"That range contains no commits."}\n\n',
    ])))
    await expect(explainRange('repo', 'a', 'b')).rejects.toMatchObject({ code: 'RANGE_EMPTY' })
  })

  it('rejects HTTP failures with the server hint', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'RANGE_NOT_ANCESTOR', message: 'No path.', hint: 'Pick an ancestor.' } }), { status: 400 })))
    const failure = explainRange('repo', 'a', 'b')
    await expect(failure).rejects.toBeInstanceOf(ApiError)
    await expect(failure).rejects.toMatchObject({ code: 'RANGE_NOT_ANCESTOR', hint: 'Pick an ancestor.' })
  })
})
