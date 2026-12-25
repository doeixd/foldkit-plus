/**
 * Whether a transition declares supplied values, asked by every host that has
 * none to give. "No" is certain, or it is not said: a host that hears it runs
 * the step with nothing.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Language from '@doeixd/metakit/language'
import * as Machine from '@doeixd/metakit/machine'
import * as Temporal from '@doeixd/metakit/temporal'

const State = Schema.Struct({ n: Schema.Int })
const Input = Schema.Struct({})
const plain = Transition.make({
  state: State,
  input: Input,
  apply: ({ state }) => [Transition.set(state.n, 1)],
})
const stamped = Transition.make({
  state: State,
  input: Input,
  supplied: { now: Schema.Int },
  apply: ({ state, supplied }) => [Transition.set(state.n, supplied.now)],
})
/** `transition` as the arm of a machine. */
const armOf = <Input, Supplied>(
  transition: Transition.Transition<{ readonly n: number }, Input, never, Supplied>,
) => Machine.make({ state: State, transitions: { Set: transition } }).transitions.Set
/** `plain` with its supplied Schema another. */
const supplying = (schema: Schema.Codec<unknown, unknown, unknown, unknown>) =>
  Transition.assemble({
    ...plain,
    // cast: a Schema of values `plain` never reads is what is asked about
    suppliedSchema: Option.some(schema as Schema.Codec<{}, unknown, unknown, unknown>),
  })

describe('a transition declares supplied values', () => {
  it('and only then can what it is supplied with be narrowed', async () => {
    const Now = Schema.Struct({
      now: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
    })
    const loaded = Result.getOrThrow(
      Interpreter.load(
        structuredClone(
          await Effect.runPromise(
            Artifact.encodeLoadable(stamped, { profile: Language.safeIntK3 }),
          ),
        ),
        [],
      ),
    )
    expect(Option.isNone(loaded.suppliedSchema)).toBe(true)
    for (const transition of [stamped, loaded, supplying(Now)]) {
      // cast: the supplied values of a loaded definition have no type
      const arm = armOf(transition as typeof stamped)
      expect(Temporal.narrow(arm, { supplied: Now }).arm).toBe(arm)
    }
    expect(Option.isNone(loaded.inputSchema)).toBe(true)
    // cast: the input of a loaded definition has no type
    const arm = armOf(loaded as typeof stamped)
    expect(Temporal.narrow(arm, { input: Input }).arm).toBe(arm)
    const bare = Transition.assemble({ ...plain, inputSchema: Option.none() })
    expect(() => Temporal.narrow(armOf(bare), { input: Input })).toThrow('declares no input')
    expect(() => Temporal.narrow(armOf(plain), { supplied: Schema.Struct({}) })).toThrow(
      'declares no supplied values',
    )
  })

  it.each<readonly [string, Schema.Codec<unknown, unknown, unknown, unknown>]>([
    ['a struct with a field', Schema.Struct({ now: Schema.Int })],
    [
      'an annotated struct, which has no `fields`',
      Schema.Struct({ now: Schema.Int }).annotate({ title: 'Clock' }),
    ],
    ['a struct with an optional field', Schema.Struct({ now: Schema.optionalKey(Schema.Int) })],
    ['a struct with a symbol key', Schema.Struct({ [Symbol.for('now')]: Schema.Int })],
    ['a record', Schema.Record(Schema.String, Schema.Int)],
    [
      'an empty struct with a check',
      Schema.Struct({}).check(Schema.makeFilter(value => 'now' in value)),
    ],
    ['a suspended struct', Schema.suspend(() => Schema.Struct({ now: Schema.Int }))],
    ['a union', Schema.Union([Schema.Struct({ now: Schema.Int }), Schema.Struct({})])],
    ['a declaration', Schema.Option(Schema.Int)],
    ['a value of no struct', Schema.Int],
    ['anything', Schema.Unknown],
  ])('where its Schema is %s', (_, schema) => {
    expect(Transition.declaresSupplied(supplying(schema))).toBe(true)
  })

  it('and none where it has no Schema, or a struct that asks for nothing', () => {
    expect([
      Transition.declaresSupplied(plain),
      Transition.declaresSupplied(Transition.assemble({ ...plain, suppliedSchema: Option.none() })),
      Transition.declaresSupplied(supplying(Schema.Struct({}).annotate({ title: 'Nothing' }))),
    ]).toEqual([false, false, false])
  })

  it('where a definition loaded without its Schemas recorded them, as its step asks', async () => {
    const loaded = async <S, I, Sup>(step: Transition.Transition<S, I, never, Sup>) =>
      Result.getOrThrow(
        Interpreter.load(
          await Effect.runPromise(Artifact.encodeLoadable(step, { profile: Language.safeIntK3 })),
          [],
        ),
      )
    const [without, withNow] = [await loaded(plain), await loaded(stamped)]
    expect(Option.isNone(withNow.suppliedSchema)).toBe(true)
    expect([Transition.declaresSupplied(without), Transition.declaresSupplied(withNow)]).toEqual([
      false,
      true,
    ])
    expect(Result.isSuccess(Transition.step(without, { n: 0 }, {}))).toBe(true)
    // @ts-expect-error a step that needs supplied values is given none
    expect(Result.isSuccess(Transition.step(withNow, { n: 0 }, {}, {}))).toBe(false)
  })
})
