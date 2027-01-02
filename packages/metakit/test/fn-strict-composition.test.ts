/**
 * A call is strict (plan row 87, #702): `compose(f, g)(a)` has the outcome of
 * `g({ x: f(a) })`, and `contramap(g, …, m)(a)` that of `g(m(a))`, whether or
 * not `g`'s body reads its parameter. An outcome is a value, null, or a
 * refusal with its reason.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Num, Ord, Path } from '../src/index.js'
import * as Fn from '../src/fn.js'

const MAX = Number.MAX_SAFE_INTEGER

const Params = {
  a: Schema.NullOr(Schema.Int),
  b: Schema.Int,
  x: Schema.NullOr(Schema.Number),
  s: Schema.NullOr(Schema.String),
}
const Env = Schema.Struct(Params)
type Env = typeof Env.Type
const $ = Path.forSchema(Env)
const args = { a: $.a, b: $.b, x: $.x, s: $.s }

type First = Fn.Fn<typeof Params, boolean | null>
/** First functions, each refusing on one of the environments below and giving a value or null on the others. */
const firsts: ReadonlyArray<{ readonly name: string; readonly f: First }> = [
  { name: 'a + b > 0', f: Fn.make(Params, ({ a, b }) => Ord.gt(Num.add(a, b), 0)) },
  { name: 'x > 0', f: Fn.make(Params, ({ x }) => Ord.gt(x, 0)) },
  { name: "s = 'a'", f: Fn.make(Params, ({ s }) => Eq.equals(s, 'a')) },
]

const plain: Env = { a: 1, b: 2, x: 1, s: 'a' }
const envs: ReadonlyArray<readonly [string, Env]> = [
  ['plain', plain],
  ['a null', { ...plain, a: null }],
  ['past the safe range', { ...plain, a: MAX, b: MAX }],
  ['NaN', { ...plain, x: Number.NaN }],
  ['NUL text', { ...plain, s: 'a\u0000' }],
]

// Second functions: the parameter's Schema states no rule and admits null, so only a
// strict call evaluates an argument the body does not read.
const ignoresNullable = Fn.make({ flag: Schema.NullOr(Schema.Boolean) }, () => Expr.lit(1))
const ignoresUnknown = Fn.make({ flag: Schema.Unknown }, () => Expr.lit(1))
const reads = Fn.make({ flag: Schema.NullOr(Schema.Boolean) }, ({ flag }) =>
  Expr.when(flag, { then: 1, else: 2 }),
)

type Outcome = { readonly value: unknown } | { readonly refused: string }

const outcomeOf = (result: Result.Result<unknown, { readonly reason: string }>): Outcome =>
  Result.match(result, {
    onSuccess: value => ({ value }),
    onFailure: ({ reason }) => ({ refused: reason }),
  })

/** One reading of a form over an environment: its symbolic call's outcome, and whether its checked run gives a value. */
interface Reading {
  readonly called: Outcome
  readonly checked: Outcome | 'failed'
}

const readFn = <R>(fn: Fn.Fn<typeof Params, R>, env: Env): Reading => {
  const checked = Fn.runChecked(fn, env)
  return {
    called: outcomeOf(Expr.evalResult(fn(args), env)),
    checked: Result.isSuccess(checked) ? { value: checked.success } : 'failed',
  }
}

interface Forms {
  readonly nested: (env: Env) => Outcome
  readonly composed: (env: Env) => Reading
  readonly adapted: (env: Env) => Reading
}

const formsOf = <R>(
  nested: Expr.Expr<Env, R>,
  composed: Fn.Fn<typeof Params, R>,
  adapted: Fn.Fn<typeof Params, R>,
): Forms => ({
  nested: env => outcomeOf(Expr.evalResult(nested, env)),
  composed: env => readFn(composed, env),
  adapted: env => readFn(adapted, env),
})

/** `g({ flag: f(…) })`, `compose(f, g)` and `contramap(g, …, p => ({ flag: f(p) }))` for each second function `g`. */
const seconds: ReadonlyArray<{ readonly name: string; readonly forms: (f: First) => Forms }> = [
  {
    name: 'ignores, NullOr(Boolean)',
    forms: f =>
      formsOf(
        ignoresNullable({ flag: f(args) }),
        Fn.compose(f, ignoresNullable),
        Fn.contramap(ignoresNullable, Params, p => ({ flag: f(p) })),
      ),
  },
  {
    name: 'ignores, Unknown',
    forms: f =>
      formsOf(
        ignoresUnknown({ flag: f(args) }),
        Fn.compose(f, ignoresUnknown),
        Fn.contramap(ignoresUnknown, Params, p => ({ flag: f(p) })),
      ),
  },
  {
    name: 'reads, NullOr(Boolean)',
    forms: f =>
      formsOf(
        reads({ flag: f(args) }),
        Fn.compose(f, reads),
        Fn.contramap(reads, Params, p => ({ flag: f(p) })),
      ),
  },
]

const rows = firsts.flatMap(first =>
  seconds.flatMap(second =>
    envs.map(([envName, env]) => ({
      name: `${second.name} over ${first.name}, ${envName}`,
      forms: second.forms(first.f),
      env,
    })),
  ),
)

describe('Fn.compose and Fn.contramap are strict, as a call is (#702)', () => {
  it.each(rows)('$name', ({ forms: { nested, composed, adapted }, env }) => {
    const expected = nested(env)
    // The checked run is the other reading of the same function: it gives a value exactly where the call does.
    const reading: Reading = {
      called: expected,
      checked: 'value' in expected ? expected : 'failed',
    }
    expect(composed(env)).toEqual(reading)
    expect(adapted(env)).toEqual(reading)
  })

  it('draws a refusal the second function does not read, and values, for every reason', () => {
    const ignored = rows.filter(row => row.name.startsWith('ignores'))
    const outcomes = ignored.map(({ forms, env }) => forms.nested(env))
    const refusals = new Set(outcomes.flatMap(o => ('refused' in o ? [o.refused] : [])))
    expect([...refusals].sort()).toEqual(['non-finite', 'unportable', 'unsafe-integer'])
    expect(outcomes.filter(o => 'value' in o).length).toBeGreaterThan(0)
  })

  it("keeps the issue's case: a sum past the safe range, under a function that reads nothing", () => {
    const Ints = Schema.Struct({ a: Schema.Int, b: Schema.Int })
    const $i = Path.forSchema(Ints)
    const env = { a: MAX, b: MAX }
    const sumIsPositive = Fn.make({ a: Schema.Int, b: Schema.Int }, ({ a, b }) =>
      Ord.gt(Num.add(a, b), 0),
    )
    const one = Fn.make({ flag: Schema.NullOr(Schema.Boolean) }, () => Expr.lit(1))
    const composed = Fn.compose(sumIsPositive, one)
    const adapted = Fn.contramap(one, { a: Schema.Int, b: Schema.Int }, ({ a, b }) => ({
      flag: Ord.gt(Num.add(a, b), 0),
    }))
    const refused = { refused: 'unsafe-integer' }
    expect(
      outcomeOf(Expr.evalResult(one({ flag: sumIsPositive({ a: $i.a, b: $i.b }) }), env)),
    ).toEqual(refused)
    expect(outcomeOf(Expr.evalResult(composed({ a: $i.a, b: $i.b }), env))).toEqual(refused)
    expect(outcomeOf(Expr.evalResult(adapted({ a: $i.a, b: $i.b }), env))).toEqual(refused)
    expect(Result.isFailure(Fn.runChecked(composed, env))).toBe(true)
    expect(Result.isFailure(Fn.runChecked(adapted, env))).toBe(true)
    expect(outcomeOf(Expr.evalResult(composed({ a: $i.a, b: $i.b }), { a: 1, b: 2 }))).toEqual({
      value: 1,
    })
  })
})
