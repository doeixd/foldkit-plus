/**
 * A rewrite into another operation keeps the place a refusal names (#907):
 * `eq.in` over one candidate is `eq.is`, and `eq.among` over one is
 * `eq.equals`, only where that call refuses nothing of its own; elsewhere the
 * residual keeps the call, so it refuses where evaluation does, at the
 * operator the author wrote.
 */
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Eq, Node, Path } from '@doeixd/metakit'
import { evalNode, residualizeNode, sameAnswer } from '@doeixd/metakit/build'

const Env = Schema.Struct({
  text: Schema.String,
  num: Schema.Number,
  int: Schema.Int,
})
const $ = Path.forSchema(Env)
const env = { text: 'a\u0000b', num: Number.NaN, int: 1 }

const opOf = (node: Node.Node): string | undefined =>
  Node.$is('Call')(node) && !Node.isForeign(node.op) ? node.op.id : undefined

describe('a rewrite into another operation keeps the refusal at the operator written (#907)', () => {
  it.each([
    ['eq.in', 'unportable', 'an operand that may hold a NUL', Path.nodeOf(Eq.in($.text, ['a']))],
    ['eq.in', 'non-finite', 'an operand that may be NaN', Path.nodeOf(Eq.in($.num, [1]))],
    ['eq.in', 'non-finite', 'a candidate that is NaN', Path.nodeOf(Eq.in($.int, [Number.NaN]))],
    [
      'eq.among',
      'unportable',
      'an operand that may hold a NUL',
      Path.nodeOf(Eq.among($.text, ['a'])),
    ],
    ['eq.among', 'non-finite', 'an operand that may be NaN', Path.nodeOf(Eq.among($.num, [1]))],
    [
      'eq.among',
      'non-finite',
      'a candidate that is NaN',
      Path.nodeOf(Eq.among($.int, [Number.NaN])),
    ],
  ] as const)('%s refuses %s at itself over %s', (at, reason, _, node) => {
    const concrete = evalNode(node, env)
    expect(concrete).toMatchObject({ _tag: 'Refusal', reason, at })
    const residual = residualizeNode(node, {})
    expect(opOf(residual)).toBe(at)
    expect(sameAnswer(evalNode(residual, env), concrete)).toBe(true)
  })

  it.each([
    ['eq.in', 'eq.is', Path.nodeOf(Eq.in($.int, [3]))],
    ['eq.among', 'eq.equals', Path.nodeOf(Eq.among($.int, [3]))],
  ] as const)('%s over one candidate and an operand it cannot refuse is %s', (_, into, node) => {
    const residual = residualizeNode(node, {})
    expect(opOf(residual)).toBe(into)
    for (const int of [3, 4]) {
      expect(sameAnswer(evalNode(residual, { int }), evalNode(node, { int }))).toBe(true)
    }
  })
})
