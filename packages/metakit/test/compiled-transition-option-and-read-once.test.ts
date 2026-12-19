/**
 * The compiled reader against the reference where the cross-reader review of
 * 2026-12-18 found them apart: an Effect `Option` in a compiled step's state,
 * which `Compile.Held` admits; a caller's value read more than once by an
 * expression reader; and a refusal whose reason differs where both refuse.
 */
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Opt, Ord, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'

const AnyEnv = Schema.Struct({ a: Schema.Any, b: Schema.Any })
const Any = Path.from(AnyEnv)

/** The reason each reader refuses with, or `answered`. */
const reasons = (goal: Expr.Expr<typeof AnyEnv.Type, unknown>, env: typeof AnyEnv.Type) => {
  const evaluated = Expr.evalResult(goal, env)
  const compiled = Compile.expr(goal)(env)
  return {
    evaluated: Result.isFailure(evaluated) ? evaluated.failure.reason : 'answered',
    compiled: compiled.ok ? 'answered' : compiled.refusal.reason,
  }
}

describe('Compile.transition reads an Effect Option it is handed, as Transition.step does', () => {
  const S = Schema.Struct({ o: Schema.Option(Schema.Number), a: Schema.Any, n: Schema.Number })
  const I = Schema.Struct({ v: Schema.Option(Schema.Number) })
  const reads = Transition.make({
    state: S,
    input: I,
    apply: ({ state, input }) => [
      Transition.set(state.n, Num.add(Opt.getOrElse(state.o, 0), Opt.getOrElse(input.v, 0))),
    ],
  })
  const compiled = Compile.transition(reads)

  /** Each step's next state, or that it refused. */
  const both = (state: typeof S.Type, input: typeof I.Type) => {
    const stepped = Transition.step(reads, state, input)
    const outcome = compiled(state, input)
    return {
      step: Result.isSuccess(stepped) ? stepped.success.state : 'refused',
      compiled: outcome.ok ? outcome.state : 'refused',
    }
  }

  it.each([
    ['Some in state, None in input', Option.some(2), Option.none(), 2],
    ['None in state, Some in input', Option.none(), Option.some(3), 3],
    ['Some in both', Option.some(2), Option.some(3), 5],
  ])('%s: both step, and the next state holds Effect Options', (_, o, v, n) => {
    const state = { o, a: Option.some('x'), n: 0 }
    const { step, compiled } = both(state, { v })
    expect(step).toStrictEqual({ ...state, n })
    expect(compiled).toStrictEqual(step)
  })

  it('a Some with an own key beside its value: both refuse', () => {
    const o = Object.assign(Option.some(1), { extra: 1 })
    expect(both({ o, a: 0, n: 0 }, { v: Option.none() })).toEqual({
      step: 'refused',
      compiled: 'refused',
    })
  })

  it('the printed module, which runs where Effect is not, refuses an Effect Option and reads the plain form', async () => {
    const folder = mkdtempSync(join(import.meta.dirname, '.compiled-option-'))
    const file = join(folder, 'step.mjs')
    writeFileSync(file, Compile.source(compiled))
    try {
      const { default: printed }: { readonly default: typeof compiled } = await import(
        pathToFileURL(file).href
      )
      const effect = printed({ o: Option.some(2), a: 0, n: 0 }, { v: { _tag: 'None' } })
      expect(effect.ok ? 'answered' : effect.why).toEqual({
        _tag: 'Unreadable',
        stage: 'State',
        at: [{ _tag: 'Field', name: 'o' }],
        kind: 'an object of a kind no copy rebuilds',
      })
      const plain = printed({ o: { _tag: 'Some', value: 2 }, a: 0, n: 0 }, { v: { _tag: 'None' } })
      expect(plain.ok ? plain.state : 'refused').toEqual({
        o: { _tag: 'Some', value: 2 },
        a: 0,
        n: 2,
      })
    } finally {
      unlinkSync(file)
      rmdirSync(folder)
    }
  })
})

describe('where both refuse, the compiled reader gives the reference reason', () => {
  it.each([
    ['Ord.lt(a, 2)', Ord.lt(Any.a, 2)],
    ['Num.add(a, 1)', Num.add(Any.a, 1)],
  ])('%s at an Any place holding Some(NaN): non-finite from both', (_, goal) => {
    expect(reasons(goal, { a: Option.some(NaN), b: 0 })).toEqual({
      evaluated: 'non-finite',
      compiled: 'non-finite',
    })
  })
})
