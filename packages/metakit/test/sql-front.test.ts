import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Path, Arr, Node, Num, Ord, Transition } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import * as Key from '@doeixd/metakit/key'
import { Front, Normalize, Pass, Pipeline, refs } from '@doeixd/metakit/kit'
import * as Language from '@doeixd/metakit/language'
import * as Operation from '@doeixd/metakit/operation'
import * as Sql from '@doeixd/metakit/sql'
import * as Tooling from '@doeixd/metakit/tooling'

const Row = Schema.Struct({ id: Schema.Int, qty: Schema.Int })
const Items = Arr.keyed(
  Row,
  Key.by(each => [each.id]),
)
const table = Result.getOrThrow(Sql.toKeyedTable('items', Items, { dialect: 'sqlite' }))
const double = Operation.define({
  id: 'stock.double',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
})
const fold = Pass.rewrite({
  id: 'stock.fold',
  version: 1,
  rewrite: Front.bottomUp(node => {
    if (!Node.$is('Call')(node) || node.op !== double.descriptor) return node
    const arg = node.args[0]!
    return Node.$is('Lit')(arg) &&
      typeof arg.value === 'number' &&
      Number.isSafeInteger(2 * arg.value)
      ? Node.Lit({ value: 2 * arg.value })
      : node
  }),
})
const front = Front.standard.pipe(Pipeline.after(Normalize.pass, fold))

it('specializes the pin, guard and assignment before the keyed update runs the front', () => {
  const Restock = Transition.make({
    state: Schema.Struct({ items: Items }),
    input: Schema.Struct({ key: Schema.Tuple([Schema.Int]), qty: Schema.Int }),
    when: ({ input }) => Ord.gt(double(input.qty), 0),
    apply: ({ state, input }) => [
      Transition.patch(state.items, input.key, () => ({ qty: double(input.qty) })),
    ],
  })
  const input = { key: [6] as const, qty: 5 }
  expect(Result.isFailure(Sql.toKeyedUpdate(table, Restock, input))).toBe(true)
  const update = Result.getOrThrow(Sql.toKeyedUpdate(table, Restock, input, { front }))
  expect(update.params).toEqual([10, 6, 10, 0])
  expect(update.text).toContain('SET "qty" = CAST(? AS INTEGER)')
})

it('lowers the rewritten key literal in the lookup predicate', () => {
  const negate = Pass.rewrite({
    id: 'stock.negate',
    version: 1,
    rewrite: (node: Node.Node) =>
      Node.$is('Lit')(node) && node.value === 7 ? Path.nodeOf(Num.neg(-7)) : node,
  })
  const where = Result.getOrThrow(Sql.toKeyWhere(table, [7], { front: Pipeline.start(negate) }))
  expect(where.params).toEqual([-7])
  expect(where.text).toContain('(- ')
})

it('checks both the operations and the UPDATE left by the readiness front', () => {
  const value = double(3)
  const Set = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.qty, value)],
  })
  const target = Sql.readiness('sqlite', { front })
  expect(Language.readiness(value, Sql.readiness('sqlite')).supported).toBe(false)
  expect(Language.readiness(value, target)).toMatchObject({
    supported: true,
    requiredForeignOps: [],
  })
  if (target._tag !== 'sql' || !target.update) throw new Error('missing SQL update check')
  const entry = Tooling.Definition.transition(refs('SqlFront', { Set }).Set)
  if (entry._tag !== 'Transition') throw new Error('missing transition')
  expect(target.update(entry.transition)).toEqual(Option.none())
})

it('uses the rewritten aggregate expression for its value and its refusal check', () => {
  const count = Rows.count(Row, row => Ord.gt(row.qty, double(3)))
  expect(Result.isFailure(RowsSql.toSql(count))).toBe(true)
  const result = Result.getOrThrow(RowsSql.toSql(count, { dialect: 'sqlite', front }))
  expect(result.value.params).toEqual([6])
  expect(result.refused).toEqual(Option.none())
})
