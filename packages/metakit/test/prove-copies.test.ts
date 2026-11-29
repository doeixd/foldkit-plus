/**
 * Two copies of `@doeixd/metakit/prove` in one process (decision 45): each
 * loads a Z3 instance of its own, one copy's `z3SolverLayer` serves the other,
 * and a proof by another copy's backend is tier `solver`, never `z3`.
 */
import { Effect, Option, Schema } from 'effect'
import { expect, it, vi } from 'vitest'
import { Expr, Num, Path, Verdict } from '@doeixd/metakit'

const instances = vi.hoisted((): Array<unknown> => [])

vi.mock('z3-solver', async importOriginal => {
  const original = await importOriginal<typeof import('z3-solver')>()
  return {
    ...original,
    init: async () => {
      const made = await original.init()
      instances.push(made)
      return made
    },
  }
})

const Ledger = Schema.Struct({ a: Schema.Int, b: Schema.Int, c: Schema.Int }).pipe(
  Expr.refine($ =>
    Expr.all(Num.gte($.a, 0), Num.gte($.b, 0), Num.lte(Num.add($.a, $.b), $.c), Num.lte($.c, 1e6)),
  ),
)
const $ = Path.forSchema(Ledger)
// 2a + 2b <= 2c: beyond the synchronous checks, so it reaches the solver.
const doubled = Num.lte(Num.add(Num.mul(2, $.a), Num.mul(2, $.b)), Num.mul(2, $.c))

const proved = (tier: 'z3' | 'solver') =>
  Verdict.True(Option.some(Verdict.Proved(tier, { backend: 'z3', encoding: 'metakit-smt-v1' })))

it('gives each copy its own Z3, lets one copy serve another, and keeps tier z3 for a copy’s own backend', async () => {
  const first = await import('@doeixd/metakit/prove')
  vi.resetModules()
  const second = await import('@doeixd/metakit/prove')
  expect(second.z3SolverLayer).not.toBe(first.z3SolverLayer)

  expect(await Effect.runPromise(first.invariant(Ledger, doubled))).toEqual(proved('z3'))
  expect(instances).toHaveLength(1)

  // A reference is found by its key, so the first copy's layer serves the second.
  const served = second.invariant(Ledger, doubled).pipe(Effect.provide(first.z3SolverLayer))
  expect(await Effect.runPromise(served)).toEqual(proved('solver'))
  expect(instances).toHaveLength(1)

  expect(await Effect.runPromise(second.invariant(Ledger, doubled))).toEqual(proved('z3'))
  expect(instances).toHaveLength(2)
  expect(instances[1]).not.toBe(instances[0])
}, 30_000)
