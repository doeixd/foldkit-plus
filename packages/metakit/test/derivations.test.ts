/**
 * The derivation catalog (§4 of `docs/semantics.md`; W3 step B6): each
 * abstraction built from public constructors only, and each equal to the term
 * written by hand with the formation rules, on generated inputs: the same
 * value, null, or refusal with the same reason.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Expr, Node, Opt, Num, Ord, Path } from '@doeixd/metakit'
import { evalNode, type ForeignImplementations, sameAnswer, wrap } from '@doeixd/metakit/build'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'
import { drawBelow } from './support/keys.js'

const Env = Schema.Struct({
  a: Schema.NullOr(Schema.Int),
  b: Schema.NullOr(Schema.Int),
  items: Schema.NullOr(Schema.Array(Schema.NullOr(Schema.Int))),
})
type Env = typeof Env.Type
const $ = Path.from(Env)

const MAX = Number.MAX_SAFE_INTEGER
const pool = [0, 1, -1, 2, 7, -12, 99, 100, MAX, -MAX, null]

// A seeded generator, so a failure names an input that reproduces.
const draw = drawBelow(680)
const pick = <A>(items: ReadonlyArray<A>): A => items[draw(items.length)]!
const envs: ReadonlyArray<Env> = Array.from({ length: 400 }, () => ({
  a: pick(pool),
  b: pick(pool),
  items: draw(6) === 0 ? null : Array.from({ length: draw(5) }, () => pick(pool)),
}))

type Outcome = 'value' | 'null' | 'refusal'
const outcome = (answer: unknown): Outcome =>
  Node.isRefusal(answer) ? 'refusal' : answer === null ? 'null' : 'value'

/**
 * Each generated input on which `derived` and `written` part, and the
 * outcomes `written` gave, so a case shows its inputs reached each one.
 */
const compare = (
  derived: Expr.Expr<Env, unknown>,
  written: Expr.Expr<Env, unknown>,
  foreign?: ForeignImplementations,
) => {
  const parted: Array<{ env: Env; derived: unknown; written: unknown }> = []
  const outcomes = new Set<Outcome>()
  for (const env of envs) {
    const left = evalNode(Path.nodeOf(derived), env, foreign)
    const right = evalNode(Path.nodeOf(written), env, foreign)
    outcomes.add(outcome(right))
    if (!sameAnswer(left, right)) parted.push({ env, derived: left, written: right })
  }
  return { parted, outcomes: [...outcomes].sort() }
}

const Count = Schema.NullOr(Schema.Int)
const inc = Fn.make({ k: Count }, ({ k }) => Num.add(k, 1))
const dbl = Fn.make({ k: Count }, ({ k }) => Num.mul(k, 2))
const positive = Fn.make({ k: Count }, ({ k }) => Ord.gt(k, 0))
const small = Fn.make({ k: Count }, ({ k }) => Ord.lt(k, 100))
const past = <E>(term: Expr.Expr<E, number | null>) => Num.add(term, MAX)

describe('the derivation catalog', () => {
  it('identity: Fn.identity called on a path is the path', () => {
    const id = Fn.identity(Count)
    expect(compare(id({ value: $.a }), $.a)).toEqual({
      parted: [],
      outcomes: ['null', 'value'],
    })
  })

  it('composition: Fn.compose(inc, dbl) is dbl written around inc', () => {
    const derived = Fn.compose(inc, dbl)({ k: $.a })
    const written = Num.mul(Num.add($.a, 1), 2)
    expect(compare(derived, written)).toEqual({
      parted: [],
      outcomes: ['null', 'refusal', 'value'],
    })
  })

  it('a predicate: Fn.and of two predicates is their conjunction', () => {
    const derived = Fn.and(positive, small)({ k: $.a })
    const written = Bool.and(Ord.gt($.a, 0), Ord.lt($.a, 100))
    expect(compare(derived, written)).toEqual({ parted: [], outcomes: ['null', 'value'] })
  })

  it('a conditional: Fn.ifElse is an If over the bodies', () => {
    const derived = Fn.ifElse(positive, dbl, inc)({ k: $.a })
    const written = Expr.when(Ord.gt($.a, 0), { then: Num.mul($.a, 2), else: Num.add($.a, 1) })
    expect(compare(derived, written)).toEqual({
      parted: [],
      outcomes: ['null', 'refusal', 'value'],
    })
  })

  describe('a short circuit', () => {
    // JavaScript's `&&` with null for a null left side: Expr.andThen, an If, where `bool.and` evaluates both.
    const left = Ord.gt($.a, 0)
    const right = Ord.lt(past($.b), 0)
    const andThen = Expr.andThen(left, right, Expr.NullAs.Null())

    it('is an If whose untaken branch is false', () => {
      const written = Expr.when(left, { then: right, else: false })
      expect(compare(andThen, written)).toEqual({
        parted: [],
        outcomes: ['null', 'refusal', 'value'],
      })
    })

    const env = { a: -1, b: 1, items: null }

    it('does not refuse for a refused operand in the branch it does not take, as bool.and does', () => {
      expect(Expr.evaluate(andThen, env)).toBe(false)
      expect(Expr.evalResult(Bool.and(left, right), env)).toMatchObject({
        failure: { reason: 'unsafe-integer' },
      })
    })

    // Not a function: a guarded call's guard evaluates every argument that can refuse
    // (`if(null.isNull(q), true, true)`), so a call is strict where the body is not (row 60).
    const strict = Fn.make(
      { p: Schema.NullOr(Schema.Boolean), q: Schema.NullOr(Schema.Boolean) },
      ({ p, q }) => Expr.andThen(p, q, Expr.NullAs.Null()),
    )

    it('is the unguarded call: the guarded call evaluates the untaken operand in its guard', () => {
      expect(Expr.evaluate(strict.bare({ p: left, q: right }), env)).toBe(false)
      expect(Expr.evalResult(strict({ p: left, q: right }), env)).toMatchObject({
        failure: { reason: 'unsafe-integer' },
      })
    })
  })

  it('a finite fold: count is a sum of 1 for each element that passes and 0 otherwise', () => {
    const test = <E>(x: Expr.Expr<E, number | null>) => Ord.gt(past(x), 0)
    const derived = Arr.sum($.items, x => Expr.when(test(x), { then: 1, else: 0 }))
    const written = Arr.count($.items, test)
    expect(compare(derived, written)).toEqual({
      parted: [],
      outcomes: ['null', 'refusal', 'value'],
    })
  })

  describe('a guard', () => {
    const cond = Ord.gt($.a, 0)
    const body = Num.add($.a, 1)
    const check: Expr.Expr<Env, string> = Expr.when(Opt.getOrElse(cond, false), {
      then: 'ok',
      else: 'positive',
    })
    const written = Expr.match(check, { ok: body })

    it('Fn.guard is a Match with no fallback on an If that names the contract', () => {
      const derived = wrap<Env, number | null>(
        Fn.guard([{ cond: Path.nodeOf(cond), contract: 'positive' }], Path.nodeOf(body)),
      )
      expect(Node.key(Path.nodeOf(derived))).toBe(Node.key(Path.nodeOf(written)))
      expect(compare(derived, written)).toEqual({
        parted: [],
        outcomes: ['refusal', 'value'],
      })
      expect(Option.map(Fn.guardOf(Path.nodeOf(written)), guard => guard.contract)).toEqual(
        Option.some('positive'),
      )
    })

    it("a function's where clause is that guard", () => {
      const guarded = inc.where(({ k }) => Ord.gt(k, 0))
      expect(compare(guarded({ k: $.a }), written)).toEqual({
        parted: [],
        outcomes: ['refusal', 'value'],
      })
    })
  })

  describe('a Schema refinement', () => {
    const N = Schema.Struct({ n: Schema.Int })
    const { n } = Path.from(N)
    const values = envs.flatMap(env => (env.a === null ? [] : [{ n: env.a }]))

    it.each([
      ['an Effect check', Schema.Struct({ n: Schema.Int.check(Schema.isGreaterThan(0)) })],
      ['Expr.refine', N.pipe(Expr.refine(row => Ord.gt(row.n, 0)))],
    ])(
      '%s reads back as the rule written by hand, and the Schema accepts what it holds of',
      (_, schema) => {
        const rules = Expr.rulesOf(schema)
        expect(rules).toHaveLength(1)
        const written = Ord.gt(n, 0)
        const is = Schema.is(schema)
        for (const value of values) {
          expect(Expr.evaluate(rules[0]!.expr, value)).toBe(Expr.evaluate(written, value))
          expect(is(value)).toBe(Expr.holds(written, value))
        }
        expect(new Set(values.map(value => Expr.holds(written, value)))).toEqual(
          new Set([true, false]),
        )
      },
    )
  })

  describe('a named derived operation', () => {
    const Add = Operation.derived({
      id: 'derivations.add',
      version: 1,
      definition: Fn.make({ x: Schema.Int, y: Schema.Int }, ({ x, y }) => Num.add(x, y)).returns(
        Schema.Int,
      ),
      args: p => [p.x, p.y],
    })
    const foreign = Operation.implementations('add', Add.implementation)
    const written = Num.add($.a, $.b)

    it('its call, run by its implementation, is its body, reasons included', () => {
      const { parted, outcomes } = compare(Add($.a, $.b), written, foreign)
      expect(outcomes).toEqual(['null', 'refusal', 'value'])
      expect(parted).toEqual([])
    })

    it('a body refusal comes back with its own reason, not failed', () => {
      const out = evalNode(
        Path.nodeOf(Add($.a, $.b)),
        { a: Number.MAX_SAFE_INTEGER, b: 1 },
        foreign,
      )
      expect(out).toMatchObject({ reason: 'unsafe-integer' })
    })

    it('a refusal inside where comes back with its own reason, on both paths', () => {
      const Guarded = Operation.derived({
        id: 'derivations.guarded',
        version: 1,
        definition: Fn.make({ x: Schema.Int, y: Schema.Int }, ({ x }) => x)
          .where(({ x, y }) => Ord.gt(Num.add(x, y), 0))
          .returns(Schema.Int),
        args: p => [p.x, p.y],
      })
      const guardedForeign = Operation.implementations('guarded', Guarded.implementation)
      const env = { a: Number.MAX_SAFE_INTEGER, b: 1 }
      const call = evalNode(Path.nodeOf(Guarded($.a, $.b)), env, guardedForeign)
      const expansion = evalNode(
        Path.nodeOf(Operation.expandDerived(Guarded($.a, $.b), [Guarded])),
        env,
      )
      expect(call).toMatchObject({ reason: 'unsafe-integer' })
      expect(sameAnswer(call, expansion)).toBe(true)
    })

    it('its expansion is its body', () => {
      expect(compare(Operation.expandDerived(Add($.a, $.b), [Add]), written)).toEqual({
        parted: [],
        outcomes: ['null', 'refusal', 'value'],
      })
    })
  })
})
