/**
 * Places drawn at random: a Schema, the same place as the independent oracle
 * knows it (`logicalOracle.ts`), and values to hold there. The two are built
 * side by side and neither from the other, so a reader of the Schema can be
 * held to the oracle.
 */
import { Option, Schema } from 'effect'
import { Arr, Sets } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { seeded } from './holdLawCases.js'
import { Place } from './logicalOracle.js'

type Held = Schema.Codec<unknown>

export interface DrawnPlace {
  /** The Schema as it is read in a failure. */
  readonly name: string
  readonly schema: Held
  readonly place: Place
  readonly values: ReadonlyArray<unknown>
  /** The same place with each union's members in the opposite order. */
  readonly turned: Place
}

/** What a draw may hold: every form, or records and lists whose stored form is their logical one. */
export type Forms = 'every form' | 'plain'

const leaves: ReadonlyArray<Omit<DrawnPlace, 'turned'>> = [
  { name: 'Int', schema: Schema.Int, place: Place.scalar(), values: [0, 1, -0] },
  {
    name: 'String',
    schema: Schema.String,
    place: Place.text(),
    values: ['a', '', '\uD800', '\uFFFD'],
  },
  { name: 'Boolean', schema: Schema.Boolean, place: Place.scalar(), values: [true, false] },
  { name: "'a'", schema: Schema.Literal('a'), place: Place.literal('a'), values: ['a'] },
  {
    name: 'Unknown',
    schema: Schema.Unknown,
    place: Place.unknown(),
    values: [1, { a: 1 }, ['b', 'a']],
  },
]

export const unionOf = (members: ReadonlyArray<DrawnPlace>): DrawnPlace => {
  const places = (side: 'place' | 'turned') =>
    members.map(member => ({ admits: Schema.is(member.schema), place: member[side] }))
  return {
    name: `Union(${members.map(member => member.name).join(', ')})`,
    schema: Schema.Union(members.map(member => member.schema)),
    place: Place.union(places('place')),
    turned: Place.union([...places('turned')].reverse()),
    values: members.flatMap(member => member.values),
  }
}

/** Draws places of `forms` up to `depth` deep, each with values its Schema admits. */
export const drawPlaces = (
  seed: number,
  count: number,
  forms: Forms = 'every form',
): ReadonlyArray<DrawnPlace> => {
  const random = seeded(seed)
  const below = (max: number): number => Math.floor(random() * max)
  const pick = <A>(items: ReadonlyArray<A>): A => items[below(items.length)]!
  const several = (items: ReadonlyArray<unknown>, size: number): ReadonlyArray<unknown> =>
    Array.from({ length: size }, () => pick(items))

  const leaf = (): DrawnPlace => {
    const drawn = pick(leaves)
    return { ...drawn, turned: drawn.place }
  }

  const over = (
    inner: DrawnPlace,
    name: string,
    schema: Held,
    place: (inner: Place) => Place,
    values: ReadonlyArray<unknown>,
  ): DrawnPlace => ({
    name: `${name}(${inner.name})`,
    schema,
    place: place(inner.place),
    turned: place(inner.turned),
    values,
  })

  const struct = (a: DrawnPlace, b: DrawnPlace): DrawnPlace => {
    const kind = forms === 'plain' ? 'a' : pick(['a', 'a?', 'a?: undefined'])
    const optional = kind !== 'a'
    const place = (side: 'place' | 'turned'): Place =>
      Place.struct({ a: { place: a[side], optional }, b: { place: b[side] } })
    return {
      name: `{ ${kind}: ${a.name}, b: ${b.name} }`,
      schema: Schema.Struct({
        a:
          kind === 'a'
            ? a.schema
            : kind === 'a?'
              ? Schema.optionalKey(a.schema)
              : Schema.optional(a.schema),
        b: b.schema,
      }),
      place: place('place'),
      turned: place('turned'),
      values: [
        ...Array.from({ length: 3 }, () => ({ a: pick(a.values), b: pick(b.values) })),
        { a: pick(a.values), b: pick(b.values), extra: 1 },
        { b: pick(b.values) },
        { a: undefined, b: pick(b.values) },
      ],
    }
  }

  /** One field alone, so that a union can hold it beside a struct of two. */
  const single = (a: DrawnPlace): DrawnPlace =>
    over(a, 'a of', Schema.Struct({ a: a.schema }), at => Place.struct({ a: { place: at } }), [
      { a: pick(a.values) },
      { a: pick(a.values), b: 1 },
    ])

  const keyed = (inner: DrawnPlace): DrawnPlace => {
    const Rows = Arr.keyed(Schema.Struct({ id: Schema.Int, v: inner.schema }), row => row.id)
    const row = (id: number) => ({ id, v: pick(inner.values) })
    return over(
      inner,
      'Keyed',
      Rows,
      at => Place.keyed(Place.struct({ id: { place: Place.scalar() }, v: { place: at } })),
      [Keyed.make(Rows, []), Keyed.make(Rows, [row(1), row(2)])],
    )
  }

  const draw = (depth: number): DrawnPlace => {
    if (depth === 0) return leaf()
    const inner = draw(depth - 1)
    const plain: ReadonlyArray<() => DrawnPlace> = [
      leaf,
      () =>
        over(inner, 'Array', Schema.Array(inner.schema), Place.array, [
          [],
          several(inner.values, 2),
          several(inner.values, 3),
        ]),
      () =>
        over(inner, 'Record', Schema.Record(Schema.String, inner.schema), Place.record, [
          {},
          { a: pick(inner.values), b: pick(inner.values) },
          { '\uD800': pick(inner.values) },
        ]),
      () => struct(inner, draw(depth - 1)),
      () => single(inner),
      () => unionOf([inner, draw(depth - 1)]),
      () => unionOf([inner, draw(depth - 1), draw(depth - 1)]),
    ]
    if (forms === 'plain') return pick(plain)()
    return pick([
      ...plain,
      () =>
        over(inner, 'Option', Schema.Option(inner.schema), Place.option, [
          Option.none(),
          ...inner.values.slice(0, 5).map(value => Option.some(value)),
        ]),
      () =>
        over(inner, 'Set', Sets.of(inner.schema), Place.set, [
          new Set(),
          new Set(several(inner.values, 3)),
          new Set([...inner.values].reverse()),
        ]),
      () => keyed(inner),
    ])()
  }

  return Array.from({ length: count }, () => {
    const drawn = draw(1 + below(3))
    return { ...drawn, values: drawn.values.filter(Schema.is(drawn.schema)) }
  })
}
