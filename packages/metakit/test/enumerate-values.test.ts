/**
 * `enumerateForSchema`: every value of a Schema up to a
 * size, in size order, each once, with the values it refuses beside them
 * when asked. `pnpm mutate packages/metakit/test/enumerate-values.mutations.ts`.
 */
import { isDeepStrictEqual } from 'node:util'
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { enumerateForSchema, type EnumerateOptions } from '../src/conformanceEnumerate.js'

const MAX = Number.MAX_SAFE_INTEGER

/** The values given, compared strictly: a key holding `undefined` is not a key left out, and `-0` is not `0`. */
const given = (schema: Schema.Top, options: EnumerateOptions) => {
  const values = enumerateForSchema(schema, options).map(each => each.value)
  return (value: unknown): boolean => values.some(each => isDeepStrictEqual(each, value))
}

describe('enumerateForSchema', () => {
  it('gives every value of a nullable integer up to size one, plainest first', () => {
    const values = enumerateForSchema(Schema.NullOr(Schema.Int), { size: 1 })
    expect(values.map(each => each.size)).toEqual(
      values.map(each => each.size).sort((left, right) => left - right),
    )
    expect(values[0]).toEqual({ value: 0, size: 0 })
    // Size zero is the plainest value alone; each other atom is one step from it.
    expect(enumerateForSchema(Schema.NullOr(Schema.Int), { size: 0 })).toEqual([
      { value: 0, size: 0 },
    ])
    const admitted = values.map(each => each.value).filter(Schema.is(Schema.NullOr(Schema.Int)))
    expect(admitted.map(each => (Object.is(each, -0) ? '-0' : each))).toEqual([
      0,
      '-0',
      MAX,
      -MAX,
      null,
    ])
  })

  it('varies two positions together at size two, a key left out among them', () => {
    const State = Schema.Struct({
      a: Schema.optionalKey(Schema.NullOr(Schema.Int)),
      b: Schema.optional(Schema.Int),
    })
    const two = given(State, { size: 2 })
    expect(two({})).toBe(true)
    expect(two({ a: null, b: undefined })).toBe(true)
    expect(two({ a: null, b: MAX })).toBe(true)
    expect(given(State, { size: 1 })({})).toBe(false)
  })

  it('gives, when asked, values the Schema refuses and an undeclared key it admits', () => {
    const State = Schema.Struct({ a: Schema.Int })
    const outside = given(State, { size: 1, outside: true })
    expect(outside({ a: null })).toBe(true)
    expect(outside({ a: Option.some(0) })).toBe(true)
    expect(outside({})).toBe(true)
    expect(outside({ a: 0, undeclared: 0 })).toBe(true)
    expect(given(State, { size: 1 })({ a: null })).toBe(false)
  })

  it('reaches into an Option, a list and a record', () => {
    const State = Schema.Struct({
      o: Schema.Option(Schema.Int),
      l: Schema.Array(Schema.Int),
      r: Schema.Record(Schema.String, Schema.Int),
    })
    const two = given(State, { size: 2 })
    expect(two({ o: Option.some(-0), l: [], r: {} })).toBe(true)
    expect(two({ o: Option.none(), l: [0, 0], r: {} })).toBe(true)
    expect(two({ o: Option.none(), l: [], r: { k: 0 } })).toBe(true)
  })

  it('gives a record an entry under each of its index signatures', () => {
    const notes = Schema.Record(Schema.TemplateLiteral(['note_', Schema.String]), Schema.String)
    const counts = Schema.Record(Schema.TemplateLiteral(['n_', Schema.String]), Schema.Int)
    const record = Schema.StructWithRest(Schema.Struct({}), [notes, counts])
    const texts = Schema.Record(Schema.String, Schema.NullOr(Schema.Int))
    const shared = Schema.StructWithRest(Schema.Struct({}), [texts, counts])
    const entries = (schema: Schema.Codec<Readonly<Record<string, unknown>>>) =>
      enumerateForSchema(schema, { size: 2 })
        .filter(({ value }) => Schema.is(schema)(value))
        .flatMap(({ value }) =>
          typeof value === 'object' && value !== null ? Object.entries(value) : [],
        )
    const under = (prefix: string, found: ReadonlyArray<readonly [string, unknown]>) =>
      found.filter(([key]) => key.startsWith(prefix)).map(([, value]) => value)
    expect(under('note_', entries(record)).length).toBeGreaterThan(0)
    expect(under('n_', entries(record))).toContain(0)
    expect(under('k', entries(shared))).toContain(null)
    expect(under('n_', entries(shared))).toContain(0)
  })
})
