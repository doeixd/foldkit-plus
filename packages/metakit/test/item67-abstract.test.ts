/**
 * W12 item 67 phase 0, facts widened at transport: the reproductions of the
 * issues where the abstract checker or partial evaluation carries a fact past
 * the place that proved it (phase 4). A `True` is checked against the
 * reference on an admitted value or a committed step. Each still breaks and is
 * held by `stillBroken`; `#672` and `#812`, fixed, are agreement tests.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Opt, Ord, Path, Sets, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import {
  abstractOutcome,
  agrees,
  referenceOutcome,
  residualOutcome,
  stillBroken,
  value,
} from './support/holdLaw.js'

describe('W12 item 67: facts widen at transport', () => {
  it('#796: a set field read through a tagged union is canonicalized in the checker too', () => {
    const tags = Sets.of(Schema.Int)
    const S = Schema.Struct({
      row: Schema.Union([Schema.TaggedStruct('A', { tags }), Schema.TaggedStruct('B', { tags })]),
    })
    const t = Transition.make({
      state: S,
      input: Schema.Undefined,
      apply: ({ state }) => [Transition.set(state.row.tags, [2, 1, 2])],
    })
    const G = Schema.Struct({ state: S, input: Schema.Undefined, next: S })
    const goal = Eq.is(Arr.count(Path.from(G).next.row.tags), 3)
    const state: typeof S.Type = { row: { _tag: 'B', tags: new Set([9]) } }
    const next = Result.getOrThrow(Transition.run(t, state, undefined))
    expect(Schema.is(S)(next)).toBe(true)
    const atStep = referenceOutcome(goal, { state, input: undefined, next })
    expect(atStep).toEqual(value(false))
    stillBroken(
      796,
      'a proved goal holds at a committed step',
      !Verdict.isTrue(Abstract.checkGoal(S, t, { goal })),
    )
  })

  it('#801 (fixed by the join of a conditional, #859): a fold over a conditional carries only the refinement both branches give', () => {
    const S = Schema.Struct({ xs: Schema.Array(Schema.Finite), flag: Schema.Boolean })
    const p = Path.from(S)
    const rows = Expr.when(p.flag, { then: p.xs, else: [NaN] })
    const goal = Opt.isSome(Arr.count(rows, n => Eq.is(n, n)))
    const env = { xs: [2], flag: false }
    const want = referenceOutcome(goal, env)
    expect(want).toEqual({ kind: 'refused', reason: 'non-finite' })
    expect(agrees(want, abstractOutcome(S, goal))).toBe(true)
    expect(agrees(want, residualOutcome(goal, {}, env))).toBe(true)
  })

  it('#802: an interval of a nullable divisor is no evidence the step cannot commit', () => {
    const S = Schema.Struct({ d: Schema.NullOr(Schema.Int), q: Schema.NullOr(Schema.Int) })
    const t = Transition.make({
      state: S,
      input: Schema.Undefined,
      apply: ({ state }) => [Transition.set(state.q, Num.rem(1, Num.mul(state.d, 0)))],
    })
    expect(Result.isSuccess(Transition.run(t, { d: null, q: 1 }, undefined))).toBe(true)
    stillBroken(
      802,
      'false is not proved of a transition with a committing step',
      !Verdict.isTrue(Abstract.checkGoal(S, t, { goal: Expr.lit(false) })),
    )
  })

  it('#812 (fixed): a nullable Schema.declare is not taken as present', () => {
    const N = Schema.declare((v): v is number | null => v === null || typeof v === 'number')
    const S = Schema.Struct({ x: N, ok: Schema.Boolean })
    const env = { x: null, ok: false }
    const goal = Opt.isSome(Path.from(S).x)
    expect(Schema.is(S)(env)).toBe(true)
    const want = referenceOutcome(goal, env)
    expect(want).toEqual(value(false))
    expect(agrees(want, abstractOutcome(S, goal))).toBe(true)
    // The checker leaves a place that may hold a null open, as it does a `NullOr`.
    expect(Abstract.checkInvariant(S, goal)._tag).toBe('Unknown')
  })

  it('#672 (fixed): a Schema rule holding a fold is not dropped into a refutation', () => {
    const Fold = Schema.Struct({ xs: Schema.Array(Schema.Int) }).pipe(
      Expr.refine($ => Ord.gte(Arr.count($.xs), 1)),
      Expr.refine($ => Arr.every($.xs, x => Ord.lt(x, 0))),
      Expr.refine($ => Arr.every($.xs, x => Ord.gt(x, 0))),
    )
    expect(Verdict.isFalse(Abstract.checkInvariant(Fold, Expr.lit(false)))).toBe(false)
  })
})
