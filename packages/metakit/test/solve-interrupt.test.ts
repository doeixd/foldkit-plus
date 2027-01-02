/**
 * A proof stopped at its bound says nothing of the next one: an interrupt that finds no check
 * running spoils no later answer, and a Z3 whose interrupt throws or whose check never returns
 * is ended and answers no other proof. An instance keeps 2 GB for as long as the process
 * lives, so each test takes a prover that has loaded nothing and all their loads share one Z3.
 */
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { Effect, Fiber, Option, Schema } from 'effect'
import { TestClock } from 'effect/testing'
import { Verdict } from '@doeixd/metakit'
import { beforeEach, expect, it, vi } from 'vitest'
import type { Z3 } from '../src/prove/lower.js'
import { expectUnknown } from './support/unknownVerdict.js'

type Api = Awaited<ReturnType<(typeof import('z3-solver'))['init']>>

const fixture = vi.hoisted(() => ({
  /** Held: Z3 has answered and the answer is kept from the prover until `release`, so no check runs. */
  hold: false,
  release: () => {},
  interrupts: 0,
  /** How many of the next interrupts throw. */
  throws: 0,
  /** What each check does from now on, beside answering. */
  fault: 'none' as 'none' | 'wrong' | 'throws' | 'hangs',
  /** What a load fails with. */
  failLoad: [] as Array<Error>,
  loads: 0,
  /** What stands for each load's module: `killThreads` is given it, and nothing here keeps it. */
  modules: [] as Array<WeakRef<{ readonly load: number }>>,
  /** Which loads were ended, counted from 1. */
  ended: [] as Array<number>,
  real: [] as Array<Promise<Api>>,
}))

vi.mock('z3-solver', async original => {
  const mod = await original<typeof import('z3-solver')>()
  return {
    ...mod,
    killThreads: async (em: { readonly load: number }) => {
      fixture.ended.push(em.load)
    },
    init: async () => {
      for (const error of fixture.failLoad) throw error
      if (fixture.real.length === 0) fixture.real.push(mod.init())
      const api = await fixture.real[0]!
      const em = { load: ++fixture.loads }
      fixture.modules.push(new WeakRef(em))
      return {
        ...api,
        em,
        Context: new Proxy(api.Context, {
          construct(Context, args) {
            const context: Z3 = Reflect.construct(Context, args)
            const interrupt = context.interrupt.bind(context)
            context.interrupt = () => {
              fixture.interrupts++
              if (fixture.throws > 0) {
                fixture.throws--
                throw new Error('mutex lock failed')
              }
              interrupt()
            }
            Object.defineProperty(context, 'Solver', {
              value: class extends context.Solver {
                override async check() {
                  const result = await super.check()
                  if (fixture.fault === 'throws') throw new Error('memory access out of bounds')
                  if (fixture.fault === 'hangs') await new Promise(() => {})
                  if (fixture.fault === 'wrong') return 'sat'
                  if (fixture.hold) {
                    await new Promise<void>(done => {
                      fixture.release = done
                    })
                  }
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

/** The two claims, asked of a copy of the prover that has loaded no Z3. */
const freshProver = async () => {
  vi.resetModules()
  const { Bool, Expr, Num, Ord } = await import('@doeixd/metakit')
  const Prove = await import('@doeixd/metakit/prove')
  // A model left over from an earlier check stands for no row of this many fields by chance.
  const Row = Schema.Struct({
    n: Schema.Int,
    m: Schema.Int,
    t: Schema.String,
    u: Schema.String,
    o: Schema.Option(Schema.Int),
    r: Schema.Finite,
    b: Schema.Boolean,
  })
  return {
    refuted: (timeoutMs = 9_000) =>
      Prove.policy(
        { row: Row },
        Expr.in({ row: Row }, ({ row }) => Ord.lt(Num.add(row.n, row.m), 10)),
        { timeoutMs },
      ),
    truth: Prove.policy(
      { row: Row },
      Expr.in({ row: Row }, ({ row }) => Bool.or(Ord.gt(row.n, 0), Ord.lte(row.n, 0))),
      { timeoutMs: 9_000 },
    ),
  }
}

let prover: Awaited<ReturnType<typeof freshProver>>

/** A proof stopped at its bound while its check is held, and at least `interrupts` sent for it. */
const stopped = async (interrupts: number) => {
  const before = fixture.interrupts
  fixture.hold = true
  const verdict = await Effect.runPromise(prover.refuted(300))
  await vi.waitFor(() => expect(fixture.interrupts - before).toBeGreaterThanOrEqual(interrupts))
  fixture.hold = false
  expectUnknown(verdict, '300ms timeout', { kind: 'budget', detail: 'timeout' })
}

/** The next proofs answer as they do in a process where nothing was stopped. */
const answersRight = async () => {
  expect(Verdict.isFalse(await Effect.runPromise(prover.refuted()))).toBe(true)
  expect(Verdict.isTrue(await Effect.runPromise(prover.truth))).toBe(true)
}

beforeEach(async () => {
  prover = await freshProver()
  Object.assign(fixture, { hold: false, throws: 0, fault: 'none', failLoad: [] })
  Object.assign(fixture, { loads: 0, modules: [], ended: [] })
  await answersRight()
}, 60_000)

it('answers the next proof right after interrupts that found no check running', async () => {
  await stopped(3)
  fixture.release()
  await answersRight()
  expect(fixture.loads).toBe(1)
}, 60_000)

it.each(['wrong', 'throws', 'hangs'] as const)(
  'ends an interrupted Z3 that fails the known problem: %s',
  async fault => {
    await stopped(3)
    fixture.fault = fault
    fixture.release()
    await vi.waitFor(() => expect(fixture.ended).toEqual([1]), 9_000)
    fixture.fault = 'none'
    await answersRight()
    expect(fixture.loads).toBe(2)
  },
  60_000,
)

it('loads no fresh Z3 for proofs cut short in the ordinary way', async () => {
  const before = fixture.interrupts
  for (let ms = 1; ms <= 73; ms += 3) await Effect.runPromise(prover.refuted(ms))
  await answersRight()
  expect(fixture.interrupts).toBeGreaterThan(before)
  expect(fixture.loads).toBe(1)
  expect(fixture.ended).toEqual([])
}, 60_000)

it('ends a Z3 whose interrupt throws once, and answers the next proof from a fresh one', async () => {
  fixture.throws = 1
  await stopped(1)
  await answersRight()
  expect(fixture.loads).toBe(2)
  expect(fixture.ended).toEqual([1])
}, 60_000)

it('lets go of a Z3 it has ended', async () => {
  setFlagsFromString('--expose_gc')
  const collect: () => void = runInNewContext('gc')
  fixture.throws = 1
  await stopped(1)
  fixture.release()
  await answersRight()
  await vi.waitFor(() => {
    collect()
    expect(fixture.modules.map(module => module.deref()?.load)).toEqual([undefined, 2])
  }, 9_000)
}, 60_000)

it('loads two Z3 in a process and no third, and says why', async () => {
  fixture.throws = Infinity
  await stopped(1)
  await answersRight()
  await stopped(1)
  const reason =
    'z3 had to be ended 2 times in this process and is not loaded again, as each load takes 2 GB that is not given back; a new process can load it'
  for (const proof of [prover.refuted(), prover.truth]) {
    expect(await Effect.runPromise(proof)).toEqual(
      Verdict.Unknown(reason, Option.some({ kind: 'unsupported', detail: 'z3 loads used up' })),
    )
  }
  expect(fixture.loads).toBe(2)
  expect(fixture.ended).toEqual([1, 2])
}, 60_000)

it('ends a Z3 whose check does not return within five seconds of its interrupt', async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const before = fixture.interrupts
      fixture.hold = true
      const proof = yield* Effect.forkChild(prover.refuted(300))
      const sent = (count: number) =>
        Effect.promise(() =>
          vi.waitFor(() => expect(fixture.interrupts - before).toBeGreaterThanOrEqual(count)),
        )
      yield* TestClock.withLive(Effect.sleep('300 millis'))
      yield* TestClock.adjust(300)
      yield* sent(1)
      yield* TestClock.adjust(4_999)
      yield* sent(fixture.interrupts - before + 3)
      expect(fixture.ended).toEqual([])
      yield* TestClock.adjust(1)
      yield* Effect.promise(() => vi.waitFor(() => expect(fixture.ended).toEqual([1])))
      fixture.hold = false
      expect(Verdict.isUnknown(yield* Fiber.join(proof))).toBe(true)
    }).pipe(Effect.provide(TestClock.layer())),
  )
  await answersRight()
  expect(fixture.loads).toBe(2)
}, 60_000)

it('says that it waited, at its own bound, where the solver was never free for it', async () => {
  fixture.hold = true
  await Effect.runPromise(prover.refuted(300))
  const waited = await Effect.runPromise(prover.refuted(400))
  fixture.hold = false
  fixture.release()
  expect(waited).toEqual(
    Verdict.Unknown(
      'the solver was still loading or busy with another proof when the 400ms timeout passed',
      Option.some({ kind: 'budget', detail: 'waiting for the solver' }),
    ),
  )
  await answersRight()
}, 60_000)

it.each([
  ['the first', new RangeError('could not allocate memory'), 0],
  ['a fresh', new RangeError('could not allocate memory'), 1],
  ['a fresh', new Error('no such file'), 1],
] as const)(
  'is undecided by name where %s Z3 does not load (%s), and asks again after',
  async (_which, error, stops) => {
    if (stops === 0) prover = await freshProver()
    fixture.throws = stops
    if (stops > 0) await stopped(1)
    fixture.failLoad = [error]
    const verdict = await Effect.runPromise(prover.refuted())
    fixture.failLoad = []
    expect(verdict).toEqual(
      Verdict.Unknown(
        `z3 could not be loaded: ${error.message}`,
        Option.some({ kind: 'unsupported', detail: error.message }),
      ),
    )
    await answersRight()
  },
  60_000,
)
