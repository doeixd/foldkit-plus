/**
 * `typeAdmits` (the test a union's members are tried by where it holds an
 * `Option` beside others, `absenceWrite.optionBeside`) answers as
 * `Schema.is` on every Schema of the corpus and every value the corpus
 * draws, with no parser: each Schema is asked of its own values and of every
 * other Schema's.
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { valuesForSchema } from '../src/conformanceValues.js'
import { readWhole } from '../src/readBySchema.js'
import { admitsType, typeAdmits } from '../src/typeAdmits.js'

class Point extends Schema.Class<Point>('Point')({ x: Schema.Int }) {}
interface Tree {
  readonly value: number
  readonly kids: ReadonlyArray<Tree>
}
const Tree: Schema.Codec<Tree> = Schema.Struct({
  value: Schema.Number,
  kids: Schema.Array(Schema.suspend(() => Tree)),
})
const even = Schema.makeFilter((n: number) => n % 2 === 0)

const corpus: ReadonlyArray<readonly [string, Schema.Codec<unknown, unknown>]> = [
  ['Int', Schema.Int],
  ['Number', Schema.Number],
  ['even, by a filter with no identity', Schema.Number.check(even)],
  ['a filter group', Schema.Number.check(Schema.makeFilterGroup([Schema.isInt(), even]))],
  ['String of at least 2', Schema.String.check(Schema.isMinLength(2))],
  ['Boolean', Schema.Boolean],
  ['BigInt', Schema.BigInt],
  ['Symbol', Schema.Symbol],
  ['Null', Schema.Null],
  ['Undefined', Schema.Undefined],
  ['Unknown', Schema.Unknown],
  ['Void', Schema.Void],
  ['Never', Schema.Never],
  ['ObjectKeyword', Schema.ObjectKeyword],
  ['Literal', Schema.Literal('a')],
  ['Literals', Schema.Literals([1, 'b', true])],
  ['Enum', Schema.Enum({ A: 'a', B: 2 })],
  ['NumberFromString, its type side', Schema.NumberFromString],
  ['a flipped codec, its type side', Schema.flip(Schema.NumberFromString)],
  [
    'a union whose encoding checks its members',
    Schema.Union([Schema.Int, Schema.String]).pipe(
      Schema.encodeTo(
        Schema.Union([Schema.Int, Schema.String]).check(Schema.makeFilter(v => v !== 0)),
      ),
    ),
  ],
  ['an empty struct', Schema.Struct({})],
  [
    'a struct with optional and inherited names',
    Schema.Struct({
      a: Schema.Int,
      b: Schema.optionalKey(Schema.String),
      c: Schema.optional(Schema.Int),
      toString: Schema.optionalKey(Schema.String),
    }),
  ],
  ['Array', Schema.Array(Schema.Int)],
  [
    'a tuple with an optional element',
    Schema.Tuple([Schema.String, Schema.optionalKey(Schema.Int)]),
  ],
  [
    'a tuple with a rest and a tail',
    Schema.TupleWithRest(Schema.Tuple([Schema.String]), [Schema.Int, Schema.Boolean]),
  ],
  ['NullOr', Schema.NullOr(Schema.Int)],
  ['UndefinedOr', Schema.UndefinedOr(Schema.String)],
  ['a union', Schema.Union([Schema.Int, Schema.String, Schema.Struct({ a: Schema.Int })])],
  ['a union two of whose members admit a value', Schema.Union([Schema.Int, Schema.Number])],
  ['a oneOf union', Schema.Union([Schema.Int, Schema.Number], { mode: 'oneOf' })],
  ['Option', Schema.Option(Schema.Int)],
  ['Date', Schema.Date],
  ['a Class', Point],
  ['ReadonlySet', Schema.ReadonlySet(Schema.Int)],
  ['a recursive struct', Tree],
]

const adversarial: ReadonlyArray<unknown> = [
  null,
  undefined,
  0,
  -0,
  1,
  1.5,
  NaN,
  Infinity,
  '',
  'a',
  'ab',
  '1',
  true,
  false,
  1n,
  Symbol.for('s'),
  [],
  [1],
  ['a', 1, true],
  ['a', true],
  ['a', 1],
  {},
  { a: 1 },
  { a: 1, b: 2 },
  { a: 1, c: undefined },
  { a: 1, toString: 'x' },
  Object.create({ a: 1 }),
  () => 1,
  Option.none(),
  Option.some(1),
  Option.some('x'),
  new Date(0),
  new Point({ x: 1 }),
  { x: 1 },
  Object.assign([1], { a: 1, x: 1, value: 1, kids: [] }),
  new Set([1]),
  new Set(['x']),
  { value: 1, kids: [{ value: 2, kids: [] }] },
  { value: 1, kids: [{ value: 'x', kids: [] }] },
]

const values: ReadonlyArray<unknown> = [
  ...adversarial,
  ...corpus.flatMap(
    ([, schema]) => valuesForSchema(schema, { seed: 7, count: 12, size: 3 }).values,
  ),
]

describe('typeAdmits answers as Schema.is with no parser', () => {
  it.each(corpus)('%s', (_, schema) => {
    const plain = typeAdmits(schema.ast)
    const is = Schema.is(schema)
    const disagree = values.filter(value => plain(value) !== is(value))
    expect(disagree).toEqual([])
    // Both answers occur, so a test that always says one thing cannot pass.
    if (schema !== Schema.Unknown && schema !== Schema.Void && schema !== Schema.Never)
      expect(new Set(values.map(is))).toEqual(new Set([true, false]))
  })

  it.each<readonly [string, Schema.Codec<unknown, unknown>]>([
    ...corpus,
    ['a template literal', Schema.TemplateLiteral(['a', Schema.String])],
    ['a template literal of a number', Schema.TemplateLiteral(['a', Schema.Number])],
    [
      'a template literal with a check',
      Schema.TemplateLiteral(['a', Schema.String]).check(Schema.isMinLength(2)),
    ],
    ['a dictionary', Schema.Record(Schema.String, Schema.Int)],
    [
      'a dictionary by a check',
      Schema.Record(Schema.String.check(Schema.isMinLength(2)), Schema.Int),
    ],
    [
      'a dictionary by a pattern',
      Schema.Record(Schema.TemplateLiteral(['a', Schema.String]), Schema.Int),
    ],
    [
      'a struct with other keys',
      Schema.StructWithRest(Schema.Struct({ a: Schema.Int }), [
        Schema.Record(Schema.String, Schema.Int),
      ]),
    ],
    ['a map', Schema.ReadonlyMap(Schema.String, Schema.Int)],
  ])('admitsType too, where only the parser had a test: %s', (_, schema) => {
    const is = Schema.is(schema)
    const each = [
      ...values,
      'a1',
      'ax',
      { a: 1, ab: 'x' },
      { b: 'x' },
      new Map([['a', 1]]),
      new Map([['a', 'x']]),
    ]
    expect(each.filter(value => admitsType(schema.ast, value) !== is(value))).toEqual([])
  })

  it('a keyed list, as its Schema does', () => {
    const Rows = Arr.keyed(Schema.Struct({ id: Schema.String }), each => each.id)
    const either = Schema.Union([Rows, Schema.Record(Schema.String, Schema.Unknown)])
    for (const held of [Keyed.make(Rows, []), Keyed.make(Rows, [{ id: 'a' }])]) {
      expect(admitsType(Rows.ast, held)).toBe(true)
      expect(readWhole(either.ast, held)).toEqual(Keyed.toArray(held))
    }
    expect(admitsType(Rows.ast, [{ id: 'a' }])).toBe(false)
  })

  it('refuses, naming it, a declaration whose parse has not answered', () => {
    const lazy = Schema.declareConstructor<string>()(
      [],
      () => input => Effect.flatMap(Effect.yieldNow, () => Effect.succeed(String(input))),
      { expected: 'a late text' },
    )
    expect(() => admitsType(lazy.ast, 'a')).toThrow('the parse of a late text returns an effect')
  })

  it('admits nothing where a check throws', () => {
    const throwing = Schema.Number.check(
      Schema.makeFilter(() => {
        throw new Error('no')
      }),
    )
    expect(admitsType(throwing.ast, 1)).toBe(false)
  })

  it.each([
    ['a template literal', Schema.TemplateLiteral(['a', Schema.String])],
    ['an index signature', Schema.Record(Schema.String, Schema.Int)],
  ])('refuses %s by name where the test is made', (what, schema) => {
    expect(() => typeAdmits(schema.ast)).toThrow(`[metakit] ${what} has no test`)
  })
})
