// @vitest-environment node
/**
 * A live subscriber hears of what a write moved: a list, a count, an exists and
 * the one row of a one-to-one change on each row a link pointed at before a
 * declared write and after it. A generated table holds every such reader, under
 * each write that moves a link, to one judge: what the subscriber was sent last is
 * what it would read now. The writer may not read the link it moves, and is told no more for it.
 * `pnpm mutate packages/guard/test/liveLinks.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { pgTable, text as pgText, unique as pgUnique } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema, Stream } from 'effect'
import { Derived, Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Diagnostics, Mutation, Remote, REMOTE_PROTOCOL_VERSION } from 'foldkit-remote'
import { bind, databaseLayer, source, writer, type DrizzleDatabase } from 'foldkit-remote-drizzle'
import { postgres } from 'foldkit-remote-drizzle/pg'
import {
  RemoteServer,
  RemoteServerError,
  type EntityWriter,
  type LiveHub,
} from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'
import { startPglite } from '../../../test-support/pglite.mjs'

postgres()

const User = Schema.Struct({ id: Schema.String })
type Who = Option.Option<typeof User.Type>
const Id = Schema.Struct({ id: Schema.String })
const base = {
  User: Entity.define('User', User),
  Folder: Entity.define('Folder', Id),
  Project: Entity.define('Project', Id),
  Note: Entity.define('Note', Id),
  Tag: Entity.define('Tag', Id),
  Tagging: Entity.define('Tagging', Id),
}
const optional = { optional: true } as const
const E = Entity.relate(base, {
  User: {},
  Folder: {},
  Tag: {},
  Tagging: { project: Relation.one(base.Project), tag: Relation.one(base.Tag) },
  Project: {
    notes: Relation.many(base.Note),
    first: Relation.one(base.Note, optional),
    tags: Relation.many(base.Tag),
  },
  Note: {
    project: Relation.one(base.Project, { ...optional, onDelete: 'setNull' }),
    folder: Relation.one(base.Folder, { ...optional, onDelete: 'cascade' }),
    author: Relation.one(base.User, optional),
  },
})
const G = Guards.declare(
  'LiveLinks',
  User,
  guard => ({
    boss: guard.principal(),
    ownNote: guard.row(E.Note, asker => Expr.eq(E.Note.relations.author, asker.id)),
  }),
  { key: user => user.id, unguarded: 'allow' },
)
const Policy = GuardPolicy.implement(G, {
  boss: user => Option.exists(user, ({ id }) => id === 'boss'),
})
const all = {
  row: {
    Read: [Guards.anyone],
    Create: [Guards.anyone],
    Update: [Guards.anyone],
    Delete: [Guards.anyone],
  },
}
const Project = E.Project.pipe(
  Entity.derived({
    noteCount: Derived.count(E.Note.relations.project),
    myNote: Derived.exists(E.Note.relations.project, { viewer: E.Note.relations.author }),
  }),
  Guards.attach(G, all),
)
const Folder = E.Folder.pipe(Guards.attach(G, all))
/** Whether everyone reads which project a note is in, or the boss alone; or a note at all, or its author alone. */
const notes = {
  open: E.Note.pipe(Guards.attach(G, all)),
  'of a hidden link': E.Note.pipe(
    Guards.attach(G, { ...all, relations: { project: { Read: [G.boss] } } }),
  ),
  'of hidden rows': E.Note.pipe(
    Guards.attach(G, { row: { ...all.row, Read: [G.ownNote, G.boss] } }),
  ),
}

const lite = {
  users: sqliteTable('users', { id: text('id').primaryKey() }),
  folders: sqliteTable('folders', { id: text('id').primaryKey() }),
  projects: sqliteTable('projects', { id: text('id').primaryKey() }),
  notes: sqliteTable('notes', {
    id: text('id').primaryKey(),
    project: text('project'),
    folder: text('folder'),
    author: text('author'),
  }),
  tags: sqliteTable('tags', { id: text('id').primaryKey() }),
  taggings: sqliteTable(
    'taggings',
    { id: text('id').primaryKey(), project: text('project').notNull(), tag: text('tag').notNull() },
    table => [unique().on(table.project, table.tag)],
  ),
}
const pg = {
  users: pgTable('users', { id: pgText('id').primaryKey() }),
  folders: pgTable('folders', { id: pgText('id').primaryKey() }),
  projects: pgTable('projects', { id: pgText('id').primaryKey() }),
  notes: pgTable('notes', {
    id: pgText('id').primaryKey(),
    project: pgText('project'),
    folder: pgText('folder'),
    author: pgText('author'),
  }),
  tags: pgTable('tags', { id: pgText('id').primaryKey() }),
  taggings: pgTable(
    'taggings',
    {
      id: pgText('id').primaryKey(),
      project: pgText('project').notNull(),
      tag: pgText('tag').notNull(),
    },
    table => [pgUnique().on(table.project, table.tag)],
  ),
}
const TABLES = `
  create table users (id text primary key);
  create table folders (id text primary key);
  create table projects (id text primary key);
  create table notes (id text primary key, project text, folder text, author text);
  create table tags (id text primary key);
  create table taggings (id text primary key, project text not null, tag text not null, unique (project, tag));`
const ROWS = `
  delete from users; delete from folders; delete from projects;
  delete from notes; delete from tags; delete from taggings;
  insert into users values ('ann'), ('boss');
  insert into folders values ('f1');
  insert into projects values ('p1'), ('p2'), ('p3'), ('p4');
  insert into notes values ('n1', 'p1', 'f1', 'boss'), ('n2', 'p2', null, 'boss'),
    ('n3', 'p3', null, 'boss'), ('n4', null, null, 'boss');
  insert into tags values ('t1'), ('t2');
  insert into taggings values ('a1', 'p1', 't1');`
const pglite = startPglite(PGlite)
beforeAll(() => pglite.exec(TABLES))
afterAll(() => pglite.close())

type Log = (statement: string) => void
/** Each database: its tables, and the rows above anew. */
const stores = {
  SQLite: {
    tables: lite,
    fresh: async (log: Log) => {
      const client = new DatabaseSync(':memory:')
      client.exec(TABLES + ROWS)
      return databaseLayer(drizzle({ client, logger: { logQuery: log } }))
    },
  },
  Postgres: {
    tables: pg,
    fresh: async (log: Log) => {
      await pglite.exec(ROWS)
      return databaseLayer(drizzlePg({ client: pglite, logger: { logQuery: log } }))
    },
  },
} as const
type Store = keyof typeof stores
const databases = ['SQLite', 'Postgres'] as const

const byId = { id: 'id' } as const
const Moved = Schema.Struct({ id: Schema.String, project: Schema.NullOr(Schema.String) })
const Add = Mutation.write(
  'AddNote',
  Write.insert(
    Entity.input(
      E.Note,
      Schema.Struct({ id: Schema.String, project: Schema.String, author: Schema.String }),
      {
        project: Relation.input(E.Note.relations.project),
        author: Relation.input(E.Note.relations.author),
      },
    ),
    byId,
  ),
)
const Move = Mutation.write(
  'MoveNote',
  Write.update(
    Entity.input(E.Note, Moved, { project: Relation.input(E.Note.relations.project) }),
    byId,
  ),
)
const Drop = Mutation.write('DropNote', Write.delete(Entity.input(E.Note, Id), byId))
const DropFolder = Mutation.write('DropFolder', Write.delete(Entity.input(Folder, Id), byId))
const DropProject = Mutation.write('DropProject', Write.delete(Entity.input(Project, Id), byId))

const Link = Mutation.write(
  'LinkTag',
  Write.insert(
    Entity.input(
      E.Tagging,
      Schema.Struct({ id: Schema.String, project: Schema.String, tag: Schema.String }),
      {
        project: Relation.input(E.Tagging.relations.project),
        tag: Relation.input(E.Tagging.relations.tag),
      },
    ),
    byId,
  ),
)
const Unlink = Mutation.write('UnlinkTag', Write.delete(Entity.input(E.Tagging, Id), byId))

type NoteWriter = EntityWriter<Who, DrizzleDatabase>
const serving = (
  store: Store,
  Note: (typeof notes)['open'] = notes.open,
  over: (made: NoteWriter) => NoteWriter = made => made,
) => {
  const tables: typeof lite | typeof pg = stores[store].tables
  const visible = GuardDrizzle.visible(Policy, [Note, Project, Folder])
  const Db = bind(
    { User: E.User, Project, Note, Folder, Tag: E.Tag, Tagging: E.Tagging },
    {
      User: { table: tables.users },
      Folder: { table: tables.folders, visible: visible.Folder },
      Project: {
        table: tables.projects,
        visible: visible.Project,
        relations: {
          notes: { foreignKey: tables.notes.project },
          first: { foreignKey: tables.notes.project, assumeUnique: true },
          tags: {
            through: tables.taggings,
            localColumn: tables.taggings.project,
            foreignColumn: tables.taggings.tag,
          },
        },
      },
      Tag: { table: tables.tags },
      Tagging: {
        table: tables.taggings,
        relations: {
          project: { field: tables.taggings.project },
          tag: { field: tables.taggings.tag },
        },
      },
      Note: {
        table: tables.notes,
        visible: visible.Note,
        relations: {
          project: { field: tables.notes.project },
          folder: { field: tables.notes.folder },
          author: { field: tables.notes.author },
        },
      },
    },
  )
  // Read committed holds no link to a row deleted meanwhile, so Postgres is asked for more.
  const holding = store === 'Postgres' ? ({ isolation: 'serializable' } as const) : {}
  const guarded = GuardServer.writer(Note, Policy, over(writer(Db.Note, holding)))
  const server = RemoteServer.make({
    viewer: (who: Who) => Option.map(who, ({ id }) => ({ entity: 'User', id })),
    entities: [
      source<Who>(Db.User),
      source<Who>(Db.Folder),
      source<Who>(Db.Tag),
      source<Who>(Db.Tagging),
      source<Who>(Db.Project, { filter: GuardServer.filter(Project, Policy) }),
      source<Who>(Db.Note, { filter: GuardServer.filter(Note, Policy) }),
    ],
    mutations: [
      RemoteServer.write(Add, guarded),
      RemoteServer.write(Move, guarded),
      RemoteServer.write(Drop, guarded),
      RemoteServer.write(
        DropFolder,
        GuardServer.writer(Folder, Policy, writer(Db.Folder, holding), { children: [Note] }),
      ),
      RemoteServer.write(
        DropProject,
        GuardServer.writer(Project, Policy, writer(Db.Project, holding), { children: [Note] }),
      ),
      RemoteServer.write(Link, writer(Db.Tagging, holding)),
      RemoteServer.write(Unlink, writer(Db.Tagging, holding)),
    ],
  })
  return { server, store }
}

const readers = {
  'a list': 'notes',
  'the one row': 'first',
  'a count': 'noteCount',
  'an exists': 'myNote',
} as const
const writes = {
  'an insert': {
    mutation: 'AddNote',
    input: { id: 'n0', project: 'p1', author: 'boss' },
    moved: ['p1'],
    reaches: true,
  },
  'a delete': { mutation: 'DropNote', input: { id: 'n1' }, moved: ['p1'], reaches: false },
  'a link set': {
    mutation: 'MoveNote',
    input: { id: 'n4', project: 'p4' },
    moved: ['p4'],
    reaches: false,
  },
  'a link taken away': {
    mutation: 'MoveNote',
    input: { id: 'n1', project: null },
    moved: ['p1'],
    reaches: false,
  },
  'a link moved between': {
    mutation: 'MoveNote',
    input: { id: 'n1', project: 'p2' },
    moved: ['p1', 'p2'],
    reaches: false,
  },
  'a delete that takes the row along': {
    mutation: 'DropFolder',
    input: { id: 'f1' },
    moved: ['p1'],
    reaches: true,
  },
} as const

const cases = databases.flatMap(store =>
  (Object.keys(notes) as Array<keyof typeof notes>).flatMap(note =>
    (Object.keys(writes) as Array<keyof typeof writes>)
      // A note its writer may not see is not theirs to move, only to make, or to lose with its folder.
      .filter(write => note !== 'of hidden rows' || writes[write].reaches)
      .flatMap(write =>
        (Object.keys(readers) as Array<keyof typeof readers>).map(reader => ({
          store,
          note,
          write,
          reader,
        })),
      ),
  ),
)
interface Row {
  readonly entity: string
  readonly id: string
}
/** Waits until a stream over `rows` rows has opened: it is sent each, or its deletion, once. */
const opened = (sent: () => number, rows: number) =>
  Effect.gen(function* () {
    for (let i = 0; i < 1000 && sent() < rows; i++) yield* Effect.sleep('1 millis')
    expect(sent()).toBe(rows)
  })
/** What `boss` was sent live of `fields` of each row while `ann` wrote, what each then reads, and what the writer was answered. */
const heard = async (
  { server, store }: ReturnType<typeof serving>,
  rows: ReadonlyArray<Row>,
  fields: ReadonlyArray<string>,
  written: { readonly mutation: string; readonly input: unknown },
  { subscriber = 'boss', by = 'ann' }: { readonly subscriber?: string; readonly by?: string } = {},
) => {
  const database = await stores[store].fresh(() => {})
  return Effect.runPromise(
    Effect.gen(function* () {
      const hub = yield* RemoteServer.liveHub([...server.entities.values()])
      const as = (id: string) => RemoteServer.handlers(server, Option.some({ id }), { live: hub })
      const live = as(subscriber).FoldkitRemoteLive
      const events: Array<Stream.Success<ReturnType<typeof live>>> = []
      const requirements = rows.map(row => ({ ...row, fields: [...fields] }))
      yield* live({ version: REMOTE_PROTOCOL_VERSION, requirements, after: 0 }).pipe(
        Stream.runForEach(event => Effect.sync(() => void events.push(event))),
        Effect.forkChild,
      )
      yield* opened(() => events.length, rows.length)
      events.length = 0
      const answer = yield* as(by).FoldkitRemoteMutate({
        requestId: 'r',
        mutation: written.mutation,
        input: written.input,
      })
      for (let i = 0; i < 5; i++) yield* Effect.yieldNow
      const read = yield* as(subscriber).FoldkitRemoteRead({
        version: REMOTE_PROTOCOL_VERSION,
        requests: requirements,
      })
      return { events, answer, now: read.entities }
    }).pipe(Effect.provide(database)),
  )
}

describe('a live subscriber of what a link moves', () => {
  it.each(cases)(
    'on $store hears of $reader after $write $note',
    async ({ store, note, write, reader }) => {
      const field = readers[reader]
      const rows = ['p1', 'p2', 'p3', 'p4'].map(id => ({ entity: 'Project', id }))
      const { events, answer, now } = await heard(
        serving(store, notes[note]),
        rows,
        [field],
        writes[write],
      )
      const moved: ReadonlyArray<string> = writes[write].moved
      expect(events).toMatchObject(
        now
          .filter(({ id }) => moved.includes(id))
          .map(({ id, values }) => ({ _tag: 'EntityPatched', id, values })),
      )
      expect(events).toHaveLength(moved.length)
      // Its writer is told of no project by a link it may not read.
      if (note !== 'open')
        expect(JSON.stringify([answer.entities, answer.deleted])).not.toContain('Project')
    },
  )
})

it.each(databases)(
  'a row whose link a delete cleared is heard of, whoever may see it, on %s',
  async store => {
    const { events, answer } = await heard(
      serving(store, notes['of hidden rows']),
      [{ entity: 'Note', id: 'n1' }],
      ['project'],
      { mutation: 'DropProject', input: { id: 'p1' } },
    )
    expect(events).toMatchObject([{ _tag: 'EntityPatched', id: 'n1', values: { project: null } }])
    expect(answer.deleted).toEqual([{ entity: 'Project', id: 'p1' }])
  },
)

it.each(databases)(
  'a row a delete took along unseen by its writer is heard gone, and not answered, on %s',
  async store => {
    const { events, answer } = await heard(
      serving(store, notes['of hidden rows']),
      [{ entity: 'Note', id: 'n1' }],
      ['id'],
      { mutation: 'DropFolder', input: { id: 'f1' } },
    )
    expect(events).toMatchObject([{ _tag: 'EntityDeleted', id: 'n1' }])
    expect(answer.deleted).toEqual([{ entity: 'Folder', id: 'f1' }])
  },
)

it.each(databases)('a list through a table between is heard of, on %s', async store => {
  const p1 = [{ entity: 'Project', id: 'p1' }]
  const linked = await heard(serving(store), p1, ['tags'], {
    mutation: 'LinkTag',
    input: { id: 'a2', project: 'p1', tag: 't2' },
  })
  expect(linked.events).toMatchObject([{ id: 'p1', values: { tags: ['Tag:t1', 'Tag:t2'] } }])
  const taken = await heard(serving(store), p1, ['tags'], {
    mutation: 'UnlinkTag',
    input: { id: 'a1' },
  })
  expect(taken.events).toMatchObject([{ id: 'p1', values: { tags: [] } }])
})

it('a server that tells no hub reads no link for one', async () => {
  const sent = async (live: boolean) => {
    const { server } = serving('SQLite')
    const statements: Array<string> = []
    const database = await stores.SQLite.fresh(statement => void statements.push(statement))
    await Effect.runPromise(
      Effect.gen(function* () {
        const hub = yield* RemoteServer.liveHub([...server.entities.values()])
        yield* RemoteServer.handlers(
          server,
          Option.some({ id: 'ann' }),
          live ? { live: hub } : {},
        ).FoldkitRemoteMutate({
          requestId: 'r',
          mutation: 'MoveNote',
          input: writes['a link moved between'].input,
        })
      }).pipe(Effect.provide(database)),
    )
    return statements.length
  }
  // With one, the row's links before the write and after it.
  expect((await sent(true)) - (await sent(false))).toBe(2)
})

describe('a subscriber is told of what it can be', () => {
  /** `ann` moves n1 from p1 to p2 while `boss` hears of both, over `server` and a hub `through` changes. */
  const moving = async (
    server: ReturnType<typeof serving>['server'],
    through: (hub: LiveHub<Who, DrizzleDatabase>) => LiveHub<Who, DrizzleDatabase> = hub => hub,
  ) => {
    const collected = Diagnostics.collect()
    const database = await stores.SQLite.fresh(() => {})
    return Effect.runPromise(
      Effect.gen(function* () {
        const hub = through(yield* RemoteServer.liveHub([...server.entities.values()]))
        const as = (id: string) => RemoteServer.handlers(server, Option.some({ id }), { live: hub })
        const ids: Array<string> = []
        yield* as('boss')
          .FoldkitRemoteLive({
            version: REMOTE_PROTOCOL_VERSION,
            requirements: ['p1', 'p2'].map(id => ({
              entity: 'Project',
              id,
              fields: ['noteCount'],
            })),
            after: 0,
          })
          .pipe(
            Stream.runForEach(event =>
              Effect.sync(() => void ('id' in event && ids.push(event.id))),
            ),
            Effect.forkChild,
          )
        yield* opened(() => ids.length, 2)
        ids.length = 0
        const answer = yield* as('ann')
          .FoldkitRemoteMutate({
            requestId: 'r',
            mutation: 'MoveNote',
            input: writes['a link moved between'].input,
          })
          .pipe(Effect.result)
        for (let i = 0; i < 5; i++) yield* Effect.yieldNow
        return { ids, answered: answer._tag, reported: collected.reported.map(({ _tag }) => _tag) }
      }).pipe(
        Effect.provide(database),
        Effect.provideService(Diagnostics.Reporter, collected.report),
      ),
    )
  }
  const down = Effect.fail(new RemoteServerError({ message: 'db down' }))

  it('of the rest where one row could not be told of', async () => {
    const { server } = serving('SQLite')
    const heardOf = await moving(server, hub => ({
      ...hub,
      changed: (ref, fields, values) => (ref.id === 'p1' ? down : hub.changed(ref, fields, values)),
    }))
    expect(heardOf).toEqual({ ids: ['p2'], answered: 'Success', reported: ['PublishFailed'] })
  })

  it('of where the row was, though its links could not be read after the write', async () => {
    let reads = 0
    const { server } = serving('SQLite', notes.open, made => ({
      ...made,
      linked: asked =>
        Effect.suspend(() =>
          ++reads === 1 && made.linked !== undefined ? made.linked(asked) : down,
        ),
    }))
    expect(await moving(server)).toEqual({
      ids: ['p1'],
      answered: 'Success',
      reported: ['PublishFailed'],
    })
  })

  it('in memory too, by a link the writer may not read', async () => {
    const Note = notes['of a hidden link']
    const { server } = RemoteServer.memory<Who>({
      domain: Remote.define({ entities: [E.User, Project, Note], mutations: [Move] }),
      viewer: Option.map(({ id }) => ({ entity: 'User', id })),
      rows: {
        User: [{ id: 'ann' }, { id: 'boss' }],
        Project: [
          { id: 'p1', noteCount: 1 },
          { id: 'p2', noteCount: 0 },
        ],
        Note: [{ id: 'n1', project: 'Project:p1', author: 'User:boss', folder: null }],
      },
      mutations: store => [
        RemoteServer.write(
          Move,
          GuardServer.writer(Note, Policy, RemoteServer.memoryWriter(store, Note)),
        ),
      ],
      ...GuardServer.memory(Policy, [Note, Project]),
    })
    // A memory backend's count is the row's own value, which no link moves: it is the hub's
    // being told that is held here.
    const told: Array<string> = []
    await moving(server, hub => ({
      ...hub,
      changed: (ref, fields, values) =>
        Effect.andThen(
          Effect.sync(() => void told.push(...fields.map(field => `${ref.id} ${field}`))),
          hub.changed(ref, fields, values),
        ),
    }))
    expect(told).toEqual(expect.arrayContaining(['p1 noteCount', 'p2 noteCount']))
  })
})

describe('a subscriber who may not see what changed is sent nothing', () => {
  const project = (field: string) => [[{ entity: 'Project', id: 'p1' }], [field]] as const
  it.each(
    databases.flatMap(store =>
      Object.values(readers).flatMap(field =>
        (['an insert', 'a delete', 'a link moved between'] as const).flatMap(write =>
          (['of a hidden link', 'of hidden rows'] as const).map(note => ({
            store,
            field,
            write,
            note,
          })),
        ),
      ),
    ),
  )('on $store: $field after $write $note', async ({ store, field, write, note }) => {
    const [rows, fields] = project(field)
    const { events } = await heard(serving(store, notes[note]), rows, fields, writes[write], {
      subscriber: 'ann',
      by: 'boss',
    })
    expect(events).toEqual([])
  })

  it.each(databases)('on %s: of a row hidden from them, asked for by its id', async store => {
    const { events } = await heard(
      serving(store, notes['of hidden rows']),
      [{ entity: 'Note', id: 'n1' }],
      ['id'],
      writes['a delete'],
      { subscriber: 'ann', by: 'boss' },
    )
    expect(events).toEqual([])
  })
})
