/**
 * A link cleared by a delete (#467): `Relation.one(Folder, { optional: true,
 * onDelete: 'setNull' })` leaves each doc in a deleted folder pointing
 * nowhere, in the transaction (SQLite, Postgres) or the batch (D1) that
 * deletes it. No table here has a foreign key: the writer clears the links
 * itself. f1 holds Ada's d1, Bo's d2 and d3, whose owner is unknown; f2
 * holds Ada's d9; f3 holds Ada's d4 and d5, whose owner is unknown.
 */
import { postgres } from '../src/pg.js'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { and, eq, isNotNull } from 'drizzle-orm'
import { drizzle as drizzleD1 } from 'drizzle-orm/d1'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Layer, Option, Schema } from 'effect'
import {
  Collation,
  Entity,
  Expr,
  Order,
  Query as Body,
  Relation,
  Write,
  type AnyQuery,
} from 'foldkit-entity'
import { defineMessageUnion } from 'foldkit/message'
import { Mutation, Query, Remote } from 'foldkit-remote'
import { Law } from 'foldkit-remote/testing'
import { Surface } from 'foldkit-surface'
import { RemoteServer, RowRequirement, type ClearRequirement } from 'foldkit-remote-server'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, databaseLayer, query, source, writer, type DrizzleDatabase } from '../src/index.js'
import { liteD1 } from './support/liteD1.js'

postgres()

/** The domain, made afresh for each use: an invariant added to one's Doc is every one of its Docs'. */
const files = (authorizedBy: 'child' | 'parent' = 'child') => {
  const UserFields = Entity.define('User', Schema.Struct({ id: Schema.String }))
  const FolderFields = Entity.define('Folder', Schema.Struct({ id: Schema.String }))
  const DocFields = Entity.define('Doc', Schema.Struct({ id: Schema.String }))
  return Entity.relate(
    { User: UserFields, Folder: FolderFields, Doc: DocFields },
    {
      Doc: {
        folder: Relation.one(FolderFields, { optional: true, onDelete: 'setNull', authorizedBy }),
        owner: Relation.one(UserFields, { optional: true }),
      },
    },
  )
}
const Files = files()
const { User, Folder, Doc } = Files
// Bo's docs must be filed, so clearing the folder of one breaks it (#516). A
// doc with no owner, unfiled, holds it unknown.
const filed = Entity.invariant<typeof Doc>(
  'filed',
  ({ after }) => Expr.or(Expr.not(Expr.eq(after.owner, 'bo')), Expr.isNotNull(after.folder)),
  { message: "Bo's docs stay in a folder" },
)
const Filed = files()
/** Whoever may delete a folder may unfile its docs. */
const Lent = files('parent')
Filed.Doc.pipe(filed)

const sqliteTables = {
  users: sqliteTable('users', { id: text('id').primaryKey() }),
  folders: sqliteTable('folders', { id: text('id').primaryKey() }),
  docs: sqliteTable('docs', {
    id: text('id').primaryKey(),
    folderId: text('folder_id'),
    ownerId: text('owner_id'),
  }),
}
const pgTables = {
  users: pgTable('users', { id: pgText('id').primaryKey() }),
  folders: pgTable('folders', { id: pgText('id').primaryKey() }),
  docs: pgTable('docs', {
    id: pgText('id').primaryKey(),
    folderId: pgText('folder_id'),
    ownerId: pgText('owner_id'),
  }),
}
type Tables = typeof sqliteTables | typeof pgTables
const bindOn = ({ users, folders, docs }: Tables, ownDocs = false, domain: typeof Files = Files) =>
  bind({ User: domain.User, Folder: domain.Folder, Doc: domain.Doc }, {
    User: { table: users },
    Folder: { table: folders },
    Doc: {
      table: docs,
      relations: { folder: { field: docs.folderId }, owner: { field: docs.ownerId } },
      // Where asked: each reader sees only their own filed docs. The rule reads
      // the link a delete clears, so a cleared doc is judged as it was (#518).
      ...(ownDocs
        ? {
            visible: (principal: unknown) =>
              and(isNotNull(docs.folderId), eq(docs.ownerId, String(principal))),
          }
        : {}),
    },
  } as const)

const SCHEMA = [
  'create table users (id text primary key)',
  'create table folders (id text primary key)',
  'create table docs (id text primary key, folder_id text, owner_id text)',
  "insert into users values ('ada'), ('bo')",
  "insert into folders values ('f1'), ('f2'), ('f3')",
  "insert into docs values ('d1', 'f1', 'ada'), ('d2', 'f1', 'bo'), ('d3', 'f1', null), ('d4', 'f3', 'ada'), ('d5', 'f3', null), ('d9', 'f2', 'ada')",
]

interface Backend {
  readonly layer: Layer.Layer<DrizzleDatabase>
  readonly rows: (statement: string) => Promise<ReadonlyArray<string>>
  readonly Db: ReturnType<typeof bindOn>
  readonly Own: ReturnType<typeof bindOn>
  readonly Filed: ReturnType<typeof bindOn>
  readonly Lent: ReturnType<typeof bindOn>
}

let pglite: PGlite
let mf: Miniflare
beforeAll(async () => {
  pglite = await PGlite.create()
  mf = new Miniflare({
    modules: true,
    script: 'export default { fetch() { return new Response("ok") } }',
    d1Databases: ['DB'],
    host: '127.0.0.1',
    port: 0,
  })
}, 60_000)
afterAll(async () => {
  await pglite.close()
  await mf.dispose()
})

/** Each row of `select a, b …` as `a:b`. */
const joined = (rows: ReadonlyArray<Record<string, unknown>>) =>
  rows.map(row => Object.values(row).map(String).join(':'))

const backends: ReadonlyArray<readonly [string, () => Promise<Backend>]> = [
  [
    'SQLite',
    async () => {
      const sqlite = new DatabaseSync(':memory:')
      for (const statement of SCHEMA) sqlite.exec(statement)
      return {
        layer: databaseLayer(drizzle({ client: sqlite })),
        rows: async statement => joined(sqlite.prepare(statement).all()),
        Db: bindOn(sqliteTables),
        Own: bindOn(sqliteTables, true),
        Filed: bindOn(sqliteTables, false, Filed),
        Lent: bindOn(sqliteTables, false, Lent),
      }
    },
  ],
  [
    'Postgres',
    async () => {
      await pglite.exec('drop table if exists users, folders, docs')
      for (const statement of SCHEMA) await pglite.exec(statement)
      return {
        layer: databaseLayer(drizzlePg({ client: pglite })),
        rows: async statement =>
          joined((await pglite.query<Record<string, unknown>>(statement)).rows),
        Db: bindOn(pgTables),
        Own: bindOn(pgTables, true),
        Filed: bindOn(pgTables, false, Filed),
        Lent: bindOn(pgTables, false, Lent),
      }
    },
  ],
  [
    'D1',
    async () => {
      const db = await mf.getD1Database('DB')
      await db.batch(
        ['drop table if exists users', 'drop table if exists folders', 'drop table if exists docs']
          .concat(SCHEMA)
          .map(statement => db.prepare(statement)),
      )
      return {
        layer: databaseLayer(drizzleD1(db)),
        rows: async statement =>
          joined((await db.prepare(statement).all<Record<string, unknown>>()).results),
        Db: bindOn(sqliteTables),
        Own: bindOn(sqliteTables, true),
        Filed: bindOn(sqliteTables, false, Filed),
        Lent: bindOn(sqliteTables, false, Lent),
      }
    },
  ],
]

const Docs = Body.from(Doc)
const Owned = Docs.pipe(Body.where(Expr.eq(Doc.relations.owner, Expr.viewer(User))))
const InAFolder = Docs.pipe(Body.where(Expr.isNotNull(Doc.relations.folder)))
const holding = (query: AnyQuery, viewer: string, reason?: string) =>
  Option.some({
    holds: RowRequirement.Body({
      query,
      input: {},
      context: { viewer: Option.some({ entity: 'User', id: viewer }), now: Option.none() },
    }),
    reason: Option.fromUndefinedOr(reason),
  })
/** A Doc's rule as a guard hands it to the writer, asked before the clear: only its owner's. */
const ownerOnly = (viewer: string, reason?: string): ClearRequirement => ({
  entity: 'Doc',
  requires: { before: holding(Owned, viewer, reason), after: Option.none() },
})
/** What each doc the clear leaves must hold. */
const leaving = (query: AnyQuery, reason?: string): ClearRequirement => ({
  entity: 'Doc',
  requires: { before: Option.none(), after: holding(query, 'ada', reason) },
})

describe.each(backends)('A cleared link, on %s', (_, open) => {
  const deleting = (
    backend: Backend,
    id: string,
    options: {
      readonly clearing?: ReadonlyArray<ClearRequirement>
      readonly principal?: string
      readonly Db?: Backend['Db']
    } = {},
  ) =>
    Effect.runPromise(
      writer((options.Db ?? backend.Db).Folder)
        .delete({
          id,
          expect: Option.none(),
          when: Option.none(),
          ...(options.clearing === undefined ? {} : { clearing: options.clearing }),
          principal: options.principal ?? 'ada',
        })
        .pipe(Effect.result, Effect.provide(backend.layer)),
    )
  const docs = (backend: Backend) => backend.rows('select id, folder_id from docs order by id')
  const unchanged = async (backend: Backend) => {
    expect(await backend.rows('select id from folders order by id')).toEqual(['f1', 'f2', 'f3'])
    expect(await docs(backend)).toEqual(['d1:f1', 'd2:f1', 'd3:f1', 'd4:f3', 'd5:f3', 'd9:f2'])
  }

  it('leaves every doc in the folder pointing nowhere, and names each', async () => {
    const backend = await open()
    const answer = await deleting(backend, 'f1')
    expect(answer).toMatchObject({ _tag: 'Success', success: { _tag: 'Deleted', cascaded: [] } })
    const cleared =
      answer._tag === 'Success' && answer.success._tag === 'Deleted' ? answer.success.cleared : []
    expect(cleared.map(({ entity, id }) => `${entity}:${id}`).sort()).toEqual([
      'Doc:d1',
      'Doc:d2',
      'Doc:d3',
    ])
    expect(await backend.rows('select id from folders order by id')).toEqual(['f2', 'f3'])
    expect(await docs(backend)).toEqual([
      'd1:null',
      'd2:null',
      'd3:null',
      'd4:f3',
      'd5:f3',
      'd9:f2',
    ])
  })

  it('names only the docs its asker saw before the clear, and clears the rest unnamed', async () => {
    const backend = await open()
    const answer = await deleting(backend, 'f1', { Db: backend.Own })
    const cleared =
      answer._tag === 'Success' && answer.success._tag === 'Deleted' ? answer.success.cleared : []
    expect(cleared).toEqual([{ entity: 'Doc', id: 'd1' }])
    expect(await docs(backend)).toEqual([
      'd1:null',
      'd2:null',
      'd3:null',
      'd4:f3',
      'd5:f3',
      'd9:f2',
    ])
  })

  it('is refused whole when a doc it would clear is not its asker to change', async () => {
    const backend = await open()
    const answer = await deleting(backend, 'f1', {
      clearing: [ownerOnly('ada', 'Only its owner may move a doc.')],
    })
    expect(answer).toMatchObject({ _tag: 'Failure', failure: { _tag: 'Forbidden' } })
    const message = answer._tag === 'Failure' ? String(answer.failure.message) : ''
    expect(message).toBe(
      'It would clear the link of a Doc you may not change: Only its owner may move a doc.',
    )
    expect(message).not.toMatch(/d2|d3|bo/)
    await unchanged(backend)
  })

  it('counts a rule unknown for a doc as refused', async () => {
    const backend = await open()
    // f3's d4 is Ada's; its d5 has no owner, so whether it is Ada's is unknown.
    const answer = await deleting(backend, 'f3', { clearing: [ownerOnly('ada')] })
    expect(answer).toMatchObject({ _tag: 'Failure', failure: { _tag: 'Forbidden' } })
    await unchanged(backend)
  })

  it('clears what every rule allows', async () => {
    const backend = await open()
    expect(await deleting(backend, 'f2', { clearing: [ownerOnly('ada')] })).toMatchObject({
      _tag: 'Success',
    })
    expect(await backend.rows('select id from folders order by id')).toEqual(['f1', 'f3'])
    expect(await docs(backend)).toEqual(['d1:f1', 'd2:f1', 'd3:f1', 'd4:f3', 'd5:f3', 'd9:null'])
  })

  it('is undone and refused where a doc it leaves does not hold its rule', async () => {
    const backend = await open()
    // d9 is Ada's and filed: it is unfiled only by this delete.
    const answer = await deleting(backend, 'f2', {
      clearing: [leaving(InAFolder, 'A doc stays in a folder.')],
    })
    expect(answer).toMatchObject({
      _tag: 'Failure',
      failure: {
        _tag: 'Forbidden',
        message: 'It would clear the link of a Doc you may not change: A doc stays in a folder.',
      },
    })
    await unchanged(backend)
  })

  it('asks a rule of the doc as it was only where it is asked before', async () => {
    const backend = await open()
    const answer = await deleting(backend, 'f2', {
      clearing: [
        {
          entity: 'Doc',
          requires: { before: holding(InAFolder, 'ada'), after: holding(Owned, 'ada') },
        },
      ],
    })
    expect(answer).toMatchObject({ _tag: 'Success', success: { _tag: 'Deleted' } })
    expect(await docs(backend)).toEqual(['d1:f1', 'd2:f1', 'd3:f1', 'd4:f3', 'd5:f3', 'd9:null'])
  })

  it('counts a rule unknown for a doc it leaves as refused', async () => {
    const backend = await open()
    const answer = await deleting(backend, 'f3', { clearing: [leaving(Owned)] })
    expect(answer).toMatchObject({ _tag: 'Failure', failure: { _tag: 'Forbidden' } })
    await unchanged(backend)
  })

  it('asks no rule of a doc whose link its folder lets go', async () => {
    const backend = await open()
    // A guard asks none of such a link; one handed over all the same is a mistake, told as one.
    const asked = await deleting(backend, 'f1', { Db: backend.Lent, clearing: [ownerOnly('ada')] })
    expect(asked).toMatchObject({ _tag: 'Failure', failure: { _tag: 'RemoteServerError' } })
    await unchanged(backend)
    expect(await deleting(backend, 'f1', { Db: backend.Lent })).toMatchObject({ _tag: 'Success' })
  })

  it('is refused as referenced where a clear would break a doc invariant', async () => {
    const backend = await open()
    // f1 holds Bo's d2, which may not be left unfiled.
    const answer = await deleting(backend, 'f1', { Db: backend.Filed })
    expect(answer._tag === 'Success' ? answer.success : answer).toEqual({
      _tag: 'Referenced',
      entity: 'Doc',
      relation: 'folder',
    })
    await unchanged(backend)
  })

  it('counts an invariant unknown for a cleared doc as broken', async () => {
    const backend = await open()
    // f3's d5 has no owner, so whether unfiled it holds is unknown.
    const answer = await deleting(backend, 'f3', { Db: backend.Filed })
    expect(answer).toMatchObject({ _tag: 'Success', success: { _tag: 'Referenced' } })
    await unchanged(backend)
  })

  it('clears what leaves every doc holding its invariants', async () => {
    const backend = await open()
    expect(await deleting(backend, 'f2', { Db: backend.Filed })).toMatchObject({
      _tag: 'Success',
      success: { _tag: 'Deleted' },
    })
    expect(await docs(backend)).toEqual(['d1:f1', 'd2:f1', 'd3:f1', 'd4:f3', 'd5:f3', 'd9:null'])
  })

  it('refuses a requirement for a link it does not clear', async () => {
    const backend = await open()
    const { requires } = ownerOnly('ada')
    const kept = Option.toArray(requires.before).map(each => ({
      relation: 'owner',
      requires: each,
    }))
    const answer = await deleting(backend, 'f2', { clearing: [{ ...ownerOnly('ada'), kept }] })
    expect(answer).toMatchObject({ _tag: 'Failure', failure: { _tag: 'RemoteServerError' } })
    await unchanged(backend)
  })

  it('refuses a requirement for an Entity it clears nothing of', async () => {
    const backend = await open()
    const answer = await deleting(backend, 'f1', {
      clearing: [{ ...ownerOnly('ada'), entity: 'User' }],
    })
    expect(answer).toMatchObject({ _tag: 'Failure', failure: { _tag: 'RemoteServerError' } })
    await unchanged(backend)
  })
})

describe('A doc linked or unlinked on D1 while the delete is judged', () => {
  /** A delete of Ada's f2, with `meanwhile` run between its read and each batch. */
  const raced = async (
    meanwhile: (sqlite: DatabaseSync, attempt: number) => void,
    failing: (error: unknown, sent: string) => unknown = error => error,
  ) => {
    const sqlite = new DatabaseSync(':memory:')
    for (const statement of SCHEMA) sqlite.exec(statement)
    const d1 = liteD1(sqlite)
    let attempts = 0
    const sent: Array<string> = []
    const database = drizzleD1({
      ...d1,
      prepare: (statement: string) => {
        sent.push(statement)
        return d1.prepare(statement)
      },
      batch: async (statements: ReadonlyArray<object>) => {
        meanwhile(sqlite, ++attempts)
        try {
          return await d1.batch(statements)
        } catch (error) {
          throw failing(error, sent.join('; '))
        }
      },
    })
    const answer = await Effect.runPromise(
      writer(bindOn(sqliteTables).Folder)
        .delete({
          id: 'f2',
          expect: Option.none(),
          when: Option.none(),
          clearing: [leaving(Owned)],
          principal: 'ada',
        })
        .pipe(Effect.result, Effect.provide(databaseLayer(database))),
    )
    const folders = joined(sqlite.prepare("select id from folders where id = 'f2'").all())
    return { answer, folders, attempts }
  }

  it('holds a doc linked meanwhile to its rule', async () => {
    const { answer, folders, attempts } = await raced((sqlite, attempt) => {
      if (attempt === 1) sqlite.exec("insert into docs values ('d10', 'f2', 'bo')")
    })
    expect(answer).toMatchObject({ _tag: 'Failure', failure: { _tag: 'Forbidden' } })
    expect(folders).toEqual(['f2'])
    expect(attempts).toBe(2)
  })

  it('names no doc unlinked meanwhile, nor asks its rule', async () => {
    const { answer, folders } = await raced(sqlite =>
      sqlite.exec("update docs set folder_id = null, owner_id = 'bo' where id = 'd9'"),
    )
    expect(answer).toMatchObject({ _tag: 'Success', success: { _tag: 'Deleted', cleared: [] } })
    expect(folders).toEqual([])
  })

  // Of another reason, a batch is told as the fault it is: neither missed, nor refused, nor
  // sent again. A driver's error may hold the statements, which hold what a miss is known by.
  describe.each<readonly [string, (error: unknown, sent: string) => unknown]>([
    ['as D1 says it', error => error],
    [
      'with the statements in its message',
      (error, sent) =>
        new Error(`Failed query: ${sent}\nparams: foldkit_remote_clear_moved`, { cause: error }),
    ],
  ])('a batch that fails for another reason, %s', (_, failing) => {
    it.each([
      [
        'a trigger on the doc',
        "create trigger stops before update on docs begin select raise(abort, 'no'); end",
      ],
      [
        'a trigger on the folder',
        "create trigger stops before delete on folders begin select raise(abort, 'no'); end",
      ],
      [
        'a trigger that says what a doc linked meanwhile is known by',
        "create trigger stops before update on docs begin select raise(abort, 'foldkit_remote_clear_moved'); end",
      ],
      [
        'a trigger that says what a miss is known by',
        "create trigger stops before update on docs begin select raise(abort, 'foldkit_remote_delete_missed'); end",
      ],
      [
        'a trigger that says what a refusal is known by',
        "create trigger stops before update on docs begin select raise(abort, 'foldkit_remote_clear_unheld_0'); end",
      ],
      ['a constraint', "create unique index alone on docs (ifnull(folder_id, 'f1'), 1, 1)"],
    ])('%s', async (_, statement) => {
      const { answer, folders, attempts } = await raced((sqlite, attempt) => {
        if (attempt === 1) {
          // The constraint lets each doc be in a folder of its own, and none in no folder.
          sqlite.exec("delete from docs where id in ('d2', 'd3', 'd5')")
          sqlite.exec(statement)
        }
      }, failing)
      expect(answer).toMatchObject({
        _tag: 'Failure',
        failure: { _tag: 'RemoteServerError', message: 'Database write failed' },
      })
      expect(folders).toEqual(['f2'])
      expect(attempts).toBe(1)
    })

    it('and one that fails for its own is still known', async () => {
      const { answer, attempts } = await raced((sqlite, attempt) => {
        if (attempt === 1) sqlite.exec("insert into docs values ('d10', 'f2', 'bo')")
      }, failing)
      expect(answer).toMatchObject({ _tag: 'Failure', failure: { _tag: 'Forbidden' } })
      expect(attempts).toBe(2)
    })
  })

  it('changes nothing where the docs never keep still', async () => {
    const { answer, folders } = await raced((sqlite, attempt) =>
      sqlite.exec(`insert into docs values ('n${attempt}', 'f2', 'ada')`),
    )
    expect(answer).toMatchObject({ _tag: 'Failure', failure: { _tag: 'RemoteServerError' } })
    expect(folders).toEqual(['f2'])
  })
})

describe('A cleared link where the writer is made', () => {
  const DeleteFolder = Mutation.write(
    'DeleteFolder',
    Write.delete(Entity.input(Folder, Schema.Struct({ id: Schema.String })), { id: 'id' }),
  )

  it('refuses a delete through a writer that does not clear', () => {
    const { clears: _, ...unclearing } = writer(bindOn(sqliteTables).Folder)
    expect(() => RemoteServer.write(DeleteFolder, unclearing)).toThrow(
      /Doc\.folder point at \(onDelete: 'setNull'\), but its writer does not clear them \(clears\)/,
    )
  })

  // #519: a table that clears the link itself, where the domain does not, goes unforeseen.
  const linkedBy = (onDelete: 'set null' | 'set default', declared: boolean) => {
    const Shelf = Entity.define('Shelf', Schema.Struct({ id: Schema.String }))
    const Box = Entity.define('Box', Schema.Struct({ id: Schema.String }))
    const Store = Entity.relate(
      { Shelf, Box },
      {
        Box: {
          shelf: declared
            ? Relation.one(Shelf, { optional: true, onDelete: 'setNull' })
            : Relation.one(Shelf, { optional: true }),
        },
      },
    )
    const shelves = sqliteTable('shelves', { id: text('id').primaryKey() })
    const boxes = sqliteTable('boxes', {
      id: text('id').primaryKey(),
      shelf: text('shelf').references(() => shelves.id, { onDelete }),
    })
    return () =>
      bind(Store, {
        Shelf: { table: shelves },
        Box: { table: boxes, relations: { shelf: { field: boxes.shelf } } },
      })
  }

  it.each(['set null', 'set default'] as const)(
    'refuses a foreign key that would %s a link the domain does not clear',
    action => {
      expect(linkedBy(action, false)).toThrow(
        `relation "shelf" on entity "Box" is stored on "shelf", whose foreign key says on delete ${action}; declare it Relation.one(Shelf, { optional: true, onDelete: 'setNull' }), so a client foresees it and the writer reports it`,
      )
    },
  )

  it('binds a foreign key that sets null where the domain clears the link', () => {
    expect(linkedBy('set null', true)).not.toThrow()
  })

  it('refuses a cascade into an Entity whose links something clears', () => {
    const Shelf = Entity.define('Shelf', Schema.Struct({ id: Schema.String }))
    const Box = Entity.define('Box', Schema.Struct({ id: Schema.String }))
    const Tag = Entity.define('Tag', Schema.Struct({ id: Schema.String }))
    const Store = Entity.relate(
      { Shelf, Box, Tag },
      {
        Box: { shelf: Relation.one(Shelf, { onDelete: 'cascade' }) },
        Tag: { box: Relation.one(Box, { optional: true, onDelete: 'setNull' }) },
      },
    )
    const shelves = sqliteTable('shelves', { id: text('id').primaryKey() })
    const boxes = sqliteTable('boxes', {
      id: text('id').primaryKey(),
      shelf: text('shelf').notNull(),
    })
    const tags = sqliteTable('tags', { id: text('id').primaryKey(), box: text('box') })
    const Db = bind(Store, {
      Shelf: { table: shelves },
      Box: { table: boxes, relations: { shelf: { field: boxes.shelf } } },
      Tag: { table: tags, relations: { box: { field: tags.box } } },
    })
    const DeleteShelf = Mutation.write(
      'DeleteShelf',
      Write.delete(Entity.input(Store.Shelf, Schema.Struct({ id: Schema.String })), { id: 'id' }),
    )
    expect(() => RemoteServer.write(DeleteShelf, writer(Db.Shelf))).toThrow(
      /cascade takes Box rows, whose links Tag\.box clear/,
    )
  })
})

describe('The law over a delete that clears links', () => {
  const DeleteFolder = Mutation.write(
    'DeleteFolder',
    Write.delete(Entity.input(Folder, Schema.Struct({ id: Schema.String })), { id: 'id' }),
  )
  // The docs in f1: a cleared doc leaves it while the delete is pending.
  const InFolder = Query.define('InFolder', {}, () =>
    Query.from(Doc).pipe(
      Query.where(Expr.eq(Doc.relations.folder, 'f1')),
      Query.orderBy(Order.asc(Doc.fields.id, { collation: Collation.binary })),
    ),
  )
  const Model = Schema.Struct({ remote: Remote.Model })
  const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
  const Data = Remote.make({
    model: App.model.remote,
    entities: [User, Folder, Doc],
    queries: [InFolder],
    mutations: [DeleteFolder],
  })

  it('agrees on every doc and the list while pending, and once answered', async () => {
    const sqlite = new DatabaseSync(':memory:')
    for (const statement of SCHEMA) sqlite.exec(statement)
    const Db = bindOn(sqliteTables)
    const server = RemoteServer.make<string, DrizzleDatabase>({
      entities: [source(Db.User), source(Db.Folder), source(Db.Doc)],
      queries: [query(InFolder, { entity: Db.Doc })],
      mutations: [RemoteServer.write(DeleteFolder, writer(Db.Folder))],
    })
    const report = await Effect.runPromise(
      Law.check(Data, {
        model: { remote: Remote.initial },
        holds: [
          { entity: Folder, ids: ['f1', 'f2', 'f3'] },
          { entity: Doc, ids: ['d1', 'd2', 'd3', 'd9'] },
        ],
        lists: [InFolder.ref({})],
        mutation: DeleteFolder,
        input: { id: 'f1' },
        now: 1,
      }).pipe(
        Effect.provide(
          Remote.clientLayer(RemoteServer.handlers(server, 'ada')).pipe(
            Layer.provide(databaseLayer(drizzle({ client: sqlite }))),
          ),
        ),
      ),
    )
    expect(report.disagreed).toEqual([])
    expect(report.agreed).toEqual(
      expect.arrayContaining(['Doc:d1', 'Doc:d2', 'Doc:d3', InFolder.ref({}).identity]),
    )
  })
})

describe('Postgres row locking during a clear', () => {
  it('locks root folder and cleared docs for update before updating or deleting', async () => {
    await pglite.exec("set default_transaction_isolation to 'read committed'")
    await pglite.exec('drop table if exists users, folders, docs')
    for (const statement of SCHEMA) await pglite.exec(statement)
    const queries: Array<string> = []
    const db = drizzlePg({ client: pglite, logger: { logQuery: query => queries.push(query) } })
    const Db = bindOn(pgTables, false, Filed)
    const outcome = await Effect.runPromise(
      writer(Db.Folder)
        .delete({ id: 'f2', expect: Option.none(), when: Option.none(), principal: 'ada' })
        .pipe(Effect.provide(databaseLayer(db))),
    )
    expect(outcome).toMatchObject({ _tag: 'Deleted' })
    const locks = queries.filter(q => q.toLowerCase().includes('for update'))
    const firstUpdate = queries.findIndex(q => q.toLowerCase().startsWith('update '))
    expect(locks).toHaveLength(2)
    expect(locks[0]).toMatch(/from "folders".*for update/i)
    expect(locks[1]).toMatch(/from "docs".*for update/i)
    expect(queries.indexOf(locks[1]!)).toBeLessThan(firstUpdate)
  })
})
