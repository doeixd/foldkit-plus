// @vitest-environment node
/**
 * A relation page's cursor is placed only by a child the page could show
 * (#290): one the relation's `policies` filter hides answers as a missing one
 * does, and so does one of another parent, by a foreign key and through a table,
 * on SQLite and Postgres. A child of two parents is placed where the parent
 * read has it.
 */
import { postgres } from '../src/pg.js'
import { DatabaseSync } from 'node:sqlite'
import { PGlite } from '@electric-sql/pglite'
import { ne, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import {
  integer as pgInteger,
  pgTable,
  text as pgText,
  primaryKey as pgPrimaryKey,
} from 'drizzle-orm/pg-core'
import { drizzle as drizzlePg } from 'drizzle-orm/pglite'
import { integer, sqliteTable, text, primaryKey } from 'drizzle-orm/sqlite-core'
import { Effect, type Layer, Schema } from 'effect'
import { Entity, Relation } from 'foldkit-entity'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bind, databaseLayer, source, type DrizzleDatabase } from '../src/index.js'
import { pgliteOnDemand } from '../../../test-support/pglite.mjs'

const postgresOnDemand = pgliteOnDemand(PGlite)

postgres()

const Fields = {
  Project: Entity.define('Project', Schema.Struct({ id: Schema.String })),
  Comment: Entity.define('Comment', Schema.Struct({ id: Schema.String, body: Schema.String })),
  Tag: Entity.define('Tag', Schema.Struct({ id: Schema.String, name: Schema.String })),
}
const Related = Entity.relate(Fields, {
  Project: { comments: Relation.many(Fields.Comment), tags: Relation.many(Fields.Tag) },
})

const sqliteTables = (() => {
  const projects = sqliteTable('projects', { id: text('id').primaryKey() })
  const comments = sqliteTable('comments', {
    id: text('id').primaryKey(),
    body: text('body').notNull(),
    projectId: text('project_id').notNull(),
  })
  const tags = sqliteTable('tags', { id: text('id').primaryKey(), name: text('name').notNull() })
  const projectTags = sqliteTable(
    'project_tags',
    {
      projectId: text('project_id').notNull(),
      tagId: text('tag_id').notNull(),
      at: integer('at').notNull(),
    },
    table => [primaryKey({ columns: [table.projectId, table.tagId] })],
  )
  const Project = bind(Related, {
    Project: {
      table: projects,
      relations: {
        comments: { foreignKey: comments.projectId },
        tags: {
          through: projectTags,
          localColumn: projectTags.projectId,
          foreignColumn: projectTags.tagId,
          orderBy: [{ key: projectTags.at, direction: 'asc' }],
          where: ne(tags.name, 'retired'),
        },
      },
    },
    Comment: { table: comments },
    Tag: { table: tags },
  }).Project
  return { Project, comments, tags }
})()
const pgTables = (() => {
  const projects = pgTable('projects', { id: pgText('id').primaryKey() })
  const comments = pgTable('comments', {
    id: pgText('id').primaryKey(),
    body: pgText('body').notNull(),
    projectId: pgText('project_id').notNull(),
  })
  const tags = pgTable('tags', { id: pgText('id').primaryKey(), name: pgText('name').notNull() })
  const projectTags = pgTable(
    'project_tags',
    {
      projectId: pgText('project_id').notNull(),
      tagId: pgText('tag_id').notNull(),
      at: pgInteger('at').notNull(),
    },
    table => [pgPrimaryKey({ columns: [table.projectId, table.tagId] })],
  )
  const Project = bind(Related, {
    Project: {
      table: projects,
      relations: {
        comments: { foreignKey: comments.projectId },
        tags: {
          through: projectTags,
          localColumn: projectTags.projectId,
          foreignColumn: projectTags.tagId,
          orderBy: [{ key: projectTags.at, direction: 'asc' }],
          where: ne(tags.name, 'retired'),
        },
      },
    },
    Comment: { table: comments },
    Tag: { table: tags },
  }).Project
  return { Project, comments, tags }
})()

const statements = [
  'create table projects (id text primary key)',
  'create table comments (id text primary key, body text not null, project_id text not null)',
  'create table tags (id text primary key, name text not null)',
  'create table project_tags (project_id text not null, tag_id text not null, at integer not null)',
  "insert into projects values ('p1'), ('p2')",
  "insert into comments values ('c1', 'a', 'p1'), ('c2', 'secret', 'p1'), ('c3', 'b', 'p1'), ('c4', 'c', 'p2')",
  "insert into tags values ('t1', 'a'), ('t2', 'secret'), ('t3', 'b'), ('t4', 'c'), ('t5', 'retired')",
  `insert into project_tags values ('p1', 't1', 1), ('p1', 't2', 2), ('p1', 't3', 3), ('p1', 't5', 4),
    ('p2', 't3', 1), ('p2', 't1', 2), ('p2', 't4', 3)`,
]

const dialects = [
  {
    name: 'SQLite',
    tables: sqliteTables,
    open: async () => {
      const client = new DatabaseSync(':memory:')
      for (const statement of statements) client.exec(statement)
      return { layer: databaseLayer(drizzle({ client })), close: async () => client.close() }
    },
  },
  {
    name: 'Postgres',
    tables: pgTables,
    open: async () => {
      const client = postgresOnDemand()
      const db = drizzlePg({ client })
      for (const statement of statements) await db.execute(sql.raw(statement))
      return { layer: databaseLayer(db), close: () => client.close() }
    },
  },
]

describe.each(dialects)('a relation cursor under its policy, on $name', ({ tables, open }) => {
  let database: {
    readonly layer: Layer.Layer<DrizzleDatabase>
    readonly close: () => Promise<void>
  }
  beforeAll(async () => {
    database = await open()
  }, 60_000)
  afterAll(() => database.close())

  const { Project } = tables
  // Every principal is kept from the children marked secret; no Read rule hides them.
  const read = (field: 'comments' | 'tags', after: string, parent = 'p1') =>
    Effect.runPromise(
      Effect.result(
        source<string>(Project, {
          policies: {
            comments: () => ne(tables.comments.body, 'secret'),
            tags: () => ne(tables.tags.name, 'secret'),
          },
        }).read({
          ids: [parent],
          fields: [field],
          principal: 'ada',
          windows: { [field]: { first: 1, after } },
        }),
      ).pipe(
        Effect.map(result =>
          result._tag === 'Success' ? result.success[0]?.values[field] : result.failure.message,
        ),
        Effect.provide(database.layer),
      ),
    )

  it.each([
    ['comments', 'Comment'],
    ['tags', 'Tag'],
  ] as const)('pages %s after a child the page could show', async (field, entity) => {
    expect(await read(field, `${entity}:${entity[0]!.toLowerCase()}1`)).toEqual({
      refs: [`${entity}:${entity[0]!.toLowerCase()}3`],
      hasNext: false,
      hasPrevious: true,
    })
  })

  it.each([
    ['comments', 'Comment'],
    ['tags', 'Tag'],
  ] as const)(
    'refuses a cursor naming a child its policy hides, as a missing one',
    async (field, entity) => {
      const letter = entity[0]!.toLowerCase()
      expect(await read(field, `${entity}:${letter}9`)).toBe(
        `Relation "${field}" cursor no longer resolves`,
      )
      expect(await read(field, `${entity}:${letter}2`)).toBe(
        `Relation "${field}" cursor no longer resolves`,
      )
    },
  )

  it('places a child of two parents where the parent read has it', async () => {
    expect(await read('tags', 'Tag:t3', 'p2')).toMatchObject({ refs: ['Tag:t1'], hasNext: true })
    expect(await read('tags', 'Tag:t1', 'p2')).toMatchObject({ refs: ['Tag:t4'], hasNext: false })
  })

  it.each([
    ['of another parent', 'comments', 'Comment:c4'],
    ['of another parent', 'tags', 'Tag:t4'],
    ['the relation itself leaves out', 'tags', 'Tag:t5'],
  ] as const)('refuses a cursor naming a child %s, as a missing one', async (_, field, after) => {
    expect(await read(field, after)).toBe(`Relation "${field}" cursor no longer resolves`)
  })
})
