import { Option, Schema, SchemaAST } from 'effect'
import { expect, it } from 'vitest'
import { intersectDeclarations } from '../src/placeIntersection.js'

const XOnly = Schema.Struct({ x: Schema.Int })
const XMaybeY = Schema.Struct({ x: Schema.Int, y: Schema.optionalKey(Schema.Int) })
const XY = Schema.Struct({ x: Schema.Int, y: Schema.Int })
const OnlyFirst = Schema.Union([XOnly, XY])
const Both = Schema.Union([XY, XMaybeY])
const values = [XOnly, XMaybeY, OnlyFirst, Both]

it('keeps a witness for each ordered triple of the parsed-read fixtures', () => {
  const samples = [
    {},
    { x: 1 },
    { x: 1, y: 2 },
    { x: 1, y: 'extra' },
    { x: 1, y: undefined },
    { x: 0.5, y: 1 },
  ]
  for (const a of values)
    for (const b of values)
      for (const c of values) {
        const declarations = [a, b, c]
        const raw = Option.getOrThrow(intersectDeclarations(declarations.map(s => s.ast)))
        const witness = declarations.find(s => s.ast === raw)
        if (!witness) throw new Error('the intersection must reuse a declaration')
        const accepts = Schema.is(witness)
        for (const sample of samples) {
          expect(accepts(sample)).toBe(declarations.every(s => Schema.is(s)(sample)))
        }
        if (declarations.some(s => s !== XOnly)) expect(raw).not.toBe(XOnly.ast)
      }
})

it('keeps the stored declaration even when the parser projects a field away', () => {
  const s = Schema.StructWithRest(Schema.Struct({}), [
    Schema.Record(Schema.String, XY),
    Schema.Record(Schema.String, XOnly),
  ])
  const input = { key: { x: 1, y: 2 } }
  expect(Schema.is(s)(input)).toBe(true)
  expect(Schema.is(s)({ key: { x: 1 } })).toBe(false)
  expect(Schema.decodeUnknownSync(s)(input)).toEqual({ key: { x: 1 } })
  expect(Option.getOrThrow(intersectDeclarations([XY.ast, XOnly.ast]))).toBe(XY.ast)
})

it('compares unchecked optional and required fields in the right direction', () => {
  const optional = Schema.Struct({ x: Schema.optionalKey(Schema.Number) })
  const required = Schema.Struct({ x: Schema.Number })
  for (const pair of [
    [optional, required],
    [required, optional],
  ]) {
    expect(Option.getOrThrow(intersectDeclarations(pair.map(s => s.ast)))).toBe(required.ast)
  }
})

it('compares own fields even when their names are inherited by ordinary objects', () => {
  const base = Schema.Struct({ constructor: Schema.String })
  const full = Schema.Struct({ constructor: Schema.String, ['__proto__']: Schema.Int })
  expect(Option.getOrThrow(intersectDeclarations([base.ast, full.ast]))).toBe(full.ast)
})

it('declines competing witnesses that accept the same values but give y different types', () => {
  const other = Schema.Union([XOnly, Schema.Struct({ x: Schema.Int, y: Schema.String })])
  for (const pair of [
    [OnlyFirst, other],
    [other, OnlyFirst],
  ]) {
    expect(intersectDeclarations(pair.map(s => s.ast))).toEqual(Option.none())
  }
})

it('a check may distinguish the optional context even when its identity is shared', () => {
  let calls = 0
  const checked = Schema.Number.check(
    Schema.makeFilter((_, ast) => {
      calls++
      return !SchemaAST.isOptional(ast)
    }),
  )
  const required = Schema.Struct({ x: checked })
  const optional = Schema.Struct({ x: Schema.optionalKey(checked) })
  expect(intersectDeclarations([required.ast, optional.ast])).toEqual(Option.none())
  expect(calls).toBe(0)
  expect(Schema.is(required)({ x: 1 })).toBe(true)
  expect(Schema.is(optional)({ x: 1 })).toBe(false)
})

it('reuses an opaque declaration by identity and treats only unconstrained unknown as neutral', () => {
  const step = Schema.Option(XY)
  for (const types of [
    [step, step],
    [Schema.Unknown, step],
    [step, Schema.Unknown],
  ]) {
    expect(Option.getOrThrow(intersectDeclarations(types.map(s => s.ast)))).toBe(step.ast)
  }
  const checked = Schema.Unknown.check(
    Schema.makeFilter(() => {
      throw new Error('called a check')
    }),
  )
  expect(intersectDeclarations([checked.ast, step.ast])).toEqual(Option.none())
})

it.each([
  ['distinct scalar declarations', Schema.Number, Schema.Int],
  ['conflicting fields', Schema.Struct({ x: Schema.String }), Schema.Struct({ x: Schema.Number })],
  [
    'a required field conflicting with an optional one',
    Schema.Struct({ x: Schema.Number }),
    Schema.Struct({ x: Schema.optionalKey(Schema.String) }),
  ],
  ['absent constraints', XOnly, Schema.Struct({ q: Schema.Int })],
  ['nested objects', Schema.Struct({ x: XOnly }), Schema.Struct({ x: XY })],
  ['an empty struct', Schema.Struct({}), XOnly],
  ['an exclusive union', Schema.Union([XOnly, XY], { mode: 'oneOf' }), XY],
  [
    'an index signature',
    Schema.StructWithRest(XOnly, [Schema.Record(Schema.String, Schema.Int)]),
    XY,
  ],
  [
    'a suspension',
    Schema.suspend(() => {
      throw new Error('called a suspension')
    }),
    XY,
  ],
] as const)('declines %s', (_, a, b) => {
  expect(intersectDeclarations([a.ast, b.ast])).toEqual(Option.none())
})
