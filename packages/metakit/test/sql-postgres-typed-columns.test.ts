/**
 * A parameter Postgres meets beside a column is typed by it, so text compares
 * with, and is written into, a `uuid` or enum column; a call over literals
 * alone has no column to type them and its parameters are cast (#694).
 */
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Eq, Expr, Opt, Path, Transition } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

const Row = Schema.Struct({ id: Schema.String, mood: Schema.String, n: Schema.Int })
const row = Path.from(Row)
const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'

let pg: PGlite
beforeAll(async () => {
  pg = new PGlite()
  await pg.exec(`CREATE TYPE mood AS ENUM ('happy', 'sad');
    CREATE TABLE rows ("id" uuid PRIMARY KEY, "mood" mood NOT NULL, "n" bigint NOT NULL);`)
})
afterAll(async () => {
  await pg.close()
})
const seed = async () => {
  await pg.exec(`DELETE FROM rows; INSERT INTO rows VALUES ('${id}', 'happy', 1);`)
}

describe('Postgres parameters beside a column', () => {
  it('compares a uuid column with a text parameter', async () => {
    await seed()
    const where = Result.getOrThrow(Sql.toWhere(Eq.is(row.id, id), { rowPrefix: Path.root() }))
    // The value is pinned to code points, and Postgres drops the clause beside a `uuid` (#855).
    expect(where.text).toBe(
      '(("id" IS NOT DISTINCT FROM $1) AND ("id" IS NOT DISTINCT FROM $2 COLLATE "C"))',
    )
    const found = await pg.query(`SELECT 1 FROM rows WHERE ${where.text}`, [...where.params])
    expect(found.rows).toHaveLength(1)
  })

  it('compares an enum column with a text parameter', async () => {
    await seed()
    const where = Result.getOrThrow(
      Sql.toWhere(Eq.is(row.mood, 'happy'), { rowPrefix: Path.root() }),
    )
    const found = await pg.query(`SELECT 1 FROM rows WHERE ${where.text}`, [...where.params])
    expect(found.rows).toHaveLength(1)
  })

  it('writes text into an enum column and finds the uuid row by whereId', async () => {
    await seed()
    const Cheer = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.mood, 'sad')],
    })
    const update = Result.getOrThrow(
      Sql.toUpdate('rows', Cheer, {}, { whereId: { field: state => state.id, value: id } }),
    )
    await pg.query(update.text, [...update.params])
    const found = await pg.query<{ mood: string }>('SELECT mood::text AS mood FROM rows')
    expect(found.rows).toEqual([{ mood: 'sad' }])
  })

  it('writes text into a uuid column', async () => {
    await seed()
    const Move = Transition.make({
      state: Row,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.id, '00000000-0000-4000-8000-000000000001')],
    })
    const update = Result.getOrThrow(Sql.toUpdate('rows', Move, {}))
    await pg.query(update.text, [...update.params])
    const found = await pg.query<{ id: string }>('SELECT id::text AS id FROM rows')
    expect(found.rows).toEqual([{ id: '00000000-0000-4000-8000-000000000001' }])
  })

  // A number or boolean is cast wherever it is (#709); text only where no column types it.
  it('casts the text of a call over literals alone, and not text beside a column', async () => {
    const alone = Result.getOrThrow(Sql.toWhere(Opt.isNone(Expr.lit('x'))))
    expect(alone.text).toContain('$1::text')
    expect((await pg.query(`SELECT ${alone.text} AS v`, [...alone.params])).rows).toEqual([
      { v: false },
    ])
    const beside = Result.getOrThrow(
      Sql.toWhere(Eq.is(row.mood, 'happy'), { rowPrefix: Path.root() }),
    )
    expect(beside.text).not.toContain('::')
  })
})
