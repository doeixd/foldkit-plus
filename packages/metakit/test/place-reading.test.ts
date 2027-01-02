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
import { storedOf } from '../src/openedFor.js'
import { isReading } from '../src/placeReading.js'
import { openedWhole } from '../src/termValue.js'
import { readBy, readWhole } from '../src/readBySchema.js'
import { completedBy } from '../src/literalWhole.js'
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
      if (!value.isRecord()) return whole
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

  it('refuses a list where a record is declared, also one that may leave out every field', () => {
    const loosely = Schema.Struct({ a: Schema.optionalKey(Int) })
    for (const list of [[], [{ a: 1 }]])
      expect(readWhole(loosely.ast, list)).toMatchObject({
        reason: 'unsupported',
        detail: 'it is a list, where its Schema declares a record',
      })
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

  it('reads an instance of a declared class as the record of its fields, and any other as it is held', () => {
    class Point extends Schema.Class<Point>('Point')({ x: Schema.Option(Int) }) {}
    const point = new Point({ x: Option.some(1) })
    expect(readWhole(Point.ast, point)).toStrictEqual({ x: 1 })
    expect(readWhole(Schema.Struct({ x: Schema.Unknown }).ast, { x: point })).toStrictEqual({
      x: point,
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
    [
      'any value, before a struct that loses a field',
      [A, Schema.Unknown],
      { a: 0, b: 1 },
      { a: 0, b: 1 },
    ],
    [
      'any value, before a member that loses a field a level below',
      [
        Schema.Struct({ in: Schema.Union([A, AB.check(Schema.makeFilter(({ b }) => b > 2))]) }),
        Schema.Struct({ in: Schema.Unknown }),
      ],
      { in: { a: 1, b: 2 } },
      { in: { a: 1, b: 2 } },
    ],
    [
      'an inner declaration with a rejected field cannot claim a full reading',
      [Schema.Struct({ in: Schema.Union([A, AB]) }), Schema.Struct({ in: Schema.Unknown })],
      { in: { a: 1, b: 'text' } },
      { in: { a: 1, b: 'text' } },
    ],
    ['a struct, before any value', [Loose.members[0], Schema.Unknown], {}, { a: null }],
  ])('reads by the alternative that describes all of a value: %s', (_, members, stored, want) => {
    expect(readWhole(Schema.Union(members).ast, stored)).toStrictEqual(want)
    expect(readWhole(Schema.Union([...members].reverse()).ast, stored)).toStrictEqual(want)
  })

  it.each<readonly [string, Schema.Top, unknown, string]>([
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
  it('reads a row given to it, or found by its place, as its list declares the row', () => {
    const Row = Schema.Struct({ id: Text, note: Schema.Option(Int), more: Schema.optionalKey(Int) })
    const Rows = Arr.keyed(Row, each => each.id)
    const stored = { id: 'a', note: Option.some(1), undeclared: 2 }
    const reading = readBy(Rows.ast, Keyed.make(Rows, [stored]))
    if (!isReading(reading)) throw new Error('the list is no reading')
    for (const row of [reading.element(stored), reading.row(0)])
      expect(openedWhole(row)).toStrictEqual({ id: 'a', note: 1, more: null })
  })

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

describe('one reading of a value decides everything about it', () => {
  const Pair = Schema.Union([
    Schema.Struct({ a: Schema.optionalKey(Int), in: Schema.Struct({ n: Int }) }),
    Schema.Struct({ b: Schema.optionalKey(Int), in: Schema.Struct({ n: Int }) }),
  ])
  const readers: ReadonlyArray<
    readonly [string, (ast: Schema.Top['ast'], stored: unknown) => unknown]
  > = [
    ['whole', readWhole],
    ['part by part', (ast, stored) => openedWhole(readBy(ast, stored))],
  ]

  it.each(readers)('an alternative is chosen without running a getter: %s', (_, read) => {
    let ran = 0
    const stored = {
      get a() {
        ran++
        return 1
      },
      in: { n: 1 },
    }
    expect(read(Pair.ast, stored)).toMatchObject({ reason: 'unsupported' })
    expect(ran).toBe(0)
  })

  it.each(readers)(
    'an alternative is chosen of what is read, not of a later answer: %s',
    (_, read) => {
      const Numbered = Schema.Union([
        Schema.Struct({ a: Schema.Literal(1), c: Schema.optionalKey(Int) }),
        Schema.Struct({ a: Schema.Literal(2), d: Schema.optionalKey(Int) }),
      ])
      let asked = 0
      // It holds 1 the first time it is asked, 2 the next, and 2 where it is read by its name.
      const stored = new Proxy(
        { a: 0 },
        {
          get: () => 2,
          getOwnPropertyDescriptor: (_, key) =>
            key === 'a'
              ? { configurable: true, enumerable: true, writable: true, value: ++asked }
              : undefined,
        },
      )
      expect(read(Numbered.ast, stored)).toStrictEqual({ a: 1, c: null })
      expect(asked).toBe(1)
    },
  )

  it('does not ask more for each way down to a part of nested alternatives', () => {
    let checks = 0
    const counted = Int.check(
      Schema.makeFilter(() => {
        checks++
        return true
      }),
    )
    const nest = (depth: number): Schema.Top => {
      if (depth === 0) return counted
      const x = nest(depth - 1)
      return Schema.Union([
        Schema.Struct({ x, a: Schema.optionalKey(Int) }),
        Schema.Struct({ x, a: Schema.optionalKey(Schema.Number) }),
      ])
    }
    const held = (depth: number): unknown => (depth === 0 ? 1 : { x: held(depth - 1), a: 1 })
    const cost = (depth: number): number => {
      checks = 0
      expect(readWhole(nest(depth).ast, held(depth))).toStrictEqual(held(depth))
      return checks
    }
    // Each alternative above a part checks what it holds once, so twice the depth is four times the
    // checks. Asked for each way down, it was 16 times and more.
    expect(cost(8)).toBeLessThanOrEqual(cost(4) * 4)
  })

  it('refuses a value that holds itself where an alternative is chosen', () => {
    const Loop: Schema.Codec<unknown> = Schema.suspend(() =>
      Schema.Union([
        Schema.Struct({ self: Loop, a: Int }),
        Schema.Struct({ self: Loop, a: Schema.Number }),
      ]),
    )
    const stored: Record<string, unknown> = { a: 1 }
    stored['self'] = stored
    expect(readWhole(Loop.ast, stored)).toMatchObject({ reason: 'unsupported' })
  })

  it.each(readers)('reads no instance of another class as the declared one: %s', (_, read) => {
    class Point extends Schema.Class<Point>('Point')({ x: Int }) {}
    class Other {
      readonly x = 1
    }
    for (const place of [Point, Schema.Union([Point, Schema.Struct({ y: Int })])]) {
      expect(read(place.ast, new Other())).toMatchObject({ reason: 'unsupported' })
      expect(read(place.ast, { x: 1 })).toMatchObject({ reason: 'unsupported' })
      expect(read(place.ast, new Point({ x: 1 }))).toStrictEqual({ x: 1 })
    }
    // Refused where it is met, and not when a part of it is asked for.
    expect(isReading(readBy(Point.ast, new Other()))).toBe(false)
  })

  const P = Schema.Struct({ a: Int })
  const more = { a: 1, note: 'not declared' }
  it.each<readonly [string, Schema.Top, unknown, unknown]>([
    ['at the top', P, { a: 1 }, more],
    ['in a field', Schema.Struct({ p: P }), { p: { a: 1 } }, { p: more }],
    ['in a list', Schema.Array(P), [{ a: 1 }], [more]],
    [
      'in an Option',
      Schema.Struct({ p: Schema.Option(P) }),
      { p: Option.some({ a: 1 }) },
      { p: Option.some(more) },
    ],
    [
      'in a set',
      Schema.Struct({ p: Sets.of(P) }),
      { p: new Set([{ a: 1 }]) },
      { p: new Set([more]) },
    ],
    [
      'in a HashSet',
      Schema.Struct({ p: Schema.HashSet(P) }),
      { p: HashSet.make({ a: 1 }) },
      { p: HashSet.make(more) },
    ],
    [
      'in a keyed list',
      Arr.keyed(P, p => p.a),
      Keyed.make(
        Arr.keyed(P, p => p.a),
        [{ a: 1 }],
      ),
      Keyed.make(
        Arr.keyed(P, p => p.a),
        [more],
      ),
    ],
    [
      'in one alternative',
      Schema.Struct({ p: Schema.Union([P, Schema.Struct({ b: Int })]) }),
      { p: { a: 1 } },
      { p: more },
    ],
  ])(
    'is not stored elsewhere with what its Schema does not declare: %s',
    (_, schema, plain, holding) => {
      expect(Option.getOrUndefined(storedOf(readBy(schema.ast, plain), schema.ast))).toBe(plain)
      expect(storedOf(readBy(schema.ast, holding), schema.ast)).toStrictEqual(Option.none())
    },
  )

  it('is not stored elsewhere with what the whole reading refuses, or was handed beside it', () => {
    const notes = Relation.make('notes', Schema.Struct({ n: Int }))
    const getter = Object.defineProperty({}, 'a', { enumerable: true, get: () => 1 })
    const hidden = Object.defineProperty({}, 'a', { value: 1, enumerable: false })
    const list = Schema.Array(Int)
    const held: ReadonlyArray<readonly [Schema.Top, unknown]> = [
      [P, Relation.withRows({ a: 1 }, notes, [{ n: 1 }])],
      [P, getter],
      [P, hidden],
      [Schema.Struct({ p: P }), { p: getter }],
      [list, Object.defineProperty([0], '0', { enumerable: true, get: () => 1 })],
    ]
    for (const [schema, stored] of held)
      expect(storedOf(readBy(schema.ast, stored), schema.ast)).toStrictEqual(Option.none())
  })

  it.each([[['u', 'p']], [['p', 'u']]])(
    'holds one value to the Schema of each place it is at, in any order: %s',
    order => {
      class Point extends Schema.Class<Point>('Point')({ x: Int }) {}
      const Two = Schema.Struct({
        u: Schema.Union([Schema.Unknown, Schema.Struct({ z: Int })]),
        p: Schema.Union([Point, Schema.Struct({ y: Int })]),
      })
      const point = new Point({ x: 1 })
      const reading = readBy(Two.ast, { u: point, p: point })
      const read = new Map(
        order.map(name => [name, isReading(reading) && openedWhole(reading.field(name))]),
      )
      expect(read.get('p')).toStrictEqual({ x: 1 })
      expect(read.get('u')).toBe(point)
    },
  )

  it('finds a field by the name the whole reading gives it', () => {
    const dictionary = Schema.Record(Text, Int).ast
    const field = (stored: unknown, name: string) => {
      const reading = readBy(dictionary, stored)
      return isReading(reading) ? reading.field(name) : reading
    }
    expect(readWhole(dictionary, { ['\ud800']: 1 })).toStrictEqual({ ['\ufffd']: 1 })
    expect(field({ ['\ud800']: 1 }, '\ufffd')).toBe(1)
    expect(field({ ['\ufffd']: 1 }, '\ufffd')).toBe(1)
    const declared = readBy(Schema.Struct({ '\ud800': Int }).ast, { '\ud800': 1 })
    expect(isReading(declared) && declared.field('\ufffd')).toBe(1)
    const both = { ['\ud800']: 1, ['\ufffd']: 2 }
    expect(readWhole(dictionary, both)).toMatchObject({ reason: 'unsupported' })
    expect(field(both, '\ufffd')).toMatchObject({ reason: 'unsupported' })
    expect(field(JSON.parse('{"__proto__":1}'), '__proto__')).toBe(1)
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
    const refusal = readWhole(Schema.Array(Int).ast, new Map())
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
      '{ a? } as {"a":null}, and { b? } as {"b":null}; write all of the one it is',
    ],
    [
      'a field left out, where any value may be meant',
      Schema.Union([Schema.Struct({ a: Schema.optionalKey(Int), b: Int }), Schema.Unknown]),
      { b: 1 },
      '{ a?, b } as {"b":1,"a":null}, and any value as {"b":1}',
    ],
    [
      'two alternatives the program has names for',
      Schema.Union([
        Schema.Struct({ a: Schema.optionalKey(Int) }).annotate({ identifier: 'Draft' }),
        Schema.Struct({ b: Schema.optionalKey(Int) }).annotate({ title: 'a sent letter' }),
      ]),
      {},
      'Draft as {"a":null}, and a sent letter as {"b":null}',
    ],
    [
      'a list that a set of its items and any value take, out of order',
      Schema.Union([Schema.Unknown, Sets.of(Int)]),
      [2, 1],
      'any value as [2,1], and a list as [1,2]',
    ],
    ['no alternative', Loose, { z: 1 }, 'no alternative of the union takes it'],
  ] as const)('is refused by name: %s', (_, schema, literal, detail) => {
    expect(completedBy(schema.ast, literal)).toMatchObject({
      reason: 'unsupported',
      detail: expect.stringContaining(detail),
    })
  })
})
