import { integer, sqliteTable } from 'drizzle-orm/sqlite-core'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr, Node, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { Front, Normalize, Pass, Pipeline } from '@doeixd/metakit/kit'
import * as Rows from '@doeixd/metakit/aggregates'
import * as RowsSql from '@doeixd/metakit/aggregates/sql'
import * as Drizzle from '../src/index.js'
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
    refused(Sql.toWhere(Ord.lt(row.qty, bad), { dialect }), Path.nodeOf(bad))
    const outside = input.qty
    refused(Sql.toValue(Num.add(row.qty, outside), { dialect }), Path.nodeOf(outside))
    const list = Arr.any(row.values, n => Ord.gt(n, 0))
    refused(Sql.toWhere(list, { dialect }), Path.nodeOf(list))
    const call = double(2)
    const related = Relation.count(row, items)
    for (const term of [call, related]) {
      const predicate = Ord.gt(term, 1)
      refused(Sql.toWhere(predicate, { dialect }), Path.nodeOf(term))
      refused(Drizzle.toWhere(predicate, table, { dialect }), Path.nodeOf(term))
    }
    const qty = row.qty
    refused(Drizzle.toWhere(Ord.gt(qty, 1), table, { dialect }), Path.nodeOf(qty))
  },
)

it('points through specialization to the original parameter and call', () => {
  const qty = input.qty
  refused(Sql.toWhere(Ord.lt(row.id, qty), { env: { input: { qty: Infinity } } }), Path.nodeOf(qty))
  const call = double(qty)
  const predicate = Ord.gt(call, 0)
  const env = { input: { qty: 3 } }
  refused(Sql.toWhere(predicate, { env }), Path.nodeOf(call))
  refused(Drizzle.toWhere(predicate, table, { env }), Path.nodeOf(call))
})

describe('a refusal under specialization names the refused operand', () => {
  const Flat = Schema.Struct({ id: Schema.Int, qty: Schema.Number })
  const Given = Schema.Struct({
    yes: Schema.Boolean,
    no: Schema.Boolean,
    bad: Schema.Number,
    one: Schema.Number,
    zero: Schema.Number,
  })
  type Env = { readonly row: typeof Flat.Type; readonly input: typeof Given.Type }
  const { row, input } = Path.forEnv({ row: Flat, input: Given })
  const bad = input.bad
  const env = { input: { yes: true, no: false, bad: Number.NaN, one: 1, zero: 0 } }

  // A front whose pass builds a fresh node for every call and branch, as an author's rewrite may.
  const rebuild = Pass.rewrite({
    id: 'test.rebuild',
    version: 1,
    rewrite: Front.bottomUp(node =>
      Node.$match(node, {
        Call: call => Node.Call({ op: call.op, args: call.args }),
        If: branch =>
          Node.If({ cond: branch.cond, then: branch.then, otherwise: branch.otherwise }),
        Lit: lit => lit,
        Path: path => path,
        Opaque: opaque => opaque,
        Match: match => match,
        Rows: rows => rows,
      }),
    ),
  })
  const rebuilding = Front.standard.pipe(Pipeline.after(Normalize.pass, rebuild))
  const fronts = [Front.standard, rebuilding]

  it('when specialization folds the term around it into the shape of another', () => {
    const lt = Ord.lt(row.qty, bad)
    const gt = Ord.gt(row.id, 0)
    for (const front of fronts) {
      refused(Sql.toWhere(Bool.and(input.yes, Bool.and(lt, gt)), { env, front }), Path.nodeOf(bad))
      refused(
        Sql.toWhere(Bool.or(Expr.lit(false), Bool.or(lt, gt)), { env, front }),
        Path.nodeOf(bad),
      )
    }
  })

  it('when an author pass hands back the refused child in place of its parent', () => {
    const positive = Operation.define({
      id: 'refusal.positive',
      version: 1,
      args: [Schema.Int],
      returns: Schema.Boolean,
    })
    // `true and x` is `x`: the rule hands back a child, which must keep standing for itself.
    const dropTrue = Pass.rewrite({
      id: 'test.dropTrue',
      version: 1,
      rewrite: Front.bottomUp(node =>
        Node.$is('Call')(node) &&
        node.op.id === 'bool.and' &&
        Node.$is('Lit')(node.args[0]!) &&
        node.args[0].value === true
          ? node.args[1]!
          : node,
      ),
    })
    const front = Front.standard.pipe(Pipeline.after(Normalize.pass, dropTrue))
    const call = positive(row.id)
    refused(Sql.toWhere(Bool.and(Expr.lit(true), call), { front }), Path.nodeOf(call))
    // The refused call itself rebuilt by an author pass.
    refused(Sql.toWhere(Bool.and(Expr.lit(true), call), { front: rebuilding }), Path.nodeOf(call))
  })

  it('over generated terms, each refused part is the very node the definition holds', () => {
    let seed = 0x5eed
    const next = (n: number): number => {
      seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) | 0
      return ((seed >>> 0) % 1_000_003) % n
    }
    const leaves: ReadonlyArray<() => Expr.Expr<Env, boolean | null>> = [
      () => Ord.lt(row.qty, bad),
      () => Ord.gt(Num.add(input.zero, row.qty), bad),
      () => input.yes,
      () => input.no,
      () => Expr.lit(true),
      () => Expr.lit(false),
      () => Ord.gt(row.id, 0),
      () => Ord.lt(row.qty, input.one),
      () => Ord.gt(Num.add(input.zero, row.qty), 0),
    ]
    const term = (depth: number): Expr.Expr<Env, boolean | null> => {
      if (depth === 0 || next(4) === 0) return leaves[next(leaves.length)]!()
      const pick = next(4)
      if (pick === 0) return Bool.and(term(depth - 1), term(depth - 1))
      if (pick === 1) return Bool.or(term(depth - 1), term(depth - 1))
      if (pick === 2) return Bool.not(term(depth - 1))
      return Expr.when(term(depth - 1), { then: term(depth - 1), else: term(depth - 1) })
    }
    let refusals = 0
    for (let i = 0; i < 400; i++) {
      const predicate = term(4)
      for (const front of fronts) {
        for (const dialect of ['sqlite', 'postgres'] as const) {
          const result = Sql.toWhere(predicate, { env, front, dialect })
          if (Result.isSuccess(result)) continue
          refusals++
          refused(result, Path.nodeOf(bad))
        }
      }
    }
    expect(refusals).toBeGreaterThan(200)
  })
})

it('names the first read of a table where two places share a column, including in Drizzle', () => {
  const Collision = Schema.Struct({ x_y: Schema.Int, x: Schema.Struct({ y: Schema.Int }) })
  const { row } = Path.forEnv({ row: Collision })
  const first = row.x_y
  const predicate = Eq.is(first, row.x.y)
  refused(Sql.toWhere(predicate), Path.nodeOf(first))
  refused(
    Drizzle.toWhere(predicate, sqliteTable('collision', { x_y: integer('x_y') })),
    Path.nodeOf(first),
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
  const term = Path.nodeOf(Write.writes[1]!.value)
  refused(Sql.toUpdate('items', Write, { by: 2 }), term)
  refused(Drizzle.toUpdate(Write, { by: 2 }, table), term)
  const Copy = Transition.make({
    state: Row,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.qty, state.id)],
  })
  refused(Drizzle.toUpdate(Copy, {}, table), Path.nodeOf(Copy.writes[0]!.value))
})

it('keeps the term of a schema rule and of an aggregate contribution', () => {
  const checked = Row.pipe(Expr.refine($ => Ord.lt($.qty, Infinity)))
  const rule = Path.nodeOf(Expr.rulesOf(checked)[0]!.expr)
  if (!Node.$is('Call')(rule)) throw new Error('expected a comparison')
  refused(Sql.toCheck(checked), rule.args[1]!)
  const total = Rows.sum(Row, row => row.qty)
  refused(RowsSql.toSql(total, { dialect: 'sqlite' }), Path.nodeOf(total.contribution))
  const minimum = Rows.min(Row, row => double(row.id))
  refused(RowsSql.toSql(minimum), Path.nodeOf(minimum.expr))
})

it('names the original call when rendering a schema rule or specialized guard fails', () => {
  const checked = Row.pipe(Expr.refine($ => Ord.gt(double($.qty), 0)))
  const rule = Path.nodeOf(Expr.rulesOf(checked)[0]!.expr)
  if (!Node.$is('Call')(rule)) throw new Error('expected a comparison')
  refused(Sql.toCheck(checked), rule.args[0]!)
  const Guarded = Transition.make({
    state: Row,
    input: Schema.Struct({ by: Schema.Int }),
    when: ({ input }) => Ord.gt(double(input.by), 0),
    apply: ({ state }) => [Transition.set(state.id, 1)],
  })
  const guard = Path.nodeOf(Guarded.when)
  if (!Node.$is('Call')(guard)) throw new Error('expected a guard')
  refused(Sql.toUpdate('items', Guarded, { by: 2 }), guard.args[0]!)
  refused(Drizzle.toUpdate(Guarded, { by: 2 }, table), guard.args[0]!)
})

it('refuses the original array literal when Postgres needs an element type', () => {
  const empty = Expr.lit([])
  refused(Sql.toValue(empty), Path.nodeOf(empty))
})
