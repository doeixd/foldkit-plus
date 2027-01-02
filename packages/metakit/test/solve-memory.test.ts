import { Effect, Fiber, Option, Schema } from 'effect'
import { Eq, Expr, Num, Ord, Path, Verdict } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import { expect, it } from 'vitest'

const Row = Schema.Struct({ count: Schema.Int })
const easy = Expr.in({ row: Row }, ({ row }) => Num.gte(row.count, 0))

const Cube = Schema.Struct({ x: Schema.Int, y: Schema.Int, z: Schema.Int })
const $ = Path.forSchema(Cube)
const cube = (n: typeof $.x) => Num.mul(n, Num.mul(n, n))
const bounded = (n: typeof $.x) => Expr.all(Ord.gte(n, -100_000), Ord.lte(n, 100_000))
// Nothing a solver finds quickly: x^3 + y^3 = z^3 + 42 over bounded integers.
const hard = Expr.implies(
  Expr.all(bounded($.x), bounded($.y), bounded($.z)),
  Eq.isNot(Num.add(cube($.x), cube($.y)), Num.add(cube($.z), 42)),
)

it('runs far more solves than a leaked Z3 context per solve would survive', async () => {
  for (let i = 0; i < 400; i++) {
    const verdict = await Effect.runPromise(Prove.policy({ row: Row }, easy))
    expect(Verdict.isFalse(verdict)).toBe(true)
  }
}, 120_000)

it('concurrent solves each get their own answer', async () => {
  const verdicts = await Effect.runPromise(
    Effect.all(
      Array.from({ length: 8 }, () => Prove.policy({ row: Row }, easy)),
      { concurrency: 'unbounded' },
    ),
  )
  expect(verdicts.every(Verdict.isFalse)).toBe(true)
}, 60_000)

it('an interrupted solve leaves the next one undisturbed', async () => {
  const fiber = Effect.runFork(Prove.invariant(Cube, hard, { timeoutMs: 60_000 }))
  await new Promise(resolve => setTimeout(resolve, 300))
  await Effect.runPromise(Fiber.interrupt(fiber))
  const next = await Effect.runPromise(Prove.policy({ row: Row }, easy))
  expect(Verdict.isFalse(next)).toBe(true)
}, 60_000)

it('a solve past its budget is Unknown, and the next one still decides', async () => {
  const timedOut = await Effect.runPromise(Prove.invariant(Cube, hard, { timeoutMs: 1 }))
  expect(Verdict.isUnknown(timedOut) && timedOut.obligation).toEqual(
    Option.some({ kind: 'budget', detail: expect.any(String) }),
  )
  const next = await Effect.runPromise(Prove.policy({ row: Row }, easy))
  expect(Verdict.isFalse(next)).toBe(true)
}, 60_000)
