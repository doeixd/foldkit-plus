/**
 * Live over fetch: `liveFetch` parses the server's SSE frames into wire
 * changes, fails on `error` frames and broken answers, and aborts the request
 * when the stream is abandoned.
 */
import { Effect, Fiber, Schema, Stream } from 'effect'
import { REMOTE_PROTOCOL_VERSION } from 'foldkit-remote'
import { describe, expect, it } from 'vitest'
import { liveFetch } from '../src/sse.js'
import { LiveRequirement } from '../src/wire.js'

const payload: Schema.Schema.Type<typeof LiveRequirement> = {
  version: REMOTE_PROTOCOL_VERSION,
  requirements: [],
  after: 0,
}

const patched =
  '{"_tag":"EntityPatched","cursor":1,"entity":"Item","id":"a","values":{"name":"Anchor II"},"changed":["name"]}'
const deleted = '{"_tag":"EntityDeleted","cursor":2,"entity":"Item","id":"a"}'

type StubFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

const serve =
  (chunks: ReadonlyArray<string>, init?: ResponseInit): StubFetch =>
  async () =>
    new Response(
      new ReadableStream({
        start: controller => {
          for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
          controller.close()
        },
      }),
      init,
    )

const open = (fetch: StubFetch) => liveFetch('http://worker.test/remote', { fetch })(payload)

const collect = (fetch: StubFetch) => Effect.runPromise(Stream.runCollect(open(fetch)))

const failed = (fetch: StubFetch) => Effect.runPromise(Effect.flip(Stream.runCollect(open(fetch))))

describe('liveFetch', () => {
  it('opens with the live requirement as one POST', async () => {
    const seen: Array<{ readonly url: unknown; readonly init: RequestInit | undefined }> = []
    const recording: StubFetch = async (input, init) => {
      seen.push({ url: input, init })
      return new Response('', { headers: { 'content-type': 'text/event-stream' } })
    }
    await collect(recording)
    expect(seen.length).toBe(1)
    expect(seen[0]?.init?.method).toBe('POST')
    expect(JSON.parse(String(seen[0]?.init?.body))).toEqual({ operation: 'live', payload })
  })

  it('parses data frames split across chunks and ignores comments', async () => {
    const split = `{"_tag":\n"EntityDeleted","cursor":3,"entity":"Item","id":"b"}`
    const changes = await collect(
      serve([
        `data: ${patched.slice(0, 40)}`,
        `${patched.slice(40)}\n\n: keep-alive\n\n`,
        `data: ${deleted}\n\n`,
        `data: ${split.split('\n')[0]}\ndata: ${split.split('\n')[1]}\n\n`,
      ]),
    )
    expect([...changes]).toEqual([JSON.parse(patched), JSON.parse(deleted), JSON.parse(split)])
  })

  it('ends lines and frames on a lone CR and keeps a split CRLF together', async () => {
    const changes = await collect(
      serve([
        `: keep-alive\rdata: ${patched}\r\r`,
        'data: {"_tag":\r',
        '\ndata: "EntityDeleted","cursor":2,"entity":"Item","id":"a"}\r\n\r\n',
      ]),
    )
    expect([...changes]).toEqual([JSON.parse(patched), JSON.parse(deleted)])
  })

  it('fails on an error frame with its message', async () => {
    const error = await failed(serve(['event: error\ndata: {"message":"gone"}\n\n']))
    expect(error._tag).toBe('RemoteLiveError')
    expect(error.message).toBe('gone')
  })

  it('recognizes a refusal with CR line endings', async () => {
    const error = await failed(
      serve(['event: error\rdata: {"message":"Too many","refused":true}\r\r']),
    )
    expect(error).toMatchObject({ _tag: 'RemoteLiveRefused', message: 'Too many' })
  })

  it.each([
    { message: 'Expired', unauthenticated: { reason: 42 } },
    { message: 42, refused: true },
    { message: 'Broken', incident: 42 },
    { message: 'Ambiguous', refused: true, unauthenticated: {} },
  ])('rejects a malformed error frame %j', async frame => {
    const error = await failed(serve([`event: error\ndata: ${JSON.stringify(frame)}\n\n`]))
    expect(error).toMatchObject({ _tag: 'RemoteLiveError', message: 'Invalid live error frame' })
  })

  it.each([
    [
      'an error frame',
      serve(['event: error\ndata: {"message":"Internal error","incident":"0123456789abcdef"}\n\n']),
    ],
    [
      'a failed open',
      async () =>
        Response.json({ error: 'Internal error', incident: '0123456789abcdef' }, { status: 500 }),
    ],
  ])('carries the incident %s names', async (_, fetch) => {
    const error = await failed(fetch)
    expect(error).toMatchObject({ _tag: 'RemoteLiveError', message: 'Internal error' })
    expect('incident' in error ? error.incident : undefined).toBe('0123456789abcdef')
  })

  it('fails when a data frame is not a change', async () => {
    const error = await failed(serve(['data: {"nope":1}\n\n']))
    expect(error._tag).toBe('RemoteLiveError')
  })

  it('keeps separate data lines from joining two digits into a cursor', async () => {
    const error = await failed(
      serve(['data: {"_tag":"EntityDeleted","cursor":1\rdata: 2,"entity":"Item","id":"a"}\r\r']),
    )
    expect(error._tag).toBe('RemoteLiveError')
  })

  it('fails with the answer error on a non-200', async () => {
    const error = await failed(async () => Response.json({ error: 'denied' }, { status: 403 }))
    expect(error).toMatchObject({ _tag: 'RemoteLiveError', message: 'denied' })
  })

  it.each([
    [
      'a 401 that serveFetch answered',
      async () =>
        Response.json(
          { error: 'Sign in again.', unauthenticated: { reason: 'Sign in again.' } },
          { status: 401 },
        ),
      { _tag: 'Unauthenticated', message: 'Sign in again.', reason: 'Sign in again.' },
    ],
    [
      'a 401 from in front of Remote',
      async () => new Response('', { status: 401, statusText: 'Unauthorized' }),
      { _tag: 'Unauthenticated', message: 'HTTP 401 Unauthorized' },
    ],
    [
      'an error frame that says who could not be told',
      serve([
        'event: error\ndata: {"message":"Expired","unauthenticated":{"reason":"Expired"}}\n\n',
      ]),
      { _tag: 'Unauthenticated', message: 'Expired', reason: 'Expired' },
    ],
  ] as const)('fails with Unauthenticated on %s', async (_, fetch, expected) => {
    const error = await failed(fetch)
    expect(error).toMatchObject(expected)
    expect('reason' in error ? error.reason : undefined).toBe(
      'reason' in expected ? expected.reason : undefined,
    )
  })

  it('fails with the status when the body is not JSON', async () => {
    const error = await failed(
      async () => new Response('<h1>Bad gateway</h1>', { status: 502, statusText: 'Bad Gateway' }),
    )
    expect(error.message).toBe('HTTP 502 Bad Gateway')
  })

  it('aborts the request when the stream is abandoned', async () => {
    let observed: AbortSignal | undefined
    const hanging: StubFetch = async (_input, init) => {
      observed = init?.signal ?? undefined
      return new Response(new ReadableStream({}), {
        headers: { 'content-type': 'text/event-stream' },
      })
    }
    const fiber = Effect.runFork(Stream.runCollect(open(hanging)))
    const begun = Date.now()
    while (observed === undefined) {
      if (Date.now() - begun > 2000) throw new Error('the request never started')
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    await Effect.runPromise(Fiber.interrupt(fiber))
    const start = Date.now()
    while (observed?.aborted !== true) {
      if (Date.now() - start > 2000) throw new Error('the request was never aborted')
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  })
})
