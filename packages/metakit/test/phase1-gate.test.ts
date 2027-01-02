/**
 * The findings of the Phase 1 review gate, each as the reviewer's probe:
 * `Pairs.commutes` over literals a set compares as one and numeric refusals.
 * The full pair sweep lives in phase1-pairs.test.ts.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Num, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Prove from '@doeixd/metakit/prove'
import * as Pairs from '@doeixd/metakit/pairs'

const None = Schema.Struct({})

describe('Pairs.commutes compares literals as the set does', () => {
  const State = Schema.Struct({ tags: Schema.Array(Schema.String) })
  const tag = Transition.make({
    state: State,
    input: None,
    apply: ({ state }) => [Transition.include(state.tags, '\ud800')],
  })
  const untag = Transition.make({
    state: State,
    input: None,
    apply: ({ state }) => [Transition.exclude(state.tags, '�')],
  })

  it('a lone surrogate and U+FFFD are one member: an include and an exclude of them do not decide', () => {
    expect(Verdict.isTrue(Pairs.commutes(tag, untag))).toBe(false)
    const start = { tags: [] }
    const tagFirst = Result.flatMap(Transition.run(tag, start, {}), next =>
      Transition.run(untag, next, {}),
    )
    const untagFirst = Result.flatMap(Transition.run(untag, start, {}), next =>
      Transition.run(tag, next, {}),
    )
    expect(Result.getOrThrow(tagFirst).tags).toEqual([])
    expect(Result.getOrThrow(untagFirst).tags).toEqual(['�'])
  })

  it('an include stores the text as the set compares it, so two includes agree in either order', () => {
    const replacement = Transition.make({
      state: State,
      input: None,
      apply: ({ state }) => [Transition.include(state.tags, '�')],
    })
    const twice = (a: typeof tag, b: typeof tag) =>
      Result.getOrThrow(
        Result.flatMap(Transition.run(a, { tags: [] }, {}), next => Transition.run(b, next, {})),
      ).tags
    expect(twice(tag, replacement)).toEqual(twice(replacement, tag))
  })

  it('a number and text that print alike do not decide', () => {
    const Mixed = Schema.Struct({
      tags: Schema.Array(Schema.Union([Schema.Finite, Schema.String])),
    })
    const one = Transition.make({
      state: Mixed,
      input: None,
      apply: ({ state }) => [Transition.include(state.tags, 1)],
    })
    const text = Transition.make({
      state: Mixed,
      input: None,
      apply: ({ state }) => [Transition.exclude(state.tags, '1')],
    })
    expect(Verdict.isTrue(Pairs.commutes(one, text))).toBe(false)
    const zero = Transition.make({
      state: Mixed,
      input: None,
      apply: ({ state }) => [Transition.exclude(state.tags, 0)],
    })
    // Excluding 0 from text is refused; excluding the text first leaves nothing to refuse it.
    expect(Verdict.isTrue(Pairs.commutes(text, zero))).toBe(false)
    const run = (a: typeof one, b: typeof one) =>
      Result.isSuccess(
        Result.flatMap(Transition.run(a, { tags: ['1'] }, {}), next => Transition.run(b, next, {})),
      )
    expect([run(text, zero), run(zero, text)]).toEqual([true, false])
  })

  it('a removal by a key that may hold a NUL and another removal do not decide', () => {
    const Todos = Schema.Struct({
      todos: Schema.Array(Schema.Struct({ id: Schema.String, done: Schema.Boolean })),
    })
    const byId = Transition.make({
      state: Todos,
      input: Schema.Struct({ id: Schema.String }),
      apply: ({ state, input }) => [Transition.remove(state.todos, input.id)],
    })
    const cleared = Transition.make({
      state: Todos,
      input: None,
      apply: ({ state }) => [Transition.removeWhere(state.todos, todo => todo.done)],
    })
    expect(Verdict.isTrue(Pairs.commutes(byId, cleared))).toBe(false)
    const start = { todos: [{ id: 'a', done: true }] }
    const byIdFirst = Result.flatMap(Transition.run(byId, start, { id: 'a\u0000' }), next =>
      Transition.run(cleared, next, {}),
    )
    const clearedFirst = Result.flatMap(Transition.run(cleared, start, {}), next =>
      Transition.run(byId, next, { id: 'a\u0000' }),
    )
    expect([Result.isSuccess(byIdFirst), Result.isSuccess(clearedFirst)]).toEqual([false, true])
  })
})

describe('an operand past the safe range is refused by every reader', () => {
  const Row = Schema.Struct({
    a: Schema.Int,
    f: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 2 ** 60 })),
  })
  const $ = Path.forSchema(Row)
  const reasonOf = (expr: Expr.Expr<typeof Row.Type, unknown>, env: typeof Row.Type) =>
    Result.match(Expr.evalResult(expr, env), {
      onSuccess: value => value,
      onFailure: refusal => `refused: ${refusal.reason}`,
    })

  it('the evaluator, as SQL makes the sum NULL', () => {
    const past = Ord.gt(Num.add($.a, 2 ** 60), 0)
    expect(reasonOf(past, { a: 1, f: 0 })).toBe('refused: unsafe-integer')
    for (const expr of [Num.sub($.f, 1), Num.mul($.f, 0), Num.neg($.f)]) {
      expect(reasonOf(expr, { a: 0, f: 2 ** 60 })).toBe('refused: unsafe-integer')
      expect(reasonOf(expr, { a: 0, f: 2 })).not.toBe('refused: unsafe-integer')
    }
  })

  it('the page-side judge, which no identity lets keep the operand', () => {
    // `f + 0` is refused at 2^60, so it is not `f`, and not known to equal it.
    const kept = Eq.is(Num.add($.f, 0), $.f)
    expect(reasonOf(kept, { a: 0, f: 2 ** 60 })).toBe('refused: unsafe-integer')
    expect(Verdict.isTrue(Expr.judge(kept, {}))).toBe(false)
    expect(Verdict.isTrue(Expr.judge(Eq.is(Num.add($.a, 0), $.a), {}))).toBe(true)
    expect(Expr.show(Expr.residualize(Num.add($.a, 0), {}))).toBe('a')
    expect(Expr.show(Expr.residualize(Num.add($.f, 0), {}))).toBe('(f + 0)')
    expect(Expr.show(Expr.residualize(Num.neg(Num.neg($.f)), {}))).toBe('--f')
    expect(Expr.show(Expr.residualize(Num.neg(Num.neg($.a)), {}))).toBe('a')
  })

  it('the checker, which proves no rule over an operand that may be past it', () => {
    const zero = Ord.gte(Num.mul($.f, 0), 0)
    expect(reasonOf(zero, { a: 0, f: 2 ** 60 })).toBe('refused: unsafe-integer')
    expect(Verdict.isTrue(Abstract.checkInvariant(Row, zero))).toBe(false)
    const Small = Schema.Struct({
      f: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 9 })),
    })
    const small = Path.forSchema(Small)
    expect(Verdict.isTrue(Abstract.checkInvariant(Small, Ord.gte(Num.mul(small.f, 0), 0)))).toBe(
      true,
    )
  })

  it('the prover, whose counterexample replays', async () => {
    const proof = await Effect.runPromise(Prove.invariant(Row, Ord.gte(Num.mul($.f, 0), 0)))
    expect(Verdict.isFalse(proof), Verdict.isUnknown(proof) ? proof.reason : 'unsafe operand').toBe(
      true,
    )
  }, 30_000)

  it('refuses an out-of-range integer Float64 result with either kind of operand', async () => {
    const limit = Number.MAX_SAFE_INTEGER
    const Boundary = Schema.Struct({
      n: Schema.Finite.check(Schema.isBetween({ minimum: limit, maximum: limit })),
    })
    const { n } = Path.from(Boundary)
    const integer = Num.gt(Num.add(n, 2), 0)
    const fractional = Num.gt(Num.mul(n, 1.5), 0)
    const env = { n: limit }
    expect(Result.isFailure(Expr.evalResult(integer, env))).toBe(true)
    expect(Result.isFailure(Expr.evalResult(fractional, env))).toBe(true)
    expect(Verdict.isFalse(await Effect.runPromise(Prove.invariant(Boundary, integer)))).toBe(true)
    expect(Verdict.isFalse(await Effect.runPromise(Prove.invariant(Boundary, fractional)))).toBe(
      true,
    )
  }, 30_000)
})

describe('the solver asks again for a witness without a NUL', () => {
  const Row = Schema.Struct({ s: Schema.String })
  const $ = Path.forSchema(Row)

  it('and says so where every counterexample holds one, which no replay could show', async () => {
    // `s is s` fails only where `s` holds a NUL, which the replay never writes.
    const proof = await Effect.runPromise(Prove.invariant(Row, Eq.is($.s, $.s)))
    expect(Verdict.isUnknown(proof) && Option.getOrNull(proof.obligation)?.kind).toBe('refused')
  }, 30_000)
})
