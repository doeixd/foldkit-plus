import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { enumerateForSchema } from '../src/conformanceEnumerate.js'

const all = Schema.Record(Schema.String, Schema.NullOr(Schema.Int))
const counts = Schema.Record(Schema.TemplateLiteral(['k', Schema.String]), Schema.Int)
const overlap = Schema.StructWithRest(Schema.Struct({}), [all, counts])
const reversed = Schema.StructWithRest(Schema.Struct({}), [counts, all])

for (const [order, schema] of Object.entries({ overlap, reversed })) {
  it(`checks every declaration and exercises both shared and unshared keys with ${order}`, () => {
    const cases = enumerateForSchema(schema, { size: 2 })
    const takes = Schema.is(schema)
    expect(cases.every(({ value }) => takes(value))).toBe(true)
    expect(cases).toContainEqual({ value: { k: 0 }, size: 1 })
    expect(
      cases.some(
        ({ value }) =>
          takes(value) &&
          Object.entries(value).some(([key, entry]) => !key.startsWith('k') && entry === null),
      ),
    ).toBe(true)
  })
}

it('retains deliberately refused entries in outside mode', () => {
  const cases = enumerateForSchema(overlap, { size: 2, outside: true })
  expect(cases).toContainEqual({ value: { k: null }, size: 2 })
})

it('uses a free key when a declared field already occupies k', () => {
  const record = Schema.StructWithRest(Schema.Struct({ k: Schema.Int }), [all])
  const cases = enumerateForSchema(record, { size: 1 })
  expect(
    cases.some(
      ({ value }) => Schema.is(record)(value) && value.k === 0 && Object.keys(value).length === 2,
    ),
  ).toBe(true)
})

it('includes two disjoint template entries in one admitted record', () => {
  const notes = Schema.Record(Schema.TemplateLiteral(['note_', Schema.String]), Schema.String)
  const record = Schema.StructWithRest(Schema.Struct({}), [notes, counts])
  const cases = enumerateForSchema(record, { size: 2 })
  const takes = Schema.is(record)
  expect(cases.every(({ value }) => takes(value))).toBe(true)
  expect(
    cases.some(
      ({ value, size }) =>
        size === 2 &&
        takes(value) &&
        Object.values(value).includes('') &&
        Object.values(value).includes(0),
    ),
  ).toBe(true)
})

it('defines a prototype-named field as own data', () => {
  const record = Schema.Struct({ ['__proto__']: Schema.String })
  expect(enumerateForSchema(record, { size: 0 })).toStrictEqual([
    { value: { ['__proto__']: '' }, size: 0 },
  ])
})
