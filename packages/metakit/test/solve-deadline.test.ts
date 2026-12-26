/** `timeoutMs` bounds the caller's wall-clock time, the wait for the gate included; a native call past the bound keeps the gate until it returns and its answer reaches no one. */
import { Effect, Fiber, Option, Schema } from 'effect'
import { TestClock } from 'effect/testing'
import { Bool, Expr, Num, Verdict } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import { expect, it, vi } from 'vitest'
import type { Z3 } from '../src/prove/lower.js'
import { expectUnknown } from './support/unknownVerdict.js'

const fixture = vi.hoisted(() => {
  const latch = () => {
    let resolve!: () => void
    const promise = new Promise<void>(done => {
      resolve = done
    })
    return { promise, resolve }
  }
  return {
    latch,
    checks: 0,
    /** The index of the check to hold until `release`; Z3 never sees it until then, as in a tactic that ignores its timeout. */
    holdAt: -1,
    held: latch(),
    release: latch(),
    interrupts: 0,
    events: [] as Array<string>,
    /** Each `timeout` a solve handed Z3, in milliseconds. */
    timeouts: [] as Array<number>,
  }
})

const holdNext = (skip = 0) => {
  fixture.holdAt = fixture.checks + skip
  fixture.held = fixture.latch()
  fixture.release = fixture.latch()
}

vi.mock('z3-solver', async original => {
  const mod = await original<typeof import('z3-solver')>()
  return {
    ...mod,
    init: async () => {
      const z3 = await mod.init()
      return {
        ...z3,
        Context: new Proxy(z3.Context, {
          construct(Context, args) {
            const context: Z3 = Reflect.construct(Context, args)
            const interrupt = context.interrupt.bind(context)
            context.interrupt = () => {
              fixture.interrupts++
              interrupt()
            }
            Object.defineProperty(context, 'Solver', {
              value: class extends context.Solver {
                override set(key: string, value: unknown) {
                  if (key === 'timeout') fixture.timeouts.push(Number(value))
                  super.set(key, value)
                }

                override async check() {
                  const n = fixture.checks++
                  fixture.events.push(`start ${n}`)
                  if (n === fixture.holdAt) {
                    fixture.held.resolve()
                    await fixture.release.promise
                  }
                  const result = await super.check()
                  fixture.events.push(`end ${n}`)
                  return result
                }
              },
            })
            return context
          },
        }),
      }
    },
  }
})

const Row = Schema.Struct({ n: Schema.Int })
// Tier 3 leaves both undecided: the first is true, the second refuted by any negative n.
const truth = Prove.policy(
  { row: Row },
  Expr.in({ row: Row }, ({ row }) => Bool.or(Num.gt(row.n, 0), Num.lte(row.n, 0))),
  { timeoutMs: 1_000 },
)
const refuted = Prove.policy(
  { row: Row },
  Expr.in({ row: Row }, ({ row }) => Num.gte(row.n, 0)),
  { timeoutMs: 1_000 },
)
const timedOut = Verdict.Unknown(
  'no answer within the 1000ms timeout',
  Option.some({ kind: 'budget', detail: 'timeout' }),
)

/** Fails the test instead of hanging it when a mutation removes the bound. */
const promptly = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.raceFirst(
    effect,
    TestClock.withLive(Effect.sleep('10 seconds')).pipe(Effect.andThen(Effect.die('hung'))),
  )

const settle = Effect.gen(function* () {
  for (let i = 0; i < 100; i++) yield* Effect.yieldNow
})

it('answers Unknown at the bound, counts the gate wait, and keeps the gate until the late call returns', async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      holdNext()
      const first = fixture.checks
      const given = fixture.timeouts.length
      const late = yield* Effect.forkChild(truth)
      yield* Effect.promise(() => fixture.held.promise)
      yield* TestClock.adjust(1_000)
      expect(yield* promptly(Fiber.join(late))).toEqual(timedOut)
      yield* promptly(
        Effect.promise(() => vi.waitFor(() => expect(fixture.interrupts).toBeGreaterThan(0))),
      )

      // The late call still holds the gate, so this one waits, and its bound runs out waiting.
      const waiting = yield* Effect.forkChild(truth)
      yield* settle
      yield* TestClock.adjust(1_000)
      expectUnknown(yield* promptly(Fiber.join(waiting)), 'busy with another proof', {
        kind: 'budget',
        detail: 'waiting for the solver',
      })

      // This one gets the gate when the late call returns, 600ms in, and Z3 gets what is left.
      const next = yield* Effect.forkChild(truth)
      yield* settle
      yield* TestClock.adjust(600)
      fixture.release.resolve()
      expect(Verdict.isTrue(yield* promptly(Fiber.join(next)))).toBe(true)
      // 400ms left, less the fifth Z3's own timeout leaves before the bound.
      expect(fixture.timeouts.at(-1)).toBe(320)
      // The late call ended before the next one started, with the known problem asked between.
      expect(fixture.events.slice(fixture.events.indexOf(`start ${first}`))).toEqual(
        Array.from({ length: fixture.checks - first }, (_, nth) => [
          `start ${first + nth}`,
          `end ${first + nth}`,
        ]).flat(),
      )
      // The waiting one never asked: only a proof gives Z3 a timeout.
      expect(fixture.timeouts.slice(given)).toHaveLength(2)
    }).pipe(Effect.provide(TestClock.layer())),
  )
}, 30_000)

it('keeps the counterexample it read when the bound passes during the second ask', async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      holdNext(1)
      const proof = yield* Effect.forkChild(refuted)
      yield* Effect.promise(() => fixture.held.promise)
      yield* TestClock.adjust(1_000)
      const verdict = yield* promptly(Fiber.join(proof))
      fixture.release.resolve()
      expect(Verdict.isFalse(verdict)).toBe(true)
    }).pipe(Effect.provide(TestClock.layer())),
  )
}, 30_000)

it('answers within about the bound on the real clock', async () => {
  await Effect.runPromise(truth)
  holdNext()
  const startedAt = performance.now()
  const verdict = await Effect.runPromise(
    Prove.policy(
      { row: Row },
      Expr.in({ row: Row }, ({ row }) => Bool.or(Num.gt(row.n, 0), Num.lte(row.n, 0))),
      { timeoutMs: 300 },
    ),
  )
  const elapsed = performance.now() - startedAt
  fixture.release.resolve()
  expectUnknown(verdict, '300ms timeout', { kind: 'budget', detail: 'timeout' })
  expect(elapsed).toBeGreaterThanOrEqual(290)
  expect(elapsed).toBeLessThan(1_500)
}, 30_000)
