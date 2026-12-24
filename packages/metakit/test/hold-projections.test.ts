import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Node, Sets } from '../src/index.js'
import { NothingStood } from '../src/placeBefore.js'
import { writePlanOf } from '../src/writeHoldsOf.js'

const stored = (schema: Schema.Top, path: ReadonlyArray<string>, value: unknown) =>
  Option.getOrThrow(writePlanOf(schema.ast, path)).writeHolds.hold(value, NothingStood)
const eitherWay = (one: Schema.Top, other: Schema.Top) => {
  const wide = Schema.Record(Schema.String, one)
  const narrow = Schema.Record(Schema.TemplateLiteral(['o_', Schema.String]), other)
  return [
    Schema.StructWithRest(Schema.Struct({}), [wide, narrow]),
    Schema.StructWithRest(Schema.Struct({}), [narrow, wide]),
    Schema.StructWithRest(Schema.Struct({ o_a: other }), [wide]),
  ]
}

it('projects nested records onto all the declared keys in either order', () => {
  const one = Schema.Struct({ child: Schema.Struct({ x: Schema.Int }) })
  const other = Schema.Struct({ child: Schema.Struct({ y: Schema.Option(Schema.Int) }) })
  const written = { child: { x: 1, y: 2, extra: 3 }, extra: 4 }
  const expected = { child: { x: 1, y: Option.some(2) } }
  for (const schema of eitherWay(one, other)) {
    expect(Schema.is(schema)({ o_a: expected })).toBe(true)
    expect(stored(schema, [], { o_a: written })).toStrictEqual({ o_a: expected })
    expect(stored(schema, ['o_a'], written)).toStrictEqual(expected)
    expect(stored(schema, ['o_a', 'child'], written.child)).toStrictEqual(expected.child)
    expect(stored(schema, ['o_a', 'child', 'y'], 2)).toStrictEqual(Option.some(2))
    expect(stored(schema, ['o_a'], expected)).toBe(expected)
  }
})

it('a key required under one projection cannot be omitted by another', () => {
  const optional = Schema.Struct({ y: Schema.optionalKey(Schema.Int) })
  const required = Schema.Struct({ y: Schema.Int })
  for (const schema of eitherWay(optional, required)) {
    expect(Schema.is(schema)({ o_a: {} })).toBe(false)
    expect(Node.isRefusal(stored(schema, [], { o_a: { y: null } }))).toBe(true)
    expect(Node.isRefusal(stored(schema, ['o_a', 'y'], null))).toBe(true)
    expect(stored(schema, ['o_a'], { y: 7 })).toStrictEqual({ y: 7 })
  }
})

it('a shared nullable field still stores the literal null admitted by both declarations', () => {
  const bare = Schema.Struct({ n: Schema.NullOr(Schema.Int) })
  const wrapped = Schema.Struct({ n: Schema.NullOr(Schema.Option(Schema.Int)) })
  const input = { o_a: { n: null } }
  for (const schema of eitherWay(bare, wrapped)) {
    expect(Schema.is(schema)(input)).toBe(true)
    expect(stored(schema, [], input)).toStrictEqual(input)
    expect(stored(schema, ['o_a', 'n'], null)).toBeNull()
  }
})

it('three fields can share present integers even when only pairs share an absence', () => {
  const a = Schema.Record(
    Schema.String,
    Schema.Struct({ n: Schema.optionalKey(Schema.NullOr(Schema.Int)) }),
  )
  const b = Schema.Record(
    Schema.TemplateLiteral(['o_', Schema.String]),
    Schema.Struct({ n: Schema.optionalKey(Schema.UndefinedOr(Schema.Int)) }),
  )
  const c = Schema.Record(
    Schema.TemplateLiteral([Schema.String, '_a']),
    Schema.Struct({ n: Schema.NullishOr(Schema.Int) }),
  )
  const present = { o_a: { n: 7 } }
  for (const signatures of [
    [a, b, c],
    [a, c, b],
    [b, a, c],
    [b, c, a],
    [c, a, b],
    [c, b, a],
  ] as const) {
    const schema = Schema.StructWithRest(Schema.Struct({}), signatures)
    expect(Schema.is(schema)(present)).toBe(true)
    for (const child of [{}, { n: null }, { n: undefined }])
      expect(Schema.is(schema)({ o_a: child })).toBe(false)
    expect(stored(schema, [], present)).toBe(present)
    expect(Node.isRefusal(stored(schema, [], { o_a: { n: null } }))).toBe(true)
    expect(Node.isRefusal(stored(schema, ['o_a', 'n'], null))).toBe(true)
  }
})

it.each([
  ['an integer', Schema.Int],
  ['a nullable integer', Schema.NullOr(Schema.Int)],
  ['a set', Sets.of(Schema.Int)],
] as const)('a child held as an Option and %s fails when the writer is made', (_, plain) => {
  const wrapped = Schema.Struct({ x: Schema.Option(Schema.Int) })
  const other = Schema.Struct({ x: plain })
  for (const schema of eitherWay(wrapped, other))
    for (const path of [[], ['o_a'], ['o_a', 'x']])
      expect(() => writePlanOf(schema.ast, path)).toThrow('in different forms')
})
