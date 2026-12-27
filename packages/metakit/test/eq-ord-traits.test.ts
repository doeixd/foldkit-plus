import { Array as Arr, Option, Result, Schema } from 'effect'
import { describe, expect, test } from 'vitest'
import { valuesForSchema } from '../src/conformance.js'
import * as Text from '../src/domain/text.js'
import { Eq, Expr, Ord, Path, Str } from '../src/index.js'

type AnyCodec = Schema.Codec<unknown, unknown, never, never>

const eqCases: ReadonlyArray<readonly [name: string, schema: AnyCodec]> = [
  ['Int', Schema.Int],
  ['Finite', Schema.Finite],
  ['Text.schema', Text.schema],
  ['Boolean', Schema.Boolean],
  ['NullOr(Int)', Schema.NullOr(Schema.Int)],
  ['Option(Text.schema)', Schema.Option(Text.schema)],
  ['Struct({ id: Text.schema, n: Int })', Schema.Struct({ id: Text.schema, n: Schema.Int })],
  ['Array(Int)', Schema.Array(Schema.Int)],
  ['Tuple([Int, Text.schema])', Schema.Tuple([Schema.Int, Text.schema])],
  ['Literals(["a", "b", "c"])', Schema.Literals(['a', 'b', 'c'])],
  ['Union([Int, Text.schema])', Schema.Union([Schema.Int, Text.schema])],
  ['non-cyclic suspend(Int)', Schema.suspend(() => Schema.Int)],
]

describe('Eq.equivalence', () => {
  test.each(eqCases)('agrees with Eq.is on all generated pairs for %s', (_name, schema) => {
    const eq = Eq.equivalence(schema)
    const pair = Path.forSchema(Schema.Struct({ a: schema, b: schema }))
    const isEqual = Eq.is(pair.a, pair.b)
    const { values } = valuesForSchema(schema, { count: 16, seed: 7 })
    expect(values.length).toBeGreaterThan(0)
    for (const a of values) {
      expect(eq(a, a)).toBe(true)
      for (const b of values) {
        const expected = Expr.eval(isEqual, { a, b })
        expect(eq(a, b)).toBe(expected)
        expect(eq(b, a)).toBe(expected)
      }
    }
  })

  test('handles -0 === 0, lone surrogates, Option, null/undefined, and Array.dedupeWith', () => {
    const numEq = Eq.equivalence(Schema.Finite)
    expect(numEq(-0, 0)).toBe(true)
    expect(numEq(0, -0)).toBe(true)
    expect(numEq(1, 2)).toBe(false)

    const textEq = Eq.equivalence(Text.schema)
    expect(textEq('\uD800', '\uFFFD')).toBe(true)
    expect(textEq('\uD800', '\uD801')).toBe(true)
    expect(textEq('a', 'b')).toBe(false)

    const optEq = Eq.equivalence(Schema.Option(Text.schema))
    expect(optEq(Option.none(), Option.none())).toBe(true)
    expect(optEq(Option.none(), Option.some('a'))).toBe(false)
    expect(optEq(Option.some('\uD800'), Option.some('\uFFFD'))).toBe(true)

    const structEq = Eq.equivalence(Schema.Struct({ id: Text.schema, n: Schema.Finite }))
    expect(structEq({ id: '\uD800', n: -0 }, { id: '\uFFFD', n: 0 })).toBe(true)
    expect(structEq({ id: 'a', n: 1 }, { id: 'a', n: 2 })).toBe(false)

    const nullishEq = Eq.equivalence(Schema.NullishOr(Schema.Int))
    expect(nullishEq(undefined, null)).toBe(true)
    expect(nullishEq(null, undefined)).toBe(true)
    expect(nullishEq(null, 0)).toBe(false)

    const deduped = Arr.dedupeWith(
      [
        { id: '\uD800', n: -0 },
        { id: '\uFFFD', n: 0 },
        { id: 'x', n: 1 },
      ],
      structEq,
    )
    expect(deduped).toHaveLength(2)
  })

  // Values as a place stores them, in every form the Schema admits: drawn ones never leave a key
  // undeclared, or hold one absence two ways.
  const Note = Schema.Struct({
    n: Schema.optionalKey(Schema.Int),
    t: Schema.optional(Text.schema),
    o: Schema.Option(Schema.Finite),
  })
  const extra = { o: Option.none(), more: 1 }
  const notes: ReadonlyArray<unknown> = [
    { o: Option.none() },
    { o: Option.none(), t: undefined },
    extra,
    { o: Option.some(-0) },
    { o: Option.some(0), t: '\uD800' },
    { o: Option.some(0), t: '\uFFFD' },
    { o: Option.some(0), n: 1 },
  ]
  const storedCases: ReadonlyArray<readonly [string, Schema.Top, ReadonlyArray<unknown>]> = [
    ['a record', Note, notes],
    ['a record in a list', Schema.Array(Note), notes.map(note => [note])],
    ['a record in an Option', Schema.Option(Note), [Option.none(), ...notes.map(Option.some)]],
    ['a record in a record', Schema.Struct({ in: Note }), notes.map(note => ({ in: note }))],
    [
      'a union two members of which read a value apart',
      Schema.Union([
        Schema.Struct({ x: Schema.optionalKey(Schema.Int) }),
        Schema.Struct({ y: Schema.optionalKey(Schema.Int) }),
      ]),
      [{}, { x: 1 }, { y: 1 }],
    ],
  ]

  test.each(storedCases)(
    'agrees with Eq.is on every stored form of %s',
    (_name, schema, values) => {
      const eq = Eq.equivalence(schema)
      const pair = Path.forSchema(Schema.Struct({ a: schema, b: schema }))
      const isEqual = Eq.is(pair.a, pair.b)
      for (const a of values)
        for (const b of values)
          Result.match(Expr.evalResult(isEqual, { a, b }), {
            onSuccess: expected => expect(eq(a, b)).toBe(expected),
            onFailure: () => expect(() => eq(a, b)).toThrow(/\[metakit\] Eq\.equivalence:/),
          })
    },
  )

  test('calls one absence held two ways equal, and leaves an undeclared key out', () => {
    const eq = Eq.equivalence(Note)
    expect(eq({ o: Option.none() }, { o: Option.none(), t: undefined })).toBe(true)
    expect(eq({ o: Option.none() }, extra)).toBe(true)
    expect(eq({ o: Option.none() }, { o: Option.none(), n: 1 })).toBe(false)
  })

  test('throws at definition time for schemas that admit refused or unsupported values', () => {
    interface CyclicNode {
      readonly next?: CyclicNode
    }
    const Cyclic: Schema.Schema<CyclicNode> = Schema.Struct({
      next: Schema.optionalKey(Schema.suspend(() => Cyclic)),
    })

    const refused: ReadonlyArray<readonly [string, Schema.Top]> = [
      ['Schema.Number (admits NaN)', Schema.Number],
      ['Schema.String (admits NUL)', Schema.String],
      ['Literal with NUL', Schema.Literal('a\u0000b')],
      ['Literal bigint', Schema.Literal(1n)],
      ['Schema.Date', Schema.Date],
      ['Schema.Record', Schema.Record(Text.schema, Schema.Int)],
      ['Schema.Any', Schema.Any],
      ['Schema.Unknown', Schema.Unknown],
      ['Schema.Never', Schema.Never],
      ['cyclic Suspend', Cyclic],
      ['NullOr(Number)', Schema.NullOr(Schema.Number)],
      ['Option(String)', Schema.Option(Schema.String)],
      ['Struct with String', Schema.Struct({ s: Schema.String })],
      ['Array(Number)', Schema.Array(Schema.Number)],
      ['Tuple with Number', Schema.Tuple([Schema.Int, Schema.Number])],
    ]

    for (const [label, schema] of refused) {
      expect(() => Eq.equivalence(schema), label).toThrow(/\[metakit\] Eq\.equivalence:/)
    }
  })
})

const numberOrdCases: ReadonlyArray<readonly [name: string, schema: AnyCodec]> = [
  ['Int', Schema.Int],
  ['Finite', Schema.Finite],
  ['Literals([1, 2, 3])', Schema.Literals([1, 2, 3])],
  ['non-cyclic suspend(Int)', Schema.suspend(() => Schema.Int)],
]

const textOrdCases: ReadonlyArray<readonly [name: string, schema: AnyCodec]> = [
  ['Text.schema', Text.schema],
  ['Literals(["a", "b", "c"])', Schema.Literals(['a', 'b', 'c'])],
  ['non-cyclic suspend(Text.schema)', Schema.suspend(() => Text.schema)],
]

describe('Ord.order', () => {
  test.each(numberOrdCases)(
    'agrees with Ord.lt and Eq.is on all generated pairs for %s',
    (_name, schema) => {
      const ord = Ord.order(schema)
      const { values } = valuesForSchema(schema, { count: 16, seed: 11 })
      expect(values.length).toBeGreaterThan(0)
      for (const a of values as ReadonlyArray<number>) {
        expect(ord(a, a)).toBe(0)
        for (const b of values as ReadonlyArray<number>) {
          const lt = Expr.eval(Ord.lt(a, b), {})
          const eq = Expr.eval(Eq.is(a, b), {})
          const expected = lt === true ? -1 : eq === true ? 0 : 1
          expect(ord(a, b)).toBe(expected)
        }
      }
    },
  )

  test.each(textOrdCases)(
    'agrees with Str.lt and Eq.is on all generated pairs for %s',
    (_name, schema) => {
      const ord = Ord.order(schema)
      const { values } = valuesForSchema(schema, { count: 16, seed: 13 })
      expect(values.length).toBeGreaterThan(0)
      for (const a of values as ReadonlyArray<string>) {
        expect(ord(a, a)).toBe(0)
        for (const b of values as ReadonlyArray<string>) {
          const lt = Expr.eval(Str.lt(a, b), {})
          const eq = Expr.eval(Eq.is(a, b), {})
          const expected = lt === true ? -1 : eq === true ? 0 : 1
          expect(ord(a, b)).toBe(expected)
        }
      }
    },
  )

  test('orders a tuple and a struct by the parts their Schema declares, in that order', () => {
    const pair = Ord.order(Schema.Tuple([Schema.Int, Text.schema]))
    expect(pair([1, 'b'], [2, 'a'])).toBe(-1)
    expect(pair([1, 'b'], [1, 'a'])).toBe(1)
    expect(pair([1, 'a'], [1, 'a'])).toBe(0)
    // Declared `z` first: neither the names nor the values as built say so.
    const struct = Ord.order(Schema.Struct({ z: Schema.Int, a: Schema.Int }))
    expect(struct({ a: 9, z: 1 }, { a: 0, z: 2 })).toBe(-1)
    expect(struct({ a: 9, z: 1 }, { a: 0, z: 1 })).toBe(1)
  })

  test('orders booleans, handles -0 === 0, code-point order, lone surrogates, and Array.sort', () => {
    const boolOrd = Ord.order(Schema.Boolean)
    expect(boolOrd(false, false)).toBe(0)
    expect(boolOrd(true, true)).toBe(0)
    expect(boolOrd(false, true)).toBe(-1)
    expect(boolOrd(true, false)).toBe(1)

    const numOrd = Ord.order(Schema.Finite)
    expect(numOrd(-0, 0)).toBe(0)
    expect(numOrd(0, -0)).toBe(0)

    const textOrd = Ord.order(Text.schema)
    // U+E000 (0xE000) < U+1F600 (😀) by code point, opposite of UTF-16 `<`.
    expect(textOrd('\uE000', '😀')).toBe(-1)
    expect(textOrd('😀', '\uE000')).toBe(1)
    expect(Expr.eval(Str.lt('\uE000', '😀'), {})).toBe(true)

    // Lone surrogates normalize to U+FFFD as Str.lt / Eq.is do.
    expect(textOrd('\uD800', '\uFFFD')).toBe(0)
    expect(textOrd('\uD800', '\uD801')).toBe(0)

    // Prefix length ordering.
    expect(textOrd('a', 'ab')).toBe(-1)
    expect(textOrd('ab', 'a')).toBe(1)

    expect(Arr.sort(['😀', 'a', '\uE000', 'ab'], textOrd)).toEqual(['a', 'ab', '\uE000', '😀'])
  })

  test('throws at definition time for schemas that admit absent, refused, or non-orderable values', () => {
    const DirectCycle: Schema.Top = Schema.suspend(() => DirectCycle)

    const refused: ReadonlyArray<readonly [string, Schema.Top]> = [
      ['Schema.Number (admits NaN)', Schema.Number],
      ['Schema.String (admits NUL)', Schema.String],
      ['Literal with NUL', Schema.Literal('a\u0000b')],
      ['Literal bigint', Schema.Literal(1n)],
      ['NullOr(Int)', Schema.NullOr(Schema.Int)],
      ['Option(Int)', Schema.Option(Schema.Int)],
      ['OptionFromNullOr(Int)', Schema.OptionFromNullOr(Schema.Int)],
      ['UndefinedOr(Int)', Schema.UndefinedOr(Schema.Int)],
      ['optionalKey(Int)', Schema.optionalKey(Schema.Int)],
      [
        'Struct with a nullable field',
        Schema.Struct({ id: Text.schema, n: Schema.NullOr(Schema.Int) }),
      ],
      ['Struct with an optional field', Schema.Struct({ n: Schema.optionalKey(Schema.Int) })],
      ['Array(Int)', Schema.Array(Schema.Int)],
      ['Tuple([Int, Number])', Schema.Tuple([Schema.Int, Schema.Number])],
      ['Tuple with an optional element', Schema.Tuple([Schema.optionalKey(Schema.Int)])],
      ['Union([Int, Text.schema])', Schema.Union([Schema.Int, Text.schema])],
      ['Schema.Date', Schema.Date],
      ['Option(NullOr(Int))', Schema.Option(Schema.NullOr(Schema.Int))],
      ['NullOr(Option(Int))', Schema.NullOr(Schema.Option(Schema.Int))],
      ['Option(Option(Int))', Schema.Option(Schema.Option(Schema.Int))],
      ['Union([Option(Int), Int])', Schema.Union([Schema.Option(Schema.Int), Schema.Int])],
      ['Schema.Any', Schema.Any],
      ['Schema.Unknown', Schema.Unknown],
      ['cyclic Suspend', DirectCycle],
    ]

    for (const [label, schema] of refused) {
      expect(() => Ord.order(schema), label).toThrow(/\[metakit\] Ord\.order:/)
    }
  })
})
