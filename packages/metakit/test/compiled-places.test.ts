import { Option, Schema } from 'effect'
import { expect, it, vi } from 'vitest'
import { Arr, Eq, Expr, Path } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import { insideKeyed, keyedByOptionField } from '../src/passes/heldAsts.js'

const plain = Schema.Record(
  Schema.TemplateLiteral(['p_', Schema.String]),
  Schema.Struct({ value: Schema.Int }),
)
const tagged = Schema.Record(
  Schema.TemplateLiteral(['p_', Schema.String]),
  Schema.TaggedStruct('Some', { value: Schema.Int }),
)
const options = Schema.Record(
  Schema.TemplateLiteral(['o_', Schema.String]),
  Schema.Option(Schema.Int),
)
const payload = { _tag: 'Some', value: 7 } as const
const input = { p_a: payload, o_a: Option.some(5) }
const encoded = { p_a: payload, o_a: { _tag: 'Some', value: 5 } } as const

it.each([
  ['extra tag, plain first', [plain, options]],
  ['extra tag, Option first', [options, plain]],
  ['explicit tag, plain first', [tagged, options]],
  ['explicit tag, Option first', [options, tagged]],
] as const)('keeps plain and Option keys apart: %s', (_, declarations) => {
  const schema = Schema.StructWithRest(Schema.Struct({}), declarations)
  const root = Path.forSchema(schema)
  expect(Schema.is(schema)(input)).toBe(true)
  const plainValue = root['p_a']!
  const nested = plainValue.value
  const option = root['o_a']!
  // A record reads as the fields its Schema declares.
  const read = declarations.includes(tagged) ? payload : { value: 7 }
  expect(Expr.evaluate(plainValue, input)).toStrictEqual(read)
  expect(Expr.evaluate(nested, input)).toBe(7)
  expect(Expr.evaluate(option, input)).toBe(5)
  expect(Compile.expr(plainValue)(encoded)).toStrictEqual({ ok: true, value: read })
  expect(Compile.expr(nested)(encoded)).toStrictEqual({ ok: true, value: 7 })
  expect(Compile.expr(option)(encoded)).toStrictEqual({ ok: true, value: 5 })

  const items = Path.forSchema(Schema.Struct({ items: Schema.Array(schema) })).items
  const matches = Arr.any(items, item => Eq.is(item['p_a']!.value, 7))
  expect(Expr.evaluate(matches, { items: [input] })).toBe(true)
  expect(Compile.expr(matches)({ items: [encoded] })).toEqual({ ok: true, value: true })
})

const refuse = (detail: string): never => {
  throw new Error(detail)
}
it('recognizes an Option key field only under the matching template', () => {
  const rows = Schema.Array(Schema.StructWithRest(Schema.Struct({ id: Schema.String }), [options]))
  expect(keyedByOptionField(refuse, [rows.ast], 'id')).toBe(false)
  expect(keyedByOptionField(refuse, [rows.ast], 'o_id')).toBe(true)
})

it('only a write descending through a matching keyed list is inside the list', () => {
  const items = Arr.keyed(Schema.Struct({ id: Schema.String }), row => row.id)
  const indexed = Schema.Record(Schema.TemplateLiteral(['k_', Schema.String]), items)
  const state = Schema.StructWithRest(Schema.Struct({}), [plain, indexed])
  expect(insideKeyed(refuse, state.ast, ['p_a', 'value'])).toBe(false)
  expect(insideKeyed(refuse, state.ast, ['k_a'])).toBe(false)
  expect(insideKeyed(refuse, state.ast, ['k_a', '0', 'id'])).toBe(true)
})

it('refuses an unsupported projected read before consulting a key predicate', () => {
  const predicate = vi.fn((key: string) => key.length > 0)
  const schema = Schema.Record(Schema.String.check(Schema.makeFilter(predicate)), Schema.Int)
  const path = Path.compose(
    Path.forSchema(schema),
    Path.make<typeof schema.Type, number | null>(['amount']),
  )
  expect(() => Compile.expr(path)).toThrow(LowerUnsupportedError)
  expect(() => Compile.expr(path)).toThrow(/amount.*checked or non-string record keys/)
  expect(predicate).not.toHaveBeenCalled()
})

it.each([
  ['an empty struct', Schema.Struct({}), { _tag: 'None' }],
  ['a value', Schema.Struct({ value: Schema.Int }), payload],
  [
    'an optional neighbour',
    Schema.Struct({ value: Schema.Int, label: Schema.optionalKey(Schema.String) }),
    payload,
  ],
] as const)('refuses an extra Option tag on %s', (_, other, value) => {
  const schema = Schema.Struct({ entry: Schema.Union([Schema.Option(Schema.Int), other]) })
  expect(Schema.is(schema)({ entry: value })).toBe(true)
  const reason = /union mixing Option with a struct tagged Some or None/
  expect(() => Path.forSchema(schema).entry).toThrow(reason)
  expect(() =>
    Path.compose(Path.forSchema(schema), Path.field<typeof schema.Type, 'entry'>('entry')),
  ).toThrow(reason)
})

it('preserves plain alternatives that rule out a page Option', () => {
  const schema = Schema.Struct({
    entry: Schema.Union([
      Schema.Option(Schema.Int),
      Schema.Struct({ name: Schema.String }),
      Schema.TaggedStruct('Other', { value: Schema.Int }),
    ]),
  })
  const path = Path.forSchema(schema).entry
  const compiled = Compile.expr(path)
  for (const entry of [{ name: 'blue' }, { _tag: 'Other', value: 5 }] as const) {
    expect(Expr.evaluate(path, { entry })).toStrictEqual(entry)
    expect(compiled({ entry })).toStrictEqual({ ok: true, value: entry })
  }
})
