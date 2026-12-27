# foldkit-entity

In most TypeScript apps, the same `Product` or `Post` gets written four times:
once for SQL tables and queries, once for server input validation, once for form
fields and error messages, and once for client filters and optimistic updates.
Every copy can drift from the others, so the browser lets someone click a button
that the server rejects.

`foldkit-entity` lets you declare your domain once as typed data — fields,
relations, derived counts, invariants, queries, and writes — without importing a
database driver or a UI framework. Other packages interpret that one declaration:
`foldkit-remote-drizzle` compiles queries, writes, and invariants to SQL;
`foldkit-remote` queries and updates normalized rows in the browser;
`foldkit-form` derives form controls and validation; and `foldkit-guard`
attaches row-level permissions.

See a full app built from one domain declaration running live at
[foldkit-chirp-demo.pages.dev](https://foldkit-chirp-demo.pages.dev/) and in
[`examples/entity`](../../examples/entity), or read
[One domain declaration](../../docs/entity.md) for a step-by-step walkthrough.

## What your domain module holds and who runs it

A domain declaration is pure data split into parts with clear owners:

- **Fields and schemas (`Entity.define`):** intrinsic values backed by an
  Effect `Schema.Struct` that validates single-field values.
- **Relations (`Entity.relate`):** typed `one` and `many` navigation edges
  between Entities, independent of foreign keys or join tables.
- **Derived members (`Entity.derived`):** read-only counts (`Derived.count`),
  viewer existence flags (`Derived.exists`), or server-supplied values
  (`Derived.make`).
- **Context-set members (`Entity.sets`):** values filled on write from
  `Expr.viewer` or `Expr.now`.
- **Invariants and states (`Entity.invariant`, `Entity.refine`):** rules across
  fields or across `before`/`after` rows, plus named row states.
- **Operations (`Entity.select`, `Query`, `Write`):** explicit projections of
  what a view reads, which rows a query returns, and what a mutation writes.

| Concern | Package that owns it |
| --- | --- |
| Domain structure, `Expr`, `Query`, `Write` | `foldkit-entity` |
| SQL compilation and database storage | `foldkit-remote-drizzle` |
| Normalized client cache and subscriptions | `foldkit-remote` |
| Form drafts and field validation | `foldkit-form` |
| Who may read or change each row | `foldkit-guard` |
| Application state and Messages | Your Foldkit `Model` and `update` |

Declarations are checked where they are written: mismatches fail at compile
time when TypeScript can see them and throw at startup when it cannot, and
interpreters refuse unsupported query operations by name.

## Install

```sh
pnpm add effect foldkit-entity @doeixd/metakit
```

## A first query

This declares a `Task` entity, filters for unfinished tasks with a `Query`, runs
that query in memory with `evaluate`, and declares a minimal `TaskTitle`
selection for a view:

```ts
import { Schema } from 'effect'
import { Entity, Expr, Query, evaluate, type Selected } from 'foldkit-entity'

const Task = Entity.define(
  'Task',
  Schema.Struct({ id: Schema.String, title: Schema.String, done: Schema.Boolean }),
)

const OpenTasks = Query.from(Task).pipe(Query.where(Expr.eq(Task.fields.done, false)))
const rows = [
  { id: 't1', title: 'Write schema once', done: true },
  { id: 't2', title: 'Run query in memory', done: false },
]

evaluate(OpenTasks, {}, rows)
// [{ id: 't2', title: 'Run query in memory', done: false }]

const TaskTitle = Entity.select(Task, { id: true, title: true })
type TaskTitle = Selected<typeof TaskTitle> // { id: string; title: string }
```

`evaluate` runs `OpenTasks` over in-memory rows and returns only `t2`. The same
`OpenTasks` value compiles to `WHERE done = false` in `foldkit-remote-drizzle`
and filters cached rows in `foldkit-remote`. `TaskTitle` narrows reads to `id`
and `title` and carries a `schema` for decoding responses; operation inputs are
declared separately with `Entity.input` so readable fields stay distinct from
writable ones.

## Where to go next

- **Entities, relations, derived members, selections, variants:**
  [Relations and derived values](#relations-and-derived-values),
  [Selecting a view](#selecting-a-view), and
  [Rows of several shapes: variants](#rows-of-several-shapes-variants) (taught in
  [One domain declaration](../../docs/entity.md))
- **Queries and in-memory evaluation:**
  [`Expr`, `Query`, `Judge`](#saying-something-about-a-row-expr) (taught in
  [Expressions](../../docs/expressions.md))
- **Operation inputs and declared writes:**
  [Reading an operation's input](#reading-an-operations-input) and
  [Declaring what an input writes](#declaring-what-an-input-writes) (taught in
  [Declared writes](../../docs/declared-writes.md))
- **Invariants, states, and `Laws.check`:**
  [Invariants](#what-every-row-and-change-must-hold-invariants) and
  [States and `Laws.check`](#states-of-a-row-and-what-every-write-does-to-them)
  (taught in [Laws](../../docs/laws.md))
- **Custom and kernel operators:**
  [Naming a question: operators](#naming-a-question-operators) (taught in
  [Operators](../../docs/operators.md))

## Relations and derived values

```ts
import { Schema } from 'effect'
import { Derived, Entity, Relation } from 'foldkit-entity'

const Author = Entity.define('Author', Schema.Struct({ id: Schema.String, name: Schema.String }))
const Comment = Entity.define('Comment', Schema.Struct({ id: Schema.String, body: Schema.String }))
const Post = Entity.define(
  'Post',
  Schema.Struct({ id: Schema.String, title: Schema.String, published: Schema.Boolean }),
).pipe(Entity.derived({ commentCount: Derived.make(Schema.Number) }))

const Blog = Entity.relate(
  { Author, Post, Comment },
  {
    Post: {
      author: Relation.one(Author),
      editor: Relation.one(Author, { optional: true }),
      comments: Relation.many(Comment),
    },
    Comment: { post: Relation.one(Post), author: Relation.one(Author) },
  },
)

Blog.Post.schema // Schema.Struct of id, title, published: relations are not in it
Blog.Post.fields.title.schema // Schema.String
Blog.Post.relations.editor.optional // true
Blog.Post.derived.commentCount.schema // Schema.Number
Blog.Post.relations.comments.target() // Blog.Comment
Blog.Post.relations.comments.target().relations.post.target() // Blog.Post, fully typed
Object.keys(Blog.Post.members) // id, title, published, author, editor, comments, commentCount
```

- `Entity.define` generates one `Field` per schema property and creates the
  identity. Calling it twice with the same name makes two different entities.
- `Derived.make` states a readable value's schema and nothing about how it is
  produced. `Entity.derived` is a pipe step because it concerns one entity.
  It may also say what a client can foresee of it
  ([below](#what-a-client-foresees-of-a-supplied-member)).
- `Derived.count(relation)` says what it is: how many rows point at this one
  through `relation`, a `one` relation of the counted Entity. It names another
  Entity's relation, so it is added after `Entity.relate`:

  ```ts
  const CountedPost = Blog.Post.pipe(
    Entity.derived({ commentTotal: Derived.count(Blog.Comment.relations.post) }),
  )
  ```

  A count of a `many` relation, or of rows pointing at another Entity, is
  refused where it is declared. `remote-drizzle` compiles it with no binding
  entry, and Remote predicts it while a write that adds, removes or moves a
  counted row is pending. Declaring it lets whoever reads the member know how
  many rows point here, even where they are not shown the relation counted: to
  hide it, leave it out of what the Source's `authorize` allows, or give it a
  Read rule in `foldkit-guard`. The same goes for a `many` relation and for
  `Derived.exists`. Where the relation counted has a Read rule and the count has
  none, `GuardServer.validate` refuses to start until you say who may read it.
- `Derived.exists(relation, { viewer })` says whether a row points here
  through `relation` and at whoever reads it through `viewer`, another `one`
  relation of the same Entity: "did I comment on this post?"

  ```ts
  const PostWithMyComment = Blog.Post.pipe(
    Entity.derived({
      myComment: Derived.exists(Blog.Comment.relations.post, {
        viewer: Blog.Comment.relations.author,
      }),
    }),
  )
  ```

  Its value is that row's id, or none (`Option<string>`), so the reader can
  take it back by deleting the row. It depends on who reads it. Each derived
  member's `derives` says which kind it is (`Supplied`, `Count`, `Exists`).
- `Entity.relate` takes the entities and every relation between them, adds
  the relations to them, and returns them typed with their relations. Use the
  returned ones (`Blog.Post`) for their types; the `Post` you passed in has the
  same relations at runtime. It is one step over Entities that already
  exist because Entities point at each other, and TypeScript cannot infer two
  constants each typed by the other.
- `Relation.one` / `Relation.many` state what the owner sees. `Post.author: one`
  and `Author.posts: many` together are the familiar one-to-many; neither side
  names it.
- `target()` returns the related entity, so relations can be followed from
  there, around a cycle too.
`Entity.relate` throws for a relation key that is already a member, an owner
that is not in the first argument, and a target that is not in the first
argument. The types reject the first two where they are written; a stray
target is found when `relate` runs.

### One Entity, several descriptors

Every Entity has **one shared identity** holding its fields, relations, derived
members, sets, and invariants. `Entity.relate`, `Entity.derived`, `Entity.sets`,
and `Entity.invariant` attach to that identity, so descriptors returned before
`relate`, from `target()`, or captured in a query all read the same members.
Metadata is scoped per descriptor: `Entity.annotate` and `Entity.annotateMembers`
return a fresh descriptor carrying its own labels or options so one view keeps
its annotations separate. Compare descriptors with `Entity.same(a, b)` rather
than `===`.

A descriptor's *type* still shows only the steps it came through: read typed
members from the descriptor `relate` returned, or a later one.

### What a delete does to the rows pointing at it

A `one` relation may say what happens to its row when the row it points at
is deleted.

- `Relation.one(Post, { onDelete: 'cascade' })` says a row goes when the row
  it points at is deleted: a comment with its post, a reply with the post it
  answers. It is declared on the link the row holds, as its foreign key is,
  and a `many` declares nothing. `Entity.cascading(Post)` lists every relation
  that takes rows with a deleted post (`{ relation, owner }`), so Remote
  removes those it holds while the delete is pending, counts and lists with
  them, and `remote-drizzle`'s writer removes them where it deletes, on a store
  without foreign keys too.
- `Relation.one(Topic, { onDelete: 'restrict' })` says the row it points at
  cannot be deleted while it points there: a topic with notes under it. A row
  that points at itself is no reason to keep it: it can be deleted once no other
  row points at it.
  `Entity.restricting(Topic)` lists those relations; `remote-drizzle`'s
  writer finds such a delete and `RemoteServer.write` refuses it as
  `Refusal.referenced` (`foldkit-remote`), naming the relation and none of
  the rows.
- `Relation.one(Folder, { optional: true, onDelete: 'setNull' })` says the
  row stays and points nowhere when the row it points at is deleted: a doc
  whose folder went. Only a link that may point nowhere can say it, and the
  types refuse it without `optional: true`. `Entity.clearing(Folder)` lists
  those relations.
- Who may let a delete change another row is said beside it. By default the
  other row's own rules decide, for whoever deletes: a row a cascade takes is
  held to its `Delete` rule, and a row whose link is cleared to its `Update`
  rule, since clearing a link is an update of it. A delete that would change a
  row they may not is refused whole (Guard judges it, the writer holds it). `Relation.one(Post, {
  onDelete: 'cascade', authorizedBy: 'parent' })` says whoever may delete the
  post may take these rows with it, whoever wrote them: a post's author
  removing everyone's likes of it. `{ optional: true, onDelete: 'setNull',
  authorizedBy: 'parent' }` says the same of a link: whoever may delete the
  folder may leave its docs in none. `authorizedBy` is said only beside
  `cascade` and `setNull`, and reads back as the relation's `authorizedBy`.
  `Entity.heldToItsOwn(relation)` is whether the row's own rules decide.
- A cascade may not reach an Entity whose rows are themselves pointed at
  through a `setNull` or `restrict` relation: `RemoteServer.write` refuses
  such a delete where the server is defined.

## Ids of their own

An Entity is identified by its `id` field, and the id keeps the type you give
it. Brand it, and a ref to an Author can no longer stand in for a Post's:

```ts
const AuthorId = Schema.String.pipe(Schema.brand('AuthorId'))
const PostId = Schema.String.pipe(Schema.brand('PostId'))

const Writer = Entity.define('Author', Schema.Struct({ id: AuthorId, name: Schema.String }))
const Article = Entity.define('Post', Schema.Struct({ id: PostId, title: Schema.String }))
const Press = Entity.relate({ Writer, Article }, { Article: { author: Relation.one(Writer) } })

type WriterId = import('foldkit-entity').IdOf<typeof Press.Writer> // AuthorId

const ByLine = Entity.select(Press.Article, { author: true })
// { author: EntityRef<'Author', AuthorId> }

Entity.input(Press.Article, Schema.Struct({ authorId: AuthorId }), {
  authorId: Relation.input(Press.Article.relations.author), // a PostId, or any text, is a type error
})
```

- `IdOf<E>` is the type of the `id` field; `EntityRef<Name, Id>` carries it, and
  `Relation.input` takes it (`Id | null` for an optional `one`, a list for a
  `many`).
- A ref's schema is the id's own, so a pattern or a check on the id holds for
  every ref to it.
- **An id is text.** A ref travels and is stored as text, so an Entity whose `id`
  is a number (or has no `id` field) has refs with a plain `string` id: the
  number as text.
- A Selection carries its Entity's id type, so `foldkit-remote`'s
  `Data.get(PostPage, id)` takes a `PostId` and refuses an `AuthorId`, or plain
  text.
- An Entity with `id: Schema.String` has plain `string` ids and refs: a brand
  is opt-in.

## Selecting a view

A Selection names the members a consumer wants and carries the schema of the
value that results. Whoever produces the data (a server adapter, a test, or a
form) decodes against `selection.schema`.

```ts
const AuthorOption = Entity.select(Blog.Author, { id: true, name: true })

const PostRow = Entity.select(Blog.Post, {
  title: true,
  commentCount: true,
  author: AuthorOption,
  editor: AuthorOption,
  comments: true,
})

type PostRow = Selected<typeof PostRow>
// {
//   title: string
//   commentCount: number
//   author: { id: string; name: string }
//   editor: { id: string; name: string } | null
//   comments: ReadonlyArray<{ entity: 'Comment'; id: string }>
// }
```

| Member | Select with | Yields |
| --- | --- | --- |
| Field, Derived | `true` | the member's own schema, checks included |
| Relation | `true` | an `EntityRef`: `{ entity, id }` |
| Relation | a Selection of its target | that Selection's value |
| `many` Relation | `Entity.page(selection, window)` | a page of that Selection's values: `{ items, hasNext, hasPrevious }` |

A `many` relation yields an array, and an optional `one` is nullable. A
Selection is an ordinary value, so `AuthorOption` above is declared once and
reused. Nesting is always explicit, which is what keeps a cycle finite.

### A page of a relation

A post may have ten thousand comments. `Entity.page` reads a `many` relation a
page at a time:

```ts
const CommentBody = Entity.select(Blog.Comment, { body: true })

const PostWithComments = Entity.select(Blog.Post, {
  title: true,
  comments: Entity.page(CommentBody, { first: 10 }),
})
// { title: string, comments: { items: { body: string }[], hasNext: boolean, hasPrevious: boolean } }
```

The window is `first` with an optional `after`, or `last` with an optional
`before`, each cursor a string and each size a non-negative integer;
`Entity.page` throws for any other combination. A page is a
view's shape, as neutral as "`many` means an array", so it is declared here.
What a cursor is and how the rows are ordered belong to whoever fetches: the
cursor is an opaque string an earlier answer handed out. Reading on is another
Selection with another window.

An unknown member, a nested Selection on a field, a page of a `one` relation,
and a Selection of the wrong
Entity are type errors, and `Entity.select` throws for untyped callers. The
types tell Entities apart by name, so a Selection of another Entity that
shares the name is caught only by the throw.

## Attaching metadata

An interpreter declares a [`foldkit-metadata`](../metadata/README.md) key and
attaches entries to the entity or to members. Entity core never reads them.

```ts
import { Metadata } from 'foldkit-metadata'

const Labels = Metadata.key<string>('my-admin/labels', {
  merge: labels => [...new Set(labels)],
  summarize: label => label,
})

const CmsPost = Blog.Post.pipe(
  Entity.annotate(Labels.of('Post')),
  Entity.annotateMembers({ title: Labels.of('Title'), author: Labels.of('Byline') }),
)

Labels.get(CmsPost.fields.title.metadata) // ['Title']
Entity.same(CmsPost, Blog.Post) // true: the metadata changed, the entity did not
```

Annotating again combines with what is there, using the key's own `merge`.

### A schema's own words

A label or a help text written on a schema (`annotate({ title, description })`)
is read with `Words.of(schema)`, which gives each as an `Option`. Under Effect 4 a
schema with checks resolves to its **last check's** annotations, which say what
the check expects and carry no title, so
`Schema.String.annotate({ title: 'Name' }).check(Schema.isMinLength(1))` resolved
directly has no title. `Words.of` falls back to the schema's own annotations. A
form's labels, Crud's columns and the page Builder's inspector read words
through it.

```ts
import { Schema } from 'effect'
import { Words } from 'foldkit-entity'

Words.of(Schema.String.annotate({ title: 'Name' }).check(Schema.isMinLength(1))).title
// Option.some('Name')
```

## Saying something about a row: `Expr`

An Entity says what a domain has. An `Expr` says something about one row of it,
as a value. This section is the reference; the
[Expressions guide](../../docs/expressions.md) teaches the language in order,
with one body answered by SQL, by `evaluate` and by `Judge`.

```ts
import { Schema } from 'effect'
import { Expr, Order } from 'foldkit-entity'

const byTitle = Expr.eq(Blog.Post.fields.title, Expr.input('title', Schema.String))
const isPublished = Expr.eq(Blog.Post.fields.published, true)
const newestTerms = [Order.desc(Blog.Post.fields.title), Order.asc(Blog.Post.fields.id)]
```

Building one produces pure data; an interpreter runs it
(`foldkit-remote-drizzle` compiles it to SQL, `evaluate` judges rows in memory),
so one query means the same thing on client and server.

> **Why `evaluate` lives here.** It is the reference semantics of the
> language: what each operation means over rows already in hand. It may depend
> on the language and nothing else (no database, no transport, no Remote
> concept), and a page importing only `Entity` does not carry it.

A comparison coerces what it is given, so the common forms read as they mean: a
field becomes a reference, a plain value becomes a literal, and an `Expr` is
already one. What it will not do is compare a field to the wrong kind of value —
`Expr.eq(Blog.Post.fields.title, 42)` is an error where it is written, rather
than a row that never matches. The value's type comes from the left, so `eq` takes
the field on the left; `Expr.eq('Hello', Blog.Post.fields.title)` is refused with
that sentence. The comparisons (`lt`, `gte`, …) also take a field second,
wrapped in `Expr.field(…)`.

A field or a relation is one only if this package made it. An object that looks
like one (`{ "_tag": "Field", … }` in a request's JSON, or a copy,
`{ ...Post.fields.title }`) throws, so whoever sent a value cannot choose which
column it is read from. To compare a JSON column with an object like that, pass
`Expr.literal(value)`.

#### Write values as rows store them

A query runs over stored rows, and a stored row holds each value in its encoded
form: a date kept as text is its ISO text, not a `Date`. So a value you compare
with a field, and each input you give a run, is written in that form too:

```ts
const Meeting = Entity.define(
  'Meeting',
  Schema.Struct({ id: Schema.String, at: Schema.DateFromString }),
)
const At = Query.from(Meeting).pipe(
  Query.where(Expr.eq(Meeting.fields.at, Expr.input('at', Schema.DateFromString))),
)
const meetings = [{ id: 'm1', at: '2026-01-02T00:00:00.000Z' }]

evaluate(At, { at: '2026-01-02T00:00:00.000Z' }, meetings) // [{ id: 'm1', … }]
evaluate(At, { at: new Date('2026-01-02') }, meetings)
// throws: input "at" was given decoded, … it is a Date, … (here text); encode it first, with Schema.encodeSync
```

A `Date` would equal no row, and the empty list would look like an answer, so
`evaluate`, `evaluateEach`, `Judge` and the SQL compiler all refuse an input its
Schema's encoded side does not admit, before they read a row. The error names the
input and never its value. An input you leave out is null. A literal of the wrong
form (`Expr.eq(Meeting.fields.at, new Date())`) is a type error, and throws where
it is written if its type hides it. `foldkit-remote`'s queries encode their input
for you.

`dependenciesOf(...)` says which fields and inputs an expression reads and which
operations it uses, so a planner knows what it needs and an interpreter can
refuse a query it cannot run. Each field names its `owner`, the Entity's
identity, as well as the Entity's name, so two Entities defined with the same
name are two entries.

Every node is frozen as it is built, so a query is the value it was when
`Query.where` checked it: nothing can swap a field or a literal in afterwards.

A node can be shared (`Expr.eq(n, n)`), and the analysis visits each one once.
An interpreter does not: `evaluate` reads a predicate as a tree on every row,
and the SQL compiler writes a shared operand out wherever it appears. So a
query whose predicates and order terms expand past `maxQueryNodes` (1,000)
nodes, counting a shared node on each path that reaches it, is refused where
it is built.

### Data-last: `step` with Effect's `pipe` and `flow`

Every comparison (`eq`, `lt`, `lte`, `gt`, `gte`, `contains`, `in`) and every
operator has a `step` member: the call without its subject. It builds exactly the
node the data-first call builds, so it is a spelling, not a second meaning.

```ts standalone
import { Schema, flow, pipe } from 'effect'
import { Collation, Entity, Expr, Text } from 'foldkit-entity'

const Post = Entity.define(
  'Post',
  Schema.Struct({ id: Schema.String, status: Schema.Literals(['draft', 'live']), upc: Schema.String }),
).pipe(Entity.annotateMembers({ upc: Collation.of(Collation.binary) }))

const isDraft = pipe(Post.fields.status, Expr.eq.step('draft'))
// the same node as Expr.eq(Post.fields.status, 'draft')
const startsWithA = pipe(Post.fields.upc, Text.startsWith.step('A'))
const draftOrLive = flow(Expr.in.step(['draft', 'live']))
const anyStatus = draftOrLive(Post.fields.status)
```

- `step` has one signature, so reads stay exact through `pipe` and `flow`
  (`isDraft` reads `'Post'`, and `Query.where` still refuses a predicate over
  another Entity). An overloaded callable would lose them, which is why it is a
  member and not the function's own data-last form.
- A wrong value is refused at the step: `pipe(Post.fields.status, Expr.eq.step(42))`
  is an error where it is written. `Expr.eq(Post.fields.status)` is still an arity error.
- The `step` of `lt`, `lte`, `gt` and `gte` takes the options its builder takes
  (`Expr.lt.step('m', { collation })`); an operator's takes none, so a call that
  needs a collation is written data-first. A step takes the arguments past the
  first, then the first: an operator of one argument has a `step()` that takes
  nothing, and `Text.startsWith.step(prefix)` takes one.
- Data-first stays the form to learn first; a step earns its place in a chain.

### Asking a question that depends on an input, without branching on it

Since an input is a placeholder, a query cannot choose between two shapes based
on what it was given. It does not need to: a question that looks like a branch
is usually a comparison waiting to be written.

```ts
const Entry = Entity.define(
  'Entry',
  Schema.Struct({ id: Schema.String, label: Schema.String, archivedAt: Schema.NullOr(Schema.String) }),
)
const input = {
  archived: Expr.input('archived', Schema.Boolean),
  search: Expr.input('search', Schema.String),
}

// A list that shows archived entries or unarchived ones, as the reader asks:
Expr.eq(Expr.isNotNull(Entry.fields.archivedAt), input.archived)

// A search box that filters when something is typed and not when nothing is:
Expr.contains(Entry.fields.label, input.search)
```

The first is "is-archived equals what you asked for". The second relies on
everything containing the empty string. Both are one static body, and both ask
exactly what `archived ? … : …` and `search === '' ? … : …` asked.

`isNull` and `isNotNull` are the same node with the answer absence gives
flipped, so nothing has to negate a predicate to get the other.

**`contains` is case-insensitive**, which is what a search means — and which
has to be said, not left to the interpreter: SQLite's `like` ignores case and
Postgres's does not, so a body that left it open would mean two things. Folding
is ASCII-only, since that is what `lower` does in SQLite without ICU: `É` does
not match `é`, though each matches itself. Text holding a NUL character is
refused by every interpreter here, in `contains`, `eq` and `in` alike, since
Postgres text cannot hold one and SQLite compares only up to it.

**`in` asks whether a value is one of a list**, written out
(`Expr.in(Post.fields.status, ['draft', 'live'])`) or given as an input of a
list. Each element is
compared as `eq` compares, and it reads as SQL's `in`: a null value is
unknown, so is no match against a list holding a null, and an empty list
matches no row (on Postgres too, which refuses `in ()`; the compiler says
`false` instead).

**`contains` searches text, and its operand is constrained to text.** Over a
number it would compile to `lower(rank) like …`, which SQLite coerces into an
answer and Postgres rejects at runtime, so a non-text operand is a compile
error where it is written. Nullable text is allowed, and there an empty search
is not the same as no filter: a null contains nothing, not even the empty
string, so its rows drop out.

### Who asks, and when: the context

A write's context is part of the language. `Expr.viewer(User)` is whoever
asks, as a User's id, and null for a visitor or a viewer of another Entity, so
a comparison with it holds of no row. `Expr.now` is the time, in milliseconds.
Neither is a field or an input: each interpreter reads them from the context
it is given.

```ts standalone
import { Option, Schema } from 'effect'
import { Entity, Expr, Query, evaluate } from 'foldkit-entity'

const User = Entity.define('User', Schema.Struct({ id: Schema.String }))
const Note = Entity.define('Note', Schema.Struct({ id: Schema.String, ownerId: Schema.String }))

const MyNotes = Query.from(Note).pipe(
  Query.where(Expr.eq(Note.fields.ownerId, Expr.viewer(User))),
)
const ada = { entity: 'User', id: 'ada' }
evaluate(MyNotes, {}, [{ id: 'n1', ownerId: 'ada' }, { id: 'n2', ownerId: 'bo' }], {
  context: { viewer: Option.some(ada), now: Option.none() },
})
// [{ id: 'n1', ownerId: 'ada' }]
```

The viewer is a ref (`EntityRef`), so a viewer of another Entity reads null.

A server gives them from `RemoteServer.make({ viewer })` and its clock; a
client from `Remote.make({ viewer })`, with no reading of the time a server
judges a list at, so a list over `Expr.now` is the server's to say. A run
given no context, or no reading of a time it reads, refuses the body
(`ContextMissingError`) rather than reading a visitor or a null. A write's
computed assignment may not read them; a member whose value they give is
declared with `Entity.sets`.

### Which rows: `Query`

<!-- docs-check standalone
import { Schema } from 'effect'
import { Collation, Derived, Entity, Expr, Order, Query, Relation } from 'foldkit-entity'

const BlogAuthor = Entity.define('Author', Schema.Struct({ id: Schema.String, name: Schema.String }))
const BlogComment = Entity.define('Comment', Schema.Struct({ id: Schema.String, body: Schema.String }))
const BlogPost = Entity.define(
  'Post',
  Schema.Struct({ id: Schema.String, title: Schema.String, published: Schema.Boolean }),
).pipe(Entity.derived({ commentCount: Derived.make(Schema.Number) }))
const Blog = Entity.relate(
  { Author: BlogAuthor, Post: BlogPost, Comment: BlogComment },
  {
    Post: {
      author: Relation.one(BlogAuthor),
      editor: Relation.one(BlogAuthor, { optional: true }),
      comments: Relation.many(BlogComment),
    },
    Comment: { post: Relation.one(BlogPost), author: Relation.one(BlogAuthor) },
  },
)
const byTitle = Expr.eq(Blog.Post.fields.title, Expr.input('title', Schema.String))
-->

A `Query` is an Entity to read, the predicates every row must hold, and the
order to read them in — composed with `pipe`, one immutable value per step:

```ts
import { Query } from 'foldkit-entity'

const published = Query.where(Expr.eq(Blog.Post.fields.published, true))
const newest = Query.orderBy(Order.desc(Blog.Post.fields.title))

const recent = Query.from(Blog.Post).pipe(published, newest)
const oneOf = Query.from(Blog.Post).pipe(published, Query.where(byTitle))
```

`published` and `newest` are fragments: written once, piped into any query over
the same Entity. Composing builds an immutable query value; an interpreter runs
it when asked. A fragment over another Entity is refused where it is
piped: a predicate's type names the Entities its fields belong to, so
`Query.from(Blog.Post).pipe(Query.where(Expr.eq(Blog.Comment.fields.body, 'x')))`
reads `a predicate reads Comment, but the query is from Post`, and an ordering
term over another Entity is refused by `Query.orderBy` the same way. The same check
runs again when the query is built, for what a type cannot see: a predicate
typed plainly as `Predicate`, or two Entities that share a name.

**Two `where`s conjoin and two `orderBy`s append.** Neither replaces what came
before, so piping a fragment can only ever narrow a query, never silently undo
part of it. An earlier ordering term stays the more significant one, which is
what makes a later `Query.orderBy(Order.asc(id))` a tie-breaker.

**A sort the reader picks is part of the body too.** `Order.chosen` maps each
name the input's sort can hold to a field, so the server and the client read one
declaration of what `title` means, and the client can tell which edits may move
a row:

```ts
import { type InputExpr } from 'foldkit-entity'

const PostSort = Schema.NullOr(
  Schema.Struct({ by: Schema.Literals(['title', 'id']), direction: Schema.Literals(['asc', 'desc']) }),
)
const sorted = (sort: InputExpr<typeof PostSort.Type>) =>
  Query.from(Blog.Post).pipe(
    Query.orderBy(Order.chosen(sort, { title: Blog.Post.fields.title, id: Blog.Post.fields.id })),
  )
```

Every name the sort can hold needs a field, or it does not compile. A `null`
sort chooses none, and the terms after it decide. `foldkit-crud`'s
`Sort.make(['title', 'id']).Schema` is such a sort. `Query.orderFor(query, input)`
is the fixed terms for one input, which is what every interpreter sorts by.

**Every order is total.** `orderFor` ends it on the Entity's id, ascending,
unless the terms already read the id, so rows with equal keys come out in one
order on every interpreter rather than each breaking ties its own way.

**How text orders is declared, or left to the server.** Left unsaid, SQLite
compares bytes, Postgres follows the database's locale and a plain JavaScript
sort follows UTF-16 code units. A field declares its collation, which SQL
compiles, and `Query.placement` says whether a client can order the same way.
`evaluate` refuses an order over text with no declared collation, with the
reason `Query.placement` gives, so a page and the reference agree on whether
the question can be answered; a database orders such text by its own default,
which differs between SQLite and Postgres. `evaluateEach`, which only judges
membership, does not refuse, and its `matched` list is then in code point
order:

```ts
const Tagged = Entity.define('Tagged', Schema.Struct({ id: Schema.String, name: Schema.String })).pipe(
  Entity.annotateMembers({ name: Collation.of(Collation.asciiFold) }),
)
const byName = Query.from(Tagged).pipe(Query.orderBy(Order.asc(Tagged.fields.name)))
Query.placement(byName, {}) // { _tag: 'Placeable' }
```

- `Collation.binary` is code point order: SQLite `BINARY`, Postgres
  `COLLATE "C"`. An id is `binary` unless it says otherwise.
- `Collation.asciiFold` folds ASCII letters, then compares by code point:
  SQLite `NOCASE`, Postgres `lower(x COLLATE "C")`.
- `Collation.locale('en-US')` is the backend's own, ordered on the server and
  never by a client.

A term overrides its field's: `Order.asc(field, { collation })`.
`Query.placement(query, input, { operators })` says whether a client can order the rows exactly
as the server does: every term over a number or a boolean (a row may lack it), over text with a
portable collation, or a call whose primitive operators the client's table runs. A body with no
order, text with none declared, a locale, or an operator the table lacks is `NotPlaceable`, with
the reason.

The list of predicates **is** the conjunction: a query wanting three
conditions writes three `where`s. `Expr.and` is for a conjunction inside
something else, and `Expr.or` and `Expr.not` are the other two connectives:

```ts
const Product = Entity.define(
  'Product',
  Schema.Struct({
    id: Schema.String,
    description: Schema.String,
    upc: Schema.String,
    status: Schema.String,
    cents: Schema.Number,
  }),
)
const filters = {
  search: Expr.input('search', Schema.String),
  status: Expr.input('status', Schema.NullOr(Schema.String)),
}

// A search over two fields: a product whose description or UPC holds the text.
Expr.or(
  Expr.contains(Product.fields.description, filters.search),
  Expr.contains(Product.fields.upc, filters.search),
)

// A filter that applies only when its input is given (`filters.status` may be null).
Expr.whenGiven(filters.status, status => Expr.eq(Product.fields.status, status))
```

They mean what SQL's do, three-valued: a comparison of a null is unknown, a row
is kept only when its predicate is true, `or` takes true over unknown and `and`
takes false over it, and **`not` of an unknown is unknown**. So
`Expr.not(Expr.eq(field, 'draft'))` leaves out a row whose `field` is null;
"everything but drafts", nulls included, is
`Expr.or(Expr.isNull(field), Expr.not(Expr.eq(field, 'draft')))`. `and` and
`or` need an operand (an empty one would match every row, or none), a nested
one of the same kind is flattened into its parent, and one operand is that
operand. An interpreter that runs per request decides an operand that reads no
field before it writes anything: `whenGiven` compiles to `true`, which filters
nothing, when its input is null, and to the predicate alone when it is given.
`Expr.implies(a, b)` is `Expr.or(Expr.not(a), b)`, the same nodes: `b` binds
only the rows `a` holds of (`Expr.implies(Expr.eq(Product.fields.status,
'active'), Expr.gt(Product.fields.cents, 0))`).

**Comparisons** order two values: `Expr.lt`, `lte`, `gt` and `gte`.

```ts
Expr.lt(Product.fields.cents, 1000)

// A range of dates, stored as ISO strings, which order by time under binary:
const Shipment = Entity.define('Shipment', Schema.Struct({ id: Schema.String, shippedAt: Schema.String }))
const range = { from: Expr.input('from', Schema.String), until: Expr.input('until', Schema.String) }
Expr.and(
  Expr.gte(Shipment.fields.shippedAt, range.from, { collation: Collation.binary }),
  Expr.lt(Shipment.fields.shippedAt, range.until, { collation: Collation.binary }),
)
```

Numbers compare as numbers, and nothing compares across kinds or for a value
stored as neither a number nor text. Text orders by a collation, and the
defaults disagree (above), so text is compared only under `Collation.binary`
or `Collation.asciiFold`, passed or declared on a side that carries one (a
field, a path to one, an operator call with a collation): anything else
throws where the comparison is built. A value is
compared in its encoded form, which is why a date stored as an ISO string is
text here. A null on either side is unknown, as in SQL. There is no `between`;
it is the `and` above.

**Sums and differences** are numbers too: `Expr.add(a, b)` and `Expr.sub(a, b)`,
over number fields, inputs, literals and each other, on either side.

```ts
const price = { discount: Expr.input('discount', Schema.Number) }
Expr.gte(Expr.sub(Product.fields.cents, price.discount), 100)
Expr.show(Expr.sub(Product.fields.cents, price.discount)) // '(Product.cents - $discount)'
```

They are the kernel's primitive operators `number.add` and `number.subtract`,
which every memory table runs and every binding's SQL kernel holds: `+` and `-`
in memory, in SQLite and in Postgres, and conformance cases hold the three to
one answer. A null on either side gives null; a text operand is a type error
where it is passed. A comparison, an order term, an invariant, a write's `when`
and its `compute` read one as any number, and a sum of integers computes an
integer field. An integer sum past 2^53 - 1, where a double no longer holds
every integer, is refused in memory (a `QueryEvaluateError`); the SQL both
databases run gives `NULL` there, since SQL has no refusal.

### Reading across relations: `Expr.path` and `Expr.exists`

A predicate may read the row a `one` relation points at, and ask whether any
row points at this one. Both start on the query's own row, so they belong in
its `where`:

<!-- docs-check
const UserFields = Entity.define('User', Schema.Struct({ id: Schema.String, handle: Schema.String }))
const PostFields = Entity.define('Post', Schema.Struct({ id: Schema.String, body: Schema.String }))
const FollowFields = Entity.define(
  'Follow',
  Schema.Struct({ id: Schema.String, followerId: Schema.String }),
)
-->

```ts
const { Post, User, Follow } = Entity.relate(
  { Post: PostFields, User: UserFields, Follow: FollowFields },
  { Post: { author: Relation.one(UserFields) }, Follow: { followee: Relation.one(UserFields) } },
)

// Posts by a handle: a field of the row `author` points at.
const ByHandle = Query.from(Post).pipe(
  Query.where(
    Expr.eq(Expr.path(Post.relations.author, User.fields.handle), Expr.input('handle', Schema.String)),
  ),
  Query.orderBy(Order.asc(Post.fields.id)),
)

// Posts whose author the reader follows: some Follow points at the author, and is theirs.
Expr.path(
  Post.relations.author,
  Expr.exists(Follow.relations.followee, Expr.eq(Follow.fields.followerId, Expr.input('me', Schema.String))),
)
```

(`packages/entity/test/readmePaths.test.ts` runs these, with the three Entities
it declares.)

- `Expr.path(relation, end)` follows a `one` relation, then reads `end` there:
  a field, a further path, or an exists. A null link, or a row the reader may
  not see, reaches no row, and the field reads null, as SQL's scalar subquery
  does. At most four relations.
- `Expr.exists(relation, where?)` names the pointing edge, a `one` relation of
  another Entity (`Follow.followee`), as `Derived.count` does. Only rows the
  reader may see count. `where` reads the pointing row's own fields, the
  input and the context (`Expr.viewer`, `Expr.now`); another Entity's field or
  a further path or exists is refused where it is written.
- A list does not order by a path.

A `one` relation is itself an operand: the id it points at, typed as the
target's id, and null where an optional one points nowhere. So a rule compares
the link, and no field over the same column has to repeat it:

```ts
// Posts by whoever asks: where `author` points.
const Mine = Query.from(Post).pipe(Query.where(Expr.eq(Post.relations.author, Expr.viewer(User))))
```

A row given to an interpreter holds the relation under its key as that id, as
`Held.rows` takes it; SQL reads the column the relation is stored on. A list
does not order by a link: a client holds it as a ref, not as the id it would
order by.

`foldkit-remote-drizzle` compiles both to subqueries under each reached
table's `visible` rule. `evaluate`, given one table's rows, cannot follow them: it
refuses such a body, as it refuses any operation it does not run. `Judge`,
below, reads them from what a holder has.

### Judging what you hold: `Judge`

`evaluate` reads a missing key as null, which is right for a server holding
every row and wrong for a client holding some: "this field is null" and "I was
never sent it" are different answers. `Judge` reads a row as a holder has it
(`HeldRow`) and keeps the two apart:

```ts
import { Option } from 'effect'
import { Held, Judge } from 'foldkit-entity'

const holder = Held.rows([
  { entity: Post, rows: [{ id: 'p1', body: 'hi', author: 'u1' }, { id: 'p2', body: 'yo', author: 'u2' }] },
  // Ada is held; u2 is not, and this holder may lack users.
  { entity: User, rows: [{ id: 'u1', handle: 'ada' }], complete: false },
])
Judge.query(ByHandle, { handle: 'ada' }, Option.getOrThrow(holder.row(Post, 'p1')))
// { _tag: 'True', evidence: none }
Judge.query(ByHandle, { handle: 'ada' }, Option.getOrThrow(holder.row(Post, 'p2')))
// { _tag: 'Unknown', reason: 'User u2 is not held', obligation: none }
```

A verdict is metakit's `Verdict` (read it with `Verdict.match` from `@doeixd/metakit`):
`True`, `False` or `Unknown`. A predicate SQL leaves null is `False` (a row is
not kept on it; `Judge.predicate` gives the witness `'null'`); `Unknown` means the answer
rests on a field or row the holder lacks or may not see, or on an operator only
the server runs. What can decide anyway does: a null beside an unheld value,
`and`'s false, `or`'s true, an exists' held witness. An exists is false only
where the holder's `pointing` says it misses no row: it is given what the
filter fixes (`Pinned`, each `eq` of a field and a literal, an input or the
viewer), so a holder that holds every row with those values (a client's list
of whom the viewer follows) can say so without holding every pointing row.
`Judge.pins(predicates, { input, context })` works out what a conjunction
fixes, and whether that is all it says. `Judge.query(…, {
serverOnly })` names a filter the server adds that the holder does not run. The
law, checked against SQL by `foldkit-entity/conformance`'s `relationalCases`:
where `Judge` knows, it is what the server answers.

### Saying what an interpreter can run

An `Expr` is only portable if the thing running it says what it runs.
`Query.unsupported(query, supported)` names the operations a query needs that
an interpreter does not have:

```ts
const missing = Query.unsupported(ByHandle, ['eq', 'isNull', 'isNotNull'])
// ['path']: ByHandle reads a path, which this interpreter does not list
if (missing.length > 0) throw new Error(`cannot run ${missing.join(', ')}`)
```

The refusal belongs to the interpreter, not here: one that compiles at
registration and one that runs a body directly fail at different moments. What
matters is that it refuses rather than skipping the operation — an interpreter
that quietly drops a `contains` it cannot compile answers a different question
in full confidence, and every test it does support still passes.

### Reading one back

`Query.show(query)` renders a body as text, one clause per line. A list of
published posts by slug, newest first, reads:

```text
FROM Post
WHERE Post.slug = $slug
  AND Post.published = true
ORDER BY Post.updatedAt DESC
```

It is for a person (an explanation, a diagnostic, a test asserting on a whole
predicate at once), never for an interpreter: an input is `$slug` rather than
a bound parameter, `contains` is named rather than rendered as somebody's
`like`, and no dialect's escaping or collation is implied. `Expr.show(node)`
does the same for one expression.

A `Query` specifies which rows to match and how to order them. Which fields to
return belongs to a Selection, while page sizes, missing-row handling, and live
updates belong to the consumer running the query.

## Rows of several shapes: variants

> Experimental: covers the Entity, its Selections, and `Expr`. Remote's store,
> forms, and guards read the stored row for now.

A domain search answers `Available`, with a price and a term, or
`Unconfirmed`, with neither. `Entity.defineVariants` declares that as one
Entity whose row is one of its cases, each case's fields by its tag, the shape
`Schema.TaggedUnion` takes:

```ts
const DomainName = { id: Schema.String, name: Schema.String }
const Domain = Entity.defineVariants('Domain', {
  Available: { ...DomainName, price: Schema.Finite, years: Schema.Int },
  Unconfirmed: DomainName,
})

// The row: Effect's tagged union of the cases, with its own `match`.
const priceOf = (row: typeof Domain.variants.Type) =>
  Domain.variants.match(row, { Available: ({ price }) => price, Unconfirmed: () => 0 })
```

One Entity exposes two views of each row:

| View | Shape |
| --- | --- |
| Typed row (`Domain.variants`) | `{ _tag: 'Available', id, name, price, years } \| { _tag: 'Unconfirmed', id, name }` |
| Stored row (`Domain.fields`) | `{ _tag, id, name, price \| null, years \| null }` |

- **The stored row** is what `fields` and `schema` describe: `_tag`, every
  field all cases have as declared, and every other field nullable, since a
  row of another case holds null there (a field whose stored form holds null
  already, `Schema.OptionFromNullOr`, stays as it is). It is what every
  interpreter reads, so a table, a Remote read and a form work as they do for
  any Entity.
- **The row** is `Domain.variants`, branched on with its `match`, never by
  reading which fields are null. `Entity.variantsOf(Domain)` holds the codec
  between the two (`stored`): a stored row, encoded, decodes to its case, and
  one holding another case's field is refused.
- **Each case says what it holds.** A case gets an invariant wherever a stored
  row could break it: it has a field of its own that may not be null, or
  another case has a field it must not hold (`variant_Available`: an Available
  holds `price` and `years`; `variant_Unconfirmed`: an Unconfirmed holds none
  of them), so `Entity.judge`
  and a form refuse a row that mixes cases, and `foldkit-remote-drizzle`
  writes each as a CHECK.

A key in several cases is one stored field, so it is declared once and spread
into each, as `DomainName` is. Refused where declared: fewer than two cases, a
case declaring `_tag`, an optional key, and a key with two different schemas.

`Expr.is` narrows a predicate to a case. Given a function, it hands it the
case's fields typed as the case holds them, never null:

```ts
const CheapDomains = Query.from(Domain).pipe(
  Query.where(Expr.is(Domain, 'Available', ({ price }) => Expr.lt(price, 20))),
)
```

It is `_tag = 'Available'` and the predicate, so it is false, not unknown, on
an Unconfirmed: `Expr.not` of it keeps every Unconfirmed, where
`Expr.not(Expr.lt(Domain.fields.price, 20))` drops them, since their stored
`price` is null. Given a `one` relation to a variant Entity, it reads the
case of the row the relation reaches, each field as a path (`Expr.is(
Cart.relations.domain, 'Available', …)`). Several cases at once are
`Expr.in(Domain.fields._tag, ['Available', 'Unconfirmed'])`.

A Selection that selects `_tag` reads the row as its case: its schema is a
tagged union whose cases hold the selected fields they have, typed as the
case holds them, and every selected relation and derived member.

```ts
import { type Selected } from 'foldkit-entity'

const Quote = Entity.select(Domain, { _tag: true, name: true, price: true })
type Quote = Selected<typeof Quote>
// { _tag: 'Available', name: string, price: number } | { _tag: 'Unconfirmed', name: string }
const shown = (quote: Quote) =>
  Quote.schema.match(quote, { Available: ({ price }) => `$${price}`, Unconfirmed: () => 'taken?' })
```

Without `_tag` a Selection is the stored row's Struct, and a field only some
cases have is refused there, at the type and where it is written: nothing
would say which case a row is.

## Reading an operation's input

> Experimental: the smallest mapping that several operation shapes and
> [`foldkit-form`](../form/README.md) needed.

Each operation (a Remote mutation, an RPC, or a form) decides its own input
schema. `Entity.input` takes that operation's input schema and maps each key to
the Entity so consumers can read field metadata for labels or relation targets
for pickers.

```ts
const CreatePostInput = Schema.Struct({
  title: Schema.String,
  authorId: Schema.String,
  notify: Schema.Boolean,
})

const CreatePostById = Entity.input(Blog.Post, CreatePostInput, {
  authorId: Relation.input(Blog.Post.relations.author),
  notify: Entity.unmapped,
})

CreatePostById.members.title // Blog.Post.fields.title: it names a field, so it maps itself
CreatePostById.members.authorId.relation.target() // Blog.Author: what a picker chooses from
CreatePostById.members.notify // Entity.unmapped: about the operation, not the Post
```

- A key that names a field, with a value that fits it, maps itself (the fit is
  the types' to check; at run time any key naming a field maps). Only the
  present value has to fit: a key may be optional (a partial update), admit
  `null` (clearing it), or hold an `Option` (an id absent for something new),
  which is the input schema's rule to make.
  A declared write (`Write.update`, `Write.insert`) writes what an `Option`
  holds and nothing for one holding nothing or a key left out; its id may not
  be absent, since it names the row it writes.
- Every other key needs an entry: a Field under another name, a relation's ids
  with `Relation.input(relation)`, or `Entity.unmapped`. Nothing is inferred
  from a name like `authorId`.
- An entry may name the member by its key: `{ headline: 'title', authorId: 'author' }`
  is the `title` Field and `Relation.input` of `author`. It is the same reading,
  checked the same way; a name that is no field or relation is a type error.
- `Entity.fields(Post, 'id', 'title')` is those fields' schemas, to spread into
  the input's struct, so the input keeps the field's rules without repeating
  `Post.fields.title.schema` per key.
- `Relation.input` expects one id for a `one`, `id | null` for an optional
  `one`, and an array of ids for a `many`.
- A derived member cannot be written, and a member of another Entity cannot be
  mapped. Both are type errors and throw.

### An input that holds the target itself

A post created together with a new author carries the author, not an id.
`Relation.nested` maps the key to the relation and to an input of its target:

```ts
const NewAuthor = Entity.input(Blog.Author, Schema.Struct({ name: Schema.String }))

const CreatePost = Entity.input(
  Blog.Post,
  Schema.Struct({ title: Schema.String, author: NewAuthor.schema }),
  { author: Relation.nested(Blog.Post.relations.author, NewAuthor) },
)
```

A `one` holds the nested input's value, a `many` a list of them, which the
types check; the nested input must be of the relation's target, checked by
type and at runtime. `Entity.selectFor` then loads what the nested input writes of the
target, and `Entity.valuesFor` turns the loaded target back into nested values.
What a nested write *does* (insert, update, replace the list) is the
operation's handler to decide.

### Showing what is there

An edit screen has to load the current values and turn them into input values.
Both follow from the reading, so neither is written by hand:

```ts
const PostForEdit = Entity.selectFor(CreatePostById)
// a Selection of `title` and `author`, the members the input writes; `author` as a ref

Entity.valuesFor(CreatePostById, { title: 'Hello', author: { entity: 'Author', id: 'a1' } })
// { title: 'Hello', authorId: 'a1' }
```

`selectFor` selects every member the input writes, by the member's key, with
each relation as refs. `valuesFor` reads such a value back under the input's
keys: a field as it is, a relation as the id or ids of what it holds. A relation
read without its ids (a nested Selection that left `id` out) fills nothing. An
unmapped key appears in neither, since the Entity knows nothing about it.

The schema is an ordinary `Schema.Struct`, so declare it once and give the same
value to the operation, for example `Mutation.make('CreatePost', { Input:
CreatePostInput, … })` in `foldkit-remote`.

## Declaring what an input writes

An input says what each key *is*; a `Write` says what an operation *does* with
them: `Write.update` one row, named by a key, setting every other key mapped to
a field; `Write.insert` a row under an id the client chose; or `Write.delete`
one, which sets nothing.

```ts
import { Write } from 'foldkit-entity'

const EditPostInput = Schema.Struct({ id: Schema.String, title: Schema.String })
const EditPost = Entity.input(Blog.Post, EditPostInput)
const Edit = Write.update(EditPost, { id: 'id' })

Write.writes(Edit) // the fields and `one` relations any invocation may change
Write.bind(Edit, { id: 'p1', title: 'Compilers' })
// Result.succeed({ entity: 'Post', id: 'p1', values: { title: 'Compilers' }, links: {}, increments: {}, assignments: {} })
```

A `Write` is pure data, like a query body: an interpreter executes it, and only
fields mapped by the operation can be set. `bind` encodes each value through its
field's schema, so the patch is in the store's shape, and takes the keys to
write when an author changed only some. An input's schema may accept a value the
field does not (any integer, for a score under 12). `bind` then fails with the
input's `key`, the `field` and a `message`, and `RemoteServer.write` refuses the
mutation as `Invalid`, naming the field. Half of a surrogate pair (a character cut in two, like
`'\ud83d'`) becomes U+FFFD in every text, inside a JSON value and its keys too, because that is what
a database stores; two keys that become the same text fail like a value the field does not accept.
`Write.rowId` gives the row's id alone. `expect` names a key
holding the revision the row was read at, for an interpreter to write only a row
still at it. An unmapped key is not written. A key mapped to a `one` relation
points the row elsewhere: `bind` gives it as a ref in `links` (none for an
optional relation set to nothing), and each interpreter carries it its own way,
a ref key in a store, a foreign key in a table. A `many` relation or a nested
key is refused where the write is declared.

An application sends a write as a `foldkit-remote` mutation,
`Mutation.write(name, write)`, which names it and types what it may be refused
with. When the input is the row's `id` and fields named for themselves,
`Mutation.update('EditPost', Blog.Post, { set: { title: Schema.String } })`
(and `Mutation.insert`, `Mutation.delete`) is the same mutation in one call:
the input, the write and its name. The input and the write stay values of
their own here, since a form is built from the input alone, and every writer
and `Laws.check` read the write.

### Values no client chooses: `Entity.sets`

Some values no client should choose: who wrote a row, and when. The Entity
says so once, with `Entity.sets`, after `Entity.relate` when it names a
relation. A value is a term of the write's context, `Expr.viewer` or
`Expr.now`, and `on` says which writes set it:

```ts
const AuthoredPost = Blog.Post.pipe(Entity.sets({ author: Expr.viewer(Blog.Author) }, { on: 'create' }))
```

`Expr.viewer(Author)` is whoever asks: a `one` relation to an Author pointed
at them, or a field stored as text holding their id. `Expr.now` is the time,
for a field stored as a number. A path from the viewer is what their row, or
a row reached from it, holds: `Expr.path(Expr.viewer(Member),
Expr.path(Member.relations.team, Team.fields.orgId))` sets a note's `orgId` to
its writer's team's, for a field that holds what the path's end holds. A
server reads it through its own sources as the asker may see them; a client
reads it from the rows it holds, and predicts nothing where it lacks one. A
query body or a guard rule compares with one as with any value
(`Expr.eq(Note.fields.orgId, orgOfViewer)`): SQL reads it in subqueries under
each reached table's `visible` rule, and `Judge` from the rows its holder has
(`rows`), unknown where it lacks the viewer's row.

`on: 'create'` sets the member on every insert; `on: 'write'` on every insert
and every update (an `editedAt`). A delete sets nothing. Every write of the
Entity follows from this one declaration (`write.context`), and a write whose
input sets, links, moves or computes such a member is refused where it is
declared. `Write.contextValues(write, { viewer, now }, read)` works out what
they come to, `read` giving one member of one row at a time for a path. Each interpreter fills them from what
it has: a server from its principal and its clock, a client as a prediction. A
value that comes to null where the member holds none (a visitor) is named
`unfilled`: a server refuses the write, and a client omits the prediction.
Which lists and counts a write updates follows from your Entities' derived
members and query bodies.

### When a write applies: `when`

An update or a delete may also say when it makes sense: `when` is what the row
must hold for it to land, written as a query body is: `() =>
Expr.eq(Post.fields.title, 'Draft')`, or with the input, `({ input }) =>
Expr.eq(Post.fields.title, input.from)`. `row` is the row before the write,
each field as `Expr.field`, as `compute` reads it, so a precondition comparing
the input with the row reads in that order: `({ row, input }) =>
Expr.lte(input.amount, row.balance)`. It reads the row as it is before the write and the input,
and only its own Entity: a field of another is a type error, and refused where
the write is declared. Who is asking is a guard's: a `when` reading
`Expr.viewer` or `Expr.now` (also through a path from the viewer or an exists)
is refused where the write is declared; a writer, given neither, refuses a
hand-built one again where it is served. It is held as
a query body (`write.when`), so an interpreter checks it in the statement that
writes, and a row it does not hold of is refused as unmet. A write declared with
one is a `ConditionedWrite`, which is how `Mutation.write` knows it may be
refused so.

### Moving a number: `increment` and `decrement`

An update may move a number field by an amount the input holds, rather than set
it: `increment: { stock: 'quantity' }` adds the input's `quantity` (an unmapped
key, a number; negative takes away) to the stored `stock`, in the statement that
writes, so no concurrent change is lost. `decrement: { balance: 'amount' }`
takes the amount away, with the same guarantees and caveats: it is bound as the
amount negated (`Write.bind`'s `increments` holds `balance: -amount`), so a
writer adds it as it adds an increment's and a client predicts it the same way.
One key may move several fields (a withdrawal decrements `balance` and
increments `withdrawnToday` by one `amount`); a field moved by both an
increment and a decrement is refused where the write is declared, naming it, as
one also set or computed is. Each entry of `write.increments` says which way it
moves (`direction`). A retry must not add twice, so either it
expects a revision (a retry of a write that landed is then a conflict), or its
writer keeps a ledger, which answers the retry from its record and lets two
concurrent increments both land. `RemoteServer.write` refuses one with neither,
and one of a real number with no revision even under a ledger, unless its
writer pins the row it read (`foldkit-guard`'s writer with a `revision`):
floating-point addition does not associate, so two concurrent sums could land
as two results. The field must be stored as a number that is never null, and
may not be the id, the revision, or set by another key; the amount is an
unmapped key, and an integer field takes an integer amount. Each is refused
where the write is declared. `Write.bind` gives the amounts apart from the values (`increments`), so a
client can add them to the value it holds as it reads it (Remote does), never
fixing a sum over a row that may since have moved. `Write.reads(write)` is what a write
reads from its row: what its `when` reads, each field it increments, what its
assignments read, and the revision. How a declaration, its guard, its writer and
the client fit together is the [declared writes guide](../../docs/declared-writes.md).

### Computing a field: `compute`

An update may also compute a field from the row before it and the input:
`compute: { label: ({ row, input }) => concat(input.prefix, row.name) }`, with an
operator such as the `concat` [below](#operators-each-interpreter-implements). It
reads neither the row after the write nor another Entity, so assignments never
depend on each other, and is refused where it is declared for a field another
key writes or a value of a kind the field does not store.
`Write.computedFrom(write)` gives each computed field with the fields its value
is worked out from, wherever in the expression they are read. A defined operator in
it is expanded there, so `Write.bind` carries it as data (`assignments`, each a
`Computation`: fields by key, values encoded, operators by name; text a
collation compares arrives folded, as a call of `text.lowerAscii`, and a call
carries no collation), which a writer
compiles into the statement and a client predicts by its own table. A
computation does not repeat without effect, so a retry of one is held to it as
an increment's is; without a revision it lands only under a ledger, and there
only where the writer pins the row it read (a guarded writer with a `revision`)
or by an operator declared both commutative and associative and supplied in
memory and SQL.

### The row a write leaves: `Write.apply`

`Write.apply(row, bound, { operators })` is the row a bound write leaves over
the row before it: values set, amounts added (a null stays null, as in SQL),
assignments computed, all by metakit's evaluator. It is the one computation of
that row: a guard judges it, a writer explains a miss by it, a client predicts
it. `unknown` names each field it could not work out (one the row lacks, an
amount added to a value that is no number, or an operator the table lacks),
which keeps what the row holds. A value the evaluator refuses (a sum past the
safe integer range, text holding a NUL character) is a failure, never a write:
`Write.apply` throws a `QueryEvaluateError` carrying the refusal, which a
prediction treats as unknown and a writer answers as its own error. For a sum past
the range it is an `OutOfRangeError`, whose `field` says which one: a writer
refuses that write as invalid, by the field.

### A write as a metakit transition: `foldkit-entity/transition`

`transitionOf(write)` (from `foldkit-entity/transition`) gives a declared write
as a MetaKit `Transition` that its checker, prover and graph can read. You can
pass it to `commutes` from `@doeixd/metakit/pairs` to check whether two writes
can run in either order. Its state is the row's place in
its table, `{ present, row }` (`present` says whether the row is there; `row` is
the Entity's row as the store holds it, where a column may be absent, as in a
row an insert made from the values it was given), its input is the write's input with
each key in its stored form, and what no caller passes arrives as `supplied`
(`suppliedOf(write, context, read)` reads it once: the viewer's id as `viewer`,
the time as `now`).

| Part of the write | Its way of writing |
| --- | --- |
| a key set, a link, a context value | `set` of `row.<field>` |
| `increment`, `decrement` (the amount negated) | `add` |
| `compute` | `set` of the expression, read under `row` |
| an insert | `set` of `present` to true |
| a delete | `set` of `present` to false |

It applies where the row is `present` (an insert: is not), the `when` and
`from` hold, and the revision it `expect`s is the row's; the revision then
moves on by one. It refuses a step that would leave a column holding a value
its field's stored Schema refuses: a decrement taking a `Schema.isBetween({
minimum: 0, ... })` count below zero, for one. A page that only declares and binds writes does not carry it:
the main entry never imports it.

### What a client foresees of a supplied member

A count or an exists says what it is, so a client predicts it for a row it
writes. A `Derived.make` member says nothing, so a client waits for the server,
unless it says how to foresee it:

- `Derived.make(schema, { predict })`: `predict({ entity, row, rows, context })`
  reads the row the write leaves as the holder has it (a `HeldRow`, with the
  holder's other `rows` and the write's `context`) and returns the value,
  encoded, or none where it cannot know.
- `Derived.make(schema, { forbids })`: `forbids(value, surface)` says which
  write to a row the value refuses. `surface` is a `WriteSurface` (`kind`
  `Update` or `Delete`, the `members` it writes, the `relations` it points as
  `Link` or `Unlink`), and the answer is `Option<{ reason }>`, only for a
  definite refusal. A client holding the value refuses that write where it is
  made, showing and sending nothing.

`foldkit-guard`'s `may` declares both.

## What every row and change must hold: invariants

A Schema judges a value, and a write's `when` the row before it. Neither judges
the row a write leaves: with `quantity = 10, reserved = 5`, an update setting
`quantity = 3` decodes, and leaves a row that holds more reserved than there is.
An **invariant** is a rule about a row that is held at every write of that row,
read over the row the write leaves (`after`):

```ts standalone
import { Schema } from 'effect'
import { Entity, Expr } from 'foldkit-entity'

const InventoryFields = Entity.define(
  'Inventory',
  Schema.Struct({ id: Schema.String, quantity: Schema.Number, reserved: Schema.Number }),
)
const Inventory = InventoryFields.pipe(
  Entity.invariant(
    'reservedWithinQuantity',
    ({ after }) => Expr.lte(after.reserved, after.quantity),
    { message: 'Reserved stock cannot exceed the quantity', path: ['reserved'] },
  ),
)

Entity.judge(Inventory, { after: { id: 'i1', quantity: 3, reserved: 5 } })
// { _tag: 'Invalid', failures: [{ id: 'reservedWithinQuantity', … }] }
```

One that reads the row before too (`before`) relates the two, each of which may
be valid on its own: an order that shipped stays shipped. Declare it with
`Entity.transition`, which stores the same rule `Entity.invariant` would and
refuses, where it is declared, one that reads nothing of `before`, so its name
says what kind it is:

```ts
const OrderFields = Entity.define(
  'Order',
  Schema.Struct({ id: Schema.String, status: Schema.Literals(['placed', 'shipped']) }),
)
const Order = OrderFields.pipe(
  Entity.transition(
    'shippedStaysShipped',
    ({ before, after }) =>
      Expr.implies(Expr.eq(before.status, 'shipped'), Expr.eq(after.status, 'shipped')),
    { message: 'A shipped order stays shipped', path: ['status'] },
  ),
)

const shipped = { id: 'o1', status: 'shipped' }
Entity.judge(Order, { before: shipped, after: { ...shipped, status: 'placed' } })
// { _tag: 'Invalid', failures: [{ id: 'shippedStaysShipped', … }] }
```

What a rule reads determines when it runs: rules reading only `after` are
**state invariants** (checked on every create and update, compiled to a SQL
`CHECK` constraint), and rules reading `before` too are **transition
invariants** (checked on updates).

`Entity.readsBefore(invariant)` says which one is, for each of
`Entity.invariants(entity)`, whichever step declared it.

### An invariant that reads another row

A card may be added only to an open board. The board is another row, which
`Expr.path` reads through the card's own relation:

```ts standalone
import { Schema } from 'effect'
import { Entity, Expr, Relation } from 'foldkit-entity'

const BoardFields = Entity.define(
  'Board',
  Schema.Struct({ id: Schema.String, status: Schema.String }),
)
const CardFields = Entity.define('Card', Schema.Struct({ id: Schema.String, title: Schema.String }))
const Related = Entity.relate(
  { Board: BoardFields, Card: CardFields },
  { Card: { board: Relation.one(BoardFields) } },
)
const { Board } = Related
const Card = Related.Card.pipe(
  Entity.invariant(
    'openBoard',
    () => Expr.eq(Expr.path(Related.Card.relations.board, Board.fields.status), 'open'),
    { message: 'That board takes no cards' },
  ),
)
```

A path, and an `Expr.exists`, starts at the row after the write and reads the
other rows as the write leaves them.

**It is held at writes of the card, not of the board.** Shutting a board that has
cards is a write of the board, so no card is judged, and those cards stay on a
shut board until each is next written. `invariant.elsewhere` names what such a
write would change, as data you can print or test:

```ts
Entity.invariants(Card).flatMap(({ elsewhere }) =>
  elsewhere.map(({ entity, key }) => `${entity}.${key}`),
)
// ['Board.status']
```

If the board must be held too, give it an invariant of its own, which its own
writes are held to:

```ts
const HeldBoard = Board.pipe(
  Entity.invariant(
    'shutWhenEmpty',
    ({ after }) => Expr.or(Expr.eq(after.status, 'open'), Expr.not(Expr.exists(Card.relations.board))),
    { message: 'Move its cards first' },
  ),
)
```

Whoever writes a card learns one bit of the board: whether the rule held. A
server tells them only that the row would be invalid, never the board or its field.

`Entity.judge` has one row and no others, so it leaves such a rule `Undecided`,
with the names in `elsewhere`, unless the row's own fields settle it. A server's
writer decides it. It is not a SQL `CHECK`, which sees one row.

### A rule for one state

A rule that binds only rows in one state names the state (`Entity.refine`) as
`in`, and says it once: the rule is `Expr.implies(state.after, rule)`, judged
over the row the write leaves. States refine the Entity, so declare them before
the rules that name them:

```ts
const Account = Entity.define(
  'Account',
  Schema.Struct({ id: Schema.String, status: Schema.Literals(['open', 'closed']), balance: Schema.Number }),
)
const Open = Entity.refine(Account, 'Open', { status: 'open' })
Account.pipe(
  Entity.invariant('neverOverdrawn', ({ after }) => Expr.gte(after.balance, 0), {
    message: 'An open account is never overdrawn',
    in: Open,
  }),
)

Entity.judge(Account, { after: { id: 'a1', status: 'closed', balance: -5 } })._tag // 'Valid'
```

A state of another Entity, or one that reaches another row (it has no row
after a write to judge), is refused where the rule is declared.

`before` and `after` hold each field as the store does, encoded, and are typed
so: a date stored as ISO text is compared with ISO text
(`Expr.eq(after.at, '2026-01-01T00:00:00.000Z')`), since a `Date` would never
equal it.

A `one` relation is there too, as the id it points at, as it is in a query
or a guard: a rule over where a row points stays on the Entity, judged with
the rest, and compiles to a CHECK over the columns the relations are stored
on. Pipe it onto the Entity `Entity.relate` returned, which has them:

<!-- docs-check
import { Relation } from 'foldkit-entity'
-->

```ts
const PersonFields = Entity.define('Person', Schema.Struct({ id: Schema.String }))
const Social = Entity.relate(
  { Person: PersonFields, Follow: Entity.define('Follow', Schema.Struct({ id: Schema.String })) },
  { Follow: { follower: Relation.one(PersonFields), followee: Relation.one(PersonFields) } },
)
const Follow = Social.Follow.pipe(
  Entity.invariant('notSelf', ({ after }) => Expr.not(Expr.eq(after.follower, after.followee)), {
    message: 'You cannot follow yourself',
    path: ['followee'],
  }),
)

Entity.judge(Follow, { after: { id: 'f1', follower: 'ada', followee: 'ada' } })
// { _tag: 'Invalid', failures: [{ id: 'notSelf', … }] }
```

A row judged holds each relation it reads as that id (null where an optional
one points nowhere); `Entity.judgeInput` reads an input key mapped to the
relation as it. A `many` relation holds no one value, so it is not there.

A key may hold its value or an `Option` of it. If you read an input yourself,
`Entity.given(input[key])` says what the key was given, as a write,
`judgeInput` and a form read it:

| The key holds | `Entity.given` answers |
| --- | --- |
| nothing (left out), or `undefined` | `Nothing` |
| `Option.none()` | `Nothing` |
| `Option.some(x)` | `Value` of `x` |
| `null` | `Value` of `null` |
| JSON that only spells an `Option` (`{ "~effect/Option": …, "_tag": "None" }`) | `Value` of that object |
| anything else | `Value` of it |

```ts
const titleSaid = (input: { readonly title?: unknown }) =>
  Entity.Given.$match(Entity.given(input.title), {
    Nothing: () => 'left as it is',
    Value: ({ value }) => `set to ${String(value)}`,
  })
titleSaid({ title: null }) // 'set to null'
```

An input describes a whole row only when it creates one. An edit sets a few
fields of a row that exists, so `Entity.judgeInput(input, value, { over })`
takes that row, encoded (`Entity.rowFrom(entity, value)` gives it from a
read value): the input's keys are laid over it, and it is the row before, so
an invariant over a field the input does not set, and a transition, are
judged. Without `over` such an invariant is `Undecided`. `Entity.judgedBy(input)`
names the members outside the input that its invariants read beside a key it
sets (`{ approvedBy: true }`), for `Entity.selectFor(input, { also })` to load:
`foldkit-crud`'s editor does both.

`Entity.invariant` returns the step that attaches it, carrying its `id` and,
once attached, its Entity's name as `entity`: an id is unique only within an
Entity, so a refusal names both. A declaration attaches to one Entity; reading
`entity` before it is attached throws, and applying it to that Entity again
adds nothing. The invariant is the Entity's, so `InventoryFields` below judges
it as `Inventory` does: a form, a write or a server binding made from either
name holds it. Hoist it to export it, naming the
Entity's type (what it reads is checked against it), and match a refusal
against it rather than spelling the id again:

<!-- docs-check standalone
import { Schema } from 'effect'
import { Entity, Expr } from 'foldkit-entity'
import { Refusal } from 'foldkit-remote'

const InventoryFields = Entity.define(
  'Inventory',
  Schema.Struct({ id: Schema.String, quantity: Schema.Number, reserved: Schema.Number }),
)
declare const refusal: unknown
-->

```ts
export const reservedWithinQuantity = Entity.invariant<typeof InventoryFields>(
  'reservedWithinQuantity',
  ({ after }) => Expr.lte(after.reserved, after.quantity),
  { message: 'Reserved stock cannot exceed the quantity', path: ['reserved'] },
)
export const Inventory = InventoryFields.pipe(reservedWithinQuantity)

// Where a write's refusal is read (foldkit-remote):
Refusal.isInvalidBy(refusal, reservedWithinQuantity)
```

- `before` is each field as the row before holds it (`Expr.field`), and `after`
  each as the row after holds it (`Expr.next`), both typed as the field's
  encoded, stored form. Each is an expression already, so it goes on either
  side as it is; `Expr.field` wraps an Entity's own field, and one of these is
  a type error there:

  | Write | Not |
  | --- | --- |
  | `Expr.gte(after.quantity, before.quantity)` | `Expr.gte(after.quantity, Expr.field(before.quantity))` |
- It is declared once, on the Entity itself, and attaching more adds to it;
  the Entity stays the same (`Entity.same`). Its interpreters read it from there.
- It reads stored rows only: one whose own fields are another Entity's, or reading an input, is
  refused when it is attached to its Entity (a `DeclaredInvariant` held apart
  is checked when it is piped on), as is an id declared twice or a `path` naming
  neither a field nor a `one` relation. So is one reading nothing of the row after (nor another row by a path): which rows a write may start from
  is its `when`. Who may write is a guard's; whether a write applies now is its `when`'s.
- `Entity.judge(entity, { after, before? })` judges rows as the store holds them
  (encoded) and is pure. Without `before` (a create) it skips transition
  invariants. A row holds one only when it is true: a null fails it, as SQL's
  unknown drops a row from a `WHERE`. A row without a field it reads, or a rule that
  reads another row, is `Undecided`, never `Valid`.
- `Entity.check(entity)` is the state invariants as a Schema check over the row
  type (`entity.schema.check(Entity.check(entity))`): it encodes the value, and
  reports each failure at its `path` with its `message`. It throws where it is
  made when an invariant calls an operator its table does not run, since it
  could judge no value by that invariant and would pass them all.

Text compares only under a declared collation, here too: a date stored as text
needs `{ collation: Collation.binary }` on its comparison. An interpreter that
judges stored rows alone refuses `after`'s reads as the operation `next`; a
reader that knows the values a write sets puts them in place of those reads
(`after.x` reads the segments `next.x`).

## States of a row, and what every write does to them

An invariant says what every row holds. A row also passes through states a
reader names (a draft, a published product), and a write makes sense from some
and leads to others. `Entity.refine` names one, as a value: a predicate over
the row, declared once on the Entity (every descriptor of it lists it, as it
judges its invariants). It is not another descriptor: a store, a compiler or a
guard given `Draft` where it wants `Product` would read every product.

<!-- docs-check standalone
import { Schema } from 'effect'
import { Entity, Expr, Query, Write } from 'foldkit-entity'
-->

```ts
const Product = Entity.define(
  'Product',
  Schema.Struct({
    id: Schema.String,
    status: Schema.Literals(['draft', 'published', 'archived']),
    stock: Schema.Number,
  }),
)

const Draft = Entity.refine(Product, 'Draft', { status: 'draft' }) // a value per field
const Published = Entity.refine(Product, 'Published', { status: 'published' })
const InStock = Entity.refine(Product, 'InStock', ({ row }) => Expr.gt(row.stock, 0)) // any predicate

const drafts = Query.from(Draft) // every product in the state: its predicate in `where`
Expr.show(Draft.predicate) // 'Product.Draft'
Entity.inState(Draft, { status: 'draft' }) // Option.some(true); none for a row without `status`
```

- The literal form is one `Expr.eq` per key (`Expr.isNull` for a `null`), each typed by what its field
  stores: a key that is no field, or a value the field cannot hold, does not
  compile. Its `is(row)` is a type guard narrowing the fields it names
  (`row.status` is `'draft'` inside `if (Draft.is(row))`); the predicate form's
  narrows nothing. A Selection is never narrowed by state: a held row is
  updated in place, and goes on being read after it left the state.
- `build` is given `row` alone, so a state cannot read the past: "was ever
  published" is a field.
- A state may reach another row (`Expr.path`, `Expr.exists`). It is queried
  as any predicate is, but it is not `local`: `inState` and `is` cannot judge
  it from one row, and it is no write's `from` or `becomes`, since a writer
  judges the row it writes alone.

A write says which state it starts from and which it leaves:

```ts
const Publish = Write.update(
  Entity.input(Product, Schema.Struct({ id: Schema.String, status: Schema.Literal('published') })),
  { id: 'id', from: Draft, becomes: Published },
)
```

- `from: Draft` joins the state's predicate to the write's `when`, so a row in
  another state is refused as unmet, as any `when` refuses, and the write is a
  `ConditionedWrite`.
- `becomes: Published` claims every row the write can start from is published
  once it lands. It is decided where the write is declared, by enumerating
  those rows: a claim the patch cannot keep throws there, naming a row it
  breaks. A claim enumeration cannot decide (a sale `becomes: InStock` moves a
  number) is the write's postcondition, `ensures`: an invariant of that write
  alone, id `becomes:InStock`, which each writer judges where the write commits
  and refuses as `Invalid`. `Write.ensured(Sell.write)` is that invariant, for
  `Refusal.isInvalidBy`; `Laws.check` reports the arrow `enforced`.

### Checking every write: `Laws.check`

`Laws.check` judges each write against each invariant of its Entity, and
reports the arrows the writes make between its states. It is pure, needs no
database, and reads declarations only. It is its own entry, `foldkit-entity/laws`,
because it carries metakit's checker, which a page never loads:

<!-- docs-check standalone
import { Schema } from 'effect'
import { Entity, Footprint, Write } from 'foldkit-entity'
import { Laws } from 'foldkit-entity/laws'

const Product = Entity.define(
  'Product',
  Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    status: Schema.Literals(['draft', 'published', 'archived']),
    stock: Schema.Number,
  }),
)
const Draft = Entity.refine(Product, 'Draft', { status: 'draft' })
const Published = Entity.refine(Product, 'Published', { status: 'published' })
const ToPublished = Entity.input(
  Product,
  Schema.Struct({ id: Schema.String, status: Schema.Literal('published') }),
)
const ToDraft = Entity.input(
  Product,
  Schema.Struct({ id: Schema.String, status: Schema.Literal('draft') }),
)
const Rename = {
  name: 'Rename',
  write: Write.update(
    Entity.input(Product, Schema.Struct({ id: Schema.String, name: Schema.String })),
    { id: 'id' },
  ),
}
const Publish = {
  name: 'Publish',
  write: Write.update(ToPublished, { id: 'id', from: Draft, becomes: Published }),
}
const Revert = { name: 'Revert', write: Write.update(ToDraft, { id: 'id' }) }
const Sell = {
  name: 'Sell',
  write: Write.update(
    Entity.input(Product, Schema.Struct({ id: Schema.String, quantity: Schema.Int }), {
      quantity: Entity.unmapped,
    }),
    { id: 'id', increment: { stock: 'quantity' } },
  ),
}
-->

```ts
const report = Laws.check({ writes: [Rename, Publish, Revert, Sell] })
Laws.show(report)
```


For the writes example, whose domain has a `reservedWithinStock` state
invariant, a `publishedStaysPublished` transition invariant and an `Archived`
state that the snippet above does not, it prints lines such as these (abridged;
[`examples/writes/LAWS.md`](https://github.com/doeixd/foldkit-plus/blob/main/examples/writes/LAWS.md)
keeps the whole report, so a write added changes a checked-in file):

```text
Product
  Draft -> Published   Publish   holds
  Published -> Draft   Revert    refused by publishedStaysPublished
      before   status: "published"
      input    status: "draft"
      after    status: "draft"
  Archived -> Draft    Revert    undeclared
  Archived                       unreached

Rename    x reservedWithinStock       kept: writes no member it reads
Restock   x reservedWithinStock       refused: Reserved stock cannot exceed the stock
    before   reserved: 0, stock: 0
    input    quantity: -1
    after    reserved: 0, stock: -1

1 entity, 4 states, 5 writes, 2 rules: 11 pairs, 7 kept, 4 refused, 0 undecided
```

A refusal prints its witness under it: the row before (none for a create),
the input, and the row after, over the members the rule and the write read,
the smallest the check found. The last line is what the report stands on.
Here nothing bounds `Restock`'s quantity, so a negative one breaks the rule;
`Schema.Number.check(Schema.isGreaterThanOrEqualTo(0))` on the input keeps it.

One write against one invariant comes to one of three verdicts, by the first
of these that decides it:

| Case | Verdict |
| --- | --- |
| State invariant; write changes none of its fields | `Kept`, by disjointness |
| Finite fields set directly by the write | Enumerated: `Kept`, or `Refused` with witness |
| Numbers, or members the write computes | metakit's checker: `Kept`, by the tier of its proof (`concrete`, `interval`, `zone`); or `Refused` with witness |
| Text, links, another row, or > 4,096 combinations | `Undecided`, with reason and `obligation` |

A transition invariant is never kept by disjointness: `after.count >
before.count` is broken by every write that leaves `count` alone. Rows are not
filtered by the invariants before enumeration, since a row may be invalid
before a write; a row the write's `when` (and `from`) definitely refuses is
dropped, and one it cannot judge stays.

#### Numbers, by metakit's checker

A pair whose members enumeration cannot list (a number, a member the write
computes) goes to metakit's checker, `Abstract.checkGoal`, over the write read
as a transition (`transitionOf`, [`foldkit-entity/transition`](#a-write-as-a-metakit-transition-foldkit-entitytransition)).
It asks whether the rule holds of the row the write leaves, for every row the
Entity's state invariants allow (assumed to hold of the row before, which is
what makes the proof inductive: a write that keeps a rule from every row the
rules allow keeps it on every row the writes make) and every input within its
Schema, where the write's `from` and `when` hold. It reads a literal set (a
status, a boolean) as the fact that the member is one of its values. It
relates two unknowns: a `when` of `balance >= amount` over a `compute` of
`Expr.sub(balance, amount)`, or a `decrement: { balance: 'amount' }`, keeps
`balance >= 0`. `Kept` names the tier of the checker's proof in `by`.

What the checker leaves `Undecided` follows evaluation's own rules, which
refuse what a database refuses:

- **A plain `Schema.Number` may be NaN or infinite**, and a comparison or an
  arithmetic operation over one is refused, so a rule that reads one is
  proved only where something rules NaN out (a `when` that compares it) or
  decides the rule without it. `Schema.Finite` and `Schema.Int` decide it; a sum or a
  difference of two numbers that nothing bounds may pass the safe integer
  range, so a rule over one wants a bound on each (`Schema.isBetween`).
- **Another row.** A rule or a write that reads a related row is `Undecided`,
  saying so; the checker sees one row.

A refusal is never taken from the checker's answer: where it cannot prove a pair
the check tries the values nearest 0, the numbers the rule and the write name
and those beside them, and the ends of each Schema, and refuses only with a row
and input the reference judge refuses, within every Schema, meeting the `when`,
and keeping every state invariant they hold the members of. The numbers are the
judge's (JavaScript's, rounding monotone); a store that rounds otherwise is
outside what it proves.

An `Undecided` pair of a declared write carries an `obligation`: the `write`,
the `rule`, the state invariants `assumed` before it and the `cases` the
enumeration left (none where the checker decided), all as declared, for a later
pass, such as a solver, to prove without reading the source again.

The findings (`holds`, `enforced`, `undeclared`, `refused`, `unmeetable`,
`unreached`, `terminal`) are reports, never faults: a write an invariant can
refuse is legitimate. `enforced` (`* -> InStock   Sell   enforced`) is a
`becomes` held by its postcondition where the write commits, and that
postcondition is a pair of the write alone (`Sell x becomes:InStock`).
`unmeetable` is a write whose `from` and `when` no row the state invariants
allow can meet. A refusal whose witness starts in states no write reaches
carries a `hint` saying so: an invariant ruling those states out would settle
the pair.

A transition that is no declared write (another package's command, an
import) is an entry with a `Footprint`: what its author says it writes, or
`Footprint.unknown`, which writes every member and is `Undecided` against
every invariant:

```ts
Laws.check({
  writes: [
    { name: 'Touch', entity: Product, footprint: Footprint.declared({ writes: [Product.fields.name], by: 'the import' }) },
    { name: 'Import', entity: Product, footprint: Footprint.unknown },
  ],
})
```

A declared footprint names fields by reference, so one of another Entity is a
type error where the entry names its Entity. It keeps a state invariant only
by disjointness, and decides no transition invariant. `Write.footprint(write)`
is a declared write's own.

#### Evidence, and the graph's facts

A pair the check keeps by reading the declarations carries a record in
`evidence`, issued by `foldkit-entity/laws`: `Bounded` for one metakit's checker
proved, `Enumerated` for the rest (by disjointness, by enumeration, a create
against a transition invariant, a delete). A pair
kept on its author's word (`declared`), refused or undecided carries none:
for those, the evidence is a walk through the writer, a scenario, or
`Evidence.runtimeOnly` with its reason. These records use `Evidence` from
`foldkit-metadata`.

```ts
import { Option } from 'effect'
import { lawFactsOf } from 'foldkit-entity/laws'
import { Evidence } from 'foldkit-metadata'

const records = report.pairs.flatMap(pair => Option.toArray(pair.evidence))
records.map(Evidence.issuedBy) // some('foldkit-entity/laws') for each kept pair
Laws.transition(Rename) // 'write:Rename'
const { nodes, edges } = Laws.facts(report)
lawFactsOf([Rename]) // the same shape, read off the declarations, with no check run
```

Records and the graph name a transition `write:<name>` (`Laws.transition`)
and a law `<Entity>.<id>` (`Laws.law(invariant)`), so `Laws.check` throws for
two entries of one name. `lawId` and `transitionId` are the same two
functions by name, in a module of their own, for code that must not carry the
check.
`Laws.facts(report)` is the law half of `foldkit-surface`'s graph as plain
data in that graph's own shape (`GraphFacts`), since this package does not
import Surface: a `Law` per invariant, a `Transition` per write in a pair or an
arrow, a `State` per local state, `Reads` and `Writes` over `space: 'entity'`
paths such as `['Product', 'stock']`, `From` and `To` per arrow, and a `Keeps`
edge per transition and law whose every pair carries a record. A write's own
`ensures` is marked `postcondition` on its pair and is no law of the Entity,
so the facts leave it out; an `Unknown` footprint writes every member, so it
has a `Writes` edge to each member a law of its Entity reads. A transition
invariant (`pair.readsBefore`) also reads its whole row (`['Product']`), since
a write leaving every member it reads alone can still break it.
`lawFactsOf(entries)` gives the same shape from `Laws.check`'s entries without
judging them, so not the same facts: a `State` for every state, local or not,
`From` and `To` from each write's declared `from` and `becomes`, a `Writes`
edge to every field for an `Unknown` footprint, and no `Keeps`. It is what Surface's `Graph.of` derives a contract's
`laws.entities` with (a Remote domain declares its writes there), so only a
page that asks for the graph carries it, and never the check.

## Naming a question: operators

What operators make possible, end to end (a rule named once, search and order
the kernel lacks, writes that compute, one meaning checked across
interpreters), is the [operators guide](../../docs/operators.md); this section
and the next three are the reference.

A predicate an application asks in many places (in a public query, a
visitor's Read rule, an invariant) can be given a name. `Expr.operator`
declares one by what a call of it means:

```ts standalone
import { Schema } from 'effect'
import { Entity, Expr, Query } from 'foldkit-entity'

const Story = Entity.define(
  'Story',
  Schema.Struct({ id: Schema.String, publishedAt: Schema.NullOr(Schema.String) }),
)

const published = Expr.operator('acme.published', {
  input: [Schema.Unknown],
  output: Schema.Boolean,
  definedAs: publishedAt => Expr.isNotNull(publishedAt),
})

const PublicStories = Query.from(Story).pipe(Query.where(published(Story.fields.publishedAt)))
Query.show(PublicStories)
// FROM Story
// WHERE acme.published(Story.publishedAt)
```

- **Expands purely from its arguments:**
  `definedAs` builds an expression from a call's arguments, once per call, and
  every interpreter runs that expression (a call is what its body builds); one
  that closes over a field or an input instead of taking it is
  refused when called. `Query.show` prints the call, and
  `Query.dependencies(body).operators` lists each operator a body uses. The
  guide's [What the calls mean](../../docs/operators.md#what-the-calls-mean)
  says why.
- **Arguments are checked by their stored form**, at compile time and when
  called: a field, scalar or plain value of the input's stored type, or a
  predicate where it takes a boolean. A boolean `output` makes a call a
  predicate, usable in `and`, `or`, `not`, a guard or an invariant with no cast;
  any other makes it a scalar of that type.
- **Ids are namespaced** (`acme.published`), and `foldkit.` is reserved.
  `version` (default 1) changes when what it means does; a call prints it after
  the first (`acme.published@2(…)`).

`foldkit-cms` declares one over its `published` role: `Cms.published(entity)`.

### Operators each interpreter implements

Without `definedAs`, an operator is **primitive**: it means what each
interpreter's implementation does, and every implementation is held to the
same statement of it. The kernel ships three, `Text.startsWith`, `Expr.add` and
`Expr.sub`; an application
declares its own and implements it, here for the in-memory interpreter:

```ts standalone
import { Schema } from 'effect'
import { Collation, Entity, Expr, Operators, Query, Text, evaluate } from 'foldkit-entity'

const Product = Entity.define(
  'Product',
  Schema.Struct({ id: Schema.String, upc: Schema.String, label: Schema.String }),
).pipe(Entity.annotateMembers({ upc: Collation.of(Collation.binary) }))
const search = Expr.input('search', Schema.String)

// The UPC declares `binary`, so it compares exactly; the label declares nothing,
// so this call is given a collation.
const ByCode = Query.from(Product).pipe(Query.where(Text.startsWith(Product.fields.upc, search)))
Text.startsWith(Product.fields.label, search, { collation: Collation.asciiFold })

const joined = Expr.operator('acme.joined', {
  input: [Schema.String, Schema.String],
  output: Schema.String,
  collation: 'operands',
})
const operators = Operators.merge(
  Operators.kernel,
  Operators.memory(Operators.implement(joined, (left, right) => `${left}${right}`)),
)
evaluate(ByCode, { search: '012' }, [{ id: 'p1', upc: '0123', label: 'Bolt' }], { operators })
// [{ id: 'p1', upc: '0123', label: 'Bolt' }]
```

`startsWith` compares under its text's collation (`binary` exactly, `asciiFold`
folding ASCII letters on both sides), is unknown when either side is null, and
holds for the empty prefix; text with no collation, or a backend's locale, is
refused where it is written.

- **A table is a value.** `Operators.memory` refuses one operator implemented
  twice, or two under one name; `merge` refuses an overlap, and `override`
  replaces on purpose. `Operators.checked(table)` checks each answer against
  the operator's output schema, for tests. Nothing registers globally:
  `evaluate`, `evaluateEach`, `decided`, `truthOver`, `Entity.judge`,
  `Entity.judgeInput(input, value, { operators })` and
  `Entity.check(entity, { operators })` each take the table, `Operators.kernel`
  by default. That one implements nothing: every table runs the kernel's own
  `Text.startsWith`, `Expr.add` and `Expr.sub`, and refuses an implementation
  of one.
- **Null is strict by default.** A null argument gives null (unknown for a
  predicate) and the implementation never sees one. `nulls: 'handled'`
  operators are implemented with `Operators.implementHandlingNulls` and answer
  for null themselves; a predicate answers `null` for unknown.
- **Text has a collation or no comparison.** `collation: 'operands'` makes a
  text result carry the collation its text arguments share, so
  `Expr.lt(joined(a, b), x)` compares under it; `'required'` (as
  `startsWith`) refuses text with none. A call may be given one:
  `op(a, b, { collation })`.
- **A call orders when its result does.** `Order.asc(joined(Product.fields.upc, '!'))`
  orders by the call's text under the collation it carries, and a call giving a
  number orders as one; anything else, text with no collation included, is
  refused where the term or `Order.chosen` alternative is written. `evaluate`
  runs it per row by its table, and `compareRows(terms, a, b, query, { input,
  operators })` compares two rows the same way.
- **What a table lacks is refused by name.** `Query.unsupported(body,
  supported, operators)` and `Expr.unsupported(nodes, { operations,
  operators })` name each operation and operator missing; `evaluate` refuses
  such a body. An invariant calling an operator its judge's table lacks is
  `Undecided` with that operator in `operators`, which a form passes and a
  server refuses to start without.
- **One refusing row refuses the run, unless each row is judged alone.**
  `evaluate` refuses a run when any row holds what no interpreter answers for
  (text with a NUL). `evaluateEach(body, input, rows, { operators })` sets such
  a row aside in `refused` and still answers the others, in order; what no one
  row causes (an operator the table lacks, an input the body reads holding a
  NUL, order keys of different kinds) still refuses it. A client judging the
  rows it holds wants the second.
- **NUL is refused** in any text argument, and an implementation that throws,
  or answers a kind other than its output's (text for a number), is reported as
  a `QueryEvaluateError` naming its operator; its `refusal` holds what was
  refused. A refusal decides before null: `contains` of stored text holding a
  NUL is refused even beside a null search.
- **An implementation is told no collation.** An operator declared
  `collation: 'required'` is given its text arguments folded as the call's
  collation folds them, and `{ collation }` is always none.
- **A write refuses text holding a NUL** where its input is decoded
  (`Entity.input`'s schema), naming the key, so no stored row holds one.

### Check what a primitive operator promises

Pass `claims` to `Expr.operator` to declare properties such as commutativity. A commutative operator gives the same result when its two arguments are exchanged. The declaration travels with calls to that operator.

Await `Conformance.operator(op, { implementations })` from `foldkit-entity/conformance` and read the report's `disagreements`. It compares results on generated inputs and counts a refusal on both sides as agreement. `Conformance.memory(table)` supplies the memory runner. To test the algebraic properties of a custom MetaKit operation, see [Test a primitive operator's claims](../../docs/operators.md#test-a-primitive-operators-claims).

### Describing what a table runs

Declared once, implemented per interpreter, held to its laws and described for
whoever asks what a server runs: the guide carries one operator the whole way
([An operator of your own](../../docs/operators.md#an-operator-of-your-own) to
[Publishing what a server runs](../../docs/operators.md#publishing-what-a-server-runs)).

`Operators.describe(op)` returns the operator's signature and claims.
`OperatorDescription` is the schema that checks descriptions from another service.
`Operators.describeTable(table)`
lists each operator a table implements, with its claims, and
`Query.operators(body)` names each operator a body calls (a defined one and the
primitive ones it calls). A version is part of an operator's name: a table
holding `acme.slug` does not answer a body calling `acme.slug@2`, and the
refusal names both (`acme.slug@2 (this table has acme.slug)`), so a client and a
server on different deploys see which side is behind.

## Limits

- The identifier is the field named `id`; no other field can be declared as it,
  because Remote keys its store by `id`.
- A Selection has no filtering or ordering, and a page has no total; those
  belong to the interpreter that fetches.
- A relation reaches only the entities of its own `Entity.relate` call; relate
  them again to add relations between them.
- `target()` returns the entity as `relate` returned it: every member added
  since is on it (`likeCount`), but metadata annotated afterwards (`CmsPost`
  above) is on that new descriptor only, so annotate before relating when a
  target should carry it. Its type shows the members as related; read a later
  one as an `AnyEntity`.
- A member is added once per Entity: two pipe chains from one descriptor that
  each add `score` are refused, as one chain adding it twice is. Adding the very
  spec again (`Guards.may` on a second view) is the member it added.
- **Value identity:** Entities have no global name registry; share references by
  importing the Entity values themselves.

## Summary of exports

### Entities, relations, and selections

| Call | Meaning |
| --- | --- |
| `Entity.define(name, struct)` | Declare an Entity with a Field per struct property |
| `Entity.defineVariants(name, cases)` | Experimental: tagged-union Entity (`variants`, `fields`) |
| `Entity.relate(entities, relations)` | Declare `Relation.one` / `Relation.many` edges between Entities |
| `Entity.select(entity, spec)` | Declare a Selection carrying `members` and `schema` |
| `Entity.page(selection, window)` | Select a `many` relation as a cursor-paginated page |
| `Entity.selectionSchema(entity, schemas)` | Build a Selection schema from per-member schemas |
| `Entity.variantsOf(entity)` | Read variant union, case fields, and stored-row codec |
| `Entity.fields(entity, ...keys)` | Extract field schemas by key for spreading into inputs |
| `Entity.derived({ key: spec })` | Attach `Derived.make`, `Derived.count`, or `Derived.exists` |
| `Entity.annotate(meta)` / `annotateMembers` | Attach `foldkit-metadata` entries to Entity or members |
| `Entity.same(a, b)` / `Entity.is(value)` | Check shared Entity identity, or that this copy of the package made the Entity |
| `Selected<typeof selection>` | Result TypeScript type of a Selection |
| `Words.of(schema)` | Read `title` and `description` `Option`s across checks |

### Inputs, writes, invariants, and states

| Call | Meaning |
| --- | --- |
| `Entity.input(entity, struct, mapping?)` | Experimental: map operation input keys to Entity members |
| `Relation.nested(relation, input)` | Map an input key to a nested target input |
| `Entity.selectFor(input, { also? })` | Derive a Selection for loading an edit screen |
| `Entity.valuesFor(input, value)` | Convert a loaded row back into input form values |
| `Write.update(input, options)` | Declare an update (`id`, `expect?`, `when?`, `from?`, `becomes?`) |
| `Write.insert` / `Write.delete` | Declare an insert or delete over an operation input |
| `Write.writes` / `reads` / `bind` / `apply` | Inspect footprints, encode patches, and compute resulting rows |
| `Write.ensured` / `footprint` / `boundReads` | Read postcondition invariants and bound read/write footprints |
| `Entity.sets({ member: term }, { on })` | Set `Expr.viewer` or `Expr.now` automatically on create/write |
| `Entity.invariant` / `Entity.transition` | Attach state (`after`) or transition (`before`/`after`) rules |
| `Entity.judge` / `Entity.check` | Evaluate invariants (`Valid`, `Invalid`, `Undecided`) or Schema |
| `Entity.invariants` / `Entity.readsBefore` | List attached invariants and whether they inspect `before` |
| `Entity.refine` / `states` / `inState` | Declare named row states and test stored rows against them |
| `Laws.check` / `show` / `facts` / `lawFactsOf` | Verify writes against invariants and emit graph facts |
| `Footprint.declared` / `Footprint.unknown` | Declare write footprints for non-`Write` transitions |

### Expressions and queries

| Call | Meaning |
| --- | --- |
| `Query.from(entityOrState)` | Start a query over all rows or a named state |
| `Query.where(...predicates)` | Conjoin predicates onto a query |
| `Query.orderBy(...terms)` | Append `Order.asc` / `Order.desc` / `Order.chosen` terms |
| `Query.orderFor(query, input)` | Resolve fixed ordering terms ending on `id` |
| `Query.placement(query, input, options)` | Check if a query orders identically on the client |
| `Query.dependencies` / `unsupported` / `show` | Inspect read fields, missing ops, and readable text |
| `Query.reached` | The other Entities whose rows the query reads, by its paths and exists |
| `Expr.eq` / `isNull` / `isNotNull` / `in` | Equality, null checks, and list membership predicates |
| `Expr.lt` / `lte` / `gt` / `gte` | Ordering comparisons (`binary` or `asciiFold` for text) |
| `Expr.contains` / `Text.startsWith` | Case-insensitive substring and collation-aware prefix match |
| `Expr.and` / `or` / `not` / `implies` | Three-valued SQL boolean connectives |
| `Expr.add` / `Expr.sub` | Portable numeric addition and subtraction (`number.add`/`subtract`) |
| `Expr.path` / `Expr.exists` / `Expr.is` | Traverse `one` relations, check `many` pointers, narrow variants |
| `Expr.whenGiven(input, fn)` | Apply a predicate only when a nullable input is non-null |
| `Expr.field` / `input` / `literal` / `show` | Explicit scalar nodes and readable expression formatting |

### Judges, operators, and conformance

| Call | Meaning |
| --- | --- |
| `evaluate` / `evaluateEach` | Run a `Query` over in-memory rows |
| `Judge.predicate` / `Judge.query` | Evaluate three-valued truth over partial `HeldRow` caches |
| `Held.rows` / `Held.fromRefs` / `isLink` / `linkOf` | Build `HeldRow` caches and normalize relation ref keys; whether a member is a `one` relation, and which |
| `Judge.pins` | Extract fixed field values from a conjunction for `pointing` |
| `Expr.operator(id, options)` | Define a reusable macro (`definedAs`) or primitive operator |
| `Expr.unsupported` / `dependenciesOf` | Inspect what an expression reads and needs |
| `Operators.memory` / `implement` / `kernel` | Build and compose in-memory primitive operator tables |
| `Operators.merge` / `override` / `checked` | Combine operator tables and validate outputs in tests |
| `Expr.operator` with `claims` | Declare algebraic properties on a primitive operator |
| `Conformance.operator` | Compare operator implementations on generated inputs |
| `Operators.describe` / `describeTable` | Describe operator signatures and claims for other services |
| `Collation.*` / `ReadFilter.*` | Collation metadata and server-filtered member metadata |
| `valueOfOperand(node, { operators })` | Evaluate a row-independent scalar expression |

## Next

- Walk through one domain end to end: [One domain declaration](../../docs/entity.md)
- Serve Entities over HTTP, SQLite, and Postgres: [`foldkit-remote`](../remote/README.md) and [`foldkit-remote-drizzle`](../remote-drizzle/README.md)
- Build forms and permissions from your Entities: [`foldkit-form`](../form/README.md) and [`foldkit-guard`](../guard/README.md)
- See a full application built on one domain: [`examples/entity`](../../examples/entity)

