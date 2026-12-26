/**
 * What a place holds, read to every depth (row 296, the design note's
 * decisions 1 and 2), against the independent oracle, which knows no guide and
 * no Schema: `test/support/logicalOracle.ts`. The reading of a value answers
 * part by part what the whole read gives, and a literal is completed by the
 * Schema it stands beside (row 323 B). No reader asks these yet.
 *
 * Mutations: `pnpm mutate packages/metakit/test/place-reading.mutations.ts`.
 */
import { DateTime, HashSet, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Node, Sets } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Relation from '@doeixd/metakit/relation'
import {
  completedBy,
  isReading,
  openedWhole,
  readBy,
  readWhole,
  storedOf,
} from '../src/placeReading.js'
import { placed, recordMade } from '../src/placeMake.js'
import { expectedLogical, isLogicalValue, oracleEqual, Place } from './support/logicalOracle.js'

const { Int, String: Text } = Schema
const scalar = Place.scalar()
const field = (place: Place) => ({ place })
const loose = (place: Place) => ({ place, optional: true })

const Rec = Schema.Struct({
  tags: Sets.of(Text),
  a: Schema.Option(Int),
  c: Schema.optionalKey(Int),
  d: Schema.NullOr(Int),
  e: Schema.UndefinedOr(Int),
})
const RecPlace = Place.struct({
  tags: field(Place.set(Place.text())),
  a: field(Place.option(scalar)),
  c: loose(scalar),
  d: field(scalar),
  e: loose(scalar),
})
const rec = { tags: new Set(['b', 'a']), a: Option.some(1), d: null, e: undefined }

const Row = Schema.Struct({ id: Text, note: Schema.Option(Int), c: Schema.optionalKey(Int) })
const RowPlace = Place.struct({
  id: field(Place.text()),
  note: field(Place.option(scalar)),
  c: loose(scalar),
})
const Rows = Arr.keyed(Row, row => row.id)
const rows = [
  { id: 'x', note: Option.some(1) },
  { id: 'y', note: Option.none<number>() },
]

const has =
  (...keys: ReadonlyArray<string>) =>
  (value: unknown): boolean =>
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).every(key => keys.includes(key))
const Loose = Schema.Union([
  Schema.Struct({ a: Schema.optionalKey(Int) }),
  Schema.Struct({ b: Schema.optionalKey(Int) }),
])
const LoosePlace = Place.union([
  { admits: has('a'), place: Place.struct({ a: loose(scalar) }) },
  { admits: has('b'), place: Place.struct({ b: loose(scalar) }) },
])

interface Tree {
  readonly n: typeof Rec.fields.a.Type
  readonly kids: ReadonlyArray<Tree>
}
const Tree: Schema.Codec<Tree> = Schema.suspend(() =>
  Schema.Struct({ n: Schema.Option(Int), kids: Schema.Array(Tree) }),
)
const leafPlace = Place.struct({
  n: field(Place.option(scalar)),
  kids: field(Place.array(scalar)),
})
const treePlace = Place.struct({
  n: field(Place.option(scalar)),
  kids: field(Place.array(leafPlace)),
})

const cases: ReadonlyArray<readonly [string, Schema.Top, unknown, Place]> = [
  ['a scalar', Int, 1, scalar],
  ['text with half a character', Text, 'a\ud800', Place.text()],
  ['a record of each form of nothing', Rec, rec, RecPlace],
  ['an Option of a record', Schema.Option(Rec), Option.some(rec), Place.option(RecPlace)],
  ['a none', Schema.Option(Rec), Option.none(), Place.option(RecPlace)],
  [
    'an Option in an Option',
    Schema.Option(Schema.Option(Int)),
    Option.some(Option.some(1)),
    Place.option(Place.option(scalar)),
  ],
  ['a list of records', Schema.Array(Rec), [rec, rec], Place.array(RecPlace)],
  ['a keyed list', Rows, Keyed.make(Rows, rows), Place.keyed(RowPlace)],
  [
    'a set of lists, converted before it is ordered',
    Sets.of(Schema.Array(Text)),
    new Set([['b'], ['a\ud800'], ['a\ufffd']]),
    Place.set(Place.array(Place.text())),
  ],
  [
    'a set Effect declares, in a record',
    Schema.Struct({ s: Schema.HashSet(Int) }),
    { s: HashSet.make(2, 1) },
    Place.struct({ s: field(Place.set(scalar)) }),
  ],
  [
    'a dictionary',
    Schema.Record(Text, Schema.NullOr(Int)),
    { x: null, y: 1 },
    Place.record(scalar),
  ],
  ['a dictionary of records', Schema.Record(Text, Row), { x: rows[0] }, Place.record(RowPlace)],
  ['one alternative of a union', Loose, { b: 1 }, LoosePlace],
  ['a value two alternatives read apart', Loose, {}, LoosePlace],
  [
    'a record in the shape of a Some',
    Schema.Struct({ _tag: Schema.Literal('Some'), value: Int }),
    { _tag: 'Some', value: 1 },
    Place.struct({ _tag: field(Place.literal('Some')), value: field(scalar) }),
  ],
  [
    'a time',
    Schema.Struct({ at: Schema.DateTimeUtc }),
    { at: DateTime.makeUnsafe(0) },
    Place.struct({ at: field(scalar) }),
  ],
  [
    'a record that holds itself in its Schema',
    Tree,
    { n: Option.some(1), kids: [{ n: Option.none(), kids: [] }] },
    treePlace,
  ],
]

/** `value` opened one part at a time, by nothing but what a reading answers. */
const byParts = (value: unknown): unknown => {
  if (!isReading(value)) return value
  return Option.match(value.list(), {
    onSome: list => Array.from({ length: list.length }, (_, at) => byParts(value.row(at))),
    onNone: () => {
      const whole = value.whole()
      return typeof whole !== 'object' || whole === null || Node.isRefusal(whole)
        ? whole
        : Object.fromEntries(Object.keys(whole).map(name => [name, byParts(value.field(name))]))
    },
  })
}

describe('a place read whole', () => {
  it.each(cases)('is what the oracle says: %s', (_, schema, stored, place) => {
    const want = expectedLogical(stored, place)
    for (const got of [
      readWhole(schema.ast, stored),
      openedWhole(readBy(schema.ast, stored)),
      byParts(readBy(schema.ast, stored)),
    ]) {
      if (!want.ok) expect(got).toMatchObject({ reason: 'unsupported' })
      else {
        expect(isLogicalValue(got)).toBe(true)
        expect(oracleEqual(got, want.value)).toBe(true)
      }
    }
  })

  it('gives a record its declared fields only', () => {
    const schema = Schema.Struct({ a: Int, in: Schema.Struct({ b: Int }) })
    // What it holds beside them is not read, so it may be anything.
    const stored = { a: 1, more: new Map(), in: { b: 1, more: 2 } }
    expect(readWhole(schema.ast, stored)).toStrictEqual({ a: 1, in: { b: 1 } })
    const reading = readBy(schema.ast, stored)
    expect(isReading(reading) && reading.field('more')).toBe(null)
  })

  it('reads the rows a relation gave a record, which its Schema does not declare', () => {
    const notes = Relation.make('notes', Schema.Struct({ n: Schema.Option(Int) }))
    const given = Relation.withRows({ a: 1 }, notes, [{ n: Option.some(1) }])
    const read = readWhole(Schema.Struct({ a: Int, c: Schema.optionalKey(Int) }).ast, given)
    const [slot] = Object.getOwnPropertySymbols(given)
    expect(read).toStrictEqual({ a: 1, c: null, [slot!]: { rows: [{ n: 1 }], whole: true } })
  })

  it('keeps the keys an index signature takes, and no other', () => {
    const keys = Schema.TemplateLiteral(['n_', Text])
    const schema = Schema.StructWithRest(Schema.Struct({ a: Schema.optionalKey(Int) }), [
      Schema.Record(keys, Schema.Option(Int)),
    ])
    expect(readWhole(schema.ast, { n_x: Option.some(1), other: 2 })).toStrictEqual({
      n_x: 1,
      a: null,
    })
  })

  it('reads each part of a tuple by its own place, counted from the end after a variable part', () => {
    const none = Option.none()
    const schema = Schema.TupleWithRest(Schema.Tuple([Schema.Option(Int)]), [
      Schema.Struct({ a: Schema.optionalKey(Int) }),
      Schema.Struct({ b: Schema.optionalKey(Int) }),
    ])
    expect(readWhole(schema.ast, [none, {}, {}, {}])).toStrictEqual([
      null,
      { a: null },
      { a: null },
      { b: null },
    ])
  })

  it('reads an instance of a declared class as the record of its fields, and no other instance', () => {
    class Point extends Schema.Class<Point>('Point')({ x: Schema.Option(Int) }) {}
    const point = new Point({ x: Option.some(1) })
    expect(readWhole(Point.ast, point)).toStrictEqual({ x: 1 })
    expect(readWhole(Schema.Struct({ x: Schema.Unknown }).ast, { x: point })).toMatchObject({
      reason: 'unsupported',
    })
  })

  const A = Schema.Struct({ a: Int })
  const AB = Schema.Struct({ a: Int, b: Int })
  const IntOrOption = Schema.Union([
    Schema.Option(Schema.Boolean),
    Schema.Record(Text, Text),
    Schema.Literal('a'),
  ])

  it.each<readonly [string, ReadonlyArray<Schema.Top>, unknown, unknown]>([
    [
      'a set, before a dictionary',
      [Sets.of(Loose.members[0]), Schema.Record(Text, Int)],
      new Set([{}]),
      [{ a: null }],
    ],
    ['the struct with every field', [A, AB], { a: 1, b: 2 }, { a: 1, b: 2 }],
    [
      'the struct with every field of a record inside',
      [Schema.Struct({ in: A }), Schema.Struct({ in: AB })],
      { in: { a: 1, b: 2 } },
      { in: { a: 1, b: 2 } },
    ],
    [
      'the struct with every field of a row',
      [Schema.Array(A), Schema.Array(AB)],
      [{ a: 1, b: 2 }],
      [{ a: 1, b: 2 }],
    ],
    [
      'a list of sets, before one of dictionaries',
      [Schema.Array(Schema.Record(Text, Int)), Schema.Array(Sets.of(Int))],
      [new Set([2, 1])],
      [[1, 2]],
    ],
    [
      'the inner alternative that takes a field',
      [
        Schema.Struct({ in: Schema.Union([AB, Schema.Struct({ a: Text, b: Text })]) }),
        Schema.Struct({ in: A, more: Schema.optionalKey(Int) }),
      ],
      { in: { a: 1, b: 2 } },
      { in: { a: 1, b: 2 } },
    ],
    ['a struct, before any value', [Loose.members[0], Schema.Unknown], {}, { a: null }],
  ])('reads by the alternative that describes all of a value: %s', (_, members, stored, want) => {
    expect(readWhole(Schema.Union(members).ast, stored)).toStrictEqual(want)
    expect(readWhole(Schema.Union([...members].reverse()).ast, stored)).toStrictEqual(want)
  })

  it.each<readonly [string, Schema.Top, unknown, string]>([
    [
      'a value no alternative describes, that any value takes too',
      Schema.Union([A, Schema.Unknown]),
      { a: 0, b: 1 },
      'read it apart',
    ],
    [
      'a value that only an inner alternative with a filter it fails would describe',
      Schema.Union([
        Schema.Struct({ in: Schema.Union([A, AB.check(Schema.makeFilter(({ b }) => b > 2))]) }),
        Schema.Struct({ in: Schema.Unknown }),
      ]),
      { in: { a: 1, b: 2 } },
      'read it apart',
    ],
    [
      'a record where the Schema mixes Option with a dictionary',
      Schema.Record(Text, IntOrOption),
      { x: { y: 'z' } },
      'mixing Option',
    ],
  ])('refuses by name: %s', (_, schema, stored, detail) => {
    const refusal = { reason: 'unsupported', detail: expect.stringContaining(detail) }
    expect(readWhole(schema.ast, stored)).toMatchObject(refusal)
    expect(openedWhole(readBy(schema.ast, stored))).toMatchObject(refusal)
  })

  it('reads a scalar where the Schema mixes Option with a dictionary', () => {
    expect(readWhole(Schema.Record(Text, IntOrOption).ast, { x: 'a' })).toStrictEqual({ x: 'a' })
  })

  it('gives the stored value itself where nothing is converted', () => {
    const schema = Schema.Struct({ a: Int, list: Schema.Array(Schema.Struct({ b: Text })) })
    const stored = { a: 1, list: [{ b: 'x' }] }
    expect(readWhole(schema.ast, stored)).toBe(stored)
  })
})

describe('a reading', () => {
  it('converts a row when the row is read, and none to say how many there are', () => {
    let read = 0
    const note = Option.some(1)
    const row = (id: string) =>
      new Proxy(
        { id, note },
        {
          getOwnPropertyDescriptor(owner, key) {
            read++
            return Reflect.getOwnPropertyDescriptor(owner, key)
          },
        },
      )
    const reading = readBy(Schema.Array(Row).ast, [row('x'), row('y')])
    if (!isReading(reading)) throw new Error('no reading')
    expect(Option.map(reading.list(), list => list.length)).toStrictEqual(Option.some(2))
    const second = reading.row(1)
    expect(read).toBe(0)
    expect(openedWhole(second)).toStrictEqual({ id: 'y', note: 1, c: null })
  })

  it('is stored as the value it was made from, at a place of its own Schema alone', () => {
    const State = Schema.Struct({ rows: Schema.Array(Row), other: Schema.Array(Rec) })
    const held = { rows, other: [] }
    const all = readBy(State.fields.rows.ast, held.rows)
    expect(storedOf(all, State.fields.rows.ast)).toStrictEqual(Option.some(rows))
    const first = isReading(all) ? all.row(0) : all
    expect(Option.getOrUndefined(storedOf(first, Row.ast))).toBe(rows[0])
    expect(storedOf(first, Rec.ast)).toStrictEqual(Option.none())
    expect(storedOf({ ...rows[0] }, Row.ast)).toStrictEqual(Option.none())
  })
})

describe('what a term builds', () => {
  const fields = Object.keys(Rec.fields).map(name => ({ name, set: name === 'tags' }))
  const built = (tags: unknown, a: unknown) => recordMade(fields, [tags, a, undefined, null, null])

  it('is what a read of the place it is stored at gives', () => {
    const want = expectedLogical(rec, RecPlace)
    expect(want.ok && oracleEqual(built(['b', 'a', 'a'], 1), want.value)).toBe(true)
    expect(built(['b', 'a', 'a'], 1)).toStrictEqual(readWhole(Rec.ast, rec))
    expect(built(['b', 'a'], 1)).toStrictEqual(
      completedBy(Rec.ast, { tags: ['a', 'b'], a: 1, d: null }),
    )
  })

  it('is refused where a value given it is', () => {
    const refusal = readWhole(Schema.Unknown.ast, new Map())
    expect(Node.isRefusal(refusal)).toBe(true)
    expect(built(['a'], refusal)).toBe(refusal)
  })

  it('keeps a list built for a list as it is', () => {
    const list = ['b', 'a', 'a']
    expect(placed(list, false, 'arr.append')).toBe(list)
    expect(placed(list, true, 'arr.append')).toStrictEqual(['a', 'b'])
  })
})

describe('a literal beside a place', () => {
  const Q = Schema.Struct({ a: Int, c: Schema.optionalKey(Int) })
  const Tagged = Schema.Union([
    Schema.TaggedStruct('A', { x: Schema.optionalKey(Int) }),
    Schema.TaggedStruct('B', { y: Schema.NullOr(Int) }),
  ])

  it.each([
    ['a field that may be missing', Q, { a: 1 }, { a: 1, c: null }],
    ['a whole one', Q, { a: 1, c: 2 }, { a: 1, c: 2 }],
    ['one in a list', Schema.Array(Q), [{ a: 1 }], [{ a: 1, c: null }]],
    ['one in a keyed list', Arr.keyed(Q, q => q.a), [{ a: 1 }], [{ a: 1, c: null }]],
    ['one in a set', Schema.HashSet(Q), [{ a: 1 }], [{ a: 1, c: null }]],
    ['a set, in any order', Sets.of(Text), ['b', 'a', 'b'], ['a', 'b']],
    ['a list, in its own order', Schema.Array(Text), ['b', 'a', 'b'], ['b', 'a', 'b']],
    ['one in an Option', Schema.Option(Q), { a: 1 }, { a: 1, c: null }],
    ['an Option field', Row, { id: 'x' }, { id: 'x', note: null, c: null }],
    ['the alternative its tag names', Tagged, { _tag: 'B' }, { _tag: 'B', y: null }],
    [
      'the one alternative it completes',
      Schema.Union([Q, Row]),
      { id: 'x' },
      { id: 'x', note: null, c: null },
    ],
    [
      'the one alternative its fields fit',
      Schema.Union([
        Schema.Struct({ a: Sets.of(Schema.Boolean), b: Schema.Boolean }),
        Schema.Record(Text, Schema.Record(Text, Text)),
      ]),
      { a: [], b: false },
      { a: [], b: false },
    ],
    [
      'the alternative with a list, beside one with a dictionary',
      Schema.Union([
        Schema.Struct({ in: Schema.Record(Text, Int) }),
        Schema.Struct({ in: Schema.Array(Int), more: Schema.optionalKey(Int) }),
      ]),
      { in: [1] },
      { in: [1], more: null },
    ],
    [
      'a list that any value and a set of other items take',
      Schema.Union([Schema.Unknown, Sets.of(Int)]),
      ['b', 'a'],
      ['b', 'a'],
    ],
    [
      'a list that only places of any value take',
      Schema.Union([Schema.Unknown, Schema.Unknown]),
      ['b', 'a'],
      ['b', 'a'],
    ],
    ['a dictionary, as written', Schema.Record(Text, Schema.NullOr(Int)), {}, {}],
    ['a record in a dictionary', Schema.Record(Text, Q), { k: { a: 1 } }, { k: { a: 1, c: null } }],
    ['a place of any value, as written', Schema.Unknown, { a: 1 }, { a: 1 }],
    ['nothing', Schema.NullOr(Q), null, null],
  ] as const)('is completed: %s', (_, schema, literal, want) => {
    expect(completedBy(schema.ast, literal)).toStrictEqual(want)
  })

  it.each([
    ['a field that may not hold nothing', Q, { c: 1 }, 'leaves out "a"'],
    ['a list for a dictionary', Schema.Record(Text, Int), [1], 'it is a list'],
    ['a field it does not declare', Q, { a: 1, z: 1 }, 'has "z"'],
    ['a tag no alternative has', Tagged, { _tag: 'C' }, 'no alternative has the "_tag" "C"'],
    [
      'two alternatives, completed apart',
      Loose,
      {},
      'one as {"a":null} and one as {"b":null}: write all of the one it is',
    ],
    [
      'a field left out, where any value may be meant',
      Schema.Union([Schema.Struct({ a: Schema.optionalKey(Int), b: Int }), Schema.Unknown]),
      { b: 1 },
      'one as {"b":1,"a":null} and one as {"b":1}',
    ],
    [
      'a list that a set of its items and any value take, out of order',
      Schema.Union([Schema.Unknown, Sets.of(Int)]),
      [2, 1],
      'one as [2,1] and one as [1,2]',
    ],
    ['no alternative', Loose, { z: 1 }, 'no alternative of the union takes it'],
  ] as const)('is refused by name: %s', (_, schema, literal, detail) => {
    expect(completedBy(schema.ast, literal)).toMatchObject({
      reason: 'unsupported',
      detail: expect.stringContaining(detail),
    })
  })
})
