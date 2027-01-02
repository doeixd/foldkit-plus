/**
 * W4 step C2's probe of Effect's `SchemaRepresentation` (decision row 8 of the
 * MetaKit plan): what it writes for the Schemas a definition's interface would
 * name. Each assertion records a finding, so a change in Effect fails here.
 */
import { Schema, SchemaRepresentation } from 'effect'
import { describe, expect, it } from 'vitest'
import { Money, Text } from '../src/domain.js'

const json = (schema: Schema.Top): Schema.Json =>
  SchemaRepresentation.toJson(SchemaRepresentation.toRepresentation(schema.ast))

/** The JSON with every `annotations` record removed: what is left once documentation is dropped. */
const bare = (value: Schema.Json): Schema.Json => {
  if (Array.isArray(value)) return value.map(bare)
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'annotations')
      .map(([key, field]) => [key, bare(field)]),
  )
}

const isInt = {
  _tag: 'Filter',
  representation: { id: 'effect/schema/isInt', payload: null },
  annotations: { expected: 'an integer', arbitraryConstraint: { number: 'integer' } },
  aborted: false,
}
const int = { _tag: 'Number', checks: [isInt] }

const field = (name: string, type: unknown, isOptional = false) => ({
  name: { type: 'string', value: name },
  type,
  isOptional,
  isMutable: false,
})

describe('SchemaRepresentation.toJson (Effect 4.1)', () => {
  it('writes two structurally equal Schemas built apart to equal JSON', () => {
    const build = () => Schema.Struct({ a: Schema.Int, b: Schema.optional(Schema.String) })
    expect(json(build())).toEqual(json(build()))
  })

  it('keeps the order fields were declared in', () => {
    expect(json(Schema.Struct({ a: Schema.Int, b: Schema.Int }))).not.toEqual(
      json(Schema.Struct({ b: Schema.Int, a: Schema.Int })),
    )
  })

  it('writes Schema.Int as a number with the identified check effect/schema/isInt', () => {
    expect(json(Schema.Int)).toEqual({ representation: int, references: {} })
  })

  it('writes NullOr as a union with Null', () => {
    expect(json(Schema.NullOr(Schema.Int))).toEqual({
      representation: { _tag: 'Union', checks: [], types: [int, { _tag: 'Null', checks: [] }] },
      references: {},
    })
  })

  it('marks an optional key, and writes optional as a union with Undefined', () => {
    const text = { _tag: 'String', checks: [] }
    expect(json(Schema.Struct({ b: Schema.optionalKey(Schema.String) }))).toEqual({
      representation: {
        _tag: 'Objects',
        checks: [],
        propertySignatures: [field('b', text, true)],
        indexSignatures: [],
      },
      references: {},
    })
    expect(json(Schema.Struct({ b: Schema.optional(Schema.String) }))).toMatchObject({
      representation: {
        propertySignatures: [
          field('b', { _tag: 'Union', types: [text, { _tag: 'Undefined', checks: [] }] }, true),
        ],
      },
    })
  })

  it('writes a tagged union as a union of objects whose _tag is a literal', () => {
    const tagged = Schema.Union([
      Schema.TaggedStruct('A', { x: Schema.Int }),
      Schema.TaggedStruct('B', {}),
    ])
    const tag = (value: string) =>
      field('_tag', { _tag: 'Literal', checks: [], literal: { type: 'string', value } })
    expect(json(tagged)).toEqual({
      representation: {
        _tag: 'Union',
        checks: [],
        types: [
          {
            _tag: 'Objects',
            checks: [],
            propertySignatures: [tag('A'), field('x', int)],
            indexSignatures: [],
          },
          { _tag: 'Objects', checks: [], propertySignatures: [tag('B')], indexSignatures: [] },
        ],
      },
      references: {},
    })
  })

  it('writes documentation into the JSON', () => {
    expect(json(Schema.Int.annotate({ title: 'Quantity' }))).not.toEqual(json(Schema.Int))
    expect(bare(json(Schema.Int.annotate({ title: 'Quantity' })))).toEqual(bare(json(Schema.Int)))
  })

  it("holds Money's currency only in an annotation, so without annotations USD is EUR is Int", () => {
    const usd = json(Money.make('USD'))
    expect(usd).toMatchObject({
      representation: {
        checks: [
          { annotations: { 'metakit/domain': { kind: 'money', currency: 'USD', scale: 2 } } },
        ],
      },
    })
    expect(bare(usd)).toEqual(bare(json(Money.make('EUR'))))
    expect(bare(usd)).toEqual(bare(json(Schema.Int)))
  })

  it('throws, naming the place, for a check with no identity: any makeFilter', () => {
    const positive = Schema.Number.check(
      Schema.makeFilter((n: number) => (n > 0 ? undefined : 'not positive')),
    )
    const document = SchemaRepresentation.toRepresentation(positive.ast)
    expect(document.representation).toMatchObject({ _tag: 'Number' })
    const missing = 'Missing key\n  at ["representation"]["checks"][0]["representation"]'
    expect(() => SchemaRepresentation.toJson(document)).toThrow(missing)
  })

  it("writes a filter's representation annotation as its identity, as Text.schema's since C2", () => {
    expect(json(Text.schema)).toMatchObject({
      representation: { checks: [{ representation: { id: 'metakit/text/noNul', payload: null } }] },
    })
  })

  it('writes a transformation as its encoded side, with no trace of the decoding', () => {
    expect(bare(json(Schema.NumberFromString))).toEqual(bare(json(Schema.String)))
  })
})
