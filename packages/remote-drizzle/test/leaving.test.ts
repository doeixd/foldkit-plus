// @vitest-environment node
/**
 * What an update must leave (`requires.after`) is judged over the rows as the
 * update leaves them, and an update that leaves others is undone and refused:
 * on a synchronous SQLite driver, an asynchronous one, Postgres and D1, with a
 * ledger and without, alone and inside a transaction its handler opened.
 * `pnpm mutate packages/remote-drizzle/test/leaving.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle as drizzleD1 } from 'drizzle-orm/d1'
import { drizzle as drizzleSync } from 'drizzle-orm/node-sqlite'
import {
  bigint as pgBigint,
  pgTable,
  primaryKey as pgKey,
  text as pgText,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePgProxy } from 'drizzle-orm/pg-proxy'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { drizzle as drizzleAsync } from 'drizzle-orm/sqlite-proxy'
import { Effect, Logger, Option, Result, Schema } from 'effect'
import { Entity, Expr, Query as Body, Relation, type AnyQuery } from 'foldkit-entity'
import { RowRequirement, type UpdateRequirement } from 'foldkit-remote-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { bind, databaseLayer, writer } from '../src/index.js'
import { postgres } from '../src/pg.js'
import { liteD1 } from './support/liteD1.js'
import { pgliteOnDemand } from '../../../test-support/pglite.mjs'

const postgresOnDemand = pgliteOnDemand(PGlite)

postgres()

const Plain = Entity.define(
  'Folder',
  Schema.Struct({ id: Schema.String, m: Schema.Int, said: Schema.String }),
)
const { Folder } = Entity.relate(
  { Folder: Plain },
  {
    Folder: {
      parent: Relation.one(Plain, { optional: true }),
      // Its declared delete makes the writer look for the row a link names.
      shelf: Relation.one(Plain, { optional: true, onDelete: 'restrict' }),
    },
  },
)

const lite = (() => {
  const folders = sqliteTable('folders', {
    id: text('id').primaryKey(),
    m: integer('m').notNull(),
    said: text('said').notNull(),
    parent: text('parent'),
    shelf: text('shelf'),
  })
  const ledger = sqliteTable(
    'ledger',
    {
      scope: text('scope').notNull(),
      operation: text('operation').notNull(),
      target: text('target').notNull(),
      answer: text('answer').notNull(),
      at: integer('at').notNull(),
      request: text('request'),
    },
    table => [primaryKey({ columns: [table.scope, table.operation, table.target] })],
  )
  const Db = bind(
    { Folder },
    {
      Folder: {
        table: folders,
        relations: { parent: { field: folders.parent }, shelf: { field: folders.shelf } },
      },
    },
  )
  return {
    plain: writer<undefined>(Db.Folder),
    ledgered: writer<undefined>(Db.Folder, { ledger: { table: ledger, scope: () => 'all' } }),
  }
})()
const pg = (() => {
  const folders = pgTable('folders', {
    id: pgText('id').primaryKey(),
    m: pgBigint('m', { mode: 'number' }).notNull(),
    said: pgText('said').notNull(),
    parent: pgText('parent'),
    shelf: pgText('shelf'),
  })
  const ledger = pgTable(
    'ledger',
    {
      scope: pgText('scope').notNull(),
      operation: pgText('operation').notNull(),
      target: pgText('target').notNull(),
      answer: pgText('answer').notNull(),
      at: pgBigint('at', { mode: 'number' }).notNull(),
      request: pgText('request'),
    },
    table => [pgKey({ columns: [table.scope, table.operation, table.target] })],
  )
  const Db = bind(
    { Folder },
    {
      Folder: {
        table: folders,
        relations: { parent: { field: folders.parent }, shelf: { field: folders.shelf } },
      },
    },
  )
  return {
    plain: writer<undefined>(Db.Folder),
    ledgered: writer<undefined>(Db.Folder, { ledger: { table: ledger, scope: () => 'all' } }),
  }
})()

const holding = (query: AnyQuery) =>
  Option.some({
    holds: RowRequirement.Body({
      query,
      input: {},
      context: { viewer: Option.none(), now: Option.none() },
    }),
    reason: Option.some('not under it'),
  })
const parentIs3 = holding(
  Body.from(Folder).pipe(
    Body.where(Expr.eq(Expr.path(Folder.relations.parent, Folder.fields.m), 3)),
  ),
)
/** By two links: the parent of the row's parent. */
const grandIs3 = holding(
  Body.from(Folder).pipe(
    Body.where(
      Expr.eq(
        Expr.path(Folder.relations.parent, Expr.path(Folder.relations.parent, Folder.fields.m)),
        3,
      ),
    ),
  ),
)
const ownIs3 = holding(Body.from(Folder).pipe(Body.where(Expr.eq(Folder.fields.m, 3))))
/** The rule before the write and after it, as a guard asks for both. */
const bothOf = (half: typeof parentIs3): UpdateRequirement => ({ before: half, after: half })
const both = bothOf(parentIs3)
const onlyAfter: UpdateRequirement = { before: Option.none(), after: parentIs3 }

type Rows = ReadonlyArray<unknown>
interface Store {
  readonly writers: typeof lite | typeof pg
  readonly database: unknown
  readonly exec: (statement: string) => Promise<unknown>
  readonly rows: (statement: string) => Promise<Rows>
  readonly close: () => unknown
  /** What a fault of the server said, where the test reads it. */
  readonly told?: Array<string>
  /** `run` over the database inside a transaction the handler opens, which it commits after. */
  readonly within?: (run: (database: unknown) => Promise<void>) => Promise<unknown>
}

/** A value of whatever a proxied driver is given or gives. */
type Any = ReturnType<typeof Reflect.get>

const overSqlite = (client: DatabaseSync, database: unknown): Store => {
  return {
    writers: lite,
    database,
    exec: async statement => client.exec(statement),
    rows: async statement =>
      client
        .prepare(statement)
        .all()
        .map(row => ({ ...row })),
    close: () => client.close(),
  }
}

const stores: Readonly<Record<string, () => Promise<Store>>> = {
  'a synchronous SQLite driver': async () => {
    const client = new DatabaseSync(':memory:')
    const store = overSqlite(client, drizzleSync({ client }))
    return {
      ...store,
      // Drizzle's own transaction here ends before an Effect in it does: a handler begins by hand.
      within: async run => {
        client.exec('begin')
        await run(store.database)
        client.exec('commit')
      },
    }
  },
  'an asynchronous SQLite driver': async () => {
    const { store, database } = (() => {
      const client = new DatabaseSync(':memory:')
      const all = async (statement: string, params: Array<Any>, mode?: string): Promise<Any> => {
        const prepared = client.prepare(statement)
        prepared.setReturnArrays(mode === 'array')
        return prepared.all(...params)
      }
      const database = drizzleAsync({
        all,
        get: async (statement: string, params: Array<Any>, mode?: string): Promise<Any> =>
          (await all(statement, params, mode))[0],
        run: all,
      })
      return { store: overSqlite(client, database), database }
    })()
    return { ...store, within: run => database.transaction(tx => run(tx)) }
  },
  D1: async () => {
    const client = new DatabaseSync(':memory:')
    return overSqlite(client, drizzleD1(liteD1(client)))
  },
  Postgres: async () => {
    const client = await postgresOnDemand()
    const database = drizzlePg({ client })
    return {
      writers: pg,
      database,
      exec: statement => client.exec(statement),
      rows: async statement => (await client.query(statement)).rows,
      close: () => client.close(),
      within: run => database.transaction(tx => run(tx)),
    }
  },
}

interface Asked {
  readonly id: string
  readonly values?: Readonly<Record<string, unknown>>
  readonly parent?: string
  readonly shelf?: string
  readonly expect?: number
  readonly requires?: UpdateRequirement
  readonly operation?: string
}
const send = async (store: Store, asked: Asked, database: unknown = store.database) => {
  const answer = await Effect.runPromise(
    store.writers[asked.operation === undefined ? 'plain' : 'ledgered']
      .update({
        entity: Folder,
        id: asked.id,
        values: asked.values ?? {},
        increments: {},
        assignments: {},
        links: Object.fromEntries(
          Object.entries({ parent: asked.parent, shelf: asked.shelf }).flatMap(([key, id]) =>
            id === undefined ? [] : [[key, Option.some({ entity: 'Folder', id })]],
          ),
        ),
        expect:
          asked.expect === undefined
            ? Option.none()
            : Option.some({ field: 'm', revision: asked.expect }),
        when: Option.none(),
        operation: Option.fromUndefinedOr(asked.operation),
        request: JSON.stringify(asked.values ?? asked.parent ?? asked.shelf ?? ''),
        principal: undefined,
        requires: asked.requires ?? both,
      })
      .pipe(
        Effect.result,
        Effect.provide(databaseLayer(database)),
        Effect.provide(Logger.layer([])),
      ),
  )
  return Result.match(answer, {
    onSuccess: Option.match({ onNone: () => 'missed', onSome: () => 'landed' }),
    onFailure: error => {
      if (error._tag === 'RemoteServerError') store.told?.push(error.message)
      return 'reason' in error ? [error._tag, error.reason] : error._tag
    },
  })
}
const refused = ['Forbidden', 'not under it']

/** The store's database, which runs `meanwhile` as the first step that writes is about to begin. */
const first = (store: Store, meanwhile: string) => {
  let came = false
  const database = new Proxy(store.database as Any, {
    get: (target, key) => {
      const member = Reflect.get(target, key, target)
      if (typeof member !== 'function') return member
      // What begins such a step: a savepoint by hand, a transaction, a D1 batch.
      if (key !== 'run' && key !== 'transaction' && key !== 'batch') return member.bind(target)
      return (...given: ReadonlyArray<unknown>) => {
        if (came) return member.apply(target, given)
        came = true
        const done = store.exec(meanwhile)
        // A synchronous driver's has run by now, and what it answers is not a promise.
        return key === 'run'
          ? member.apply(target, given)
          : done.then(() => member.apply(target, given))
      }
    },
  })
  return { database, came: () => came }
}

describe.each(Object.keys(stores))('what an update leaves, on %s', name => {
  let store: Store
  beforeAll(async () => {
    store = await stores[name]!()
    await store.exec(
      `create table folders (id text primary key, m integer not null, said text not null, parent text, shelf text);
       create table ledger (scope text not null, operation text not null, target text not null, answer text not null, at bigint not null, request text, primary key (scope, operation, target))`,
    )
  }, 60_000)
  afterAll(() => store.close())
  beforeEach(() =>
    // `own` is its own parent, `kid` and `stray` are under `three` and `nine`.
    store.exec(
      `delete from folders; delete from ledger;
       insert into folders (id, m, said, parent) values ('own', 3, '', 'own'), ('three', 3, '', null), ('nine', 9, '', null),
         ('kid', 3, '', 'three'), ('stray', 3, '', 'nine'), ('deep', 9, '', 'stray')`,
    ),
  )
  const folder = async (id: string) =>
    (await store.rows(`select m, parent from folders where id = '${id}'`))[0]
  const records = async () => (await store.rows('select operation from ledger')).length

  // The same writes with a ledger, which records what landed and nothing else.
  describe.each([undefined, 'op'])('operation %s', operation => {
    const asking = (asked: Asked) =>
      send(store, operation === undefined ? asked : { ...asked, operation })
    const recorded = (landed: boolean) => (operation !== undefined && landed ? 1 : 0)

    it.each<readonly [string, Asked, unknown, unknown]>([
      [
        'a row that is its own parent leaves what the rule asks',
        { id: 'own', values: { m: 9 } },
        refused,
        { m: 3, parent: 'own' },
      ],
      [
        'it stays within it',
        { id: 'own', values: { said: 'hi' } },
        'landed',
        { m: 3, parent: 'own' },
      ],
      [
        'another row is judged by its parent',
        { id: 'kid', values: { m: 9 } },
        'landed',
        { m: 9, parent: 'three' },
      ],
      [
        'a link led to a row the rule takes',
        { id: 'kid', parent: 'own' },
        'landed',
        { m: 3, parent: 'own' },
      ],
      [
        'a link led to a row it does not',
        { id: 'kid', parent: 'nine' },
        refused,
        { m: 3, parent: 'three' },
      ],
      [
        'a link led to a row that is not there, told as the last',
        { id: 'kid', parent: 'gone' },
        refused,
        { m: 3, parent: 'three' },
      ],
      [
        'a link looked for, led to a row that is there',
        { id: 'kid', shelf: 'nine' },
        'landed',
        { m: 3, parent: 'three' },
      ],
      [
        'a link looked for, led to a row that is not there',
        { id: 'kid', shelf: 'gone' },
        refused,
        { m: 3, parent: 'three' },
      ],
      [
        'a link led to the row itself',
        { id: 'kid', parent: 'kid' },
        'landed',
        { m: 3, parent: 'kid' },
      ],
      [
        'a link and what the rule reads by it',
        { id: 'kid', parent: 'kid', values: { m: 9 } },
        refused,
        { m: 3, parent: 'three' },
      ],
      [
        'a row the rule refuses before',
        { id: 'stray', parent: 'three' },
        refused,
        { m: 3, parent: 'nine' },
      ],
      [
        'a row the rule refuses before by two links',
        { id: 'deep', parent: 'kid', requires: bothOf(grandIs3) },
        refused,
        { m: 9, parent: 'stray' },
      ],
      [
        'a row refused before for its own value, which the write makes right',
        { id: 'nine', values: { m: 3 }, requires: bothOf(ownIs3) },
        refused,
        { m: 9, parent: null },
      ],
      [
        'the same, asked only of what it leaves',
        { id: 'stray', parent: 'three', requires: onlyAfter },
        'landed',
        { m: 3, parent: 'three' },
      ],
      ['a row that is not there', { id: 'gone', values: { m: 1 } }, 'missed', undefined],
      [
        'a lost revision, whatever it would leave',
        { id: 'own', values: { said: 'x', m: 9 }, expect: 2 },
        'missed',
        { m: 3, parent: 'own' },
      ],
    ])('%s', async (_, asked, answer, left) => {
      expect(await asking(asked)).toEqual(answer)
      expect(await folder(asked.id)).toEqual(left)
      expect(await records()).toBe(recorded(answer === 'landed'))
    })

    it('judges the row at its new id', async () => {
      const moved = { id: 'kid', values: { id: 'kid2' }, requires: onlyAfter }
      expect(await asking(moved)).toBe('landed')
      expect(await folder('kid2')).toEqual({ m: 3, parent: 'three' })
      expect(
        await asking({
          id: 'stray',
          values: { id: 'stray2' },
          requires: onlyAfter,
          ...(operation === undefined ? {} : { operation: 'op2' }),
        }),
      ).toEqual(refused)
      expect(await folder('stray2')).toBeUndefined()
    })
  })

  // Each row is within the rule when the write is asked for, out of it by the time it is
  // written, and would be within it again as the write leaves it.
  it.each<readonly [string, string, unknown]>([
    [
      'its link moved',
      "update folders set parent = 'nine' where id = 'kid'",
      { m: 3, parent: 'nine' },
    ],
    [
      'the row it is judged by changed',
      "update folders set m = 9 where id = 'three'",
      { m: 3, parent: 'three' },
    ],
  ])('judges the row as it is when it is written: %s', async (_, meanwhile, left) => {
    for (const operation of [undefined, 'op']) {
      await store.exec(`update folders set parent = 'three' where id = 'kid'`)
      await store.exec(`update folders set m = 3 where id = 'three'`)
      const { database, came } = first(store, meanwhile)
      const asked = { id: 'kid', parent: 'own', ...(operation === undefined ? {} : { operation }) }
      expect(await send(store, asked, database)).toEqual(refused)
      expect(came()).toBe(true)
      expect(await folder('kid')).toEqual(left)
      expect(await records()).toBe(0)
    }
  })

  it('answers a retry from its record, whatever the rows are by then', async () => {
    const asked = { id: 'kid', values: { m: 9 }, operation: 'op' }
    expect(await send(store, asked)).toBe('landed')
    await store.exec(`update folders set m = 9 where id = 'three'`)
    expect(await send(store, asked)).toBe('landed')
    expect(await send(store, { ...asked, operation: 'another' })).toEqual(refused)
  })

  it('judges an update that changes nothing', async () => {
    expect(await send(store, { id: 'kid' })).toBe('landed')
    expect(await send(store, { id: 'stray' })).toEqual(refused)
    expect(await send(store, { id: 'stray', requires: onlyAfter })).toEqual(refused)
    expect(await send(store, { id: 'kid', values: { m: 3 } })).toBe('landed')
  })

  it('takes no stored text for its own mark', async () => {
    const values = { said: 'foldkit_remote_write_unheld_0' }
    expect(await send(store, { id: 'kid', values })).toBe('landed')
    expect(await store.rows(`select said from folders where id = 'kid'`)).toEqual([values])
  })

  if (name !== 'Postgres') {
    it('lands no write a trigger stops with the mark’s own words', async () => {
      await store.exec(
        `create trigger says before update on folders begin select raise(abort, 'foldkit_remote_write_unheld_0'); end`,
      )
      try {
        const asked = { id: 'kid', values: { m: 9 } }
        const told = await send(store, asked)
        expect(told).toEqual('RemoteServerError')
        expect(
          await send(store, {
            ...asked,
            requires: { before: Option.none(), after: Option.none() },
          }),
        ).toBe('RemoteServerError')
        expect(await folder('kid')).toEqual({ m: 3, parent: 'three' })
      } finally {
        await store.exec('drop trigger says')
      }
    })

    it('judges what a trigger made of the row, and undoes that too', async () => {
      await store.exec(
        `create trigger moves after update of said on folders begin update folders set m = 9 where id = 'three'; end`,
      )
      try {
        expect(await send(store, { id: 'kid', values: { said: 'x' } })).toEqual(refused)
        expect(await folder('three')).toEqual({ m: 3, parent: null })
        expect(
          await send(store, {
            id: 'nine',
            values: { said: 'x' },
            requires: { before: Option.none(), after: ownIs3 },
          }),
        ).toEqual(refused)
      } finally {
        await store.exec('drop trigger moves')
      }
    })
  }

  it.runIf(name !== 'D1')('undoes its own write alone inside a handler’s transaction', async () => {
    const said: Array<unknown> = []
    await store.within!(async database => {
      for (const operation of [undefined, 'op']) {
        const by = operation === undefined ? {} : { operation }
        said.push(await send(store, { id: 'kid', values: { said: 'first' }, ...by }, database))
        said.push(
          await send(
            store,
            {
              id: 'own',
              values: { m: 9 },
              ...by,
              ...(operation === undefined ? {} : { operation: 'op2' }),
            },
            database,
          ),
        )
      }
    })
    expect(said).toEqual(['landed', refused, 'landed', refused])
    expect(await folder('own')).toEqual({ m: 3, parent: 'own' })
    expect(await store.rows(`select said from folders where id = 'kid'`)).toEqual([
      { said: 'first' },
    ])
    expect(await records()).toBe(1)
  })
})

it('sends nothing through a driver without transactions, and says why', async () => {
  const sent: Array<string> = []
  const database = drizzlePgProxy(async statement => {
    sent.push(statement)
    return { rows: [] }
  })
  const told: Array<string> = []
  const store = { writers: pg, database, told } as unknown as Store // cast: only what `send` reads
  expect(await send(store, { id: 'kid', values: { m: 9 } })).toBe('RemoteServerError')
  expect(told).toEqual([expect.stringContaining('driver has no transactions')])
  expect(sent.filter(statement => statement.startsWith('update'))).toEqual([])
})
