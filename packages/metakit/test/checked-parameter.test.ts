/**
 * An operation whose parameter may be absent, and carries a check around that,
 * is never handed a value the check refuses: not by evaluation, and not by a
 * statement, which refuses to write a call it cannot show to be within it.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Path } from '@doeixd/metakit'
import * as Operation from '@doeixd/metakit/operation'
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'
import * as Sql from '@doeixd/metakit/sql'

const $ = Path.from(Schema.Struct({ row: Schema.Struct({ n: Schema.Int }) }))
const isEven = Schema.makeFilter<unknown>(value => typeof value !== 'number' || value % 2 === 0)

/** The same check on the number, and around what lets it be null, left out as an Option's, or text. */
const parameters = {
  'a number': Schema.Int.check(isEven),
  'a number or null': Schema.NullOr(Schema.Int).check(isEven),
  'a number or text': Schema.Union([Schema.Int, Schema.String]).check(isEven),
  'a number or null, suspended': Schema.NullOr(Schema.suspend(() => Schema.Int)).check(isEven),
}

/** What `app/half`, taking `parameter`, is handed for the number after 2: by evaluation, and by SQLite. */
const handed = (parameter: Schema.Codec<any, any>) => {
  const half = Operation.define({
    id: 'app/half',
    version: 1,
    args: [parameter],
    returns: Schema.Finite,
  })
  const term = half(Num.add($.row.n, 1))
  const given = { evaluation: [] as Array<unknown>, sql: [] as Array<unknown> }
  const into = (to: Array<unknown>) => (value: unknown) => {
    to.push(value)
    return Number(value) / 2
  }
  const foreign = Operation.implementations('js', Operation.implement(half, into(given.evaluation)))
  const evaluated = Result.try(() => Expr.evaluate(term, { row: { n: 2 } }, { foreign }))
  const sql = Sql.toValue(term, {
    dialect: 'sqlite',
    foreign: lowerings(lowering(half, { sqlite: value => piece`half(${value})` })),
  })
  if (Result.isSuccess(sql)) {
    const db = new DatabaseSync(':memory:')
    db.function('half', into(given.sql))
    db.exec('CREATE TABLE "rows" ("n" INTEGER); INSERT INTO "rows" VALUES (2)')
    db.prepare(`SELECT ${sql.success.text} AS v FROM "rows"`).all(
      ...(sql.success.params as Array<SQLInputValue>),
    )
  }
  return { ...given, evaluated: Result.isSuccess(evaluated) }
}

describe('a parameter with a check around it', () => {
  it('has a reader of each kind that hands on what no check refuses', () => {
    expect(handed(Schema.NullOr(Schema.Int))).toEqual({
      evaluation: [3],
      sql: [3],
      evaluated: true,
    })
  })

  it.each(Object.entries(parameters))('is held to it: %s', (_name, parameter) => {
    expect(handed(parameter)).toEqual({ evaluation: [], sql: [], evaluated: false })
  })
})
