/**
 * What `Prove.implements` says of a record a contract declares: nothing stores it, so it holds what
 * the terms give. A null for a key that may be left out is a null there, and an `Option` is its value;
 * "proved" would be wrong of either (#985 will have the step emit what the Schema holds).
 */
import { Expr, Rec, Transition } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const { Int, NullOr, Struct, UndefinedOr, optional, optionalKey } = Schema

const Key = Struct({ a: Int, b: optionalKey(Int) })
const Loose = Struct({ a: Int, b: optional(Int) })
const Nullable = Struct({ a: Int, b: optionalKey(NullOr(Int)) })
const Wide = Struct({ a: Int })
const Narrow = Struct({ a: Schema.Literal(1) })
const Plain = Struct({ a: Schema.Number, b: NullOr(Schema.Number) })
const Keyed = Struct({ a: Schema.Number, b: optionalKey(Schema.Number) })
const State = Struct({
  m: NullOr(Int),
  key: Key,
  o: Schema.Option(Int),
  r: Wide,
  rows: Schema.Array(Keyed),
  plain: Plain,
  yes: Schema.Boolean,
})
const starts = [
  {
    m: null,
    key: { a: 1 },
    o: Option.none(),
    r: { a: 2 },
    rows: [{ a: 1 }],
    plain: { a: 1, b: null },
    yes: true,
  },
  {
    m: 3,
    key: { a: 1, b: 2 },
    o: Option.some(1),
    r: { a: 1 },
    rows: [],
    plain: { a: 1, b: 2 },
    yes: false,
  },
] satisfies ReadonlyArray<typeof State.Type>

/** The fields a record declares, and the terms given for them, of no type: the types refuse most, and a transition read from text has none. */
type Given = (state: any) => object
const cases: ReadonlyArray<
  readonly [string, Schema.Struct.Fields, Given, 'True' | 'False' | 'Unknown']
> = [
  ['a literal given nothing for a key', { r: Key }, () => ({ r: { a: 1 } }), 'True'],
  ['a literal with a null for a key', { r: Key }, () => ({ r: { a: 1, b: null } }), 'False'],
  [
    'a list of such literals',
    { r: Schema.Array(Key) },
    () => ({ r: [{ a: 1, b: null }] }),
    'False',
  ],
  [
    'a literal with a null for an Option',
    { r: Struct({ b: Schema.Option(Int) }) },
    () => ({ r: { b: null } }),
    'False',
  ],
  ['a null for a key', { b: optionalKey(Int) }, () => ({ b: null }), 'False'],
  ['a record given nothing for a key', { r: Key }, () => ({ r: Rec.make(Key, { a: 1 }) }), 'False'],
  [
    'the same where the key may be undefined',
    { r: Loose },
    () => ({ r: Rec.make(Loose, { a: 1 }) }),
    'False',
  ],
  [
    'the same where the key takes a null',
    { r: Nullable },
    () => ({ r: Rec.make(Nullable, { a: 1 }) }),
    'True',
  ],
  ['a nullable read under a key', { b: optionalKey(Int) }, ({ m }) => ({ b: m }), 'False'],
  ['a nullable read under an undefined', { b: UndefinedOr(Int) }, ({ m }) => ({ b: m }), 'False'],
  [
    'a nullable read under a key that takes a null',
    { b: optionalKey(NullOr(Int)) },
    ({ m }) => ({ b: m }),
    'True',
  ],
  ['a nullable read under a null', { b: NullOr(Int) }, ({ m }) => ({ b: m }), 'True'],
  [
    'a read that is never null under a key',
    { b: optionalKey(Int) },
    ({ r }) => ({ b: r.a }),
    'True',
  ],
  ['an Option read', { b: Schema.Option(Int) }, ({ o }) => ({ b: o }), 'Unknown'],
  [
    'rows whose key may be left out',
    { rows: Schema.Array(Keyed) },
    ({ rows }) => ({ rows }),
    'Unknown',
  ],
  ['a record held as it is read', { plain: Plain }, ({ plain }) => ({ plain }), 'True'],
  [
    'a field of the state of the same name, of a wider Schema',
    { r: Narrow },
    ({ r, yes }) => ({ r: Expr.when(yes, { then: r, else: Rec.make(Narrow, { a: 1 }) }) }),
    'Unknown',
  ],
]

describe('a proof of a declared record', () => {
  it.each(cases)('%s', async (_, fields, given, verdict) => {
    const Told = Schema.TaggedStruct('Told', fields)
    const contract = Transition.contract({ state: State, input: Struct({}) }).emits(Told)
    const told = contract.implement({
      apply: () => [],
      emits: ({ state }: any) => [(Transition.emit as any)('Told', given(state))],
    } as any)
    const proof = await Effect.runPromise(Prove.implements(contract, told as any))
    expect(proof._tag).toBe(verdict)
    const fits = starts.map(state =>
      Schema.is(Told)(Result.getOrThrow(Transition.step(told as any, state, {})).emitted[0]),
    )
    // The step agrees with either word a proof may say.
    if (verdict !== 'Unknown') expect(fits.every(Boolean)).toBe(verdict === 'True')
  })
})
