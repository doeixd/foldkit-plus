import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { holdWritten, readWhole } from './spec/held.js'

const slot = Symbol('slot')
const left = Schema.Struct({ [slot]: Schema.Option(Schema.Int) })
const right = Schema.StructWithRest(Schema.Struct({ id: Schema.Int }), [
  Schema.Record(Schema.TemplateLiteral(['label_', Schema.String]), Schema.String),
])

it.each([Schema.Union([left, right]), Schema.Union([right, left])])(
  'keeps supplied keys across members in order %#',
  schema => {
    const place = [schema.ast]
    const given = { id: 1, label_x: 'x', [slot]: 3 }
    const stored = { ...given, [slot]: Option.some(3) }
    expect(holdWritten(place, { ...given, other: 4 })).toStrictEqual(
      Result.succeed(Option.some(stored)),
    )
    const read = Result.getOrThrow(readWhole(place, stored))
    expect(read).toStrictEqual(given)
    expect(
      Option.getOrThrow(Result.getOrThrow(holdWritten(place, read, Option.some(stored)))),
    ).toBe(stored)
  },
)

const identified = Schema.Struct({ id: Schema.Int })
const point = Schema.Struct({ x: Schema.Option(Schema.Int), y: Schema.Int })

it.each([Schema.Union([identified, point]), Schema.Union([point, identified])])(
  'a missing y does not drop x or supply an undeclared key in order %#',
  schema => {
    const place = [schema.ast]
    const stored = { id: 1, x: Option.some(2) }
    const given = { id: 1, x: 2 }
    expect(holdWritten(place, { ...given, extra: 3 })).toStrictEqual(
      Result.succeed(Option.some(stored)),
    )
    const read = Result.getOrThrow(readWhole(place, { ...stored, extra: 3 }))
    expect(read).toStrictEqual(given)
    const wider = Schema.Struct({
      id: Schema.Int,
      x: Schema.Option(Schema.Int),
      extra: Schema.optionalKey(Schema.Int),
    })
    expect(holdWritten([wider.ast], read)).toStrictEqual(Result.succeed(Option.some(stored)))
  },
)

it.each(['_tag', 'kind'])(
  'a literal %s distinguishes variants even when both field sets are present',
  name => {
    const place = [
      Schema.Union([
        Schema.Struct({ [name]: Schema.Literal('ID'), ...identified.fields }),
        Schema.Struct({ [name]: Schema.Literal('Point'), ...point.fields }),
      ]).ast,
    ]
    const identity = { [name]: 'ID', id: 1 }
    expect(holdWritten(place, { ...identity, x: 2, y: 3 })).toStrictEqual(
      Result.succeed(Option.some(identity)),
    )
    expect(readWhole(place, { ...identity, x: Option.some(2), y: 3 })).toStrictEqual(
      Result.succeed(identity),
    )
  },
)

const narrow = Schema.Struct({ held: Schema.Option(Schema.NullOr(Schema.Int)) })
const wide = Schema.Struct({ ...narrow.fields, extra: Schema.optionalKey(Schema.String) })
const declared = { held: Option.some(null) }
const excess = { ...declared, extra: 'hidden' }
const nested = (schema: typeof narrow | typeof wide) =>
  Schema.Struct({ rows: Schema.Array(Schema.Option(schema)) })

it.each([
  { source: narrow, target: wide, input: excess, expected: declared },
  {
    source: nested(narrow),
    target: nested(wide),
    input: { rows: [Option.some(excess)] },
    expected: { rows: [Option.some(declared)] },
  },
])(
  'a wider destination cannot restore an excess key in case %#',
  ({ source, target, input, expected }) => {
    const read = Result.getOrThrow(readWhole([source.ast], input))
    expect(holdWritten([target.ast], read)).toStrictEqual(Result.succeed(Option.some(expected)))
  },
)
