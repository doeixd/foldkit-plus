import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Expr, Node, Path } from '@doeixd/metakit'
import { coreOps } from '@doeixd/metakit/build'
import * as Keyed from '@doeixd/metakit/keyed'
import { evaluate } from './spec/evaluate.js'

const schema = Schema.Struct({ held: Schema.Unknown })
const paths = [Path.of<typeof schema.Type>().held, Path.forSchema(schema).held]
const lines = Arr.keyed(Schema.Struct({ id: Schema.Int }), row => row.id)
const rows = [{ id: 1 }]
const whole = Keyed.make(lines, rows)
const partial = Keyed.partial(lines, rows)
const count = (node: Node.Node) => Node.Call({ op: coreOps['arr.count'], args: [node] })

const answers = (node: Node.Node, held: unknown) => [
  Expr.evalResult(Expr.fromNode<typeof schema.Type, unknown>(node), { held }),
  evaluate(node, schema, { held }),
]

const refused = (held: unknown) => {
  for (const { node } of paths)
    for (const read of [node, count(node), Node.Call({ op: coreOps['eq.is'], args: [node, node] })])
      for (const answer of answers(read, held))
        expect(answer).toMatchObject({ failure: { reason: 'unsupported', at: 'path' } })
}

it.each(['HeldList', 'KeyedTable'])('refuses a %s mark before reading a size or rows', name => {
  const mark = Symbol.for('@doeixd/metakit/' + name)
  let reads = 0
  const forged = {
    get [mark]() {
      reads++
      return true
    },
    get size() {
      reads++
      return 1
    },
    get rows() {
      reads++
      return rows
    },
  }
  refused(forged)
  refused({ nested: forged })
  expect(reads).toBe(0)
  refused({ [mark]: true, size: 99 })
  refused(Object.assign([1], { [mark]: true }))
})

it('refuses spread copies while retaining the original whole list', () => {
  refused({ ...whole })
  refused({ ...partial })
  for (const { node } of paths) {
    for (const answer of answers(node, whole)) {
      if (!('success' in answer)) throw new Error('a genuine list was refused')
      expect(answer.success).toBe(whole)
    }
    for (const answer of answers(count(node), whole)) expect(answer).toEqual(Result.succeed(1))
  }
})

it('an inherited mark does not authorize an exotic value as a logical list', () => {
  const inherited = Object.create({ [Symbol.for('@doeixd/metakit/HeldList')]: true })
  const { held } = Path.of<typeof schema.Type>()
  for (const answer of answers(held.node, inherited))
    expect(answer).toMatchObject({ failure: { reason: 'unsupported', at: 'path' } })
})
