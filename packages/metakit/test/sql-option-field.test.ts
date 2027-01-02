import { DatabaseSync } from 'node:sqlite'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Opt, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'
import { optionFields } from './support/optionFields.js'

const sqlite = { dialect: 'sqlite' } as const

it.each(optionFields)(
  'SQLite WHERE, SELECT and CHECK agree with stored Option presence (shape %#)',
  ({ o, some }) => {
    const Row = Schema.Struct({ o })
    const field = Path.forSchema(Schema.Struct({ row: Row })).row.o
    const present = Opt.isSome(field)
    const Required = Row.pipe(Expr.refine(row => Opt.isSome(row.o), { message: 'required' }))
    const where = Result.getOrThrow(Sql.toWhere(present, sqlite))
    const value = Result.getOrThrow(Sql.toValue(present, sqlite))
    const check = Result.getOrThrow(Sql.toCheck(Required, sqlite))
    const whole = Sql.toValue(field, sqlite)
    const scalar = Schema.is(o)(Option.some(0))
    const column = scalar ? 'o' : 'o_x'
    if (!scalar) {
      expect(Result.isFailure(whole) && whole.failure.message).toContain(
        'a read of the struct "row.o": a flattened table has a column for each of its fields and none for the struct',
      )
    }

    const db = new DatabaseSync(':memory:')
    try {
      db.exec(`CREATE TABLE checked (${column} INTEGER, ${check})`)
      const insert = db.prepare('INSERT OR IGNORE INTO checked VALUES (?)')
      const source = `FROM (SELECT ? AS ${column})`
      const select = db.prepare(`SELECT ${value.text} AS present ${source}`)
      const filter = db.prepare(`SELECT 1 ${source} WHERE ${where.text}`)
      for (const [stored, cell] of [
        [Option.none<never>(), null],
        [some, 0],
      ] as const) {
        const row = Row.make({ o: stored })
        const expected = Expr.eval(present, { row })
        expect(select.get(...value.params, cell)?.present).toBe(Number(expected))
        expect(filter.get(cell, ...where.params) !== undefined).toBe(expected)
        expect(Schema.is(Required)(row)).toBe(expected)
        expect(insert.run(cell).changes).toBe(Number(expected))
        if (scalar) {
          const read = Result.getOrThrow(whole)
          expect(
            db.prepare(`SELECT ${read.text} AS held ${source}`).get(...read.params, cell)?.held,
          ).toBe(Expr.eval(field, { row }))
        }
      }
    } finally {
      db.close()
    }
  },
)
