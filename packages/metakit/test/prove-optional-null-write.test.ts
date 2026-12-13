/**
 * Null written onto an optional key leaves the key out only where the state
 * does not hold it (`writeAt`); onto a held key the null stays, and a Schema
 * that takes no null refuses it. `Prove.transition` and `Abstract.checkTransition`
 * answer `True` only where every such write lands on an absent key.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Opt, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import * as Machine from '@doeixd/metakit/machine'
import * as Prove from '@doeixd/metakit/prove'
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

/** That `Prove.transition` refutes `transition` with a witness whose step the Schema refuses. */
const refutedWithReplay = async <S extends Schema.Top, I extends Schema.Top>(
  schema: S,
  transition: Transition.Transition<S['Type'], I['Type']>,
  inputSchema: I,
) => {
  const verdict = await Effect.runPromise(Prove.transition(schema, transition))
  expect(verdict._tag).toBe('False')
  const witness = Verdict.isFalse(verdict) ? Option.getOrUndefined(verdict.witness) : undefined
  expect(witness).toBeDefined()
  const before = admitted(schema, under(witness ?? {}, 'state'))
  const input = admitted(inputSchema, under(witness ?? {}, 'input'))
  const stepped = Transition.step(transition, before, input)
  expect(refusedInvalid(stepped)).toBe(true)
  return { before, input }
}

describe('null written onto an optional key', () => {
  // The step checks the state it leaves (W12 item 66): `{ o: null }` is no value of the Schema.
  it('the reference refuses a null written onto a held key and leaves an absent one out', () => {
    expect(refusedInvalid(Transition.step(Copy, { o: 5 }, { x: null }))).toBe(true)
    expect(Transition.run(Copy, {}, { x: null })).toEqual(Result.succeed({}))
  })

  it('Prove.transition refutes it onto a held key, with a witness that replays', async () => {
    const { before, input } = await refutedWithReplay(State, Copy, Input)
    expect(before).toEqual({ o: expect.any(Number) })
    expect(input).toEqual({ x: null })
  }, 30_000)

  it('Abstract.checkTransition does not answer True', () => {
    expect(Abstract.checkTransition(State, Copy)._tag).not.toBe('True')
  })

  it('Prove.machine refutes the step', async () => {
    const proof = await Effect.runPromise(
      Prove.machine(Machine.make({ state: State, transitions: { copy: Copy } })),
    )
    expect(proof.entries.map(entry => [entry.tag, entry.status])).toEqual([['copy', 'refuted']])
  }, 30_000)

  it('Prove.transition proves it where the key also takes null', async () => {
    const Nullable = Schema.Struct({ o: Schema.optionalKey(Schema.NullOr(Positive)) })
    const copy = Transition.make({
      state: Nullable,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.o, input.x)],
    })
    expect((await Effect.runPromise(Prove.transition(Nullable, copy)))._tag).toBe('True')
  }, 30_000)

  it.each([
    ['the key is absent', 'absent'],
    ['the written value is not null', 'valued'],
  ] as const)(
    'Prove.transition proves it under a guard that %s',
    async (_, guard) => {
      const guarded = Transition.make({
        state: State,
        input: Input,
        when: ({ state, input }) =>
          guard === 'absent' ? Opt.isNone(state.o) : Bool.not(Opt.isNone(input.x)),
        apply: ({ state, input }) => [Transition.set(state.o, input.x)],
      })
      expect((await Effect.runPromise(Prove.transition(State, guarded)))._tag).toBe('True')
    },
    30_000,
  )

  const writeNull = (when: 'absent' | 'held' | 'either') =>
    Transition.make({
      state: State,
      input: Schema.Struct({}),
      when: ({ state }) =>
        ({ absent: Opt.isNone(state.o), held: Bool.not(Opt.isNone(state.o)), either: true })[when],
      apply: ({ state }) => [Transition.set(state.o, null)],
    })

  it('a literal null is proved where the key is absent, and refuted where it is held', async () => {
    expect(Abstract.checkTransition(State, writeNull('absent'))._tag).toBe('True')
    expect((await Effect.runPromise(Prove.transition(State, writeNull('absent'))))._tag).toBe(
      'True',
    )
    expect(Abstract.checkTransition(State, writeNull('held'))._tag).toBe('False')
    // Where either may be, the checker leaves it to the solver, whose witness holds the key.
    expect(Abstract.checkTransition(State, writeNull('either'))._tag).toBe('Unknown')
    const verdict = await Effect.runPromise(Prove.transition(State, writeNull('either')))
    const witness = Verdict.isFalse(verdict) ? Option.getOrUndefined(verdict.witness) : undefined
    const before = admitted(State, under(witness ?? {}, 'state'))
    expect(refusedInvalid(Transition.step(writeNull('either'), before, {}))).toBe(true)
  }, 30_000)

  it('Prove.transition refutes it onto a key that reads null but holds undefined (Schema.optional)', async () => {
    const Undefinable = Schema.Struct({ o: Schema.optional(Positive) })
    const copy = Transition.make({
      state: Undefinable,
      input: Input,
      when: ({ state }) => Opt.isNone(state.o),
      apply: ({ state, input }) => [Transition.set(state.o, input.x)],
    })
    expect(refusedInvalid(Transition.step(copy, { o: undefined }, { x: null }))).toBe(true)
    const { before } = await refutedWithReplay(Undefinable, copy, Input)
    expect(before).toEqual({ o: undefined })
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
    const { before } = await refutedWithReplay(Nested, copy, TextInput)
    expect(before).toEqual({ p: { o: expect.any(String) } })
  }, 30_000)

  it('Prove.transition refutes it onto an optional key under an optional one', async () => {
    const Nested = Schema.Struct({
      p: Schema.optionalKey(Schema.Struct({ o: Schema.optionalKey(Positive) })),
    })
    const copy = Transition.make({
      state: Nested,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.p.o, input.x)],
    })
    const { before } = await refutedWithReplay(Nested, copy, Input)
    expect(before).toEqual({ p: { o: expect.any(Number) } })
  }, 30_000)
})
