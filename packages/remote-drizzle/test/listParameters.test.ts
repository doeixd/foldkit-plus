// @vitest-environment node
/**
 * No statement a read runs binds more as it is asked for more rows: a list of
 * ids, or of parents, is one parameter, whichever member is read of them.
 */
import { DatabaseSync } from 'node:sqlite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { integer, sqliteTable, text, primaryKey } from 'drizzle-orm/sqlite-core'
import { Effect, Option, Schema } from 'effect'
import { Derived, Entity, Relation } from 'foldkit-entity'
import { expect, it } from 'vitest'
import { bind, databaseLayer, source } from '../src/index.js'

const Bare = {
  User: Entity.define('User', Schema.Struct({ id: Schema.String })),
  Post: Entity.define('Post', Schema.Struct({ id: Schema.String })),
  Like: Entity.define('Like', Schema.Struct({ id: Schema.String })),
}
const Social = Entity.relate(Bare, {
  Post: {
    author: Relation.one(Bare.User),
    likes: Relation.many(Bare.Like),
    readers: Relation.many(Bare.User),
  },
  Like: { post: Relation.one(Bare.Post), user: Relation.one(Bare.User) },
})
const Post = Social.Post.pipe(
  Entity.derived({
    likeCount: Derived.count(Social.Like.relations.post),
    liked: Derived.exists(Social.Like.relations.post, { viewer: Social.Like.relations.user }),
  }),
)

const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  hidden: integer('hidden', { mode: 'boolean' }).notNull(),
})
const posts = sqliteTable('posts', {
  id: text('id').primaryKey(),
  author: text('author').notNull(),
})
const likes = sqliteTable('likes', {
  id: text('id').primaryKey(),
  post: text('post').notNull(),
  user: text('user').notNull(),
})
const reads = sqliteTable(
  'reads',
  {
    post: text('post').notNull(),
    reader: text('reader').notNull(),
  },
  table => [primaryKey({ columns: [table.post, table.reader] })],
)

const Db = bind(
  { User: Social.User, Post, Like: Social.Like },
  {
    User: { table: users, visible: () => Effect.succeed(eq(users.hidden, false)) },
    Post: {
      table: posts,
      relations: {
        author: { field: posts.author },
        likes: { foreignKey: likes.post },
        readers: { through: reads, localColumn: reads.post, foreignColumn: reads.reader },
      },
    },
    Like: { table: likes, relations: { post: { field: likes.post }, user: { field: likes.user } } },
  },
)

const asked = { fields: ['author', 'likes', 'readers', 'likeCount', 'liked'] as const }

it('binds as many parameters for 300 posts as for 2, whatever is read of them', async () => {
  const client = new DatabaseSync(':memory:')
  for (const statement of [
    'create table users (id text primary key, hidden integer not null)',
    'create table posts (id text primary key, author text not null)',
    'create table likes (id text primary key, post text not null, user text not null)',
    'create table reads (post text not null, reader text not null)',
    "with recursive n(i) as (select 0 union all select i + 1 from n where i < 299) insert into users select 'u' || i, 0 from n",
    "insert into posts select replace(id, 'u', 'p'), id from users",
    "insert into likes select replace(author, 'u', 'l'), id, author from posts",
    'insert into reads select id, author from posts',
  ])
    client.exec(statement)
  const bound: Array<number> = []
  const layer = databaseLayer(
    drizzle({ client, logger: { logQuery: (_, params) => bound.push(params.length) } }),
  )
  const read = async (size: number, windowed: boolean) => {
    bound.length = 0
    const rows = await Effect.runPromise(
      source<undefined>(Db.Post)
        .read({
          ids: Array.from({ length: size }, (_, at) => `p${at}`),
          fields: asked.fields,
          principal: undefined,
          viewer: Option.some({ entity: 'User', id: 'u1' }),
          ...(windowed ? { windows: { likes: { first: 1 }, readers: { first: 1 } } } : {}),
        })
        .pipe(Effect.provide(layer)),
    )
    expect(rows).toHaveLength(size)
    expect(rows[1]!.values).toMatchObject({ author: 'User:u1', likeCount: 1, liked: 'l1' })
    return [...bound]
  }
  for (const windowed of [false, true]) {
    const few = await read(2, windowed)
    expect(few.length).toBeGreaterThanOrEqual(5)
    expect(await read(300, windowed)).toEqual(few)
  }
})
