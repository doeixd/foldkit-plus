/**
 * The form a record's value is held in is chosen by its key: by every index
 * signature the key falls under and by the field of that name, together, as
 * the Schema checks it (`declaredAt`). A key under none is stored as written.
 * Two that hold a value in different forms are refused where the plan is made.
 *
 * Mutations: `pnpm mutate packages/metakit/test/hold-by-key.mutations.ts`.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Machine from '@doeixd/metakit/machine'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import { observedPlanOf } from '../src/transitionObservePlan.js'
import { printableHoldPlan } from '../src/passes/held.js'
import { describeHoldPlan } from '../src/writeHolds.js'
import { hydrateHoldPlan } from '../src/writeHoldsCodec.js'
import { writePlanOf } from '../src/writeHoldsOf.js'
import { NothingStood } from '../src/placeBefore.js'

const under = <const P extends string, V extends Schema.Top>(prefix: P, value: V) =>
  Schema.Record(Schema.TemplateLiteral([prefix, Schema.String]), value)
const endingIn = <const P extends string, V extends Schema.Top>(suffix: P, value: V) =>
  Schema.Record(Schema.TemplateLiteral([Schema.String, suffix]), value)

const IntOption = Schema.Option(Schema.Int)
const Held = Schema.StructWithRest(Schema.Struct({ o_named: Schema.optionalKey(IntOption) }), [
  under('o_', IntOption),
  under('n_', Schema.NullOr(Schema.Int)),
  under('s_', Sets.of(Schema.Int)),
])

/** What a write of `value` at `target` of `schema` stores. */
const stored = (schema: Schema.Top, target: ReadonlyArray<string>, value: unknown): unknown =>
  Option.match(writePlanOf(schema.ast, target), {
    onNone: () => value,
    onSome: ({ writeHolds }) => writeHolds.hold(value, NothingStood),
  })

describe('a record whose keys choose the form', () => {
  it.each([
    ['an Option', 'o_a', 1, Option.some(1)],
    ['a none', 'o_a', null, Option.none()],
    ['a null', 'n_a', null, null],
    ['a value beside null', 'n_a', 1, 1],
    ['a set', 's_a', [2, 2], new Set([2])],
    ['a null under no signature', 'other', null, null],
    ['a value under no signature', 'other', 1, 1],
  ])('holds %s, alone and in a record written whole', (_, key, written, held) => {
    expect(stored(Held, [key], written)).toStrictEqual(held)
    expect(stored(Held, [], { [key]: written })).toStrictEqual({ [key]: held })
  })

  it('normalizes numeric declarations to their own text keys', () => {
    const schema = Schema.StructWithRest(Schema.Struct({ 0: IntOption }), [
      Schema.Record(Schema.String, Schema.Unknown),
    ])
    expect(stored(schema, ['0'], 1)).toStrictEqual(Option.some(1))
    expect(stored(schema, [], { 0: 1 })).toStrictEqual({ 0: Option.some(1) })
  })

  it('chooses the signature of the tagged member for both kinds of write', () => {
    const schema = Schema.Union([
      Schema.StructWithRest(Schema.TaggedStruct('A', {}), [under('v_', IntOption)]),
      Schema.StructWithRest(Schema.TaggedStruct('B', {}), [under('v_', Sets.of(Schema.Int))]),
    ])
    expect(stored(schema, [], { _tag: 'A', v_x: 1 })).toStrictEqual({
      _tag: 'A',
      v_x: Option.some(1),
    })
    expect(stored(schema, [], { _tag: 'B', v_x: [2] })).toStrictEqual({
      _tag: 'B',
      v_x: new Set([2]),
    })
  })

  it('retains a common rest through an untagged union', () => {
    const schema = Schema.Union([
      Schema.StructWithRest(Schema.Struct({ a: Schema.Int }), [under('v_', IntOption)]),
      Schema.StructWithRest(Schema.Struct({ b: Schema.String }), [under('v_', IntOption)]),
    ])
    expect(stored(schema, ['v_x'], 1)).toStrictEqual(Option.some(1))
    expect(stored(schema, [], { a: 2, v_x: null })).toStrictEqual({ a: 2, v_x: Option.none() })
  })

  it('steps to a value of its Schema', () => {
    const State = Schema.Struct({ held: Held })
    const Put = Transition.make({
      state: State,
      input: State,
      apply: ({ state, input }) => [Transition.set(state.held, input.held)],
    })
    const given = { held: { o_a: Option.none(), n_a: null, s_a: new Set([1]) } }
    const { state } = Result.getOrThrow(Transition.step(Put, { held: {} }, given))
    expect(state).toStrictEqual(given)
    expect(() => Compile.transition(Put)).toThrow(LowerUnsupportedError)
    const print = (schema: Schema.Top) =>
      printableHoldPlan(
        Option.getOrThrow(writePlanOf(schema.ast, [])).plan,
        reason => {
          throw new Error(reason)
        },
        [schema.ast],
      )
    expect(() => print(Held)).toThrow(
      'cannot resolve "o_named" through overlapping field and record declarations',
    )
    const signatures = Schema.StructWithRest(Schema.Struct({}), Held.records)
    expect(() => print(signatures)).toThrow('keys choose')
  })

  it('is read back from the plan as data only where the Schema says which key is which', () => {
    const plan = describeHoldPlan(Option.getOrThrow(writePlanOf(Held.ast, [])).plan)
    expect(plan).toMatchObject({
      inner: { rest: [{ keys: 'o_${string}' }, { keys: 's_${string}' }] },
    })
    const live = Option.getOrThrow(writePlanOf(Held.ast, [])).plan
    expect(hydrateHoldPlan(plan, new Map(), live)).toStrictEqual(Option.some(live))
    expect(hydrateHoldPlan(plan, new Map())).toStrictEqual(Option.none())
  })
})

describe('an observed write of such a record', () => {
  const State = Schema.Struct({ held: Held, n: Schema.Int })
  const count = () =>
    Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
  const before = { held: { o_a: Option.some(1), n_a: null, s_a: new Set([1]) }, n: 0 }
  const json = { held: { o_a: { _tag: 'Some', value: 1 }, n_a: null, s_a: [1] }, n: 0 }
  const writes = [{ kind: 'path', path: ['n'], value: 1 }] as const

  it('is replayed where the Schema is', () => {
    expect(Machine.applyObserved(json, writes, { schema: State })).toStrictEqual({
      ...before,
      n: 1,
    })
    expect(Machine.make({ state: State, transitions: { Count: count() } }).stateSchema).toBe(State)
  })

  it('is refused by name on a page that holds the plan as data', () => {
    expect(() => observedPlanOf(State)).toThrow('o_${string}')
  })
})

describe('a key two declarations hold', () => {
  const field = <F extends Schema.Struct.Fields, V extends Schema.Top>(fields: F, value: V) =>
    Schema.StructWithRest(Schema.Struct(fields), [Schema.Record(Schema.String, value)])

  it.each([
    ['the field, where the signature takes any value', field({ a: IntOption }, Schema.Unknown), 1],
    ['the signature, where the field takes any value', field({ a: Schema.Unknown }, IntOption), 1],
    ['both, where they agree', field({ a: IntOption }, IntOption), 1],
  ])('is held as %s says', (_, schema, written) => {
    expect(stored(schema, ['a'], written)).toStrictEqual(Option.some(written))
    expect(stored(schema, [], { a: null })).toStrictEqual({ a: Option.none() })
  })

  it('leaves out a key its field may leave out', () => {
    const schema = field({ a: Schema.optionalKey(Schema.Int) }, Schema.Int)
    expect(stored(schema, [], { a: null, b: 1 })).toStrictEqual({ b: 1 })
  })

  it('stores the form of absence both admit', () => {
    const schema = field({ a: Schema.NullishOr(Schema.Int) }, Schema.UndefinedOr(Schema.Int))
    expect(stored(schema, [], { a: null })).toStrictEqual({ a: undefined })
  })

  it.each([
    ['a field and a signature', field({ a: IntOption }, Sets.of(Schema.Int))],
    ['two forms of absence', field({ a: IntOption }, Schema.UndefinedOr(Schema.Int))],
    [
      'two signatures',
      Schema.StructWithRest(Schema.Struct({}), [
        under('o_', IntOption),
        endingIn('_s', Sets.of(Schema.Int)),
      ]),
    ],
    [
      'one signature inside another',
      Schema.StructWithRest(Schema.Struct({}), [
        under('o', IntOption),
        under('o_', Sets.of(Schema.Int)),
      ]),
    ],
  ])('refuses %s of different forms when the plan is made', (_, schema) => {
    expect(() => writePlanOf(schema.ast, [])).toThrow('in different forms')
  })

  it.each([
    ['start', under('o_', IntOption), under('s_', Sets.of(Schema.Int)), 'o_a', 's_a'],
    ['end', endingIn('_o', IntOption), endingIn('_s', Sets.of(Schema.Int)), 'a_o', 'a_s'],
  ])('takes two signatures whose keys %s apart', (_, one, other, option, set) => {
    const schema = Schema.StructWithRest(Schema.Struct({}), [one, other])
    expect(stored(schema, [], { [option]: 1, [set]: [1] })).toStrictEqual({
      [option]: Option.some(1),
      [set]: new Set([1]),
    })
  })
})
