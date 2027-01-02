/** An ordinary emit gives logical values even when the contract being proved declares a destination. */
import { Expr, Rec, Transition } from '@doeixd/metakit'
import { covers } from '@doeixd/metakit/abstract'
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
  readonly [
    name: string,
    fields: Schema.Struct.Fields,
    given: Given,
    logical: 'True' | 'False' | 'Unknown',
    placed?: 'Unknown' | 'refuses first',
  ]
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
    'Unknown',
  ],
  ['a record held as it is read', { plain: Plain }, ({ plain }) => ({ plain }), 'True'],
  [
    'a field of the state with an undeclared key',
    { key: Wide },
    ({ key, yes }) => ({ key: Expr.when(yes, { then: key, else: Rec.make(Wide, { a: 1 }) }) }),
    'Unknown',
    'Unknown',
  ],
  [
    'a field of the state of the same name, of a wider Schema',
    { r: Narrow },
    ({ r, yes }) => ({ r: Expr.when(yes, { then: r, else: Rec.make(Narrow, { a: 1 }) }) }),
    'Unknown',
    'refuses first',
  ],
]

it('a successful placement can still hold an undeclared Option', async () => {
  const state = Struct({ r: Struct({ a: Schema.Option(Int) }), yes: Schema.Boolean })
  const payload = Struct({ a: Schema.Unknown })
  const Told = Schema.TaggedStruct('Told', { r: payload })
  const contract = Transition.contract({ state, input: Struct({}) }).emits(Told)
  const step = contract.implement({
    apply: () => [],
    emits: ({ state: s }) => [
      Transition.emit('Told', {
        r: Expr.when(s.yes, { then: s.r, else: Rec.make(payload, { a: 1 }) }),
      }),
    ],
  })
  const before = { r: { a: Option.some(1) }, yes: true }
  expect(covers(state)(before)).toBe(true)
  const [record] = Result.getOrThrow(Transition.step(step, before, {})).emitted
  expect(record).toEqual(Told.make({ r: before.r }))
  expect(covers(Told)(record)).toBe(false)
  const proof = await Effect.runPromise(Prove.implements(contract, step))
  expect(proof._tag).toBe('Unknown')
})

describe('ordinary and placed records checked against the same declaration', () => {
  for (const [name, fields, given, verdict, placed] of cases)
    it(name, async () => {
      const Told = Schema.TaggedStruct('Told', fields)
      const base = Transition.contract({ state: State, input: Struct({}) })
      const contract = base.emits(Told)
      const body = {
        apply: () => [],
        emits: ({ state }: any) => [(Transition.emit as any)('Told', given(state))],
      }
      const told = base.implement(body)
      // @ts-expect-error The ordinary record is deliberately unchecked against the destination.
      const proof = await Effect.runPromise(Prove.implements(contract, told))
      expect(proof._tag).toBe(verdict)
      const fits = starts.map(state =>
        Schema.is(Told)(Result.getOrThrow(Transition.step(told, state, {})).emitted[0]),
      )
      // A proof covers successful emissions. The wider input may refuse at placement.
      const declared = contract.implement(body)
      const checked = await Effect.runPromise(Prove.implements(contract, declared))
      expect(checked._tag).toBe(placed === 'Unknown' ? 'Unknown' : 'True')
      for (const [index, state] of starts.entries()) {
        const step = Transition.step(declared, state, {})
        if (placed === 'refuses first' && index === 0) {
          expect(step).toMatchObject({
            _tag: 'Failure',
            failure: { why: { _tag: 'Evaluation', refusal: { at: 'emit', reason: 'ill-typed' } } },
          })
          expect(fits[index]).toBe(false)
        } else {
          expect(Schema.is(Told)(Result.getOrThrow(step).emitted[0])).toBe(true)
        }
      }
      if (verdict !== 'Unknown') expect(fits.every(Boolean)).toBe(verdict === 'True')
    })
})
