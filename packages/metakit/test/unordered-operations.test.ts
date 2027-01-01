import { Redacted, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Expr, Node, Path } from '@doeixd/metakit'
import { coreOps } from '@doeixd/metakit/build'
import { folds } from '../src/ops/folds.js'
import { UNORDERED_MEMBER } from '../src/loweredTable.js'
import { readLiteral } from '../src/readLiteral.js'

const Input = Schema.Struct({ bag: Schema.Unknown, row: Schema.Struct({ id: Schema.Int }) })
const { bag, row } = Path.forSchema(Input)

// An Unknown path can read a set as a list. Exercise the operators at the node
// boundary without asserting a static list type for that path.
const call = (op: Node.Op, ...args: Node.Node[]) =>
  Node.Call({ op, args: [Path.nodeOf(bag), ...args] })
const lit = (value: unknown) => Node.Lit({ value })
const fold = (id: Node.RowsFold) =>
  Arr.rowsOver(folds[id], Path.nodeOf(bag), { binder: Node.binder(), where: lit(true) })
const read = (node: Node.Node, bag: unknown) =>
  Expr.evalResult(Expr.fromNode<typeof Input.Type, unknown>(node), { bag, row: { id: 3 } })

const needsOrder = [
  ['arr.at', call(coreOps['arr.at'], lit(0))],
  ['arr.with', call(coreOps['arr.with'], lit(0), lit(1))],
  ['arr.append', call(coreOps['arr.append'], lit(1))],
  ['arr.append', call(coreOps['arr.append'], Path.nodeOf(row))],
  ['arr.has', call(coreOps['arr.has'], lit(1))],
  ['rows.find', fold('find')],
  ['rows.keep', fold('keep')],
  ['rows.patch', fold('patch')],
] as const

it.each([
  ['patterns', [/a/, /b/]],
  ['redacted values', [Redacted.make('a'), Redacted.make('b')]],
] as const)('refuses only the uses that need an order for %s', (_, members) => {
  for (const list of [members, [...members].reverse()]) {
    const set = new Set<unknown>(list)
    for (const [at, node] of needsOrder) {
      expect(read(node, set)).toMatchObject({
        failure: { reason: 'unsupported', at, detail: UNORDERED_MEMBER },
      })
    }
    expect(read(call(coreOps['arr.count']), set)).toEqual(Result.succeed(2))
    expect(read(fold('any'), set)).toEqual(Result.succeed(true))
    expect(read(fold('every'), set)).toEqual(Result.succeed(true))
    expect(Result.getOrThrow(read(call(coreOps['arr.at'], lit(0)), list))).toBe(list[0])
  }
})

it('refuses a move before the no-match shortcut when the rows have no order', () => {
  const rows = [
    { id: 1, pattern: /a/ },
    { id: 1, pattern: /b/ },
  ]
  const move = call(coreOps['arr.move'], lit('id'), lit(2), lit(0))
  expect(read(move, new Set(rows))).toMatchObject({
    failure: { reason: 'unsupported', at: 'arr.move', detail: UNORDERED_MEMBER },
  })
  expect(Result.getOrThrow(read(move, rows))).toEqual(rows)
})

it('a null or invalid index decides before the operation needs a position', () => {
  const set = new Set([/a/, /b/])
  for (const op of [coreOps['arr.at'], coreOps['arr.with']]) {
    const item = op.id === 'arr.with' ? [lit(1)] : []
    expect(read(call(op, lit(null), ...item), set)).toEqual(Result.succeed(null))
    expect(read(call(op, lit(0.5), ...item), set)).toMatchObject({
      failure: { reason: 'ill-typed', at: op.id },
    })
  }
})

it('specializing a known set leaves a position open even when its index is known', () => {
  const known = { bag: new Set([/a/, /b/]) }
  const env = { ...known, row: { id: 0 } }
  for (const index of [lit(0), Path.nodeOf(row.id)]) {
    const expr = Expr.fromNode<typeof Input.Type, unknown>(call(coreOps['arr.at'], index))
    for (const partial of [known, env]) {
      expect(Expr.evalResult(Expr.residualize(expr, partial), env)).toMatchObject({
        failure: { reason: 'unsupported', at: 'arr.at', detail: UNORDERED_MEMBER },
      })
    }
  }
  expect(readLiteral(Path.nodeOf(bag), 1, known.bag)).toMatchObject({
    reason: 'unsupported',
    at: 'path',
    detail: UNORDERED_MEMBER,
  })
  expect(readLiteral(Path.nodeOf(bag), 1, new Set([2, 1]))).toMatchObject({ value: [1, 2] })
})

it('a residual position still reads a set held as an element', () => {
  for (const index of [lit(0), Path.nodeOf(row.id)]) {
    const element = call(coreOps['arr.at'], index)
    const at = Expr.fromNode<typeof Input.Type, unknown>(
      Node.Call({ op: coreOps['arr.at'], args: [element, lit(0)] }),
    )
    const readFirst = (bag: unknown) =>
      Expr.evalResult(Expr.residualize(at, { bag }), { bag, row: { id: 0 } })
    expect(readFirst([new Set([/a/])])).toMatchObject({
      failure: { reason: 'unsupported', at: 'arr.at', detail: UNORDERED_MEMBER },
    })
    expect(readFirst([new Set([2, 1])])).toEqual(Result.succeed(1))
  }
})
