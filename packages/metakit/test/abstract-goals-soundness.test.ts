/**
 * Regression tests for the 4 High and 1 Medium soundness findings from
 * `docs/design/metakit/probes/reader-review-abstract-goals-2026-12-15.md`:
 * - H1: upper-only numeric bounds on non-finite `Schema.Number` admit `NaN`
 * - H2: `monotoneForeignTerm` must require `total` on non-singleton intervals
 * - H3: unsorted distinct literal writes to `Sets.of` are canonicalized on write
 * - H4: `Schema.Unknown`, `Schema.Any`, and `Schema.Void` admit `undefined`/`null`
 * - M1: `rulesUnder` drops non-`Kind` unread checks so `unlessDropped` guards `Verdict.False`
 *
 * Run mutations with `pnpm mutate packages/metakit/test/abstract-goals-soundness.mutations.ts`.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Opt, Ord, Path, Sets, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import { isDistinctSetExpr } from '../src/abstract/readers.js'
import * as Conformance from '../src/conformance.js'
import * as Operation from '../src/operation.js'

it('reports both unresolved equality checks for a container and only NUL for text', () => {
  const state = Schema.Struct({ xs: Schema.Array(Schema.Number), text: Schema.String })
  const { xs, text } = Path.from(state)
  const numbers = Eq.is(xs, xs)
  const strings = Eq.is(text, text)
  const sample = { xs: [Number.NaN], text: 'a\0b' }
  for (const [goal, risk, reason] of [
    [numbers, 'NUL text or NaN', 'non-finite'],
    [strings, 'NUL text', 'unportable'],
  ] as const) {
    const result = Expr.evalResult(goal, sample)
    if (!Result.isFailure(result)) throw Error('expected equality to refuse the sample')
    expect(result.failure.reason).toBe(reason)
    const verdict = Abstract.checkInvariant(state, goal)
    if (!Verdict.isUnknown(verdict)) throw Error('expected a refusal obligation')
    expect(verdict.reason).toBe(`cannot rule out ${risk} in an operand of eq.is`)
  }
})

describe('H1: upper-only numeric bounds on non-finite Schema.Number admit NaN', () => {
  const Lte10 = Schema.Struct({ x: Schema.Number.check(Schema.isLessThanOrEqualTo(10)) })
  const Lt10 = Schema.Struct({ x: Schema.Number.check(Schema.isLessThan(10)) })
  const NullLte10 = Schema.Struct({
    x: Schema.NullOr(Schema.Number.check(Schema.isLessThanOrEqualTo(10))),
  })
  const $lte = Path.from(Lte10)
  const $lt = Path.from(Lt10)
  const $nullLte = Path.from(NullLte10)

  it('stays Unknown where evaluation refuses NaN with non-finite', () => {
    expect(Schema.is(Lte10)({ x: Number.NaN })).toBe(true)
    expect(Schema.is(Lt10)({ x: Number.NaN })).toBe(true)
    expect(Schema.is(NullLte10)({ x: Number.NaN })).toBe(true)

    const goals = [
      Ord.lte($lte.x, 10),
      Ord.gt($lte.x, 20),
      Eq.is($lte.x, $lte.x),
      Bool.not(Eq.is($lte.x, $lte.x)),
      Bool.or(true, Ord.lt($lte.x, 11)),
      Bool.and(false, Eq.is($lte.x, 11)),
    ]
    for (const goal of goals) {
      const evaluated = Expr.evalResult(goal, { x: Number.NaN })
      expect(Result.isFailure(evaluated)).toBe(true)
      if (Result.isFailure(evaluated)) expect(evaluated.failure.reason).toBe('non-finite')
      expect(Verdict.isUnknown(Abstract.checkInvariant(Lte10, goal))).toBe(true)
    }

    const ltGoal = Ord.lt($lt.x, 10)
    expect(Result.isFailure(Expr.evalResult(ltGoal, { x: Number.NaN }))).toBe(true)
    expect(Verdict.isUnknown(Abstract.checkInvariant(Lt10, ltGoal))).toBe(true)

    const nullGoal = Bool.or(Opt.isNone($nullLte.x), Ord.lte($nullLte.x, 10))
    expect(Result.isFailure(Expr.evalResult(nullGoal, { x: Number.NaN }))).toBe(true)
    expect(Verdict.isUnknown(Abstract.checkInvariant(NullLte10, nullGoal))).toBe(true)
  })

  it('stays Unknown in Abstract.checkGoal on an identity transition over upper-only Schema.Number', () => {
    const tr = Transition.make({
      state: Lte10,
      input: Schema.Undefined,
      when: () => true,
      apply: () => [],
    })
    const step = Transition.step(tr, { x: Number.NaN }, undefined)
    expect(Result.isSuccess(step)).toBe(true)
    const goalEnv = Path.from(Schema.Struct({ state: Lte10, input: Schema.Undefined, next: Lte10 }))
    const goal = Ord.lte(goalEnv.next.x, 10)
    if (Result.isSuccess(step)) {
      const ev = Expr.evalResult(goal, {
        state: { x: Number.NaN },
        input: undefined,
        next: step.success.state,
      })
      expect(Result.isFailure(ev)).toBe(true)
    }
    expect(Verdict.isUnknown(Abstract.checkGoal(Lte10, tr, { goal }))).toBe(true)
  })

  it('still proves True when NaN is excluded by Finite, a lower bound, Expr.refine, or a guard', () => {
    const FiniteLte = Schema.Struct({ x: Schema.Finite.check(Schema.isLessThanOrEqualTo(10)) })
    const $f = Path.from(FiniteLte)
    expect(Verdict.isTrue(Abstract.checkInvariant(FiniteLte, Ord.lte($f.x, 10)))).toBe(true)

    const Bounded = Schema.Struct({
      x: Schema.Number.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(10)),
    })
    const $b = Path.from(Bounded)
    expect(Verdict.isTrue(Abstract.checkInvariant(Bounded, Ord.lte($b.x, 10)))).toBe(true)

    const Refined = Schema.Struct({
      x: Schema.Number.pipe(Expr.refine($ => Ord.lte($, 10))),
    })
    const $r = Path.from(Refined)
    expect(Schema.is(Refined)({ x: Number.NaN })).toBe(false)
    expect(Verdict.isTrue(Abstract.checkInvariant(Refined, Ord.lte($r.x, 10)))).toBe(true)

    // A guard `Ord.lt(state.x, 10)` evaluates core `ord.lt`, which rules out NaN.
    const Plain = Schema.Struct({ x: Schema.Number })
    const guarded = Transition.make({
      state: Plain,
      input: Schema.Undefined,
      when: ({ state }) => Ord.lt(state.x, 10),
      apply: () => [],
    })
    const env = Path.from(Schema.Struct({ state: Plain, input: Schema.Undefined, next: Plain }))
    expect(
      Verdict.isTrue(Abstract.checkGoal(Plain, guarded, { goal: Eq.is(env.state.x, env.state.x) })),
    ).toBe(true)
  })
})

describe('H2: monotoneForeignTerm requires total on non-singleton intervals', () => {
  const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))
  const S = Schema.Struct({ x: Small })
  const $ = Path.from(S)

  it('2a: stays Unknown when a monotone op without total throws at an interior point', () => {
    const monoThrow = Operation.define({
      id: 'soundness.monoThrow',
      version: 1,
      args: [Small],
      returns: Schema.Int,
      nulls: 'strict',
      claims: { monotone: ['up'] },
    })
    const foreign = Operation.implementations(
      'soundness',
      Operation.implement(monoThrow, x => {
        if (x === 1) throw new Error('hole at 1')
        return x
      }),
    )
    const goal = Ord.gte(monoThrow($.x), 0)
    const ev = Expr.evalResult(goal, { x: 1 }, { foreign })
    expect(Result.isFailure(ev)).toBe(true)
    expect(
      Verdict.isUnknown(
        Abstract.checkInvariant(S, goal, {
          foreign,
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      ),
    ).toBe(true)
  })

  it('2b: stays Unknown when a monotone op returns null at an interior point', () => {
    const monoNull = Operation.define({
      id: 'soundness.monoNull',
      version: 1,
      args: [Small],
      returns: Schema.Int,
      nulls: 'strict',
      claims: { monotone: ['up'] },
    })
    const foreignNoTotal = Operation.implementations(
      'soundness',
      Operation.implement(monoNull, x => (x === 1 ? (null as unknown as number) : x)),
    )
    const goal = Ord.gte(monoNull($.x), 0)
    expect(Expr.evalResult(goal, { x: 1 }, { foreign: foreignNoTotal })).toEqual(
      Result.succeed(null),
    )
    expect(
      Verdict.isUnknown(
        Abstract.checkInvariant(S, goal, {
          foreign: foreignNoTotal,
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      ),
    ).toBe(true)

    // With `total: true` claimed falsely, verified policy rejects the claim.
    const monoNullClaimedTotal = Operation.define({
      id: 'soundness.monoNullTotal',
      version: 1,
      args: [Small],
      returns: Schema.Int,
      nulls: 'strict',
      claims: { monotone: ['up'], total: true },
    })
    const foreignClaimed = Operation.implementations(
      'soundness',
      Operation.implement(monoNullClaimedTotal, x => (x === 1 ? (null as unknown as number) : x)),
    )
    const report = Conformance.checkOperation(monoNullClaimedTotal, foreignClaimed)
    expect(report.ok).toBe(false)
    expect(
      Verdict.isUnknown(
        Abstract.checkInvariant(S, Ord.gte(monoNullClaimedTotal($.x), 0), {
          foreign: foreignClaimed,
          rewritePolicy: Expr.RewritePolicy.verified(report.evidence),
        }),
      ),
    ).toBe(true)
  })

  it('2c: stays Unknown when a monotone op without total violates returns: Schema.Int at an interior point', () => {
    const monoHalf = Operation.define({
      id: 'soundness.monoHalf',
      version: 1,
      args: [Small],
      returns: Schema.Int,
      nulls: 'strict',
      claims: { monotone: ['up'] },
    })
    const foreign = Operation.implementations(
      'soundness',
      Operation.implement(monoHalf, x => x / 2),
    )
    const goal = Ord.gte(monoHalf($.x), 0)
    const ev = Expr.evalResult(goal, { x: 1 }, { foreign })
    expect(Result.isFailure(ev)).toBe(true)
    if (Result.isFailure(ev)) expect(ev.failure.reason).toBe('ill-typed')
    expect(
      Verdict.isUnknown(
        Abstract.checkInvariant(S, goal, {
          foreign,
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      ),
    ).toBe(true)
  })

  it('proves True for a monotone+total op and for a singleton interval without total', () => {
    const monoTotal = Operation.define({
      id: 'soundness.monoTotal',
      version: 1,
      args: [Small],
      returns: Schema.Int,
      nulls: 'strict',
      claims: { monotone: ['up'], total: true },
    })
    const foreignTotal = Operation.implementations(
      'soundness',
      Operation.implement(monoTotal, x => x),
    )
    const report = Conformance.checkOperation(monoTotal, foreignTotal)
    expect(report.ok).toBe(true)
    expect(
      Verdict.isTrue(
        Abstract.checkInvariant(S, Ord.gte(monoTotal($.x), 0), {
          foreign: foreignTotal,
          rewritePolicy: Expr.RewritePolicy.verified(report.evidence),
        }),
      ),
    ).toBe(true)

    const monoPartial = Operation.define({
      id: 'soundness.monoPartial',
      version: 1,
      args: [Small],
      returns: Schema.Int,
      nulls: 'strict',
      claims: { monotone: ['up'] },
    })
    const foreignPartial = Operation.implementations(
      'soundness',
      Operation.implement(monoPartial, x => {
        if (x === 1) throw new Error('hole')
        return x
      }),
    )
    const Singleton = Schema.Struct({
      x: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0 })),
    })
    const $s = Path.from(Singleton)
    expect(
      Verdict.isTrue(
        Abstract.checkInvariant(Singleton, Ord.gte(monoPartial($s.x), 0), {
          foreign: foreignPartial,
          rewritePolicy: Expr.RewritePolicy.trusted,
        }),
      ),
    ).toBe(true)
  })
})

describe('H3: unsorted distinct literal writes to Sets.of are substituted as they are read', () => {
  const S = Schema.Struct({ tags: Sets.of(Schema.Int) })
  const env = Path.from(Schema.Struct({ state: S, input: Schema.Undefined, next: S }))

  it('takes [2, 1] beside a set for the set of both, in the write and in the goal', () => {
    // A literal can be substituted raw only if its order already matches a set read.
    expect(isDistinctSetExpr(Node.Lit({ value: [2, 1] }), () => false)).toBe(false)
    expect(isDistinctSetExpr(Node.Lit({ value: [1, 2] }), () => false)).toBe(true)
    const tr = Transition.make({
      state: S,
      input: Schema.Undefined,
      when: () => true,
      apply: ({ state }) => [Transition.set(state.tags, [2, 1])],
    })
    const step = Transition.step(tr, { tags: new Set([3]) }, undefined)
    expect(Result.isSuccess(step)).toBe(true)

    const eqGoal = Eq.is(env.next.tags, [2, 1])
    const neqGoal = Bool.not(eqGoal)
    if (Result.isSuccess(step)) {
      const evalEnv = {
        state: { tags: new Set([3]) },
        input: undefined,
        next: step.success.state,
      }
      expect(Expr.evalResult(eqGoal, evalEnv)).toEqual(Result.succeed(true))
      expect(Expr.evalResult(neqGoal, evalEnv)).toEqual(Result.succeed(false))
    }

    expect(Verdict.isTrue(Abstract.checkGoal(S, tr, { goal: eqGoal }))).toBe(true)
    expect(Verdict.isTrue(Abstract.checkGoal(S, tr, { goal: neqGoal }))).toBe(false)
  })

  it('still proves True for already-canonical sorted distinct literal [1, 2]', () => {
    const tr = Transition.make({
      state: S,
      input: Schema.Undefined,
      when: () => true,
      apply: ({ state }) => [Transition.set(state.tags, [1, 2])],
    })
    const eqGoal = Eq.is(env.next.tags, [1, 2])
    expect(Verdict.isTrue(Abstract.checkGoal(S, tr, { goal: eqGoal }))).toBe(true)
  })
})

describe('H4: Schema.Unknown, Schema.Any, and Schema.Void are nullable', () => {
  it.each([
    ['Schema.Unknown', Schema.Unknown],
    ['Schema.Any', Schema.Any],
    ['Schema.Void', Schema.Void],
  ])('stays Unknown for Opt.isSome / Opt.isNone on %s', (_label, field) => {
    const S = Schema.Struct({ x: field })
    const $ = Path.from(S)
    expect(Schema.is(S)({ x: undefined })).toBe(true)
    expect(Expr.evalResult(Opt.isSome($.x), { x: undefined })).toEqual(Result.succeed(false))
    expect(Verdict.isUnknown(Abstract.checkInvariant(S, Opt.isSome($.x)))).toBe(true)
    expect(Verdict.isUnknown(Abstract.checkInvariant(S, Opt.isNone($.x)))).toBe(true)
  })
})

describe('M1: rulesUnder drops non-Kind unread checks so unlessDropped suppresses false Verdict.False', () => {
  it('stays Unknown on an unsatisfiable Schema with a custom makeFilter', () => {
    const S = Schema.Struct({
      x: Schema.Int.check(
        Schema.isGreaterThan(5),
        Schema.makeFilter(n => n < 0),
      ),
    })
    const $ = Path.from(S)
    expect(Verdict.isUnknown(Abstract.checkInvariant(S, Ord.lt($.x, 0)))).toBe(true)
  })

  it('stays Unknown when a multi-branch union carries unread checks', () => {
    const S = Schema.Struct({
      x: Schema.Int.check(Schema.isGreaterThan(5)),
      u: Schema.Union([Schema.Int.check(Schema.isGreaterThan(0)), Schema.String]),
    })
    const $ = Path.from(S)
    expect(Verdict.isUnknown(Abstract.checkInvariant(S, Ord.lt($.x, 0)))).toBe(true)
  })

  it('still refutes False when only Kind checks (isInt) are unread, and proves untouched filters in checkTransition', () => {
    const Plain = Schema.Struct({ x: Schema.Int.check(Schema.isGreaterThan(5)) })
    const $p = Path.from(Plain)
    expect(Verdict.isFalse(Abstract.checkInvariant(Plain, Ord.lt($p.x, 0)))).toBe(true)

    const WithUntouchedFilter = Schema.Struct({
      x: Schema.Int.check(Schema.isGreaterThan(5)),
      tag: Schema.Int.check(Schema.makeFilter(n => n % 2 === 0)),
    })
    const tr = Transition.make({
      state: WithUntouchedFilter,
      input: Schema.Undefined,
      when: () => true,
      apply: ({ state }) => [Transition.set(state.x, 10)],
    })
    expect(Verdict.isTrue(Abstract.checkTransition(WithUntouchedFilter, tr))).toBe(true)
  })
})
