import { Effect, Result } from 'effect'
import { Expr, Node, Num, Ord, Path, Verdict } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Kit from '@doeixd/metakit/kit'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import { Law } from '@doeixd/metakit/pass/laws'
import * as Prove from '@doeixd/metakit/prove'
import * as Sql from '@doeixd/metakit/sql'
import { describe, expect, it } from 'vitest'
import {
  applyBps,
  Billing,
  billingFront,
  billingImpls,
  foldDiscounts,
  Order,
  stackDiscounts,
  Tier,
} from '../src/billing/index.js'
import { billingSqlFor } from '../src/billing/sql.js'

const $order = Path.from(Order)

/** The orders a billing rule runs over: every tier against amounts and rates at and around their bounds. */
const orders: ReadonlyArray<Order> = [0, 1, 4_999, 5_000, 10_000, 100_000_000].flatMap(subtotal =>
  Tier.values.flatMap(tier =>
    [0, 1, 500, 9_999, 10_000].map(promoBps => ({ subtotal, tier, promoBps })),
  ),
)

/** An answer as plain data: the value, or the refusal's reason. */
type Plain =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly reason: string }

const evaluate = (node: Node.Node, env: Order): Plain =>
  Result.match(
    Expr.evalResult(Expr.fromNode<Order, unknown>(node), env, { foreign: billingImpls }),
    {
      onSuccess: value => ({ ok: true, value }),
      onFailure: refusal => ({ ok: false, reason: refusal.reason }),
    },
  )

const outcome = (answer: Plain): string =>
  answer.ok ? (answer.value === null ? 'null' : 'value') : answer.reason

const opOf = (expr: Expr.Expr<never, unknown>): Node.AnyOp => {
  const node = Path.nodeOf(expr)
  if (!Node.$is('Call')(node)) throw new Error('not a call')
  return node.op
}

const literals = [0, 1, 500, 1_500, 6_000, 10_000, 10_001, -1, 2.5, null, 100_000_000]
const leaves: ReadonlyArray<Node.Node> = [
  ...literals.map(value => Node.Lit({ value })),
  Path.nodeOf($order.subtotal),
  Path.nodeOf($order.promoBps),
]
const ops: ReadonlyArray<Node.AnyOp> = [
  stackDiscounts.descriptor,
  applyBps.descriptor,
  opOf(Num.add($order.subtotal, 1)),
  opOf(Ord.gte($order.subtotal, 1)),
]

/** A seeded walk over billing terms: the two operations over literals inside and outside their Schemas, at every depth. */
const generate = (seed: number, count: number): ReadonlyArray<Node.Node> => {
  let state = seed
  const next = (below: number): number => {
    // mulberry32: an LCG's low bits cycle too soon to pick from small sets
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) % below
  }
  const term = (depth: number): Node.Node =>
    depth === 0 || next(4) === 0
      ? leaves[next(leaves.length)]!
      : Node.Call({ op: ops[next(ops.length)]!, args: [term(depth - 1), term(depth - 1)] })
  return Array.from({ length: count }, () => term(3))
}

const terms = generate(20_261_212, 300)

describe('a billing rewrite every target runs', () => {
  it('Law.same: foldDiscounts changes no answer on generated billing terms and orders', () => {
    const result = Law.same({
      pass: foldDiscounts,
      cases: terms.map(input => ({ input, envs: orders })),
      evaluateInput: evaluate,
      evaluateOutput: evaluate,
    })
    expect(result).toEqual(Result.succeed({ checked: terms.length * orders.length, declined: 0 }))
    // The law compared values, nulls and refusals, and the rewrite changed terms.
    const reached = new Set(terms.flatMap(term => orders.map(env => outcome(evaluate(term, env)))))
    expect([...reached].sort()).toEqual(['ill-typed', 'null', 'value'])
    const folded = terms.filter(term => Result.getOrThrow(foldDiscounts.run(term)) !== term)
    expect(folded.length).toBeGreaterThan(terms.length / 10)
    // Every term over every order takes 8.5 s alone on a laptop, past the default limit of 5 s.
  }, 30_000)

  it('Law.same fails a planted rewrite that drops the 100% cap', () => {
    const uncapped = Kit.Pass.rewrite({
      id: 'billing.uncapped',
      version: 1,
      rewrite: Kit.Front.bottomUp(node => {
        if (!Node.$is('Call')(node) || node.op !== stackDiscounts.descriptor) return node
        const [a, b] = node.args
        return a !== undefined &&
          b !== undefined &&
          Node.$is('Lit')(a) &&
          Node.$is('Lit')(b) &&
          typeof a.value === 'number' &&
          typeof b.value === 'number'
          ? Node.Lit({ value: a.value + b.value })
          : node
      }),
    })
    const result = Law.same({
      pass: uncapped,
      cases: terms.map(input => ({ input, envs: orders })),
      evaluateInput: evaluate,
      evaluateOutput: evaluate,
    })
    expect(Result.isFailure(result) && result.failure.pass.id).toBe('billing.uncapped')
  })

  const rule = Ord.gte($order.promoBps, Billing.billing.stackDiscounts(1_000, 500))

  it('Compile lowers a rule it refuses without the front', () => {
    expect(() => Compile.expr(rule)).toThrow(LowerUnsupportedError)
    const compiled = Compile.expr(rule, { front: billingFront })
    for (const order of orders) {
      expect(compiled(order)).toEqual({ ok: true, value: order.promoBps >= 1_500 })
    }
  })

  it('SQL binds the folded discount where it would compute it', () => {
    const options = {
      dialect: 'postgres' as const,
      rowPrefix: Path.root(),
      foreign: billingSqlFor('postgres'),
    }
    const plain = Result.getOrThrow(Sql.toWhere(rule, options))
    expect(plain.text).toContain('LEAST')
    const fronted = Result.getOrThrow(Sql.toWhere(rule, { ...options, front: billingFront }))
    expect(fronted.text).not.toContain('LEAST')
    expect(fronted.params).toEqual([1_500])
  })

  it('the prover proves what it could not read without the front', async () => {
    const goal = Ord.lte($order.promoBps, Billing.billing.stackDiscounts(9_000, 1_000))
    const plain = await Effect.runPromise(Prove.invariant(Order, goal))
    expect(Verdict.isTrue(plain)).toBe(false)
    const fronted = await Effect.runPromise(Prove.invariant(Order, goal, { front: billingFront }))
    expect(Verdict.isTrue(fronted)).toBe(true)
  })
})
