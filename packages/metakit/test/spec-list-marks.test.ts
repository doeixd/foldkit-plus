import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Expr, Node, Path } from '@doeixd/metakit'
import { coreOps } from '@doeixd/metakit/build'
import * as Keyed from '@doeixd/metakit/keyed'
import { holdKeyed } from '@doeixd/metakit/lowered'
import { evaluate } from './spec/evaluate.js'

const schema = Schema.Struct({ held: Schema.Unknown })
const paths = [Path.of<typeof schema.Type>().held, Path.forSchema(schema).held]
const lines = Arr.keyed(Schema.Struct({ id: Schema.Int }), row => row.id)
const rows = [{ id: 1 }]
const whole = Keyed.make(lines, rows)
const partial = Keyed.partial(lines, rows)
const page = holdKeyed(rows, { _tag: 'Keyed', field: 'id' })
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

it('refuses a marked record without asking for completeness even if a descriptor trap throws', () => {
  const table = Symbol.for('@doeixd/metakit/KeyedTable')
  const list = Symbol.for('@doeixd/metakit/HeldList')
  for (const trap of [table, list, 'whole']) {
    let checks = 0
    const marked = new Proxy(
      { [table]: true, [list]: true },
      {
        getOwnPropertyDescriptor(target, key) {
          if (key === 'whole') checks++
          if (key === trap) throw new Error('trap')
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      },
    )
    refused(marked)
    expect(checks).toBe(0)
  }
})

it('a known subset never supplies the whole list, even inside an open record', () => {
  refused(partial)
  refused({ nested: partial })
  refused({ ...partial })
})

it('refuses marks that omit completeness or try to compute it', () => {
  let reads = 0
  const forge = (complete: PropertyDescriptorMap) =>
    Object.create(Object.getPrototypeOf(whole), {
      [Symbol.for('@doeixd/metakit/KeyedTable')]: { value: true },
      [Symbol.for('@doeixd/metakit/HeldList')]: { value: true },
      ...complete,
    })
  refused(forge({}))
  refused(forge({ whole: { get: () => ++reads > 0 } }))
  for (const mark of ['HeldList', 'KeyedTable'])
    refused(
      forge({
        [Symbol.for('@doeixd/metakit/' + mark)]: { get: () => ++reads > 0 },
        whole: { value: true },
      }),
    )
  expect(reads).toBe(0)
})

it.each([
  ['host', whole],
  ['page', page],
] as const)('reads a whole %s list but refuses copies', (_, list) => {
  if (typeof list !== 'object' || list === null) throw new Error('expected a table')
  refused({ ...list })
  // Only the maker knows which identity it issued. A descriptor copy and a
  // transparent proxy leave no structural difference for the specification.
  const copy = Object.freeze(
    Object.create(Object.getPrototypeOf(list), Object.getOwnPropertyDescriptors(list)),
  )
  for (const { node } of paths) {
    for (const answer of answers(node, list)) {
      if (!('success' in answer)) throw new Error('a genuine list was refused')
      expect(answer.success).toBe(list)
    }
    for (const answer of answers(count(node), list)) expect(answer).toEqual(Result.succeed(1))
    const expr = Expr.fromNode<typeof schema.Type, unknown>(node)
    for (const held of [copy, new Proxy(list, {}), { nested: copy }])
      expect(Expr.evalResult(expr, { held })).toMatchObject({
        failure: { reason: 'unsupported', at: 'path' },
      })
  }
})

it('an inherited mark does not authorize an exotic value as a logical list', () => {
  const inherited = Object.create({ [Symbol.for('@doeixd/metakit/HeldList')]: true })
  const { held } = Path.of<typeof schema.Type>()
  for (const answer of answers(held.node, inherited))
    expect(answer).toMatchObject({ failure: { reason: 'unsupported', at: 'path' } })
})
