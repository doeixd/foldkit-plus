/**
 * W3 step B5: `eq.isNot`, `set.subset` and `set.disjoint` left the closed set
 * and became helpers over the primitives. Each removed operator's evaluation is
 * kept here as the oracle, and its helper must give the same answer (value,
 * null, or a refusal for the same reason) on the awkward operands, in the
 * reference evaluator, the prepared interpreter and partial evaluation, and
 * `judge` must never contradict it.
 */
import { Effect, Equal, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Expr, Node, Path, Sets, Verdict } from '@doeixd/metakit'
import { sameLawAnswer } from '@doeixd/metakit/build'
import { refusedForSet } from '../src/nodeText.js'
import * as Interpreter from '@doeixd/metakit/interpreter'
import { coreOp, screensBoth } from '../src/ops/coreOp.js'

// The removed descriptors, as they read before the removal. Only `Node.apply`
// reads them, so the id they carry (which no longer names them) is never consulted.
const sameValue = (a: unknown, b: unknown): boolean => {
  const left = Node.textIdentity(a)
  const right = Node.textIdentity(b)
  return Object.is(left, right) || (left === 0 && right === 0) || Equal.equals(left, right)
}

const oldIsNot: Node.Op<'eq.is'> = coreOp({
  id: 'eq.is',
  returns: 'boolean',
  nulls: 'own',
  givesNull: 'never',
  screens: screensBoth,
  evaluate: args =>
    args.find(Node.isRefusal) ??
    Node.refusedForEquality('eq.isNot', args) ??
    !sameValue(args[0], args[1]),
  properties: {},
})

const scalarOf = (value: unknown): number | string | Node.Refusal => {
  if (typeof value === 'string') {
    return Node.holdsNul([value]) ? Node.unportable('set') : Node.wellFormed(value)
  }
  if (typeof value !== 'number') return Node.illTyped('set', 'a number or text', value)
  return Number.isFinite(value)
    ? value + 0
    : new Node.Refusal({ reason: 'non-finite', at: 'set', detail: `${value} in a set` })
}

const readPair = (
  rawA: unknown,
  rawB: unknown,
): readonly [ReadonlyArray<number | string>, ReadonlyArray<number | string>] | Node.Refusal => {
  if (!Array.isArray(rawA)) return Node.illTyped('set', 'an array', rawA)
  if (!Array.isArray(rawB)) return Node.illTyped('set', 'an array', rawB)
  let kind: 'number' | 'string' | undefined
  const parse = (items: ReadonlyArray<unknown>): Array<number | string> | Node.Refusal => {
    const out: Array<number | string> = []
    for (const item of items) {
      const scalar = scalarOf(item)
      if (Node.isRefusal(scalar)) return scalar
      const k = typeof scalar === 'number' ? 'number' : 'string'
      if (kind === undefined) kind = k
      else if (kind !== k) return Node.illTyped('set', `a ${kind} in a set of ${kind}s`, scalar)
      out.push(scalar)
    }
    return out
  }
  const a = parse(rawA)
  if (Node.isRefusal(a)) return a
  const b = parse(rawB)
  if (Node.isRefusal(b)) return b
  return [a, b]
}

const oldSetPredicate = (
  decide: (a: ReadonlyArray<unknown>, inB: Set<unknown>) => boolean,
): Node.Op<'set.difference'> =>
  coreOp({
    id: 'set.difference',
    returns: 'boolean',
    nulls: 'strict',
    givesNull: 'ifAnyOperand',
    screens: screensBoth,
    refuses: value => refusedForSet('set', value),
    evaluate: ([rawA, rawB]) => {
      const pair = readPair(rawA, rawB)
      if (Node.isRefusal(pair)) return pair
      return decide(pair[0], new Set(pair[1]))
    },
    properties: {},
  })

const oldSubset = oldSetPredicate((a, inB) => a.every(x => inB.has(x)))
const oldDisjoint = oldSetPredicate((a, inB) => !a.some(x => inB.has(x)))

/** One operand value; `undefined` leaves its key out of the environment. */
type Value = unknown

const MAX = Number.MAX_SAFE_INTEGER
const values: ReadonlyArray<Value> = [
  0,
  -0,
  1,
  0.5,
  MAX,
  -MAX,
  NaN,
  Infinity,
  true,
  false,
  '',
  'ab',
  '\uD83D',
  '�',
  'a\u0000b',
  null,
  undefined,
  [1],
  { a: 1 },
]

const sets: ReadonlyArray<ReadonlyArray<number | string> | null | undefined> = [
  [],
  ['x'],
  ['x', 'y'],
  ['y', 'x', 'x'],
  [1, 2],
  [2],
  [-0],
  [0],
  [NaN],
  [Infinity],
  [1, 'x'],
  ['a\u0000b'],
  ['\uD83D'],
  ['�'],
  null,
  undefined,
]

/** Two operands; an absent key is the value `undefined` stands for. */
type Pair<V> = { readonly a?: V; readonly b?: V }

const envOf = <V>(a: V | undefined, b: V | undefined): Pair<V> => ({
  ...(a === undefined ? {} : { a }),
  ...(b === undefined ? {} : { b }),
})

/** Each part of the environment a residual or a verdict may be given: none, `a`, `b`, both. */
const partsOf = <V>(a: V | undefined, b: V | undefined) =>
  [envOf<V>(undefined, undefined), envOf(a, undefined), envOf(undefined, b), envOf(a, b)] as const

/**
 * What `expr` gives on `env` in every evaluating reader, each against the
 * oracle's `expected`: the names of the readers that disagree.
 */
const agrees = async <Env>(
  expr: Expr.Expr<Env, boolean | null>,
  env: Env,
  parts: ReadonlyArray<Expr.PartialEnv<Env>>,
  expected: unknown,
): Promise<ReadonlyArray<string>> => {
  const wrong: Array<string> = []
  const check = (reader: string, answer: unknown) => {
    if (!sameLawAnswer(answer, expected)) wrong.push(reader)
  }
  check('reference', Result.merge(Expr.evalResult(expr, env)))
  const prepared = await Effect.runPromise(Interpreter.prepare(expr))
  check('prepared', prepared.evaluateSync(env))
  parts.forEach((part, index) => {
    check(`residual ${index}`, Result.merge(Expr.evalResult(Expr.residualize(expr, part), env)))
    const verdict = Expr.judge(expr, part)
    if (Verdict.isTrue(verdict) && expected !== true) wrong.push(`judge True ${index}`)
    // `False` says the predicate does not hold: false or null with no witness,
    // refused for the witness's reason with one.
    if (
      Verdict.isFalse(verdict) &&
      !Option.match(verdict.witness, {
        onNone: () => expected === false || expected === null,
        onSome: refusal => sameLawAnswer(refusal, expected),
      })
    ) {
      wrong.push(`judge False ${index}`)
    }
  })
  return wrong
}

describe('Eq.isNot is Bool.not(Eq.is(a, b))', () => {
  const $ = Path.forSchema(
    Schema.Struct({ a: Schema.optionalKey(Schema.Unknown), b: Schema.optionalKey(Schema.Unknown) }),
  )

  it('answers as eq.isNot did on every pair of awkward values', async () => {
    let checked = 0
    for (const a of values) {
      for (const b of values) {
        const expected = Node.apply(oldIsNot, [a, b])
        const wrong = await agrees(Eq.isNot($.a, $.b), envOf(a, b), partsOf(a, b), expected)
        expect(wrong, `isNot(${String(a)}, ${String(b)})`).toEqual([])
        checked++
      }
    }
    expect(checked).toBe(values.length ** 2)
  })

  it('keeps the reflexive law: isNot(x, x) folds to false over a value that cannot be refused', () => {
    const { n } = Path.forEnv({ n: Schema.Int })
    expect(Expr.show(Expr.residualize(Eq.isNot(n, n), {}))).toBe('false')
    expect(Verdict.isFalse(Expr.judge(Eq.isNot(n, n), {}))).toBe(true)
  })

  it('does not fold isNot(x, x) where x may be refused', () => {
    const { s } = Path.forEnv({ s: Schema.String })
    expect(Expr.show(Expr.residualize(Eq.isNot(s, s), {}))).not.toBe('false')
    expect(Expr.evalResult(Eq.isNot(s, s), { s: 'a\u0000b' })).toMatchObject({
      failure: { reason: 'unportable' },
    })
  })
})

describe('Sets.subset and Sets.disjoint are Arr.isEmpty over difference and intersect', () => {
  const Items = Schema.optionalKey(
    Schema.NullOr(Schema.Array(Schema.Union([Schema.Number, Schema.String]))),
  )
  const $ = Path.forSchema(Schema.Struct({ a: Items, b: Items }))

  it.each([
    ['subset', oldSubset, Sets.subset($.a, $.b)],
    ['disjoint', oldDisjoint, Sets.disjoint($.a, $.b)],
  ] as const)(
    '%s answers as the operator did on every pair of awkward sets',
    async (_, old, expr) => {
      let checked = 0
      for (const a of sets) {
        for (const b of sets) {
          const expected = Node.apply(old, [a, b])
          const wrong = await agrees(expr, envOf(a, b), partsOf(a, b), expected)
          expect(wrong, `${JSON.stringify(a)} against ${JSON.stringify(b)}`).toEqual([])
          checked++
        }
      }
      expect(checked).toBe(sets.length ** 2)
    },
  )

  it('screens non-finite and NUL operands left-to-right before null decides', () => {
    const cases: ReadonlyArray<readonly [Pair<ReadonlyArray<number | string> | null>, string]> = [
      [{ a: [NaN], b: ['a\u0000b'] }, 'non-finite'],
      [{ a: ['a\u0000b'], b: [NaN] }, 'unportable'],
      [{ a: null, b: [NaN] }, 'non-finite'],
      [{ a: null, b: ['a\u0000b'] }, 'unportable'],
    ]
    for (const [env, reason] of cases) {
      for (const [old, expr] of [
        [oldSubset, Sets.subset($.a, $.b)],
        [oldDisjoint, Sets.disjoint($.a, $.b)],
      ] as const) {
        const expected = Node.apply(old, [env.a, env.b])
        expect(expected).toMatchObject({ reason })
        expect(sameLawAnswer(Result.merge(Expr.evalResult(expr, env)), expected)).toBe(true)
      }
    }
  })
})
