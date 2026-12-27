# `foldkit-remote-drizzle`

Every endpoint that reads or updates a database table usually ends up
hand-writing column lists, `WHERE` filters, keyset cursors, and
optimistic-conflict checks separately for each screen. Whenever a screen adds a
field or changes a sort order, that SQL drifts from what the client asked for.

Bind each Drizzle table once as a shared entity instead. Client screens select
only the fields they render, [`foldkit-remote-server`](../remote-server)
removes any fields the caller may not read, and `foldkit-remote-drizzle`
compiles those requirements into parameterized SQLite or Postgres queries and
normalizes the rows back into patches for [`foldkit-remote`](../remote).

See it running in [`examples/kitchen-sink`](../../examples/kitchen-sink) and the
live [Chirp demo](https://foldkit-chirp-demo.pages.dev/). Your application keeps
ownership of the `DrizzleDatabase` connection, authentication, and field
authorization rules; this adapter compiles columns, joins, pagination, and
guarded writes.

## Install

```bash
pnpm add foldkit-remote-drizzle drizzle-orm effect @doeixd/metakit
```

`effect`, `@doeixd/metakit` and `drizzle-orm` are peer dependencies, so the
adapter reads the tables you define with your own Drizzle; `foldkit-entity`, `foldkit-remote`,
and `foldkit-remote-server` come with the package.

### SQLite and Postgres

SQLite needs no extra setup because the package inspects Drizzle's table kinds
at runtime without loading `drizzle-orm/pg-core`. For Postgres, call `postgres()`
once at the top of the module that binds your tables:

```ts
import { postgres } from 'foldkit-remote-drizzle/pg'

postgres()
```

## Example: bind one Drizzle table to a Source

Define a Drizzle table, bind it once with `entity`, select the fields a screen
needs, and expose a `source`:

```ts
import { pgTable, text, uuid } from 'drizzle-orm/pg-core'
import { entity, source } from 'foldkit-remote-drizzle'
import { postgres } from 'foldkit-remote-drizzle/pg'

postgres()

export const projects = pgTable('projects', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  status: text('status').notNull(),
})

const Project = entity('Project', projects)
const ProjectSummary = Project.select({ id: true, name: true })
const ProjectSource = source(Project)
```

When a screen selects `ProjectSummary` for `00000000-0000-4000-8000-000000000001`,
`ProjectSource` compiles a parameterized SQL query over only the needed columns
(plus `id` for cache normalization):

```sql
SELECT id, name
FROM projects
WHERE id IN ($1)
```

and returns the normalized Remote patch:

```json
{
  "id": "00000000-0000-4000-8000-000000000001",
  "values": {
    "id": "00000000-0000-4000-8000-000000000001",
    "name": "Apollo"
  }
}
```

`pgTable`, `entity`, `select`, and `source` are pure declarations that stay
separate from your connection pool. Run your migrations, mount `ProjectSource`
in `RemoteServer`, and provide the [database service](#database-service) when
serving requests.

## Put the Source behind `RemoteServer`

<!-- docs-check
// The request's principal, as the application's server resolved it.
declare const principal: unknown
-->

```ts
import { Remote } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'

const Data = Remote.define({
  entities: [Project],
})

const Server = RemoteServer.make({
  entities: [ProjectSource],
})

RemoteServer.validate(Data, Server)

const handlers = RemoteServer.handlers(Server, principal)
```

`handlers` now requires the `DrizzleDatabase` service because the Source does.
Provide your application's database once:

<!-- docs-check
// The application's Drizzle database, such as `drizzle(client)`.
declare const db: unknown
-->

```ts
import { Layer } from 'effect'
import { databaseLayer } from 'foldkit-remote-drizzle'

const DatabaseLive = databaseLayer(db)

// Useful in one process: tests, SSR, a worker, or a single service.
const RemoteClientLive = Remote.clientLayer(handlers).pipe(
  Layer.provide(DatabaseLive),
)
```

The adapter captures no connection. That keeps database ownership at the
application boundary and makes the Effect requirement visible in the server
composition.

## The binding is the shared schema

<!-- docs-check standalone
import { pgTable, text } from 'drizzle-orm/pg-core'
import { entity } from 'foldkit-remote-drizzle'
const users = pgTable('users', { id: text('id').primaryKey(), name: text('name').notNull() })
-->

```ts
const User = entity('User', users)
```

`entity(name, table, { fields?, relations?, computed? })` derives an Effect
Schema from the Drizzle table with `drizzle-orm/effect-schema` and exposes the
table's columns as Remote fields.

The returned binding is simultaneously:

- a Drizzle table binding,
- a Remote `EntityDescriptor`, and
- relation and computed metadata.

That is why this works without a second Entity declaration:

```ts
const UserSummary = User.select({
  id: true,
  name: true,
})
```

A table must expose an `id` column. Every entity read selects the primary key for
normalization even when the client did not explicitly ask for `id`.

Use `fields` when the Remote schema should be narrower than the table or should
use an application-specific codec:

<!-- docs-check standalone
import { pgTable, text } from 'drizzle-orm/pg-core'
import { entity } from 'foldkit-remote-drizzle'
const users = pgTable('users', { id: text('id').primaryKey(), name: text('name').notNull() })
const UserId = Schema.String.pipe(Schema.brand('UserId'))
-->

```ts
import { Schema } from 'effect'

const User = entity('User', users, {
  fields: {
    id: UserId,
    name: Schema.String,
  },
})
```

`fields` says what the table's columns are read as. What a declared write may
store is the Entity's to say: `writer` holds each field, named in `fields` or
not, to the Schema of the Entity the write is declared on. So a Schema you give
here for a field of such an Entity must be the Entity's own, or
`RemoteServer.write` throws where the write is served, naming the field. Take
it from the Entity (`Entity.fields(Item, 'id', 'name')`), share one constant
between the two, or leave the field out. The same rule built twice is two
Schemas.

Relation/computed fields are derived on top of that map.

Definition-time checks reject ambiguous bindings such as a relation/computed
name colliding with a scalar field, a computed field naming an invalid
relation, or a nullable singular foreign key not marked `nullable`.

## Binding a `foldkit-entity` domain

`entity(name, table, …)` makes the table the declaration. When the domain is
declared with [`foldkit-entity`](../entity/README.md), the Entity already says
what each relation is, and `bind` says only how the database stores it:

**Which to reach for.** `entity` is the smaller of the two and exists so a field
is not declared twice — once in the table and once in the domain. Reach for it
when the database is the whole truth about a domain. Reach for `bind` when the
domain is its own thing: relations and derived members it declares rather than
infers, metadata other packages attach, and **a query body**. Only a
`foldkit-entity` Entity has the addressable fields an `Expr` is built from, so
`Query.define` cannot be written over an `entity(…)` binding — the same boundary
`foldkit-remote`'s own `Entity.make` has, for the same reason.

<!-- docs-check standalone
import { primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
const users = sqliteTable('users', { id: text('id').primaryKey(), name: text('name').notNull() })
const posts = sqliteTable('posts', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  authorId: text('author_id').notNull(),
})
const postFans = sqliteTable(
  'post_fans',
  { postId: text('post_id').notNull(), userId: text('user_id').notNull() },
  table => [primaryKey({ columns: [table.postId, table.userId] })],
)
-->

```ts
import { Schema } from 'effect'
import { Derived, Entity, Relation } from 'foldkit-entity'
import { bind, source } from 'foldkit-remote-drizzle'

const User = Entity.define('User', Schema.Struct({ id: Schema.String, name: Schema.String }))
const Post = Entity.define('Post', Schema.Struct({ id: Schema.String, title: Schema.String })).pipe(
  Entity.derived({ fanCount: Derived.make(Schema.Number) }),
)
const Blog = Entity.relate(
  { User, Post },
  { Post: { author: Relation.one(User), fans: Relation.many(User) }, User: {} },
)

const Db = bind(Blog, {
  User: { table: users },
  Post: {
    table: posts,
    relations: {
      author: { field: posts.authorId },
      fans: { through: postFans, localColumn: postFans.postId, foreignColumn: postFans.userId },
    },
    derived: { fanCount: { relation: 'fans' } },
  },
})

source(Db.Post) // an ordinary binding
```

| Entity member | Storage |
| --- | --- |
| Field | same-named column, or `fields: { name: posts.title }` |
| `one` relation | `{ field }`: foreign key on the owner's table |
| `many` relation | `{ foreignKey, localKey? }` on target, or `{ through, localColumn, foreignColumn, assumeUnique? }` (the two columns unique together) |
| `Derived.count(Other.relations.pointer)` | counted on the pointing table by `{ field }` |
| `Derived.exists(Other.relations.pointer, { viewer })` | checked on the pointing table by both `{ field }` columns |
| `Derived.make` | `{ relation, where? }` for a count, or `{ supplied: true }` |

For a `many` relation, `localKey` defaults to the owner's `id`. `orderBy` and `where` go on a `many` storage as they do on `many(…)`.

A `Derived.count` says what it counts, so it takes no entry: `bind` counts the
rows of the pointing Entity's table by the column its `one` relation is stored
on (`{ field }`), under that table's `visible` rule, and refuses an entry for it.
The pointing Entity must be bound in the same call.

A `Derived.exists` takes no entry either. Its value depends on who reads it,
which the server the source is mounted in says, once, for every source, query
and write it serves:

```ts
import { Option } from 'effect'
import { RemoteServer } from 'foldkit-remote-server'

RemoteServer.make({
  entities: [source(Db.Post)],
  viewer: (principal: Option.Option<{ readonly id: string }>) =>
    Option.map(principal, user => ({ entity: 'User', id: user.id })),
})
```

For each row read it finds the least id among the pointing rows whose `viewer`
relation's column holds that id, under the pointing table's `visible` rule, in
one statement per read, as a count does. A visitor, or a reader of an Entity
the `viewer` relation does not point at, reads none. `RemoteServer.make`
refuses a source with one when it has no `viewer`, naming the binding; a read
of the member made outside a server (calling `source(…).read` directly) fails,
since nothing says who reads. A source listing it as `shared` throws: a
shared field goes to every live subscriber as written, and this one is each
reader's own.

A query body may read the same context: `Expr.viewer(User)` is that viewer's
id, and `Expr.now` the server's clock (Effect's `Clock`), each bound as a
parameter of the request. A write's precondition and its Entity's invariants
may not read them yet: `writer` refuses one that does where it is built.

A `Derived.make` member is a count of a `many` relation, `{ relation, where? }`,
which is how a join table with no Entity is counted. One it cannot compute is `{ supplied: true }`: `bind` registers the
member and reads nothing for it, and you wrap the binding's `source` to answer
for that field yourself, as `foldkit-cms-drizzle` does for an entry's state.

A `one` may also be read from the other side, where the foreign key is a column
of the target's table, as a member's profile points at its member:

```ts sketch
Member: { table: members, relations: { profile: { foreignKey: profiles.memberId } } },
```

It reads as the one ref, or `null` when no row points back, so the relation must
be `{ optional: true }`. One-to-one only holds if `profiles.memberId` is unique,
so `bind` refuses a column that is neither `.unique()` nor the primary key. A
unique index declared on the table is not visible on the column; vouch for it
with `assumeUnique: true`. Such a relation cannot be windowed or counted.

Target and cardinality are never repeated, so they cannot disagree with the
Entity. `bind` takes the whole `Entity.relate` result in one step, which lets
two bindings point at each other; `entity(…, { relations })` cannot, because a
relation there needs its target binding to exist first.

Each result is the same `EntityBinding` `entity` returns, and the same Remote
descriptor `Entity.from` gives the client, so register `Db.Post` (or
`Entity.from(Blog.Post)`) in `Remote.define` and pass `Db.Post` to `source`
and `query`.

The types and `bind` itself reject: a field with no column, a relation or
derived member with no storage, a `one` stored as a `many` or the reverse, a
count over a `one` relation, a required `one` over a nullable column
(declare the relation `{ optional: true }`), a `one` read from the target's
table whose foreign key is not unique, and a member named `__proto__` (Drizzle
builds each row it reads by assignment, which would make the value the row's
prototype). Every other name is looked up as the storage's own key, so a field
named `constructor` finds its column, not `Object`.

`bind` also refuses a column that plainly cannot hold its field: text under a
number field (a Postgres `numeric` reads as text), a number under a flag, and a
nullable column under a field whose schema admits neither `null` nor
`undefined`. It compares only what both sides state plainly. A schema that
transforms (`Schema.NumberFromString`), a mixed union, a struct, and a custom,
JSON or date column all pass unchecked, so the check never refuses a mapping
that could work.

## Which rows a principal may see

`authorize` decides which **fields** a principal may read. Which **rows** exist
for them is the binding's `visible`: a condition over the table's columns, or
`undefined` for every row.

<!-- docs-check standalone
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Schema } from 'effect'
import { Entity } from 'foldkit-entity'
import { bind } from 'foldkit-remote-drizzle'
const Post = Entity.define(
  'Post',
  Schema.Struct({ id: Schema.String, publishedAt: Schema.NullOr(Schema.String) }),
)
const posts = sqliteTable('posts', { id: text('id').primaryKey(), publishedAt: text('published_at') })
declare const isAuthor: (principal: unknown) => boolean
-->

```ts
import { isNotNull } from 'drizzle-orm'

const Db = bind({ Post }, {
  Post: {
    table: posts,
    // A visitor sees what is published; an author sees every row.
    visible: principal => (isAuthor(principal) ? undefined : isNotNull(posts.publishedAt)),
  },
})
```

A rule may also answer with an `Effect` of the condition, for one that must
ask something first (a guard's server-side body), and it is given its own
binding as a second argument, `(principal, self)`, so a rule written before
`bind` can name the table's columns through `self.columns`. `foldkit-guard`
builds its rules that way.

It is on the binding, not on a source, because a table is read four ways and a
rule on one would leave three open. Every one applies it:

| The table is read | What a hidden row is |
| --- | --- |
| by id | not returned, so the client knows it as `NotFound` |
| as the children of a relation | not listed, not counted by a derived count, and not a gap in a page |
| as the target of a `one` ref | the ref reads `null`, so it does not say the row exists |
| through a query | not in any page; an id cursor on a hidden row does not resolve |
| as the target of a link a query's body reads | the link is null to every operator, as the ref reads: `Expr.isNull(Note.relations.team)` lists a note whose team is hidden, and `Expr.eq` finds none by it |

A write's `when`, an invariant and a Read rule are the server's own decisions, so
they ask a link as it is stored.

- A required `one` whose target can be hidden will read `null` for a principal
  who may not see it, which its schema refuses. Make such a relation
  `{ optional: true }`, or make the owner's `visible` depend on the target's.
- A relation's own `policies` still apply, beside the target's `visible`.
- `entity(name, table, { visible })` takes the same rule.

## Field authorization stays in `RemoteServer`

The adapter never decides what a principal may read. It compiles only the fields
`RemoteServer` has already allowed:

<!-- docs-check standalone
import { pgTable, text } from 'drizzle-orm/pg-core'
import { entity, source } from 'foldkit-remote-drizzle'
const users = pgTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull(),
})
const User = entity('User', users)
-->

```ts
const UserSource = source(User, {
  authorize: (principal: { readonly canReadEmail: boolean }, fields) =>
    fields.filter(field => field !== 'email' || principal.canReadEmail),
})
```

When a client asks for `[id, name, email]`, `RemoteServer` runs `authorize` first
and narrows the field list to `[id, name]`, so the Drizzle source only selects
`id` and `name`.

`filter` is `RemoteServer.entity`'s per-record decision, passed through the
same way: the Source reads the fields its plan names, and `RemoteServer`
applies the plan to each record. `foldkit-guard/server`'s `GuardServer.filter`
is one.

`shared` names the fields every principal reads alike, of every row, so a live
hub sends a declared write's value of one without a read per principal (see
`foldkit-remote-server`'s "Fields every principal reads alike").

A request for a field the Entity does not declare never reaches the read. The
Source still always selects the id needed to normalize rows.

`reader(binding, run)` is the lower-level injected-executor form when the
database is not provided as the `DrizzleDatabase` service or when you want to
test the projection compiler directly. It handles scalar and singular-ref
normalization, but collection loading/computed fields belong to `source`.

## Singular relations

Declare a foreign key once with `one`:

<!-- docs-check standalone
import { pgTable, text } from 'drizzle-orm/pg-core'
const users = pgTable('users', { id: text('id').primaryKey(), name: text('name').notNull() })
const projects = pgTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  ownerId: text('owner_id').notNull(),
})
-->

```ts
import { entity, one } from 'foldkit-remote-drizzle'

const User = entity('User', users)

const Project = entity('Project', projects, {
  relations: {
    owner: one(User, { field: projects.ownerId }),
  },
})
```

Now `owner` is a Remote ref field:

```ts
const ProjectSummary = Project.select({
  id: true,
  name: true,
  owner: true,
})
```

The Source selects `owner_id` but emits the Remote ref key:

```text
row:         owner_id = u1
wire value:  owner = "User:u1"
client:      { entity: 'User', id: 'u1' }
```

If the foreign key is nullable, declare that explicitly:

```ts sketch
owner: one(User, {
  field: projects.ownerId,
  nullable: true,
})
```

A database `NULL` then becomes a **present null** in Remote rather than looking
like an absent field that should be fetched forever.

A nested Selection keeps the User row separate from Project. `ProjectSource`
emits `owner = "User:u1"`, and `RemoteServer` follows that ref into `UserSource`
at the next selection level so the client cache stays normalized.

## Collection relations

A `many` relation says that the foreign key lives on the target:

<!-- docs-check standalone
import { pgTable, text } from 'drizzle-orm/pg-core'
const posts = pgTable('posts', { id: text('id').primaryKey(), title: text('title').notNull() })
const comments = pgTable('comments', {
  id: text('id').primaryKey(),
  postId: text('post_id').notNull(),
  visibleTo: text('visible_to').notNull(),
})
-->

```ts
import { entity, many } from 'foldkit-remote-drizzle'

const Comment = entity('Comment', comments)

const Post = entity('Post', posts, {
  relations: {
    comments: many(Comment, {
      foreignKey: comments.postId,
      localKey: posts.id,
    }),
  },
})
```

A normal collection read batches children across all requested parents instead
of issuing one query per parent. The wire value remains normalized refs:

```text
Post:p1.comments = ["Comment:c1", "Comment:c2"]
```

A list tells its reader which rows point at the owner, and a count (a
[computed field](#computed-fields), `Derived.count`, `Derived.exists`) how many
or whether any do. Where the link has a Read rule in `foldkit-guard`, they hold
only the rows whose link the reader may read, and a list through a table between
only what a row there that the reader may see joins. A page's cursor and its
`hasNext` go by the same rows. A count under such a rule reads each row it counts,
where an index alone answers one without a rule. If you mean to tell more, name the link where you
serve the owner: `source(Db.Post, { discloses: [Comment.relations.post] })`. For a
table between, name both its links, or their columns.

An `authorize` on the other Entity's source is a function this package cannot
turn into SQL: to hide a list from those it refuses, leave the list out of the
owner's `authorize` too.

Collection relations may also declare:

- `orderBy` — defaults to target id. The order tells how the rows compare by each
  member it reads, so `RemoteServer.make` refuses one no source serves, and a
  reader who may not read one is not shown the relation. Where that is meant, name
  it where you serve the owner: `source(Db.Post, { discloses: [comments.createdAt] })`;
- `where` — a static filter, such as excluding soft-deleted rows. A row on the list
  is one the filter lets through, so a row is left out where its reader may not
  read a field the filter reads. A filter that reads another table, in a subquery,
  is refused for a reader that table's Read rules hold back: name what it reads in
  `discloses`.

### Many-to-many

Use a through table when the relation is many-to-many:

<!-- docs-check standalone
import { pgTable, primaryKey, text } from 'drizzle-orm/pg-core'
const posts = pgTable('posts', { id: text('id').primaryKey(), title: text('title').notNull() })
const tags = pgTable('tags', { id: text('id').primaryKey(), name: text('name').notNull() })
const postTags = pgTable(
  'post_tags',
  { postId: text('post_id').notNull(), tagId: text('tag_id').notNull() },
  table => [primaryKey({ columns: [table.postId, table.tagId] })],
)
-->

```ts
import { entity, manyToMany } from 'foldkit-remote-drizzle'

const Tag = entity('Tag', tags)

const Post = entity('Post', posts, {
  relations: {
    tags: manyToMany(Tag, {
      through: postTags,
      localColumn: postTags.postId,
      foreignColumn: postTags.tagId,
    }),
  },
})
```

The Source joins through the link table to the target, drops dangling through
rows, and emits target refs.

The table links two rows at most once: declare a primary key or a unique index
over its two columns (`primaryKey({ columns: [table.postId, table.tagId] })`),
or a relation through it is refused where it is declared, here and in `bind`. A
pair linked twice would list the tag twice, and a page's cursor would stand at
either place. If the database holds such an index that the Drizzle table does
not declare, say so with `assumeUnique: true`.

### Principal-scoped collection policy

A collection can add a per-principal SQL predicate:

<!-- docs-check standalone
import { pgTable, text } from 'drizzle-orm/pg-core'
import { entity, many, source } from 'foldkit-remote-drizzle'
const posts = pgTable('posts', { id: text('id').primaryKey(), title: text('title').notNull() })
const comments = pgTable('comments', {
  id: text('id').primaryKey(),
  postId: text('post_id').notNull(),
  visibleTo: text('visible_to').notNull(),
})
const Comment = entity('Comment', comments)
const Post = entity('Post', posts, {
  relations: { comments: many(Comment, { foreignKey: comments.postId, localKey: posts.id }) },
})
-->

```ts
import { eq } from 'drizzle-orm'

const PostSource = source(Post, {
  policies: {
    comments: (principal: { readonly id: string }) => eq(comments.visibleTo, principal.id),
  },
})
```

That predicate is combined with the relation's static `where`. Policies are only
valid for collection relations; putting one on a singular relation is rejected
at definition time because it would not filter the target read correctly.

### Each row's revision

A table with a revision column (one every write moves, as `expect` and
`revisionTrigger` use) can send it with every row it reads, asked for or
not, so a client never lets an older answer over a row it holds at a newer
revision (`foldkit-remote`'s
[revisions and read-after tokens](../remote/README.md#when-the-servers-reads-lag-its-writes-revisions-and-read-after-tokens)).
`pollLive` sends it with each polled row patch. A field with no number
column is refused where the source is made.

<!-- docs-check standalone
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { entity, source } from 'foldkit-remote-drizzle'
const items = sqliteTable('items', { id: text('id').primaryKey(), name: text('name').notNull(), revision: integer('revision').notNull() })
const Item = entity('Item', items)
-->

```ts
const ItemSource = source(Item, { revision: 'revision' })
```

A table whose revisions start again when a row is created again should send
none: the client keeps a deleted row's revision, and holds a row of that
revision or a lower one away.

Give the writer the same column and every update it lands moves the revision
on by one in its statement (once, beside `revisionTrigger` or an `expect` of
it) and sends it with the answer. A client whose pending increment landed
right after the row it read then takes the answer without reading the row
again. A declared update that names the revision itself, as a value, an amount or
a computed value, is refused where it is served.

<!-- docs-check standalone
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { entity, writer } from 'foldkit-remote-drizzle'
const items = sqliteTable('items', { id: text('id').primaryKey(), name: text('name').notNull(), revision: integer('revision').notNull() })
const Item = entity('Item', items)
-->

```ts
const ItemWriter = writer(Item, { revision: 'revision' })
```

### A collection read whole is bounded

A collection relation read with no window (`comments: true`) comes back as the
whole list of refs, which has no `hasNext` to say it was cut short. So the
Source reads at most `maxCollection` rows of it for one parent (100 unless
given) and refuses a read that finds more, naming the relation, rather than
sending the first 100 as all of them. The statement asks each parent for no
more than one past the bound, with a `limit` of its own (a correlated `in`
on SQLite, a lateral join on Postgres), and so does a window for its page.
With an index on the child's parent column followed by the relation's order
(by default the child's id; for a through table, its two columns in that
order), the database stops there, so a parent with a million children costs
what one with 101 does, on a read and on every tick of `pollLive`. Without
such an index it still reads and sorts every child of the parent to find the
first: index the relation you read. A collection that can grow without limit
is read with a window (next section); one the application knows is larger
but bounded raises the bound:

<!-- docs-check standalone
import { pgTable, text } from 'drizzle-orm/pg-core'
import { entity, many, source } from 'foldkit-remote-drizzle'
const posts = pgTable('posts', { id: text('id').primaryKey(), title: text('title').notNull() })
const comments = pgTable('comments', { id: text('id').primaryKey(), postId: text('post_id').notNull() })
const Comment = entity('Comment', comments)
const Post = entity('Post', posts, {
  relations: { comments: many(Comment, { foreignKey: comments.postId, localKey: posts.id }) },
})
-->

```ts
const PostSource = source(Post, { maxCollection: 500 })
```

The inverse side of a one-to-one reads one child.

## Windowed collection relations

A Selection can ask for a bounded connection instead of the full collection:

```ts
import { Selection } from 'foldkit-remote'

const PostView = Selection.make(Post, {
  id: true,
  comments: Selection.connection(Comment, {
    first: 10,
  }),
})
```

For several parent posts, the Source asks each parent for its own page **in one
SQL statement**: the requested page plus the extra row needed to determine the
boundary, with a `limit` per parent, as a collection read whole is bounded
above. The statement count does not grow with the number of parents.

The result carries:

```ts sketch
{
  refs,
  hasNext,
  hasPrevious,
}
```

`first` and `last` work per parent. `after` / `before` cursor pagination is only
accepted when the read targets one parent because a single cursor is ambiguous
across several parents.

When the client asks for another cursor page, Remote's reducer merges it onto
the stored relation page: `after` appends and `before` prepends.

## Query connections

Top-level Remote Queries compile to keyset pagination:

<!-- docs-check standalone
import { pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { entity } from 'foldkit-remote-drizzle'
const projects = pgTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  ownerId: text('owner_id').notNull(),
  createdAt: timestamp('created_at').notNull(),
})
const Project = entity('Project', projects)
-->

```ts
import { eq } from 'drizzle-orm'
import { Schema } from 'effect'
import { Query } from 'foldkit-remote'
import { query } from 'foldkit-remote-drizzle'

const ProjectsByOwner = Query.make('ProjectsByOwner', {
  Input: Schema.Struct({ ownerId: Schema.String }),
  Result: Query.connection(Project),
})

const ProjectsByOwnerSource = query(ProjectsByOwner, {
  entity: Project,
  orderBy: [
    { key: projects.createdAt, direction: 'desc' },
    { key: projects.id, direction: 'desc' },
  ],
  where: input => eq(projects.ownerId, input.ownerId),
})
```

`query` takes no type arguments. The input is the descriptor's, and a source
whose `where` or `orderBy` reads nothing of the principal fits any server's. A
source that does read it says so on the parameter,
`where: (input, principal: Principal) => …`, and is then a source for a server
of that `Principal` only; a server with another principal refuses it at the type.

### A query that carries its own meaning

When the descriptor was declared with
[`Query.define`](../remote#queries-and-pagination), its body already says which
rows and in what order. Register the source and say no more:

<!-- docs-check standalone
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Schema } from 'effect'
import { Entity } from 'foldkit-entity'
import { bind, query } from 'foldkit-remote-drizzle'
const Post = Entity.define('Post', Schema.Struct({ id: Schema.String, slug: Schema.String }))
const posts = sqliteTable('posts', { id: text('id').primaryKey(), slug: text('slug').notNull() })
const PostBinding = bind({ Post }, { Post: { table: posts } }).Post
-->

```ts
import { Expr, Order } from 'foldkit-entity'
import { Query } from 'foldkit-remote'

const PostsBySlug = Query.define('PostsBySlug', { slug: Schema.String }, ({ input }) =>
  Query.from(Post).pipe(
    Query.where(Expr.eq(Post.fields.slug, input.slug)),
    Query.orderBy(Order.asc(Post.fields.id)),
  ),
)

const PostsBySlugSource = query(PostsBySlug, { entity: PostBinding })
```

The binding is what knows which column holds which field, so nothing in the
body names a table and the same body could be compiled by something else. Every
field the body reads — in a predicate or in its ordering — is checked when the
source is registered, so a server that starts is a server whose queries can be
answered, rather than one that fails on whichever request first runs this query.

**The body's order is tie-broken by the id.** A body says what the rows mean,
not how a cursor walks them, so an order that does not already end on the id
gets it appended, exactly as a computed `orderBy` does. A literal `orderBy`
written here is this binding's own and stays as given.

Three things are worth being exact about:

- **A body never widens what a principal may see.** The compiled predicates,
  this server's own `where`, and the binding's `visible` rule are conjoined. A
  body is the application's question; authorization stays where it was.
- **A `where` given here is added to the body, not put in its place.** A binding
  can narrow a query it did not write.
- **An `orderBy` given here does replace the body's**, because ordering is one
  decision and a connection pages on exactly one of them.

`Query.make` is unchanged and still the right declaration when the meaning of a
query lives on this side; such a descriptor has no body, and `orderBy` is then
required as before.

The Drizzle query source takes your Remote Query descriptor (input and result
entity), applies `where` and a stable total order, and returns a `QueryPage`
with edges and explicit boundaries.

`orderBy` must be non-empty and should form a stable total order. Add a unique
tie-breaker such as the id.

### A body that reads other rows

A body over Entities bound together with `bind` may read across their `one`
relations, with `Expr.path` and `Expr.exists` from `foldkit-entity`:

<!-- docs-check standalone
import { Schema } from 'effect'
import { Entity, Relation } from 'foldkit-entity'
const User = Entity.define('User', Schema.Struct({ id: Schema.String }))
const { Post, Follow } = Entity.relate(
  {
    User,
    Post: Entity.define('Post', Schema.Struct({ id: Schema.String })),
    Follow: Entity.define('Follow', Schema.Struct({ id: Schema.String, followerId: Schema.String })),
  },
  { User: {}, Post: { author: Relation.one(User) }, Follow: { followee: Relation.one(User) } },
)
-->

```ts
import { Expr } from 'foldkit-entity'
import { Query } from 'foldkit-remote'

// Posts whose author the reader follows.
const FollowedPosts = Query.define('FollowedPosts', { me: Schema.String }, ({ input }) =>
  Query.from(Post).pipe(
    Query.where(
      Expr.path(
        Post.relations.author,
        Expr.exists(Follow.relations.followee, Expr.eq(Follow.fields.followerId, input.me)),
      ),
    ),
  ),
)
```

Each relation followed compiles to a scalar subquery, and an exists to
`exists (select 1 …)`, each **under its table's `visible` rule** for the
request's principal, resolved once per request. A row the reader may not see
is not there: a path to it reads null, and an exists does not find it. Neither is
a row there where the body reads a member of it that a guard's Read rule hides
from that reader, the link it is found by among them; and a row the body lists is
left out where the reader may not read the link the body follows from it. Name
the member in `discloses` where telling it is meant.

Checked at registration: each relation on the way is stored on its owner's
own table (`{ field }`), and each Entity is bound beside this one. A path may come
back to a table it has been through, as a folder's to its parent folder does:
each table opened on the way has a name of its own in the SQL (`foldkit_1`,
`foldkit_2`), so `entity` and `bind` refuse a table of yours that has such a name.
SQL you write by hand in `visible` gets no such names: where it opens its own
table again, give that an alias. A guard's rules are held to the same: a Read
rule where `source` or `query` is made over its binding, and an Update or Delete
rule where `GuardServer.writer` is, and an invariant where `writer` is. A write's
`when` takes no path yet, and is refused one where it is registered.

### What a rule reads of a column

A condition can be judged twice: in SQL by the server, and in memory by a client
that holds the row or by a guard. Both must judge the same value. So a rule reads
a column as the value your server sends of it, not as the database stores it. A
`timestamp` holding `00:00:00.1234` is sent as `…:00.123Z`, and equals that in SQL
too.

A comparison with a value the column can hold is asked of the column itself, so an
index on it still serves: numbers, text, a uuid, an enum's labels, and a date or
timestamp your driver gives as a `Date`. These are compared by a value worked out
from the column, which an index on the column does not serve:

| Postgres column | To have an index serve |
| --- | --- |
| `numeric` read as a number | make one on `(price::double precision)`, or use `double precision` |
| `numeric` read as text | make one on `(price::text)` |
| `time` | make one on `(at::text)` |
| `date` or `timestamp` read as text | read it with `mode: 'date'` under `Schema.DateFromString` |
| any of the above, a uuid or an enum, in a list of more than 20 values | ask for fewer at a time |

Inside `Expr.exists` no index on such a column serves: there only an index on the
link's column does.

Some columns have no such reading. A rule over one is refused where the query,
source or writer is made, and the error names the column and what to declare:

| Column | Why a rule cannot read it | Declare instead |
| --- | --- | --- |
| `timestamp` with time zone, read as text | the text changes with the session's time zone | `mode: 'date'` with `Schema.DateFromString`, or a `timestamp` without a zone that holds UTC |
| a column read as a `Date`, under `Schema.Date` | it is not sent as text | `Schema.DateFromString` |
| Postgres `real` | it holds fewer digits than the number sent | `double precision` |
| `char(n)`, `citext` | the database ignores padding or case, and evaluation does not | `text` |
| SQLite `numeric`, read as text | the database compares it as a number | `text`, or `mode: 'number'` with a number Schema |

You may still select such a column, ask whether it is null, copy it to another of
its type, and order by it with no collation declared. That order is the database's
own, which a client does not work out for itself. An order that declares a
collation is refused.

Some limits come from the driver. A `Date` cannot hold Postgres's `infinity`, and
Drizzle reads a `timestamp` from before the year 100 as another year: a rule still
matches such a row by the database's meaning, but what you read of it is wrong.
Read the column as text if it holds either. A time from before the session's zone
had whole minutes (Kolkata before 1906) is read as null.

### Sorting by what the user chose

Put the sort in the query's body, where the client reads it too:

<!-- docs-check standalone
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Schema } from 'effect'
import { Entity } from 'foldkit-entity'
import { Query } from 'foldkit-remote'
import { bind, query } from 'foldkit-remote-drizzle'
const Post = Entity.define(
  'Post',
  Schema.Struct({ id: Schema.String, title: Schema.String, createdAt: Schema.String }),
)
const posts = sqliteTable('posts', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  createdAt: text('created_at').notNull(),
})
const Db = bind({ Post }, { Post: { table: posts } })
-->

```ts
import { Order } from 'foldkit-entity'
import { Sort } from 'foldkit-crud'

const PostSort = Sort.make(['title', 'created'])

const PostsQuery = Query.define('Posts', { sort: PostSort.Schema }, ({ input }) =>
  Query.from(Post).pipe(
    Query.orderBy(Order.chosen(input.sort, { title: Post.fields.title, created: Post.fields.createdAt })),
  ),
)
query(PostsQuery, { entity: Db.Post }) // the body's order, resolved per request
```

The compiler resolves the chosen field for each request's input and ends the
order on the id. An input naming no order the body offers is refused as a query
error, the request's mistake. A body that declares its order refuses an
`orderBy` here: two orders would let the server sort one way while the client
places rows another.

A `Query.make` descriptor has no body, so its `orderBy` may read the query's
input, as `where` does:

<!-- docs-check
const PostsSearch = Query.make('PostsSearch', {
  Input: Schema.Struct({ search: Schema.String, sort: Schema.Literals(['title', 'id']) }),
  Result: Query.connection(Db.Post),
})
-->

```ts
import { like } from 'drizzle-orm'

query(PostsSearch, {
  entity: Db.Post,
  where: ({ search }) => (search === '' ? undefined : like(posts.title, `%${search}%`)),
  orderBy: ({ sort }) =>
    sort === 'title'
      ? [{ key: posts.title, direction: 'asc' }]
      : [{ key: posts.id, direction: 'asc' }],
})
```

- `sortTerms(sort, { title: posts.title, created: posts.createdAt })` turns the
  state `foldkit-crud`'s `Sort` makes (`{ by, direction }`, or `null`) into order
  terms: `orderBy: ({ sort }) => sortTerms(sort, { ... })`. A name the map lacks,
  or no sort, is no terms, which orders by id.
- The input should name an order (`'title'`), never a column. With
  `Order.chosen` the body maps each name to a field; with `sortTerms` the server
  does.
- The input is part of a connection's identity, so each order is its own
  connection with its own cursors. A cursor from one order never pages another.
- A computed order that leaves the id out is tie-broken by it, ascending, since
  what a user sorts by is rarely unique. An empty computed order is the id's.
- Where a text id column finds `a` and `A` equal (SQLite's `NOCASE`, a Postgres
  collation that is not deterministic), the id is followed by the id by letter
  (`collate binary`, `collate "C"`), so both rows are in a page. Every text id is
  ordered so, as the table does not say its collation here. An index that holds the
  order down to the id still serves the page: the plan shows a sort of the last key,
  which puts in order only rows equal in all before it.
- On Postgres an id or a link of a type this package does not know (`citext`, or
  another `customType`) is told apart by its text, `cast(id as text) collate "C"`,
  as `collate "C"` alone changes nothing for `citext`. The column's index still
  serves it. A body's order or rule that reads a `citext` column is refused.
- An id is the text you are sent, on a page, in memory and in a write alike. So where
  Postgres finds two texts equal, they are two ids: `1` and `1.0` of a `numeric`, a day
  and 24 hours of an `interval`, and `5` is no id of a `money` row that holds `$5.00`.
  Read as a number (`mode: 'number'`, or a `customType` with a `fromDriver`), a
  `numeric` `1` and `1.0` are one id, as you are sent `1` for both. A primary key on such
  a column keeps the two from standing in one table, but not a link from holding the
  other text: such a link points at no row.
- A body term's collation is compiled with it, in the `ORDER BY` and the
  keyset alike: `binary` as `COLLATE BINARY` (SQLite) or `COLLATE "C"`
  (Postgres; a `uuid` or a number takes none and keeps its own order),
  `asciiFold` as `COLLATE NOCASE` or `lower(x COLLATE "C")` (folded under
  `"C"`, so only ASCII letters fold), and a locale as
  `COLLATE "name"` on Postgres; SQLite, which has no locales, refuses one.
- Where rows without a value go is said on every term and compiled as
  `NULLS FIRST`/`NULLS LAST`, so a nullable column sorts and pages the same on
  SQLite and Postgres. The default is Postgres's (last ascending, first
  descending); a body's term says otherwise with
  `Order.asc(field, { nulls: 'first' })`, and an `orderBy` term here with
  `nulls: 'first'`. A column the table declares not null has no nulls to
  place, so its term says nothing: SQLite sorts the last term of an order
  whose terms place nulls against its own default, even where an index holds
  the order, so a page ordered `…, id` would sort its ties. An index that
  matches the order, its directions included (`(owner, created desc, id)` for
  newest first with ties by id), then serves the whole page.

A page's cursor is where it ended: the order's key values at its last row, the
id among them (`k:[...]`). The next page's keyset predicate is built from those
values, so "load more" carries on after the last row read was deleted, stopped
matching, or moved, from where the page ended. A cursor is client input, and
is refused unless it holds exactly one key value (text, a number, a boolean,
null, or a tagged date, bigint, or `Infinity`, `-Infinity` or `NaN`, which JSON
would write as null) for each term of the order it pages. A page whose keys
JSON cannot carry ends on a cursor naming its row's id (`k:{"id":...}`), and the
next page reads that row's keys as they are then; one whose row is gone fails
rather than restarting at page one. Ask for the next page with the
cursor the last one ended on, `after: page.end.cursor`. A bare id is refused:
any text may be a row's id, that of another reader's cursor too. A relation's cursor is likewise
the whole key of its last ref (`Comment:c1`), never the id alone.

A cursor holds what the row holds, which can be more than you read of it. A
Postgres `timestamp` keeps microseconds and a JavaScript `Date` milliseconds; a
`numeric` or a wide `bigint` has digits a number drops. So dates, times and
numbers go into the cursor as the database writes them, whatever the session's
`TimeZone`, `DateStyle` or `extra_float_digits`, and are compared as the
column's own type, which leaves the order its index. A cursor whose value the
column cannot hold is refused before the database is asked. Two kinds of order
are carried as your driver reads them, with no such check: SQL of your own, and
a Postgres type outside numbers, text, booleans, enums, uuids, dates and times
(`interval`, `inet`).

A key cursor carries those values to the client as they are stored. Ordering
already tells a reader how rows compare by a field; the cursor tells them the
value at each page's end. So an order by a field the source does not serve is
refused when the server is made, and one by a field this reader may not read is
`Forbidden` ([what an order or a filter
tells](https://github.com/doeixd/foldkit-plus/blob/main/packages/remote-server/README.md#what-an-order-or-a-filter-tells)).
That holds for an `orderBy` given here too, by the field each column is bound
to; a column no field is bound to is served by none.

To order by such a member all the same, name it, as a member or a column:
`query(Cheapest, { entity: Db.Part, discloses: [Part.fields.cost] })`. Its
readers then learn the order and no value: the page ends on a cursor that names
its row, and a cursor that holds values is refused. A page ordered by SQL of
your own (`sql`…``) ends on such a cursor too. It is held to the columns you
interpolate (`sql`abs(${parts.margin})``). A column you spell out in the SQL's
text is not seen, so nothing checks what it tells: interpolate every column you
order by, and name in `discloses` each one your readers are not shown.

Client-supplied windows are bounded: the default page size is `20`, the default
maximum is `100`, and malformed combinations such as `after + before` or
`first + last` fail rather than being guessed.

### Does an index serve each page?

Every filter and order a client can ask for is declared, so whether the
database can serve them is a question a test can ask before production does.
`queryPlans` runs a first page and a later one of each source, for every order
a body lets its reader choose, and asks the database how it plans each:
`served` reads the page in order from an index and stops at its end; `sorted`
reads every matching row and sorts them first, on every request.

<!-- docs-check standalone
import { Schema } from 'effect'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Entity, Expr, Order } from 'foldkit-entity'
import { Query } from 'foldkit-remote'
import { bind, query, type DrizzleDatabase } from 'foldkit-remote-drizzle'
import type { Layer } from 'effect'
const Post = Entity.define('Post', Schema.Struct({ id: Schema.String, slug: Schema.String }))
const posts = sqliteTable('posts', { id: text('id').primaryKey(), slug: text('slug').notNull() })
const Db = bind({ Post }, { Post: { table: posts } })
const PostsBySlug = Query.define('PostsBySlug', { slug: Schema.String }, ({ input }) =>
  Query.from(Post).pipe(Query.where(Expr.eq(Post.fields.slug, input.slug)), Query.orderBy(Order.asc(Post.fields.id))),
)
const PostsBySlugSource = query(PostsBySlug, { entity: Db.Post })
// A database migrated as production is, with a few rows seeded.
declare const DatabaseLive: Layer.Layer<DrizzleDatabase>
declare const expect: (value: unknown) => { toEqual(expected: unknown): void }
-->

```ts
import { Effect } from 'effect'
import { queryPlans } from 'foldkit-remote-drizzle'

const plans = await Effect.runPromise(
  queryPlans([{ source: PostsBySlugSource, input: { slug: 'hello' }, principal: null }]).pipe(
    Effect.provide(DatabaseLive),
  ),
)
expect(plans.filter(plan => plan.verdict === 'sorted')).toEqual([])
```

Each plan carries the statement and the database's own lines, which say which
index it used. It asks the database rather than reading the indexes, because
what serves an order turns on what the dialect knows:

- **The index matches the order's directions,** the id tie-break's included:
  newest first with ties by id is `(owner, created desc, id)`, not
  `(owner, created, id)`.
- **On Postgres a text key's index column says `collate "C"`,** as the
  compiled order does (it is what lets a client place rows as the server
  orders them). An index column of the default collation cannot serve it,
  even on a database whose default is `C`: Postgres sorts the ties
  (`Incremental Sort`). `(owner, created desc, id collate "C")` serves it.

Run it over a database migrated as production is, and seed a few rows: the
rows decide whether there is a later page to plan, and on SQLite which index
the planner picks. Only sources made by `query` are planned.

### An operator the application implements

A primitive operator (`Expr.operator` without `definedAs`) is a question each
interpreter answers its own way, so a binding runs it by two tables: SQL for
what the database runs, memory for what the server decides without it (a
predicate over the input alone, a write's miss explained, an insert's
invariants judged). `bind` takes both for the whole domain, each its kernel
(`Text.startsWith`) when not given:

<!-- docs-check standalone
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Schema } from 'effect'
import { Entity } from 'foldkit-entity'
const Project = Entity.define('Project', Schema.Struct({ id: Schema.String, name: Schema.String }))
const projects = sqliteTable('projects', { id: text('id').primaryKey(), name: text('name').notNull() })
-->

```ts
import { sql } from 'drizzle-orm'
import { Expr, Operators } from 'foldkit-entity'
import { DrizzleOperators, bind } from 'foldkit-remote-drizzle'

const above = Expr.operator('acme.above', {
  input: [Schema.Number, Schema.Number],
  output: Schema.Boolean,
})

const Db = bind(
  { Project },
  { Project: { table: projects } },
  {
    operators: {
      memory: Operators.merge(
        Operators.kernel,
        Operators.memory(Operators.implement(above, (value, floor) => value > floor)),
      ),
      sql: DrizzleOperators.merge(
        DrizzleOperators.kernel,
        DrizzleOperators.make(
          DrizzleOperators.implement(above, ({ args: [value, floor] }) => sql`(${value} > ${floor})`),
        ),
      ),
    },
  },
)
```

An implementation is given its arguments compiled and the dialect. An operator
that compares text itself (`collation: 'required'`) is given its text arguments
folded under the call's collation (`asciiFold` lowers ASCII letters, `binary`
leaves them), so none comes beside them. It must agree with the memory
implementation, nulls included. `Text.startsWith`, `Expr.add` and `Expr.sub`
are metakit's own operations, which carry their SQL: `DrizzleOperators.kernel`
holds none, and an implementation of one is refused. The compiler adds what SQL
cannot say for itself:

- On Postgres, a literal or input argument the operator takes as a number or a
  boolean is cast (`cast($1 as integer)` while the value fits one, so a function
  taking one resolves, and `bigint` past 32 bits, which `Schema.Int` admits;
  `double precision`; `boolean`): Postgres reads an
  untyped parameter as text, and refuses `$1 + $2`. On SQLite an integer is cast
  where the operator takes integers alone (`cast(? as integer)`), since a driver
  binds every number as a real one: `7 / 2` is then 3, as it is of two integer
  columns and on Postgres. A number that may hold a fraction is not cast there,
  and a boolean is bound as 1 or 0, as SQLite stores one.
- A call whose result is text, compared with a value, is compared under the
  call's collation.
- Text holding NUL given to an operator is refused, as SQL text cannot hold it
  portably.

A binding that cannot run an operator is refused where it would be needed,
naming the operator and the table that lacks it: a query where it is
registered, an invariant where the writer is built, a write's `when` where
`RemoteServer.write` registers it. `GuardDrizzle.visible(Policy, entities, {
operators })` checks Read rules against the SQL table it is given, since it is
built before `bind`. The client runs the same memory table through
`Remote.make({ operators })`.

A body may order by a call whose result orders alike everywhere: a number, or
text under `binary` or `asciiFold`. The call is compiled as an expression under
its collation, selected beside each row, and pages by its value as a column
does, so a cursor resumes after the last row read on SQLite and Postgres alike.
Nothing indexes it for you: a list that must page fast over many rows wants an
index on the expression. An order term is `{ key, direction, nulls?, collation? }`,
where `key` is a column or a Drizzle `SQL` expression; an expression says its
collation in its own SQL, and one given beside it is refused.

The two implementations must agree, and the conformance helper is how to show
it: `compileCall(call, binding, name)` compiles one call of literals as it
would in a body, which a runner selects (`select <call> as value`) and hands
to `Conformance.operator` from `foldkit-entity/conformance` beside the memory
table's, over generated calls with null, NUL, mixed case under each collation
and astral text. `test/operatorConformance.test.ts` runs `Text.startsWith`
and an application's `concat` that way on SQLite and Postgres.

## Computed fields

The built-in computed field is a count over a collection relation:

<!-- docs-check standalone
import { pgTable, text } from 'drizzle-orm/pg-core'
import { entity, many } from 'foldkit-remote-drizzle'
const posts = pgTable('posts', { id: text('id').primaryKey(), title: text('title').notNull() })
const comments = pgTable('comments', { id: text('id').primaryKey(), postId: text('post_id').notNull() })
const Comment = entity('Comment', comments)
-->

```ts
const Post = entity('Post', posts, {
  relations: {
    comments: many(Comment, {
      foreignKey: comments.postId,
      localKey: posts.id,
    }),
  },
  computed: {
    commentCount: { relation: 'comments' },
  },
})
```

`commentCount` becomes a Remote number field. Its `relation` names a `many` or
`manyToMany` relation of the same binding; any other name is a type error, as
well as a refusal when the binding is made. The Source runs a grouped
`count(*)`, including the relation's static `where` and principal policy. The
count is the total relation count, not the current page count.

Other aggregate shapes are intentionally not a generic compiler yet.

## Mutations

A mutation declared as a `Write` (`Mutation.write(name, Write.update(input,
{ id }))`) needs no handler: `writer(binding)` lands it in the binding's table,
and `RemoteServer.write` serves it.

```ts standalone
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Schema } from 'effect'
import { Entity, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { bind, source, writer } from 'foldkit-remote-drizzle'

const Project = Entity.define('Project', Schema.Struct({ id: Schema.String, name: Schema.String }))
const projects = sqliteTable('projects', { id: text('id').primaryKey(), name: text('name').notNull() })
const Db = bind({ Project }, { Project: { table: projects } })

const EditProject = Mutation.write(
  'EditProject',
  Write.update(Entity.input(Project, Schema.Struct({ id: Schema.String, name: Schema.String })), {
    id: 'id',
  }),
)
const Server = RemoteServer.make({
  entities: [source(Db.Project)],
  mutations: [RemoteServer.write(EditProject, writer(Db.Project))],
})
```

It is one `update ... returning` of the row by id, each field's column set to
the value as the store encodes it, and only the keys the client named when it
named some, so two authors editing different fields of a row both land. The
written fields answer as the mutation's patch. A write that `expect`s a revision
is guarded by that column and moves it on by one in the same statement: of two
writes made from one revision, the second finds no row and is refused as a
conflict. A JSON column may be expected too, or a Postgres `point`: SQL has no
equality that finds the value your client was sent, so the row is read first and
judged as it is read, and the write lands only while the row still stores that.
A write that expects none, to a row that is not there, fails. A write's `when`
is compiled into the same statement's `WHERE`, beside the id and the revision,
so it holds of the row the write changes, on SQLite and Postgres alike. When
nothing was written, the row read back says why: gone, moved on (a conflict), or
else not holding the precondition (unmet). A row that already holds every value
the write sets is the retry of one that landed, and answers as written. An
increment adds the amount to the column in the same statement, by the sum
`Expr.add` makes: one past the safe integer range (±(2^53 − 1)) writes nothing
and is refused as invalid, by the field, as it is in memory. So is any
update of a row at the last revision there is, 2^53 − 1. The sum is in the answer. Over a
column that holds integers (SQLite `integer`; Postgres `integer`, `smallint`,
`bigint` read as a number) its amount must be `Schema.Int`, whatever the field
is declared as: Postgres refuses a fraction there and SQLite would store it, so
the writer refuses the write where it is served. For a write with one, neither
recognition applies: a row a revision on could hold another client's increment,
so a retry is a conflict and the field moves once. A computed assignment is its
compiled computation in the same `set` (`computationSql`, its operators by the
binding's SQL table, its values cast as a call's arguments are), held to a retry
as an increment is, and its operators are checked where the write is served. A
binding with a `visible` rule reads the answer back through it: the row as its
writer may now see it, or, when the write hid it from them, a deletion.

An insert is one `insert ... on conflict do nothing returning` under the id the
client chose. An id already taken is refused as `Refusal.taken` (a 409 over
HTTP), with one answer whatever the row there holds, since comparing it with
the insert would tell the asker what it holds; only a
[ledger](#a-ledger-a-retry-is-never-applied-twice) tells a retry from another
create of that id. A delete is one `delete` by id, guarded by the revision when
it expects one; a row already gone is gone.

**A delete takes what the domain says goes with it.** A row pointing at the
deleted one through a relation declared `Relation.one(Post, { onDelete:
'cascade' })` is removed too, and so on from it (a reply's replies, the likes
of each), by the writer itself in the transaction that deletes, or on D1 in
the same `batch`. What each removal will take is read first. Then the delete is
judged once, over the rows as they were: the row named is there and holds its
revision, `when` and guard. Then the rest go, leaves first, and the row itself. A
delete that missed is undone whole, on D1 by failing its batch. Rows that point at
each other in a circle, or at themselves, each go once and are named once. A
delete is answered as done only where the store reports removing the rows it read:
if a row was linked meanwhile, or a trigger kept one, it is undone and refused. It holds on a store without foreign keys (sql.js, a
connection without `pragma foreign_keys = on`). The writer answers what it
removed that the principal may see (`visible`) as the `cascaded` of
`DeleteOutcome.Deleted`, which `RemoteServer.write` names as deleted, re-reading what
each pointed at. What it removed that they may not see is in `unseen`, which a live hub is told
of and no answer carries. The client predicted the same over the rows it holds. Every
Entity a cascade reaches is bound beside it (`bind`), with its relation stored
on its own table (`{ field }`); a cascade that comes back through another
Entity is refused where the writer is made. `bind` refuses a table whose
foreign key on such a column says otherwise: one that cascades where the
relation does not declare it, and one that does not where it does (the
writer removes its own rows, so the foreign key must agree).

**A delete refuses a row the domain says must stay.** A row pointed at
through a relation declared `Relation.one(Topic, { onDelete: 'restrict' })`
is not deleted: the delete statement itself holds `not exists` of another row
pointing there (a row's link to itself goes with it, and refuses nothing), so no check runs apart from the delete (but see below for
Postgres). A miss then reads whether such a row is there, and answers
`DeleteOutcome.Referenced`, which `RemoteServer.write` sends as
`Refusal.referenced` (its `entity` and `relation`), a 409. It names the relation and
none of the rows, which the deleter may not see; a guard judges the
deleter's own `Delete` rule first, so only someone allowed to delete learns
even that. The restricting relation is bound beside it, stored on its own
table, and a foreign key on it says `restrict` or `no action`, or nothing. A
cascade that would take rows of an Entity something restricts is refused
where the writer is made: restrict the root, or cascade those pointers too.

**A delete clears the links the domain says point nowhere after.** A row
pointing at the deleted one through `Relation.one(Folder, { optional: true,
onDelete: 'setNull' })` stays, with its link set to null, in the transaction
(or D1 batch) that deletes, once the delete is judged, so a delete that missed
clears nothing, and a `when` that reads such a link reads it as it was. A row
the same delete removes, the row named among them, is not cleared or held to the
rules of a clear. The
writer answers the cleared rows the principal could see before the clear
(their `visible` may read the link) as `DeleteOutcome.Deleted({ cleared })`, and `RemoteServer.write` reads them
again for the answer, so a page holding one sees its link gone. `delete`
takes `clearing`, each Entity's rules for unlinking such a row as a
`ClearRequirement`, what it must hold before the clear, what after, and what with one link `kept`
where the delete clears several of that row: Guard's `GuardServer.writer` hands over the row's
`Update` rule and the relation's `Unlink` rule, given the Entity in
`children`, and the writer refuses the whole delete as `Forbidden` where a
row it would clear does not hold them (unknown counts as not), or no longer does
once its link is null, which undoes the delete, naming the
Entity and none of the rows. A clear is held to the cleared row's
invariants too, judged with each cleared link null: where one would break
(unknown counts as broken), the row keeps the one it points at, and the
delete is refused as `DeleteOutcome.Referenced` for that relation, as a
restriction is, naming neither the rows nor the invariant. A cascade into an
Entity whose links something clears is refused where the writer is made.
`bind` refuses a foreign key that sets null (or a default) on a relation that
does not declare `setNull`, since the store would clear links no client
foresaw. One that refuses the delete (`restrict`, `no action`, or no
`onDelete`, the default) is let through on a relation that declares nothing:
the delete then fails as a database error, not `Referenced`, so declare
`onDelete: 'restrict'` to have it answered, also where the link is written while
the delete runs.

**A link through such a relation points at a row.** An insert or update
that sets a link through a relation declared `onDelete` writes it only while
the row it points at is there, in the statement that writes
(`checksTargets`), and otherwise answers `Invalid` with the relation's key
as the path. A taken id is still answered as taken. A new row may point at
itself, as the root of a tree does: it is there once it is written.
Where a guard's `Update` rule
reads another row and the link moves, the answer is the rule's `Forbidden`:
telling the two apart would say which ids exist.

**An update is undone where it leaves a row its rule refuses.** A guard's
`Update` rule that reads another row is judged in the statement that writes, and
again over the rows as they are after it. Both run in one transaction, in a
savepoint of the one you opened, or on D1 in one batch; a synchronous SQLite
driver runs both with nothing awaited between them. With a ledger, an undone
update leaves no record. `neon-http`, `xata-http` and `pg-proxy` have no
transactions, so such an update fails there with nothing written: on Neon use
`drizzle-orm/neon-serverless`.

**On Postgres, keep the foreign key.** A cascade, a restriction, a clear or
a link the writer holds alone sees what had committed when its statement
ran. On SQLite and D1, which write one transaction at a time, that is
everything. On Postgres at read committed a link committed while the delete
runs is not seen, and would outlive its target, so `RemoteServer.write`
refuses such a delete, and such a link, through `writer(binding)` there,
naming the relation, what it needs and the store. It registers where the
table's foreign key holds the relation, one on the link's column that
references the target's id (`on delete cascade`, `restrict` or
`no action`, or `set null`, as the relation declares, which `bind` checks
against it), or with `isolation: 'serializable'`, where the link's write
reads the row the delete removes, so one of the two is refused.

Where the foreign key holds it and the delete commits while the link's write
runs, that write is refused as any link to a row that is not there is:
`Invalid` with the relation's key as the path, or the `Forbidden` of a guard's
`Update` rule that reads another row. Postgres says which constraint failed and
the writer looks up its column. In a transaction you opened, a write that sets
such a link runs in a savepoint, so your transaction goes on. Any other
constraint, one over several columns included, fails as a database error.

**Two writes that get in each other's way are both answered.** Postgres undoes one
of them, and nothing of it is stored: to end a deadlock (SQLSTATE `40P01`), or
because a row was linked to the one a delete removes just after the delete looked
for such rows (`23503`, or `23001` where the key says `on delete restrict`, from a
foreign key that holds a relation you declared `onDelete`). The writer runs that write again, up to eight times, and answers what
is true then (it pauses before each run, 4 ms at first and twice as long each time, and holds no
connection while it waits): a cascade takes the new row too, a restricted delete says
`Referenced`, and a link to a row deleted meanwhile says `Invalid`. An increment is
added once and a ledger records the write once, since the undone run left neither. If
the eighth is undone too, about a second after the first by the pauses alone, nothing is
stored: the write fails as a database error, and a `WriteUndone` [diagnostic](#diagnostics)
says how often it ran and for how long.

Inside a transaction you opened (`databaseLayer(tx)`) the write runs once and fails as a
database error, because Postgres has undone everything in your transaction: run
the whole of yours again. `isSerializationFailure(error)` says whether an error, or
its cause, is a deadlock or a serialization failure. If you set a `lock_timeout`, a
write that reaches it fails and is not run again, so it waits no longer than you
allowed.

`writer(binding, { isolation: 'serializable' })` runs each write in a
serializable transaction it opens itself, whatever level your database is set
to. Its driver must have transactions: `neon-http`, `xata-http` and `pg-proxy`
have none, and a write through one fails, saying so. On Neon use
`drizzle-orm/neon-serverless`, or leave the option out and declare the foreign
key. Postgres rolls
such a transaction back when another ran beside it in a way no order explains
(SQLSTATE `40001`); nothing is stored, and the writer runs the write again as it
does after a deadlock.
At either level only the writer's own statements run again, with your binding's `visible` and a
parent lock's `onWrite`, never the handler or anything else you run around the
write. What Postgres does not roll back happens each time: a sequence moves on,
and a trigger that calls out of the database calls again.
Inside a transaction you opened (`databaseLayer(tx)`) it writes in yours, and
fails if yours runs at a lower level, naming both: open it with
`{ isolationLevel: 'serializable' }`. There running it again is yours to do;
`isSerializationFailure(error)` says whether an error, or its cause, asks for it.

**At Postgres's default level an update locks the rows its rule read.** A guard's
`Update` rule may read other rows: a folder's owner, say, for a note in it. The
writer locks those rows (`select … for share`) until the update commits, the ones
the rule read before the write and the ones it reads after. Someone who would
change or delete one waits. Two updates under one folder do not wait for each other.

- The database user needs the right to update those tables, as Postgres asks of
  `for share`. Without it the update fails as a database error.
- A lock holds a row that is there. A rule that holds because a row is missing
  (`Expr.not(Expr.exists(…))`, or `Expr.isNull` of another row's field) is not
  locked for, since someone may add the row meanwhile. Neither is one that gives
  another row's field to an operator of yours.
- A delete's rule is judged in the statement that deletes, and locks nothing more.
- A writer with `isolation: 'serializable'` or a `parentLock` takes none of these
  locks.

`RemoteServer.write` registers an update whose rule these locks hold. For a rule
they do not hold, and for a delete whose rule reads another row, it throws where you
register the write, naming the part of the rule: make that writer with
`isolation: 'serializable'` or a `parentLock`.

Where the locks hold your rule, prefer them for the steadier time. We sent 40
updates at once under one folder, in three runs of our tests on Postgres. With the
locks no update ran twice, and all 40 took 223 to 286 ms. In serializable
transactions they took 136 to 1,553 ms and ran 40 to 167 times. Which is faster
depends on how many Postgres undoes, and that depends on how it reads the table and
on timing.

**A cascade takes no row its deleter may not delete.** `delete` takes
`cascading`, each Entity's `Delete` rule as a `CascadeRequirement` (Guard's
`GuardServer.writer` hands them over), and judges it before anything is
written, over every row the cascade would take through a
relation that holds rows to their own rule (`authorizedBy: 'child'`, the
default): `not exists` a row that does not hold it. A rule unknown for a row
(a null it compares) refuses it. Refused, the row stays, so nothing after it
goes, and the writer fails `Forbidden`, naming the Entity, never the row. A row reached only through `authorizedBy: 'parent'` is
not judged, and a requirement for an Entity the delete takes nothing of under
its own rule is refused as its caller's mistake. A writer given none judges
nothing: without a guard there is no rule.

**A retry is safe without a request log.** A guarded write whose answer was
lost is sent again with the same revision, and the guard misses. The writer
then reads the row: one revision past the expected one and holding exactly
these values means this write landed, and the row answers; anything else is a
conflict. A record is compared by value, so one that Postgres `jsonb` hands back
with its keys in another order is the one you wrote. A field the write stamps from its clock (`Entity.sets` with
`Expr.now`) is left out of that comparison, since each attempt stamps it anew.
A guarded delete that finds no row succeeds. (Two clients writing identical
values from one revision are not told apart, which leaves the row as both
asked.)

### Invariants: the row a write leaves

The invariants of the Entity a write is declared on (`Entity.invariant`) are
judged, whether `bind` or `entity` made the binding, over the row a write would
leave, in the statement that writes it. Each
is compiled into the update's `WHERE` with the fields the write sets read as
their new values, typed as their columns are, each incremented field as its column moved by the amount and
each computed one as its computation; every other field is its column. So `quantity = 3` against `reserved <= quantity`
is `… where id = ? and reserved <= 3`, and a `reserved` another writer raised
after the client read the row is judged too. A row whose invariant comes to SQL's
unknown (a null) is not written, as a `WHERE` drops it.

An insert has no row yet: its values, with its id, are judged before it is
written. `RemoteServer.write` refuses an insert that leaves a field an invariant
reads unset, since a default the writer cannot see would decide it.

A write that would break one is refused as `Invalid`, naming the first that
fails and its path. When nothing was written, the row read back says why in this
order: gone, moved on (a conflict), not holding the precondition (unmet), then
breaking an invariant. A row already holding what the write sets is answered as
written, as the retry of a write that landed finds it: writing it again changes
nothing, so it is judged as a row and not as a change. A write that repairs a
row already invalid is judged by the row it leaves, so it lands. An invariant the database cannot compile is
refused where the write is served, not at the first request, and through `bind`
already where the writer is made. A handler's writes, and raw SQL, are not
judged by the writer.

A link and a field stored in one column (`author` beside `authorId`) are one
value, and so are two fields: whichever a read or a write names, the rules of both
are judged, the invariants here and
[the rules of `foldkit-guard`](../guard/README.md#two-members-stored-in-one-column).
A write that
gives them two values is refused, naming the field (a link the input leaves out
points at nothing, which is a value), and one that moves or
computes either beside the other is refused where it is served.
The revision an update moves on by one is judged as it will be stored, too.

An invariant that reads the row before too (a transition invariant, `before.status`)
is judged the same way over the change an update makes: the row before is the
columns themselves, and the row after is as above. A write setting the status to `'placed'` makes
`shippedStaysShipped` `… where not (status = 'shipped')`: its after side is
known, so it is decided before the SQL is written. A field the write leaves alone
is unchanged after, and one it increments is its column moved. A miss that
breaks one is refused as `Invalid` too. A create and a delete do not judge it,
and it is not a constraint: a `CHECK` sees one row.

**An invariant may read other rows** (a card's board, by `Expr.path` or
`Expr.exists`). It is judged once the write has run, over every row as the write
leaves them, in the same transaction, or the same batch on D1. A write that breaks
it is undone and refused as `Invalid`, and a ledger keeps no record of it, so a
retry is judged again. An insert, an update and each row whose link a delete clears
are held to it. A write of the board is not: see
[what that means](../entity/README.md#an-invariant-that-reads-another-row).

- It reads every row there is, whatever `visible` hides from who writes. Who
  writes learns one bit: that the row would be invalid. The refusal names neither
  the other row nor its field.
- On Postgres at the default level an insert and an update
  lock the rows it read, [as for a guard's rule](#mutations). For a rule
  the locks cannot hold, and for a delete that clears a link of a row under such
  a rule, `RemoteServer.write` throws where you register the write: give the
  writer `isolation: 'serializable'` or a `parentLock`.

To hold an invariant over one row against a handler's writes and raw SQL too,
install it as a constraint, with the field rules beside it.

### CHECKs: the database holds the domain's rules

The Entity owns which values a field admits and which rows are valid together;
the table owns how they are stored. So a table's CHECK constraints are compiled
from the Entity, never written again in SQL, while its columns stay yours and
`bind` holds each to its field (kind, nullability). Two routes, one derivation:

<!-- docs-check standalone
import { Schema } from 'effect'
import { Entity } from 'foldkit-entity'
const Post = Entity.define(
  'Post',
  Schema.Struct({ id: Schema.String, body: Schema.String.check(Schema.isMaxCodePoints(280)) }),
)
// The application's SQLite connection.
declare const sqlite: { exec(statement: string): void }
-->

```ts
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { bind, checkConstraints, entityChecks } from 'foldkit-remote-drizzle'

// drizzle-kit writes the migration: the table holds the CHECKs.
const posts = sqliteTable(
  'posts',
  { id: text('id').primaryKey(), body: text('body').notNull() },
  t => entityChecks(Post, t),
)
const Db = bind({ Post }, { Post: { table: posts } })

// A migration written in SQL: the same CHECKs as clauses.
const { constraints, serverOnly } = checkConstraints(Db.Post)
sqlite.exec(`create table posts (…, ${constraints.map(c => c.constraint).join(', ')})`)
```

`entityChecks` takes the Entity, not the binding, because Drizzle reads the
callback lazily and the binding is made from the table. An invariant over a
`one` relation ("you cannot follow yourself") reads the column it is stored
on, which the table's columns do not name by the relation's key: give it as
`entityChecks(Follow, t, { relations: { follower: t.followerId, followee:
t.followeeId } })`, as `bind` is given `{ field }`. Each column with rules
gets one `constraint "<table>_<column>_check"`; each state invariant gets
`constraint "<table>_<id>" check ((…) is true)` (`is true`, because a plain
check passes a row its condition calls unknown, and an invariant does not).

A rule compiles only where SQL says it exactly: for every value of the field's
kind that the column can hold, the database accepts it when the Schema does and
refuses it when the Schema does (tested on SQLite and Postgres, NaN, infinities
and NUL included). That covers lengths in code points (`isMaxCodePoints` and its
kin, and `isNonEmpty`), a whole-string pattern of one ASCII bracket
(`/^[a-z0-9_]{3,15}$/`, with unit lengths beside it), numeric bounds,
`isFinite`, `isInt` (a safe integer), `isStartingWith`, `isEndingWith` and
`isIncluding` (by bytes on SQLite and under the binary collation on Postgres,
so a column's own collation cannot loosen them), and literals. Everything else is in `serverOnly`, a sentence per
rule, and is held by the server's writes alone: a length in UTF-16 units with
no ASCII pattern (`isMaxLength`: SQL counts code points), a custom filter, a
rule made after a transformation, a rule inside a record, an array or a
recursive schema, a transition invariant, an invariant that reads another row. One the dialect cannot compile, such
as an invariant over an operator with no SQL, is refused by name.

What a column cannot hold is where the dialects part:

- **NaN.** Effect's upper bounds (`isLessThan`, `isLessThanOrEqualTo`) accept
  NaN; its lower bounds and `isBetween` refuse it. Postgres orders NaN above
  every number, so each bound's CHECK says what it does with NaN. SQLite stores
  a NaN it is sent as NULL, so there a bound compiles only over a finite field
  (`Schema.Finite`, or `Schema.Int`), which refuses NaN itself; any other is in
  `serverOnly`.
- **NUL in text.** SQLite's `length` and `GLOB` stop at the first NUL, so its
  length CHECK counts through JSON, where a NUL is an escape, and a pattern's
  CHECK refuses a NUL outright, as the pattern does. Postgres refuses NUL in
  text before any CHECK reads it.
- **`real` on Postgres** is float4, which holds a rounding of the number
  written: `isLessThanOrEqualTo(0.1)` would refuse 0.1. A number rule over a
  float4 column is in `serverOnly`; use `double precision` to compile it. `bind`
  does not refuse the column, since how a field is stored stays yours.
- **Text in a Postgres column of another type.** Text rules over an enum, a
  `uuid`, or a `date`, `timestamp` or `numeric` your driver gives as text judge
  that text, and over a `Date` column the ISO text it is sent as. SQL has no such
  text of `char(n)`, `citext`, a `bigint` given as text or a `timestamptz`, so a text rule over one is in
  `serverOnly`.

A binding's first write through `writer` reports its `serverOnly` rules as
one `ServerOnlyRules` [diagnostic](#diagnostics), since a write past the
server (raw SQL, another service) is not refused by them.

`bind` compares a table's own Drizzle CHECKs with the derived ones and refuses
one that says another rule, a column's check whose rules are gone, or a derived
check missing beside the others. A column named without its table
(`length("body")`, as `drizzle-kit pull` writes it) reads as the same column. It
reads the table's definition, not the database: a migration not yet run, or a
constraint changed there by hand, goes unseen. A table holding none of them is
not checked.

- **Postgres** adds one to a table (`alter table … add`). A table already
  holding rows that break it refuses the constraint; add it `not valid`, repair
  the rows, then `alter table … validate constraint "<name>"`.
- **SQLite** cannot add or change a constraint on a table: write each in the
  table's `create table`, and for an existing table rebuild it (create the new
  one, copy the rows, drop the old, rename, and recreate its triggers), which
  fails on a row that breaks one.
- Changing a rule is a migration too: drop the constraint by its name and add
  the new one.
- The writer still judges first, so a declared write keeps its typed `Invalid`;
  a handler or raw SQL meeting a constraint fails as a database error.

### A ledger: a retry is never applied twice

Where it sits beside expected revisions and plain assignments is in the
[declared writes guide](../../docs/declared-writes.md#retries-three-different-guarantees).

`writer(binding, { ledger: { table, scope } })` records each update and insert
it lands under the operation that asked for it (the client's `operation` id) and the row
it wrote, in the
transaction that writes the row, and answers a retry of that operation from the
record instead of writing again. So an increment of an integer needs no
`expect`: two made from one read both land, and a lost answer's retry is not
written again. A computed assignment `field := op(field, amount)`, its amount
reading no field, lands without one too when both of the binding's tables
implement `op` and the writer's `rewritePolicy` applies its `commutative` and
`associative` claims. `RewritePolicy.verified` applies the claims
`Conformance.claims` tested of the memory table the binding runs, and of no other:

<!-- docs-check standalone
import { sql } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Schema } from 'effect'
import { Entity, Expr as EntityExpr, Operators } from 'foldkit-entity'
import { DrizzleOperators, bind, writer } from 'foldkit-remote-drizzle'
const Part = Entity.define('Part', Schema.Struct({ id: Schema.String, score: Schema.Int }))
const larger = EntityExpr.operator('acme.larger', {
  input: [Schema.Int, Schema.Int],
  output: Schema.Int,
  claims: { commutative: true, associative: true },
})
const memory = Operators.memory(
  Operators.implement(larger, (left, right) => (left > right ? left : right)),
)
const Db = bind(
  { Part },
  {
    Part: {
      table: sqliteTable('parts', { id: text('id').primaryKey(), score: integer('score').notNull() }),
    },
  },
  {
    operators: {
      memory,
      sql: DrizzleOperators.make(
        DrizzleOperators.implement(larger, ({ args: [left, right] }) => sql`max(${left}, ${right})`),
      ),
    },
  },
)
const ledger = {
  table: sqliteTable('write_ledger', {
    scope: text('scope').notNull(),
    operation: text('operation').notNull(),
    target: text('target').notNull(),
    answer: text('answer').notNull(),
    at: integer('at').notNull(),
    request: text('request'),
  }),
  scope: (principal: string) => principal,
}
-->
```ts
import { Expr } from '@doeixd/metakit'
import { Conformance } from 'foldkit-entity/conformance'

const report = Conformance.claims(larger, memory) // report.failures says why a claim broke
writer(Db.Part, { ledger, rewritePolicy: Expr.RewritePolicy.verified(report.evidence) })
```

`RewritePolicy.trusted` applies the claims as declared. Neither tests the SQL
implementation: compare the two with `Conformance.operator` over `compileCall`.
Any other computed assignment needs `expect`. It is
answered, as every write is, with the row as it now is, read back under its
reader's rules: a later write's values, and none it may no longer see.

```sql
create table write_ledger (
  scope text not null, operation text not null, target text not null,
  answer text not null, at bigint not null, request text,
  primary key (scope, operation, target)
);
create index write_ledger_at on write_ledger (at);
```

`at` is milliseconds, past a Postgres `integer` (SQLite's `integer` holds it;
`bigint` there reads as one). The index on `at` keeps pruning from scanning the
table.

- `scope(principal)` names whose operations they are, so no one is answered with
  another's write; an operation id is only unique per client that minted it.
- A record is kept for `retention` milliseconds, a day unless given; a retry
  later than that is a new operation. Records are pruned as new ones are made.
- Updates and inserts are recorded. A retried insert is answered from its
  record with the row it made; any other create of a taken id, and without a
  ledger a retry too, is refused as `Refusal.taken`. A retried delete finds the
  row gone.
- The ledger runs in a transaction: synchronous on SQLite, awaited on Postgres.
  D1 refuses a transaction's `BEGIN`, so there the ledger reads the record
  first and then writes the row and its record in one `batch`, which commits
  whole or not at all (see [Cloudflare D1](#cloudflare-d1)).
- A write from a client that sends no operation id is written as without a
  ledger, except an increment that expects no revision, which is refused.
- `request` holds a SHA-256 digest of what the operation asked: its mutation,
  the keys it writes and its input, which every retry repeats. The same
  operation id sent with another request is refused (`Operation "…" cannot be
  sent again with another mutation, keys or input: a retry sends the same
  ones`), never answered as its retry. A ledger table made before it gains
  the column with `alter table write_ledger add column request text`, and its
  Drizzle table `request: text('request')` (`pgText` on Postgres); a record
  without one is answered as a retry, as before, until its retention passes.
- On Postgres a retry sent while its original is still writing waits for it (a
  transaction-scoped advisory lock on the operation and the row), then is
  answered from its record, rather than failing on the record's key.
- A write the ledger holds no record of is judged as new: the revision it
  expects, its precondition and its transition invariants hold of it, even when
  the row already holds what it sets. Without a ledger, an update whose row already holds what it sets is
  taken for a retry that landed: a guess, which a new write the row happens to
  agree with passes too.

### A revision the database moves

A writer moves a revision only with the writes it lands. `revisionTrigger(binding,
'revision')` is the SQL that makes the database move it on every other update
too (a handler's, raw SQL), so a guarded writer pinned to it sees every change.
An update that sets the revision itself, by one or to any value, is left as it
set it. Run it with the migration that makes the table (SQLite and Postgres);
running it again keeps the trigger on SQLite and replaces it on Postgres, and a
Postgres table in a `pgSchema` is named by its schema. Its trigger (and a
Postgres function) is named once per database, as `<table>_<column>_moves`,
followed by the table name's length where either name holds `_`, so `a_b`'s `c`
and `a`'s `b_c` get two; a Postgres name past 63 bytes is refused, since
Postgres would cut it. The revision column must be `not null`: the trigger
compares it with `=`, which a null never satisfies, so a null revision is never
moved. Not for a table Sync writes: `applyEdits` keeps one revision for two
changes in one operation, which the trigger would move past its sequence.

### A journal's edits

A table a `foldkit-sync` journal writes (`editsJournal`) takes its `apply` from
the binding: `applyEdits(Db.Product)` writes one committed cell edit to the
member's column, and the sequence it committed at to `revision`, in one
statement that never moves a row back, so recovery may run it again. A table
whose revision field has another name gives it as `revision`, which is typed
by the binding's fields. The
column is the binding's, never one named by the change. Here the revision is
the journal's sequence, so such a table should not also take writes that
`expect` a counter.

Given `{ live: hub }`, it tells that `liveHub` of each edit it applied (the
member and the revision), so a Remote reader following the row with
`live(Data, …)` hears a settled edit as the journal applies it, with no refresh.
An edit the row had already passed, run again by recovery, is not told. The
hub is in-memory, so this reaches readers of the same process; across
Workers requests, a live source reads the table instead.

### Writing in a handler

Anything a declared write cannot say (several rows, a value computed from
another row, another table) is a
`RemoteServer.mutation` handler using Drizzle directly. The adapter helps
normalize rows you already chose to return, and runs each statement so a
database error fails as a `RemoteServerError` whose message says only what
failed and whose `cause` is the driver's own error (which carries the SQL and
its parameters). The caller reads `Internal error` and an incident; the
driver's error is reported as a `StatementFailed` [diagnostic](#diagnostics)
and in the server's `ServerDefect`, never sent (see
[When the database fails](#when-the-database-fails)):

<!-- docs-check standalone
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { pgTable, text } from 'drizzle-orm/pg-core'
import { Schema } from 'effect'
import { Mutation } from 'foldkit-remote'
import { entity, one } from 'foldkit-remote-drizzle'
const users = pgTable('users', { id: text('id').primaryKey(), name: text('name').notNull() })
const projects = pgTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  ownerId: text('owner_id').notNull(),
})
const User = entity('User', users)
const Project = entity('Project', projects, {
  relations: { owner: one(User, { field: projects.ownerId }) },
})
const RenameProject = Mutation.make('RenameProject', {
  Input: { id: Schema.String, name: Schema.String },
  Output: { id: Schema.String },
})
// The application's Drizzle database.
declare const db: NodePgDatabase
-->

```ts
import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { RemoteServer } from 'foldkit-remote-server'
import { returning, runStatement } from 'foldkit-remote-drizzle'

const project = returning(Project, [
  'id',
  'name',
  'owner',
])

const RenameProjectSource = RemoteServer.mutation(
  RenameProject,
  ({ input }) =>
    Effect.gen(function* () {
      const rows = yield* runStatement(
        () =>
          db
            .update(projects)
            .set({ name: input.name })
            .where(eq(projects.id, input.id))
            .returning(project.columns),
        'Database write failed',
      )

      return {
        output: { id: input.id },
        entities: project.patches(rows),
      }
    }),
)
```

`returning(binding, fields)` pairs the Drizzle column projection with the
normalizer for those exact fields, so the mutation cannot accidentally select
one shape and normalize another. Singular relation foreign keys are rewritten
to Remote ref keys. The columns are typed by the table's dialect (`PgColumn`
for a `pgTable`, `SQLiteColumn` for a `sqliteTable`), so either dialect's
`.returning` takes them without a cast.

`selectColumns` and `normalize` are the lower-level halves when you need them
separately.

**Name every row you wrote.** The client's store learns only of the rows a
mutation's `entities` name, so a handler that updates a title and returns
`{ output: {} }` leaves every screen showing the old title. Of each row named,
the answer carries what the client's Surfaces show, read after the write
([What an answer carries](../remote-server/README.md#what-an-answer-carries)),
so `Remote.patch(Post, input.id, {})` is enough for the page that asked.
Return the row's values too when live subscribers should hear them, since they
hear the patch, not that read: `returning.row(binding, id)` reads the row
back, every column with each `one` relation as its ref:

<!-- docs-check standalone
import { eq } from 'drizzle-orm'
import { pgTable, text } from 'drizzle-orm/pg-core'
import { Effect, Schema } from 'effect'
import { Mutation } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { entity } from 'foldkit-remote-drizzle'
const posts = pgTable('posts', { id: text('id').primaryKey(), title: text('title').notNull() })
const Post = entity('Post', posts)
const PublishPost = Mutation.make('PublishPost', {
  Input: { id: Schema.String, title: Schema.String },
  Output: {},
})
-->

```ts
import { drizzleWrites, returning } from 'foldkit-remote-drizzle'

const PublishPostSource = RemoteServer.mutation(PublishPost, ({ input }) =>
  Effect.gen(function* () {
    const writes = yield* drizzleWrites
    yield* Effect.promise(() =>
      Promise.resolve(writes.update(posts).set({ title: input.title }).where(eq(posts.id, input.id))),
    )
    return { output: {}, entities: yield* returning.row(Post, input.id) }
  }),
)
```

`drizzleWrites` is the provided database's `insert`, `update` and `delete`,
typed by each table's columns, so a handler writes without casting the
`DrizzleDatabase` service, which names only the reads a Source makes.

**Several rows: the driver's own transaction.** A declared write is one
statement, so it is atomic already. A handler that writes several rows wraps
them in its driver's transaction; the adapter adds none, because the drivers
disagree on what one is. A synchronous SQLite driver (`node-sqlite`,
`better-sqlite3`) takes a synchronous callback: given an `async` one, it
commits before the awaits run, and a later failure rolls nothing back. A
Postgres driver takes an `async` callback. D1 has no interactive transaction;
`db.batch([...])` runs its statements as one. From
[`examples/entity`](../../examples/entity/src/server.ts), over `node-sqlite`:

<!-- docs-check standalone
import { eq } from 'drizzle-orm'
import type { NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'
import { Mutation } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
const posts = sqliteTable('posts', { id: text('id').primaryKey() })
const comments = sqliteTable('comments', { id: text('id').primaryKey(), postId: text('post_id').notNull() })
const DeletePostMutation = Mutation.make('DeletePost', { Input: { id: Schema.String }, Output: {} })
declare const db: NodeSQLiteDatabase
-->

```ts
const DeletePost = RemoteServer.mutation(DeletePostMutation, ({ input }) =>
  Effect.sync(() => {
    db.transaction(tx => {
      tx.delete(comments).where(eq(comments.postId, input.id)).run()
      tx.delete(posts).where(eq(posts.id, input.id)).run()
    })
    return { output: {}, deleted: [{ entity: 'Post', id: input.id }] }
  }),
)
```

## Compose the server

<!-- docs-check standalone
import { eq } from 'drizzle-orm'
import { pgTable, text, timestamp } from 'drizzle-orm/pg-core'
import { Effect, Schema } from 'effect'
import { Mutation, Query, Remote } from 'foldkit-remote'
import { RemoteServer } from 'foldkit-remote-server'
import { entity, one, query, source } from 'foldkit-remote-drizzle'
const users = pgTable('users', { id: text('id').primaryKey(), name: text('name').notNull() })
const projects = pgTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  ownerId: text('owner_id').notNull(),
  createdAt: timestamp('created_at').notNull(),
})
const User = entity('User', users)
const Project = entity('Project', projects, {
  relations: { owner: one(User, { field: projects.ownerId }) },
})
const ProjectsByOwner = Query.make('ProjectsByOwner', {
  Input: Schema.Struct({ ownerId: Schema.String }),
  Result: Query.connection(Project),
})
const ProjectsByOwnerSource = query(ProjectsByOwner, {
  entity: Project,
  orderBy: [{ key: projects.createdAt, direction: 'desc' }],
  where: input => eq(projects.ownerId, input.ownerId),
})
const RenameProject = Mutation.make('RenameProject', {
  Input: { id: Schema.String, name: Schema.String },
  Output: { id: Schema.String },
})
const RenameProjectSource = RemoteServer.mutation(RenameProject, ({ input }) =>
  Effect.succeed({ output: { id: input.id } }),
)
declare const principal: unknown
-->

```ts
const Data = Remote.define({
  entities: [User, Project],
  queries: [ProjectsByOwner],
  mutations: [RenameProject],
})

const Server = RemoteServer.make({
  entities: [source(User), source(Project)],
  queries: [ProjectsByOwnerSource],
  mutations: [RenameProjectSource],
})

RemoteServer.validate(Data, Server)

const handlers = RemoteServer.handlers(Server, principal)
```

Every Drizzle Source contributes `DrizzleDatabase` to the Effect environment.
If a server combines Sources requiring different services, make that union
explicit in the `RemoteServer.make` environment rather than hiding a dependency.

## Database service

<!-- docs-check standalone
declare const db: unknown
-->

```ts
import { databaseLayer } from 'foldkit-remote-drizzle'

const DatabaseLive = databaseLayer(db)
```

`db` can be any Drizzle database with the select-builder surface this compiler
uses. `databaseLayer` contains the structural adaptation once, so Sources simply
yield `DrizzleDatabase`.

The package does not import `drizzle-orm/effect-postgres` or any other driver,
so it reads through whichever Drizzle database the application opens: provide it
through `databaseLayer`.

## Testing a binding

The package test suite runs the adapter against a real in-process SQLite
database via Node's `node:sqlite` and `drizzle-orm/node-sqlite`. That is a good
pattern for application binding tests: build a tiny schema, seed rows, provide
the database Layer, and assert the actual normalized wire values.

<!-- docs-check standalone
import { pgTable, text } from 'drizzle-orm/pg-core'
import { databaseLayer, entity } from 'foldkit-remote-drizzle'
const projects = pgTable('projects', { id: text('id').primaryKey(), name: text('name').notNull() })
const Project = entity('Project', projects)
const ProjectSummary = Project.select({ id: true, name: true })
declare const db: unknown
const DatabaseLive = databaseLayer(db)
-->

```ts
import { Effect } from 'effect'
import { source } from 'foldkit-remote-drizzle'

const records = await Effect.runPromise(
  source(Project)
    .read({
      ids: ['p1'],
      fields: ProjectSummary.fields,
      principal: null,
    })
    .pipe(Effect.provide(DatabaseLive)),
)
```

For relation-heavy examples, see
[`example/nested.ts`](./example/nested.ts), which exercises declarations,
normalization, a windowed relation page, and a keyset Query against seeded
SQLite.

```bash
pnpm exec tsx packages/remote-drizzle/example/nested.ts
```

## Diagnose the first read

| Symptom | Check |
| --- | --- |
| Missing service at execution | Provide `DrizzleDatabase` using your application's database layer. |
| A row is absent for one caller | Inspect the binding's `visible` rule with that principal. |
| A field is absent from a returned row | Check the Selection, `authorize`, and column/member mapping. |
| A relation works by itself but not nested | Check that the target binding's Source is registered too. |
| A query cannot compile | Check the interpreter's supported query capabilities before changing the client. |

Start with one id and one scalar before adding relations or pagination. The
[Entity example](../../examples/entity/README.md) provides a runnable baseline.

## When the database fails

A caller reads nothing of the database. A statement the driver fails, a body
that cannot be compiled, a binding with no column for what a write names and
every other failure on the adapter's side fails its Source with a
`RemoteServerError`, which `RemoteServer` answers as `Internal error` with an
`incident` and reports as a `ServerDefect` under that id (see
[When the server fails](../remote-server/README.md#when-the-server-fails)).
The table, the constraint and the SQL are in that report and in
`StatementFailed`, and in no answer.

The adapter tells a caller only about the request the caller itself sent, with
`RemoteServer.tell`. These arrive as written, with no incident:

| What the caller sent | What it reads |
| --- | --- |
| a query window with `after` and `before`, or `first` and `last` | `A query window cannot combine after with before, or first with last` |
| a query cursor whose row is gone, or hidden from the caller | `The query cursor no longer resolves to a row` |
| a query cursor of another order, or one this server did not make | `The query cursor is not one this server minted for this order: send the cursor a page of it gave …` |
| a relation window's cursor with more than one parent | `Relation "<field>" cursor needs a single parent` |
| a relation window's cursor whose row is gone, hidden from the caller, or not in this parent's relation | `Relation "<field>" cursor no longer resolves` |
| an operation id reused with a different mutation, keys, or input | `Operation "<id>" cannot be sent again with another mutation, keys or input…` |

The full operation-id error ends with `: a retry sends the same ones`. A declared refusal (`Taken`, `Conflict`, `Unmet`, `Invalid`, `Referenced`) is
not a failure and travels as its own value.

## Diagnostics

Three events that the adapter recovers from or logs without forwarding internals
to the caller are emitted through `foldkit-surface`'s `Diagnostics` channel
(re-exported by `foldkit-remote`), defaulting to Effect's log:

| `_tag` | `level` | When |
| --- | --- | --- |
| `StatementFailed` | `error` | `runStatement` failed on a read, query, or write |
| `WriteUndone` | `error` | `writer` gave a write up: Postgres undid every run of it for another write (`attempts`, `millis`) |
| `ServerOnlyRules` | `warning` | First write through `writer` on a binding with server-only rules |

`StatementFailed` carries the driver's `error` and SQL while the Source fails
with `Database query failed` or `Database write failed` (returned to the caller
as `Internal error`). `ServerOnlyRules` fires once per binding when
`checkConstraints(...).serverOnly` holds rules that no SQL `CHECK` can enforce.

Each is reported inside the read or write, so the reporter the server runs
with applies: `serveFetch`'s `diagnostics`, or
`Layer.succeed(Diagnostics.Reporter, report)` in its layer. In a test,
provide `Diagnostics.collect().report` and assert on `reported`.

## Dialect and limits

The binding accepts Drizzle's base `Table`; the compiler writes SQL for SQLite
(D1 included) and Postgres, and the tests run it on both (`node:sqlite` and
PGlite):

- a collection read, whole or windowed, needs row-value `IN` and a correlated
  subquery with a `limit` (Postgres, SQLite 3.15+);
- computed and derived members are counts, and `Derived.exists`;
- a declared write is one row's update, insert or delete; anything else is a
  [handler](#writing-in-a-handler);
- `reader`, the injected-executor path, does not load collections or computed
  fields;
- nested targets remain normalized refs and are resolved by
  `foldkit-remote-server`, never embedded objects.

## Cloudflare D1

The same reads run over D1, through `drizzle-orm/d1`, with no adapter
changes: collection pages (a correlated `limit` per parent), row-value
membership, `LIKE … ESCAPE`, `COLLATE "C"` search, keyset queries with
`NULLS FIRST`/`NULLS LAST`, and `returning` are all statements D1 accepts.
`test/d1.test.ts` proves the core paths against a miniflare binding, which
rejects what production D1 rejects; `databaseLayer(drizzle(env.DB))` is the
only wiring.

D1 binds at most 100 parameters in a statement. A read sends the rows it asks
for as one, however many they are, so a page may be longer than that. What
bounds it is the size of that one value: D1 in Miniflare took a list of 2.1 MB
and refused one of 5 MB (`SQLITE_TOOBIG`). A list of `blob` keys, or of numbers
that are not finite, still binds a parameter for each. In a statement of your
own, `among(column, values)` is that condition, in place of Drizzle's
`inArray`:

<!-- docs-check standalone
import { drizzle } from 'drizzle-orm/node-sqlite'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
const posts = sqliteTable('posts', { id: text('id').primaryKey(), title: text('title').notNull() })
const db = drizzle(':memory:')
declare const ids: ReadonlyArray<string>
-->

```ts
import { among } from 'foldkit-remote-drizzle'

const found = db.select().from(posts).where(among(posts.id, ids))
```

Declared writes run there too: a revision, a precondition, an increment and an
invariant are one statement, as everywhere. A [ledger](#a-ledger-a-retry-is-never-applied-twice)
works without transactions (D1's Drizzle database exposes `transaction`, but D1
refuses `BEGIN`):

1. Read the record for `(scope, operation, row)`.
2. If found with the same request, answer from the stored record without writing.
3. If found with a different request, refuse (`Operation "<id>" cannot be sent again...`).
4. Otherwise run one batch: prune expired records, write the row, and insert the
   ledger record only where the write changed a row.

The batch cannot read between its statements, so the record is decided in SQL:
`insert … select … where changes() > 0`, holding the row as the write left it
(`json_object` over the columns it answers, read back through those columns, so
a boolean is a boolean again). A write that misses records nothing. Two copies
sent at once both find no record; D1 runs their batches one after the other,
and the second meets the first's record, either as the ledger's primary key
(its whole batch rolls back, row write included) or as a write that misses (a
create of the id the first made). Either way it reads the record again and is
answered from it. Retention, pruning and the `request` digest are as on SQLite.
A column the answer holds may not be a `blob`: `json_object` refuses one, and
the write fails rather than landing unrecorded.

### Live data on Workers

One Worker request cannot wake another's stream, so a `LiveHub` fed by a
write reaches nobody there. `pollLive` is a `LiveSource` that polls the
database from inside the subscriber's own request instead, re-reading each
subscribed row through the Source as a read answers the subscriber
(`RemoteServer.readAs`: the Source's `authorize` and `filter` applied) and
sending a patch for what moved. A member the subscriber may not read is never
sent, and a row it can no longer read is sent as deleted. A list the page
reads live (`liveQuery(Data, …)`) is diffed too, so a row written
elsewhere joins or leaves it: the handler admits the list and runs its
registered query as the subscriber, with the page's window, and `pollLive`
compares each listed row by the fields the read selects (a paged relation is
not polled). Over a guarded Entity, poll through the guarded
Source the server mounts: `pollLive` names it as the Source it `reads`, and
`GuardServer.validate` accepts it there and refuses it over any other.

<!-- docs-check standalone
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Entity, Order } from 'foldkit-entity'
import { Query, Remote } from 'foldkit-remote'
import { bind, source } from 'foldkit-remote-drizzle'
import { Surface } from 'foldkit-surface'
const Todo = Entity.define('Todo', Schema.Struct({ id: Schema.String, title: Schema.String }))
const todos = sqliteTable('todos', { id: text('id').primaryKey(), title: text('title').notNull() })
const Db = bind({ Todo }, { Todo: { table: todos } })
const TodoSource = source(Db.Todo)
const AllTodos = Query.define('AllTodos', {}, () =>
  Query.from(Todo).pipe(Query.orderBy(Order.asc(Todo.fields.title))),
)
const TodoRow = Entity.select(Todo, { id: true, title: true })
const Model = Schema.Struct({ remote: Remote.Model })
const Message = defineMessageUnion({ ...Remote.messages })
const App = Surface.application({ Model, Message })
const Data = Remote.make({ model: App.model.remote, entities: [Todo], queries: [AllTodos] })
-->

```ts
import { pollLive, rowChangeLog, rowLog } from 'foldkit-remote-drizzle'
import { liveQuery } from 'foldkit-remote/live'

const TodoLive = pollLive(TodoSource, { changes: rowLog(Db.Todo) })

// A migration holds these statements, one per line.
const statements = rowChangeLog(Db.Todo)

// The page: the list, read live while a Surface shows it. It needs a `first`.
liveQuery(Data, AllTodos, {}, { select: TodoRow, first: 50 })
```

A page reads before its stream opens, and a write between the two is in no later
tick. So a stream opens with each row it asked for, as the subscriber may read it, or
with its deletion where the row is not there to them. A list it reads silently, then
sends `ConnectionInvalidate` once, and the page asks for it again.

Without `changes`, every tick (`every`, 250 milliseconds by default) reads
every subscribed row, in one read of every field any of them asks (and one more for
each other window a relation is paged with), and each live list's window. `rowChangeLog(Db.Todo)` is the SQLite statements for a
table of the rows each write touched and the triggers that fill it, so every
path that writes the table is logged. With `changes: rowLog(Db.Todo)` a tick
reads only the rows logged since the last one, which on a quiet tick is none.
A log that cannot be read, or that was trimmed past the last entry read
(`keep`, 1000 by default), falls back to reading everything. A list whose read
fails is asked again from the same log entry on the next tick, so its rows
still arrive; a subscribed row's failed read ends the stream, and the client's
reconnect reads again. A live list's window is run again on every tick that
may have moved it (every tick without a log; with one, a tick the log names a
row of the Entity), so a row joins by the query's own filter and window, not by
being readable, and the rows read are only those that join, were logged, or
leave. A row that leaves the window while the subscriber can still read it is
removed from the list (`ConnectionRemove`) and keeps its row, patched with what
changed; one gone, or no longer readable, is deleted too. A write to another
table that moves a row in or out of a list (a path, an exists) is seen on the
next tick the log names a row of this one, or on a full re-read. `rowLog`
reads at most `batch` entries a tick (500 by default); the rest wait for the
next. `rowChangeLog` refuses a Postgres table: a server there can push.
`examples/cloudflare` runs this on D1, and its `test/migrations.test.ts` keeps
its migration equal to `rowChangeLog`.

## License

MIT. The keyset-cursor and projection logic adapts
[fate](https://github.com/nkzw-tech/fate)'s Drizzle integration (MIT, Copyright
(c) 2025 Nakazawa Tech); see [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).

## See also

- [Server-derived state](../../docs/remote.md) — why Remote requirements exist
  and who owns server-derived state.
- [`foldkit-remote`](../remote) — client requirements, normalized Model,
  subscriptions, mutations, and live data.
- [`foldkit-remote-server`](../remote-server) — Source authorization,
  normalization, handlers, and live infrastructure.
- [`examples/kitchen-sink`](../../examples/kitchen-sink) — Remote + Drizzle +
  RemoteServer in one executable trace.
