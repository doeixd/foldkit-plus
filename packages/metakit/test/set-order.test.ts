/**
 * The order of a set's members and equality are one answer: `compareCanonical`
 * says 0 of two values exactly where `same` calls them one, and orders every
 * other pair, so a set is one list whatever order its members were added in.
 * Asked of evaluation's kernel and of the page's mirror over one table of
 * values, and of whole steps over declared sets.
 */
import { BigDecimal, DateTime, Duration, Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Sets, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { read as mirrorRead, same as mirrorSame } from '../src/loweredBase.js'
import { equalityRefusal } from '../src/loweredScreen.js'
import { sets } from '../src/loweredSets.js'
import { UNORDERED_MEMBER } from '../src/loweredTable.js'
import { canonicalizeSet, compareCanonical } from '../src/nodeOrder.js'
import { readValue, refusedForEquality, same, textIdentity } from '../src/nodeText.js'

const decimal = BigDecimal.fromStringUnsafe
const zoned = (ms: number, timeZone: string | number) => DateTime.makeZonedUnsafe(ms, { timeZone })
const Rows = Arr.keyed(Schema.Struct({ id: Schema.Int }), row => row.id)
const keyed = (ids: ReadonlyArray<number>) =>
  Keyed.make(
    Rows,
    ids.map(id => ({ id })),
  )

/** Each value a set may hold, made anew at every call, so no two answers rest on one object. */
const ordered = (): ReadonlyArray<readonly [name: string, value: unknown]> => [
  ['null', null],
  ['undefined', undefined],
  ['false', false],
  ['true', true],
  ['0', 0],
  ['-0', -0],
  ['1', 1],
  ['1.5', 1.5],
  ['-Infinity', -Infinity],
  ['NaN', NaN],
  ['empty text', ''],
  ['a', 'a'],
  ['a lone surrogate', '\uD800'],
  ['U+FFFD', '\uFFFD'],
  ['a character past U+FFFF', '\u{1F600}'],
  ['bigint 1', 1n],
  ['bigint 2 to the 60', 1n << 60n],
  ['[]', []],
  ['[undefined]', [undefined]],
  ['[null]', [null]],
  ['[0]', [0]],
  ['[-0]', [-0]],
  ['[0, 1]', [0, 1]],
  ['{}', {}],
  ['{ a: undefined }', { a: undefined }],
  ['{ a: null }', { a: null }],
  ['{ b: undefined }', { b: undefined }],
  ['{ a: 1, b: 2 }', { a: 1, b: 2 }],
  ['{ b: 2, a: 1 }', { b: 2, a: 1 }],
  ['a record with no prototype', Object.assign(Object.create(null), { a: 1, b: 2 })],
  ['Date 5', new Date(5)],
  ['Date 6', new Date(6)],
  ['an invalid Date', new Date(NaN)],
  ['Some 1', Option.some(1)],
  ['a plain Some 1', { _tag: 'Some', value: 1 }],
  ['Some null', Option.some(null)],
  ['None', Option.none()],
  ['a plain None', { _tag: 'None' }],
  ['DateTime 5', DateTime.makeUnsafe(5)],
  ['DateTime -5', DateTime.makeUnsafe(-5)],
  ['5 in London', zoned(5, 'Europe/London')],
  // Another name of the zone, which Effect resolves to that one.
  ['5 in GB', zoned(5, 'GB')],
  ['5 at no offset', zoned(5, 0)],
  ['5 an hour east', zoned(5, 3_600_000)],
  ['6 in London', zoned(6, 'Europe/London')],
  ['the zone of London', zoned(5, 'Europe/London').zone],
  ['the zone of GB', zoned(5, 'GB').zone],
  ['the zone an hour east', zoned(5, 3_600_000).zone],
  ['5 ms', Duration.millis(5)],
  ['5,000,000 ns', Duration.nanos(5_000_000n)],
  ['5,000,001 ns', Duration.nanos(5_000_001n)],
  ['-1 ms', Duration.millis(-1)],
  ['an infinite Duration', Duration.infinity],
  ['a negative infinite Duration', Duration.negativeInfinity],
  ['0 as a decimal', decimal('0')],
  ['0.00', decimal('0.00')],
  ['1 as a decimal', decimal('1')],
  ['1.0', decimal('1.0')],
  ['10', BigDecimal.make(1n, -1)],
  ['9.99', decimal('9.99')],
  ['-1.5', decimal('-1.5')],
  ['-15', decimal('-15')],
  ['1e-400', BigDecimal.make(1n, 400)],
  ['1e400', BigDecimal.make(1n, -400)],
  ['a set of 1 and 2', new Set([1, 2])],
  ['a set of 2 and 1', new Set([2, 1])],
  ['[1, 2]', [1, 2]],
  ['a keyed list', keyed([1, 2])],
  ['its rows', [{ id: 1 }, { id: 2 }]],
  ['a list of a decimal', [decimal('2.50')]],
  ['the same in another scale', [decimal('2.5')]],
  ['a record of a DateTime', { at: DateTime.makeUnsafe(5) }],
]

/** Each value that has none: it is no member of a set equality compares. */
const unordered = (): ReadonlyArray<readonly [name: string, value: unknown]> => [
  ['a Redacted', Redacted.make('secret')],
  ['a pattern', /a/],
  ['a URL', new URL('https://a.b')],
]

const names = ordered().map(([name]) => name)
/** The value as a set holds it when its members are ordered: text well formed, a set in it as its list. */
const members = [ordered(), ordered()].map(table => table.map(([, value]) => textIdentity(value)))
const sign = (a: number, b: number): number => compareCanonical(members[0]![a], members[1]![b])

describe('the order of values and their equality are one answer', () => {
  it('is 0 exactly where equality calls two values one, in both kernels, and answers either way round', () => {
    const parted: Array<string> = []
    let equal = 0
    const [left, right] = [ordered(), ordered()]
    for (let a = 0; a < names.length; a++) {
      for (let b = 0; b < names.length; b++) {
        const one = same(left[a]![1], right[b]![1])
        if (one && a !== b) equal++
        const orders = [sign(a, b), -sign(b, a)]
        if (
          orders.some(order => (order === 0) !== one || Number.isNaN(order)) ||
          Math.sign(orders[0]!) !== Math.sign(orders[1]!) ||
          mirrorSame(left[a]![1], right[b]![1], sets) !== one
        ) {
          parted.push(`${names[a]} ~ ${names[b]}: same ${one}, orders ${orders.join(' ')}`)
        }
      }
    }
    expect(parted).toEqual([])
    // The pairs of the table that are one value written twice, each counted both ways round.
    // An undefined is one with null: alone, in a list and in a record, each counted both ways round.
    // Neither Some nor None ties with an ordinary record bearing the same tag.
    expect(equal).toBe(38)
  })

  it('is transitive', () => {
    const table = names.map((_, a) => names.map((_, b) => Math.sign(sign(a, b))))
    const broken: Array<string> = []
    for (let a = 0; a < names.length; a++)
      for (let b = 0; b < names.length; b++)
        for (let c = 0; c < names.length; c++)
          if (table[a]![b]! <= 0 && table[b]![c]! <= 0 && table[a]![c]! > 0)
            broken.push(`${names[a]} <= ${names[b]} <= ${names[c]}`)
    expect(broken).toEqual([])
  })

  it('gives numbers, times, lengths and decimals by value', () => {
    const sorted = (values: ReadonlyArray<unknown>) => [...values].sort(compareCanonical)
    const inOrder = [
      ['-15', '-1.5', '0', '1e-400', '1', '2.5', '9.99', '10', '1e400'].map(text => decimal(text)),
      [-5, 0, 5].map(ms => DateTime.makeUnsafe(ms)),
      [zoned(5, 0), zoned(5, 3_600_000), zoned(5, 'Asia/Tokyo'), zoned(5, 'GB'), zoned(6, 0)],
      [
        Duration.negativeInfinity,
        Duration.millis(-1),
        Duration.zero,
        Duration.nanos(1n),
        Duration.millis(1),
        Duration.infinity,
      ],
    ]
    for (const values of inOrder) expect(sorted([...values].reverse())).toEqual(values)
  })
})

describe('a set is one value whatever order its members were added in', () => {
  const pairs = names.flatMap((_, a) => names.slice(a).map((_, more) => [a, a + more] as const))
  const refused = (value: unknown) => refusedForEquality('eq.is', value)
  // Two tables, so that no two members of a pair of sets are one object.
  const [left, right] = [ordered(), ordered()]

  it('is equal to itself added the other way round, and to its members held once, in both kernels', () => {
    for (const [a, b] of pairs) {
      const one = new Set([left[a]![1], right[b]![1]])
      const other = new Set([left[b]![1], right[a]![1]])
      expect(same(one, other), `${names[a]}, ${names[b]}`).toBe(true)
      expect(mirrorSame(one, other, sets), `${names[a]}, ${names[b]} in the mirror`).toBe(true)
      const list = readValue(one)
      expect(
        same(mirrorRead(one, sets), list),
        `${names[a]}, ${names[b]} as the mirror lists them`,
      ).toBe(true)
      expect(list).toHaveLength(same(left[a]![1], right[b]![1]) ? 1 : 2)
    }
  })

  it('a nullish member sorts before numbers and keeps its first representative', () => {
    for (const members of [
      [undefined, 1, null],
      [null, 1, undefined],
      [undefined, 1],
    ]) {
      const value = new Set(members)
      expect(readValue(value)).toStrictEqual([members[0], 1])
      expect(mirrorRead(value, sets)).toStrictEqual([members[0], 1])
      expect(same(value, new Set([1, null]))).toBe(true)
    }
  })

  it('keeps the first given of two members that are one', () => {
    expect(readValue(new Set([decimal('1.0'), decimal('1')]))).toEqual([decimal('1.0')])
    expect(readValue(new Set([decimal('1'), decimal('1.0')]))).toEqual([decimal('1')])
  })

  it('keeps the first representative of every run and detects conflicts late in a run', () => {
    const link = Symbol()
    const first = { id: 1, [link]: 'a' }
    const next = { id: 2 }
    const last = { id: 3 }
    const items = Object.freeze([
      next,
      first,
      { ...first },
      last,
      { ...next },
      { ...first, [link]: 'b' },
    ])
    let conflicts = 0
    const rows = canonicalizeSet(items, () => {
      conflicts++
    })
    expect(conflicts).toBe(1)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toBe(first)
    expect(rows[1]).toBe(next)
    expect(rows[2]).toBe(last)
  })

  it.each(unordered())(
    'holds not %s, refused by both kernels at any depth, and is read with each',
    (_, value) => {
      for (const held of [new Set([value]), [new Set([{ a: [value] }])]]) {
        expect(refused(held)).toMatchObject({ reason: 'unsupported', detail: UNORDERED_MEMBER })
        expect(equalityRefusal('eq.is', held, sets)).toMatchObject({
          reason: 'unsupported',
          detail: UNORDERED_MEMBER,
        })
      }
      // One that is compared outside a set is refused in one all the same.
      const both = [value, new Set([value])]
      expect(refused(both)).toMatchObject({ reason: 'unsupported' })
      expect(equalityRefusal('eq.is', both, sets)).toMatchObject({ reason: 'unsupported' })
      // Outside a set the message is another, or there is none.
      expect(refused([value])?.detail).not.toBe(UNORDERED_MEMBER)
      expect(equalityRefusal('eq.is', [value], sets)?.detail).not.toBe(UNORDERED_MEMBER)
    },
  )
})

describe('a step over declared sets', () => {
  const over = <E extends Schema.Top>(element: E) => {
    const State = Schema.Struct({ a: Sets.of(element), b: Sets.of(element), n: Schema.Int })
    return Transition.make({
      state: State,
      input: Schema.Struct({ next: Sets.of(element) }),
      when: ({ state }) => Eq.is(state.a, state.b),
      apply: ({ state, input }) => [
        Transition.set(state.a, input.next),
        Transition.set(state.n, 1),
      ],
    })
  }
  const kinds = {
    DateTime: [Schema.DateTimeUtc, [DateTime.makeUnsafe(1), DateTime.makeUnsafe(2)]],
    BigDecimal: [Schema.BigDecimal, [decimal('1'), decimal('2')]],
    Date: [Schema.Date, [new Date(1), new Date(2)]],
    BigInt: [Schema.BigInt, [1n, 2n]],
  } as const

  it.each(Object.keys(kinds) as ReadonlyArray<keyof typeof kinds>)(
    'takes two sets of %s for one, and keeps the held one where that is written',
    kind => {
      const [element, [x, y]] = kinds[kind]
      // cast: the table's element Schema and its two values are of one kind
      const step = over(element as Schema.Codec<unknown>)
      const held = new Set<unknown>([x, y])
      const answer = Transition.step(
        step,
        { a: held, b: new Set<unknown>([y, x]), n: 0 },
        { next: new Set<unknown>([y, x]) },
      )
      const state = Result.getOrThrow(answer).state
      expect(state.n).toBe(1)
      expect(same([...state.a], [x, y])).toBe(true)
      expect(
        Result.isFailure(
          Transition.step(step, { a: held, b: new Set<unknown>([x]), n: 0 }, { next: held }),
        ),
      ).toBe(true)
    },
  )

  it('refuses a held set of a kind no state holds, as it does that kind outside a set', () => {
    const durations = new Set([Duration.millis(1)])
    const times = new Set([zoned(1, 'GB')])
    const ofDurations = Transition.step(
      over(Schema.Duration),
      { a: durations, b: durations, n: 0 },
      { next: durations },
    )
    const ofTimes = Transition.step(
      over(Schema.DateTimeZoned),
      { a: times, b: times, n: 0 },
      { next: times },
    )
    const words = 'which no check can read'
    expect(Result.isFailure(ofDurations) && String(ofDurations.failure)).toContain(words)
    expect(Result.isFailure(ofTimes) && String(ofTimes.failure)).toContain(words)
  })

  it('is not declared over an element that has no order', () => {
    const Secret = Schema.Redacted(Schema.String)
    const within: ReadonlyArray<(element: Schema.Top) => Schema.Top> = [
      element => element,
      element => Schema.Struct({ id: Schema.Int, held: element }),
      element => Schema.Option(element),
      element => Schema.NullOr(element),
      element => Schema.Array(element),
      element => Schema.Record(Schema.String, element),
      element => Schema.Tuple([Schema.Int, element]),
    ]
    for (const inside of within) {
      expect(() => Sets.of(inside(Secret))).toThrow(
        'there is none for a Redacted, since it would tell of the secret. Hold it in a keyed list (Arr.keyed)',
      )
      expect(() => Sets.of(inside(Schema.RegExp))).toThrow(
        'there is none for a RegExp. Hold its source text',
      )
      expect(() => Sets.of(inside(Schema.DateTimeZoned))).not.toThrow()
    }
  })
})
