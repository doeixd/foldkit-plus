// @vitest-environment node
/**
 * Which rows may be seen through a link: those whose own row the reader may
 * read, by a link the reader may read. A generated table holds every reader that
 * follows a link from the row it points at (a list, its pages, the one row of a
 * one-to-one, a count, an exists, a list through a table between) to that one
 * answer, worked out over the rows as plain values, on SQLite, Postgres and in memory.
 * `pnpm mutate packages/guard/test/throughLink.mutations.ts`.
 */
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { eq, sql, type SQL } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { boolean, pgTable, text as pgText, unique as pgUnique } from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
import { Effect, Fiber, Layer, Option, Schema, Stream } from 'effect'
import { Derived, Entity, Expr, Order, Query, Relation, Write } from 'foldkit-entity'
import {
  Mutation,
  Query as Listed,
  Remote,
  REMOTE_PROTOCOL_VERSION,
  type RemoteRpcClient,
} from 'foldkit-remote'
import {
  bind,
  databaseLayer,
  query,
  source,
  writer,
  type DrizzleDatabase,
  type OrderTerm,
} from 'foldkit-remote-drizzle'
import { postgres } from 'foldkit-remote-drizzle/pg'
import { RemoteServer } from 'foldkit-remote-server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'
import { startPglite } from '../../../test-support/pglite.mjs'

postgres()

const User = Schema.Struct({ id: Schema.String })
type Who = Option.Option<typeof User.Type>
const base = {
  User: Entity.define('User', User),
  Project: Entity.define('Project', Schema.Struct({ id: Schema.String, open: Schema.Boolean })),
  Note: Entity.define('Note', Schema.Struct({ id: Schema.String, open: Schema.Boolean })),
  Tag: Entity.define('Tag', Schema.Struct({ id: Schema.String, open: Schema.Boolean })),
  Tagging: Entity.define('Tagging', Schema.Struct({ id: Schema.String, open: Schema.Boolean })),
}
const E = Entity.relate(base, {
  Project: {
    notes: Relation.many(base.Note),
    first: Relation.one(base.Note, { optional: true }),
    tags: Relation.many(base.Tag),
  },
  Note: {
    project: Relation.one(base.Project, { optional: true }),
    author: Relation.one(base.User, { optional: true }),
  },
  Tagging: {
    project: Relation.one(base.Project, { optional: true }),
    tag: Relation.one(base.Tag, { optional: true }),
    author: Relation.one(base.User, { optional: true }),
  },
})
const G = Guards.declare(
  'ThroughLink',
  User,
  guard => ({
    boss: guard.principal(),
    hasNotes: guard.row(E.Project, () => Expr.exists(E.Note.relations.project)),
    tagOpen: guard.row(E.Tagging, () =>
      Expr.eq(Expr.path(E.Tagging.relations.tag, E.Tag.fields.open), true),
    ),
    openNote: guard.row(E.Note, () => Expr.eq(E.Note.fields.open, true)),
    ownNote: guard.row(E.Note, asker => Expr.eq(E.Note.relations.author, asker.id)),
    openTagging: guard.row(E.Tagging, () => Expr.eq(E.Tagging.fields.open, true)),
    ownTagging: guard.row(E.Tagging, asker => Expr.eq(E.Tagging.relations.author, asker.id)),
  }),
  { key: user => user.id, unguarded: 'allow' },
)
const Policy = GuardPolicy.implement(G, {
  boss: user => Option.exists(user, ({ id }) => id === 'boss'),
})
const Counted = E.Project.pipe(
  Entity.derived({
    noteCount: Derived.count(E.Note.relations.project),
    myNote: Derived.exists(E.Note.relations.project, { viewer: E.Note.relations.author }),
  }),
)
const PlainProject = Counted.pipe(Guards.attach(G, { row: { Read: [Guards.anyone] } }))

const rows = [
  { id: 'n1', open: true, project: 'p1', author: 'bob' },
  { id: 'n2', open: false, project: 'p1', author: 'ann' },
  { id: 'n3', open: true, project: 'p1', author: 'ann' },
  { id: 'n4', open: true, project: 'p1', author: 'ann' },
  { id: 'n5', open: true, project: 'p1', author: 'bob' },
  { id: 'n6', open: true, project: 'p2', author: 'bob' },
  { id: 'n7', open: true, project: null, author: 'ann' },
  { id: 'n8', open: true, project: 'p1', author: null },
] as const
type Row = (typeof rows)[number]

// One tagging for each note, with its values: what holds of a note holds of the tag of its number.
const lite = {
  users: sqliteTable('users', { id: text('id').primaryKey() }),
  projects: sqliteTable('projects', {
    id: text('id').primaryKey(),
    open: integer('open', { mode: 'boolean' }).notNull(),
  }),
  notes: sqliteTable('notes', {
    id: text('id').primaryKey(),
    open: integer('open', { mode: 'boolean' }).notNull(),
    project: text('project'),
    author: text('author'),
  }),
  tags: sqliteTable('tags', {
    id: text('id').primaryKey(),
    open: integer('open', { mode: 'boolean' }).notNull(),
  }),
  taggings: sqliteTable(
    'taggings',
    {
      id: text('id').primaryKey(),
      open: integer('open', { mode: 'boolean' }).notNull(),
      project: text('project'),
      tag: text('tag'),
      author: text('author'),
    },
    table => [unique().on(table.project, table.tag)],
  ),
}
const pg = {
  users: pgTable('users', { id: pgText('id').primaryKey() }),
  projects: pgTable('projects', { id: pgText('id').primaryKey(), open: boolean('open').notNull() }),
  notes: pgTable('notes', {
    id: pgText('id').primaryKey(),
    open: boolean('open').notNull(),
    project: pgText('project'),
    author: pgText('author'),
  }),
  tags: pgTable('tags', { id: pgText('id').primaryKey(), open: boolean('open').notNull() }),
  taggings: pgTable(
    'taggings',
    {
      id: pgText('id').primaryKey(),
      open: boolean('open').notNull(),
      project: pgText('project'),
      tag: pgText('tag'),
      author: pgText('author'),
    },
    table => [pgUnique().on(table.project, table.tag)],
  ),
}
type Tables = typeof lite | typeof pg
const quoted = (value: string | null) => (value === null ? 'null' : `'${value}'`)
const SEED = [
  `create table users (id text primary key);
  create table projects (id text primary key, open boolean not null);
  create table notes (id text primary key, open boolean not null, project text, author text);
  create index notes_project on notes (project);
  create table tags (id text primary key, open boolean not null);
  create table taggings (id text primary key, open boolean not null, project text, tag text, author text);
  create index taggings_project on taggings (project);
  insert into users values ('ann'), ('bob'), ('boss');
  insert into projects values ('p1', true), ('p2', false);
  insert into taggings values ('t9', true, 'p1', null, 'ann');`,
  ...rows.map(
    ({ id, open, project, author }) => `
  insert into notes values ('${id}', ${open}, ${quoted(project)}, ${quoted(author)});
  insert into tags values ('${id}', ${open});
  insert into taggings values ('${id}', ${open}, ${quoted(project)}, '${id}', ${quoted(author)});`,
  ),
].join('')
const open = () => {
  const client = new DatabaseSync(':memory:')
  client.exec(SEED)
  return client
}
const client = open()
const pglite = startPglite(PGlite)
beforeAll(() => pglite.exec(SEED))
afterAll(() => {
  client.close()
  return pglite.close()
})

/** The rows in a database: its tables, and the layer that reads it. */
interface Store {
  readonly tables: Tables
  readonly database: Layer.Layer<DrizzleDatabase>
}
const SQLite: Store = { tables: lite, database: databaseLayer(drizzle({ client })) }
const Postgres: Store = { tables: pg, database: databaseLayer(drizzlePg({ client: pglite })) }
const stores = [
  ['SQLite', SQLite],
  ['Postgres', Postgres],
] as const

type Rule = 'none' | 'own' | 'boss' | 'open'
const holds: Readonly<Record<Rule, (row: Row, who: string) => boolean>> = {
  none: () => true,
  own: (row, who) => row.author === who,
  boss: (_, who) => who === 'boss',
  open: row => row.open,
}

/** The rules of a case: of a row, of the link it points here by, and of its other link (an author, a tag). */
interface Rules {
  readonly row: Rule
  readonly link: Rule
  readonly other: Rule
}
const guardedBy = ({ row: rowRule, link: linkRule, other: otherRule }: Rules) => {
  const note = { none: Guards.anyone, own: G.ownNote, boss: G.boss, open: G.openNote }
  const tagging = { none: Guards.anyone, own: G.ownTagging, boss: G.boss, open: G.openTagging }
  const Note = E.Note.pipe(
    Guards.attach(G, {
      row: { Read: [note[rowRule]] },
      relations: {
        ...(linkRule === 'none' ? {} : { project: { Read: [note[linkRule]] } }),
        ...(otherRule === 'none' ? {} : { author: { Read: [note[otherRule]] } }),
      },
    }),
  )
  const Tagging = E.Tagging.pipe(
    Guards.attach(G, {
      row: { Read: [tagging[rowRule]] },
      relations: {
        ...(linkRule === 'none' ? {} : { project: { Read: [tagging[linkRule]] } }),
        ...(otherRule === 'none' ? {} : { tag: { Read: [tagging[otherRule]] } }),
      },
    }),
  )
  return { Note, Tagging }
}
type Handlers = (who: string) => RemoteRpcClient<DrizzleDatabase>
const viewer = Option.map(({ id }: typeof User.Type) => ({ entity: 'User', id }))

const PlainNote = E.Note.pipe(Guards.attach(G, { row: { Read: [Guards.anyone] } }))
const PlainTagging = E.Tagging.pipe(Guards.attach(G, { row: { Read: [Guards.anyone] } }))
type SourceOptions = NonNullable<Parameters<typeof source<Who>>[1]>
interface Serving {
  readonly Note?: typeof PlainNote | undefined
  readonly Tagging?: typeof PlainTagging | undefined
  readonly Project?: typeof PlainProject | undefined
  /** What the lists of a Project are filtered and ordered by. */
  readonly notes?: { readonly where?: SQL; readonly orderBy?: ReadonlyArray<OrderTerm> }
  readonly discloses?: SourceOptions['discloses']
}

const serving = (
  { users, projects, notes, tags, taggings }: Tables,
  {
    Note = PlainNote,
    Tagging = PlainTagging,
    Project = PlainProject,
    notes: listed = {},
    discloses,
  }: Serving,
) => {
  const visible = GuardDrizzle.visible(Policy, [Note, Tagging, Project])
  const Db = bind(
    { User: E.User, Project, Note, Tag: E.Tag, Tagging },
    {
      User: { table: users },
      Project: {
        table: projects,
        visible: visible.Project,
        relations: {
          notes: { foreignKey: notes.project, ...listed },
          first: { foreignKey: notes.project, assumeUnique: true },
          tags: {
            through: taggings,
            localColumn: taggings.project,
            foreignColumn: taggings.tag,
          },
        },
      },
      Note: {
        table: notes,
        visible: visible.Note,
        relations: { project: { field: notes.project }, author: { field: notes.author } },
      },
      Tag: { table: tags },
      Tagging: {
        table: taggings,
        visible: visible.Tagging,
        relations: {
          project: { field: taggings.project },
          tag: { field: taggings.tag },
          author: { field: taggings.author },
        },
      },
    },
  )
  const make = (
    more: Pick<
      Parameters<typeof RemoteServer.make<Who, DrizzleDatabase>>[0],
      'queries' | 'mutations'
    > = {},
  ) =>
    RemoteServer.make<Who, DrizzleDatabase>({
      viewer,
      entities: [
        source<Who>(Db.User),
        source<Who>(Db.Project, {
          filter: GuardServer.filter(Project, Policy),
          ...(discloses === undefined ? {} : { discloses }),
        }),
        source<Who>(Db.Note, { filter: GuardServer.filter(Note, Policy) }),
        source<Who>(Db.Tag),
        source<Who>(Db.Tagging, { filter: GuardServer.filter(Tagging, Policy) }),
      ],
      ...more,
    })
  return { Db, make }
}
const as = (server: ReturnType<ReturnType<typeof serving>['make']>, who: string) =>
  RemoteServer.handlers(server, Option.some({ id: who }))

const drizzled =
  ({ tables }: Store) =>
  (rules: Rules): Handlers => {
    const server = serving(tables, guardedBy(rules)).make()
    return who => as(server, who)
  }

/** The same rows held in memory, with the lists and counts of all of them written in. */
const held = (rules: Rules): Handlers => {
  const { Note, Tagging } = guardedBy(rules)
  const domain = Remote.define({ entities: [E.User, PlainProject, Note, E.Tag, Tagging] })
  const ref = (entity: string, id: string | null) => (id === null ? null : `${entity}:${id}`)
  const of = (project: string) => rows.filter(row => row.project === project)
  const { server } = RemoteServer.memory<Who>({
    domain,
    viewer,
    rows: {
      User: [{ id: 'ann' }, { id: 'bob' }, { id: 'boss' }],
      Project: ['p1', 'p2'].map(id => ({
        id,
        open: id === 'p1',
        notes: of(id).map(note => `Note:${note.id}`),
        first: `Note:${of(id)[0]!.id}`,
        tags: of(id).map(note => `Tag:${note.id}`),
        noteCount: of(id).length,
        myNote: 'n1',
      })),
      Note: rows.map(({ project, author, ...note }) => ({
        ...note,
        project: ref('Project', project),
        author: ref('User', author),
      })),
      Tag: rows.map(({ id, open }) => ({ id, open })),
      Tagging: rows.map(({ project, author, ...note }) => ({
        ...note,
        project: ref('Project', project),
        tag: `Tag:${note.id}`,
        author: ref('User', author),
      })),
    },
    ...GuardServer.memory(Policy, [Note, Tagging, PlainProject]),
  })
  return who => RemoteServer.handlers(server, Option.some({ id: who }))
}
const servers = {
  SQLite: [drizzled(SQLite), SQLite.database],
  Postgres: [drizzled(Postgres), Postgres.database],
  // It reads no database: its handlers have the type of those that do.
  memory: [held, SQLite.database],
} as const

const rulesOf = ['none', 'own', 'boss', 'open'] as const
const cases = (['SQLite', 'Postgres', 'memory'] as const).flatMap(server =>
  rulesOf.flatMap(row =>
    rulesOf.flatMap(link =>
      (['none', 'own', 'open'] as const).flatMap(other =>
        ['ann', 'boss'].map(who => ({ server, row, link, other, who })),
      ),
    ),
  ),
)

type Window = Readonly<{ first?: number; last?: number; after?: string; before?: string }>
/** What `handlers` answer of `field` of the project p1. */
const reading =
  (handlers: RemoteRpcClient<DrizzleDatabase>, database: Layer.Layer<DrizzleDatabase>) =>
  (field: string, window?: Window) =>
    Effect.runPromise(
      handlers
        .FoldkitRemoteRead({
          version: REMOTE_PROTOCOL_VERSION,
          requests: [
            {
              entity: 'Project',
              id: 'p1',
              fields: [field],
              ...(window === undefined ? {} : { windows: { [field]: window } }),
            },
          ],
        })
        .pipe(
          Effect.map(answer => answer.entities[0]?.values[field]),
          Effect.catch(error => Effect.succeed(String(error))),
          Effect.provide(database),
        ),
    )

describe('the rows seen through a link', () => {
  it.each(cases)(
    'in $server, row rule $row, link rule $link, other link $other, read by $who',
    async ({ server, who, ...rules }) => {
      const [handlers, database] = servers[server]
      const read = reading(handlers(rules)(who), database)
      const seen = rows.filter(
        row => row.project === 'p1' && holds[rules.row](row, who) && holds[rules.link](row, who),
      )
      const other = seen.filter(row => holds[rules.other](row, who))
      const refs = seen.map(({ id }) => `Note:${id}`)
      const [first, last] = [refs[0], refs.at(-1)]
      expect({
        notes: await read('notes'),
        first: await read('first'),
        forward: await read('notes', { first: 1 }),
        backward: await read('notes', { last: 1 }),
        after: first === undefined ? undefined : await read('notes', { first: 1, after: first }),
        before: last === undefined ? undefined : await read('notes', { last: 1, before: last }),
        count: await read('noteCount'),
        exists: await read('myNote'),
        tags: await read('tags'),
        tagPage: await read('tags', { first: 1 }),
      }).toEqual({
        notes: refs,
        // Memory holds the one row it was given, and looks for no other.
        first: server === 'memory' && first !== 'Note:n1' ? null : (first ?? null),
        forward: { refs: refs.slice(0, 1), hasNext: refs.length > 1, hasPrevious: false },
        backward: { refs: refs.slice(-1), hasNext: false, hasPrevious: refs.length > 1 },
        after:
          first === undefined
            ? undefined
            : { refs: refs.slice(1, 2), hasNext: refs.length > 2, hasPrevious: true },
        before:
          last === undefined
            ? undefined
            : { refs: refs.slice(-2, -1), hasNext: true, hasPrevious: refs.length > 2 },
        count: refs.length,
        exists: other.find(({ author }) => author === who)?.id ?? null,
        tags: other.map(({ id }) => `Tag:${id}`),
        tagPage: {
          refs: other.slice(0, 1).map(({ id }) => `Tag:${id}`),
          hasNext: other.length > 1,
          hasPrevious: false,
        },
      })
      // A cursor naming a row not seen here answers as one naming a row that never was.
      for (const { id } of rows.filter(row => !seen.includes(row))) {
        const after = await read('notes', { first: 1, after: `Note:${id}` })
        expect(after).toEqual(await read('notes', { first: 1, after: 'Note:n0' }))
      }
    },
  )
})

const byProject = (rule: typeof G.boss | typeof G.ownNote) =>
  E.Note.pipe(
    Guards.attach(G, {
      row: { Read: [Guards.anyone] },
      relations: { project: { Read: [rule] } },
    }),
  )

describe.each(stores)('a row between, on %s', (_, { tables, database }) => {
  it('is held to a rule of its own that goes on to another row', async () => {
    const { make } = serving(tables, {
      Tagging: E.Tagging.pipe(Guards.attach(G, { row: { Read: [G.tagOpen] } })),
    })
    // n2's tag is not open, and t9 joins no tag.
    expect(await reading(as(make(), 'ann'), database)('tags')).toEqual(
      ['n1', 'n3', 'n4', 'n5', 'n8'].map(id => `Tag:${id}`),
    )
  })

  it('is told of where the source discloses both its links, and not by one of them', async () => {
    const Tagging = E.Tagging.pipe(Guards.attach(G, { row: { Read: [G.boss] } }))
    const { project, tag } = E.Tagging.relations
    const tagsWith = (discloses: SourceOptions['discloses']) =>
      reading(as(serving(tables, { Tagging, discloses }).make(), 'ann'), database)('tags')
    expect(await tagsWith([project])).toEqual([])
    expect(await tagsWith([tag])).toEqual([])
    expect(await tagsWith([project, tag])).toHaveLength(6)
    expect(await tagsWith([tables.taggings.project, tables.taggings.tag])).toHaveLength(6)
  })
})

describe.each(stores)(
  'a link found by a member its reader may not read, on %s',
  (_, { tables, database }) => {
    it('is told where the source discloses it, of the rows the reader may read', async () => {
      const Note = E.Note.pipe(
        Guards.attach(G, {
          row: { Read: [G.openNote] },
          relations: { project: { Read: [G.boss] } },
        }),
      )
      const read = (discloses?: SourceOptions['discloses']) =>
        reading(as(serving(tables, { Note, discloses }).make(), 'ann'), database)('notes')
      expect(await read()).toEqual([])
      const told = ['n1', 'n3', 'n4', 'n5', 'n8'].map(id => `Note:${id}`)
      expect(await read([E.Note.relations.project])).toEqual(told)
      expect(await read([tables.notes.project])).toEqual(told)
    })

    it('refuses a source that discloses what no list of it is found or ordered by', () => {
      expect(() => serving(tables, { discloses: [E.Note.fields.open] }).make()).toThrow(
        'discloses Note.open, which no relation of it is ordered by or found by',
      )
    })

    it('is no longer told by a Read entry of the list itself', async () => {
      const Project = Counted.pipe(
        Guards.attach(G, {
          row: { Read: [Guards.anyone] },
          members: { noteCount: { Read: [Guards.anyone] } },
          relations: { notes: { Read: [Guards.anyone] } },
        }),
      )
      const read = reading(
        as(serving(tables, { Note: byProject(G.boss), Project }).make(), 'ann'),
        database,
      )
      expect([await read('notes'), await read('noteCount')]).toEqual([[], 0])
    })

    it('is held to the rule of what the list is filtered by', async () => {
      const Note = E.Note.pipe(
        Guards.attach(G, {
          row: { Read: [Guards.anyone] },
          members: { open: { Read: [G.ownNote] } },
        }),
      )
      const listed = { where: eq(tables.notes.open, true) }
      const read = (discloses?: SourceOptions['discloses']) => {
        const answer = reading(
          as(serving(tables, { Note, notes: listed, discloses }).make(), 'ann'),
          database,
        )
        return Promise.all([answer('notes'), answer('noteCount')])
      }
      const own = ['Note:n3', 'Note:n4']
      // The count is of every note, whatever the list is filtered by.
      expect(await read()).toEqual([own, 6])
      const [all] = await read([E.Note.fields.open])
      expect(all).toHaveLength(5)
    })

    it('is refused by name where its filter reads a row the list does not hold', async () => {
      const Project = Counted.pipe(
        Guards.attach(G, {
          row: { Read: [Guards.anyone] },
          members: { open: { Read: [G.boss] } },
        }),
      )
      const listed = {
        where: sql`exists (select 1 from ${tables.tags} where ${eq(tables.tags.id, tables.notes.id)} and ${eq(tables.projects.open, true)})`,
      }
      const answers = (who: string) =>
        Effect.runPromise(
          Effect.flip(
            serving(tables, { Project, notes: listed })
              .make()
              .entities.get('Project')!
              .read({ ids: ['p1'], fields: ['notes'], principal: Option.some({ id: who }) }),
          ).pipe(Effect.provide(database)),
        )
      expect((await answers('ann')).message).toContain(
        'Project\'s notes is filtered by what "projects" holds, and Project\'s Read rules cannot be asked of it there',
      )
    })
  },
)

describe.each(stores)('a query that follows a link, on %s', (_, { tables, database }) => {
  const run = (Note: typeof PlainNote, who: string, asked: 'having' | 'lacking' | 'inOpen') => {
    const bodies = {
      having: Listed.define('Having', {}, () =>
        Query.from(E.Project).pipe(
          Query.where(Expr.exists(E.Note.relations.project)),
          Query.orderBy(Order.asc(E.Project.fields.id)),
        ),
      ),
      lacking: Listed.define('Lacking', {}, () =>
        Query.from(E.Project).pipe(
          Query.where(Expr.not(Expr.exists(E.Note.relations.project))),
          Query.orderBy(Order.asc(E.Project.fields.id)),
        ),
      ),
      inOpen: Listed.define('InOpen', {}, () =>
        Query.from(E.Note).pipe(
          Query.where(Expr.eq(Expr.path(E.Note.relations.project, E.Project.fields.open), true)),
          Query.orderBy(Order.asc(E.Note.fields.id)),
        ),
      ),
    }
    const { Db, make } = serving(tables, { Note })
    const { project } = E.Note.relations
    const answer = (discloses: ReadonlyArray<typeof project>) =>
      Effect.runPromise(
        as(
          make({
            queries: [
              query<Who, {}>(bodies[asked], {
                entity: asked === 'inOpen' ? Db.Note : Db.Project,
                discloses,
              }),
            ],
          }),
          who,
        )
          .FoldkitRemoteQuery({
            query: bodies[asked].name,
            input: {},
            window: { first: 9 },
            select: undefined,
          })
          .pipe(
            Effect.map(page => page.edges.map(({ id }) => id)),
            Effect.provide(database),
          ),
      )
    return Promise.all([answer([]), answer([project])])
  }
  const all = ['n1', 'n2', 'n3', 'n4', 'n5', 'n8']
  it.each([
    ['having', G.boss, 'boss', ['p1', 'p2'], ['p1', 'p2']],
    ['having', G.boss, 'ann', [], ['p1', 'p2']],
    ['having', G.ownNote, 'ann', ['p1'], ['p1', 'p2']],
    ['lacking', G.boss, 'ann', ['p1', 'p2'], []],
    ['lacking', G.ownNote, 'ann', ['p2'], []],
    ['inOpen', G.boss, 'boss', all, all],
    ['inOpen', G.boss, 'ann', [], all],
    ['inOpen', G.ownNote, 'ann', ['n2', 'n3', 'n4'], all],
  ] as const)('%s, by a link %s, read by %s', async (asked, rule, who, held, disclosed) => {
    expect(await run(byProject(rule), who, asked)).toEqual([held, disclosed])
  })
})

it.each(stores)(
  'a rule that follows a hidden link is the server’s to judge, not its reader’s, on %s',
  async (_, { tables, database }) => {
    const Project = Counted.pipe(Guards.attach(G, { row: { Read: [G.hasNotes] } }))
    const read = reading(
      as(serving(tables, { Note: byProject(G.boss), Project }).make(), 'ann'),
      database,
    )
    expect([await read('id'), await read('noteCount')]).toEqual(['p1', 0])
  },
)

describe('what is sent of a list after a change', () => {
  const fields = ['notes', 'noteCount', 'myNote']
  const own = {
    notes: ['Note:n0', 'Note:n2', 'Note:n3', 'Note:n4'],
    noteCount: 4,
    myNote: 'n0',
  }
  const Add = Mutation.write(
    'AddNote',
    Write.insert(
      Entity.input(
        E.Note,
        Schema.Struct({
          id: Schema.String,
          open: Schema.Boolean,
          project: Schema.String,
          author: Schema.String,
        }),
        {
          project: Relation.input(E.Note.relations.project),
          author: Relation.input(E.Note.relations.author),
        },
      ),
      { id: 'id' },
    ),
  )
  const added = { id: 'n0', open: true, project: 'p1', author: 'ann' }

  it('is each subscriber’s own, live', async () => {
    const server = serving(lite, { Note: byProject(G.ownNote) }).make()
    const database = open()
    const events = await Effect.runPromise(
      Effect.gen(function* () {
        const hub = yield* RemoteServer.liveHub([...server.entities.values()])
        // Each stream opens with the project as it is; what comes after is the change.
        const subscribe = (who: string) =>
          RemoteServer.handlers(server, Option.some({ id: who }), { live: hub })
            .FoldkitRemoteLive({
              version: REMOTE_PROTOCOL_VERSION,
              requirements: [{ entity: 'Project', id: 'p1', fields }],
              after: 0,
            })
            .pipe(Stream.drop(1), Stream.take(1), Stream.runCollect, Effect.forkChild)
        const mine = yield* subscribe('ann')
        const others = yield* subscribe('boss')
        for (let i = 0; i < 5; i++) yield* Effect.yieldNow
        database.exec("insert into notes values ('n0', 1, 'p1', 'ann')")
        yield* hub.changed({ entity: 'Project', id: 'p1' }, fields)
        const heard = [...(yield* Fiber.join(mine))]
        // Its author's own note says nothing to another, and neither does that it came.
        expect(others.pollUnsafe()).toBeUndefined()
        yield* Fiber.interrupt(others)
        return heard
      }).pipe(Effect.provide(databaseLayer(drizzle({ client: database })))),
    )
    expect(events).toMatchObject([{ id: 'p1', values: own }])
  })

  it('is the writer’s own, in the answer of a write', async () => {
    const Note = E.Note.pipe(
      Guards.attach(G, {
        row: { Read: [Guards.anyone], Create: [Guards.anyone] },
        relations: { project: { Read: [G.ownNote] } },
      }),
    )
    const { Db, make } = serving(lite, { Note })
    const server = make({
      mutations: [RemoteServer.write(Add, GuardServer.writer(Note, Policy, writer(Db.Note)))],
    })
    const answer = await Effect.runPromise(
      as(server, 'ann')
        .FoldkitRemoteMutate({
          requestId: 'r',
          mutation: 'AddNote',
          input: added,
          shown: [{ entity: 'Project', fields }],
        })
        .pipe(Effect.provide(databaseLayer(drizzle({ client: open() })))),
    )
    expect(answer.read?.result.entities).toEqual([{ entity: 'Project', id: 'p1', values: own }])
  })
})

describe('what the rules cost', () => {
  /** The statements a read of a list, its count and the tags sends, and how SQLite plans each. */
  const sent = async (given: Serving) => {
    const statements: Array<string> = []
    const logger = { logQuery: (statement: string) => void statements.push(statement) }
    const read = reading(
      as(serving(lite, given).make(), 'ann'),
      databaseLayer(drizzle({ client, logger })),
    )
    for (const field of ['notes', 'noteCount', 'tags']) await read(field)
    const plans = statements.map(statement =>
      client
        .prepare(`explain query plan ${statement}`)
        .all()
        .map(({ detail }) => detail),
    )
    return { statements, plans }
  }

  it('is no SQL where no rule decides, and no other search where one does', async () => {
    const plain = await sent({})
    const undecided = E.Note.pipe(
      Guards.attach(G, {
        row: { Read: [Guards.anyone] },
        relations: { project: { Read: [Guards.anyone] } },
      }),
    )
    expect(await sent({ Note: undecided })).toEqual(plain)
    const Tagging = E.Tagging.pipe(Guards.attach(G, { row: { Read: [G.ownTagging] } }))
    const ruled = await sent({ Note: byProject(G.ownNote), Tagging })
    expect(ruled.statements).not.toEqual(plain.statements)
    // A count reads each row it finds, where the index alone answered it.
    const searches = (plans: typeof plain.plans) =>
      plans.map(plan => plan.map(step => String(step).replace('COVERING ', '')))
    expect(searches(ruled.plans)).toEqual(searches(plain.plans))
    expect(plain.plans.flat().join('\n')).toContain('SEARCH notes USING')
  })
})
