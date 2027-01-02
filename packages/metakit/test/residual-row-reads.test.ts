/**
 * What partial evaluation leaves reads a row as evaluation does. A row read by
 * its Schema leaves out a key the Schema does not declare, and a read of the
 * same row with no Schema gives that key: a list put into the residual as the
 * value its Schema gives would have lost it.
 */
import { Effect, Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Path } from '../src/index.js'
import * as Interpreter from '../src/interpreter.js'

const Cell = Schema.Struct({ v: Schema.Option(Schema.Int) })
const Row = Schema.Struct({ x: Cell })
const Group = Schema.Struct({ rows: Schema.Array(Row) })
type Row = typeof Row.Type
type Group = typeof Group.Type

const row = { x: { v: Option.some(1), extra: 2 } }
const same = Eq.is(Path.from(Row).x, Path.of<Row>().x)
const rows = Path.forSchema(Schema.Array(Row))
const groups = Path.forSchema(Schema.Array(Group))
const stored = Path.of<ReadonlyArray<Row>>()

const agree = async <E>(
  term: Expr.Expr<E, unknown>,
  env: E & Expr.PartialEnv<E>,
  answer: unknown,
) => {
  expect(Expr.evaluate(term, env)).toEqual(answer)
  expect(Expr.evaluate(Expr.residualize(term, env), env)).toEqual(answer)
  expect((await Effect.runPromise(Interpreter.prepare(term))).evaluateSync(env)).toEqual(answer)
}

describe('a row read by its Schema and read as it is stored', () => {
  it('is read apart in a list with a Schema and in one without', async () => {
    await agree(
      Arr.any(rows, item => Expr.lift(item, same)),
      [row],
      false,
    )
    await agree(
      Arr.any(stored, item => Expr.lift(item, same)),
      [row],
      false,
    )
  })

  it('is read apart after a filter, and in a list inside a row', async () => {
    const kept = Arr.keep(rows, item => Eq.is(item.x.v, 1))
    await agree(
      Arr.any(kept, item => Expr.lift(item, same)),
      [row],
      false,
    )
    await agree(
      Arr.any(groups, group => Arr.any(group.rows, item => Expr.lift(item, same))),
      [{ rows: [row] }],
      false,
    )
  })

  it('leaves the list as its value where no read asks for more', () => {
    const at = Path.forSchema(Schema.Struct({ rows: Schema.Array(Row), n: Schema.Int }))
    const left = Expr.residualize(
      Arr.any(at.rows, item => Eq.is(item.x.v, at.n)),
      { rows: [row] },
    )
    expect(Option.getOrThrow(Expr.reads(left))).toEqual([['n']])
  })
})
