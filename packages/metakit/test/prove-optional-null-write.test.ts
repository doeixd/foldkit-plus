/**
 * Row 288: a null written onto a place whose Schema holds any absence stores
 * that absence, whatever the state held: onto an optional key it leaves the
 * key out, held or not, and keeps an absence held. It is refused only where
 * the place holds no absence, and the step refuses that as `Invalid` (row
 * 289), which `Prove.transition` replays as a counterexample. The step, the
 * compiled step, `absenceOf`'s `nullWrite`, `Abstract.checkTransition` and
 * `Prove.transition` give one answer.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Opt, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Compile from '@doeixd/metakit/compile'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
import { nullWriteOf } from '../src/mayHold.js'
import { refusedInvalid } from './support/refusedInvalid.js'
import { under } from './support/witness.js'

const Positive = Schema.Int.check(Schema.isGreaterThan(0))
const Input = Schema.Struct({ x: Schema.NullOr(Positive) })

const State = Schema.Struct({ o: Schema.optionalKey(Positive) })
const Copy = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [Transition.set(state.o, input.x)],
})

/** `value`, which `schema` must admit: a witness is a value of the Schemas it is drawn from. */
const admitted = <S extends Schema.Top>(schema: S, value: unknown): S['Type'] => {
  if (!Schema.is(schema)(value)) throw new Error(`the witness ${JSON.stringify(value)} is refused`)
  return value
}

const proved = async <S extends Schema.Top, I>(
  schema: S,
  transition: Transition.Transition<S['Type'], I>,
): Promise<string> => (await Effect.runPromise(Prove.transition(schema, transition)))._tag

describe('null written onto an optional key', () => {
  it('the reference leaves the key out, held or not', () => {
    expect(Transition.run(Copy, { o: 5 }, { x: null })).toEqual(Result.succeed({}))
    expect(Transition.run(Copy, {}, { x: null })).toEqual(Result.succeed({}))
    expect(Compile.transition(Copy)({ o: 5 }, { x: null })).toMatchObject({ ok: true, state: {} })
  })

  it('Prove.transition, Abstract.checkTransition and Prove.machine prove it', async () => {
    expect(await proved(State, Copy)).toBe('True')
    expect(Abstract.checkTransition(State, Copy)._tag).toBe('True')
    const proof = await Effect.runPromise(
      Prove.machine(Machine.make({ state: State, transitions: { copy: Copy } })),
    )
    expect(proof.entries.map(entry => [entry.tag, entry.status])).toEqual([['copy', 'proved']])
  }, 30_000)

  it('proves that clearing a held key leaves it absent', async () => {
    // A postcondition also asks the solver to check the write, even when the
    // abstract checker can already show that the result fits the Schema.
    const clear = Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) => Opt.isSome(state.o),
      apply: ({ state }) => [Transition.set(state.o, null)],
      ensures: ({ next }) => Opt.isNone(next.o),
    })
    expect(Transition.run(clear, { o: 5 }, {})).toStrictEqual(Result.succeed({}))
    expect(await proved(State, clear)).toBe('True')
  }, 30_000)

  it('Prove.transition proves it where the key also takes null', async () => {
    const Nullable = Schema.Struct({ o: Schema.optionalKey(Schema.NullOr(Positive)) })
    const copy = Transition.make({
      state: Nullable,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.o, input.x)],
    })
    expect(await proved(Nullable, copy)).toBe('True')
  }, 30_000)

  const writeNull = (when: 'absent' | 'held' | 'either') =>
    Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) =>
        ({ absent: Opt.isNone(state.o), held: Bool.not(Opt.isNone(state.o)), either: true })[when],
      apply: ({ state }) => [Transition.set(state.o, null)],
    })

  it.each(['absent', 'held', 'either'] as const)(
    'a literal null is proved where the key is %s',
    async when => {
      expect(Abstract.checkTransition(State, writeNull(when))._tag).toBe('True')
      expect(await proved(State, writeNull(when))).toBe('True')
    },
    30_000,
  )

  it('keeps an undefined held, and leaves out a value held (Schema.optional)', async () => {
    const Undefinable = Schema.Struct({ o: Schema.optional(Positive) })
    const copy = Transition.make({
      state: Undefinable,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.o, input.x)],
    })
    expect(Transition.run(copy, { o: undefined }, { x: null })).toEqual(
      Result.succeed({ o: undefined }),
    )
    expect(Transition.run(copy, { o: 3 }, { x: null })).toEqual(Result.succeed({}))
    expect(await proved(Undefinable, copy)).toBe('True')
    expect(Abstract.checkTransition(Undefinable, copy)._tag).toBe('True')
  }, 30_000)

  // Text has no rule, so only the fit of the write itself can refuse the null.
  it('Prove.transition refutes it onto a required key under an optional one', async () => {
    const Nested = Schema.Struct({ p: Schema.optionalKey(Schema.Struct({ o: Schema.String })) })
    const TextInput = Schema.Struct({ x: Schema.NullOr(Schema.String) })
    const copy = Transition.make({
      state: Nested,
      input: TextInput,
      apply: ({ state, input }) => [Transition.set(state.p.o, input.x)],
    })
    const verdict = await Effect.runPromise(Prove.transition(Nested, copy))
    expect(verdict._tag).toBe('False')
    const witness = Verdict.isFalse(verdict) ? Option.getOrUndefined(verdict.witness) : undefined
    const before = admitted(Nested, under(witness ?? {}, 'state'))
    const input = admitted(TextInput, under(witness ?? {}, 'input'))
    expect(before).toEqual({ p: { o: expect.any(String) } })
    // The step refuses the null at its write, as `Invalid`: the witness replays.
    expect(refusedInvalid(Transition.step(copy, before, input))).toBe(true)
  }, 30_000)

  it('Prove.transition proves it onto an optional key under an optional one', async () => {
    const Nested = Schema.Struct({
      p: Schema.optionalKey(Schema.Struct({ o: Schema.optionalKey(Positive) })),
    })
    const copy = Transition.make({
      state: Nested,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.p.o, input.x)],
    })
    expect(Transition.run(copy, { p: { o: 3 } }, { x: null })).toEqual(Result.succeed({ p: {} }))
    expect(await proved(Nested, copy)).toBe('True')
  }, 30_000)
})

describe('the four readers of a null onto optional(Option(Int)) holding a value', () => {
  const Field = Schema.optional(Schema.Option(Schema.Int))
  const OptState = Schema.Struct({ o: Field })
  const Clear = Transition.make({
    state: OptState,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.o, null)],
  })

  it('the table, the step, the checker and the prover agree', async () => {
    expect(nullWriteOf(Field.ast)).toBe('fits')
    expect(Transition.run(Clear, { o: Option.some(5) }, {})).toEqual(
      Result.succeed({ o: Option.none() }),
    )
    expect(Abstract.checkTransition(OptState, Clear)._tag).toBe('True')
    expect(await proved(OptState, Clear)).toBe('True')
  }, 30_000)
})
