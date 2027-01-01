/**
 * Soundness and precision tests for #912:
 * `Abstract.checkTransition` should not leave a conditional write `Unknown` (`refused`)
 * when a reachable branch breaks the field on a non-refusing path, while never emitting
 * a false `False` (when breaking branches are unreachable or always refuse) or a false `True`.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Num, Opt, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import type { NoSupplied } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Prove from '@doeixd/metakit/prove'
import { constantWriteOf, generateTransitions } from './support/generateTransitions.js'
import { refusedInvalid } from './support/refusedInvalid.js'
import { under } from './support/witness.js'

const asOut = <Out>(value: Expr.Expr<never, unknown>): Expr.Expr<unknown, Out> =>
  Expr.fromNode<unknown, Out>(Path.nodeOf(value))

const litAs = <Out>(value: unknown): Expr.Expr<unknown, Out> =>
  Expr.fromNode<unknown, Out>(Node.Lit({ value }))

const expectReplayedFalse = <S, I>(
  stateSchema: Schema.Codec<S>,
  inputSchema: Schema.Codec<I>,
  transition: Transition.Transition<S, I, never, NoSupplied>,
) => {
  const verdict = Abstract.checkTransition(stateSchema, transition)
  expect(verdict._tag).toBe('False')
  if (!Verdict.isFalse(verdict)) return
  expect(Option.isSome(verdict.witness)).toBe(true)
  if (Option.isNone(verdict.witness)) return
  const state = under(verdict.witness.value, 'state')
  const input = under(verdict.witness.value, 'input')
  expect(Schema.is(stateSchema)(state)).toBe(true)
  expect(Schema.is(inputSchema)(input)).toBe(true)
  const stepped = Transition.run(transition, state as S, input as I)
  const breaks =
    refusedInvalid(stepped) ||
    (Result.isSuccess(stepped) && !Schema.is(stateSchema)(stepped.success))
  expect(breaks).toBe(true)
}

describe('#912: conditional write with reachable breaking branch and sibling refusable condition', () => {
  it('reproduces constant-sweep #65: every branch breaks Literals(a, b) despite inner t == "a" possibly refusing NUL', () => {
    const State = Schema.Struct({
      o: Schema.optionalKey(Schema.Int),
      t: Schema.String,
      s: Schema.Literals(['a', 'b']),
    })
    const Input = Schema.Struct({})
    const tr = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [
        Transition.set(
          state.s,
          Expr.when(Ord.gt(Opt.getOrElse(state.o, 1), 5), {
            then: litAs<'a' | 'b'>('abcd'),
            else: Expr.when(Eq.is(state.t, 'a'), {
              then: litAs<'a' | 'b'>('abcd'),
              else: litAs<'a' | 'b'>('abc'),
            }),
          }),
        ),
      ],
    })

    expect(refusedInvalid(Transition.run(tr, { t: '', s: 'a' }, {}))).toBe(true)
    expectReplayedFalse(State, Input, tr)
  })

  it('reproduces constant-sweep #171: first branch writes 0 into Number > 0 despite inner past-safe-range condition', () => {
    const State = Schema.Struct({
      n1: Schema.Int,
      r: Schema.Struct({ lo: Schema.Int, hi: Schema.Int }),
      nn: Schema.NullOr(Schema.Int),
      x: Schema.Number.check(Schema.isGreaterThan(0)),
    })
    const Input = Schema.Struct({})
    const tr = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [
        Transition.set(
          state.x,
          asOut<number>(
            Expr.when(Ord.lt(state.n1, state.r.lo), {
              then: Expr.lit(0),
              else: Expr.when(
                Ord.gt(
                  Opt.getOrElse(
                    Expr.when(Ord.gt(state.nn, 0), {
                      then: litAs<number>(-9007199254740992),
                      else: litAs<number>(-1152921504606847000),
                    }),
                    1,
                  ),
                  5,
                ),
                {
                  then: Expr.lit(0),
                  else: Expr.lit(7),
                },
              ),
            }),
          ),
        ),
      ],
    })

    expect(
      refusedInvalid(Transition.run(tr, { n1: 0, r: { lo: 1, hi: 2 }, nn: null, x: 1 }, {})),
    ).toBe(true)
    expectReplayedFalse(State, Input, tr)
  })

  it('refutes generated constant-sweep transitions #65 and #171 directly', () => {
    const constantTransitions = generateTransitions(20261214, 400, constantWriteOf)
    for (const idx of [65, 171] as const) {
      const g = constantTransitions[idx]!
      expectReplayedFalse(g.stateSchema, g.inputSchema, g.transition)
    }
  })

  it('refutes when the breaking branch is under a condition that may refuse on some inputs (NaN or nested NUL text)', () => {
    const State = Schema.Struct({
      k: Schema.Int,
      n: Schema.Number,
      t: Schema.String,
      s: Schema.Literals(['a', 'b']),
    })
    const Input = Schema.Struct({})

    // Both branches break; `n > 0` refuses only on NaN.
    const bothBreak = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [
        Transition.set(
          state.s,
          Expr.when(Ord.gt(state.n, 0), {
            then: litAs<'a' | 'b'>('abcd'),
            else: litAs<'a' | 'b'>('abc'),
          }),
        ),
      ],
    })
    expectReplayedFalse(State, Input, bothBreak)

    // Only the `then` branch breaks; `n > 0` refuses only on NaN, and `n = 1` reaches it without refusing.
    const thenBreaks = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [
        Transition.set(
          state.s,
          Expr.when(Ord.gt(state.n, 0), {
            then: litAs<'a' | 'b'>('abcd'),
            else: Expr.lit('a'),
          }),
        ),
      ],
    })
    expectReplayedFalse(State, Input, thenBreaks)

    // Only the `else` branch breaks; `n > 0` refuses only on NaN, and `n = 0` reaches it without refusing.
    const elseBreaks = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [
        Transition.set(
          state.s,
          Expr.when(Ord.gt(state.n, 0), {
            then: Expr.lit('a'),
            else: litAs<'a' | 'b'>('abc'),
          }),
        ),
      ],
    })
    expectReplayedFalse(State, Input, elseBreaks)

    // Nested `t == "a"` (may refuse NUL) where only the inner `then` branch breaks.
    const nestedNul = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [
        Transition.set(
          state.s,
          Expr.when(Ord.gt(state.k, 0), {
            then: Expr.lit('a'),
            else: Expr.when(Eq.is(state.t, 'a'), {
              then: litAs<'a' | 'b'>('abcd'),
              else: Expr.lit('a'),
            }),
          }),
        ),
      ],
    })
    expectReplayedFalse(State, Input, nestedNul)
  })

  it('refutes when a breaking branch is the else branch beside a refusable then branch', () => {
    const State = Schema.Struct({
      n: Schema.Int,
      t: Schema.String,
      x: Schema.Number.check(Schema.isGreaterThan(0)),
    })
    const Input = Schema.Struct({})
    const tr = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [
        Transition.set(
          state.x,
          Expr.when(Ord.gt(state.n, 0), {
            then: Expr.when(Eq.is(state.t, 'a'), { then: Expr.lit(1), else: Expr.lit(2) }),
            else: Expr.lit(0),
          }),
        ),
      ],
    })
    expectReplayedFalse(State, Input, tr)
  })

  it('refutes a Match write whose sibling arm or nullable scrutinee triggers refused when an arm breaks on admitted text', () => {
    const State = Schema.Struct({
      t: Schema.String,
      mt: Schema.NullOr(Schema.String),
      s: Schema.Literals(['a', 'b']),
    })
    const Input = Schema.Struct({})
    // Match with a refusable sibling arm (`t == "x"` may refuse NUL) and a breaking `"a"` arm.
    const trSiblingRefused = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [
        Transition.set(
          state.s,
          Expr.matchOrElse(
            state.t,
            {
              a: litAs<'a' | 'b'>('abcd'),
              b: Expr.when(Eq.is(state.t, 'x'), { then: Expr.lit('a'), else: Expr.lit('b') }),
            },
            Expr.lit('a'),
          ),
        ),
      ],
    })
    expect(refusedInvalid(Transition.run(trSiblingRefused, { t: 'a', mt: null, s: 'a' }, {}))).toBe(
      true,
    )
    expectReplayedFalse(State, Input, trSiblingRefused)

    // Match without fallback over a nullable scrutinee whose `"a"` arm breaks.
    const trNullableMatch = Transition.make({
      state: State,
      input: Input,
      apply: ({ state }) => [
        Transition.set(
          state.s,
          asOut<'a' | 'b'>(
            Expr.match(asOut<string>(state.mt), {
              a: litAs<'a' | 'b'>('abcd'),
              b: Expr.lit('a'),
            }),
          ),
        ),
      ],
    })
    expect(refusedInvalid(Transition.run(trNullableMatch, { t: '', mt: 'a', s: 'a' }, {}))).toBe(
      true,
    )
    expectReplayedFalse(State, Input, trNullableMatch)
  })

  describe('negative safety cases: never false False and never false True', () => {
    const divByZero = Num.div(Expr.lit(1), Expr.lit(0), { rounding: 'floor', onZero: 'refuse' })

    it('must NOT return False (and keeps refused, not unreplayed) when the outer condition always refuses', () => {
      const State = Schema.Struct({
        x: Schema.Number.check(Schema.isGreaterThan(0)),
      })
      const Input = Schema.Struct({})

      const alwaysDivZero = Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [
          Transition.set(state.x, Expr.when(Ord.gt(divByZero, 0), { then: 0, else: 0 })),
        ],
      })
      expect(Transition.step(alwaysDivZero, { x: 1 }, {})).toMatchObject({
        _tag: 'Failure',
        failure: { why: { _tag: 'Evaluation' } },
      })
      expect(Abstract.checkTransition(State, alwaysDivZero)._tag).not.toBe('False')

      const alwaysPastSafe = Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [
          Transition.set(
            state.x,
            Expr.when(Ord.gt(Num.add(Expr.lit(-9007199254740992), 1), 0), { then: 0, else: 0 }),
          ),
        ],
      })
      expect(Transition.step(alwaysPastSafe, { x: 1 }, {})).toMatchObject({
        _tag: 'Failure',
        failure: { why: { _tag: 'Evaluation' } },
      })
      expect(Abstract.checkTransition(State, alwaysPastSafe)._tag).not.toBe('False')

      const alwaysNul = Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [
          Transition.set(
            state.x,
            Expr.when(Eq.is(litAs<string>('a\u0000b'), 'a'), { then: 0, else: 0 }),
          ),
        ],
      })
      expect(Transition.step(alwaysNul, { x: 1 }, {})).toMatchObject({
        _tag: 'Failure',
        failure: { why: { _tag: 'Evaluation' } },
      })
      expect(Abstract.checkTransition(State, alwaysNul)._tag).not.toBe('False')
    })

    it('must NOT return False when the breaking branch contradicts the guard', () => {
      const State = Schema.Struct({
        n: Schema.Int,
        t: Schema.String,
        x: Schema.Number.check(Schema.isGreaterThan(0)),
      })
      const Input = Schema.Struct({})
      const tr = Transition.make({
        state: State,
        input: Input,
        when: ({ state }) => Ord.gt(state.n, 5),
        apply: ({ state }) => [
          Transition.set(
            state.x,
            Expr.when(Ord.lt(state.n, 0), {
              then: Expr.lit(0),
              else: Expr.when(Eq.is(state.t, 'a'), { then: Expr.lit(1), else: Expr.lit(2) }),
            }),
          ),
        ],
      })
      expect(Abstract.checkTransition(State, tr)._tag).not.toBe('False')
    })

    it('must NOT return False when a condition is always null and the field accepts null', () => {
      const State = Schema.Struct({
        nn: Schema.NullOr(Schema.Int),
        x: Schema.NullOr(Schema.Number.check(Schema.isGreaterThan(0))),
      })
      const Input = Schema.Struct({})
      const tr = Transition.make({
        state: State,
        input: Input,
        when: ({ state }) => Opt.isNone(state.nn),
        apply: ({ state }) => [
          Transition.set(state.x, Expr.when(Ord.gt(state.nn, 0), { then: 0, else: 0 })),
        ],
      })
      expect(Result.isSuccess(Transition.run(tr, { nn: null, x: 1 }, {}))).toBe(true)
      expect(Abstract.checkTransition(State, tr)._tag).not.toBe('False')
    })

    it('must NOT return False (and keeps refused, not unreplayed) when an unread Schema filter makes the breaking branch unreachable', () => {
      const State = Schema.Struct({
        n: Schema.Int.check(Schema.makeFilter(n => n >= 0)),
        t: Schema.String,
        x: Schema.Number.check(Schema.isGreaterThan(0)),
      })
      const Input = Schema.Struct({})
      const tr = Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [
          Transition.set(
            state.x,
            Expr.when(Ord.lt(state.n, 0), {
              then: Expr.lit(0),
              else: Expr.when(Eq.is(state.t, 'a'), { then: Expr.lit(1), else: Expr.lit(2) }),
            }),
          ),
        ],
      })
      const v = Abstract.checkTransition(State, tr)
      expect(v._tag).toBe('Unknown')
      expect(Verdict.isUnknown(v) && Option.exists(v.obligation, o => o.kind === 'refused')).toBe(
        true,
      )
    })

    it('leaves a non-refused imprecise conditional write as Unknown(imprecise)', () => {
      const State = Schema.Struct({
        n: Schema.Int,
        x: Schema.Number.check(Schema.isGreaterThan(0)),
      })
      const Input = Schema.Struct({})
      const tr = Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [
          Transition.set(state.x, Expr.when(Ord.lt(state.n, 0), { then: 0, else: 1 })),
        ],
      })
      const v = Abstract.checkTransition(State, tr)
      expect(v._tag).toBe('Unknown')
      expect(Verdict.isUnknown(v) && Option.exists(v.obligation, o => o.kind === 'imprecise')).toBe(
        true,
      )
    })

    it('must NOT return True when a nullable condition can yield null into a non-null field', () => {
      const State = Schema.Struct({
        nn: Schema.NullOr(Schema.Int),
        x: Schema.Number.check(Schema.isGreaterThan(0)),
      })
      const Input = Schema.Struct({})
      const tr = Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [
          Transition.set(
            state.x,
            asOut<number>(Expr.when(Ord.gt(state.nn, 0), { then: 1, else: 2 })),
          ),
        ],
      })
      expect(refusedInvalid(Transition.run(tr, { nn: null, x: 1 }, {}))).toBe(true)
      expect(Verdict.isTrue(Abstract.checkTransition(State, tr))).toBe(false)
    })

    it('must NOT let Prove.transition bypass a later write gap when an earlier conditional write has a candidate breaking branch', async () => {
      const State = Schema.Struct({
        n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
        t: Schema.String,
        x: Schema.Number.check(Schema.isGreaterThan(0)),
        even: Schema.Int.check(Schema.makeFilter(v => v % 2 === 0)),
      })
      const Input = Schema.Struct({})
      // Write 0 has an unreachable breaking branch (2n = 7 has no integer solution, though Tier 3 cannot see parity);
      // Write 1 writes an odd number into an unread `makeFilter(even)` field.
      const tr = Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [
          Transition.set(
            state.x,
            Expr.when(Eq.is(Num.mul(state.n, 2), 7), {
              then: Expr.lit(0),
              else: Expr.when(Eq.is(state.t, 'a'), { then: Expr.lit(1), else: Expr.lit(2) }),
            }),
          ),
          Transition.set(state.even, 3),
        ],
      })
      expect(refusedInvalid(Transition.run(tr, { n: 1, t: 'a', x: 1, even: 2 }, {}))).toBe(true)
      const abs = Abstract.checkTransition(State, tr)
      expect(Verdict.isTrue(abs)).toBe(false)
      const proved = await Effect.runPromise(Prove.transition(State, tr))
      expect(Verdict.isTrue(proved)).toBe(false)
    }, 30_000)

    it('must NOT return False when a breaking branch is blocked by a later MissingParent Unwritable before Written', () => {
      const State = Schema.Struct({
        t: Schema.String,
        x: Schema.Number.check(Schema.isGreaterThan(0)),
        r: Schema.NullOr(Schema.Struct({ y: Schema.Int })),
      })
      const Input = Schema.Struct({})
      const tr = Transition.make({
        state: State,
        input: Input,
        when: ({ state }) => Opt.isNone(state.r),
        apply: ({ state }) => [
          Transition.set(
            state.x,
            Expr.when(Eq.is(state.t, 'a'), { then: Expr.lit(0), else: Expr.lit(0) }),
          ),
          Transition.set(state.r.y, 1),
        ],
      })
      // `Writes` checks `r.y` MissingParent (Unwritable) before `Written` checks `x > 0`.
      const stepped = Transition.step(tr, { t: 'a', x: 1, r: null }, {})
      expect(Result.isFailure(stepped) && stepped.failure.why._tag === 'Unwritable').toBe(true)
      expect(Abstract.checkTransition(State, tr)._tag).not.toBe('False')
    })

    it('must NOT return False when an inner branch breaks only under a condition that is always false/refused', () => {
      const State = Schema.Struct({
        n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 })),
        t: Schema.String,
        x: Schema.Number.check(Schema.isGreaterThan(0)),
      })
      const Input = Schema.Struct({})
      const tr = Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [
          Transition.set(
            state.x,
            Expr.when(Eq.is(state.t, 'a'), {
              then: Expr.lit(1),
              else: Expr.when(Bool.and(Ord.gt(state.n, 10), Ord.lt(state.n, 0)), {
                then: Expr.lit(0),
                else: Expr.lit(2),
              }),
            }),
          ),
        ],
      })
      expect(Abstract.checkTransition(State, tr)._tag).not.toBe('False')
    })

    it('must NOT return False when a Match breaking arm is unreachable due to guard or always-refusing scrutinee', () => {
      const State = Schema.Struct({
        t: Schema.String,
        s: Schema.Literals(['a', 'b']),
      })
      const Input = Schema.Struct({})
      const guarded = Transition.make({
        state: State,
        input: Input,
        when: ({ state }) => Eq.is(state.t, 'a'),
        apply: ({ state }) => [
          Transition.set(
            state.s,
            Expr.matchOrElse(
              state.t,
              {
                b: litAs<'a' | 'b'>('abcd'),
              },
              Expr.lit('a'),
            ),
          ),
        ],
      })
      expect(Abstract.checkTransition(State, guarded)._tag).not.toBe('False')

      const nulScrutinee = Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [
          Transition.set(
            state.s,
            Expr.matchOrElse(
              litAs<string>('a\u0000b'),
              {
                a: litAs<'a' | 'b'>('abcd'),
              },
              litAs<'a' | 'b'>('abcd'),
            ),
          ),
        ],
      })
      expect(Transition.step(nulScrutinee, { t: '', s: 'a' }, {})).toMatchObject({
        _tag: 'Failure',
        failure: { why: { _tag: 'Evaluation' } },
      })
      expect(Abstract.checkTransition(State, nulScrutinee)._tag).not.toBe('False')
    })

    it('keeps non-null literal/branch check sound when null is written to non-null field via refusable condition', () => {
      const State = Schema.Struct({
        n: Schema.Number,
        x: Schema.Int,
      })
      const Input = Schema.Struct({})
      const tr = Transition.make({
        state: State,
        input: Input,
        apply: ({ state }) => [
          Transition.set(
            state.x,
            Expr.when(Ord.gt(state.n, 0), {
              then: litAs<number>(null),
              else: Expr.lit(1),
            }),
          ),
        ],
      })
      expect(refusedInvalid(Transition.run(tr, { n: 1, x: 1 }, {}))).toBe(true)
      expectReplayedFalse(State, Input, tr)
    })
  })
})
