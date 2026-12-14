/**
 * One coalesced client serving several principals at once, as a server-side
 * client answering many users does (#767): a request asked as one principal
 * (`AskedAs`) never joins a call in flight for another, never shares a batch
 * with another's, and is sent from its own asker's context, so a transport
 * reading whom it sends as from that context sends each as its own.
 */
import { Deferred, Effect, Fiber, Option } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  AskedAs,
  REMOTE_PROTOCOL_VERSION,
  Remote,
  RemoteClient,
  coalesceQueries,
  coalesceReads,
  terminal,
  type BatchRead,
  type QueryRun,
} from '../src/index.js'

/** A transport sending as whoever its caller's context names, every call held until `gate`. */
const transport = () => {
  const sentAs = new Array<string>()
  const gate = Effect.runSync(Deferred.make<void>())
  const sending = Effect.gen(function* () {
    const as = Option.getOrElse(yield* AskedAs, () => 'nobody')
    sentAs.push(as)
    yield* Deferred.await(gate)
    return as
  })
  const read: BatchRead = batch =>
    Effect.map(sending, as => ({
      settled: [],
      principal: `User:${as}`,
      entities: batch.requests.map(request => ({
        entity: request.entity,
        id: request.id,
        values: { id: request.id, body: `${as}'s note` },
      })),
    }))
  const query: QueryRun = () =>
    Effect.map(sending, as => ({
      edges: [{ entity: 'Note', id: `${as}-1`, key: `Note:${as}-1` }],
      start: terminal,
      end: terminal,
      principal: `User:${as}`,
    }))
  return { sentAs, gate, read, query }
}
type Transport = ReturnType<typeof transport>

/** Yields until `done` holds: a forked call starts after some scheduler turns. */
const until = (done: () => boolean) =>
  Effect.gen(function* () {
    for (let turn = 0; turn < 100 && !done(); turn++) yield* Effect.yieldNow
    expect(done()).toBe(true)
  })

const batch: Parameters<BatchRead>[0] = {
  version: REMOTE_PROTOCOL_VERSION,
  requests: [{ entity: 'Note', id: 'n1', fields: ['body'] }],
}
const page: Parameters<QueryRun>[0] = { query: 'Notes', input: {}, window: { first: 10 } }

type Answer = { readonly principal?: string | null | undefined }
const calls: ReadonlyArray<
  readonly [string, (raw: Transport) => Effect.Effect<Effect.Effect<Answer, unknown>>]
> = [
  ['a read', raw => Effect.map(coalesceReads(raw.read), read => read(batch))],
  ['a list', raw => Effect.map(coalesceQueries(raw.query), query => query(page))],
]

const as =
  (who: string) =>
  <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.provideService(effect, AskedAs, Option.some(who))

/**
 * Ada's request and then `second`'s, through one coalesced client: with Ada's
 * call already sent (`inFlight`), or both asked in one turn, so one batch.
 * Who each call was sent as, and whom each answer names.
 */
const askedBoth = (
  made: (raw: Transport) => Effect.Effect<Effect.Effect<Answer, unknown>>,
  second: string,
  inFlight: boolean,
) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const raw = transport()
      const call = yield* made(raw)
      const adas = yield* Effect.forkChild(as('ada')(call))
      if (inFlight) yield* until(() => raw.sentAs.length === 1)
      const seconds = yield* Effect.forkChild(as(second)(call))
      for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow
      yield* Deferred.succeed(raw.gate, undefined)
      const answers = [yield* Fiber.join(adas), yield* Fiber.join(seconds)]
      return { sentAs: raw.sentAs, principals: answers.map(answer => answer.principal) }
    }),
  )

describe('one coalesced client asked as two principals', () => {
  it('sends each concurrent read with its own HTTP session header', async () => {
    const http = Remote.http('/remote', {
      headers: askedAs => ({ 'x-session': Option.getOrElse(askedAs, () => 'guest') }),
      fetch: async (_, init) => {
        const principal = new Headers(init?.headers).get('x-session')
        return Response.json({ result: { entities: [], settled: [], principal } })
      },
    })
    const answers = await Effect.runPromise(
      Effect.gen(function* () {
        const client = yield* RemoteClient
        const read = client.read(batch)
        return yield* Effect.all([as('ada')(read), as('grace')(read), read], {
          concurrency: 'unbounded',
        })
      }).pipe(Effect.provide(Remote.clientLayer(http, { window: '5 millis' }))),
    )
    expect(answers.map(answer => answer.principal)).toEqual(['ada', 'grace', 'guest'])
  })

  describe.each([
    ['with the first call in flight', true],
    ['in one batch', false],
  ])('%s', (_, inFlight) => {
    it.each(calls)('sends %s as each principal and answers each its own', async (_, made) => {
      expect(await askedBoth(made, 'grace', inFlight)).toEqual({
        sentAs: ['ada', 'grace'],
        principals: ['User:ada', 'User:grace'],
      })
    })

    it.each(calls)('joins %s asked again as the same principal', async (_, made) => {
      expect(await askedBoth(made, 'ada', inFlight)).toEqual({
        sentAs: ['ada'],
        principals: ['User:ada', 'User:ada'],
      })
    })
  })
})
