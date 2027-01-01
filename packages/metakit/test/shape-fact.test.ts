/**
 * The Shape fact (`passes/shape.ts`, `passes/shapeSchema.ts`): what it
 * claims of a node holds on every evaluation of that node over values drawn
 * from its paths' Schemas, and what it claims of a Schema holds on every
 * value drawn from that Schema (`Law.sound`). Each claim is counted, so no
 * query and no kind of answer passes with nothing checked. The drawn nodes
 * include the shapes the SQL soundness reviews found read two ways: an
 * untyped path, a foreign operation, a literal union of integers, a union
 * member's integer, an enum holding a NUL.
 */
import { Option, Result, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Num, Opt, Ord, Path, Str } from '@doeixd/metakit'
import { valuesForSchema } from '@doeixd/metakit/conformance'
import * as Domain from '@doeixd/metakit/domain'
import * as Operation from '@doeixd/metakit/operation'
import { Pass } from '@doeixd/metakit/pass'
import { Law } from '@doeixd/metakit/pass/laws'
import { shapeOfExpr, shapeOfSchema, VALUES_CAP, type NodeShape } from '../src/passes/shape.js'
import { Values, type NumberShape } from '../src/passes/shapeSchema.js'

const count = (counts: Map<string, number>, kind: string): void => {
  counts.set(kind, (counts.get(kind) ?? 0) + 1)
}

/** What a path read of `value` gives: an Option's value, or none for null, undefined and a none. */
const readOf = (value: unknown): Option.Option<unknown> => {
  if (value === null || value === undefined) return Option.none()
  if (Option.isOption(value)) return Option.flatMap(value, readOf)
  return Option.some(value)
}

/** Structural equality with `===` on leaves, so `-0` is `0`. */
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const left = Object.entries(a)
  const right = new Map(Object.entries(b))
  return (
    left.length === right.size &&
    left.every(([key, each]) => right.has(key) && same(each, right.get(key)))
  )
}

const withinRange = (shape: NumberShape, n: number): boolean =>
  Option.match(shape.min, {
    onNone: () => true,
    onSome: ({ value, open }) => (open ? n > value : n >= value),
  }) &&
  Option.match(shape.max, {
    onNone: () => true,
    onSome: ({ value, open }) => (open ? n < value : n <= value),
  })

describe('the Schema half', () => {
  const Custom = Schema.makeFilter((n: number) => n % 7 === 0, { expected: 'a multiple of 7' })
  const schemas: ReadonlyArray<Schema.Codec<unknown, unknown>> = [
    Schema.Int,
    Schema.Int.check(Schema.isBetween({ minimum: -3, maximum: 12 })),
    Schema.Int.check(Schema.isGreaterThan(2), Schema.isLessThan(9)),
    Schema.Number.check(Schema.isGreaterThanOrEqualTo(0.5), Schema.isLessThanOrEqualTo(4.25)),
    Schema.Number.check(Schema.isLessThan(3)),
    Schema.Finite,
    Schema.Number,
    // An unknown custom check bounds nothing.
    Schema.Number.check(Custom),
    Schema.Int.check(Custom),
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100_000 })),
    Schema.Literals([1, 2, 3]),
    Schema.Literals([0.5, 2]),
    Schema.NullOr(Schema.Literals([4, 9])),
    Schema.Option(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))),
    Schema.Enum({ A: 1, B: 2 }),
    Schema.Enum({ A: 'a\u0000', B: 'b' }),
    Schema.Boolean,
    Schema.String,
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4)),
    Schema.String.check(Schema.isBetweenCodePoints(0, 3)),
    Schema.String.check(Schema.isMaxLength(0)),
    Schema.Literals(['x', 'yz', '\u{1F600}']),
    Schema.Array(Schema.Int).check(Schema.isMaxLength(3)),
    Schema.Array(Schema.Boolean).check(Schema.isMaxLength(2)),
    Schema.Array(Schema.String).check(Schema.isMinLength(1)),
    Schema.Tuple([Schema.Boolean, Schema.optionalKey(Schema.Literals(['a', 'b']))]),
    Schema.Struct({ on: Schema.Boolean, size: Schema.Literals(['s', 'm', 'l']) }),
    Schema.Struct({ on: Schema.Boolean, maybe: Schema.optionalKey(Schema.Literal(1)) }),
    Schema.Struct({ name: Schema.String }),
    Schema.Union([Schema.Int, Schema.Literal(0.5)]),
  ]
  const annotateSchema = Pass.sync({
    id: 'test/annotate-schema',
    version: 1,
    kind: 'annotate',
    run: (ast: SchemaAST.AST) => Result.succeed(Pass.annotate(ast)),
  })
  const cases = schemas.map(schema => ({
    input: schema.ast,
    envs: valuesForSchema(schema, { count: 40 }).values,
  }))

  it('holds every answer on values drawn from the Schema, each kind of answer counted', () => {
    const counts = new Map<string, number>()
    const result = Law.sound({
      pass: annotateSchema,
      cases,
      check: (annotated, value) => {
        const shape = annotated.fact(shapeOfSchema)
        const read = readOf(value)
        if (Option.isSome(shape.number) && Option.isSome(read)) {
          const number = shape.number.value
          const n = read.value
          if (typeof n !== 'number') return Option.some(`a number shape for ${String(n)}`)
          count(counts, 'number')
          if (!Number.isNaN(n) && !withinRange(number, n)) {
            return Option.some(`${n} is outside the range`)
          }
          if (Option.isSome(number.min) || Option.isSome(number.max)) count(counts, 'range')
          if (number.integer) {
            count(counts, 'integer')
            if (!Number.isSafeInteger(n)) return Option.some(`${n} is no safe integer`)
          }
          if (number.finite) {
            count(counts, 'finite')
            if (!Number.isFinite(n)) return Option.some(`${n} is not finite`)
          }
        }
        if (Option.isSome(read)) {
          for (const length of shape.lengths) {
            const v = read.value
            const size =
              length.unit === 'positions' && Array.isArray(v)
                ? v.length
                : length.unit === 'utf16' && typeof v === 'string'
                  ? v.length
                  : length.unit === 'codePoints' && typeof v === 'string'
                    ? [...v].length
                    : undefined
            if (size === undefined) return Option.some(`a ${length.unit} length for ${String(v)}`)
            count(counts, `length:${length.unit}`)
            if (size < length.min || size > length.max) {
              return Option.some(
                `${length.unit} length ${size} outside ${length.min}..${length.max}`,
              )
            }
          }
        }
        return Values.$match(shape.values, {
          Finite: ({ values }) => {
            count(counts, 'Finite')
            if (values.length > VALUES_CAP) return Option.some('more values than the cap')
            return values.some(each => same(each, value))
              ? Option.none()
              : Option.some(`${JSON.stringify(value)} is not among the values`)
          },
          OverCap: () => {
            count(counts, 'OverCap')
            // Where the range says how many integers it holds, there are more than the cap.
            return Option.match(shape.number, {
              onNone: () => Option.none(),
              onSome: ({ integer, min, max }) =>
                integer &&
                Option.isSome(min) &&
                Option.isSome(max) &&
                max.value.value - min.value.value + 1 <= VALUES_CAP
                  ? Option.some('a range of few integers is over the cap')
                  : Option.none(),
            })
          },
          NotFinite: () => {
            count(counts, 'NotFinite')
            return Option.none()
          },
        })
      },
    })
    expect(result).toEqual(Result.succeed({ checked: expect.any(Number), declined: 0 }))
    for (const kind of [
      'number',
      'range',
      'integer',
      'finite',
      'length:positions',
      'length:utf16',
      'length:codePoints',
      'Finite',
      'OverCap',
      'NotFinite',
    ]) {
      expect(counts.get(kind) ?? 0, kind).toBeGreaterThan(0)
    }
  })

  it('reads no bound from a custom check', () => {
    const annotated = Pass.annotate(Schema.Number.check(Custom).ast)
    const number = annotated.fact(shapeOfSchema).number
    expect(Option.map(number, ({ min, max }) => [min, max])).toEqual(
      Option.some([Option.none(), Option.none()]),
    )
    expect(annotated.fact(shapeOfSchema).values).toEqual(Values.NotFinite())
  })

  it('reads the tightest end, open where two ends meet', () => {
    const shape = Pass.annotate(
      Schema.Number.check(Schema.isGreaterThan(2), Schema.isGreaterThanOrEqualTo(2)).ast,
    ).fact(shapeOfSchema)
    expect(Option.flatMap(shape.number, ({ min }) => min)).toEqual(
      Option.some({ value: 2, open: true }),
    )
  })

  it('works the fact out once per annotated Schema', () => {
    const annotated = Pass.annotate(Schema.Int.ast)
    expect(annotated.fact(shapeOfSchema)).toBe(annotated.fact(shapeOfSchema))
  })
})

describe('the node queries', () => {
  const Variant = Schema.Union([
    Schema.Struct({ _tag: Schema.Literal('A'), n: Schema.Int }),
    Schema.Struct({ _tag: Schema.Literal('B'), n: Schema.String }),
  ])
  const fields = {
    i: Schema.Int,
    small: Schema.Int.check(Schema.isBetween({ minimum: -5, maximum: 5 })),
    x: Schema.Number,
    f: Schema.Finite,
    lits: Schema.Literals([2, 4, 8]),
    frac: Schema.Literals([0.5, 1]),
    ni: Schema.NullOr(Schema.Int),
    oi: Schema.Option(Schema.Int),
    s: Schema.String,
    t: Domain.Text.schema,
    nulEnum: Schema.Enum({ A: 'a\u0000', B: 'b' }),
    b: Schema.Boolean,
    v: Variant,
  }
  const Env = Schema.Struct(fields)
  type Env = typeof Env.Type
  const $ = Path.forEnv(fields)
  const read = <A>(node: Node.Node) => Expr.fromNode<Env, A>(node)

  const Double = Operation.define({
    id: 'shape.double',
    args: [Schema.Finite],
    returns: Schema.Finite,
  })
  const Echo = Operation.define({
    id: 'shape.echo',
    args: [Domain.Text.schema],
    returns: Domain.Text.schema,
  })
  // A text result whose Schema admits a NUL, over an argument that holds none.
  const Mark = Operation.define({
    id: 'shape.mark',
    args: [Domain.Text.schema],
    returns: Schema.String,
  })
  const foreign = Operation.implementations(
    'shape',
    Operation.implement(Double, n => n * 2),
    Operation.implement(Echo, s => s),
    Operation.implement(Mark, s => `${s}\u0000`),
  )
  const untyped = (segments: ReadonlyArray<string>) =>
    read<unknown>(Node.Path({ segments, ast: Option.none() }))

  const exprs: ReadonlyArray<Expr.Expr<Env, unknown>> = [
    $.i,
    $.small,
    $.x,
    $.f,
    $.lits,
    $.frac,
    $.ni,
    $.oi,
    $.s,
    $.t,
    $.nulEnum,
    $.b,
    untyped(['x']),
    untyped(['s']),
    Num.add($.i, $.i),
    Num.add($.small, $.small),
    Num.mul($.lits, 3),
    Num.add($.f, 0.5),
    Num.sub($.x, $.x),
    Num.neg($.small),
    Num.div($.i, $.lits, { rounding: 'floor' }),
    Num.div($.i, $.small, { rounding: 'floor', onZero: 'null' }),
    Ord.lt($.x, $.f),
    Ord.lt($.i, 3),
    Eq.is($.s, $.t),
    Eq.is($.i, $.lits),
    Str.len($.s),
    Str.concat($.t, $.t),
    Str.concat($.s, $.t),
    Str.startsWith($.nulEnum, 'a'),
    Bool.and($.b, Ord.gt($.i, 0)),
    Bool.not($.b),
    Expr.when($.b, { then: $.i, else: $.lits }),
    Expr.when($.b, { then: $.s, else: $.t }),
    $.v,
    Double($.f),
    Double(read<number>(Path.nodeOf($.x))),
    Echo($.t),
    Echo(read<string>(Path.nodeOf($.s))),
    Mark($.t),
    // Literals whose value a query must answer from: a fraction, the safe ends and past them,
    // a huge finite number, the non-finite ones and text holding a NUL, alone, in an arm, as a
    // fallback and as each operand of an integer division.
    ...[0.5, -2.5, 2 ** 53 - 1, -(2 ** 53 - 1), 2 ** 53, -(2 ** 53), 2 ** 53 + 2, 1e300]
      .concat([Number.NaN, Infinity, -Infinity])
      .flatMap(n => [
        Expr.lit(n),
        Expr.when($.b, { then: $.i, else: n }),
        Opt.getOrElse(Expr.lit(n), $.i),
        Num.add($.small, n),
        Num.div($.ni, n, { rounding: 'floor', onZero: 'null' }),
        Num.div(n, $.ni, { rounding: 'floor', onZero: 'null' }),
        Num.rem($.ni, n, { onZero: 'null' }),
      ]),
    ...['\u0000', 'a\u0000b'].flatMap(text => [
      Expr.lit(text),
      Expr.when($.b, { then: text, else: '' }),
      Str.concat($.t, text),
    ]),
  ]

  const annotateExpr = Pass.sync({
    id: 'test/annotate-expr',
    version: 1,
    kind: 'annotate',
    run: (node: Node.Node) => Result.succeed(Pass.annotate(node)),
  })
  const envs = valuesForSchema(Env, { count: 60 }).values

  const claims: ReadonlyArray<
    readonly [
      name: keyof NodeShape,
      claims: (shape: NodeShape, node: Node.Node) => boolean,
      holds: (value: unknown) => boolean,
    ]
  > = [
    ['mayRefuse', (shape, node) => !shape.mayRefuse(node), value => !Node.isRefusal(value)],
    [
      'mayHoldNul',
      (shape, node) => !shape.mayHoldNul(node),
      value => typeof value !== 'string' || !value.includes('\u0000'),
    ],
    [
      'mayBeNaN',
      // What Postgres reads as NaN's kin: any number that is not finite (`astMayBeNaN`).
      (shape, node) => !shape.mayBeNaN(node),
      value => typeof value !== 'number' || Number.isFinite(value),
    ],
    [
      'isSafeBounded',
      (shape, node) => shape.isSafeBounded(node),
      value => typeof value !== 'number' || Math.abs(value) <= Number.MAX_SAFE_INTEGER,
    ],
    [
      'isIntegerOrNull',
      (shape, node) => shape.isIntegerOrNull(node),
      value => value === null || Node.isRefusal(value) || Number.isSafeInteger(value),
    ],
    [
      'linearIntegral',
      // Row 219.5: integral means a safe integer throughout.
      (shape, node) => shape.linearIntegral(node),
      value => value === null || Node.isRefusal(value) || Number.isSafeInteger(value),
    ],
    [
      'exactDomain',
      (shape, node) => shape.exactDomain(node),
      value => typeof value !== 'number' || Number.isSafeInteger(value),
    ],
  ]

  it('holds each query on every evaluation over drawn values, each query counted', () => {
    const counts = new Map<string, number>()
    const result = Law.sound({
      pass: annotateExpr,
      cases: exprs.map(expr => ({ input: Path.nodeOf(expr), envs })),
      check: (annotated, env) => {
        const shape = annotated.fact(shapeOfExpr)
        const node = annotated.definition
        const value = Result.match(Expr.evalResult(read<unknown>(node), env, { foreign }), {
          onFailure: (refusal): unknown => refusal,
          onSuccess: (each): unknown => each,
        })
        for (const [name, claimsOf, holds] of claims) {
          if (!claimsOf(shape, node)) continue
          count(counts, name)
          if (!holds(value)) return Option.some(`${name}: ${String(value)}`)
        }
        const kind = shape.operandKind(node)
        if (kind !== 'unknown') {
          count(counts, `operandKind:${kind}`)
          const fits =
            value === null ||
            Node.isRefusal(value) ||
            (kind === 'number' && typeof value === 'number') ||
            (kind === 'text' && typeof value === 'string') ||
            (kind === 'boolean' && typeof value === 'boolean')
          if (!fits) return Option.some(`operandKind ${kind}: ${String(value)}`)
        }
        return Option.none()
      },
    })
    expect(result).toEqual(Result.succeed({ checked: expect.any(Number), declined: 0 }))
    for (const kind of [
      ...claims.map(([name]) => name),
      'operandKind:number',
      'operandKind:text',
      'operandKind:boolean',
    ]) {
      expect(counts.get(kind) ?? 0, kind).toBeGreaterThan(0)
    }
  })

  it('says what is unknown of the shapes two readers once read apart', () => {
    const shape = Pass.annotate(Node.Lit({ value: 0 })).fact(shapeOfExpr)
    const untypedText = Path.nodeOf(untyped(['s']))
    // An untyped path may hold anything.
    expect(shape.mayHoldNul(untypedText)).toBe(true)
    expect(shape.mayBeNaN(Path.nodeOf(untyped(['x'])))).toBe(true)
    expect(shape.operandKind(untypedText)).toBe('unknown')
    // A text foreign call over a wider argument may hold a NUL, one over its own argument not.
    expect(shape.mayHoldNul(Path.nodeOf(Echo(read<string>(Path.nodeOf($.s)))))).toBe(true)
    expect(shape.mayHoldNul(Path.nodeOf(Echo($.t)))).toBe(false)
    expect(shape.mayBeNaN(Path.nodeOf(Double(read<number>(Path.nodeOf($.x)))))).toBe(true)
    // An enum holding a NUL may hold one; a literal union of integers is integral.
    expect(shape.mayHoldNul(Path.nodeOf($.nulEnum))).toBe(true)
    expect(shape.isIntegerOrNull(Path.nodeOf($.lits))).toBe(true)
    expect(shape.linearIntegral(Path.nodeOf($.frac))).toBe(false)
    // A union member's own integer Schema is read where the path carries it.
    expect(shape.operandKind(Path.nodeOf($.v))).toBe('unknown')
  })

  it('answers each query once per node of an annotated definition', () => {
    const annotated = Pass.annotate(Path.nodeOf($.i))
    const shape = annotated.fact(shapeOfExpr)
    expect(annotated.fact(shapeOfExpr)).toBe(shape)
    expect(shape.isIntegerOrNull(Path.nodeOf($.i))).toBe(true)
  })
})
