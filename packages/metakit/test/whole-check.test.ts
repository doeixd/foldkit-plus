/**
 * The whole-check oracle of W12 item 66 (a): one type-side parse read
 * through its `Cause`, then decoded form under the interpretation Effect
 * accepted. The cases are the row 225 A review's (`oracle.ts`, `more.ts`,
 * `failures.ts`, `containers.ts`) and the fifth review's `forms.ts` and
 * `sync.ts`.
 */
import { Effect, HashMap, Option, Redacted, Result, Schema, SchemaIssue } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Sets } from '@doeixd/metakit'
import { isPlainObject } from '@doeixd/metakit/build'
import * as Keyed from '@doeixd/metakit/keyed'
import { Segment } from '../src/storedPath.js'
import { wholeCheck, WholeFailure } from '../src/wholeCheck.js'
import { unwalkable } from '../src/wholeCheckWalkable.js'

const failureOf = (schema: Schema.Top, value: unknown): Option.Option<WholeFailure> => {
  const checked = wholeCheck(schema.ast, value)
  return Result.isFailure(checked) ? Option.some(checked.failure) : Option.none()
}

const invalidAt = (
  schema: Schema.Top,
  value: unknown,
): ReadonlyArray<Segment> | 'passed' | 'unavailable' =>
  Option.match(failureOf(schema, value), {
    onNone: () => 'passed' as const,
    onSome: failure => (failure._tag === 'Invalid' ? failure.at : ('unavailable' as const)),
  })

const field = (name: string | symbol) => Segment.Field({ name })

/** Suspends for `slow`, completes for any other number. */
const lateFor = (slow: number) =>
  Schema.declareConstructor<number>()(
    [],
    () => (input, ast, options) =>
      typeof input !== 'number'
        ? Effect.fail(new SchemaIssue.InvalidType(ast, Option.some(input), options))
        : input === slow
          ? Effect.as(Effect.sleep(1), input)
          : Effect.succeed(input),
  )

const Int = Schema.Int
const Positive = Int.check(Schema.isGreaterThan(0))

class PositiveBox extends Schema.Class<PositiveBox>('PositiveBox')({ n: Positive }) {}

const oneOfChild = Schema.Union(
  [Schema.Struct({ x: Int }), Schema.Struct({ x: Int, y: Schema.optionalKey(Positive) })],
  { mode: 'oneOf' },
)
class Box extends Schema.Class<Box>('Box')({ child: oneOfChild }) {}

describe('a Schema.Class owes its instance test and its field struct', () => {
  it('refuses an instance built with checks off as { n: -1 }, which Effect alone accepts', () => {
    const bad = new PositiveBox({ n: -1 }, { disableChecks: true })
    expect(Schema.is(Schema.toType(PositiveBox))(bad)).toBe(true)
    expect(invalidAt(PositiveBox, bad)).toEqual([field('n')])
    expect(invalidAt(PositiveBox, new PositiveBox({ n: 1 }))).toBe('passed')
  })

  it('refuses a Box whose constructor projected its oneOf child into a value both members match', () => {
    const box = new Box({ child: { x: 1, y: 0 } })
    expect(Schema.is(Schema.toType(Box))(box)).toBe(true)
    expect(invalidAt(Box, box)).toEqual([field('child')])
  })

  // Row 240: a copy holds only plain data and rebuilt instances, so what decoded form still finds
  // is a class instance's fields, wherever it sits.
  it('refuses a failing instance under a union by the member the parse accepted, at its field', () => {
    const Either = Schema.Union([PositiveBox, Schema.Struct({ n: Int })])
    const bad = new PositiveBox({ n: -1 }, { disableChecks: true })
    expect(invalidAt(Either, bad)).toEqual([field('n')])
  })

  it('refuses a failing instance in a keyed row at the row by its key', () => {
    const Rows = Arr.keyed(Schema.Struct({ id: Schema.String, box: PositiveBox }), each => each.id)
    const rows = Keyed.make(Rows, [
      { id: 'a', box: new PositiveBox({ n: -1 }, { disableChecks: true }) },
    ])
    expect(invalidAt(Rows, rows)).toEqual([Segment.Key({ key: 'a' }), field('box'), field('n')])
  })

  it('refuses a failing instance a Redacted hides', () => {
    const Hidden = Schema.Redacted(PositiveBox)
    expect(
      invalidAt(Hidden, Redacted.make(new PositiveBox({ n: -1 }, { disableChecks: true }))),
    ).toEqual([field('n')])
  })

  it('refuses a plain look-alike by the instance test, at its place', () => {
    expect(invalidAt(PositiveBox, { n: 1 })).toEqual([])
  })

  it('refuses a hidden nested field of an instance (forms.ts)', () => {
    class C extends Schema.Class<C>('C')({ child: Schema.Struct({ x: Int }) }) {}
    const other = new C({ child: { x: 1 } })
    Object.defineProperty(other.child, 'x', { enumerable: false })
    expect(Schema.is(C)(other)).toBe(true)
    expect(invalidAt(C, other)).toEqual([field('child'), field('x')])
  })
})

describe('decoded form, under the member Effect accepted', () => {
  const hidden = Object.defineProperty({}, 'n', { value: 1 })

  it('never lets Unknown rescue a hidden field the struct member accepted', () => {
    const union = Schema.Union([Schema.Struct({ n: Int }), Schema.Unknown])
    expect(Schema.is(union)(hidden)).toBe(true)
    expect(invalidAt(union, hidden)).toEqual([field('n')])
  })

  it('owes a plain object at Struct({}), which Effect accepts any non-nullish value at', () => {
    const empty = Schema.Struct({})
    for (const value of ['str', [], 1, new Date()]) {
      expect(isPlainObject(value)).toBe(false)
      expect(Schema.is(empty)(value)).toBe(true)
      expect(invalidAt(empty, value)).toEqual([])
    }
    for (const proto of [null, Object.prototype]) {
      const value = Object.setPrototypeOf([], proto)
      expect(isPlainObject(value)).toBe(false)
      expect(Option.getOrThrow(failureOf(empty, value))).toEqual(
        WholeFailure.Unreadable({ at: [], kind: 'an array of a class of its own' }),
      )
    }
    for (const value of [{}, Object.create(null)]) {
      expect(isPlainObject(value)).toBe(true)
      expect(invalidAt(empty, value)).toBe('passed')
    }
  })

  it('refuses a set element with a hidden field', () => {
    const set = Sets.of(Schema.Struct({ x: Int }))
    const element = Object.defineProperty({}, 'x', { value: 1 })
    expect(Schema.is(set)(new Set([element]))).toBe(true)
    expect(invalidAt(set, new Set([element]))).toEqual([Segment.Index({ index: 0 }), field('x')])
  })

  it.each([
    [
      'ReadonlyMap',
      Schema.ReadonlyMap,
      (entries: ReadonlyArray<readonly [unknown, unknown]>) => new Map(entries),
    ],
  ] as const)(
    'refuses a %s entry whose key or value has a hidden field, at its key',
    (_name, make, build) => {
      const Point = Schema.Struct({ x: Int })
      const hidden = Object.defineProperty({}, 'x', { value: 1 })
      const byValue = make(Schema.String, Point)
      expect(Schema.is(byValue)(build([['a', hidden]]))).toBe(true)
      expect(
        invalidAt(
          byValue,
          build([
            ['a', { x: 1 }],
            ['b', hidden],
          ]),
        ),
      ).toEqual([Segment.Key({ key: 'b' }), field('x')])
      expect(invalidAt(byValue, build([['a', { x: 1 }]]))).toBe('passed')
      const byKey = make(Point, Schema.String)
      expect(invalidAt(byKey, build([[hidden, 'v']]))).toEqual([
        Segment.Key({ key: hidden }),
        field('x'),
      ])
    },
  )

  it('places a map value the parse refuses at the map', () => {
    expect(
      invalidAt(Schema.Struct({ m: Schema.ReadonlyMap(Schema.String, Int) }), {
        m: new Map([['a', 1.5]]),
      }),
    ).toEqual([field('m')])
  })

  it('walks every role of a record key: a declared field and the index signature it matches', () => {
    const overlap = Schema.StructWithRest(Schema.Struct({ fixed: Int }), [
      Schema.Record(Schema.String, Positive),
    ])
    expect(invalidAt(overlap, { fixed: 0 })).toEqual([field('fixed')])
    const record = Schema.StructWithRest(
      Schema.Struct({ fixed: Schema.Struct({ x: Int, y: Int }) }),
      [Schema.Record(Schema.String, Schema.Struct({ x: Int }))],
    )
    expect(invalidAt(record, { fixed: { x: 1, y: 2 }, other: { x: 3 } })).toBe('passed')
    const hiddenRow = Object.defineProperty({}, 'x', { value: 2 })
    expect(invalidAt(record, { fixed: { x: 1, y: 2 }, other: hiddenRow })).toEqual([
      Segment.Key({ key: 'other' }),
      field('x'),
    ])
  })

  it('refuses a hidden dynamic key Effect does not enumerate', () => {
    const record = Schema.Record(Schema.String, Int)
    const hiddenKey = Object.defineProperty({}, 'x', { value: false })
    expect(Schema.is(record)(hiddenKey)).toBe(true)
    expect(invalidAt(record, hiddenKey)).toEqual([Segment.Key({ key: 'x' })])
  })

  it('owes a dense array: a hole fails at its position', () => {
    const list = Schema.Array(Schema.Unknown)
    expect(invalidAt(list, new Array(1))).toEqual([Segment.Index({ index: 0 })])
  })

  it('refuses a partial keyed list, never throwing', () => {
    const List = Arr.keyed(Schema.Struct({ id: Int }), row => row.id)
    const partial = Keyed.partial(List, [{ id: 3 }])
    expect(invalidAt(Schema.Struct({ rows: List }), { rows: partial })).toEqual([field('rows')])
  })

  it('refuses a keyed row with a hidden field at its key, not its position', () => {
    const List = Arr.keyed(Schema.Struct({ id: Int, qty: Int }), row => row.id)
    const hiddenQty = Object.defineProperty({ id: 99, qty: 1 }, 'qty', { enumerable: false })
    const rows = Keyed.make(List, [{ id: 1, qty: 1 }, hiddenQty])
    expect(Schema.is(List)(rows)).toBe(true)
    expect(invalidAt(Schema.Struct({ rows: List }), { rows })).toEqual([
      field('rows'),
      Segment.Key({ key: 99 }),
      field('qty'),
    ])
  })

  it('accepts what Effect accepts in decoded form', () => {
    const exact = Schema.Struct({ x: Schema.optionalKey(Int), o: Schema.Option(Int) })
    expect(invalidAt(exact, { o: Option.none() })).toBe('passed')
    expect(invalidAt(exact, { x: 1, o: Option.some(2) })).toBe('passed')
  })

  it('walks a keyed list held in a keyed row by its type side, not its declared encoding', () => {
    const Parts = Arr.keyed(Schema.Struct({ pid: Schema.String }), each => each.pid)
    const Rows = Arr.keyed(
      Schema.Struct({ id: Schema.String, parts: Schema.NullOr(Parts) }),
      each => each.id,
    )
    const parts = Keyed.make(Parts, [{ pid: 'x' }])
    const value = { rows: Keyed.make(Rows, [{ id: 'a', parts }]) }
    expect(invalidAt(Schema.Struct({ rows: Rows }), value)).toBe('passed')
  })
})

describe('one parse, read through its Cause', () => {
  it('gives the verdict Schema.is gives, and one issue, for a filter that reads options.errors', () => {
    const picky = Int.check(Schema.makeFilter((_n, _ast, options) => options.errors === 'first'))
    const pair = Schema.Struct({ first: picky, second: Schema.String })
    for (const value of [
      { first: 1, second: 'ok' },
      { first: 1, second: 2 },
    ]) {
      const at = invalidAt(pair, value)
      expect(at === 'passed').toBe(Schema.is(pair)(value))
      expect(at).toEqual([field('first')])
    }
  })

  it('refuses a suspension as Unavailable, in either of two fields', () => {
    const Nested = Schema.Struct({ a: lateFor(1), b: lateFor(1) })
    expect(invalidAt(Nested, { a: 0, b: 1 })).toBe('unavailable')
    expect(invalidAt(Nested, { a: 1, b: 0 })).toBe('unavailable')
    expect(invalidAt(Nested, { a: 0, b: 0 })).toBe('passed')
  })

  it('never tries the next union member after a member that suspends (sync.ts)', () => {
    let later = 0
    const fallback = Schema.Number.check(
      Schema.makeFilter(() => {
        later++
        return true
      }),
    )
    expect(invalidAt(Schema.Union([lateFor(1), fallback]), 1)).toBe('unavailable')
    expect(later).toBe(0)
  })

  it('refuses a value a filter throws on as Unreadable, naming what it threw, not Unavailable (row 246)', () => {
    const Throws = Int.check(
      Schema.makeFilter(() => {
        throw new Error('filter')
      }),
    )
    expect(wholeCheck(Schema.Struct({ n: Throws }).ast, { n: 1 })).toEqual(
      Result.fail(
        WholeFailure.Unreadable({ at: [], kind: 'a value whose check threw (Error: filter)' }),
      ),
    )
  })

  it('refuses a getter at its place without running it (row 233)', () => {
    let ran = 0
    const value = {
      get n(): number {
        ran++
        return 1
      },
    }
    expect(invalidAt(Schema.Struct({ n: Int }), value)).toEqual([Segment.Field({ name: 'n' })])
    // Under a field read as anything, too: a state holds data.
    expect(invalidAt(Schema.Struct({ u: Schema.Unknown }), { u: value })).toEqual([
      Segment.Field({ name: 'u' }),
      Segment.Key({ key: 'n' }),
    ])
    expect(ran).toBe(0)
  })
})

describe('an issue path, as a stored path', () => {
  const Row = Schema.Struct({ id: Int, qty: Positive })
  const List = Arr.keyed(Row, row => row.id)
  const symbol = Symbol('id')

  it('keeps the earlier issue when a later index selector throws', () => {
    const key = Schema.String.check(
      Schema.makeFilter(name => {
        if (name === 'bad') throw new Error('later selector')
        return true
      }),
    )
    const record = Schema.StructWithRest(Schema.Struct({}), [
      Schema.Record(Schema.String, Int),
      Schema.Record(key, Int),
    ])
    expect(invalidAt(record, { bad: 'wrong' })).toEqual([Segment.Key({ key: 'bad' })])
  })

  it('follows the failing signature through a key also accepted by another signature', () => {
    const record = Schema.StructWithRest(Schema.Struct({}), [
      Schema.Record(Schema.String, Schema.Unknown),
      Schema.Record(Schema.String, Row),
    ])
    expect(invalidAt(record, { bad: { id: 1, qty: 0 } })).toEqual([
      Segment.Key({ key: 'bad' }),
      field('qty'),
    ])
  })

  it.each([
    [
      'a keyed row inside an index signature',
      Schema.Record(Schema.String, List),
      { rows: Keyed.make(List, [{ id: 99, qty: 0 }]) },
      [Segment.Key({ key: 'rows' }), Segment.Key({ key: 99 }), field('qty')],
    ],
    [
      'a keyed row by its key',
      Schema.Struct({ rows: List }),
      {
        rows: Keyed.make(List, [
          { id: 99, qty: 0 },
          { id: 1, qty: 0 },
        ]),
      },
      [field('rows'), Segment.Key({ key: 99 }), field('qty')],
    ],
    [
      'an Option at its place',
      Schema.Struct({ opt: Schema.Option(Row) }),
      { opt: Option.some({ id: 1, qty: 0 }) },
      [field('opt')],
    ],
    [
      'a declared set at its place',
      Schema.Struct({ xs: Sets.of(Row) }),
      { xs: new Set([{ id: 1, qty: 0 }]) },
      [field('xs')],
    ],
    ['a symbol key', Schema.Struct({ [symbol]: Int }), { [symbol]: 'bad' }, [field(symbol)]],
    [
      'a dynamic key',
      Schema.Record(Schema.String, Int),
      { dynamic: false },
      [Segment.Key({ key: 'dynamic' })],
    ],
    [
      'a filter at its node, not its own path',
      Int.check(Schema.makeFilter(() => ({ path: ['runtime'], issue: 'bad' }))),
      0,
      [],
    ],
    [
      'an unmatched union member at the union',
      Schema.Struct({ choice: Schema.Union([Schema.Struct({ id: Int }), Schema.Boolean]) }),
      { choice: { id: false } },
      [field('choice')],
    ],
    [
      'an ambiguous oneOf at the union',
      Schema.Struct({ c: oneOfChild }),
      { c: { x: 1 } },
      [field('c')],
    ],
  ] as const)('%s', (_name, schema, value, at) => {
    expect(invalidAt(schema, value)).toEqual(at)
  })
})

describe('binding declines what the whole check cannot walk', () => {
  it('names a declaration with parameters it does not know', () => {
    expect(Option.isSome(unwalkable(Schema.Struct({ c: Schema.Chunk(Int) }).ast))).toBe(true)
    // A map walks its key and value, so one it cannot walk there is still named.
    expect(
      Option.isSome(unwalkable(Schema.ReadonlyMap(Schema.String, Schema.Chunk(Int)).ast)),
    ).toBe(true)
  })

  it('walks the held forms, Option, classes and parameterless declarations', () => {
    const List = Arr.keyed(Schema.Struct({ id: Int }), row => row.id)
    const ok = Schema.Struct({
      rows: List,
      set: Sets.of(Int),
      opt: Schema.Option(Int),
      box: PositiveBox,
      late: lateFor(1),
      map: Schema.ReadonlyMap(Schema.String, Int),
    })
    expect(unwalkable(ok.ast)).toEqual(Option.none())
  })

  it('declines a Schema.HashMap, which no copy rebuilds (row 240)', () => {
    const Hashed = Schema.Struct({ hash: Schema.HashMap(Int, Int) })
    expect(Option.isSome(unwalkable(Hashed.ast))).toBe(true)
    const checked = wholeCheck(Hashed.ast, { hash: HashMap.make([1, 1]) })
    expect(Result.isFailure(checked) && checked.failure._tag).toBe('Unreadable')
  })
})
