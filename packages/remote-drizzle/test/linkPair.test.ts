// @vitest-environment node
/**
 * A relation through a table is bound only where the table links two rows at
 * most once: a pair linked twice would list a child twice, and a page's cursor
 * would stand at either place.
 * `pnpm mutate packages/remote-drizzle/test/linkPair.mutations.ts`.
 */
import { sql } from 'drizzle-orm'
import * as pg from 'drizzle-orm/pg-core'
import * as lite from 'drizzle-orm/sqlite-core'
import { Schema } from 'effect'
import { Entity, Relation } from 'foldkit-entity'
import { describe, expect, it } from 'vitest'
import { bind, entity, manyToMany } from '../src/index.js'
import { postgres } from '../src/pg.js'

postgres()

const Bare = {
  Post: Entity.define('Post', Schema.Struct({ id: Schema.String })),
  Tag: Entity.define('Tag', Schema.Struct({ id: Schema.String })),
}
const Blog = Entity.relate(Bare, { Post: { tags: Relation.many(Bare.Tag) } })

const onSqlite = {
  posts: lite.sqliteTable('posts', { id: lite.text('id').primaryKey() }),
  tags: lite.sqliteTable('tags', { id: lite.text('id').primaryKey() }),
}
const onPostgres = {
  posts: pg.pgTable('posts', { id: pg.text('id').primaryKey() }),
  tags: pg.pgTable('tags', { id: pg.text('id').primaryKey() }),
}
const liteLinks = (
  extra: (
    table: Record<'post' | 'tag' | 'at', lite.AnySQLiteColumn>,
  ) => ReadonlyArray<lite.IndexBuilder | lite.PrimaryKeyBuilder | lite.UniqueConstraintBuilder>,
) =>
  lite.sqliteTable(
    'post_tags',
    { post: lite.text('post_id'), tag: lite.text('tag_id'), at: lite.integer('at') },
    table => [...extra(table)],
  )
const pgLinks = (
  extra: (
    table: Record<'post' | 'tag' | 'at', pg.AnyPgColumn>,
  ) => ReadonlyArray<pg.IndexBuilder | pg.PrimaryKeyBuilder | pg.UniqueConstraintBuilder>,
) =>
  pg.pgTable(
    'post_tags',
    { post: pg.text('post_id'), tag: pg.text('tag_id'), at: pg.integer('at') },
    table => [...extra(table)],
  )

const bound = (
  links: ReturnType<typeof liteLinks> | ReturnType<typeof pgLinks>,
  assumeUnique?: true,
) => {
  const { posts, tags } = 'enableRLS' in links ? onPostgres : onSqlite
  return bind(Blog, {
    Post: {
      table: posts,
      relations: {
        tags: { through: links, localColumn: links.post, foreignColumn: links.tag, assumeUnique },
      },
    },
    Tag: { table: tags },
  })
}

const refused =
  '[foldkit-remote-drizzle] relation "tags" on entity "Post" goes through table "post_tags", which may link the same two rows twice; add a primary key or a unique index on ("post_id", "tag_id"), or vouch for one the table does not declare with assumeUnique'

describe('A relation through a table', () => {
  it.each([
    ['SQLite, a primary key', liteLinks(t => [lite.primaryKey({ columns: [t.post, t.tag] })])],
    ['SQLite, a unique constraint', liteLinks(t => [lite.unique().on(t.tag, t.post)])],
    ['SQLite, a unique index', liteLinks(t => [lite.uniqueIndex('one').on(t.post, t.tag)])],
    ['SQLite, one link to a tag', liteLinks(t => [lite.uniqueIndex('one').on(t.tag)])],
    [
      'SQLite, a unique column',
      lite.sqliteTable('post_tags', {
        post: lite.text('post_id'),
        tag: lite.text('tag_id').unique(),
        at: lite.integer('at'),
      }),
    ],
    ['Postgres, a primary key', pgLinks(t => [pg.primaryKey({ columns: [t.post, t.tag] })])],
    ['Postgres, a unique constraint', pgLinks(t => [pg.unique().on(t.tag, t.post)])],
    ['Postgres, a unique index', pgLinks(t => [pg.uniqueIndex('one').on(t.post, t.tag)])],
  ])('is bound over a pair held unique: %s', (_, links) => {
    expect(() => bound(links)).not.toThrow()
  })

  it.each([
    ['SQLite, nothing', liteLinks(() => [])],
    ['SQLite, an index that is not unique', liteLinks(t => [lite.index('at').on(t.post, t.tag)])],
    [
      'SQLite, an index over some rows',
      liteLinks(t => [
        lite
          .uniqueIndex('one')
          .on(t.post, t.tag)
          .where(sql`${t.at} > 0`),
      ]),
    ],
    [
      'SQLite, a key of one column more',
      liteLinks(t => [lite.primaryKey({ columns: [t.post, t.tag, t.at] })]),
    ],
    [
      'SQLite, an index of an expression',
      liteLinks(t => [lite.uniqueIndex('one').on(t.post, t.tag, sql`lower(${t.tag})`)]),
    ],
    ['Postgres, nothing', pgLinks(() => [])],
    [
      'Postgres, an index over some rows',
      pgLinks(t => [
        pg
          .uniqueIndex('one')
          .on(t.post, t.tag)
          .where(sql`${t.at} > 0`),
      ]),
    ],
    [
      'Postgres, an index of an expression',
      pgLinks(t => [pg.uniqueIndex('one').on(t.post, sql`lower(${t.tag})`)]),
    ],
  ])('is refused over a pair that may be linked twice: %s', (_, links) => {
    expect(() => bound(links)).toThrow(refused)
    // An index the table's declaration does not name is the author's to vouch for.
    expect(() => bound(links, true)).not.toThrow()
  })

  it('is held to the same by `manyToMany`', () => {
    const Tag = entity('Tag', onSqlite.tags)
    const over = (links: ReturnType<typeof liteLinks>) =>
      manyToMany(Tag, { through: links, localColumn: links.post, foreignColumn: links.tag })
    expect(() => over(liteLinks(() => []))).toThrow('a relation to "Tag" goes through table')
    expect(over(liteLinks(t => [lite.unique().on(t.post, t.tag)])).kind).toBe('manyToMany')
  })
})
