// @vitest-environment node
/**
 * A guard that reads another row decides authorization from a row a
 * concurrent write can change, so it is held to its writer's store as a data
 * rule over other rows is. `RemoteServer.write` refuses it, naming the guard,
 * on a store that does not run the writers under one parent one at a time
 * (Postgres at read committed), and registers it on one that does (SQLite and
 * D1, Postgres said to run serializable): for an update, a delete, and each
 * row a delete takes or unlinks. An update registers there too where its writer
 * keeps the rule true until it commits, by locking the rows the rule read. On SQLite two requests race against such
 * guards, each passing a rule the other's write breaks, and exactly one lands.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { boolean as pgBoolean, pgTable, text as pgText } from 'drizzle-orm/pg-core'
import { drizzle as pgDrizzle } from 'drizzle-orm/pglite'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Logger, Option, Result, Schema } from 'effect'
import { Entity, Expr, Relation, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { bind, databaseLayer, writer, type DrizzleDatabase } from 'foldkit-remote-drizzle'
import { postgres } from 'foldkit-remote-drizzle/pg'
import { RemoteServer, type StoreCapabilities } from 'foldkit-remote-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'

postgres()

const User = Schema.Struct({ id: Schema.String })
const Fields = {
  Project: Entity.define('Project', Schema.Struct({ id: Schema.String, open: Schema.Boolean })),
  Task: Entity.define('Task', Schema.Struct({ id: Schema.String, active: Schema.Boolean })),
}
const Related = Entity.relate(Fields, { Task: { project: Relation.one(Fields.Project) } })
const G = Guards.declare(
  'Work',
  User,
  guard => ({
    // Over the parent row: a task changes only while its project is open.
    projectOpen: guard.row(Related.Task, () =>
      Expr.eq(Expr.path(Related.Task.relations.project, Related.Project.fields.open), true),
    ),
    // Over the rows under it: a project changes only while none of its tasks is active.
    noActiveTask: guard.row(Related.Project, () =>
      Expr.not(
        Expr.exists(Related.Task.relations.project, Expr.eq(Related.Task.fields.active, true)),
      ),
    ),
  }),
  { key: user => user.id, unguarded: 'allow' },
)
const Task = Related.Task.pipe(
  Guards.attach(G, { row: { Update: [G.projectOpen], Delete: [G.projectOpen] } }),
)
const Project = Related.Project.pipe(Guards.attach(G, { row: { Update: [G.noActiveTask] } }))
const Policy = GuardPolicy.implement(G, {})

const Activate = Mutation.write(
  'Activate',
  Write.update(Entity.input(Task, Schema.Struct({ id: Schema.String, active: Schema.Boolean })), {
    id: 'id',
  }),
)
const Close = Mutation.write(
  'Close',
  Write.update(Entity.input(Project, Schema.Struct({ id: Schema.String, open: Schema.Boolean })), {
    id: 'id',
  }),
)
const DropTask = Mutation.write(
  'DropTask',
  Write.delete(Entity.input(Task, Schema.Struct({ id: Schema.String })), { id: 'id' }),
)
const AddProject = Mutation.write(
  'AddProject',
  Write.insert(Entity.input(Project, Schema.Struct({ id: Schema.String, open: Schema.Boolean })), {
    id: 'id',
  }),
)

const sqlite = (() => {
  const projects = sqliteTable('projects', {
    id: text('id').primaryKey(),
    open: integer('open', { mode: 'boolean' }).notNull(),
  })
  const tasks = sqliteTable('tasks', {
    id: text('id').primaryKey(),
    active: integer('active', { mode: 'boolean' }).notNull(),
    projectId: text('project_id').notNull(),
  })
  const visible = GuardDrizzle.visible(Policy, [Task, Project])
  return bind(
    { Project, Task },
    {
      Project: { table: projects, visible: visible.Project },
      Task: {
        table: tasks,
        visible: visible.Task,
        relations: { project: { field: tasks.projectId } },
      },
    },
  )
})()
const pg = (() => {
  const projects = pgTable('projects', {
    id: pgText('id').primaryKey(),
    open: pgBoolean('open').notNull(),
  })
  const tasks = pgTable('tasks', {
    id: pgText('id').primaryKey(),
    active: pgBoolean('active').notNull(),
    projectId: pgText('project_id').notNull(),
  })
  const visible = GuardDrizzle.visible(Policy, [Task, Project])
  return bind(
    { Project, Task },
    {
      Project: { table: projects, visible: visible.Project },
      Task: {
        table: tasks,
        visible: visible.Task,
        relations: { project: { field: tasks.projectId } },
      },
    },
  )
})()

describe('a guard over another row, at registration', () => {
  const refused = (rule: string, because: string) =>
    `[metakit] store "Postgres" (read-committed per transaction, does not lock the parent row) cannot hold:\n  - "${rule}" needs parent-serialized (writers of the rows under one parent run one at a time), judged in the statement that writes: ${because}; make the writer with isolation: 'serializable' or a parentLock`

  it('is refused on Postgres at read committed where no lock holds it, naming the guard, the part of it and what to do', () => {
    expect(() =>
      RemoteServer.write(Close, GuardServer.writer(Project, Policy, writer(pg.Project))),
    ).toThrow(
      refused(
        `Close guard "noActiveTask" (Project's Update rule)`,
        'it can hold because no Task points at a row by "project"',
      ),
    )
    expect(() =>
      RemoteServer.write(DropTask, GuardServer.writer(Task, Policy, writer(pg.Task))),
    ).toThrow(
      refused(
        `DropTask guard "projectOpen" (Task's Delete rule)`,
        'it reads "project.open", and a delete locks no row its rule reads',
      ),
    )
  })

  it('registers an update on Postgres at read committed where its writer locks what the rule read', () => {
    expect(() =>
      RemoteServer.write(Activate, GuardServer.writer(Task, Policy, writer(pg.Task))),
    ).not.toThrow()
  })

  it('is refused there through a writer that does not say how long it holds a rule', () => {
    const { mayLapse: _, ...silent } = writer(pg.Task)
    expect(() => RemoteServer.write(Activate, GuardServer.writer(Task, Policy, silent))).toThrow(
      'it reads another row, which a concurrent write can change',
    )
  })

  it('registers on Postgres said to run serializable, and on SQLite and D1', () => {
    const serializable = { isolation: 'serializable' } as const
    for (const guarded of [
      GuardServer.writer(Task, Policy, writer(pg.Task, serializable)),
      GuardServer.writer(Task, Policy, writer(sqlite.Task)),
    ]) {
      expect(() => RemoteServer.write(Activate, guarded)).not.toThrow()
      expect(() => RemoteServer.write(DropTask, guarded)).not.toThrow()
    }
  })

  it('is refused on SQLite and D1 through a writer that does not say it judges in its statement', () => {
    const { judgesInStatement: _, ...readFirst } = writer(sqlite.Task)
    expect(() => RemoteServer.write(Activate, GuardServer.writer(Task, Policy, readFirst))).toThrow(
      `store "SQLite" (serializable per statement, does not lock the parent row) cannot hold:\n  - "Activate guard "projectOpen" (Task's Update rule)" needs parent-serialized (writers of the rows under one parent run one at a time), judged from a read before the write`,
    )
  })

  it('asks nothing of the store for a write its rules over other rows do not judge', () => {
    // An insert is judged by the Create rule, which reads no other row: not by the Update
    // rule this store cannot hold.
    expect(() =>
      RemoteServer.write(AddProject, GuardServer.writer(Project, Policy, writer(pg.Project))),
    ).not.toThrow()
  })

  it("keeps what the writer's own needs say", () => {
    const store: StoreCapabilities = {
      name: 'locking',
      isolation: 'read-committed',
      isolates: 'transaction',
      parentRowLock: true,
    }
    const inner = {
      ...writer(sqlite.Task),
      store,
      needs: () => [
        { rule: 'its own rule', needs: 'parent-serialized' as const, because: 'it says so' },
      ],
    }
    const locking = GuardServer.writer(Task, Policy, inner)
    expect(() => RemoteServer.write(Activate, locking)).not.toThrow()
    const statement = GuardServer.writer(Task, Policy, {
      ...inner,
      store: { ...store, isolates: 'statement' },
    })
    expect(() => RemoteServer.write(Activate, statement)).toThrow(
      '"Activate its own rule" needs parent-serialized (writers of the rows under one parent run one at a time), judged from a read before the write',
    )
  })
})

// What lets the update register: the row its rule read is locked until the write commits.
describe('an update its guard lets register on Postgres at read committed', () => {
  let client: PGlite
  beforeAll(async () => {
    client = await PGlite.create()
    await client.exec(`create table projects (id text primary key, open boolean not null);
      create table tasks (id text primary key, active boolean not null, project_id text not null);
      create role app;
      grant select, insert, update, delete on tasks to app;
      grant select on projects to app;`)
  }, 60_000)
  afterAll(() => client.close())
  // Filled anew: a row keeps the mark of its last lock.
  beforeEach(() =>
    client.exec(`delete from tasks; delete from projects;
      insert into projects values ('open', true), ('shut', false), ('other', true);
      insert into tasks values ('t1', false, 'open'), ('t2', false, 'shut');`),
  )

  /** What activating `task` is answered, and the projects locked by then in its transaction. */
  const activating = (task: string, as?: string) =>
    pgDrizzle({ client }).transaction(async tx => {
      if (as !== undefined) await tx.execute(`set local role ${as}`)
      const answer = await Effect.runPromise(
        RemoteServer.handlers(
          RemoteServer.make<Option.Option<{ readonly id: string }>, DrizzleDatabase>({
            entities: [],
            mutations: [
              RemoteServer.write(Activate, GuardServer.writer(Task, Policy, writer(pg.Task))),
            ],
          }),
          Option.some({ id: 'ada' }),
        )
          .FoldkitRemoteMutate({
            requestId: task,
            mutation: 'Activate',
            input: { id: task, active: true },
          })
          .pipe(
            Effect.result,
            Effect.map(Result.match({ onSuccess: () => 'landed', onFailure: error => error._tag })),
            Effect.provide(databaseLayer(tx)),
            Effect.provide(Logger.layer([])),
          ),
      )
      if (as !== undefined) return [answer]
      // A lock writes itself into the row: `xmax` is zero in one nobody locked, changed or deleted.
      const { rows } = await tx.execute<{ id: string }>(
        'select id from projects where xmax <> 0 order by id',
      )
      return [answer, ...rows.map(({ id }) => id)]
    })

  it('holds the project its rule read, and no other', async () => {
    expect(await activating('t1')).toEqual(['landed', 'open'])
  })

  it('is refused where the rule does not hold', async () => {
    expect(await activating('t2')).toEqual(['Forbidden'])
  })

  it('fails for a database user with no right to update the table the rule reads', async () => {
    expect(await activating('t1', 'app')).toEqual(['RemoteMutationError'])
    await client.exec('grant update on projects to app')
    expect(await activating('t1', 'app')).toEqual(['landed'])
  })
})

// A delete takes rows under their own Delete rule and clears links under their Update
// rule: such a rule that reads another row is held to the store as the row's own is.
describe('the rules of the rows a delete takes or unlinks', () => {
  const Base = {
    Board: Entity.define('Board', Schema.Struct({ id: Schema.String, open: Schema.Boolean })),
    Card: Entity.define('Card', Schema.Struct({ id: Schema.String })),
    Pin: Entity.define('Pin', Schema.Struct({ id: Schema.String })),
  }
  const Linked = Entity.relate(Base, {
    Card: { board: Relation.one(Base.Board, { onDelete: 'cascade', authorizedBy: 'child' }) },
    Pin: { board: Relation.one(Base.Board, { optional: true, onDelete: 'setNull' }) },
  })
  const B = Guards.declare(
    'Boards',
    User,
    guard => ({
      cardBoardOpen: guard.row(Linked.Card, () =>
        Expr.eq(Expr.path(Linked.Card.relations.board, Linked.Board.fields.open), true),
      ),
      pinBoardOpen: guard.row(Linked.Pin, () =>
        Expr.eq(Expr.path(Linked.Pin.relations.board, Linked.Board.fields.open), true),
      ),
    }),
    { key: user => user.id, unguarded: 'allow' },
  )
  const Board = Linked.Board.pipe(Guards.attach(B, { row: {} }))
  const Card = Linked.Card.pipe(Guards.attach(B, { row: { Delete: [B.cardBoardOpen] } }))
  const Pin = Linked.Pin.pipe(Guards.attach(B, { row: { Update: [B.pinBoardOpen] } }))
  const BoardPolicy = GuardPolicy.implement(B, {})
  const boards = pgTable('boards', {
    id: pgText('id').primaryKey(),
    open: pgBoolean('open').notNull(),
  })
  const cards = pgTable('cards', {
    id: pgText('id').primaryKey(),
    boardId: pgText('board_id').notNull(),
  })
  const pins = pgTable('pins', { id: pgText('id').primaryKey(), boardId: pgText('board_id') })
  const visible = GuardDrizzle.visible(BoardPolicy, [Board, Card, Pin])
  const Db = bind(
    { Board, Card, Pin },
    {
      Board: { table: boards, visible: visible.Board },
      Card: { table: cards, visible: visible.Card, relations: { board: { field: cards.boardId } } },
      Pin: { table: pins, visible: visible.Pin, relations: { board: { field: pins.boardId } } },
    },
  )
  const DropBoard = Mutation.write(
    'DropBoard',
    Write.delete(Entity.input(Board, Schema.Struct({ id: Schema.String })), { id: 'id' }),
  )
  const dropping = (options: { readonly isolation?: 'serializable' }) => () =>
    RemoteServer.write(
      DropBoard,
      GuardServer.writer(Board, BoardPolicy, writer(Db.Board, options), {
        children: [Card, Pin],
      }),
    )

  it('holds a taken row’s Delete rule to the store', () => {
    expect(dropping({})).toThrow(
      `"DropBoard guard "cardBoardOpen" (Card's Delete rule)" needs parent-serialized`,
    )
  })

  it('holds an unlinked row’s Update rule to the store', () => {
    expect(dropping({})).toThrow(
      `"DropBoard guard "pinBoardOpen" (Pin's Update rule)" needs parent-serialized`,
    )
  })

  it('registers both where the store serializes', () => {
    expect(dropping({ isolation: 'serializable' })).not.toThrow()
  })
})

describe('two requests racing against guards over each other’s rows, on SQLite', () => {
  const client = new DatabaseSync(':memory:')
  client.exec('create table projects (id text primary key, open integer not null)')
  client.exec(
    'create table tasks (id text primary key, active integer not null, project_id text not null)',
  )
  afterAll(() => client.close())

  // Made on first send, so a registration that refuses fails the test rather than the file.
  const handlers = () =>
    RemoteServer.handlers(
      RemoteServer.make<Option.Option<{ readonly id: string }>, DrizzleDatabase>({
        entities: [],
        mutations: [
          RemoteServer.write(Activate, GuardServer.writer(Task, Policy, writer(sqlite.Task))),
          RemoteServer.write(Close, GuardServer.writer(Project, Policy, writer(sqlite.Project))),
        ],
      }),
      Option.some({ id: 'ada' }),
    )
  const send = (requestId: string, mutation: string, input: unknown) =>
    Effect.runPromise(
      handlers()
        .FoldkitRemoteMutate({ requestId, mutation, input })
        .pipe(Effect.result, Effect.provide(databaseLayer(drizzle({ client })))),
    )
  const state = Schema.decodeUnknownSync(
    Schema.Struct({ open: Schema.Number, active: Schema.Number }),
  )

  it('lands exactly the write the guards allow: never a closed project with an active task', async () => {
    const outcomes: Array<string> = []
    for (let round = 0; round < 12; round++) {
      client.exec('delete from tasks')
      client.exec('delete from projects')
      client.exec("insert into projects values ('p1', 1)")
      client.exec("insert into tasks values ('t1', 0, 'p1')")
      const answers = await Promise.all([
        send(`a${round}`, 'Activate', { id: 't1', active: true }),
        send(`c${round}`, 'Close', { id: 'p1', open: false }),
      ])
      const landed = answers.map(
        Result.match({ onSuccess: () => 'landed', onFailure: error => error._tag }),
      )
      const left = state(
        client
          .prepare(
            'select p.open as open, t.active as active from projects p join tasks t on t.project_id = p.id',
          )
          .get(),
      )
      expect(left).toEqual({
        open: landed[1] === 'landed' ? 0 : 1,
        active: landed[0] === 'landed' ? 1 : 0,
      })
      outcomes.push(landed.join(' / '))
    }
    for (const outcome of outcomes) {
      expect(['landed / Forbidden', 'Forbidden / landed']).toContain(outcome)
    }
  })
})

describe('a post-update guard over another row (leaving)', () => {
  const client = new DatabaseSync(':memory:')
  client.exec('create table projects (id text primary key, open integer not null)')
  client.exec(
    'create table tasks (id text primary key, active integer not null, project_id text not null)',
  )
  afterAll(() => client.close())

  // Update is allowed if the row is inactive OR its project is open.
  // A task that starts inactive on a closed project passes the `before` check (Always),
  // so the `after` check (active = true -> needs project.open = true) MUST still be
  // enforced by the statement and refuse the update.
  const Base = {
    Project: Entity.define('Project', Schema.Struct({ id: Schema.String, open: Schema.Boolean })),
    Task: Entity.define('Task', Schema.Struct({ id: Schema.String, active: Schema.Boolean })),
  }
  const Linked = Entity.relate(Base, { Task: { project: Relation.one(Base.Project) } })
  const OrGuard = Guards.declare(
    'OrGuard',
    User,
    guard => ({
      inactiveOrOpen: guard.row(Linked.Task, () =>
        Expr.or(
          Expr.eq(Linked.Task.fields.active, false),
          Expr.eq(Expr.path(Linked.Task.relations.project, Linked.Project.fields.open), true),
        ),
      ),
    }),
    { key: user => user.id, unguarded: 'allow' },
  )
  const GuardedProject = Linked.Project.pipe(Guards.attach(OrGuard, { row: {} }))
  const GuardedTask = Linked.Task.pipe(
    Guards.attach(OrGuard, { row: { Update: [OrGuard.inactiveOrOpen] } }),
  )
  const OrPolicy = GuardPolicy.implement(OrGuard, {})
  const ActivateOr = Mutation.write(
    'Activate',
    Write.update(
      Entity.input(GuardedTask, Schema.Struct({ id: Schema.String, active: Schema.Boolean })),
      { id: 'id' },
    ),
  )
  const projects = sqliteTable('projects', {
    id: text('id').primaryKey(),
    open: integer('open', { mode: 'boolean' }).notNull(),
  })
  const tasks = sqliteTable('tasks', {
    id: text('id').primaryKey(),
    active: integer('active', { mode: 'boolean' }).notNull(),
    projectId: text('project_id').notNull(),
  })
  const visible = GuardDrizzle.visible(OrPolicy, [GuardedProject, GuardedTask])
  const db = bind(
    { Project: GuardedProject, Task: GuardedTask },
    {
      Project: { table: projects, visible: visible.Project },
      Task: {
        table: tasks,
        visible: visible.Task,
        relations: { project: { field: tasks.projectId } },
      },
    },
  )

  it('refuses an update that leaves a row violating a cross-row guard even when before satisfied it locally', async () => {
    client.exec("insert into projects values ('p1', 0)")
    client.exec("insert into tasks values ('t1', 0, 'p1')")
    const server = RemoteServer.handlers(
      RemoteServer.make<Option.Option<{ readonly id: string }>, DrizzleDatabase>({
        entities: [],
        mutations: [
          RemoteServer.write(
            ActivateOr,
            GuardServer.writer(GuardedTask, OrPolicy, writer(db.Task)),
          ),
        ],
      }),
      Option.some({ id: 'ada' }),
    )
    const answer = await Effect.runPromise(
      server
        .FoldkitRemoteMutate({
          requestId: 'r1',
          mutation: 'Activate',
          input: { id: 't1', active: true },
        })
        .pipe(Effect.result, Effect.provide(databaseLayer(drizzle({ client })))),
    )
    expect(Result.isFailure(answer)).toBe(true)
    if (Result.isFailure(answer)) expect(answer.failure._tag).toBe('Forbidden')
    const row = client.prepare("select active from tasks where id = 't1'").get() as {
      active: number
    }
    expect(row.active).toBe(0)
  })
})

describe('H1 & M1 (deep review 2): hidden link unlink bypass and read-ruled writer revision', () => {
  it('H1: refuses unlinking a hidden one-relation target when the post-update row rule reads that relation', async () => {
    const client = new DatabaseSync(':memory:')
    client.exec(
      'create table projects (id text primary key, owner_id text not null, open integer not null)',
    )
    client.exec('create table tasks (id text primary key, project_id text)')
    try {
      const Base = {
        Project: Entity.define(
          'Project',
          Schema.Struct({ id: Schema.String, ownerId: Schema.String, open: Schema.Boolean }),
        ),
        Task: Entity.define('Task', Schema.Struct({ id: Schema.String })),
      }
      const Linked = Entity.relate(Base, {
        Task: { project: Relation.one(Base.Project, { optional: true }) },
      })
      const H = Guards.declare(
        'HiddenLink',
        User,
        guard => ({
          ownProject: guard.row(Linked.Project, user =>
            Expr.eq(Linked.Project.fields.ownerId, user.id),
          ),
          projectOpen: guard.row(Linked.Task, () =>
            Expr.eq(Expr.path(Linked.Task.relations.project, Linked.Project.fields.open), true),
          ),
        }),
        { key: user => user.id, unguarded: 'allow' },
      )
      const GuardedProject = Linked.Project.pipe(
        Guards.attach(H, { row: { Read: [H.ownProject] } }),
      )
      const GuardedTask = Linked.Task.pipe(Guards.attach(H, { row: { Update: [H.projectOpen] } }))
      const HPolicy = GuardPolicy.implement(H, {})
      const Unlink = Mutation.write(
        'UnlinkTask',
        Write.update(
          Entity.input(
            GuardedTask,
            Schema.Struct({ id: Schema.String, projectId: Schema.NullOr(Schema.String) }),
            { projectId: Relation.input(Linked.Task.relations.project) },
          ),
          { id: 'id' },
        ),
      )
      const projects = sqliteTable('projects', {
        id: text('id').primaryKey(),
        ownerId: text('owner_id').notNull(),
        open: integer('open', { mode: 'boolean' }).notNull(),
      })
      const tasks = sqliteTable('tasks', {
        id: text('id').primaryKey(),
        projectId: text('project_id'),
      })
      const visible = GuardDrizzle.visible(HPolicy, [GuardedProject, GuardedTask])
      const db = bind(
        { Project: GuardedProject, Task: GuardedTask },
        {
          Project: { table: projects, visible: visible.Project },
          Task: {
            table: tasks,
            visible: visible.Task,
            relations: { project: { field: tasks.projectId } },
          },
        },
      )
      client.exec("insert into projects values ('p1', 'alice', 1)")
      client.exec("insert into tasks values ('t1', 'p1')")
      const server = RemoteServer.handlers(
        RemoteServer.make<Option.Option<{ readonly id: string }>, DrizzleDatabase>({
          entities: [],
          mutations: [
            RemoteServer.write(Unlink, GuardServer.writer(GuardedTask, HPolicy, writer(db.Task))),
          ],
        }),
        Option.some({ id: 'bob' }),
      )
      const answer = await Effect.runPromise(
        server
          .FoldkitRemoteMutate({
            requestId: 'r1',
            mutation: 'UnlinkTask',
            input: { id: 't1', projectId: null },
          })
          .pipe(Effect.result, Effect.provide(databaseLayer(drizzle({ client })))),
      )
      expect(Result.isFailure(answer)).toBe(true)
      if (Result.isFailure(answer)) expect(answer.failure._tag).toBe('Forbidden')
      const row = client.prepare("select project_id from tasks where id = 't1'").get() as {
        project_id: string | null
      }
      expect(row.project_id).toBe('p1')
    } finally {
      client.close()
    }
  })

  it('M1: GuardServer.check flags a writer carrying a revision field that has a Read rule', () => {
    const PostBase = Entity.define(
      'RevPost',
      Schema.Struct({ id: Schema.String, title: Schema.String, version: Schema.Int }),
    )
    const R = Guards.declare(
      'RevGuard',
      User,
      guard => ({
        isAdmin: guard.row(PostBase, user => Expr.eq(user.id, 'admin')),
      }),
      { key: user => user.id, unguarded: 'allow' },
    )
    const RevPost = PostBase.pipe(Guards.attach(R, { members: { version: { Read: [R.isAdmin] } } }))
    const RPolicy = GuardPolicy.implement(R, {})
    const Rename = Mutation.write(
      'RenameRevPost',
      Write.update(
        Entity.input(RevPost, Schema.Struct({ id: Schema.String, title: Schema.String })),
        { id: 'id' },
      ),
    )
    const posts = sqliteTable('rev_posts', {
      id: text('id').primaryKey(),
      title: text('title').notNull(),
      version: integer('version').notNull(),
    })
    const visible = GuardDrizzle.visible(RPolicy, [RevPost])
    const db = bind({ RevPost }, { RevPost: { table: posts, visible: visible.RevPost } })
    const server = RemoteServer.make<Option.Option<{ readonly id: string }>, DrizzleDatabase>({
      entities: [],
      mutations: [
        RemoteServer.write(
          Rename,
          GuardServer.writer(RevPost, RPolicy, writer(db.RevPost, { revision: 'version' }), {
            revision: 'version',
          }),
        ),
      ],
    })
    expect(() =>
      GuardServer.validate(RPolicy, {
        entities: [RevPost],
        domain: { registry: { declared: new Map(), queries: new Map() } },
        server,
      }),
    ).toThrow(/carries RevPost's revision version, which has a Read rule/)
  })
})
