// @vitest-environment node
/**
 * Text compared by code point over columns that collate by a locale, where "b" comes before "C":
 * a rule reads `binary` and `asciiFold` as evaluation does, whatever the column says of itself.
 * `localeCollation.mutations.ts` breaks it. `conformance.test.ts` asks a whole database of a locale.
 */
import { postgres } from '../src/pg.js'
import { PGlite } from '@electric-sql/pglite'
import { sql } from 'drizzle-orm'
import { pgTable, text } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { Schema } from 'effect'
import { Collation, Entity, Expr, Operators } from 'foldkit-entity'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { compilePredicates, DrizzleOperators, entity } from '../src/index.js'
import { startPglite } from '../../../test-support/pglite.mjs'

postgres()

const Word = Entity.define('Word', Schema.Struct({ id: Schema.String, said: Schema.String }))
const words = pgTable('words', { id: text('id').primaryKey(), said: text('said').notNull() })
const said = ['a', 'B', 'b', 'C', 'c', '_', 'Z', 'É', 'é']
/** ASCII letters lowered and no other: `É` stays before `é`, where a locale folds both. */
const folded = (each: string) => each.replace(/[A-Z]/g, letter => letter.toLowerCase())

/** Text worked out of the column, which keeps the collation of the column. */
const same = Expr.operator('test.same', {
  input: [Schema.String],
  output: Schema.String,
  collation: 'operands',
})
const operators = {
  memory: Operators.memory(Operators.implement(same, each => each)),
  sql: DrizzleOperators.make(
    DrizzleOperators.implement(same, ({ args: [each] }) => sql`(${each} || '')`),
  ),
}

const pg = startPglite(PGlite)
beforeAll(async () => {
  await pg.exec('create table words (id text primary key, said text collate "unicode" not null)')
  for (const each of said) await pg.query('insert into words values ($1, $1)', [each])
}, 60_000)
afterAll(() => pg.close())

it('is a locale’s where nothing names a collation, so the tests below prove something', async () => {
  const { rows } = await pg.query<{ said: string }>("select said from words where said < 'C'")
  expect(rows.map(row => row.said).sort()).not.toEqual(said.filter(each => each < 'C').sort())
})

it.each([
  ['binary', Collation.binary, 'C', (each: string) => each],
  ['asciiFold', Collation.asciiFold, 'C', folded],
  ['asciiFold', Collation.asciiFold, 'é', folded],
] as const)(
  'is by code point under %s, of the column and of a call of it',
  async (_, collation, bound, key) => {
    const asked = [
      Expr.lt(Word.fields.said, bound, { collation }),
      Expr.lt(same(Word.fields.said, { collation }), bound),
    ]
    for (const where of compilePredicates(
      asked,
      { ...entity('Word', words), operators },
      {},
      'Probe',
      Word,
    )) {
      const rows = await drizzle({ client: pg })
        .select({ said: words.said })
        .from(words)
        .where(where)
      expect(rows.map(row => row.said).sort()).toEqual(
        said.filter(each => key(each) < key(bound)).sort(),
      )
    }
  },
)
