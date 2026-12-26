// @vitest-environment node
/**
 * A list ordered by what its reader is not shown pages without telling the
 * value: its cursors name a row, and one a caller wrote with a value in it,
 * which would place their guess among the hidden ones, is refused.
 * `pnpm mutate packages/remote-drizzle/test/orderTells.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import { Entity, Order, Query as Body } from 'foldkit-entity'
import { Query } from 'foldkit-remote'
import { RemoteServer, type QuerySource } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import { bind, databaseLayer, query, source, type DrizzleDatabase } from '../src/index.js'

const Part = Entity.define('Part', Schema.Struct({ id: Schema.String, cost: Schema.Int }))
const parts = sqliteTable('parts', {
  id: text('id').primaryKey(),
  cost: integer('cost').notNull(),
  // No field is bound to it.
  margin: integer('margin').notNull(),
})
const Db = bind({ Part }, { Part: { table: parts } })

const ByCost = Query.define('ByCost', {}, () =>
  Body.from(Part).pipe(Body.orderBy(Order.asc(Part.fields.cost), Order.asc(Part.fields.id))),
)
const Listed = Query.make('Listed', { Input: {}, Result: Query.connection(Part) })

const layer = () => {
  const client = new DatabaseSync(':memory:')
  client.exec(
    'create table parts (id text primary key, cost integer not null, margin integer not null)',
  )
  client.exec("insert into parts values ('a', 7301, 9301), ('b', 7302, 9302), ('c', 7303, 9303)")
  return databaseLayer(drizzle({ client }))
}

const server = (listed: QuerySource<string, DrizzleDatabase>, hidden: ReadonlyArray<string>) =>
  RemoteServer.make<string, DrizzleDatabase>({
    entities: [
      source(Db.Part, {
        authorize: (_, fields) => fields.filter(field => !hidden.includes(field)),
      }),
    ],
    queries: [listed],
  })
const page = (
  listed: QuerySource<string, DrizzleDatabase>,
  hidden: ReadonlyArray<string>,
  after?: string,
) =>
  RemoteServer.handlers(server(listed, hidden), 'guest')
    .FoldkitRemoteQuery({
      query: listed.query,
      input: {},
      window: { first: 1, ...(after === undefined ? {} : { after }) },
    })
    .pipe(Effect.provide(layer()))
const cursorOf = (end: { readonly _tag: string; readonly cursor?: string }) => end.cursor ?? ''

const ordered = {
  'a body': query<string, {}>(ByCost, { entity: Db.Part, discloses: [Part.fields.cost] }),
  'a column': query<string, {}>(Listed, {
    entity: Db.Part,
    orderBy: [
      { key: parts.cost, direction: 'asc' },
      { key: parts.id, direction: 'asc' },
    ],
    discloses: [Part.fields.cost],
  }),
  'a column no field is bound to': query<string, {}>(Listed, {
    entity: Db.Part,
    orderBy: [
      { key: parts.margin, direction: 'asc' },
      { key: parts.id, direction: 'asc' },
    ],
    discloses: [parts.margin],
  }),
  'an order of the input': query<string, {}>(Listed, {
    entity: Db.Part,
    orderBy: () => [{ key: parts.cost, direction: 'asc' }],
    discloses: [Part.fields.cost],
  }),
  'SQL of its own': query<string, {}>(Listed, {
    entity: Db.Part,
    orderBy: [
      { key: sql`${parts.margin} * 1`, direction: 'asc' },
      { key: parts.id, direction: 'asc' },
    ],
    discloses: [parts.margin],
  }),
  // Not seen, so not refused either: its cursors still hold no value.
  'SQL that spells its column': query<string, {}>(Listed, {
    entity: Db.Part,
    orderBy: [
      { key: sql`margin * 1`, direction: 'asc' },
      { key: parts.id, direction: 'asc' },
    ],
  }),
}

describe.each(Object.entries(ordered))(
  'a list ordered by %s its reader is not shown',
  (_, listed) => {
    it('pages to its end, and no answer holds a value', async () => {
      const seen: Array<string> = []
      const answers: Array<string> = []
      let after: string | undefined
      for (const _turn of [1, 2, 3]) {
        const answer = await Effect.runPromise(page(listed, ['cost'], after))
        seen.push(...answer.edges.map(edge => edge.id))
        answers.push(JSON.stringify(answer))
        after = cursorOf(answer.end)
      }
      expect(seen).toEqual(['a', 'b', 'c'])
      expect(answers.join()).not.toMatch(/730\d|930\d/)
    })

    it('refuses a cursor that holds a value', async () => {
      const guess = 'k:' + JSON.stringify([7302, ''])
      const refused = await Effect.runPromise(Effect.flip(page(listed, ['cost'], guess)))
      expect(refused.message).toMatch(
        /^The query cursor is not one this server minted for this order: send the cursor/,
      )
    })
  },
)

describe('an order that is not disclosed', () => {
  it('is Forbidden to who may not read it, and keeps its place by value for who may', async () => {
    const listed = query<string, {}>(ByCost, { entity: Db.Part })
    const refused = await Effect.runPromise(Effect.flip(page(listed, ['cost'])))
    expect(refused.message).toBe('Forbidden')
    const answer = await Effect.runPromise(page(listed, []))
    expect(cursorOf(answer.end)).toContain('7301')
  })

  it('is Forbidden where the input chose it', async () => {
    const listed = query<string, {}>(Listed, {
      entity: Db.Part,
      orderBy: () => [{ key: parts.margin, direction: 'asc' }],
    })
    const refused = await Effect.runPromise(Effect.flip(page(listed, [])))
    expect(refused.message).toBe('Forbidden')
  })

  it.each([
    ['a column no field is bound to', parts.margin],
    ['SQL that reads one', sql`abs(${sql`${parts.margin} - 1`})`],
  ])('is refused where the server is made, by %s', (_, key) => {
    const listed = query<string, {}>(Listed, {
      entity: Db.Part,
      orderBy: [{ key, direction: 'asc' }],
    })
    expect(() => server(listed, [])).toThrow('orders by Part.column "margin"')
  })
})
