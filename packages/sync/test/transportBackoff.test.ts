import { Clock, Effect, Fiber, Random } from 'effect'
import { TestClock } from 'effect/testing'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { layerSocket, Transport, type SocketLike } from '../src/index.js'

interface Created {
  readonly at: number
  readonly close: () => void
  closed: boolean
}

/** Sockets that never open; the test closes each one, so every close is a failed connection. */
const failing = (clock: Clock.Clock) => {
  const created: Array<Created> = []
  const makeSocket = (): SocketLike => {
    const closes = new Set<() => void>()
    const entry: Created = {
      at: clock.currentTimeMillisUnsafe(),
      closed: false,
      close: () => {
        entry.closed = true
        for (const listener of [...closes]) listener()
      },
    }
    created.push(entry)
    return {
      send: () => {},
      close: () => {},
      onOpen: () => () => {},
      onMessage: () => () => {},
      onClose: listener => {
        closes.add(listener)
        return () => closes.delete(listener)
      },
    }
  }
  return { created, makeSocket }
}

const settle = Effect.gen(function* () {
  for (let turn = 0; turn < 100; turn++) yield* Effect.yieldNow
})

const options = { retryBase: '10 millis', maxRetryDelay: '100 millis', maxRetries: 2 } as const

/** A draw that is the same every time, for the delay formula and for any `Math.random` caller. */
const fixedDraw = (draw: number) => {
  vi.spyOn(Math, 'random').mockReturnValue(draw)
  return Effect.provideService(Random.Random, {
    nextIntUnsafe: () => 0,
    nextDoubleUnsafe: () => draw,
  })
}

/** Runs `body` against a transport over sockets that never open, under a TestClock. */
const harness = <A>(
  body: (created: ReadonlyArray<Created>) => Effect.Effect<A, unknown, Transport>,
  provide: (effect: Effect.Effect<A, unknown>) => Effect.Effect<A, unknown>,
): Promise<A> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const clock = yield* Clock.Clock
      const { created, makeSocket } = failing(clock)
      return yield* body(created).pipe(Effect.provide(layerSocket({ makeSocket, ...options })))
    }).pipe(Effect.scoped, provide, Effect.provide(TestClock.layer())),
  )

afterEach(() => vi.restoreAllMocks())

/** Connect, close at once, and report the milliseconds before each next connection. */
const delays = (draw: number, count = 7): Promise<ReadonlyArray<number>> =>
  harness(
    created =>
      Effect.gen(function* () {
        yield* Effect.service(Transport)
        yield* settle
        const seen: Array<number> = []
        for (let index = 0; index < count; index++) {
          const before = created.length
          created[index]!.close()
          yield* settle
          let waited = 0
          while (created.length === before && waited < 400) {
            yield* TestClock.adjust(1)
            yield* settle
            waited += 1
          }
          seen.push(waited)
        }
        return seen
      }),
    fixedDraw(draw),
  )

describe('the socket transport backoff', () => {
  it('waits base * 2^(n - 1), capped, between reconnects', async () => {
    // A draw of one half leaves the delay exactly as computed.
    expect(await delays(0.5)).toEqual([10, 20, 40, 80, 100, 100, 100])
  })

  it('scales each wait by a jitter between 0.8 and 1.2, after the cap', async () => {
    expect(await delays(0)).toEqual([8, 16, 32, 64, 80, 80, 80])
    // The upper end is cap * 1.2, so the cap is applied before the jitter.
    expect(await delays(0.999999)).toEqual([12, 24, 48, 96, 120, 120, 120])
  })

  it('fails queued work on the close after maxRetries and keeps reconnecting', async () => {
    const result = await harness(
      created =>
        Effect.gen(function* () {
          const transport = yield* Effect.service(Transport)
          const exchange = yield* Effect.forkChild(Effect.result(transport.exchange(0, [])))
          yield* settle
          const outcomes: Array<boolean> = []
          for (let close = 1; close <= 3; close++) {
            created[close - 1]!.close()
            yield* settle
            outcomes.push(exchange.pollUnsafe() !== undefined)
            yield* TestClock.adjust(200)
            yield* settle
          }
          yield* Fiber.interrupt(exchange)
          return { outcomes, sockets: created.length }
        }),
      fixedDraw(0.5),
    )
    // maxRetries is 2: the third consecutive close gives up, the fourth socket still opens.
    expect(result).toEqual({ outcomes: [false, false, true], sockets: 4 })
  })

  it('draws its jitter from the Random service, so a seed reproduces it', async () => {
    const times = (seed: string) =>
      harness(
        created =>
          Effect.gen(function* () {
            yield* Effect.service(Transport)
            yield* settle
            for (let step = 0; step < 300; step++) {
              for (const socket of created) if (!socket.closed) socket.close()
              yield* settle
              yield* TestClock.adjust(1)
              yield* settle
            }
            return created.map(socket => socket.at)
          }),
        Random.withSeed(seed),
      )
    const first = await times('a')
    expect(first.length).toBeGreaterThan(4)
    expect(await times('a')).toEqual(first)
    expect(await times('b')).not.toEqual(first)
  })
})
