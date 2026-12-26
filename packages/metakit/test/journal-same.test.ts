/**
 * What `sameLive` calls one value, every reader of a journal's state must take
 * alike: an append admits the state its log gives only by finding it the same
 * as the one the step admitted. Two values that a stored form or the
 * language's equality joins are two here.
 * `pnpm mutate packages/metakit/test/journal-same.mutations.ts`.
 */
import { BigDecimal, Effect, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { canonical, type Hashable } from '../src/hash.js'
import { encodeState } from '../src/historyEntryEncode.js'
import { admit, recordedDifference, type Parted } from '../src/journalHead.js'
import { liveDifference, sameLive } from '../src/journalSame.js'
import { keyedFromRows } from '../src/keyedList.js'
import * as Node from '../src/node.js'
import * as Arr from '../src/ops/arr.js'
import * as Relation from '../src/relation.js'
import { seeded } from './support/holdLawCases.js'

const Row = Schema.Struct({ id: Schema.String, n: Schema.Finite })
class Point extends Schema.Class<Point>('Point')({ x: Schema.Finite }) {}
class Other extends Schema.Class<Other>('Other')({ x: Schema.Finite }) {}

const keyed = (...rows: ReadonlyArray<typeof Row.Type>) => {
  const table = keyedFromRows({ keyField: 'id', whole: true }, rows)
  if (Node.isRefusal(table)) throw new Error('unexpected refusal')
  return table
}
const a = { id: 'a', n: 1 }
const b = { id: 'b', n: 2 }

/** A record parsed from JSON that spells the key Effect knows its values of `kind` by. */
const spells = (kind: string, value: string) => (): unknown =>
  JSON.parse(`{"~effect/${kind}":"~effect/${kind}","_tag":"Some","value":"${value}"}`)
const effectKinds = ['Option', 'Redacted', 'BigDecimal', 'Duration', 'DateTime']

/** Each value, built afresh at every call. */
const values: Readonly<Record<string, () => unknown>> = {
  zero: () => 0,
  'minus zero': () => -0,
  NaN: () => NaN,
  'the text 0': () => '0',
  'a bigint': () => 0n,
  null: () => null,
  undefined: () => undefined,
  'a record': () => ({ x: 1 }),
  'a record whose key is hidden': () => Object.defineProperty({}, 'x', { value: 1 }),
  'a record of no prototype': () => Object.assign(Object.create(null), { x: 1 }),
  'a class of its shape': () => new Point({ x: 1 }),
  'another class of its shape': () => new Other({ x: 1 }),
  'a record holding -0': () => ({ x: -0 }),
  'an empty record': () => ({}),
  'a key holding undefined': () => ({ x: undefined }),
  'a key holding null': () => ({ x: null }),
  'an empty list': () => [],
  'a list of undefined': () => [undefined],
  'a list with a hole': () => Array(1),
  'rows, plain': () => [a, b],
  'rows, keyed': () => keyed(a, b),
  'rows, keyed in another order': () => keyed(b, a),
  'one row, keyed': () => keyed(a),
  'an Option': () => Option.some(1),
  'an Option with a field': () => Object.assign(Option.some(1), { extra: 1 }),
  'a record of its shape': () => ({ _tag: 'Some', value: 1 }),
  'no Option': () => Option.none(),
  'an Option of undefined': () => Option.some(undefined),
  'a set': () => new Set(['a', 'b']),
  'a set with a field': () => Object.assign(new Set(['a', 'b']), { extra: 1 }),
  'a set of another member': () => new Set(['a', 'c']),
  'a map': () => new Map([['a', 1]]),
  'a map with a field': () => Object.assign(new Map([['a', 1]]), { extra: 1 }),
  'a map of another value': () => new Map([['a', 2]]),
  'a map of another key': () => new Map([['b', 1]]),
  'a date': () => new Date(5),
  'a date with a field': () => Object.assign(new Date(5), { extra: 1 }),
  'a later date': () => new Date(6),
  'an invalid date': () => new Date(NaN),
  'its text': () => new Date(5).toISOString(),
  'a decimal': () => BigDecimal.fromStringUnsafe('1.5'),
  'a decimal with a field': () => Object.assign(BigDecimal.fromStringUnsafe('1.5'), { extra: 1 }),
  'another decimal': () => BigDecimal.fromStringUnsafe('1.6'),
  'a URL': () => new URL('https://a.test/'),
  'a URL with a field': () => Object.assign(new URL('https://a.test/'), { extra: 1 }),
  'another URL': () => new URL('https://b.test/'),
  'a marker, as data': () => ({ _id: 'metakit/Redacted' }),
  ...Object.fromEntries(
    effectKinds.flatMap(kind => [
      [`a record that spells the key of ${kind}`, spells(kind, 'one')],
      [`another record that spells the key of ${kind}`, spells(kind, 'other')],
    ]),
  ),
}

/** What holds one value and says nothing of whether it is another's. */
const hidden: Readonly<Record<string, () => unknown>> = {
  'a secret': () => Redacted.make('SENTINEL'),
  bytes: () => new Uint8Array([1]),
  'a pattern': () => /a/,
  'an array buffer': () => new ArrayBuffer(1),
  'a function': () => () => 1,
  'an object of a class of no Schema': () =>
    new (class Kept {
      readonly #held = 1
      get held() {
        return this.#held
      }
    })(),
  'a getter': () =>
    Object.defineProperty({}, 'x', { get: () => 1, enumerable: true, configurable: true }),
}

const schemas = {
  finite: Schema.Finite,
  number: Schema.Number,
  text: Schema.String,
  absent: Schema.NullOr(Schema.UndefinedOr(Schema.Number)),
  record: Schema.Struct({ x: Schema.Finite }),
  'optional key': Schema.Struct({ x: Schema.optionalKey(Schema.Finite) }),
  optional: Schema.Struct({ x: Schema.optional(Schema.Finite) }),
  'one key, checked': Schema.Struct({ x: Schema.Finite }).check(
    Schema.makeFilter(held => !Object.is(held.x, -0)),
  ),
  class: Point,
  option: Schema.Option(Schema.Finite),
  'option record': Schema.TaggedStruct('Some', { value: Schema.Finite }),
  list: Schema.Array(Row),
  keyed: Arr.keyed(Row, row => row.id),
  date: Schema.Date,
}

/** A value, and the same value built another way: its keys and items in another order, its decimals in another scale. */
interface Drawn {
  readonly one: unknown
  readonly other: unknown
}

const drawnValues = (seed: number, count: number): ReadonlyArray<Drawn> => {
  const random = seeded(seed)
  const pick = <A>(pool: ReadonlyArray<A>): A => pool[Math.floor(random() * pool.length)]!
  const alike = (make: () => unknown): Drawn => ({ one: make(), other: make() })
  const decimal = (one: string, other: string): Drawn => ({
    one: BigDecimal.fromStringUnsafe(one),
    other: BigDecimal.fromStringUnsafe(other),
  })
  const scalar = (): Drawn =>
    pick([
      ...[0, -0, NaN, 1, 1n, '1', '0', '', null, undefined, true].map(value => () => ({
        one: value,
        other: value,
      })),
      () => alike(() => new Date(5)),
      () => alike(() => new Date(5).toISOString()),
      () => alike(() => new Date(NaN)),
      () => alike(() => new URL('https://a.test/')),
      () => decimal('1.5', '1.50'),
      () => decimal('0', '0.00'),
      () => decimal('1', '1.0'),
    ])()
  const draw = (depth: number): Drawn => {
    if (depth === 0) return scalar()
    const [a, b] = [draw(depth - 1), draw(depth - 1)]
    const both = (
      build: (first: unknown, second: unknown, swapped: boolean) => unknown,
    ): Drawn => ({
      one: build(a.one, b.one, false),
      other: build(a.other, b.other, true),
    })
    return pick([
      scalar,
      () => both((x, y, swapped) => (swapped ? { b: y, a: x } : { a: x, b: y })),
      () => both((x, y) => [x, y]),
      () => both(x => Option.some(x)),
      () => both(() => Option.none()),
      () => both(x => ({ _tag: 'Some', value: x })),
      () => both(x => Object.assign(new Point({ x: 1 }), { x })),
      () => both((x, y, swapped) => new Set(swapped ? [y, x] : [x, y])),
      () =>
        both((x, y, swapped) => {
          const entries = [[{ k: x }, y] as const, [{ k: y }, x] as const]
          return new Map(swapped ? entries.reverse() : entries)
        }),
    ])()
  }
  return Array.from({ length: count }, (_, index) => draw(index % 4))
}

const placed: ReadonlyArray<readonly [string, (value: unknown) => unknown]> = [
  ['itself', value => value],
  ['in a record', value => ({ held: value })],
  ['in a list', value => [0, value]],
  ['in an Option', value => Option.some(value)],
  ['in a set', value => new Set([{ held: value }])],
  ['under a map’s key', value => new Map([['k', value]])],
  ['in a class', value => Object.assign(new Point({ x: 1 }), { x: value })],
]

describe('sameLive', () => {
  it.each(placed)('takes each value as itself and as no other, %s', (_, place) => {
    const entries = Object.entries(values)
    for (const [name, one] of entries) {
      for (const [otherName, other] of entries) {
        // A record is read by its own keys, so its prototype may be none.
        const alike =
          name === otherName ||
          [name, otherName].every(each => ['a record', 'a record of no prototype'].includes(each))
        expect(sameLive(place(one()), place(other())), `${name} / ${otherName}`).toBe(alike)
      }
      for (const make of Object.values(hidden)) {
        expect(sameLive(place(one()), place(make()))).toBe(false)
      }
    }
    for (const make of Object.values(hidden)) {
      const held = place(make())
      expect(sameLive(held, held)).toBe(false)
    }
  })

  it.each(placed)(
    'leaves out the rows a row was given of a relation, and no other symbol, %s',
    (_, place) => {
      const Pointing = Schema.Struct({ row: Schema.String })
      const define = (name: string) =>
        Relation.define({ name, from: Pointing, to: Row, by: held => held.row, key: row => row.id })
      const [Lines, Notes] = [define('lines'), define('notes')]
      const given = [
        a,
        Relation.withRows(a, Lines, [{ row: 'a' }]),
        Relation.withRows(a, Lines, []),
        Relation.withRows(a, Notes, [{ row: 'a' }]),
        Relation.withRows(Relation.withRows(a, Lines, []), Notes, []),
      ]
      for (const one of given) {
        for (const other of given) expect(sameLive(place(one), place(other))).toBe(true)
        expect(sameLive(place(one), place({ ...one, n: 2 }))).toBe(false)
      }
      // What a caller put under a symbol of its own is a part of the row, whatever it looks like.
      const lookalike = { ...a, [Symbol('lines')]: { rows: [], whole: true } }
      expect(sameLive(place(a), place(lookalike))).toBe(false)
      expect(sameLive(place(lookalike), place({ ...lookalike }))).toBe(true)
    },
  )

  it('takes a set and a map as one in any order, and an item of another kind as another', () => {
    const at = new Date(5)
    const text = at.toISOString()
    const one: ReadonlyArray<readonly [unknown, unknown]> = [
      [new Set(['a', 'b']), new Set(['b', 'a'])],
      [new Set([{ n: 1 }, { n: 2 }, { n: 1 }]), new Set([{ n: 1 }, { n: 1 }, { n: 2 }])],
      [new Set([at, text]), new Set([text, new Date(5)])],
      [new Set([{ a: 1, b: 2 }]), new Set([{ b: 2, a: 1 }])],
      [
        new Set([BigDecimal.fromStringUnsafe('1.0'), BigDecimal.fromStringUnsafe('2')]),
        new Set([BigDecimal.fromStringUnsafe('2.00'), BigDecimal.fromStringUnsafe('1')]),
      ],
      [new Set([new Set([1, 2]), new Set([3])]), new Set([new Set([3]), new Set([2, 1])])],
      [
        new Set([{ a: { b: { c: { d: 1 } } } }, { a: { b: { c: { d: 2 } } } }]),
        new Set([{ a: { b: { c: { d: 2 } } } }, { a: { b: { c: { d: 1 } } } }]),
      ],
      [
        new Map([
          ['a', 1],
          ['b', 2],
        ]),
        new Map([
          ['b', 2],
          ['a', 1],
        ]),
      ],
      [
        new Map([
          [{ n: 1 }, 1],
          [{ n: 1 }, 2],
        ]),
        new Map([
          [{ n: 1 }, 2],
          [{ n: 1 }, 1],
        ]),
      ],
    ]
    for (const [a, b] of one)
      expect(liveDifference({ held: a }, { held: b })).toEqual(Option.none())
    const apart: ReadonlyArray<readonly [unknown, unknown]> = [
      [new Set([at, text]), new Set([new Date(5), new Date(5)])],
      [new Set([{ n: 1 }, { n: 1 }]), new Set([{ n: 1 }, { n: 2 }])],
      [new Set([{ n: 0 }]), new Set([{ n: -0 }])],
      [
        new Map([
          ['a', 1],
          ['b', 2],
        ]),
        new Map([
          ['a', 2],
          ['b', 1],
        ]),
      ],
      [
        new Map([
          [{ n: 1 }, 1],
          [{ n: 1 }, 1],
        ]),
        new Map([
          [{ n: 1 }, 1],
          [{ n: 1 }, 2],
        ]),
      ],
    ]
    for (const [a, b] of apart) {
      expect(liveDifference({ held: a }, { held: b })).toEqual(Option.some(['held']))
      expect(liveDifference({ held: b }, { held: a })).toEqual(Option.some(['held']))
    }
  })

  it('finds each item its own partner, where another choice came first', () => {
    const some = () => Option.some(1)
    const shaped = () => ({ _tag: 'Some', value: 1 })
    const point = () => new Point({ x: 1 })
    const plain = () => ({ x: 1 })
    const at = () => new Date(5)
    const text = at().toISOString()
    const items: ReadonlyArray<ReadonlyArray<() => unknown>> = [
      [() => new Set([1]), () => new Set([2]), () => new Set([1, 2])],
      [() => new Set([at(), text]), () => new Set([text]), () => new Set([at()])],
      [() => ({ held: some() }), () => ({ held: shaped() }), () => ({ held: some() })],
      [() => ({ held: point() }), () => ({ held: plain() }), () => ({ held: point() })],
      [() => ({ held: at() }), () => ({ held: text }), () => ({ held: at() })],
      [
        () => new Map([[plain(), at()]]),
        () => new Map<unknown, unknown>([[plain(), text]]),
        () => new Map([[plain(), at()]]),
      ],
    ]
    const orders = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ]
    for (const makes of items) {
      const of = (order: ReadonlyArray<number>) => order.map(index => makes[index]!())
      const keyedBy = (order: ReadonlyArray<number>) =>
        new Map(of(order).map((key, index) => [key, order[index]! === 0]))
      expect(sameLive(keyedBy([0, 1]), keyedBy([1, 0]))).toBe(true)
      for (const one of orders) {
        for (const other of orders) {
          expect(sameLive(new Set(of(one)), new Set(of(other)))).toBe(true)
        }
        // The first two are apart; here the second is there twice and the third not at all.
        expect(sameLive(new Set(of(one)), new Set(of([0, 1, 1])))).toBe(false)
        expect(sameLive(new Set(of([0, 1, 1])), new Set(of(one)))).toBe(false)
      }
    }
  })

  it('where what is unread is passed over, tries every way to pair the items', () => {
    const reading = { secrets: { withheld: () => {} }, unread: 'passed' } as const
    const getter = (more: object = {}) =>
      Object.defineProperty({ ...more }, 'x', {
        get: () => 1,
        enumerable: true,
        configurable: true,
      })
    // Which partner an item is given first goes by the order of the others.
    const passes = (a: ReadonlyArray<unknown>, b: ReadonlyArray<unknown>) => {
      const [one, other] = [b, [...b].reverse()].map(items =>
        Option.isNone(liveDifference(new Set(a), new Set(items), reading)),
      )
      expect(other).toBe(one)
      return one
    }
    // A getter passes for any value under its key, and no text of the two says so.
    expect(passes([getter()], [{ x: 1 }])).toBe(true)
    // In one of the orders it takes the 1 first, which the other cannot do without.
    expect(passes([getter(), { x: 1 }], [{ x: 1 }, { x: 2 }])).toBe(true)
    expect(passes([getter(), getter(), { x: 1 }], [{ x: 1 }, { x: 2 }, { x: 3 }])).toBe(true)
    expect(passes([getter(), { x: 1 }], [{ x: 2 }, { x: 3 }])).toBe(false)
    expect(passes([getter({ y: 1 }), { x: 1 }], [{ x: 1 }, { x: 2 }])).toBe(false)
    // The getter fits nowhere else, and the 1 it holds is not there twice.
    expect(passes([getter(), { x: 1 }], [{ x: 1 }, { y: 1 }])).toBe(false)
    // The getter moves for the first 1, and there is no place left for the second.
    expect(passes([getter(), { x: 1 }, { x: 1 }], [{ x: 1 }, { x: 2 }, { x: 3 }])).toBe(false)
    // Many alike, one more than there is room for: nobody runs out of stack asking.
    const many = (length: number) => Array.from({ length }, () => ({ x: 1 }))
    expect(passes(many(12_000), [...many(11_999), { x: 2 }])).toBe(false)
  })

  it('takes two values as one in a set and as a map’s key just where they are one by themselves', () => {
    const places: ReadonlyArray<readonly [string, (value: unknown) => unknown]> = [
      ['itself', value => value],
      ['in a set', value => new Set([{ held: value }])],
      ['in a map’s key', value => new Map([[{ held: value }, 1]])],
      ['in a map', value => new Map([[1, value]])],
    ]
    const drawn = drawnValues(311, 70)
    const wrong: Array<string> = []
    let alike = 0
    for (const [at, { one }] of drawn.entries()) {
      for (const [to, { other }] of drawn.entries()) {
        const same = at === to || sameLive(one, other)
        if (same) alike++
        for (const [name, place] of places) {
          if (sameLive(place(one), place(other)) !== same) wrong.push(`${at} / ${to}, ${name}`)
        }
      }
    }
    expect(wrong).toEqual([])
    // More than each with itself: most of these are scalars drawn twice.
    expect(alike).toBeGreaterThan(1.5 * drawn.length)
  })

  it('reads each item a few times, however many there are and however deep they nest', () => {
    let reads = 0
    const counted = (value: object) =>
      new Proxy(value, {
        ownKeys: held => {
          reads++
          return Reflect.ownKeys(held)
        },
      })
    const count = 300
    const below = (index: number) => counted({ a: { b: { c: { d: { e: index } } } } })
    const items = (from: (index: number) => number) =>
      new Set(Array.from({ length: count }, (_, index) => below(from(index))))
    const up = items(index => index)
    const down = items(index => count - 1 - index)
    const other = items(index => count - index)
    const nested = (value: unknown): unknown =>
      Array.from({ length: 100 }).reduce(held => new Set([held]), value)
    const reading = { secrets: { withheld: () => {} }, unread: 'passed' } as const
    const readsOf = (a: unknown, b: unknown, same: boolean) => {
      reads = 0
      expect(Option.isNone(liveDifference(a, b, reading))).toBe(same)
      return reads
    }
    expect(readsOf(up, down, true)).toBeLessThan(10 * count)
    expect(readsOf(up, other, false)).toBeLessThan(10 * count)
    const zeros = (first: number) =>
      new Set(
        Array.from({ length: count }, (_, index) =>
          counted({ n: index < count / 2 ? first : -first }),
        ),
      )
    expect(readsOf(zeros(0), zeros(-0), true)).toBeLessThan(10 * count)
    expect(readsOf(nested(below(1)), nested(below(1)), true)).toBeLessThan(10)
  })

  it('takes an Option whose value is a getter as unread, and does not run it', () => {
    let runs = 0
    const some = (): unknown =>
      Object.create(Object.getPrototypeOf(Option.some(1)), {
        value: { get: () => ++runs, enumerable: true },
      })
    const one = (a: unknown, b: unknown, unread: 'apart' | 'passed') =>
      Option.isNone(liveDifference(a, b, { secrets: { withheld: () => {} }, unread }))
    const places = [(held: unknown) => held, (held: unknown) => new Set([held])]
    for (const place of places) {
      expect(one(place(some()), place(some()), 'apart')).toBe(false)
      expect(one(place(some()), place(some()), 'passed')).toBe(true)
      expect(one(place(some()), place(Option.none()), 'passed')).toBe(false)
    }
    expect(runs).toBe(0)
  })

  it('gives up pairing many items that hold what cannot be read, and passes them over', () => {
    let reads = 0
    const kept = (kind: number) =>
      new Proxy(
        { kind, held: /unread/ },
        {
          ownKeys: held => {
            reads++
            return Reflect.ownKeys(held)
          },
        },
      )
    // One more of the first kind than the other has: every one of them asks all of the second.
    const items = (count: number, first: number) =>
      new Set(Array.from({ length: count }, (_, index) => kept(index < first ? 0 : 1)))
    const answer = (count: number, unread: 'apart' | 'passed') =>
      Option.isNone(
        liveDifference(items(count, count / 2 + 1), items(count, count / 2), {
          secrets: { withheld: () => {} },
          unread,
        }),
      )
    expect(answer(20, 'passed')).toBe(false)
    reads = 0
    expect(answer(600, 'passed')).toBe(true)
    // 300 of one kind by 300 of the other, each read twice, are 180,000.
    expect(reads).toBeLessThan(30_000)
    expect(answer(600, 'apart')).toBe(false)
  })

  it('says a sure difference beside a pairing that was given up, whichever comes first', () => {
    const reading = { secrets: { withheld: () => {} }, unread: 'passed' } as const
    const items = (first: number) =>
      new Set(
        Array.from({ length: 600 }, (_, index) => ({
          kind: index < first ? 0 : 1,
          held: /unread/,
        })),
      )
    const differs = (a: unknown, b: unknown) => Option.isSome(liveDifference(a, b, reading))
    const [many, others] = [items(301), items(300)]
    expect(differs([many, 1], [others, 1])).toBe(false)
    for (const [one, other] of [
      [new Set([1, 2]), new Set([1, 3])],
      [new Map([[1, 2]]), new Map([[1, 3]])],
      [new Set([new Set([1])]), new Set([new Set([2])])],
    ]) {
      expect(differs([many, one], [others, other])).toBe(true)
      expect(differs([one, many], [other, others])).toBe(true)
      expect(differs([many, one], [others, one])).toBe(false)
    }
  })

  it('finds each secret of a set its own partner where two are compared by what they hold', () => {
    const secrets = (from: (index: number) => number) =>
      new Set(Array.from({ length: 600 }, (_, index) => ({ s: Redacted.make(from(index)) })))
    const up = secrets(index => index)
    const compared = { secrets: { withheld: () => {} }, unread: 'apart' } as const
    expect(
      Option.isNone(
        liveDifference(
          up,
          secrets(index => 599 - index),
          compared,
        ),
      ),
    ).toBe(true)
    expect(
      Option.isNone(
        liveDifference(
          up,
          secrets(index => 600 - index),
          compared,
        ),
      ),
    ).toBe(false)
    expect(
      sameLive(
        up,
        secrets(index => index),
      ),
    ).toBe(false)
  })

  it('names the first place that differs, and stops at a cycle', () => {
    expect(liveDifference({ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] })).toEqual(
      Option.some(['a', '1', 'b']),
    )
    expect(liveDifference({ a: 1 }, { a: 1, c: undefined })).toEqual(Option.some(['c']))
    const loop: Record<string, unknown> = {}
    loop.self = loop
    expect(sameLive(loop, loop)).toBe(false)
  })

  it('joins only values every state check and the encoder take alike', async () => {
    for (const schema of Object.values(schemas)) {
      const typed = schema as Schema.Codec<unknown, unknown, unknown, unknown>
      const read = (value: unknown) =>
        Effect.runPromise(
          Effect.gen(function* () {
            const admitted = admit(typed, value)
            if (Result.isFailure(admitted)) return 'refused'
            const encoded = yield* Effect.result(encodeState(typed, admitted.success))
            return Result.isFailure(encoded)
              ? 'not encoded'
              : Result.getOrThrow(canonical(encoded.success))
          }),
        )
      for (const one of Object.values(values)) {
        for (const other of Object.values(values)) {
          if (sameLive(one(), other())) expect(await read(one())).toBe(await read(other()))
        }
      }
    }
  })
})

describe('two recorded values', () => {
  const escaped = (value: Hashable) => ({ _id: 'metakit/Escape', value })

  it('are one only where their texts are, and part at the fields that differ', () => {
    const cases: ReadonlyArray<readonly [Hashable, Hashable, Parted]> = [
      [{ a: 1, b: 2 }, { b: 2, a: 1 }, []],
      [{ a: 1, b: 2 }, { a: 1, b: 3 }, [['b']]],
      [{ a: 1 }, { a: 1, c: null }, [['c']]],
      [{ z: 1, a: 1 }, { z: 2, a: 2 }, [['a'], ['z']]],
      [escaped({ _id: 1, n: 1 }), escaped({ _id: 1, n: 2 }), [['n']]],
      [{ n: 1 }, escaped({ n: 1 }), [[]]],
      [[1], [2], [[]]],
      ['a', 'b', [[]]],
    ]
    for (const [a, b, parted] of cases) {
      expect(recordedDifference(a, b)).toEqual(Option.some(parted))
      expect(recordedDifference(b, a)).toEqual(Option.some(parted))
    }
  })
})
