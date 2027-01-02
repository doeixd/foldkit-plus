// @vitest-environment node
/**
 * A link hidden on the row that holds it is told by the row it points at: by a
 * list of who points there, a count of them, or whether the reader's own does.
 * `GuardServer.validate` asks for a decision on each of those.
 */
import { eq, ne } from 'drizzle-orm'
import { sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema } from 'effect'
import { Derived, Entity, Expr, Relation } from 'foldkit-entity'
import { Remote } from 'foldkit-remote'
import { bind, source, type DrizzleDatabase } from 'foldkit-remote-drizzle'
import { RemoteServer, type EntitySource } from 'foldkit-remote-server'
import { describe, expect, it } from 'vitest'
import { GuardDrizzle } from '../src/drizzle.js'
import { Guards } from '../src/index.js'
import { GuardPolicy } from '../src/policy.js'
import { GuardServer } from '../src/server.js'

const User = Schema.Struct({ id: Schema.String })
type Who = Option.Option<typeof User.Type>
const base = {
  User: Entity.define('User', User),
  Project: Entity.define('Project', Schema.Struct({ id: Schema.String })),
  Note: Entity.define(
    'Note',
    Schema.Struct({
      id: Schema.String,
      code: Schema.String,
      state: Schema.String,
      projectId: Schema.String,
    }),
  ),
  Tag: Entity.define('Tag', Schema.Struct({ id: Schema.String })),
  Tagging: Entity.define('Tagging', Schema.Struct({ id: Schema.String })),
}
const E = Entity.relate(base, {
  Project: {
    notes: Relation.many(base.Note),
    tags: Relation.many(base.Tag),
  },
  Note: { project: Relation.one(base.Project), author: Relation.one(base.User) },
  Tagging: { project: Relation.one(base.Project), tag: Relation.one(base.Tag) },
})
const G = Guards.declare(
  'Through',
  User,
  guard => ({
    boss: guard.principal(),
    hasNotes: guard.row(E.Project, () => Expr.exists(E.Note.relations.project)),
    inProject: guard.row(E.Note, () =>
      Expr.eq(Expr.path(E.Note.relations.project, E.Project.fields.id), 'p1'),
    ),
  }),
  { key: user => user.id, unguarded: 'allow' },
)
const Policy = GuardPolicy.implement(G, {
  boss: user => Option.exists(user, ({ id }) => id === 'boss'),
})
const hidden = { Read: [G.boss] }
const Counted = E.Project.pipe(
  Entity.derived({
    noteCount: Derived.count(E.Note.relations.project),
    myNote: Derived.exists(E.Note.relations.project, { viewer: E.Note.relations.author }),
    coded: Derived.make(Schema.Number),
  }),
)
type Through = Parameters<typeof RemoteServer.entity<Who>>[1]['through']
const everyRow = { row: { Read: [Guards.anyone] } }

const users = sqliteTable('users', { id: text('id').primaryKey() })
const projects = sqliteTable('projects', { id: text('id').primaryKey() })
const notes = sqliteTable('notes', {
  id: text('id').primaryKey(),
  code: text('code').notNull(),
  state: text('state').notNull(),
  projectId: text('project_id').notNull(),
  authorId: text('author_id').notNull(),
})
const tags = sqliteTable('tags', { id: text('id').primaryKey() })
const taggings = sqliteTable(
  'taggings',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').notNull(),
    tagId: text('tag_id').notNull(),
  },
  table => [unique().on(table.projectId, table.tagId)],
)

const PlainNote = E.Note.pipe(Guards.attach(G, everyRow))
const PlainTagging = E.Tagging.pipe(Guards.attach(G, everyRow))
const PlainProject = Counted.pipe(Guards.attach(G, everyRow))
type Guarded = {
  readonly Note?: typeof PlainNote
  readonly Tagging?: typeof PlainTagging
  readonly Project?: typeof PlainProject
}
const validating = ({
  Note = PlainNote,
  Tagging = PlainTagging,
  Project = PlainProject,
}: Guarded) => {
  const visible = GuardDrizzle.visible(Policy, [Note, Tagging, Project])
  const Db = bind(
    { User: E.User, Project, Note, Tag: E.Tag, Tagging },
    {
      User: { table: users },
      Project: {
        table: projects,
        visible: visible.Project,
        relations: {
          notes: { foreignKey: notes.projectId, where: ne(notes.state, 'draft') },
          tags: {
            through: taggings,
            localColumn: taggings.projectId,
            foreignColumn: taggings.tagId,
          },
        },
        derived: { coded: { relation: 'notes', where: eq(notes.code, 'c1') } },
      },
      Note: {
        table: notes,
        visible: visible.Note,
        relations: { project: { field: notes.projectId }, author: { field: notes.authorId } },
      },
      Tag: { table: tags },
      Tagging: {
        table: taggings,
        visible: visible.Tagging,
        relations: { project: { field: taggings.projectId }, tag: { field: taggings.tagId } },
      },
    },
  )
  const server = RemoteServer.make<Who, DrizzleDatabase>({
    viewer: Option.map(({ id }) => ({ entity: 'User', id })),
    entities: [
      source<Who>(Db.User),
      source<Who>(Db.Project, { filter: GuardServer.filter(Project, Policy) }),
      source<Who>(Db.Note, { filter: GuardServer.filter(Note, Policy) }),
      source<Who>(Db.Tag),
      source<Who>(Db.Tagging, { filter: GuardServer.filter(Tagging, Policy) }),
    ],
  })
  return () =>
    GuardServer.validate(Policy, {
      entities: [Project, Note, Tagging],
      domain: Remote.define({ entities: [E.User, Project, Note, E.Tag, Tagging] }),
      server,
    })
}
/** The members of Project a refusal names, each with what it is answered from. */
const named = (run: () => void) => {
  try {
    run()
    return []
  } catch (error) {
    return [
      ...String(error).matchAll(/Project's (\w+) tells .*?\(it is answered from ([^)]*)\)/g),
    ].map(([, member, from]) => `${member} from ${from}`)
  }
}

describe('GuardServer.validate, of what a hidden link is told by', () => {
  it('asks nothing where no link has a Read rule', () => {
    expect(validating({})).not.toThrow()
  })

  it('names the list, the count and the exists over a link with one', () => {
    const run = validating({
      Note: E.Note.pipe(Guards.attach(G, { ...everyRow, relations: { project: hidden } })),
    })
    expect(named(run).sort()).toEqual([
      "coded from Note's projectId and Note's project",
      "myNote from Note's projectId and Note's project",
      "noteCount from Note's projectId and Note's project",
      "notes from Note's projectId and Note's project",
    ])
    expect(run).toThrow('give it a Read rule, or Read: [Guards.anyone] where everybody may')
  })

  it.each([
    [
      'the reader an exists asks of',
      { Note: E.Note.pipe(Guards.attach(G, { ...everyRow, relations: { author: hidden } })) },
      ["myNote from Note's author"],
    ],
    [
      'a field a list is filtered by, as every count of it is',
      { Note: E.Note.pipe(Guards.attach(G, { ...everyRow, members: { state: hidden } })) },
      ["notes from Note's state", "coded from Note's state"],
    ],
    [
      'a field one count is filtered by',
      { Note: E.Note.pipe(Guards.attach(G, { ...everyRow, members: { code: hidden } })) },
      ["coded from Note's code"],
    ],
    [
      'a link of the table between two Entities',
      { Tagging: E.Tagging.pipe(Guards.attach(G, { ...everyRow, relations: { tag: hidden } })) },
      ["tags from Tagging's tag"],
    ],
  ])('names what is answered from %s', (_, guarded, members) => {
    expect(named(validating(guarded))).toEqual(members)
  })

  it('takes a Read entry of the member’s own, for some or for anyone, as the decision', () => {
    const Note = E.Note.pipe(Guards.attach(G, { ...everyRow, relations: { project: hidden } }))
    const Project = Counted.pipe(
      Guards.attach(G, {
        ...everyRow,
        members: { noteCount: hidden, myNote: { Read: [Guards.anyone] }, coded: hidden },
        relations: { notes: { Read: [Guards.anyone] } },
      }),
    )
    expect(validating({ Note, Project })).not.toThrow()
  })

  it('asks of a Source written by hand what it says, and what its Entity declares', () => {
    const Note = E.Note.pipe(Guards.attach(G, { ...everyRow, relations: { project: hidden } }))
    const { notes } = E.Project.relations
    const byHand = (
      options: Pick<EntitySource<Who>, 'fields'> & {
        readonly through?: Through
      },
    ) => {
      const { fields, ...rest } = options
      const projectSource = RemoteServer.entity<Who>(Counted, {
        read: () => Effect.succeed([]),
        ...rest,
      })
      return () =>
        GuardServer.validate(Policy, {
          entities: [Note],
          domain: Remote.define({ entities: [Counted, Note] }),
          server: RemoteServer.make<Who>({
            entities: [fields === undefined ? projectSource : { ...projectSource, fields }],
          }),
        })
    }
    const silent = byHand({})
    expect(silent).toThrow("Project's notes may tell what a Read rule hides")
    // No Entity with a Read rule holds a Tag, or joins one to a Project.
    expect(silent).not.toThrow("Project's tags")
    expect(
      byHand({ fields: new Set(['id', 'notes']), through: [{ member: notes, from: [] }] }),
    ).not.toThrow()
    expect(named(silent).sort()).toEqual([
      "myNote from Note's project",
      "noteCount from Note's project",
    ])
    expect(
      named(
        byHand({
          fields: new Set(['id', 'notes']),
          through: [{ member: notes, from: [E.Note.relations.project] }],
        }),
      ),
    ).toEqual(["notes from Note's project"])
    expect(byHand({ fields: new Set(['id']) })).not.toThrow()
  })

  it('names a member no Entity has, in a Source that is an object of its own', () => {
    const naming = (member: string, key: string) => () =>
      GuardServer.validate(Policy, {
        entities: [PlainNote],
        domain: Remote.define({ entities: [Counted, PlainNote] }),
        server: RemoteServer.make<Who>({
          entities: [
            {
              ...RemoteServer.entity<Who>(Counted, { read: () => Effect.succeed([]) }),
              through: new Map([[member, [{ entity: 'Note', key }]]]),
            },
          ],
        }),
      })
    expect(naming('notes', 'proejct')).toThrow(
      "Project's `through` names Note's proejct, which Note does not declare",
    )
    expect(naming('noets', 'project')).toThrow("names Project's noets, which Project does not")
  })

  it('asks of a list a hidden link of the table between joins, where its Source says nothing', () => {
    const Tagging = E.Tagging.pipe(Guards.attach(G, { ...everyRow, relations: { tag: hidden } }))
    const serving = (through?: Through) => () =>
      GuardServer.validate(Policy, {
        entities: [Tagging],
        domain: Remote.define({ entities: [Counted, Tagging] }),
        server: RemoteServer.make<Who>({
          entities: [
            RemoteServer.entity<Who>(Counted, { read: () => Effect.succeed([]), through }),
          ],
        }),
      })
    expect(serving()).toThrow("Project's tags may tell what a Read rule hides")
    expect(serving([{ member: E.Project.relations.tags, from: [] }])).not.toThrow()
  })
})

describe('GuardServer.validate, of a rule over other rows', () => {
  it.each(['Read', 'Update', 'Delete'] as const)('takes an exists and a path in a %s rule', on => {
    expect(
      validating({
        Project: Counted.pipe(Guards.attach(G, { row: { [on]: [G.hasNotes] } })),
        Note: E.Note.pipe(Guards.attach(G, { row: { [on]: [G.inProject] } })),
      }),
    ).not.toThrow()
  })
})
