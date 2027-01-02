/**
 * A struct written whole from another (`set(r, s)`, or a function returning a
 * struct parameter) fits only where each field under it fits: a text length,
 * a pattern, a literal set or a NUL check on a field the source lacks, or a
 * way of holding no value the target does not take, must not be proved. The
 * prover refutes such a copy with a witness that replays, or leaves it
 * `Unknown`; a copy of a field of the same Schema, or of a narrower one, is
 * still proved. A write inside an `Option`, which every step refuses, is not
 * refuted, and one under a nullable parent is, with a witness.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Opt, Transition, Verdict } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Fn from '@doeixd/metakit/fn'
import * as Prove from '@doeixd/metakit/prove'
import { proveTransition } from '../src/prove/transition.js'
import { under } from './support/witness.js'

const options = { timeoutMs: 8_000 }
const Max2 = Schema.String.check(Schema.isMaxLength(2))
const Min3 = Schema.String.check(Schema.isMinLength(3))

type Expect = 'refuted' | 'not proved' | 'proved'

/** Whether a step was taken and left a state `state` takes. */
const fits = <S>(state: Schema.Codec<S>, stepped: Result.Result<{ readonly state: S }, unknown>) =>
  Result.isSuccess(stepped) && Schema.is(state)(stepped.success.state)

/**
 * The check of `r := s` over a state holding both (`A` is a type both
 * Schemas' values have): proved, or not, and a refutation's witness replays.
 */
const copy =
  <A>(r: Schema.Codec<A>, s: Schema.Codec<A>) =>
  async (expected: Expect) => {
    const state = Schema.Struct({ r, s })
    const transition = Transition.make({
      state,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.r, state.s)],
    })
    const { verdict, replay } = await Effect.runPromise(proveTransition(state, transition, options))
    if (expected === 'proved') return expect(verdict._tag).toBe('True')
    expect(verdict._tag).not.toBe('True')
    if (expected === 'refuted') expect(verdict._tag).toBe('False')
    if (!Verdict.isFalse(verdict)) return
    expect(Option.isSome(verdict.witness)).toBe(true)
    // The state the solver's model replays on, which the witness names in part (it leaves out an absent key).
    const before = Option.getOrThrow(replay).before
    expect(Schema.is(state)(before)).toBe(true)
    if (Schema.is(state)(before)) {
      expect(fits(state, Transition.step(transition, before, {}))).toBe(false)
    }
  }

const cases: ReadonlyArray<readonly [string, (expected: Expect) => Promise<unknown>, Expect]> = [
  [
    'a minimum length',
    copy(Schema.Struct({ a: Min3 }), Schema.Struct({ a: Schema.String })),
    'refuted',
  ],
  [
    'a maximum length',
    copy(Schema.Struct({ a: Max2 }), Schema.Struct({ a: Schema.String })),
    'not proved',
  ],
  [
    'a pattern',
    copy(
      Schema.Struct({ a: Schema.String.check(Schema.isPattern(/^[a-z]+$/)) }),
      Schema.Struct({ a: Schema.String }),
    ),
    'not proved',
  ],
  [
    'no NUL',
    copy(Schema.Struct({ a: Text.schema }), Schema.Struct({ a: Schema.String })),
    'not proved',
  ],
  [
    'a wider maximum length',
    copy(
      Schema.Struct({ a: Max2 }),
      Schema.Struct({ a: Schema.String.check(Schema.isMaxLength(5)) }),
    ),
    'not proved',
  ],
  [
    'a nested struct',
    copy(
      Schema.Struct({ b: Schema.Struct({ a: Max2 }) }),
      Schema.Struct({ b: Schema.Struct({ a: Schema.String }) }),
    ),
    'not proved',
  ],
  [
    'an optional key',
    copy<{ readonly a?: string }>(
      Schema.Struct({ a: Schema.optionalKey(Max2) }),
      Schema.Struct({ a: Schema.optionalKey(Schema.String) }),
    ),
    'not proved',
  ],
  [
    'an optional field',
    copy<{ readonly a?: string | undefined }>(
      Schema.Struct({ a: Schema.optional(Max2) }),
      Schema.Struct({ a: Schema.optional(Schema.String) }),
    ),
    'not proved',
  ],
  [
    'a field that takes null',
    copy(
      Schema.Struct({ a: Schema.NullOr(Max2) }),
      Schema.Struct({ a: Schema.NullOr(Schema.String) }),
    ),
    'not proved',
  ],
  [
    'a struct that takes null',
    copy(
      Schema.NullOr(Schema.Struct({ a: Max2 })),
      Schema.NullOr(Schema.Struct({ a: Schema.String })),
    ),
    'not proved',
  ],
  [
    'a set of text literals',
    copy<{ readonly a: string }>(
      Schema.Struct({ a: Schema.Literals(['a', 'b']) }),
      Schema.Struct({ a: Schema.String }),
    ),
    'refuted',
  ],
  [
    'a set of mixed literals',
    copy<{ readonly a: number | string }>(
      Schema.Struct({ a: Schema.Union([Schema.Literal(1), Schema.Literal('a')]) }),
      Schema.Struct({ a: Schema.Int }),
    ),
    'refuted',
  ],
  [
    'an Option of a literal',
    copy<{ readonly a: Option.Option<number> }>(
      Schema.Struct({ a: Schema.Option(Schema.Literal(1)) }),
      Schema.Struct({ a: Schema.Option(Schema.Int) }),
    ),
    'refuted',
  ],
  [
    'null into a field that takes none',
    copy<{ readonly a: string | null }>(
      Schema.Struct({ a: Schema.String }),
      Schema.Struct({ a: Schema.NullOr(Schema.String) }),
    ),
    'refuted',
  ],
  [
    'a key left out into a field that takes null',
    copy<{ readonly a?: string | null }>(
      Schema.Struct({ a: Schema.NullOr(Schema.String) }),
      Schema.Struct({ a: Schema.optionalKey(Schema.String) }),
    ),
    'refuted',
  ],
  [
    'a null struct into one that takes none',
    copy<{ readonly b: { readonly a: string } | null }>(
      Schema.Struct({ b: Schema.Struct({ a: Schema.String }) }),
      Schema.Struct({ b: Schema.NullOr(Schema.Struct({ a: Schema.String })) }),
    ),
    'refuted',
  ],
  [
    'an Option into a field that stores none',
    copy<{ readonly a: number | Option.Option<number> }>(
      Schema.Struct({ a: Schema.Int }),
      Schema.Struct({ a: Schema.Option(Schema.Int) }),
    ),
    'not proved',
  ],
  [
    'a bound the rules read',
    copy(
      Schema.Struct({ a: Schema.Int.check(Schema.isGreaterThan(5)) }),
      Schema.Struct({ a: Schema.Int }),
    ),
    'refuted',
  ],
  ['the same Schema', copy(Schema.Struct({ a: Max2 }), Schema.Struct({ a: Max2 })), 'proved'],
  [
    'Schemas built apart',
    copy(
      Schema.Struct({ a: Schema.String.check(Schema.isMaxLength(2)) }),
      Schema.Struct({ a: Schema.String.check(Schema.isMaxLength(2)) }),
    ),
    'proved',
  ],
  [
    'a narrower length',
    copy(
      Schema.Struct({ a: Schema.String.check(Schema.isMaxLength(5)) }),
      Schema.Struct({ a: Max2 }),
    ),
    'proved',
  ],
]

describe('a struct copied whole', () => {
  it.each(cases)('%s', async (_, check, expected) => {
    await check(expected)
  })

  it('from the input is not proved', async () => {
    const state = Schema.Struct({ r: Schema.Struct({ a: Max2 }) })
    const transition = Transition.make({
      state,
      input: Schema.Struct({ s: Schema.Struct({ a: Schema.String }) }),
      apply: ({ state, input }) => [Transition.set(state.r, input.s)],
    })
    const verdict = await Effect.runPromise(Prove.transition(state, transition, options))
    expect(verdict._tag).not.toBe('True')
  })

  it('holding an Option is not proved into a field that stores none, even where it holds a value', async () => {
    type Held = { readonly a: number | Option.Option<number> }
    const r: Schema.Codec<Held> = Schema.Struct({ a: Schema.Int })
    const s: Schema.Codec<Held> = Schema.Struct({ a: Schema.Option(Schema.Int) })
    const state = Schema.Struct({ r, s })
    const transition = Transition.make({
      state,
      input: Schema.Struct({}),
      when: ({ state }) => Bool.not(Opt.isNone(state.s.a)),
      apply: ({ state }) => [Transition.set(state.r, state.s)],
    })
    const verdict = await Effect.runPromise(Prove.transition(state, transition, options))
    expect(verdict._tag).not.toBe('True')
  })
})

describe('a function returning a struct parameter', () => {
  const Plain = Schema.Struct({ a: Schema.String })

  it('is refuted where a field of the result asks a minimum length the parameter does not', async () => {
    const fn = Fn.make({ s: Plain }, ({ s }) => s).returns(Schema.Struct({ a: Min3 }))
    const verdict = await Effect.runPromise(Prove.fn(fn, options))
    expect(verdict._tag).toBe('False')
    if (!Verdict.isFalse(verdict)) return
    const params = under(Option.getOrThrow(verdict.witness), 'params')
    expect(Schema.is(fn.paramsSchema)(params)).toBe(true)
    if (Schema.is(fn.paramsSchema)(params))
      expect(Result.isFailure(Fn.runChecked(fn, params))).toBe(true)
  })

  it('is not proved where a field of the result asks a maximum length', async () => {
    const fn = Fn.make({ s: Plain }, ({ s }) => s).returns(Schema.Struct({ a: Max2 }))
    expect((await Effect.runPromise(Prove.fn(fn, options)))._tag).not.toBe('True')
  })

  it('is proved where the fields have the same checks', async () => {
    const fn = Fn.make(
      { s: Schema.Struct({ a: Schema.String.check(Schema.isMaxLength(2)) }) },
      ({ s }) => s,
    ).returns(Schema.Struct({ a: Schema.String.check(Schema.isMaxLength(2)) }))
    expect((await Effect.runPromise(Prove.fn(fn, options)))._tag).toBe('True')
  })
})

describe('a write the step refuses where a parent holds no value', () => {
  it('is not refuted inside an Option, where every step refuses it', async () => {
    const state = Schema.Struct({ opt: Schema.Option(Schema.Struct({ n: Schema.Int })) })
    for (const value of [5, 1.5]) {
      const transition = Transition.make({
        state,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.opt.n, value)],
      })
      expect((await Effect.runPromise(Prove.transition(state, transition, options)))._tag).toBe(
        'True',
      )
    }
  })

  it('is refuted under a parent that takes null, with a witness where the parent holds a value', async () => {
    const state = Schema.Struct({ a: Schema.NullOr(Schema.Struct({ b: Schema.Int })) })
    const transition = Transition.make({
      state,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a.b, 1.5)],
    })
    const verdict = await Effect.runPromise(Prove.transition(state, transition, options))
    expect(verdict._tag).toBe('False')
    if (!Verdict.isFalse(verdict)) return
    const before = under(Option.getOrThrow(verdict.witness), 'state')
    expect(Schema.is(state)(before)).toBe(true)
    if (Schema.is(state)(before)) {
      expect(fits(state, Transition.step(transition, before, {}))).toBe(false)
    }
  })
})
