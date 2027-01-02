/**
 * Differential tests for `Opt` (`isNone`, `isSome`, `getOrElse`, `map`, `match`,
 * `filter`) in both data-first and `pipe(...)` data-last forms against Effect's
 * `Option` (W12 item 27(c), rows 115 and 122).
 */
import { Option, Result, Schema, pipe } from 'effect'
import { describe, expect, test } from 'vitest'
import { Bool, Eq, Expr, Num, Opt, Ord, Path, Str } from '@doeixd/metakit'

const Row = Schema.Struct({
  n: Schema.NullOr(Schema.Int),
  optN: Schema.Option(Schema.Int),
  optKey: Schema.optionalKey(Schema.String),
  optUndef: Schema.optional(Schema.Boolean),
  threshold: Schema.NullOr(Schema.Int),
  divisor: Schema.Int,
})
type Row = typeof Row.Type
const $ = Path.from(Row)

const rowOf = (overrides: Partial<Row> = {}): Row => ({
  n: null,
  optN: Option.none(),
  threshold: null,
  divisor: 1,
  ...overrides,
})

const numberInputs: ReadonlyArray<number | null> = [null, -100, -1, 0, 1, 7, 42, 100]
const textInputs: ReadonlyArray<string | undefined> = [undefined, '', 'a', 'hello']
const boolInputs: ReadonlyArray<boolean | undefined> = [undefined, false, true]

describe('Opt differential agreement with Effect Option', () => {
  test('isNone and isSome agree with Option.isNone and Option.isSome (data-first & data-last)', () => {
    const isNoneFirst = Opt.isNone($.n)
    const isNoneLast = pipe($.n, Opt.isNone)
    const isSomeFirst = Opt.isSome($.n)
    const isSomeLast = pipe($.n, Opt.isSome)

    for (const n of numberInputs) {
      const opt = Option.fromNullOr(n)
      const env = rowOf({ n })
      expect(Expr.eval(isNoneFirst, env)).toBe(Option.isNone(opt))
      expect(Expr.eval(isNoneLast, env)).toBe(Option.isNone(opt))
      expect(Expr.eval(isSomeFirst, env)).toBe(Option.isSome(opt))
      expect(Expr.eval(isSomeLast, env)).toBe(Option.isSome(opt))
    }
  })

  test('getOrElse agrees with Option.getOrElse (data-first & data-last)', () => {
    const fallback = 99
    const first = Opt.getOrElse($.n, fallback)
    const last = pipe($.n, Opt.getOrElse(fallback))

    for (const n of numberInputs) {
      const opt = Option.fromNullOr(n)
      const expected = Option.getOrElse(opt, () => fallback)
      const env = rowOf({ n })
      expect(Expr.eval(first, env)).toBe(expected)
      expect(Expr.eval(last, env)).toBe(expected)
    }
  })

  test('map agrees with Option.map for both null-strict and non-null-strict bodies', () => {
    const addFirst = Opt.map($.n, v => Num.add(v, 5))
    const addLast = pipe(
      $.n,
      Opt.map(v => Num.add(v, 5)),
    )
    const eqFirst = Opt.map($.n, v => Eq.is(v, 0))
    const eqLast = pipe(
      $.n,
      Opt.map(v => Eq.is(v, 0)),
    )
    const constFirst = Opt.map($.n, () => 123)
    const constLast = pipe(
      $.n,
      Opt.map(() => 123),
    )

    for (const n of numberInputs) {
      const opt = Option.fromNullOr(n)
      const env = rowOf({ n })

      const expectedAdd = Option.getOrNull(Option.map(opt, v => v + 5))
      expect(Expr.eval(addFirst, env)).toBe(expectedAdd)
      expect(Expr.eval(addLast, env)).toBe(expectedAdd)

      // Non-null-strict body: Eq.is(null, 0) would be false, but Opt.map must return null.
      const expectedEq = Option.getOrNull(Option.map(opt, v => v === 0))
      expect(Expr.eval(eqFirst, env)).toBe(expectedEq)
      expect(Expr.eval(eqLast, env)).toBe(expectedEq)

      // Constant body: must still return null when input is absent.
      const expectedConst = Option.getOrNull(Option.map(opt, () => 123))
      expect(Expr.eval(constFirst, env)).toBe(expectedConst)
      expect(Expr.eval(constLast, env)).toBe(expectedConst)
    }

    // Non-null-strict boolean body: Bool.or(null, true) would be true, but Opt.map must return null.
    const orFirst = Opt.map($.optUndef, b => Bool.or(b, true))
    const orLast = pipe(
      $.optUndef,
      Opt.map(b => Bool.or(b, true)),
    )
    for (const b of boolInputs) {
      const opt = Option.fromNullishOr(b)
      const env = b === undefined ? rowOf() : rowOf({ optUndef: b })
      const expected = Option.getOrNull(Option.map(opt, v => v || true))
      expect(Expr.eval(orFirst, env)).toBe(expected)
      expect(Expr.eval(orLast, env)).toBe(expected)
    }
  })

  test('match agrees with Option.match (data-first & data-last)', () => {
    const first = Opt.match($.n, {
      onNone: () => -1,
      onSome: v => Num.mul(v, 2),
    })
    const last = pipe(
      $.n,
      Opt.match({
        onNone: () => -1,
        onSome: v => Num.mul(v, 2),
      }),
    )

    for (const n of numberInputs) {
      const opt = Option.fromNullOr(n)
      const expected = Option.match(opt, {
        onNone: () => -1,
        onSome: v => v * 2,
      })
      const env = rowOf({ n })
      expect(Expr.eval(first, env)).toBe(expected)
      expect(Expr.eval(last, env)).toBe(expected)
    }
  })

  test('filter agrees with Option.filter (data-first & data-last)', () => {
    const gtFirst = Opt.filter($.n, v => Ord.gt(v, 0))
    const gtLast = pipe(
      $.n,
      Opt.filter(v => Ord.gt(v, 0)),
    )
    const alwaysTrue = pipe(
      $.n,
      Opt.filter(() => true),
    )

    for (const n of numberInputs) {
      const opt = Option.fromNullOr(n)
      const expected = Option.getOrNull(Option.filter(opt, v => v > 0))
      const env = rowOf({ n })
      expect(Expr.eval(gtFirst, env)).toBe(expected)
      expect(Expr.eval(gtLast, env)).toBe(expected)
      expect(Expr.eval(alwaysTrue, env)).toBe(Option.getOrNull(Option.filter(opt, () => true)))
    }
  })

  test('filter treats a nullable predicate evaluating to null as not matching', () => {
    const filtered = pipe(
      $.n,
      Opt.filter(v => Ord.gt(v, $.threshold)),
    )

    // threshold is null -> Ord.gt(v, null) is null -> filtered out to null
    expect(Expr.eval(filtered, rowOf({ n: 10, threshold: null }))).toBe(null)
    // threshold is 5 -> 10 > 5 is true -> keeps 10
    expect(Expr.eval(filtered, rowOf({ n: 10, threshold: 5 }))).toBe(10)
    // threshold is 20 -> 10 > 20 is false -> null
    expect(Expr.eval(filtered, rowOf({ n: 10, threshold: 20 }))).toBe(null)
    // n is null -> null
    expect(Expr.eval(filtered, rowOf({ n: null, threshold: 5 }))).toBe(null)
  })

  test('functor identity, composition, and multi-step pipeline', () => {
    const id = pipe(
      $.n,
      Opt.map(v => v),
    )
    const composedSeparate = pipe(
      $.n,
      Opt.map(v => Num.add(v, 3)),
      Opt.map(v => Num.mul(v, 2)),
    )
    const composedSingle = pipe(
      $.n,
      Opt.map(v => Num.mul(Num.add(v, 3), 2)),
    )
    const pipeline = pipe(
      $.n,
      Opt.map(v => Num.mul(v, 2)),
      Opt.filter(v => Ord.gte(v, 10)),
      Opt.getOrElse(0),
    )

    for (const n of numberInputs) {
      const env = rowOf({ n })
      expect(Expr.eval(id, env)).toBe(n)
      expect(Expr.eval(composedSeparate, env)).toBe(Expr.eval(composedSingle, env))
      const expectedPipeline = Option.fromNullOr(n).pipe(
        Option.map(v => v * 2),
        Option.filter(v => v >= 10),
        Option.getOrElse(() => 0),
      )
      expect(Expr.eval(pipeline, env)).toBe(expectedPipeline)
    }
  })
})

describe('Opt over Schema.Option, optionalKey, and optional fields', () => {
  test('Schema.Option field matches Effect Option directly', () => {
    const expr = pipe(
      $.optN,
      Opt.filter(v => Ord.gt(v, 0)),
      Opt.map(v => Num.add(v, 10)),
      Opt.getOrElse(-1),
    )
    const cases: ReadonlyArray<Option.Option<number>> = [
      Option.none(),
      Option.some(-5),
      Option.some(0),
      Option.some(4),
    ]
    for (const optN of cases) {
      const expected = optN.pipe(
        Option.filter(v => v > 0),
        Option.map(v => v + 10),
        Option.getOrElse(() => -1),
      )
      expect(Expr.eval(expr, rowOf({ optN }))).toBe(expected)
      expect(Expr.eval(Opt.isSome($.optN), rowOf({ optN }))).toBe(Option.isSome(optN))
      expect(Expr.eval(Opt.isNone($.optN), rowOf({ optN }))).toBe(Option.isNone(optN))
    }
  })

  test('Schema.optionalKey field matches Effect Option', () => {
    const expr = pipe(
      $.optKey,
      Opt.map(s => Str.len(s)),
      Opt.match({
        onNone: () => -1,
        onSome: len => len,
      }),
    )
    for (const text of textInputs) {
      const env = text === undefined ? rowOf() : rowOf({ optKey: text })
      const expected = Option.fromNullishOr(text).pipe(
        Option.map(s => s.length),
        Option.match({ onNone: () => -1, onSome: len => len }),
      )
      expect(Expr.eval(expr, env)).toBe(expected)
    }
  })
})

describe('Opt refusal propagation and short-circuiting', () => {
  const refuseZero = { rounding: 'toward-zero', onZero: 'refuse' } as const
  const refusing = Num.div(1, $.divisor, refuseZero)

  test('refusal in input propagates through every Opt operation (data-first & data-last)', () => {
    const env = rowOf({ divisor: 0 })
    const exprs: ReadonlyArray<Expr.Expr<Row, unknown>> = [
      Opt.isNone(refusing),
      pipe(refusing, Opt.isNone),
      Opt.isSome(refusing),
      pipe(refusing, Opt.isSome),
      Opt.getOrElse(refusing, 0),
      pipe(refusing, Opt.getOrElse(0)),
      Opt.map(refusing, v => Num.add(v, 1)),
      pipe(
        refusing,
        Opt.map(v => Num.add(v, 1)),
      ),
      Opt.match(refusing, { onNone: () => 0, onSome: v => v }),
      pipe(refusing, Opt.match({ onNone: () => 0, onSome: v => v })),
      Opt.filter(refusing, v => Ord.gt(v, 0)),
      pipe(
        refusing,
        Opt.filter(v => Ord.gt(v, 0)),
      ),
      Opt.filter(refusing, () => false),
      pipe(
        refusing,
        Opt.filter(() => false),
      ),
    ]
    for (const expr of exprs) {
      expect(Result.isFailure(Expr.evalResult(expr, env))).toBe(true)
    }
  })

  test('untaken branch does not refuse', () => {
    const zeroEnv = rowOf({ n: null, divisor: 0 })
    const someEnv = rowOf({ n: 5, divisor: 0 })

    // When n is null, map/filter/onSome body is not evaluated.
    expect(
      Expr.evalResult(
        Opt.map($.n, v => Num.div(v, $.divisor, refuseZero)),
        zeroEnv,
      ),
    ).toEqual(Result.succeed(null))
    expect(
      Expr.evalResult(
        Opt.filter($.n, v => Ord.gt(Num.div(v, $.divisor, refuseZero), 0)),
        zeroEnv,
      ),
    ).toEqual(Result.succeed(null))
    expect(
      Expr.evalResult(
        Opt.filter($.n, () => Ord.gt(Num.div(1, $.divisor, refuseZero), 0)),
        zeroEnv,
      ),
    ).toEqual(Result.succeed(null))
    expect(
      Expr.evalResult(
        Opt.match($.n, { onNone: () => 42, onSome: v => Num.div(v, $.divisor, refuseZero) }),
        zeroEnv,
      ),
    ).toEqual(Result.succeed(42))

    // When n is present, onNone and getOrElse fallback do not refuse.
    expect(
      Expr.evalResult(
        Opt.match($.n, { onNone: () => Num.div(1, $.divisor, refuseZero), onSome: v => v }),
        someEnv,
      ),
    ).toEqual(Result.succeed(5))
    expect(Expr.evalResult(Opt.getOrElse($.n, Num.div(1, $.divisor, refuseZero)), someEnv)).toEqual(
      Result.succeed(5),
    )
  })

  test('refusal in taken branch propagates', () => {
    const someEnv = rowOf({ n: 5, divisor: 0 })
    const noneEnv = rowOf({ n: null, divisor: 0 })

    expect(
      Result.isFailure(
        Expr.evalResult(
          Opt.map($.n, v => Num.div(v, $.divisor, refuseZero)),
          someEnv,
        ),
      ),
    ).toBe(true)
    expect(
      Result.isFailure(
        Expr.evalResult(
          Opt.filter($.n, v => Ord.gt(Num.div(v, $.divisor, refuseZero), 0)),
          someEnv,
        ),
      ),
    ).toBe(true)
    expect(
      Result.isFailure(
        Expr.evalResult(
          Opt.match($.n, { onNone: () => 0, onSome: v => Num.div(v, $.divisor, refuseZero) }),
          someEnv,
        ),
      ),
    ).toBe(true)
    expect(
      Result.isFailure(
        Expr.evalResult(
          Opt.match($.n, { onNone: () => Num.div(1, $.divisor, refuseZero), onSome: v => v }),
          noneEnv,
        ),
      ),
    ).toBe(true)
    expect(
      Result.isFailure(
        Expr.evalResult(Opt.getOrElse($.n, Num.div(1, $.divisor, refuseZero)), noneEnv),
      ),
    ).toBe(true)
  })
})
