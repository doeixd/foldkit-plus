/**
 * How a union's value is read, as decision 2 of the equality design has it
 * (`docs/design/metakit-equality-congruence-DESIGN.md`): of the members that
 * take the value, those that declare everything it holds go before those that
 * take it with more than they declare, and the ones left must read it alike.
 * Decision 327 preserves supplied fields those members do not declare.
 * This holds the independent oracle to that text, for a reader to be held to
 * the oracle over the same drawn places (`support/drawnPlaces.ts`).
 *
 * `pnpm mutate packages/metakit/test/logical-union.mutations.ts`.
 */
import { inspect, isDeepStrictEqual } from 'node:util'
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Sets } from '@doeixd/metakit'
import { drawPlaces, type DrawnPlace } from './support/drawnPlaces.js'
import { expectedLogical, oracleEqual, Place, type OracleResult } from './support/logicalOracle.js'

const int = { place: Place.scalar() }
const maybe = { place: Place.scalar(), optional: true }
const at = (schema: Schema.Top, place: Place) => ({ admits: Schema.is(schema), place })

const a = at(Schema.Struct({ a: Schema.Int }), Place.struct({ a: int }))
const ab = at(Schema.Struct({ a: Schema.Int, b: Schema.Int }), Place.struct({ a: int, b: int }))
const maybeA = at(Schema.Struct({ a: Schema.optionalKey(Schema.Int) }), Place.struct({ a: maybe }))
const maybeB = at(Schema.Struct({ b: Schema.optionalKey(Schema.Int) }), Place.struct({ b: maybe }))
const anything = at(Schema.Unknown, Place.unknown())
const dictionary = at(Schema.Record(Schema.String, Schema.Int), Place.record(Place.scalar()))
const texts = at(Sets.of(Schema.String), Place.set(Place.text()))
const anySet = at(Sets.of(Schema.Unknown), Place.set(Place.unknown()))
const maybeInside = at(
  Schema.Struct({ in: Schema.Option(Schema.Int) }),
  Place.struct({ in: { place: Place.option(Place.scalar()) } }),
)
const dictionaryInside = at(
  Schema.Struct({ in: Schema.Record(Schema.String, Schema.Int) }),
  Place.struct({ in: { place: Place.record(Place.scalar()) } }),
)
const nestedA = at(
  Schema.Struct({ in: Schema.Struct({ a: Schema.Int }) }),
  Place.struct({ in: { place: a.place } }),
)
const nestedAb = at(
  Schema.Struct({ in: Schema.Struct({ a: Schema.Int, b: Schema.Int }) }),
  Place.struct({ in: { place: ab.place } }),
)
const rowsA = at(Schema.Array(Schema.Struct({ a: Schema.Int })), Place.array(a.place))
const rowsAb = at(
  Schema.Array(Schema.Struct({ a: Schema.Int, b: Schema.Int })),
  Place.array(ab.place),
)
const optionB = at(
  Schema.Struct({ b: Schema.Option(Schema.Int), c: Schema.Int }),
  Place.struct({ b: { place: Place.option(Place.scalar()) }, c: int }),
)
const unknownB = at(
  Schema.Struct({ b: Schema.Unknown, c: Schema.Int }),
  Place.struct({ b: { place: Place.unknown() }, c: int }),
)
const nestedChoice = {
  admits: (value: unknown) => a.admits(value) || optionB.admits(value),
  place: Place.union([a, optionB]),
}
const options = at(
  Schema.Record(Schema.String, Schema.Option(Schema.Int)),
  Place.record(Place.option(Place.scalar())),
)
const taggedA = at(
  Schema.TaggedStruct('A', { a: Schema.Int }),
  Place.struct({ _tag: { place: Place.literal('A') }, a: int }),
)
const taggedB = at(
  Schema.TaggedStruct('B', { b: Schema.Int }),
  Place.struct({ _tag: { place: Place.literal('B') }, b: int }),
)

const ambiguous: OracleResult = { ok: false, reason: 'ambiguous' }
const gives = (value: unknown): OracleResult => ({ ok: true, value })

describe('a union is read by the member that declares what the value holds', () => {
  it.each([
    ['one struct declares both keys', [a, ab], { a: 1, b: 2 }, gives({ a: 1, b: 2 })],
    [
      'a partial member can describe a present None',
      [a, optionB],
      { a: 1, b: Option.none() },
      gives({ a: 1, b: null }),
    ],
    ['a partial member supplies no missing fields', [a, optionB], { a: 1 }, gives({ a: 1 })],
    [
      'a matching index describes a supplied key',
      [a, options],
      { a: 1, b: Option.some(2) },
      gives({ a: 1, b: 2 }),
    ],
    [
      'a tag excludes other fields',
      [taggedA, taggedB],
      { _tag: 'A', a: 1, b: 2 },
      gives({ _tag: 'A', a: 1 }),
    ],
    [
      'two partial members read b apart',
      [a, optionB, unknownB],
      { a: 1, b: Option.some(2) },
      ambiguous,
    ],
    [
      'an inner union cannot settle b before the outer declarations',
      [nestedChoice, unknownB],
      { a: 1, b: Option.some(2) },
      ambiguous,
    ],
    ['a set is no dictionary', [texts, dictionary], new Set(['x']), gives(['x'])],
    ['nor is an empty one', [texts, dictionary], new Set(), gives([])],
    [
      'nor is one no member describes',
      [anySet, dictionary],
      new Set([{ z: 1 }]),
      gives([{ z: 1 }]),
    ],
    [
      'an Option inside is no dictionary',
      [maybeInside, dictionaryInside],
      { in: Option.none(), z: 1 },
      gives({ in: null }),
    ],
    ['two describe {} and read it apart', [maybeA, maybeB], {}, ambiguous],
    ['none describes it, and two read it apart', [a, ab], { a: 1, b: 2, c: 3 }, ambiguous],
    ['none describes it, and one takes it', [a, texts], { a: 1, c: 3 }, gives({ a: 1 })],
    ['a dictionary declares each key', [a, dictionary], { a: 1, c: 3 }, gives({ a: 1, c: 3 })],
    [
      'a key inside a record',
      [nestedA, nestedAb],
      { in: { a: 1, b: 2 } },
      gives({ in: { a: 1, b: 2 } }),
    ],
    ["a key in a list's row", [rowsA, rowsAb], [{ a: 1, b: 2 }], gives([{ a: 1, b: 2 }])],
    ['Unknown describes no record', [maybeA, anything], {}, gives({ a: null })],
    ['Unknown is read where nothing describes it', [texts, anything], { z: 1 }, gives({ z: 1 })],
  ] as const)('%s', (_name, members, stored, want) => {
    for (const order of [members, [...members].reverse()])
      expect(expectedLogical(stored, Place.union(order))).toEqual(want)
  })
})

/** Each drawn place, value and reading of it. */
const readings = (drawn: ReadonlyArray<DrawnPlace>) =>
  drawn.flatMap(each =>
    each.values.map(value => ({ each, value, read: expectedLogical(value, each.place) })),
  )
const shown = (each: DrawnPlace, value: unknown): string =>
  `${each.name} of ${inspect(value, { depth: 8 })}`

describe('over drawn places', () => {
  it('the order the members are written in changes no reading', () => {
    let refused = 0
    let read = 0
    for (const { each, value, read: one } of readings(drawPlaces(20261225, 4000))) {
      const other = expectedLogical(value, each.turned)
      if (one.ok) read++
      else refused++
      const alike = one.ok && other.ok ? oracleEqual(one.value, other.value) : one.ok === other.ok
      expect(alike, shown(each, value)).toBe(true)
    }
    expect(read).toBeGreaterThan(5000)
    expect(refused).toBeGreaterThan(20)
  })

  // Only for these: an Option, a set and a key left out are read as values the Schema may not
  // take, or may take by another member. There it is the completion of the read that gives it back.
  it('a read of plain records and lists is read as itself', () => {
    let dropped = 0
    for (const { each, value, read } of readings(drawPlaces(20261226, 4000, 'plain'))) {
      if (!read.ok) continue
      if (!oracleEqual(read.value, value)) dropped++
      const again = expectedLogical(read.value, each.place)
      expect(again.ok && oracleEqual(again.value, read.value), shown(each, value)).toBe(true)
    }
    expect(dropped).toBeGreaterThan(100)
  })

  /**
   * What a term gives is its own reading, to the sign of a zero, by the Schema of
   * what the term gives. So a record a step emitted is told from one written as it
   * was stored by reading it: the first comes back as it is, and the second does not.
   * `Unknown` is apart: it declares nothing of what it holds, so a union that holds
   * one may refuse the reading, or take a stored value as it is. What a term gives is
   * never read as another value. A log takes no `Unknown`.
   */
  it('what a term gives reads as itself', () => {
    let changed = 0
    let refused = 0
    for (const { each, value, read } of readings(drawPlaces(20261227, 4000))) {
      if (!read.ok) continue
      if (!isDeepStrictEqual(read.value, value)) {
        changed++
        // As it was stored it is not its own reading, so an old record is always found.
        const stored = expectedLogical(value, each.read.place)
        const missed = stored.ok && isDeepStrictEqual(stored.value, value)
        expect(missed && !each.name.includes('Unknown'), shown(each, value)).toBe(false)
      }
      expect(Schema.is(each.read.schema)(read.value), shown(each, value)).toBe(true)
      const again = expectedLogical(read.value, each.read.place)
      if (again.ok) expect(again.value, shown(each, value)).toStrictEqual(read.value)
      else {
        expect(each.name).toContain('Unknown')
        refused++
      }
    }
    expect(changed).toBeGreaterThan(5000)
    expect(refused).toBeLessThan(20)
  })
})
