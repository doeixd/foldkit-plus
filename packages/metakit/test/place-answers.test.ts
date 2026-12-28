/**
 * Evaluation, the step and the compiled page answer alike of every kind of
 * place: of a value moved from one to another, and of each term that reads
 * one. A run draws a share of the moves; `METAKIT_SCOPE=nightly` asks them all.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { seeded } from './support/holdLawCases.js'
import { type Answers, moved, moves, places, read, terms } from './support/placeAnswers.js'

const { Int, Struct, Union, Unknown } = Schema
const whole = process.env['METAKIT_SCOPE'] === 'nightly'

/** Each of `cases`, or about `share` of them by `seed`. */
const drawn = <A>(cases: ReadonlyArray<A>, share: number, seed: number): ReadonlyArray<A> => {
  const next = seeded(seed)
  return whole ? cases : cases.filter(() => next() < share)
}

/**
 * A page may hold an Option as plain data, so of a value nothing describes it cannot say
 * whether this record is one: moved to a place that opens an Option, it is taken as one.
 */
const PLAIN_OPTION = `{ _tag: 'Some', value: 1 }`

/** The cases the two readers part on, and how many each kind of answer was compared in. */
const compare = (asked: ReadonlyArray<readonly [string, () => ReadonlyArray<Answers>]>) => {
  const apart: Array<string> = []
  const compared = { answered: 0, refused: 0, plainOption: 0 }
  for (const [name, ask] of asked)
    for (const { of, evaluated, compiled } of ask()) {
      if (Option.isNone(compiled)) continue
      compared[evaluated.startsWith('refused') ? 'refused' : 'answered']++
      if (of === PLAIN_OPTION && compiled.value !== evaluated) compared.plainOption++
      else if (compiled.value !== evaluated || evaluated.startsWith('threw'))
        apart.push(`${name}, of ${of}: ${evaluated}, and compiled ${compiled.value}`)
    }
  return { apart, compared }
}

describe('evaluation and the page answer alike', () => {
  const kinds = Object.entries(places)

  it('of a value moved from one kind of place to another', () => {
    const all = kinds.flatMap(([from, place]) =>
      kinds.flatMap(([to, { schema }]) =>
        Object.entries(moves).map(
          ([how, move]) => [`${from} to ${to}, ${how}`, () => moved(move, place, schema)] as const,
        ),
      ),
    )
    const { apart, compared } = compare(drawn(all, 0.12, 20261226))
    expect(apart).toEqual([])
    expect(compared.answered).toBeGreaterThan(500)
    expect(compared.refused).toBeGreaterThan(500)
    // Once a page tells the two apart there is none: take `PLAIN_OPTION` out.
    expect(compared.plainOption).toBeGreaterThan(0)
  }, 300_000)

  it('of a term that reads a place', () => {
    const all = kinds.flatMap(([kind, place]) =>
      Object.entries(terms).map(
        ([name, term]) => [`${name} of ${kind}`, () => read(term, place)] as const,
      ),
    )
    const { apart, compared } = compare(all)
    expect(apart).toEqual([])
    expect(compared.answered).toBeGreaterThan(500)
    expect(compared.refused).toBeGreaterThan(200)
    expect(compared.plainOption).toBe(0)
  }, 300_000)
})

/** What both readers store of `value`, moved from a place of `from` to one of `to` beside itself. */
const stored = (from: Schema.Top, to: Schema.Top, value: unknown) =>
  moved(moves['in a record, beside itself']!, { schema: from, values: [value] }, to).map(
    ({ evaluated, compiled }) => [evaluated, Option.getOrNull(compiled)],
  )
const both = (answer: string) => [[answer, answer]]

const NoTag = Union([Struct({ v: Int }), Struct({ v: Int, w: Int })])
const Loose = Union([Struct({ v: Int }), Unknown])
const MaybeInt = Schema.Option(Int)
const some = (value: string) => `{ _id: 'Option', _tag: 'Some', value: ${value} }`

describe('a value moved to another place', () => {
  it('preserves Some(null) when another field needs its zero normalized', () => {
    const record = Struct({ v: Schema.Option(Schema.NullOr(Int)), n: Int })
    const held = `{ v: ${some('null')}, n: 0 }`
    expect(stored(record, record, { v: Option.some(null), n: -0 })).toEqual(
      both(`{ first: ${held}, then: ${held} }`),
    )
  })

  it.each([
    ['a field neither record declares', NoTag, { v: 1, w: 2, z: 3 }],
    [
      'a field of each record',
      Union([Struct({ v: MaybeInt }), Struct({ w: Int })]),
      { v: 1, w: 2 },
    ],
  ])('is refused where two records take it and read it apart: %s', (_, to, value) => {
    expect(stored(Unknown, to, value)).toEqual(both('refused: Evaluation'))
  })

  it('is stored by the record that takes it whole, though another takes part of it', () => {
    expect(stored(Unknown, NoTag, { v: 1, w: 2 })).toEqual(
      both('{ first: { v: 1, w: 2 }, then: { v: 1, w: 2 } }'),
    )
  })

  it.each([
    ['a map', new Map([[1, 2]]), 'Map(1) { 1 => 2 }'],
    ['a record of a value no term reads', { v: 5n }, '{ v: 5n }'],
    ['a record of a set', { v: new Set([2, 1]) }, '{ v: Set(2) { 2, 1 } }'],
  ])('is kept as it is held at a place of the same Schema: %s', (_, value, held) => {
    expect(stored(Loose, Loose, value)).toEqual(both(`{ first: ${held}, then: ${held} }`))
  })

  it('has the outer of two Options opened, where the inner is held as any value', () => {
    expect(stored(Schema.Option(Unknown), Unknown, Option.some(Option.some(1)))).toEqual(
      both(`{ first: ${some('1')}, then: ${some('1')} }`),
    )
  })
})
