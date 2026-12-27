// @vitest-environment node
/**
 * A row rule that asks whether a field is null answers alike in every reader:
 * the SQL a binding's `visible` filter compiles, the server's judge in memory
 * (`Condition.holds`) and the page's hint (`Condition.judge`). Every kind of
 * column that keeps JSON, and text beside them, holds each kind of value, among
 * them the two a driver gives null of: SQL's null and a stored JSON null.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { sql, type SQL } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import * as pg from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import * as lite from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema } from 'effect'
import { Entity, Expr, Held } from 'foldkit-entity'
import { bind } from 'foldkit-remote-drizzle'
import { postgres } from 'foldkit-remote-drizzle/pg'
import { StoredRow } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Condition, Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { startPglite } from '../../../test-support/pglite.mjs'

postgres()

const Principal = Schema.Struct({ id: Schema.String })
const ada = Option.some({ id: 'ada' })

type Table = ReturnType<typeof onPostgres>['table'] | ReturnType<typeof onSqlite>['table']
interface Row {
  readonly id: string
  readonly v: unknown
}

/** An Entity whose field `v` is `schema`, and what each reader says of it by each rule on whether it is null. */
const ruled = (schema: Schema.Codec<unknown, unknown>, object: 'open' | 'whole') => {
  const Doc = Entity.define('Doc', Schema.Struct({ id: Schema.String, v: schema }))
  const { v } = Doc.fields
  const G = Guards.declare(
    'Nulls',
    Principal,
    guard => ({
      isNull: guard.row(Doc, () => Expr.isNull(v)),
      isNotNull: guard.row(Doc, () => Expr.isNotNull(v)),
      notNull: guard.row(Doc, () => Expr.not(Expr.isNull(v))),
      notNotNull: guard.row(Doc, () => Expr.not(Expr.isNotNull(v))),
    }),
    { key: user => user.id, unguarded: 'deny' },
  )
  const Policy = GuardPolicy.implement(G, {})
  const rules = [
    { rule: 'isNull', guard: G.isNull, ofNull: true },
    { rule: 'isNotNull', guard: G.isNotNull, ofNull: false },
    { rule: 'not isNull', guard: G.notNull, ofNull: false },
    { rule: 'not isNotNull', guard: G.notNotNull, ofNull: true },
  ]
  return rules.map(({ rule, guard, ofNull }) => {
    const Ruled = Doc.pipe(Guards.attach(G, { row: { Read: [guard] } }))
    const visible = GuardDrizzle.visible(Policy, [Ruled]).Doc
    const condition = Effect.runSync(Policy.readable(Ruled, ada))
    return {
      rule,
      ofNull,
      object,
      filter: (table: Table): SQL => {
        const made = visible(ada, bind({ Doc: Ruled }, { Doc: { table, visible } }).Doc)
        return Effect.runSync(Effect.isEffect(made) ? made : Effect.succeed(made)) ?? sql`1 = 1`
      },
      inMemory: (row: Row): boolean =>
        Condition.holds(
          condition,
          StoredRow.of({ ...row }),
          Policy.inputOf(ada),
          () => false,
          Policy.operators,
        ),
      onPage: (row: Row) => {
        const held = Held.rows([{ entity: Doc, rows: [{ ...row }] }])
        return Condition.judge(condition, Option.getOrThrow(held.row(Doc, row.id)), held)._tag
      },
    }
  })
}

/** What a column holds, as SQL text, and whether its reader is given null. */
const values = {
  "SQL's null": 'null',
  'a JSON null': "'null'",
  'a JSON null, spaced': "' null\n'",
  'an object': `'{"a":null}'`,
  'a list': "'[null]'",
  'a number': "'0'",
  'a text': `'"null"'`,
  'a truth': "'false'",
}

const nothing: ReadonlyArray<string> = ["SQL's null", 'a JSON null', 'a JSON null, spaced']
const kinds = Object.keys(values)

// A JSON record may still lack keys in a partial environment. Where the Schema describes
// no record (a list), the judge has the whole value, even for an out-of-schema object.
const Fields = {
  'NullOr(Json)': ruled(Schema.NullOr(Schema.Json), 'open'),
  Json: ruled(Schema.Json, 'open'),
  'OptionFromNullOr(Json)': ruled(Schema.OptionFromNullOr(Schema.Json), 'open'),
  'NullOr(Array(Json))': ruled(Schema.NullOr(Schema.Array(Schema.Json)), 'whole'),
}
const TextField = ruled(Schema.NullOr(Schema.String), 'whole')

const client = startPglite(PGlite)
const lone = new DatabaseSync(':memory:')
beforeAll(() => client.waitReady, 60_000)
afterAll(async () => {
  await client.close()
  lone.close()
})

const onPostgres = (type: string, v: pg.PgColumnBuilder, isJson = true) => {
  const table = pg.pgTable('docs', { id: pg.text('id').primaryKey(), v })
  const db = drizzlePg({ client })
  return {
    name: `Postgres ${type}`,
    type,
    isJson,
    table,
    exec: async (statement: string) => void (await client.exec(statement)),
    rows: (where?: SQL) => db.select().from(table).where(where).orderBy(table.id),
  }
}
const onSqlite = (type: string, v: lite.SQLiteColumnBuilder, isJson = true) => {
  const table = lite.sqliteTable('docs', { id: lite.text('id').primaryKey(), v })
  const db = drizzle({ client: lone })
  return {
    name: `SQLite ${type}${isJson ? ' of JSON' : ''}`,
    type,
    isJson,
    table,
    exec: async (statement: string) => lone.exec(statement),
    rows: async (where?: SQL) => db.select().from(table).where(where).orderBy(table.id),
  }
}
const columns = [
  onPostgres('jsonb', pg.jsonb('v')),
  onPostgres('json', pg.json('v')),
  onPostgres('text', pg.text('v'), false),
  onSqlite('text', lite.text('v', { mode: 'json' })),
  onSqlite('blob', lite.blob('v', { mode: 'json' })),
  onSqlite('text', lite.text('v'), false),
]

describe.each(columns)('$name', ({ type, isJson, table, exec, rows }) => {
  beforeAll(async () => {
    await exec('drop table if exists docs')
    await exec(`create table docs (id text primary key, v ${type})`)
    for (const [kind, value] of Object.entries(values))
      await exec(
        `insert into docs values ('${kind.replace("'", "''")}', cast(${value} as ${type}))`,
      )
  })
  const fields = isJson ? Fields : { 'NullOr(String)': TextField }
  const grid = Object.entries(fields).flatMap(([schema, rules]) =>
    rules.map(each => ({ schema, ...each })),
  )

  it('gives its reader null of what the table says', async () => {
    const given = (await rows()).filter(row => row.v === null).map(row => row.id)
    expect(given).toEqual(isJson ? [...nothing].sort() : ["SQL's null"])
  })

  it.each(grid)('$rule of $schema, alike in SQL and in memory', async each => {
    const held = await rows()
    expect(held).toHaveLength(kinds.length)
    const wanted = held.filter(row => (row.v === null) === each.ofNull)
    const ids = wanted.map(row => row.id)
    expect((await rows(each.filter(table))).map(row => row.id)).toEqual(ids)
    const decided = ({ v }: Row) =>
      each.object === 'whole' || v === null || typeof v !== 'object' || Array.isArray(v)
    expect(held.filter(each.inMemory).map(row => row.id)).toEqual(
      wanted.filter(decided).map(row => row.id),
    )
    for (const row of held) {
      const answer = ids.includes(row.id) ? 'True' : 'False'
      expect([row.id, each.onPage(row)]).toEqual([row.id, decided(row) ? answer : 'Unknown'])
    }
  })
})
