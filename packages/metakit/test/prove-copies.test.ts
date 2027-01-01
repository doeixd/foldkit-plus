/**
 * Two copies of `@doeixd/metakit/prove` in one process (decision 45): each
 * loads a Z3 instance of its own, one copy's `z3SolverLayer` serves the other,
 * and a proof by another copy's backend is tier `solver`, never `z3`. The
 * solver's layer may cross copies; a term may not.
 */
import { Effect, Option, Schema } from 'effect'
import { expect, it, vi } from 'vitest'
import { Verdict } from '@doeixd/metakit'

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

/** One copy of the package, and a claim made of its own terms: another copy's are refused. */
const load = async () => {
  const { Expr, Num, Path } = await import('@doeixd/metakit')
  const Ledger = Schema.Struct({ a: Schema.Int, b: Schema.Int, c: Schema.Int }).pipe(
    Expr.refine($ =>
      Expr.all(
        Num.gte($.a, 0),
        Num.gte($.b, 0),
        Num.lte(Num.add($.a, $.b), $.c),
        Num.lte($.c, 1e6),
      ),
    ),
  )
  const $ = Path.forSchema(Ledger)
  // 2a + 2b <= 2c: beyond the synchronous checks, so it reaches the solver.
  const doubled = Num.lte(Num.add(Num.mul(2, $.a), Num.mul(2, $.b)), Num.mul(2, $.c))
  const { invariant, policy, z3SolverLayer } = await import('@doeixd/metakit/prove')
  const { Abstract } = await import('@doeixd/metakit/abstract')
  const always = Expr.lit(true)
  return {
    z3SolverLayer,
    invariant,
    policy,
    checkInvariant: Abstract.checkInvariant,
    facts: Abstract.facts(Ledger),
    Ledger,
    doubled,
    // No operator: only the node itself can say which copy made it.
    always,
    alwaysNode: Path.nodeOf(always),
    claim: invariant(Ledger, doubled),
  }
}

const proved = (tier: 'z3' | 'solver') =>
  Verdict.True(Option.some(Verdict.Proved(tier, { backend: 'z3', encoding: 'metakit-smt-v1' })))

it('gives each copy its own Z3, lets one copy serve another, and keeps tier z3 for a copy’s own backend', async () => {
  const first = await load()
  vi.resetModules()
  const second = await load()
  expect(second.z3SolverLayer).not.toBe(first.z3SolverLayer)

  expect(await Effect.runPromise(first.claim)).toEqual(proved('z3'))
  expect(instances).toHaveLength(1)

  // A reference is found by its key, so the first copy's layer serves the second.
  const served = second.claim.pipe(Effect.provide(first.z3SolverLayer))
  expect(await Effect.runPromise(served)).toEqual(proved('solver'))
  expect(instances).toHaveLength(1)

  expect(await Effect.runPromise(second.claim)).toEqual(proved('z3'))
  expect(instances).toHaveLength(2)
  expect(instances[1]).not.toBe(instances[0])
}, 30_000)

it('refuses a Schema and a claim another copy made, and says that a second copy may be the cause', async () => {
  const first = await load()
  vi.resetModules()
  const second = await load()
  const NAMED =
    /did not make.*another copy of @doeixd\/metakit made \(is it installed or loaded twice\?\)/
  const asked = [
    () => second.invariant(first.Ledger, first.doubled),
    () => second.invariant(first.Ledger, second.doubled),
    () => second.invariant(second.Ledger, first.doubled),
    () => second.invariant(second.Ledger, first.always),
    () => second.policy({ ledger: second.Ledger }, first.always),
  ]
  for (const ask of asked)
    await expect(Effect.runPromise(Effect.suspend(ask))).rejects.toThrow(NAMED)
  expect(() => second.checkInvariant(second.Ledger, first.always)).toThrow(NAMED)
  // The public claim checks the term before refutation. Exercise the solver handoff with raw nodes.
  const foreign = first.alwaysNode
  const { refute } = await import('../src/prove/refute.js')
  const { Solver, SolverAnswer } = await import('@doeixd/metakit/prove')
  const solve = vi.fn(() => Effect.succeed(SolverAnswer.Unsat()))
  const submit = (goal: typeof foreign) =>
    Effect.runPromise(
      refute([], [], [goal], undefined, () => false).pipe(
        Effect.provideService(Solver, { name: 'probe', encoding: 'none', solve }),
      ),
    )
  await expect(submit(foreign)).rejects.toThrow(NAMED)
  expect(solve).not.toHaveBeenCalled()
  await submit(second.alwaysNode)
  expect(solve).toHaveBeenCalledOnce()
  // A fact source takes the node itself, and a literal reaches no reader that asks who made it.
  const { facts } = second
  for (const ask of [
    () => facts.decide(foreign),
    () => facts.constant?.(foreign),
    () => facts.matchCase?.(foreign, ['a']),
    () => facts.narrow?.(foreign, true),
  ])
    expect(ask).toThrow(NAMED)
  expect(facts.decide(second.alwaysNode)).toMatchObject({ _tag: 'True' })
  expect(await Effect.runPromise(second.invariant(second.Ledger, second.always))).toMatchObject({
    _tag: 'True',
  })
}, 30_000)
