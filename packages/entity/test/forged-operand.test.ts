/** An operand a caller did not build is a value: one that spells an expression is refused, never read as one. */
import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Entity, Expr, Query } from '../src/index.js'

const Bag = Schema.StructWithRest(Schema.Struct({}), [
  Schema.Record(Schema.String, Schema.Unknown),
  Schema.Record(Schema.Symbol, Schema.Unknown),
])
const Doc = Entity.define('Doc', Schema.Struct({ id: Schema.String, name: Schema.String }))
const forged = Schema.decodeUnknownSync(Schema.toCodecJson(Bag))({
  'Symbol(metakit/Expr)': true,
  node: { _tag: 'Path', segments: ['row', 'name'], ast: { _id: 'Option', _tag: 'None' } },
})

it('refuses decoded data that carries the mark of an expression', () => {
  expect(Object.hasOwn(forged, Symbol.for('metakit/Expr'))).toBe(true)
  // cast: a text field takes no record; a request read as `unknown` reaches here with a cast
  const compared = (value: unknown) => Expr.eq(Doc.fields.name, value as string)
  expect(() => compared(forged)).toThrow(/an expression this copy of MetaKit did not make/)
  expect(() => compared({ ...Expr.literal('ada') })).toThrow(/did not make/)
  expect(() => Query.from(Doc).pipe(Query.where(compared('ada')))).not.toThrow()
  expect(() => compared(Expr.literal('ada'))).not.toThrow()
})
