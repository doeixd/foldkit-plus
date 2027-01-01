import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, For, Num, Path } from '../src/index.js'
import * as Machine from '../src/machine.js'

const Env = Schema.Struct({ a: Schema.Number, b: Schema.Number })
const $ = Path.from(Env)
const sumOf = (table: For.ForTable<ReadonlyArray<{ readonly n: { readonly by: number } }>>) =>
  Expr.eval(
    For.sum(table, ({ each }) => Num.add($.a, each.n.by)),
    { a: 1, b: 2 },
  )

it('a table is what it was made with, whatever its rows become', () => {
  const rows = [{ n: { by: 1 } }, Object.freeze({ n: { by: 2 } })]
  const table = For.table('steps', rows)
  expect(sumOf(table)).toBe(5)
  rows[0]!.n.by = 100
  rows[1]!.n.by = 100
  expect(sumOf(table)).toBe(5)
  expect(Object.isFrozen(table.values[0]!.n)).toBe(true)
})

it('a row keeps what is known by who it is', () => {
  const { phase } = Machine.phases(Schema.Struct({ at: Schema.Literals(['A', 'B']) }), s => s.at)
  const child = Machine.make({ state: Env, transitions: {} })
  const lifted = Machine.lift(Path.from(Schema.Struct({ child: Env })).child, child)
  const [row] = For.table('kept', [{ phase: phase.A, lifted, range: For.range(0, 2) }]).values
  expect(row.phase).toBe(phase.A)
  expect(row.lifted).toBe(lifted)
  expect(Path.nodeOf(For.count(row.range, () => true))).toEqual(
    Path.nodeOf(For.count(For.range(0, 2), () => true)),
  )
})

it('a row may hold a path, which the body is given as it is', () => {
  const table = For.table('fields', [
    { at: $.a, times: 2 },
    { at: $.b, times: 3 },
  ])
  const total = For.sum(table, ({ each }) => Num.mul(each.at, each.times))
  expect(Expr.eval(total, { a: 1, b: 2 })).toBe(8)
  const added = For.table('terms', [{ at: Num.add($.a, 1) }, { at: Num.add($.b, 1) }])
  expect(
    Expr.eval(
      For.sum(added, ({ each }) => each.at),
      { a: 1, b: 2 },
    ),
  ).toBe(5)
})
