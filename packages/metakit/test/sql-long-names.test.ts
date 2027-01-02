/**
 * Postgres keeps the first 63 bytes of a name and drops the rest, so two long
 * names can be one column. The database is the reference for where it cuts.
 * `pnpm mutate packages/metakit/test/sql-long-names.mutations.ts`.
 */
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Arr } from '@doeixd/metakit'
import * as Key from '@doeixd/metakit/key'
import * as Sql from '@doeixd/metakit/sql'
import { columnKey, identKey } from '../src/sqlIdent.js'

let pg: PGlite
beforeAll(async () => {
  pg = await PGlite.create()
}, 60_000)
afterAll(() => pg.close())

const names = {
  'a short name': 'id',
  '63 bytes': 'c'.repeat(63),
  '64 bytes': 'c'.repeat(64),
  'two bytes a character, cut within one': 'é'.repeat(32),
  'two bytes a character, cut after one': `c${'é'.repeat(32)}`,
  'three bytes a character': `cc${'語'.repeat(30)}`,
  'four bytes a character': `ccc${'😀'.repeat(20)}`,
}

describe('a name as Postgres holds it', () => {
  it.each(Object.entries(names))('%s', async (_, name) => {
    const { rows } = await pg.query<{ held: string }>('SELECT ($1::text)::name::text AS held', [
      name,
    ])
    expect(identKey(name, 'postgres')).toBe(rows[0]?.held)
    expect(identKey(name, 'sqlite')).toBe(name)
  })
})

it('knows a column by each quoted name of its text, and an expression whole', () => {
  const long = 'c'.repeat(70)
  const key = (text: string) => columnKey(text, 'postgres')
  expect(key(`"${long}1"`)).toBe(key(`"${long}2"`))
  expect(key(`"a""${long}1"`)).toBe(key(`"a""${long}2"`))
  expect(key(`"${long}"."a"`)).not.toBe(key(`"${long}"."b"`))
  expect(key(`"doc"->>'${long}1'`)).not.toBe(key(`"doc"->>'${long}2'`))
})

describe('a keyed table of long names', () => {
  const table = (one: string, two: string, dialect: 'postgres' | 'sqlite') => {
    const Row = Schema.Struct({ id: Schema.Int, [one]: Schema.String, [two]: Schema.String })
    const Rows = Arr.keyed(
      Row,
      Key.by(each => [Reflect.get(each, 'id')]),
    )
    return Sql.toKeyedTable('t', Rows, { dialect })
  }

  it.each([
    ['differ past byte 63', 'k'.repeat(70)],
    ['of 40 characters differ past byte 63', 'é'.repeat(39)],
  ])('refuses two that %s on Postgres, and takes them on SQLite', (_, stem) => {
    const refused = table(`${stem}1`, `${stem}2`, 'postgres')
    expect(Result.isFailure(refused) && refused.failure.message).toMatch(
      /more than one row field maps to the column/,
    )
    expect(Result.isSuccess(table(`${stem}1`, `${stem}2`, 'sqlite'))).toBe(true)
  })

  it('takes two that differ in byte 63, and Postgres makes the table', async () => {
    const stem = 'k'.repeat(62)
    const made = Result.getOrThrow(table(`${stem}1`, `${stem}2`, 'postgres'))
    await pg.exec(made.create)
    expect((await pg.query('SELECT * FROM t')).fields).toHaveLength(3)
  })
})
