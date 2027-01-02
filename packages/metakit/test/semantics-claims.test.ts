import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { Effect, Exit, Option, Result, Schema } from 'effect'
import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  Arr,
  Bool,
  Eq,
  Expr,
  Node,
  Opt,
  Num,
  Ord,
  Path,
  Str,
  Transition,
  Verdict,
} from '@doeixd/metakit'
import { encodeExpr } from '@doeixd/metakit/artifact'
import { call, evalNode, isExpr } from '@doeixd/metakit/build'
import * as Fn from '@doeixd/metakit/fn'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import * as Sql from '@doeixd/metakit/sql'

const nulText = 'x\u0000'
const refusedNumber = Num.add(Number.MAX_SAFE_INTEGER, 1)
const refusedBoolean = Ord.lt(Number.NaN, 0)
const refusedText = Str.concat(nulText, '')
const Sample = Schema.Union([Schema.Number, Schema.String, Schema.Null])
const { left, right } = Path.forEnv({ left: Sample, right: Sample })

describe('Concrete value', () => {
  it.each([
    { kind: 'number', value: 42 },
    { kind: 'boolean', value: true },
    { kind: 'string', value: 'text' },
    { kind: 'array', value: [1, 2] },
    { kind: 'plain object', value: { count: 2 } },
  ])('returns a concrete $kind', ({ value }) => {
    expect(Expr.evalResult(Expr.lit(value), {})).toEqual(Result.succeed(value))
  })

  it.each([
    // @ts-expect-error the type refuses what the runtime must too
    ['a bigint', () => Expr.lit(1n)],
    // @ts-expect-error the type refuses what the runtime must too
    ['a symbol', () => Expr.lit(Symbol('s'))],
    // @ts-expect-error the type refuses what the runtime must too
    ['a list holding a bigint', () => Expr.lit([1, 2n])],
  ])(
    'limits concrete values to numbers, booleans, strings, arrays and plain objects: %s literal throws',
    (_, build) => {
      expect(build).toThrow('[metakit] a literal must be')
    },
  )
})

describe('null — absence', () => {
  const { value } = Path.forSchema(Schema.Struct({ value: Schema.optional(Schema.Number) }))
  const { option } = Path.forEnv({ option: Schema.Option(Schema.Number) })

  it('returns null for absence, including Option.none() and missing/undefined optional keys', () => {
    expect(Expr.evalResult(Expr.lit(null), {})).toEqual(Result.succeed(null))
    expect(Expr.evaluate(option, { option: Option.none() })).toBe(null)
    expect(Expr.evaluate(value, {})).toBe(null)
    expect(Expr.evaluate(value, { value: undefined })).toBe(null)
  })
})

describe('Refusal — evaluation declined to answer', () => {
  const foreign = Operation.define({
    id: 'claims.refuses',
    version: 1,
    args: [Schema.Number],
    returns: Schema.Number,
    nulls: 'strict',
  })
  const implementations = Operation.implementations(
    'memory',
    Operation.implement(foreign, () => {
      throw new Error('declined')
    }),
  )

  it.each([
    { reason: 'unsafe-integer', expr: refusedNumber },
    { reason: 'non-finite', expr: refusedBoolean },
    { reason: 'ill-typed', expr: call(Str.lenOp, [42]) },
    { reason: 'unmatched', expr: Expr.match(Expr.lit<string>('no'), { yes: true }) },
    { reason: 'unportable', expr: refusedText },
    { reason: 'unsupported', expr: foreign(1) },
    { reason: 'failed', expr: foreign(1), options: { foreign: implementations } },
  ])('declines to answer with a $reason Refusal', ({ reason, expr, options }) => {
    expect(Expr.evalResult(expr, {}, options)).toMatchObject({ failure: { reason } })
  })

  it('retains both rows when an edit invalidates the key index', () => {
    const Ids = Arr.keyed(Schema.Struct({ id: Schema.String }), each => each.id)
    const { held } = Path.forEnv({ held: Ids })
    const env = { held: Keyed.make(Ids, [{ id: 'a' }, { id: 'b' }]) }
    expect(Expr.evalResult(Arr.with(held, 1, { id: 'a' }), env)).toMatchObject({
      success: [{ id: 'a' }, { id: 'a' }],
    })
  })
})

describe('Unknown — static/partial readers only', () => {
  const { flag } = Path.forSchema(
    Schema.Struct({ flag: Schema.optional(Schema.NullOr(Schema.Boolean)) }),
  )
  const predicate = Bool.not(flag)

  it('returns Unknown for insufficient information to decide', () => {
    expect(Verdict.isUnknown(Expr.judge(predicate, {}))).toBe(true)
    expect(Verdict.isTrue(Expr.judge(predicate, { flag: false }))).toBe(true)
    expect(Verdict.isFalse(Expr.judge(predicate, { flag: true }))).toBe(true)
  })

  it('Unknown is never null and never a concrete value', () => {
    const unknown = Expr.judge(predicate, {})
    expect(Verdict.isUnknown(unknown)).toBe(true)
    for (const env of [{}, { flag: null }, { flag: true }, { flag: false }]) {
      expect(Expr.evaluate(predicate, env)).not.toEqual(unknown)
    }
    expect(Expr.evalResult(predicate, {})).toEqual(Result.succeed(null))
    expect(Verdict.isFalse(Expr.judge(predicate, { flag: null }))).toBe(true)
  })
})

describe('Refusal decides before null', () => {
  it('returns an operand Refusal even if another operand is null', () => {
    const expected = Expr.evalResult(refusedNumber, {})
    expect(expected).toMatchObject({ failure: { reason: 'unsafe-integer', at: 'num.add' } })
    expect(Expr.evalResult(Num.mul(null, refusedNumber), {})).toEqual(expected)
    expect(Expr.evalResult(Num.mul(refusedNumber, null), {})).toEqual(expected)
  })

  it.each([
    {
      operator: 'ord.lt',
      evaluate: () => Expr.evalResult(Ord.lt(null, NaN), {}),
      reason: 'non-finite',
    },
    {
      operator: 'eq.equals',
      evaluate: () => Expr.evalResult(Eq.equals(NaN, null), {}),
      reason: 'non-finite',
    },
    {
      operator: 'str.concat',
      evaluate: () => Expr.evalResult(Str.concat(null, nulText), {}),
      reason: 'unportable',
    },
    {
      operator: 'eq.equals',
      evaluate: () => Expr.evalResult(Eq.equals(nulText, null), {}),
      reason: 'unportable',
    },
  ])(
    'returns a refusal triggered by the $operator screen before null',
    ({ operator, evaluate, reason }) => {
      expect(evaluate()).toMatchObject({ failure: { reason, at: operator } })
    },
  )
})

describe('Null propagation', () => {
  it.each([
    { operator: 'num.mul', evaluate: () => Expr.evalResult(Num.mul(null, 2), {}) },
    { operator: 'num.mul', evaluate: () => Expr.evalResult(Num.mul(2, null), {}) },
    { operator: 'ord.lt', evaluate: () => Expr.evalResult(Ord.lt(null, 2), {}) },
    { operator: 'eq.equals', evaluate: () => Expr.evalResult(Eq.equals(2, null), {}) },
  ])('$operator returns null with a null operand and no refusal ($#)', ({ evaluate }) => {
    expect(evaluate()).toEqual(Result.succeed(null))
  })
})

describe('Own-null operators handle null explicitly', () => {
  it.each([
    { a: true, b: null, and: null, or: true },
    { a: false, b: null, and: false, or: null },
    { a: null, b: null, and: null, or: null },
  ])('uses Kleene three-valued logic for bool.and and bool.or ($a, $b)', ({ a, b, and, or }) => {
    expect(Expr.evaluate(Bool.and(a, b), {})).toBe(and)
    expect(Expr.evaluate(Bool.and(b, a), {})).toBe(and)
    expect(Expr.evaluate(Bool.or(a, b), {})).toBe(or)
    expect(Expr.evaluate(Bool.or(b, a), {})).toBe(or)
  })

  it('uses null-safe equality in eq.is and eq.isNot', () => {
    expect(Expr.evaluate(Eq.is(null, null), {})).toBe(true)
    expect(Expr.evaluate(Eq.is(1, null), {})).toBe(false)
    expect(Expr.evaluate(Eq.isNot(null, null), {})).toBe(false)
    expect(Expr.evaluate(Eq.isNot(1, null), {})).toBe(true)
  })

  it('handles null explicitly in null.isNull and null.coalesce', () => {
    expect(Expr.evaluate(Opt.isNone(null), {})).toBe(true)
    expect(Expr.evaluate(Opt.isNone(0), {})).toBe(false)
    expect(Expr.evaluate(Opt.getOrElse(Expr.lit<number | null>(null), 7), {})).toBe(7)
  })

  it('handles null explicitly in eq.in and eq.among (SQL-compatible membership)', () => {
    const { needle } = Path.forEnv({ needle: Schema.NullOr(Schema.Number) })
    expect(Expr.evaluate(Eq.in(needle, [null, 2]), { needle: null })).toBe(true)
    expect(Expr.evaluate(Eq.in(needle, [2]), { needle: null })).toBe(false)
    expect(Expr.evaluate(Eq.among(needle, [2]), { needle: null })).toBe(null)
    expect(Expr.evaluate(Eq.among(needle, []), { needle: null })).toBe(false)
    expect(Expr.evaluate(Eq.among(needle, [2, null]), { needle: 2 })).toBe(true)
    expect(Expr.evaluate(Eq.among(needle, [2, null]), { needle: 1 })).toBe(null)
  })

  it.each([
    {
      operator: 'bool.and',
      expr: Bool.and(false, refusedBoolean),
      reason: 'non-finite',
      at: 'ord.lt',
    },
    {
      operator: 'bool.or',
      expr: Bool.or(refusedBoolean, true),
      reason: 'non-finite',
      at: 'ord.lt',
    },
    {
      operator: 'eq.is',
      expr: Eq.is(refusedNumber, null),
      reason: 'unsafe-integer',
      at: 'num.add',
    },
    {
      operator: 'eq.isNot',
      expr: Eq.isNot(refusedNumber, null),
      reason: 'unsafe-integer',
      at: 'num.add',
    },
    {
      operator: 'null.isNull',
      expr: Opt.isNone(refusedNumber),
      reason: 'unsafe-integer',
      at: 'num.add',
    },
    { operator: 'eq.in', expr: Eq.in(refusedNumber, [1]), reason: 'unsafe-integer', at: 'num.add' },
    {
      operator: 'eq.among',
      expr: Eq.among(refusedNumber, []),
      reason: 'unsafe-integer',
      at: 'num.add',
    },
  ])('$operator still propagates refusals', ({ expr, reason, at }) => {
    expect(Expr.evalResult(expr, {})).toMatchObject({ failure: { reason, at } })
  })

  it('coalesce(1, <refused>) is 1, and a needed fallback can refuse', () => {
    expect(Expr.evaluate(Opt.getOrElse(1, refusedNumber), {})).toBe(1)
    const failure = Expr.evalResult(refusedNumber, {})
    expect(Result.isFailure(failure)).toBe(true)
    expect(
      Expr.evalResult(Opt.getOrElse(Expr.lit<number | null>(null), refusedNumber), {}),
    ).toEqual(failure)
    expect(Expr.evalResult(Opt.getOrElse(refusedNumber, 1), {})).toEqual(failure)
  })

  it('null.coalesce evaluates the fallback even when the first operand decides the result', () => {
    const { reads, read } = recorder()
    const fallback = read('fallback', 99)
    const { value } = Path.forEnv({ value: Schema.NullOr(Schema.Number) })
    const coalesced = Opt.getOrElse(value, fallback)
    expect(Expr.evaluate(coalesced, { value: 7 })).toBe(7)
    expect(reads).toEqual(['fallback'])
    expect(Expr.evaluate(coalesced, { value: null })).toBe(99)
    expect(reads).toEqual(['fallback', 'fallback'])
  })

  const { items } = Path.forEnv({ items: Schema.Array(Schema.Number) })
  const any = Arr.any(items, item => Ord.gt(item, 0))
  const every = Arr.every(items, item => Ord.gt(item, 0))

  it.each([
    { order: 'refusal first', items: [NaN, 1] },
    { order: 'true first', items: [1, NaN] },
  ])('any settles true past a refused element ($order)', ({ items }) => {
    expect(Expr.evaluate(any, { items })).toBe(true)
    expect(Expr.evalResult(any, { items: [NaN, -1] })).toMatchObject({
      failure: { reason: 'non-finite' },
    })
  })

  it.each([
    { order: 'refusal first', items: [NaN, -1] },
    { order: 'false first', items: [-1, NaN] },
  ])('every settles false past a refused element ($order)', ({ items }) => {
    expect(Expr.evaluate(every, { items })).toBe(false)
    expect(Expr.evalResult(every, { items: [NaN, 1] })).toMatchObject({
      failure: { reason: 'non-finite' },
    })
  })
})

describe('Short-circuiting', () => {
  it.each([
    { condition: true, taken: 'then' },
    { condition: false, taken: 'otherwise' },
  ])(
    'If evaluates cond first, then only $taken when cond is $condition',
    ({ condition, taken }) => {
      const reads: Array<string> = []
      const cond = Expr.opaque({}, () => {
        reads.push('cond')
        return condition
      })
      const branch = (name: string) =>
        Expr.opaque({}, () => {
          reads.push(name)
          return name
        })
      const expr = Expr.when(cond, { then: branch('then'), else: branch('otherwise') })
      expect(Expr.evaluate(expr, {})).toBe(taken)
      expect(reads).toEqual(['cond', taken])
    },
  )

  it('if cond is null the result is null', () => {
    const unseen = Expr.opaque({}, () => {
      throw new Error('evaluated a branch of If(null)')
    })
    expect(Expr.evalResult(Expr.when(null, { then: unseen, else: unseen }), {})).toEqual(
      Result.succeed(null),
    )
  })

  it('if cond is refused the refusal is returned', () => {
    const unseen = Expr.opaque({}, () => {
      throw new Error('evaluated a branch of a refused If')
    })
    const expr = Expr.when(refusedBoolean, { then: unseen, else: unseen })
    const refusal = Expr.evalResult(refusedBoolean, {})
    expect(Result.isFailure(refusal)).toBe(true)
    expect(Expr.evalResult(expr, {})).toEqual(refusal)
  })

  it.each([
    { subject: 'yes', taken: 'matching branch' },
    { subject: 'no', taken: 'otherwise' },
  ])('Match evaluates on once, then only the $taken', ({ subject, taken }) => {
    const reads: Array<string> = []
    const on = Expr.opaque({}, () => {
      reads.push('on')
      return subject
    })
    const branch = (name: string) =>
      Expr.opaque({}, () => {
        reads.push(name)
        return name
      })
    const expr = Expr.matchOrElse(
      on,
      { yes: branch('matching branch'), maybe: branch('other case') },
      branch('otherwise'),
    )
    expect(Expr.evaluate(expr, {})).toBe(taken)
    expect(reads).toEqual(['on', taken])
  })
})

describe('Predicates', () => {
  it('a rule or guard holds only when it evaluates to true', () => {
    const predicate = Ord.gt(1, 0)
    expect(Expr.evaluate(predicate, {})).toBe(true)
    expect(Expr.holds(predicate, {})).toBe(true)
  })

  it('false, null, and Refusal do not hold', () => {
    const no = Ord.gt(0, 1)
    const absent = Ord.gt(null, 1)
    expect(Expr.evalResult(no, {})).toEqual(Result.succeed(false))
    expect(Expr.evalResult(absent, {})).toEqual(Result.succeed(null))
    expect(Result.isFailure(Expr.evalResult(refusedBoolean, {}))).toBe(true)
    for (const predicate of [no, absent, refusedBoolean]) {
      expect(Expr.holds(predicate, {})).toBe(false)
    }
  })
})

const equalities = [
  { operator: 'eq.is', at: 'eq.is', expr: Eq.is(left, right), normalized: true },
  { operator: 'Eq.isNot', at: 'eq.is', expr: Eq.isNot(left, right), normalized: false },
  { operator: 'eq.equals', at: 'eq.equals', expr: Eq.equals(left, right), normalized: true },
]

describe('Text normalization', () => {
  it('compares strings after replacing lone UTF-16 surrogates with U+FFFD', () => {
    for (const lone of ['\uD800', '\uDC00']) {
      const replacement = '\uFFFD'
      for (const { expr, normalized } of equalities) {
        expect(Expr.evaluate(expr, { left: lone, right: replacement })).toBe(normalized)
      }
      expect(Expr.evaluate(Eq.in(lone, [replacement]), {})).toBe(true)
      expect(Expr.evaluate(Eq.among(replacement, [lone]), {})).toBe(true)
      expect(
        Expr.evaluate(Expr.matchOrElse(Expr.lit<string>(lone), { [replacement]: true }, false), {}),
      ).toBe(true)
      expect(Expr.evaluate(Str.lte(lone, replacement), {})).toBe(true)
      expect(Expr.evaluate(Str.gte(lone, replacement), {})).toBe(true)
      expect(Expr.evaluate(Str.lt(lone, replacement), {})).toBe(false)
      expect(Expr.evaluate(Str.gt(lone, replacement), {})).toBe(false)
    }
    expect(Expr.evaluate(Eq.is('🚀', '\uFFFD\uFFFD'), {})).toBe(false)
  })

  it.each(equalities)(
    '$operator refuses a NUL in any operand before null decides',
    ({ at, expr }) => {
      for (const env of [
        { left: nulText, right: null },
        { left: null, right: nulText },
      ]) {
        expect(Expr.evalResult(expr, env)).toMatchObject({
          failure: { reason: 'unportable', at },
        })
      }
    },
  )

  const { needle } = Path.forEnv({ needle: Schema.NullOr(Schema.String) })

  it.each([
    { operator: 'eq.in', member: Eq.in<{ readonly needle: string | null }, string | null> },
    {
      operator: 'eq.among',
      member: Eq.among<
        { readonly needle: string | null },
        string | null,
        ReadonlyArray<string | null>
      >,
    },
  ])(
    '$operator refuses NUL in its needle or any candidate before null decides',
    ({ operator, member }) => {
      for (const { value, candidates } of [
        { value: nulText, candidates: [null] },
        { value: null, candidates: ['ok', nulText] },
        { value: 'ok', candidates: ['ok', nulText] },
      ]) {
        expect(Expr.evalResult(member(needle, candidates), { needle: value })).toMatchObject({
          failure: { reason: 'unportable', at: operator },
        })
      }
    },
  )

  it.each([
    ['a null list is null', () => call(Eq.amongOp, [nulText, null]), null],
    ['no candidate is false', () => Eq.among(nulText, []), false],
  ])(
    'one exception to both screens: eq.among of a NUL needle against %s, as SQL writes FALSE for an empty IN',
    (_, build, expected) => {
      expect(Expr.evalResult(build(), {})).toEqual(Result.succeed(expected))
    },
  )
  it('Match refuses a NUL in its subject', () => {
    const expr = Expr.matchOrElse(Expr.lit<string>(nulText), { x: true }, false)
    expect(Expr.evalResult(expr, {})).toMatchObject({
      failure: { reason: 'unportable', at: 'match' },
    })
  })

  it('a Match case label holding a NUL is an error where the expression is built', () => {
    const subject = Expr.lit<string>(nulText)
    expect(() => Expr.match(subject, { [nulText]: true })).toThrow(/case label.*holds a NUL/)
    expect(() => Expr.matchOrElse(subject, { [nulText]: true }, false)).toThrow(
      /case label.*holds a NUL/,
    )
  })
})

describe('Numbers', () => {
  it.each([
    { expr: Num.add(Number.MAX_SAFE_INTEGER, 1), at: 'num.add' },
    { expr: Num.sub(Number.MIN_SAFE_INTEGER, 1), at: 'num.sub' },
    { expr: Num.mul(Number.MAX_SAFE_INTEGER, 2), at: 'num.mul' },
  ])('integer arithmetic refuses $at results outside the safe range', ({ expr, at }) => {
    expect(Expr.evalResult(expr, {})).toMatchObject({ failure: { reason: 'unsafe-integer', at } })
    expect(Expr.evaluate(Num.add(Number.MAX_SAFE_INTEGER - 1, 1), {})).toBe(Number.MAX_SAFE_INTEGER)
    expect(Expr.evaluate(Num.sub(Number.MIN_SAFE_INTEGER + 1, 1), {})).toBe(Number.MIN_SAFE_INTEGER)
  })

  const { a, b } = Path.forEnv({ a: Schema.NullOr(Schema.Number), b: Schema.NullOr(Schema.Number) })
  type AB = { readonly a: number | null; readonly b: number | null }

  it.each([
    { operator: 'ord.lt', expr: Ord.lt(a, b) },
    { operator: 'ord.lte', expr: Ord.lte(a, b) },
    { operator: 'ord.gt', expr: Ord.gt(a, b) },
    { operator: 'ord.gte', expr: Ord.gte(a, b) },
  ])('$operator refuses NaN in either operand before null decides', ({ operator, expr }) => {
    for (const env of [
      { a: NaN, b: null },
      { a: null, b: NaN },
      { a: NaN, b: 1 },
      { a: 1, b: NaN },
    ]) {
      expect(Expr.evalResult(expr, env)).toMatchObject({
        failure: { reason: 'non-finite', at: operator },
      })
    }
  })

  it.each(equalities)(
    '$operator refuses NaN in either operand before null decides',
    ({ at, expr }) => {
      for (const env of [
        { left: NaN, right: NaN },
        { left: NaN, right: null },
        { left: null, right: NaN },
        { left: NaN, right: 1 },
        { left: 1, right: NaN },
      ]) {
        expect(Expr.evalResult(expr, env)).toMatchObject({
          failure: { reason: 'non-finite', at },
        })
      }
    },
  )

  it.each([
    { operator: 'eq.in', member: Eq.in<AB, number | null> },
    {
      operator: 'eq.among',
      member: Eq.among<AB, number | null, ReadonlyArray<number | null>>,
    },
  ])(
    '$operator refuses NaN in its needle or any candidate before null decides',
    ({ operator, member }) => {
      for (const { value, candidates } of [
        { value: NaN, candidates: [null] },
        { value: null, candidates: [1, NaN] },
        { value: 1, candidates: [1, NaN] },
      ]) {
        expect(Expr.evalResult(member(a, candidates), { a: value, b: null })).toMatchObject({
          failure: { reason: 'non-finite', at: operator },
        })
      }
    },
  )

  it.each([
    ['a null list is null', () => call(Eq.amongOp, [NaN, null]), null],
    ['no candidate is false', () => Eq.among(NaN, []), false],
  ])(
    'one exception to both screens: eq.among of a NaN needle against %s, as SQL writes FALSE for an empty IN',
    (_, build, expected) => {
      expect(Expr.evalResult(build(), {})).toEqual(Result.succeed(expected))
    },
  )

  it('a -0 read from the environment reads as 0, as arithmetic results do', () => {
    expect(Expr.evaluate(a, { a: -0, b: null })).toBe(0)
    expect(Expr.evaluate(Num.neg(0), {})).toBe(0)
    expect(Expr.evaluate(Num.mul(-1, 0), {})).toBe(0)
  })
})

// §4, the calculus on one page.

type ValueOf<E> = E extends Expr.Expr<never, infer A> ? A : never

const Item = Schema.Struct({ q: Schema.Int })
const Calc = Schema.Struct({
  n: Schema.Int,
  maybe: Schema.NullOr(Schema.Int),
  flag: Schema.NullOr(Schema.Boolean),
  word: Schema.Literals(['yes', 'no']),
  each: Schema.Int,
  xs: Schema.Array(Item),
  ys: Schema.Array(Item),
  list: Schema.NullOr(Schema.Array(Schema.Int)),
  flags: Schema.Array(Schema.NullOr(Schema.Boolean)),
})
type Calc = typeof Calc.Type
const $c = Path.from(Calc)
const calc: Calc = {
  n: 2,
  maybe: null,
  flag: true,
  word: 'yes',
  each: 1,
  xs: [{ q: 2 }, { q: 6 }],
  ys: [{ q: 3 }],
  list: [1, 2, 3],
  flags: [true, false, null, true],
}

/** Opaque terms that record, in order, which of them evaluation ran. */
const recorder = () => {
  const reads: Array<string> = []
  const read = <A>(name: string, value: A) =>
    Expr.opaque({ name }, () => {
      reads.push(name)
      return value
    })
  return { reads, read }
}

/** A custom operation a fold's body may call (a body holds no opaque term), recording each argument. */
const seen: Array<unknown> = []
const Seen = Operation.define({
  id: 'claims.seen',
  version: 1,
  args: [Schema.Number],
  returns: Schema.Boolean,
})
const seenFor = Operation.implementations(
  'seen',
  Operation.implement(Seen, value => {
    seen.push(value)
    return false
  }),
)

const asNumber = (term: Expr.Expr<never, number>) => term
const asText = (term: Expr.Expr<never, string>) => term

describe('SQL and refusal', () => {
  const MAX = Number.MAX_SAFE_INTEGER
  const Entry = Schema.Struct({
    id: Schema.String,
    a: Schema.NullOr(Schema.Int),
    r: Schema.NullOr(Schema.Int),
  })
  const plusOne = Num.add(Path.forSchema(Entry).a, 1)
  const twice = Operation.define({
    id: 'claims.twice',
    version: 1,
    args: [Schema.Int],
    returns: Schema.Int,
  })
  const isNone = Operation.define({
    id: 'claims.isNone',
    version: 1,
    args: [Schema.NullOr(Schema.Int)],
    returns: Schema.Boolean,
    nulls: 'own',
  })
  const isNoneSql = OperationSql.lowerings(
    OperationSql.lowering(isNone, { sqlite: n => OperationSql.piece`(${n} IS NULL)` }),
  )
  const database = () => {
    const db = new DatabaseSync(':memory:')
    db.exec(`CREATE TABLE "t" ("id" TEXT, "a" INTEGER, "r" INTEGER);
      INSERT INTO "t" VALUES ('max', ${MAX}, 0), ('three', 3, 0)`)
    return db
  }

  it('where SQL would use the NULL, the row is not updated, the aggregate says refused, the call is NULL', () => {
    const db = database()
    const Bump = Transition.make({
      state: Entry,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.r, Num.add(state.a, 1))],
    })
    const update = Result.getOrThrow(Sql.toUpdate('t', Bump, {}, { dialect: 'sqlite' }))
    db.prepare(update.text).run(...(update.params as Array<SQLInputValue>))
    expect(db.prepare(`SELECT "id", "r" FROM "t" ORDER BY "id"`).all()).toEqual([
      { id: 'max', r: 0 },
      { id: 'three', r: 4 },
    ])

    const sum = Result.getOrThrow(
      RowsSql.toSql(
        Rows.sum(Entry, () => plusOne),
        {
          dialect: 'sqlite',
          sqliteSum: { maxRows: 2, maxAbsContribution: MAX },
        },
      ),
    )
    const refused = Option.getOrThrow(sum.refused)
    expect(
      db
        .prepare(`SELECT ${sum.value.text} AS "v", ${refused.text} AS "r" FROM "t"`)
        .get(...([...sum.value.params, ...refused.params] as Array<SQLInputValue>)),
    ).toEqual({ v: null, r: 1 })

    const call = Result.getOrThrow(
      Sql.toValue(isNone(plusOne), {
        dialect: 'sqlite',
        rowPrefix: Path.root(),
        foreign: isNoneSql,
      }),
    )
    expect(
      db
        .prepare(`SELECT ${call.text} AS "v" FROM "t" ORDER BY "id"`)
        .all(...(call.params as Array<SQLInputValue>)),
    ).toEqual([{ v: null }, { v: 0 }])
    db.close()
  })

  it('a term whose refusal it cannot test is not lowered there', () => {
    const Doubled = Transition.make({
      state: Entry,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.r, twice(state.r))],
    })
    const foreign = OperationSql.lowerings(
      OperationSql.lowering(twice, { sqlite: n => OperationSql.piece`(2 * ${n})` }),
    )
    const update = Sql.toUpdate('t', Doubled, {}, { dialect: 'sqlite', foreign })
    expect(Result.isFailure(update) && update.failure._tag).toBe('LowerUnsupportedError')
  })
})

describe('§4 introduction', () => {
  it('a term is a tree of nodes that evaluation, partial evaluation and the reads of a term each read', () => {
    const term = Num.add($c.n, 1)
    expect(Path.nodeOf(term)._tag).toBe('Call')
    expect(Expr.evaluate(term, calc)).toBe(3)
    expect(Path.nodeOf(Expr.residualize(term, { n: 2 }))).toEqual(Node.Lit({ value: 3 }))
    expect(Expr.reads(term)).toEqual(Option.some([['n']]))
  })
})

describe('§4 the judgement', () => {
  it('under an environment of type Env, an Expr<Env, A> has a value in A', () => {
    const term = Num.add($c.n, 1)
    expectTypeOf<ValueOf<typeof term>>().toEqualTypeOf<number>()
    expectTypeOf(Expr.evaluate(term, calc)).toEqualTypeOf<number>()
    expect(Expr.evaluate(term, calc)).toBe(3)
  })

  it('the environment is the record a term reads, typed by a Schema.Struct', () => {
    const { n } = Path.forEnv({ n: Schema.Int })
    expect(Expr.evaluate(n, { n: 4 })).toBe(4)
    // @ts-expect-error a record whose `n` is text is not this environment
    expect(Expr.evalResult(n, { n: 'four' })).toEqual(Result.succeed('four'))
  })

  it('evaluating against such a record gives a value in A, null, or a refusal', () => {
    const term = Num.add($c.maybe, 1)
    expect(Expr.evalResult(term, { ...calc, maybe: 1 })).toEqual(Result.succeed(2))
    expect(Expr.evalResult(term, calc)).toEqual(Result.succeed(null))
    expect(Expr.evalResult(term, { ...calc, maybe: Number.MAX_SAFE_INTEGER })).toMatchObject({
      failure: { reason: 'unsafe-integer' },
    })
  })

  it('a term over Env is also a term over any record with more fields', () => {
    const { n } = Path.forEnv({ n: Schema.Int })
    const wider: Expr.Expr<{ readonly n: number; readonly extra: string }, number> = n
    expect(Expr.evaluate(wider, { n: 1, extra: 'x' })).toBe(1)
    // @ts-expect-error a term that reads `n` is not a term over a record without it
    const narrower: Expr.Expr<{ readonly other: number }, number> = n
    expect(narrower).toBe(n)
  })

  it('a term with a value in A is also one with a value in any wider type', () => {
    const one = Expr.lit(1)
    const wider: Expr.Expr<unknown, number | string> = one
    expect(Expr.evaluate(wider, {})).toBe(1)
    // @ts-expect-error a term with a value in `1` is not one with a value in text
    const other: Expr.Expr<unknown, string> = one
    expect(other).toBe(one)
  })
})

describe('§4 one primitive and two shapes', () => {
  const kinds = new Set(['Lit', 'Path', 'Call', 'If', 'Match', 'Rows', 'Opaque'])

  it('the expression is the one primitive, and a Path is itself an expression', () => {
    expect(isExpr($c.n)).toBe(true)
    const term: Expr.Expr<Calc, number> = $c.n
    expect(Expr.evaluate(Num.add(term, $c.n), calc)).toBe(4)
  })

  it('a transition is a guard expression, writes pairing a target path with an expression, and records of expressions', () => {
    const bump = Transition.make({
      state: Schema.Struct({ n: Schema.Int }),
      input: Schema.Struct({ by: Schema.Int }),
      when: ({ state }) => Ord.lt(state.n, 10),
      apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
      emits: ({ input }) => [Transition.emit('Bumped', { by: input.by })],
    })
    expect(isExpr(bump.when)).toBe(true)
    expect(bump.writes.map(write => write.target)).toEqual([['n']])
    expect(bump.writes.every(write => isExpr(write.value))).toBe(true)
    const nodes = [
      Path.nodeOf(bump.when),
      ...bump.writes.map(write => Path.nodeOf(write.value)),
      ...bump.emits.flatMap(emit => emit.fields.map(([, node]) => node)),
    ]
    expect(nodes.every(node => kinds.has(node._tag))).toBe(true)
    expect(Transition.run(bump, { n: 1 }, { by: 2 })).toEqual(Result.succeed({ n: 3 }))
  })

  it('a verdict is true, false with an optional witness, or unknown with a reason', () => {
    const rule = Ord.gt($c.n, 1)
    expect(Verdict.isTrue(Expr.judge(rule, { n: 2 }))).toBe(true)
    for (const verdict of [Expr.judge(rule, { n: 0 }), Expr.judge(Ord.gt(null, 1), {})])
      expect(Verdict.isFalse(verdict) && Option.isNone(verdict.witness)).toBe(true)
    const unknown = Expr.judge(rule, {})
    expect(Verdict.isUnknown(unknown) && unknown.reason.length > 0).toBe(true)
  })
})

describe('§4 four formation rules', () => {
  const One = Operation.define({
    id: 'claims.one',
    version: 1,
    args: [Schema.Number],
    returns: Schema.Number,
  })

  it('seven node kinds, each built by the constructors the table names', () => {
    let element: Node.Node | undefined
    const fold = Arr.any($c.xs, x => {
      element = Path.nodeOf(x.q)
      return Ord.gt(x.q, 0)
    })
    const foreign = Path.nodeOf(One(1))
    const built: Record<string, ReadonlyArray<Node.Node>> = {
      Lit: [Path.nodeOf(Expr.lit(1))],
      Path: [Path.nodeOf(Path.forEnv({ n: Schema.Int }).n), Path.nodeOf($c.n), element!],
      Call: [Path.nodeOf(Num.add(1, 2)), foreign],
      If: [Path.nodeOf(Expr.when(true, { then: 1, else: 2 }))],
      Match: [
        Path.nodeOf(Expr.match($c.word, { yes: 1, no: 2 })),
        Path.nodeOf(Expr.matchOrElse($c.word, { yes: 1 }, 0)),
      ],
      Rows: [Path.nodeOf(fold)],
      Opaque: [Path.nodeOf(Expr.opaque({}, () => 1))],
    }
    expect(Object.keys(built)).toHaveLength(7)
    for (const [tag, nodes] of Object.entries(built)) {
      expect(nodes.map(node => node._tag)).toEqual(nodes.map(() => tag))
    }
    expect(Node.$is('Path')(element!) && element.bound !== undefined).toBe(true)
    expect(Node.$is('Call')(foreign) && Node.isForeign(foreign.op)).toBe(true)
  })

  it("the fourth rule evaluates at most one branch of a choice, and a fold's body once per visited element", () => {
    const { reads, read } = recorder()
    expect(
      Expr.evaluate(Expr.when(true, { then: read('then', 1), else: read('else', 2) }), {}),
    ).toBe(1)
    expect(
      Expr.evalResult(Expr.when(null, { then: read('then', 1), else: read('else', 2) }), {}),
    ).toEqual(Result.succeed(null))
    expect(reads).toEqual(['then'])
    seen.length = 0
    expect(
      Expr.evaluate(
        Arr.any($c.list, x => Seen(x)),
        calc,
        { foreign: seenFor },
      ),
    ).toBe(false)
    expect(seen).toEqual([1, 2, 3])
  })

  describe('choice has two forms', () => {
    it('in both, the subject is evaluated once', () => {
      const { reads, read } = recorder()
      Expr.evaluate(Expr.when(read('cond', true), { then: 1, else: 2 }), {})
      Expr.evaluate(Expr.matchOrElse(read<'yes' | 'no'>('on', 'no'), { yes: 1 }, 0), {})
      expect(reads).toEqual(['cond', 'on'])
    })

    it('in both, a refused subject passes its refusal on, past a fallback', () => {
      const { reads, read } = recorder()
      expect(
        Expr.evalResult(
          Expr.when(refusedBoolean, { then: read('then', 1), else: read('else', 2) }),
          {},
        ),
      ).toMatchObject({ failure: { reason: 'non-finite' } })
      expect(
        Expr.evalResult(
          Expr.matchOrElse(refusedText, { x: read('x', 1) }, read('fallback', 0)),
          {},
        ),
      ).toMatchObject({ failure: { reason: 'unportable', at: 'str.concat' } })
      expect(reads).toEqual([])
    })

    it('If gives null for a null condition', () => {
      expect(
        Expr.evalResult(Expr.when($c.flag, { then: 1, else: 2 }), { ...calc, flag: null }),
      ).toEqual(Result.succeed(null))
    })

    it('Match takes the fallback for a null subject where there is one, and gives null where there is none', () => {
      const { maybeWord } = Path.forEnv({
        maybeWord: Schema.NullOr(Schema.Literals(['yes', 'no'])),
      })
      expect(Expr.evaluate(Expr.matchOrElse(maybeWord, { yes: 1 }, 0), { maybeWord: null })).toBe(0)
      const bare = Node.Match({
        on: Node.Lit({ value: null }),
        cases: [['yes', Node.Lit({ value: 1 })]],
        otherwise: Option.none(),
      })
      expect(evalNode(bare, {})).toBe(null)
    })
  })
})

describe('§4 each node kind', () => {
  it('evalResult returns a refusal as a failure, and evaluate throws it', () => {
    expect(Result.isFailure(Expr.evalResult(refusedNumber, {}))).toBe(true)
    let thrown: unknown
    try {
      Expr.evaluate(refusedNumber, {})
    } catch (error) {
      thrown = error
    }
    expect(Node.isRefusal(thrown)).toBe(true)
  })

  describe('Lit', () => {
    it('Expr.lit reads nothing, its environment type is unknown, and evaluation gives the value', () => {
      const three = Expr.lit(3)
      expectTypeOf(three).toEqualTypeOf<Expr.Expr<unknown, 3>>()
      expect(Expr.reads(three)).toEqual(Option.some([]))
      expect(Expr.evaluate(three, {})).toBe(3)
    })

    it.each([1, true, 'text', null, [1, [null, 'a']], { a: { b: [true] } }])(
      'a literal is a number, a boolean, a string, null, or an array or plain object of these: %j',
      value => {
        expect(Expr.evalResult(Expr.lit(value), {})).toEqual(Result.succeed(value))
      },
    )

    it.each([
      ['a bigint', 1n],
      ['a symbol', Symbol('s')],
      ['a function', () => 1],
      ['an object holding a function', { run: () => 1 }],
      ['a Date', new Date(0)],
      ['a Map', new Map()],
      ['a Set', new Set([1])],
      ['an Option', Option.some(1)],
      ['a class instance', new (class Point {})()],
      ['a list holding a Date', [1, new Date(0)]],
      ['an object holding a Set', { ids: new Set([1]) }],
    ])('a literal holding %s, at any depth, throws where it is built', (_, value) => {
      // @ts-expect-error the type refuses what the runtime must too
      expect(() => Expr.lit(value)).toThrow('[metakit] a literal must be')
    })
  })

  describe('Path', () => {
    it('a field path gives the type the term reads, including null for an absent Option', () => {
      expectTypeOf<ValueOf<typeof $c.n>>().toEqualTypeOf<number>()
      expectTypeOf<ValueOf<typeof $c.maybe>>().toEqualTypeOf<number | null>()
      const { option } = Path.forEnv({ option: Schema.Option(Schema.Int) })
      expectTypeOf<ValueOf<typeof option>>().toEqualTypeOf<number | null>()
      expect(Expr.evaluate(option, { option: Option.some(5) })).toBe(5)
      expect(Expr.evaluate($c.n, calc)).toBe(2)
    })

    it('a step that is missing, undefined or Option.none() reads as null', () => {
      const { inner } = Path.forEnv({
        inner: Schema.Struct({ value: Schema.optional(Schema.Int) }),
      })
      const { option } = Path.forEnv({ option: Schema.Option(Schema.Int) })
      expect(Expr.evalResult(inner.value, { inner: {} }, {})).toEqual(Result.succeed(null))
      expect(Expr.evalResult(inner.value, { inner: { value: undefined } })).toEqual(
        Result.succeed(null),
      )
      expect(Expr.evalResult(option, { option: Option.none() })).toEqual(Result.succeed(null))
    })
  })

  describe('Call', () => {
    const illTyped = call<unknown, number>(Str.lenOp, [42])

    it("the operator's signature types the arguments, and the result gains null where an argument may be null", () => {
      const sure = Num.add($c.n, 1)
      const maybe = Num.add($c.maybe, 1)
      expectTypeOf<ValueOf<typeof sure>>().toEqualTypeOf<number>()
      expectTypeOf<ValueOf<typeof maybe>>().toEqualTypeOf<number | null>()
      // @ts-expect-error `num.add` takes numbers
      expect(() => Num.add($c.n, $c.word)).not.toThrow()
    })

    it('every argument is evaluated, left to right, whatever an earlier one gave, and then the operator runs', () => {
      const { reads, read } = recorder()
      expect(Expr.evaluate(Num.add(read('first', 1), read('second', 2)), {})).toBe(3)
      expect(Expr.evalResult(Num.add(refusedNumber, read('after a refusal', 1)), {})).toMatchObject(
        { failure: { reason: 'unsafe-integer' } },
      )
      expect(
        Expr.evalResult(Num.add(Expr.lit<number | null>(null), read('after null', 1)), {}),
      ).toEqual(Result.succeed(null))
      expect(Expr.evaluate(Bool.and(false, read('after false', true)), {})).toBe(false)
      expect(reads).toEqual(['first', 'second', 'after a refusal', 'after null', 'after false'])
    })

    it('the first refused argument decides the result', () => {
      expect(Expr.evalResult(Num.add(illTyped, refusedNumber), {})).toMatchObject({
        failure: { reason: 'ill-typed' },
      })
      expect(Expr.evalResult(Num.add(refusedNumber, illTyped), {})).toMatchObject({
        failure: { reason: 'unsafe-integer' },
      })
    })

    it('with no refusal, a strict operator gives null for any null argument, and an own-null operator handles null itself', () => {
      expect(Expr.evalResult(Num.add(null, 1), {})).toEqual(Result.succeed(null))
      expect(Expr.evaluate(Eq.is(null, null), {})).toBe(true)
      expect(Expr.evaluate(Opt.getOrElse(Expr.lit<number | null>(null), 1), {})).toBe(1)
    })

    const ownCalls: Array<unknown> = []
    const Own = Operation.define({
      id: 'claims.own',
      version: 1,
      args: [Schema.NullOr(Schema.Number)],
      returns: Schema.Number,
      nulls: 'own',
    })
    const ownFor = Operation.implementations(
      'own',
      Operation.implement(Own, value => {
        ownCalls.push(value)
        return value === null ? 0 : value * 2
      }),
    )

    it('a custom operation runs the implementation the caller passes', () => {
      expect(Expr.evaluate(Own(3), {}, { foreign: ownFor })).toBe(6)
    })

    it('a refused argument decides before the implementation runs, even where the operation handles null itself', () => {
      ownCalls.length = 0
      expect(Expr.evaluate(Own(null), {}, { foreign: ownFor })).toBe(0)
      expect(Expr.evalResult(Own(refusedNumber), {}, { foreign: ownFor })).toMatchObject({
        failure: { reason: 'unsafe-integer', at: 'num.add' },
      })
      expect(ownCalls).toEqual([null])
    })
  })

  describe('a derived operation', () => {
    const Positive = Operation.derived({
      id: 'semantics.positive',
      version: 1,
      definition: Fn.make({ x: Schema.Int }, ({ x }) => Num.add(x, 1))
        .where(({ x }) => Ord.gt(x, 0))
        .returns(Schema.Int),
      args: p => [p.x],
    })
    const foreign = Operation.implementations('positive', Positive.implementation)
    const expansion = (arg: number) =>
      evalNode(Path.nodeOf(Operation.expandDerived(Positive(arg), [Positive])), {})

    it('refuses with the reason its body refused with, through its implementation as through its expansion', () => {
      const run = (arg: number) => evalNode(Path.nodeOf(Positive(arg)), {}, foreign)
      const overflow = Number.MAX_SAFE_INTEGER
      expect(run(overflow)).toMatchObject({ reason: 'unsafe-integer' })
      expect(expansion(overflow)).toMatchObject({ reason: 'unsafe-integer' })
    })

    it('says which mechanism refused when a contract did not hold, and the reasons differ by path', () => {
      expect(evalNode(Path.nodeOf(Positive(-1)), {}, foreign)).toMatchObject({ reason: 'failed' })
      expect(expansion(-1)).toMatchObject({ reason: 'unmatched' })
    })
  })

  describe('If', () => {
    it("the condition is boolean | null, and the result has either branch's type, plus null where the condition may be null", () => {
      const sure = Expr.when(Ord.gt($c.n, 0), { then: 1, else: 'a' })
      const maybe = Expr.when($c.flag, { then: 1, else: 'a' })
      expectTypeOf<ValueOf<typeof sure>>().toEqualTypeOf<1 | 'a'>()
      expectTypeOf<ValueOf<typeof maybe>>().toEqualTypeOf<1 | 'a' | null>()
      // @ts-expect-error the condition is a boolean
      expect(() => Expr.when($c.n, { then: 1, else: 2 })).not.toThrow()
    })

    it.each([
      { condition: true, taken: 'then' },
      { condition: false, taken: 'otherwise' },
    ])('evaluates the condition, then only $taken for $condition', ({ condition, taken }) => {
      const { reads, read } = recorder()
      const term = Expr.when(read('cond', condition), {
        then: read('then', 'then'),
        else: read('otherwise', 'otherwise'),
      })
      expect(Expr.evaluate(term, {})).toBe(taken)
      expect(reads).toEqual(['cond', taken])
    })

    it('a null condition gives null, a refused one passes its refusal on, and any other value is refused as ill-typed', () => {
      expect(Expr.evalResult(Expr.when(null, { then: 1, else: 2 }), {})).toEqual(
        Result.succeed(null),
      )
      expect(Expr.evalResult(Expr.when(refusedBoolean, { then: 1, else: 2 }), {})).toMatchObject({
        failure: { reason: 'non-finite' },
      })
      const text = Node.If({
        cond: Node.Lit({ value: 'yes' }),
        then: Node.Lit({ value: 1 }),
        otherwise: Node.Lit({ value: 2 }),
      })
      expect(evalNode(text, {})).toMatchObject({ reason: 'ill-typed', at: 'if' })
    })
  })

  describe('Match', () => {
    it('the subject is text', () => {
      // @ts-expect-error a number is not a subject
      expect(() => Expr.matchOrElse($c.n, {}, 0)).not.toThrow()
    })

    it('Expr.match takes one case for each value of a string-literal union and no other, checked by the types and again where it is built', () => {
      expect(() =>
        // @ts-expect-error no case for "no"
        Expr.match($c.word, { yes: 1 }),
      ).toThrow(/no case for "no"/)
      expect(() =>
        // @ts-expect-error "maybe" is not a value of `word`
        Expr.match($c.word, { yes: 1, no: 2, maybe: 3 }),
      ).toThrow(/"maybe" is not a value/)
      const wide: Expr.Expr<Calc, string> = $c.word
      expect(() => Expr.match(wide, { yes: 1 })).toThrow(/no case for "no"/)
    })

    it('Expr.matchOrElse takes some of the cases and a fallback', () => {
      const term = Expr.matchOrElse($c.word, { yes: 1 }, 0)
      expect(Expr.evaluate(term, calc)).toBe(1)
      expect(Expr.evaluate(term, { ...calc, word: 'no' })).toBe(0)
    })

    it.each([
      { subject: 'yes' as const, taken: 'yes' },
      { subject: 'no' as const, taken: 'fallback' },
    ])(
      'evaluates the subject once, then only the case whose label equals it, or else the fallback ($subject)',
      ({ subject, taken }) => {
        const { reads, read } = recorder()
        const term = Expr.matchOrElse(
          read<'yes' | 'no'>('on', subject),
          { yes: read('yes', 'yes') },
          read('fallback', 'fallback'),
        )
        expect(Expr.evaluate(term, {})).toBe(taken)
        expect(reads).toEqual(['on', taken])
      },
    )

    it('a value that no case names, with no fallback, is refused as unmatched', () => {
      const wide: Expr.Expr<unknown, string> = Expr.lit('maybe')
      expect(Expr.evalResult(Expr.match(wide, { yes: 1 }), {})).toMatchObject({
        failure: { reason: 'unmatched', at: 'match' },
      })
    })
  })

  describe('Rows', () => {
    const empty = { ...calc, list: [] }

    it("a fold hands its body a path to the element, typed by the list's element Schema", () => {
      const term = Arr.any($c.xs, x => {
        asNumber(x.q)
        // @ts-expect-error the element's `q` is a number
        asText(x.q)
        return Ord.gt(x.q, 2)
      })
      expect(Expr.evaluate(term, calc)).toBe(true)
    })

    it('Arr.any, every, count, sum, min, max, keep and reduce are folds', () => {
      const Plus = Operation.define({
        id: 'claims.plus',
        version: 1,
        args: [Schema.Int, Schema.Int],
        returns: Schema.Int,
        claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
      })
      const folds = [
        Arr.any($c.list, x => Ord.gt(x, 0)),
        Arr.every($c.list, x => Ord.gt(x, 0)),
        Arr.count($c.list, x => Ord.gt(x, 0)),
        Arr.sum($c.list, x => x),
        Arr.min($c.list, x => x),
        Arr.max($c.list, x => x),
        Arr.keep($c.list, x => Ord.gt(x, 0)),
        Arr.reduce($c.list, Plus, x => x),
      ]
      expect(folds.map(fold => Path.nodeOf(fold)._tag)).toEqual(folds.map(() => 'Rows'))
    })

    it('evaluates the list first: a null list gives null, and a refused one passes its refusal on', () => {
      const positive = Arr.any($c.list, x => Ord.gt(x, 0))
      expect(Expr.evalResult(positive, { ...calc, list: null })).toEqual(Result.succeed(null))
      const refusedList = Expr.when(refusedBoolean, { then: $c.list, else: $c.list })
      expect(
        Expr.evalResult(
          Arr.any(refusedList, x => Ord.gt(x, 0)),
          calc,
        ),
      ).toMatchObject({
        failure: { reason: 'non-finite' },
      })
    })

    it('evaluates the body in list order, with each visited element bound', () => {
      seen.length = 0
      Expr.evaluate(
        Arr.every($c.list, x => Bool.not(Seen(x))),
        { ...calc, list: [3, 1, 2] },
        { foreign: seenFor },
      )
      expect(seen).toEqual([3, 1, 2])
    })

    it('any and every stop visiting elements once their result is decided', () => {
      const second = (x: Path.PathAccessor<unknown, number>) => Bool.or(Seen(x), Eq.is(x, 2))
      for (const [term, result] of [
        [Arr.any($c.list, second), true],
        [Arr.every($c.list, x => Bool.not(second(x))), false],
      ] as const) {
        seen.length = 0
        expect(Expr.evaluate(term, calc, { foreign: seenFor })).toBe(result)
        expect(seen).toEqual([1, 2])
      }
    })

    it('an element passes only where its test is true', () => {
      expect(
        Expr.evaluate(
          Arr.count($c.flags, flag => flag),
          calc,
        ),
      ).toBe(2)
      expect(
        Expr.evaluate(
          Arr.every($c.flags, flag => flag),
          { ...calc, flags: [true, null] },
        ),
      ).toBe(false)
    })

    it('over an empty list, any is false, every true, count and sum 0, and min and max null', () => {
      expect(
        Expr.evaluate(
          Arr.any($c.list, x => Ord.gt(x, 0)),
          empty,
        ),
      ).toBe(false)
      expect(
        Expr.evaluate(
          Arr.every($c.list, x => Ord.gt(x, 0)),
          empty,
        ),
      ).toBe(true)
      expect(
        Expr.evaluate(
          Arr.count($c.list, x => Ord.gt(x, 0)),
          empty,
        ),
      ).toBe(0)
      expect(
        Expr.evaluate(
          Arr.sum($c.list, x => x),
          empty,
        ),
      ).toBe(0)
      expect(
        Expr.evalResult(
          Arr.min($c.list, x => x),
          empty,
        ),
      ).toEqual(Result.succeed(null))
      expect(
        Expr.evalResult(
          Arr.max($c.list, x => x),
          empty,
        ),
      ).toEqual(Result.succeed(null))
    })

    it('a refused answer refuses every fold that needs it, except that any and every settle past it', () => {
      const past = (x: Path.PathAccessor<unknown, number>) => Num.add(x, Number.MAX_SAFE_INTEGER)
      const terms: ReadonlyArray<Expr.Expr<Calc, unknown>> = [
        Arr.count($c.list, x => Ord.gt(past(x), 0)),
        Arr.sum($c.list, past),
        Arr.max($c.list, past),
        Arr.any($c.list, x => Ord.lt(past(x), 0)),
      ]
      for (const term of terms) {
        expect(Expr.evalResult(term, calc)).toMatchObject({ failure: { reason: 'unsafe-integer' } })
      }
      const passing = { ...calc, list: [1, -5] }
      expect(
        Expr.evaluate(
          Arr.any($c.list, x => Ord.gt(past(x), 0)),
          passing,
        ),
      ).toBe(true)
      expect(
        Expr.evaluate(
          Arr.every($c.list, x => Ord.lt(past(x), 0)),
          passing,
        ),
      ).toBe(false)
    })
  })
})

describe('§4 scope', () => {
  const xs = [{ q: 1 }, { q: 2 }, { q: 3 }]

  it('a list write that takes a body binds each element in turn', () => {
    const Items = Schema.Struct({ xs: Schema.Array(Item) })
    const None = Schema.Struct({})
    const removed = Transition.make({
      state: Items,
      input: None,
      apply: ({ state }) => [Transition.removeWhere(state.xs, x => Ord.gt(x.q, 2))],
    })
    const patched = Transition.make({
      state: Items,
      input: None,
      apply: ({ state }) => [
        Transition.patchWhere(
          state.xs,
          x => Ord.gt(x.q, 2),
          x => ({ q: Num.add(x.q, 10) }),
        ),
      ],
    })
    expect(Transition.run(removed, { xs }, {})).toEqual(
      Result.succeed({ xs: [{ q: 1 }, { q: 2 }] }),
    )
    expect(Transition.run(patched, { xs }, {})).toEqual(
      Result.succeed({ xs: [{ q: 1 }, { q: 2 }, { q: 13 }] }),
    )
  })

  it('a function binds nothing: calling it substitutes the arguments into its body where the call is built', () => {
    const inc = Fn.make({ k: Schema.Int }, ({ k }) => Num.add(k, 1))
    expect(Node.key(Path.nodeOf(inc.bare({ k: $c.n })))).toBe(
      Node.key(Path.nodeOf(Num.add($c.n, 1))),
    )
  })

  it('a reference to the element names its fold, so a field named each reads as that field inside a fold', () => {
    const above = Arr.any($c.xs, x => Ord.gt(x.q, $c.each))
    expect(Expr.evaluate(above, calc)).toBe(true)
    expect(Expr.evaluate(above, { ...calc, each: 9 })).toBe(false)
  })

  it('a reference belongs to the nearest enclosing fold that binds it: a finished fold placed inside another keeps its own element', () => {
    const prebuilt = Arr.count($c.xs, y => Ord.gt(y.q, 1))
    const outer = Arr.count($c.xs, x => Ord.gt(x.q, prebuilt))
    expect(Expr.evaluate(outer, { ...calc, xs })).toBe(1)
    const counting = Fn.make({ list: Schema.Array(Item), t: Schema.Int }, ({ list, t }) =>
      Arr.count(list, y => Ord.gt(y.q, t)),
    )
    // One fold object inside itself: the inner count is 1 ({ q: 4 }), so the outer is 1; were
    // the inner's element the outer one, the inner would be 0 or 2 by element, and the outer 2.
    const twice = counting.bare({ list: $c.xs, t: counting.bare({ list: $c.xs, t: 2 }) })
    expect(Expr.evaluate(twice, { ...calc, xs: [{ q: 1 }, { q: 4 }] })).toBe(1)
  })

  it('an inner body may read an outer element', () => {
    const crossing = Arr.every($c.xs, x => Arr.any($c.ys, y => Ord.gt(y.q, x.q)))
    expect(Expr.evaluate(crossing, calc)).toBe(false)
    expect(Expr.evaluate(crossing, { ...calc, ys: [{ q: 7 }] })).toBe(true)
  })

  it('a path to the element used after its body is built throws where it is used', () => {
    let leaked: Path.PathAccessor<unknown, { readonly q: number }> | undefined
    Arr.any($c.xs, x => {
      leaked = x
      return true
    })
    expect(() => Ord.gt(leaked!.q, 1)).toThrow(/Arr\.any: "element\.q" reads the element/)
  })

  it('a definition that keeps a term reading an element outside its fold throws', () => {
    let term: Expr.Expr<unknown, boolean | null> | undefined
    Arr.any($c.xs, x => {
      term = Ord.gt(x.q, 1)
      return true
    })
    expect(() => Fn.make({ n: Schema.Int }, () => term!)).toThrow(/fold body it is not inside/)
    expect(() =>
      Transition.make({
        state: Calc,
        input: Schema.Struct({}),
        when: () => term!,
        apply: () => [],
      }),
    ).toThrow(/its guard reads the element of a body it is not inside/)
  })

  it('two folds built apart over the same list with the same body have one key, though each holds a binder of its own', () => {
    const first = Path.nodeOf(Arr.any($c.ys, y => Ord.gt(y.q, 0)))
    const second = Path.nodeOf(Arr.any($c.ys, y => Ord.gt(y.q, 0)))
    const binders = [first, second].map(node => Node.$is('Rows')(node) && node.binder)
    expect(binders[0]).not.toBe(binders[1])
    expect(Node.key(first)).toBe(Node.key(second))
    expect(Node.key(first)).not.toBe(Node.key(Path.nodeOf(Arr.any($c.ys, y => Ord.gt(y.q, 1)))))
  })

  it('a body holds no Opaque term: building one throws', () => {
    expect(() => Arr.any($c.xs, () => Expr.opaque({}, () => true))).toThrow(
      /a body holds no opaque term/,
    )
  })
})

describe('§4 where the calculus stops', () => {
  it('evaluation runs an opaque function with the environment', () => {
    const doubled = Expr.opaque({}, (env: { readonly n: number }) => env.n * 2)
    expect(Expr.evaluate(doubled, { n: 3 })).toBe(6)
  })

  it('Expr.judge runs it only where every path it declares in reads is known, and is unknown otherwise', () => {
    const big = Expr.opaque({ reads: [$c.n] }, (env: Calc) => env.n > 1)
    expect(Verdict.isTrue(Expr.judge(big, { n: 2 }))).toBe(true)
    expect(Verdict.isUnknown(Expr.judge(big, {}))).toBe(true)
    const undeclared = Expr.opaque({}, (env: Calc) => env.n > 1)
    expect(Verdict.isUnknown(Expr.judge(undeclared, calc))).toBe(true)
  })

  it('the portable codec refuses to encode it', () => {
    const exit = Effect.runSyncExit(encodeExpr(Expr.opaque({}, () => 1)))
    expect(Exit.isFailure(exit)).toBe(true)
    expect(JSON.stringify(exit)).toContain('UnsupportedNodeError')
    expect(Exit.isSuccess(Effect.runSyncExit(encodeExpr(Expr.lit(1))))).toBe(true)
  })

  it('a custom operation with no implementation passed is refused as unsupported by evaluation, and is unknown to Expr.judge', () => {
    const Lone = Operation.define({
      id: 'claims.lone',
      version: 1,
      args: [Schema.Number],
      returns: Schema.Number,
    })
    expect(Expr.evalResult(Lone(1), {})).toMatchObject({ failure: { reason: 'unsupported' } })
    expect(Verdict.isUnknown(Expr.judge(Ord.gt(Lone(1), 0), {}))).toBe(true)
  })
})
