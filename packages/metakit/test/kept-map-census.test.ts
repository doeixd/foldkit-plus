/**
 * Every exported function that can give an Option or a set back, as a last map's term: the row is
 * typed as the view holds it. The two tables name every export, so a new one fails to compile here
 * until it says which it is.
 */
import { Option, pipe, Schema } from 'effect'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { Opt, Sets } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'

const Row = Schema.Struct({
  o: Schema.Option(Schema.Int),
  n: Schema.NullOr(Schema.Int),
  q: Schema.optional(Schema.Int),
  s: Sets.of(Schema.Int),
})
type Value = typeof Row.Type
const present: Value = { o: Option.some(1), n: 1, q: 1, s: new Set([1]) }
const absent: Value = { o: Option.none(), n: null, s: new Set() }

/** The row `map` gives of `row`. */
const of = <Out>(map: Kept.MapOp<Value, Out>, row: Value): Out => {
  const out = Kept.evaluatePipeline(Kept.pipe(Schema.Array(Row), map), [['a', row]])
  if (out._tag !== 'Value') throw new Error(`expected a row, got ${out._tag}`)
  return out.value[0]!
}
const gives = <Out>(map: Kept.MapOp<Value, Out>, one: NoInfer<Out>, other: NoInfer<Out>) => {
  expect(of(map, present)).toStrictEqual(one)
  expect(of(map, absent)).toStrictEqual(other)
}

/** A function that gives a boolean or a number, or is an operator's descriptor. */
const neither = () => {}

const options = {
  isNone: neither,
  isSome: neither,
  isNullOp: neither,
  coalesceOp: neither,
  filter: () => {
    const option = Kept.map(Row, r => Opt.filter(r.o, () => true))
    expectTypeOf(of(option, present)).toEqualTypeOf<Option.Option<number>>()
    gives(option, Option.some(1), Option.none())
    const nullable = Kept.map(Row, r => Opt.filter(r.n, () => true))
    expectTypeOf(of(nullable, present)).toEqualTypeOf<number | null>()
    gives(nullable, 1, null)
    const optional = Kept.map(Row, r => Opt.filter(r.q, () => true))
    expectTypeOf(of(optional, present)).toEqualTypeOf<number | null>()
    gives(optional, 1, null)
  },
  map: () => {
    const same = Kept.map(Row, r => Opt.map(r.o, x => x))
    expectTypeOf(of(same, present)).toEqualTypeOf<Option.Option<number>>()
    gives(same, Option.some(1), Option.none())
    const computed = Kept.map(Row, r => Opt.map(r.o, () => 5))
    expectTypeOf(of(computed, present)).toEqualTypeOf<number | null>()
    gives(computed, 5, null)
  },
  getOrElse: () => {
    const fallback = Kept.map(Row, r => Opt.getOrElse(r.o, 0))
    expectTypeOf(of(fallback, present)).toEqualTypeOf<number>()
    gives(fallback, 1, 0)
    const none = Kept.map(Row, r => Opt.getOrElse(r.o, null))
    expectTypeOf(of(none, present)).toEqualTypeOf<Option.Option<number>>()
    gives(none, Option.some(1), Option.none())
  },
  match: () => {
    const same = Kept.map(Row, r => Opt.match(r.o, { onNone: () => null, onSome: x => x }))
    expectTypeOf(of(same, present)).toEqualTypeOf<Option.Option<number>>()
    gives(same, Option.some(1), Option.none())
  },
} satisfies Record<keyof typeof Opt, () => void>

/** A set a term computes is no place's value: the row is the list a term reads. */
const computedSet = (map: Kept.MapOp<Value, ReadonlyArray<number>>, one: ReadonlyArray<number>) => {
  expectTypeOf(of(map, present)).toEqualTypeOf<ReadonlyArray<number>>()
  expect(of(map, present)).toStrictEqual(one)
}

const sets = {
  of: neither,
  unionOp: neither,
  intersectOp: neither,
  differenceOp: neither,
  has: neither,
  subset: neither,
  superset: neither,
  disjoint: neither,
  count: neither,
  isEmpty: neither,
  nonEmpty: neither,
  equal: neither,
  properSubset: neither,
  overlaps: neither,
  union: () =>
    computedSet(
      Kept.map(Row, r => Sets.union(r.s, r.s)),
      [1],
    ),
  intersect: () =>
    computedSet(
      Kept.map(Row, r => Sets.intersect(r.s, r.s)),
      [1],
    ),
  difference: () =>
    computedSet(
      Kept.map(Row, r => Sets.difference(r.s, [1])),
      [],
    ),
  symDiff: () =>
    computedSet(
      Kept.map(Row, r => Sets.symDiff(r.s, r.s)),
      [],
    ),
  include: () =>
    computedSet(
      Kept.map(Row, r => Sets.include(r.s, 2)),
      [1, 2],
    ),
  exclude: () =>
    computedSet(
      Kept.map(Row, r => Sets.exclude(r.s, 1)),
      [],
    ),
} satisfies Record<keyof typeof Sets, () => void>

describe('a row is typed as the view holds it', () => {
  it.each(Object.entries(options))('Opt.%s', (_, run) => run())
  it.each(Object.entries(sets))('Sets.%s', (_, run) => run())
  it('a data-last form is typed as it is held', () => {
    const filtered = Kept.map(Row, r =>
      pipe(
        r.o,
        Opt.filter(() => true),
      ),
    )
    expectTypeOf(of(filtered, present)).toEqualTypeOf<Option.Option<number>>()
    gives(filtered, Option.some(1), Option.none())
    const mapped = Kept.map(Row, r =>
      pipe(
        r.o,
        Opt.map(x => x),
      ),
    )
    expectTypeOf(of(mapped, present)).toEqualTypeOf<Option.Option<number>>()
    gives(mapped, Option.some(1), Option.none())
    const computed = Kept.map(Row, r =>
      pipe(
        r.o,
        Opt.map(() => 5),
      ),
    )
    expectTypeOf(of(computed, present)).toEqualTypeOf<number | null>()
    gives(computed, 5, null)
    const none = Kept.map(Row, r => pipe(r.o, Opt.getOrElse(null)))
    expectTypeOf(of(none, present)).toEqualTypeOf<Option.Option<number>>()
    gives(none, Option.some(1), Option.none())
    const matched = Kept.map(Row, r => pipe(r.o, Opt.match({ onNone: () => null, onSome: x => x })))
    expectTypeOf(of(matched, present)).toEqualTypeOf<Option.Option<number>>()
    gives(matched, Option.some(1), Option.none())
  })
  it('a path to a set gives the set', () => {
    const same = Kept.map(Row, r => r.s)
    expectTypeOf(of(same, present)).toEqualTypeOf<ReadonlySet<number>>()
    gives(same, new Set([1]), new Set())
  })
})
