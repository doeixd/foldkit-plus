import { Expr, Node, Path } from '@doeixd/metakit'
import { coreOps } from '@doeixd/metakit/build'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { evaluate } from './spec/evaluate.js'

const schema = Schema.Struct({
  direct: Schema.Unknown,
  open: Schema.Unknown,
  ordinary: Schema.Unknown,
  nested: Schema.Array(Schema.Struct({ s: Schema.ReadonlySet(Schema.Unknown) })),
})
const { direct, nested, open, ordinary } = Path.forSchema(schema)
const set = new Set([/a/])
const env = { direct: set, nested: [{ s: set }], open: { s: set }, ordinary: [{ s: [/a/] }] }

const answers = (node: Node.Node) => [
  Expr.evalResult(Expr.fromNode<typeof schema.Type, unknown>(node), env),
  evaluate(node, schema, env),
]

it.each(Object.entries({ direct, nested, open }))(
  'refuses %s unordered set equality before null',
  (_, path) => {
    const value = Path.nodeOf(path)
    const nil = Node.Lit({ value: null })
    for (const args of [
      [value, nil],
      [nil, value],
    ]) {
      for (const answer of answers(Node.Call({ op: coreOps['eq.equals'], args })))
        expect(answer).toMatchObject({ failure: { reason: 'unsupported', at: 'eq.equals' } })
    }
  },
)

it.each(Object.entries({ direct, nested }))(
  'screens the %s unordered needle only when eq.among has a candidate',
  (_, path) => {
    const node = Path.nodeOf(path)
    for (const { value, expected } of [
      { value: null, expected: Result.succeed(null) },
      { value: [], expected: Result.succeed(false) },
      { value: [null], expected: { failure: { reason: 'unsupported', at: 'eq.among' } } },
    ]) {
      const among = Node.Call({ op: coreOps['eq.among'], args: [node, Node.Lit({ value })] })
      for (const answer of answers(among)) expect(answer).toMatchObject(expected)
    }
  },
)

it('distinguishes a nested set from a list of patterns', () => {
  for (const value of [Path.nodeOf(open), Path.nodeOf(nested)]) {
    const same = Node.Call({ op: coreOps['eq.is'], args: [value, value] })
    for (const answer of answers(same))
      expect(answer).toMatchObject({ failure: { reason: 'unsupported', at: 'eq.is' } })
  }
  const same = Node.Call({
    op: coreOps['eq.is'],
    args: [Path.nodeOf(ordinary), Path.nodeOf(ordinary)],
  })
  for (const answer of answers(same)) expect(answer).toMatchObject(Result.succeed(true))
})
