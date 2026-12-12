import { integer, sqliteTable } from 'drizzle-orm/sqlite-core'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import * as Drizzle from '@doeixd/metakit/drizzle'
import * as Operation from '@doeixd/metakit/operation'
import { LowerUnsupportedError } from '@doeixd/metakit/pass'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'

const Row = Schema.Struct({ id: Schema.Int, qty: Schema.Int, values: Schema.Array(Schema.Int) })
const { row, input } = Path.forEnv({ row: Row, input: Row })
const table = sqliteTable('items', { id: integer('id') })
const double = Operation.define({
  id: 'refusal.double',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
})
const items = Relation.make('items', Row)

const refused = (result: Result.Result<unknown, unknown>, node: Node.Node) => {
  if (Result.isSuccess(result) || !(result.failure instanceof LowerUnsupportedError))
    throw new Error('expected SQL to refuse the term')
  for (const part of result.failure.parts) {
    expect(Option.getOrThrow(part.node), part.detail).toBe(node)
  }
}

it.each(['sqlite', 'postgres'] as const)(
  '%s keeps the nested term through lowering and rendering',
  dialect => {
    const bad = Expr.lit(Number.NaN)
    refused(Sql.toWhere(Ord.lt(row.qty, bad), { dialect }), bad.node)
    const outside = input.qty
    refused(Sql.toValue(Num.add(row.qty, outside), { dialect }), outside.node)
    const mixed = Num.add(row.qty, 0.5)
    refused(Sql.toWhere(Ord.gt(mixed, 0), { dialect }), mixed.node)
    const list = Arr.any(row.values, n => Ord.gt(n, 0))
    refused(Sql.toWhere(list, { dialect }), list.node)
    const call = double(2)
    const related = Relation.count(row, items)
    for (const term of [call, related]) {
      const predicate = Ord.gt(term, 1)
      refused(Sql.toWhere(predicate, { dialect }), term.node)
      refused(Drizzle.toWhere(predicate, table, { dialect }), term.node)
    }
    const qty = row.qty
    refused(Drizzle.toWhere(Ord.gt(qty, 1), table, { dialect }), qty.node)
  },
)

it('points through specialization to the original parameter and call', () => {
  const qty = input.qty
  refused(Sql.toWhere(Ord.lt(row.id, qty), { env: { input: { qty: Infinity } } }), qty.node)
  const call = double(qty)
  const predicate = Ord.gt(call, 0)
  const env = { input: { qty: 3 } }
  refused(Sql.toWhere(predicate, { env }), call.node)
  refused(Drizzle.toWhere(predicate, table, { env }), call.node)
})

it('names the second colliding read, including in Drizzle', () => {
  const Collision = Schema.Struct({ x_y: Schema.Int, x: Schema.Struct({ y: Schema.Int }) })
  const { row } = Path.forEnv({ row: Collision })
  const second = row.x.y
  const predicate = Eq.is(row.x_y, second)
  refused(Sql.toWhere(predicate), second.node)
  refused(
    Drizzle.toWhere(predicate, sqliteTable('collision', { x_y: integer('x_y') })),
    second.node,
  )
})

it('keeps the offending write distinct from the guard and other writes', () => {
  const Write = Transition.make({
    state: Row,
    input: Schema.Struct({ by: Schema.Int }),
    apply: ({ state, input }) => [
      Transition.set(state.id, 3),
      Transition.set(state.qty, double(input.by)),
    ],
  })
  const term = Write.writes[1]!.value.node
  refused(Sql.toUpdate('items', Write, { by: 2 }), term)
  refused(Drizzle.toUpdate(Write, { by: 2 }, table), term)
  const Copy = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.qty, state.id)],
  })
  refused(Drizzle.toUpdate(Copy, {}, table), Copy.writes[0]!.value.node)
})

it('keeps the term of a schema rule and of an aggregate contribution', () => {
  const checked = Row.pipe(Expr.refine($ => Ord.lt($.qty, Infinity)))
  const rule = Expr.rulesOf(checked)[0]!.expr.node
  if (!Node.$is('Call')(rule)) throw new Error('expected a comparison')
  refused(Sql.toCheck(checked), rule.args[1]!)
  const total = Rows.sum(Row, row => row.qty)
  refused(RowsSql.toSql(total, { dialect: 'sqlite' }), total.contribution.node)
  const minimum = Rows.min(Row, row => double(row.id))
  refused(RowsSql.toSql(minimum), minimum.expr.node)
})

it('names the original call when rendering a schema rule or specialized guard fails', () => {
  const checked = Row.pipe(Expr.refine($ => Ord.gt(double($.qty), 0)))
  const rule = Expr.rulesOf(checked)[0]!.expr.node
  if (!Node.$is('Call')(rule)) throw new Error('expected a comparison')
  refused(Sql.toCheck(checked), rule.args[0]!)
  const Guarded = Transition.make({
    state: Row,
    input: Schema.Struct({ by: Schema.Int }),
    when: ({ input }) => Ord.gt(double(input.by), 0),
    apply: ({ state }) => [Transition.set(state.id, 1)],
  })
  const guard = Guarded.when.node
  if (!Node.$is('Call')(guard)) throw new Error('expected a guard')
  refused(Sql.toUpdate('items', Guarded, { by: 2 }), guard.args[0]!)
  refused(Drizzle.toUpdate(Guarded, { by: 2 }, table), guard.args[0]!)
})

it('refuses the original array literal when Postgres needs an element type', () => {
  const empty = Expr.lit([])
  refused(Sql.toValue(empty), empty.node)
})
