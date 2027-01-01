/**
 * `surelyRefused` against metakit's evaluator, for every operation metakit has
 * (`coreOps`) and an application's own: with a refusal in one place and every
 * kind of value in the others, it says "refused" exactly where evaluation
 * refuses whatever the others are.
 */
import { Node } from '@doeixd/metakit'
import { coreOps, evalNode } from '@doeixd/metakit/build'
import { Option, Schema } from 'effect'
import { Expr, Operators } from 'foldkit-entity'
import { foreignOf, readingOf } from 'foldkit-entity/lowering'
import { describe, expect, it } from 'vitest'
import { operands } from '../../metakit/src/conformanceSamples.js'
import { surelyRefused } from '../src/surelyRefused.js'

const lit = (value: unknown): Node.Node => Node.Lit({ value })
const refusal = new Node.Refusal({ reason: 'unsafe-integer', at: 'num.add', detail: 'too large' })
const refused = lit(refusal)
const values = [
  null,
  0,
  1,
  3,
  'a',
  true,
  false,
  [],
  [1],
  ['a'],
  [null],
  {},
  'floor',
  'null',
  // The place a `value.as` reads by.
  { guide: [{ _tag: 'Scalar' }], at: 0 },
].map(lit)

/** Every list of `count` operands, `refused` in the place `at` where one is given. */
const lists = (count: number, at?: number): ReadonlyArray<ReadonlyArray<Node.Node>> =>
  Array.from({ length: count }, (_, place) => (place === at ? [refused] : values)).reduce<
    ReadonlyArray<ReadonlyArray<Node.Node>>
  >((made, pool) => made.flatMap(args => pool.map(each => [...args, each])), [[]])

describe('a refusal among the operands', () => {
  it.each(Object.values(coreOps).map(op => [op.id, op] as const))('of %s', (id, op) => {
    const count = operands[id].length
    const answers = (args: ReadonlyArray<Node.Node>) =>
      !Node.isRefusal(evalNode(Node.Call({ op, args }), {}))
    // The values are ones it does answer, so a refusal below is the operand's.
    expect(lists(count).some(answers)).toBe(true)
    for (let at = 0; at < count; at++) {
      const asked = lists(count, at)
      const always = !asked.some(answers)
      const said = asked.map(args => Option.isSome(surelyRefused(Node.Call({ op, args }))))
      expect([at, new Set(said)]).toEqual([at, new Set([always])])
    }
  })

  it('of an application’s operator, which answers for null and is never given a refusal', () => {
    const { a, b } = { a: Expr.input('a', Schema.Int), b: Expr.input('b', Schema.Int) }
    const always = Expr.operator('test.always', {
      input: [Schema.NullOr(Schema.Int), Schema.NullOr(Schema.Int)],
      output: Schema.Boolean,
      nulls: 'own',
    })
    const operators = Operators.merge(
      Operators.kernel,
      Operators.memory(Operators.implementHandlingNulls(always, () => true)),
    )
    const holds = always(a, Expr.add(a, b))
    const reading = readingOf([holds])
    const node = reading.nodes[0]!
    const answer = (given: object) =>
      evalNode(node, { input: given }, foreignOf(reading, operators))
    expect(answer({ a: null, b: null })).toBe(true)
    expect(Node.isRefusal(answer({ a: Number.MAX_SAFE_INTEGER, b: 1 }))).toBe(true)
    if (!Node.$is('Call')(node)) throw new Error('an operator is a call')
    const { op, args } = node
    const sum = Node.Call({ op, args: [args[0]!, refused] })
    expect(surelyRefused(sum)).toEqual(Option.some(refusal))
  })

  it('is found through any depth of them, and not in a fallback, a branch or a list', () => {
    const { x } = { x: Node.Path({ segments: ['row', 'x'], ast: Option.none() }) }
    const of = (id: Node.CoreOpId, ...args: ReadonlyArray<Node.Node>) =>
      Node.Call({ op: coreOps[id], args })
    const chain = Array.from({ length: 20_000 }).reduce<Node.Node>(
      made => of('bool.and', of('ord.gt', x, lit(1)), made),
      of('ord.gt', refused, lit(1)),
    )
    expect(surelyRefused(chain)).toEqual(Option.some(refusal))
    expect(surelyRefused(of('ord.gt', of('null.coalesce', refused, x), lit(0)))).toEqual(
      Option.some(refusal),
    )
    expect(surelyRefused(of('ord.gt', of('null.coalesce', x, refused), lit(0)))).toEqual(
      Option.none(),
    )
    expect(surelyRefused(Node.If({ cond: x, then: refused, otherwise: lit(1) }))).toEqual(
      Option.none(),
    )
  })
})
