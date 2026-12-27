# foldkit-entity

Checked against `foldkit-entity` 0.20.0.

A domain entity declared once as a typed value: intrinsic fields, relations to
other entities, and derived members. It **describes only**. It fetches, stores,
validates, and renders nothing, and it never touches a Model or a Message.

**Status: declaration, selection, declared writes and invariants.** `foldkit-remote`
registers Entities and reads Selections as they are (`Remote.make`, `Data.get`; see
[remote.md](remote.md)), and `foldkit-remote-drizzle` binds a related set to
tables with `bind` and lands declared writes with `writer`.

## Ownership

| Fact | Owner |
| --- | --- |
| Which members an entity has, and what kind each is | `foldkit-entity` |
| Whether a value is valid | the Effect `Schema.Struct` in `entity.schema` |
| How a relation is stored, how a derived value is computed | the interpreter (`foldkit-remote-drizzle`'s `bind`) |
| What a write sets and asks of its row (`Write`: `when`, `expect`, `increment`) | `foldkit-entity` declares it as data; the server's writer lands it |
| What the server chooses on a write: who wrote it, when (`Entity.sets`) | `foldkit-entity` declares it; the server fills it, the client predicts it |
| What every stored row, and every change of one, must hold (`Entity.invariant`) | `foldkit-entity` declares it; the writer enforces it where it commits |
| Who may write | `foldkit-guard`, never an invariant |
| An interpreter's own facts about an entity or member | that interpreter, under its `foldkit-metadata` key |
| What a query says about one row (`Expr`, `Order`) | `foldkit-entity` declares it; an interpreter compiles it |

## Mental model

```text
Entity
 ├── fields      the properties of entity.schema
 ├── relations   one / many of another Entity, as the owner sees it (Entity.relate)
 ├── derived     readable values an interpreter supplies, or counts and exists it compiles
 ├── members     all three; a key is only ever one kind
 └── sets        the members a write's context fills (who asks, when), never an input
```

An Entity has one set of members and one of invariants: `Entity.relate`,
`Entity.derived`, `Entity.sets` and `Entity.invariant` add to it, and every
descriptor of it reads them, the one declared before `relate` and the one
`target()` returns included. `Entity.annotate` and `annotateMembers` return a
new descriptor carrying its own metadata. Compare with `Entity.same(a, b)`, never `===`. `Entity` is an ES module
namespace: a page keeps only the members it calls, so one that declares and
selects Entities keeps none of the invariant judge.

## Minimal example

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

Blog.Post.schema                           // the Struct: id, title, published only
Blog.Post.fields.title.schema              // Schema.String
Blog.Post.relations.editor.optional        // true
Blog.Post.relations.comments.target()      // Blog.Comment; follow its relations from there
Blog.Post.derived.commentCount.schema      // Schema.Number
```

Use the entities `Entity.relate` returns (`Blog.Post`): they are typed with
their relations. The `Post` passed in has them at runtime, not in its type.

`Derived.make` says only a member's schema: the server supplies it.
`Derived.make(schema, { predict })` adds how a client foresees it for a row it
writes, over the row the write leaves (`HeldRow`), none where it cannot know
(Guard's `may` declares one); `{ forbids }` says which write its held value
refuses (`(value, { kind, members, relations }) => Option<{ reason }>`), so a
client refuses it where it is made. A count
says what it counts, the rows whose `one` relation points here, so it is added
after `Entity.relate`:

```ts
const CountedPost = Blog.Post.pipe(
  Entity.derived({ commentTotal: Derived.count(Blog.Comment.relations.post) }),
)
```

`remote-drizzle`'s `bind` compiles it with no `derived` entry, and Remote
predicts it while a declared write that inserts, deletes or relinks a Comment is
pending. A `many` relation, or a relation pointing at another Entity, is refused.

A row that goes when the row it points at is deleted says so on its link:
`Comment: { post: Relation.one(Post, { onDelete: 'cascade' }) }`. Remote then
removes the comments it holds while a delete of their post is pending (and
their comments' counts move), the Drizzle writer removes them in the
delete's transaction or D1 batch, without needing a foreign key, and `bind`
refuses a table foreign key that says otherwise. `Entity.cascading(Post)`
lists the relations that take rows with a deleted post. Each row a cascade
takes is held to its own `Delete` rule for whoever deletes (Guard's
`GuardServer.writer`, `children`), refusing the whole delete; `{ onDelete:
'cascade', authorizedBy: 'parent' }` lets whoever may delete the post take
the comments too, whoever wrote them. `{ onDelete: 'restrict' }` instead
refuses deleting the post while a comment points at it (`Entity.restricting`;
a row's link to itself refuses nothing):
the Drizzle writer holds it in the delete statement and answers
`Refusal.referenced` (its `entity` and `relation`), naming no row.
`{ optional: true, onDelete: 'setNull' }` keeps the comment and clears its
link (`Entity.clearing`), in the delete's transaction, held to the comment's
own `Update` and `Unlink` rules (Guard's `children`), the `Update` rule again
once the link is null, and to its invariants with the link null (one broken,
the delete is `Refusal.referenced`); `authorizedBy: 'parent'` beside it lets
whoever may delete the post clear the link, whatever the comment's rules say; `bind`
refuses a table foreign key that sets null where the relation does not
declare `setNull`.

`Derived.exists(relation, { viewer })` is a viewer-relative member: the id of a
row pointing here through `relation` whose `viewer` relation points at whoever
reads it, or none.

```ts
const CommentedPost = Blog.Post.pipe(
  Entity.derived({
    myComment: Derived.exists(Blog.Comment.relations.post, {
      viewer: Blog.Comment.relations.author,
    }),
  }),
)
// Selected: myComment: Option<string>. Pressed is Option.isSome; unpressing deletes that id.
```

## Common tasks

**Select a view.** A Selection carries the schema of the result; it fetches
nothing. `true` on a relation yields an `EntityRef` (`{ entity, id }`); a
Selection of the target yields that Selection's value. `many` is an array, an
optional `one` is nullable.

```ts
import type { Selected } from 'foldkit-entity'

const AuthorOption = Entity.select(Blog.Author, { id: true, name: true })

const PostRow = Entity.select(Blog.Post, {
  title: true,
  commentCount: true,
  author: AuthorOption,
  editor: AuthorOption,
  comments: true,
})

PostRow.schema   // Struct: title, commentCount, author {id,name}, editor {..} | null, comments EntityRef[]
PostRow.members  // what was selected, for an interpreter to walk
type Row = Selected<typeof PostRow> // the value it reads
```

**Read an operation's input against an Entity** (experimental). The operation
decides what may be written; `Entity.input` says what each key means. A key that
names a field maps itself (only its present value has to fit: optional, `null`
or an `Option` key does too); the rest are mapped explicitly, never by a naming
convention.

```ts
const CreatePostInput = Schema.Struct({
  title: Schema.String,
  authorId: Schema.String,
  notify: Schema.Boolean,
})

const CreatePost = Entity.input(Blog.Post, CreatePostInput, {
  authorId: Relation.input(Blog.Post.relations.author),
  notify: Entity.unmapped,
})

CreatePost.members.title // Blog.Post.fields.title: it names a field, so it maps itself
CreatePost.members.authorId.relation.target() // Blog.Author: what a picker chooses from
CreatePost.members.notify // Entity.unmapped: about the operation, not the Post
```

**Read an input's key yourself** with `Entity.given(input[key])`, when you write a reader of inputs beside
`Write.bind`, `Entity.judgeInput` and a form, which all ask it. A key left out, `undefined` and
`Option.none()` are `Nothing`; `Option.some(x)` is `Value` of `x`, and `null` or any other value is `Value`
of it. Do not ask `Option.isOption`: decoded JSON can spell the key it looks for, and is then opened as an `Option`.

```ts
const titleSaid = (input: { readonly title?: unknown }) =>
  Entity.Given.$match(Entity.given(input.title), {
    Nothing: () => 'left as it is',
    Value: ({ value }) => `set to ${String(value)}`,
  })
```

**Read a long relation a page at a time.** `many` only; the value is
`{ items, hasNext, hasPrevious }`, and the cursor is the interpreter's.

```ts
const CommentBody = Entity.select(Blog.Comment, { body: true })

const PostWithComments = Entity.select(Blog.Post, {
  title: true,
  comments: Entity.page(CommentBody, { first: 10 }),
})
// { title: string, comments: { items: { body: string }[], hasNext: boolean, hasPrevious: boolean } }
```

**Less to write in an input:** `Schema.Struct({ ...Entity.fields(Post, 'id', 'title'), editorId: ... })`
reuses the fields' schemas, and a mapping may name a member by key:
`Entity.input(Post, Input, { editorId: 'editor' })` is `Relation.input(Post.relations.editor)`.

**What an input writes:** `Write.update(input, { id: 'id' })`, `Write.insert(input, { id })` and
`Write.delete(input, { id })` declare a write as data, typed by its kind (`Write<E, Fields, 'Insert'>`,
`WriteKind`), which is what `foldkit-remote`'s `Mutation.write` reads to type its refusals (an insert's
`Taken`, an update's `Conflict`). In an update, every key mapped to a field is set,
a `one` relation key is pointed (bound to a ref in `links`), and an unmapped key is not written; a `many`
or nested key is refused. `Write.writes(write)` is what it may change, `Write.reads(write)` what it
reads from its row, and `Write.bind(write, value, keys?)` the row and its encoded new values, for an
optimistic patch or a server to write: a `Result`, failing with the `key`, `field` and `message` where the
Entity's field does not accept what a looser input schema did (a server answers it `Invalid`). See "Declared writes and invariants" below for what a write may
ask of its row. Where every input key is a field named for itself, `foldkit-remote`'s
`Mutation.update(name, Post, { set: { title: Schema.String } })` (and `insert`, `delete`) declares the
input (`{ id, ...set }`), the write and the mutation in one call; the value is the long form's.

**What the server chooses:** `Entity.sets({ author: Expr.viewer(User), createdAt: Expr.now }, { on:
'create' })` and `Entity.sets({ editedAt: Expr.now }, { on: 'write' })`, added after `Entity.relate`, are
the one place a write's effects are declared (the terms are under "Who asks, and when" below). A value may be a path from the viewer too
(`orgId: Expr.path(Expr.viewer(Member), Expr.path(Member.relations.team, Team.fields.orgId))`). Every
insert sets those members, every update those set `on: 'write'`, and no input may set them: the server fills them
(`RemoteServer.make({ viewer })`, and the write's time) and the client predicts them (`Remote.make({ viewer })`,
and `Data.mutate`'s `now`, the time the reader acted, which the request sends). Both read
`Write.contextValues(write, context, read)`, an Effect whose `read` gives a path one row's member at a time
(the server's sources, the client's store); `Write.contextReads(write)` names the Entities a path reads. Everything else a write does is inferred: counts and exists from `Derived`
members, a list's membership and order from its query's body.

**An input that embeds the target** (a post with a new author): map the key with
`Relation.nested`. `selectFor` and `valuesFor` follow it.

```ts
const NewAuthor = Entity.input(Blog.Author, Schema.Struct({ name: Schema.String }))

const CreatePostAndAuthor = Entity.input(
  Blog.Post,
  Schema.Struct({ title: Schema.String, author: NewAuthor.schema }),
  { author: Relation.nested(Blog.Post.relations.author, NewAuthor) },
)
```

**Load and prefill an edit.** Both follow from the reading: `Entity.selectFor(input)`
is the Selection of the members the input writes (relations as refs), and
`Entity.valuesFor(input, value)` turns a value read through it into input values
(a relation as its id or ids). An unmapped key appears in neither.

```ts
const PostForEdit = Entity.selectFor(CreatePost)
// a Selection of `title` and `author`, the members the input writes; `author` as a ref

Entity.valuesFor(CreatePost, { title: 'Hello', author: { entity: 'Author', id: 'a1' } })
// { title: 'Hello', authorId: 'a1' }
```

**Attach an interpreter's metadata** (package authors). Entity core never reads
it; annotating again combines through the key's own `merge`.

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
Labels.get(CmsPost.fields.title.metadata)   // ['Title']
Entity.same(CmsPost, Blog.Post)             // true
```

## Declared writes and invariants

Four questions about a write, four owners. Keep each in its own place:

| Question | Declared with | Refused as |
| --- | --- | --- |
| Is the value well formed? | the input's Schema | a decode failure |
| Who may write this row? | a guard (`foldkit-guard`, [guard.md](guard.md)) | `Forbidden` |
| Does this write apply to the row as it is now? | the write's `when` (and `expect`) | `Unmet` (`Conflict`) |
| What must every stored row, and every change of one, hold, whoever writes it? | `Entity.invariant` | `Invalid` |

```ts
import { Schema } from 'effect'
import { Entity, Expr, Write } from 'foldkit-entity'

const ProductFields = Entity.define(
  'Product',
  Schema.Struct({
    id: Schema.String,
    status: Schema.Literals(['draft', 'published']),
    stock: Schema.Number,
    reserved: Schema.Number,
    revision: Schema.Number,
  }),
)

// A state invariant: reads only `after`, the row a write leaves, each field encoded
// as the store holds it (a date as ISO text), and typed so.
export const reservedWithinStock = Entity.invariant<typeof ProductFields>(
  'reservedWithinStock',
  ({ after }) => Expr.lte(after.reserved, after.stock),
  { message: 'Reserved stock cannot exceed the stock', path: ['reserved'] },
)
// A transition: reads `before` too, so it judges updates only. `Entity.transition` refuses one
// that reads nothing of `before`; the rule it stores is an invariant's.
export const publishedStaysPublished = Entity.transition<typeof ProductFields>(
  'publishedStaysPublished',
  ({ before, after }) =>
    Expr.implies(Expr.eq(before.status, 'published'), Expr.eq(after.status, 'published')),
  { message: 'A published product does not go back to draft', path: ['status'] },
)
export const Product = ProductFields.pipe(reservedWithinStock, publishedStaysPublished)

// Applies only to a draft, checked where it commits.
const Publish = Write.update(
  Entity.input(Product, Schema.Struct({ id: Schema.String, status: Schema.Literal('published') })),
  { id: 'id', when: () => Expr.eq(Product.fields.status, 'draft') },
)
// Adds to the stored stock where it commits; `expect` makes a retry a conflict, not a second add.
const Restock = Write.update(
  Entity.input(
    Product,
    Schema.Struct({ id: Schema.String, revision: Schema.Number, quantity: Schema.Int }),
    { quantity: Entity.unmapped },
  ),
  { id: 'id', expect: 'revision', increment: { stock: 'quantity' } },
)
```

- **`when`** reads the row before the write (and the input; `({ row, input }) => Expr.lte(input.amount,
  row.balance)`, `row` as `compute` has it), over its own Entity only; it is compiled
  into the write's own `WHERE`, so it holds of the row the statement changes. Only a write with one has
  `Unmet` in its `Refusal` type.
- **`expect: 'revision'`** lands only on that revision and moves it on: a second write from one read is a
  `Conflict`. **`increment: { stock: 'quantity' }`** adds an unmapped number input where it commits; a
  field declared `Schema.Int` needs a `Schema.Int` amount, or the write is refused where declared, and so
  does an `integer` column under any field, or the Drizzle `writer` refuses it at registration. A
  retry must not add twice: give it `expect`, or serve it through a writer with a ledger (a retry is
  answered from its record, so concurrent increments both land; of an integer only, since adding reals
  does not associate). Remote predicts the sum over the value it holds. **`decrement: { balance:
  'amount' }`** takes the amount away, with the same guarantees and caveats; it is bound as the amount
  negated, and a field moved by both, or also set or computed, is refused where declared.
- **`compute: { label: ({ row, input }) => concat(input.prefix, row.name) }`** sets a field from the row
  before the write and the input, never the row after or another Entity; refused for a field another key
  writes or a kind it does not store, and for a number that may not be whole into a `Schema.Int` field (its
  operator's output, input or field must be `Schema.Int`, or a literal whole); the Drizzle `writer` refuses
  the same over an `integer` column at registration. `Write.bind` carries it as data (`assignments`, `Computation`s:
  operators by name), compiled by the writer and predicted by Remote with its table. Without `expect` it
  lands only under a ledger, and there only where the writer pins the row it read (a guarded writer with a
  `revision`) or by `op(field, amount)` whose commutativity and associativity are tested over every value
  for each implementation (`Conformance.laws`/`lawsBy`, `withEvidence`).
  `Write.apply(row, bound, { operators })` is the row a write leaves (a null under an amount stays null),
  which guards judge, writers explain misses by, and clients predict; it computes with metakit and throws
  a `QueryEvaluateError` for a value metakit refuses, never writing it: an `OutOfRangeError` naming its `field`
  for a sum past the safe integer range, which writers refuse as `Invalid`.
  `Computation.Call` carries no collation: text a collation compares arrives as a call of `text.lowerAscii`.
- **`transitionOf(write)` (`foldkit-entity/transition`)** is a declared write as a metakit `Transition` over
  `{ present, row }`: a set, link or context value is `set`, an increment `add` (a decrement adds the amount
  negated), an insert sets `present` to true and a delete to false (a column may be absent from `row`; one
  left holding a value its field's stored Schema refuses refuses the step: `Entity.storedSchema(field)`,
  the field's Schema's encoded side, and `Entity.refusedFields(entityOrBinding, row)`, the fields of `row`
  it refuses, which both writers run too), so the checker, `commutes` (`@doeixd/metakit/pairs`) and
  the graph read it; `suppliedOf(write, by, read)` gives the `viewer` and `now` it is run with. Not in the
  main entry, so a page that binds writes does not carry it.
- **An invariant's lifecycle is what it reads.** `after` only: a state invariant, judged on every create
  and update, and a `CHECK` constraint (`checkConstraints`, `entityChecks`). `before` too: a transition invariant, judged
  on updates only. `Entity.readsBefore` of one of `Entity.invariants(entity)` tells which. One reading nothing of `after` is refused
  where it is declared: which rows a write may start from is its `when`. `Entity.transition` is the same
  step, refusing one that reads nothing of `before`.
- **In a state.** `in: Open` (an `Entity.refine` state of the Entity, over its own row; declare it before
  the rule) binds a rule to rows the write leaves in that state: `Expr.implies(Open.after, rule)`.
- **Over `one` relations too.** `before` and `after` hold each `one` relation as the id it points at,
  so "you cannot follow yourself" stays on the Entity: pipe
  `Entity.invariant('notSelf', ({ after }) => Expr.not(Expr.eq(after.follower, after.followee)), …)`
  onto the Entity `Entity.relate` returned. A judged row holds the relation as that id; the Drizzle
  writer reads its column, and `entityChecks(Follow, t, { relations: { follower: t.followerId, … } })`
  names the column a CHECK reads. A `many` holds no one value and is not there.
- **Over other rows too.** `Expr.path(Card.relations.board, Board.fields.status)` or `Expr.exists` in an
  invariant starts at the row after and reads the rows as the write leaves them. It is held at writes of its
  own row only: shutting a board judges none of its cards. `invariant.elsewhere` lists what a write elsewhere
  would change to break it (`{ entity: 'Board', key: 'status' }`). `Entity.judge` leaves it `Undecided`
  (`elsewhere: ['Board.status']`); the server's writer decides it; it is no `CHECK`. A refusal says only that
  the row would be invalid.
- **Strictly true.** A null fails one, as SQL's unknown drops a row from a `WHERE`; write
  `Expr.or(Expr.isNull(after.x), …)` to allow it. Text compares only under a declared collation.
- **Judged everywhere it can be.** `Entity.judge(entity, { after, before? })` is the pure reference
  (`Valid`, `Invalid` with the failures, or `Undecided` when a row lacks a field one reads);
  `Entity.check(entity)` the state invariants as a Schema check; `Entity.judgeInput(input, value, { over })`
  an edit over the row it edits (`Entity.rowFrom(entity, value)`), transitions included, and
  `Entity.judgedBy(input)` names what to load beside the input to decide them; a form judges them; the Drizzle
  writer judges them in the statement that writes, and refuses a breaking write as `Refusal.invalid`.
- **Not a rule.** No guard alternative excuses an invariant, and a valid row grants no one anything.
- **A handle, not a string.** `Entity.invariant` returns the pipe step, carrying its `id` and, once attached,
  its Entity's name (one declaration per Entity; reading `entity` before it is attached throws; applying it to
  that Entity again adds nothing). It is the Entity's: `ProductFields` judges it as `Product` does, so a form,
  a write or a binding made from either holds it. Export it and
  match a refusal with `Refusal.isInvalidBy(refusal, reservedWithinStock)` (`foldkit-remote`) rather than
  spelling the id again. Hoisted, it needs the Entity's type (`Entity.invariant<typeof ProductFields>`);
  inline in `.pipe(…)` it infers it.

How the declaration, its guard, its writer and the client fit together:
[declared writes guide](https://github.com/doeixd/foldkit-plus/blob/main/docs/declared-writes.md).

## States, and checking every write

A state is a named predicate over the row, a value declared once on the Entity
(never a second descriptor, which every reader of an Entity would have to tell
apart). A write starts from one and leaves another; `Laws.check` (`foldkit-entity/laws`, its own
entry so a page never loads the checker) judges what every write does to every invariant and state.

```ts
import { Footprint } from 'foldkit-entity'
import { Laws } from 'foldkit-entity/laws'

const Draft = Entity.refine(Product, 'Draft', { status: 'draft' }) // literal form: one eq per field
const Published = Entity.refine(Product, 'Published', { status: 'published' })
const InStock = Entity.refine(Product, 'InStock', ({ row }) => Expr.gt(row.stock, row.reserved))

const Publishing = Write.update(
  Entity.input(Product, Schema.Struct({ id: Schema.String, status: Schema.Literal('published') })),
  { id: 'id', from: Draft, becomes: Published },
)

const report = Laws.check({
  writes: [
    { name: 'Publish', write: Publishing }, // a Mutation.write result fits
    { name: 'Import', entity: Product, footprint: Footprint.unknown },
  ],
})
Laws.show(report)
```

- **`from: Draft`** joins the state's predicate to the write's `when`: refused as `Unmet` from any
  other state, a `ConditionedWrite`.
- **`becomes: Published`** is proved where the write is declared, by enumerating every row it can
  start from over finite fields (literals, unions of them, booleans). A row it leaves outside throws
  there, naming it; a claim enumeration cannot decide (a number moved, `becomes: InStock` on a sale)
  is the write's postcondition `ensures` (id `becomes:InStock`), judged by the writer where it
  commits beside the invariants and refused as `Invalid`; `Write.ensured(write)` names it for
  `Refusal.isInvalidBy`, and a writer without `postconditions` is refused at `RemoteServer.write`.
- **`Query.from(Draft)`** is the Entity's query with the predicate in `where`; `Expr.show` prints it
  `Product.Draft`. `Entity.inState(Draft, storedRow)` is an `Option` (none when the row lacks a field
  it reads); `Draft.is(row)` narrows the literal form's fields. A Selection is never narrowed by state.
- **Another row.** A state may use `Expr.path`/`Expr.exists`: queried as any predicate, but not
  `local`, so no `from` or `becomes` and no `inState`. `build` gets `row` only: no past.
- **Verdicts.** A state invariant the write writes nothing of is `Kept` by disjointness; a transition
  invariant never is. All-finite members changed only by `set` are enumerated (`Kept` or `Refused` with
  rows; the `when` drops rows it definitely refuses). A number, an increment or a computed field goes to
  metakit's checker: `Kept` with `by` the tier of its proof (`concrete`, `interval`, `zone`), `Refused`
  with a row the reference judge refuses, or `Undecided` with its reason (a plain `Schema.Number` may be
  NaN: `Schema.Finite` or `Schema.Int` decide it). A link, another row, a missing operator or over 4,096
  rows is `Undecided` with a reason. Findings (`holds`,
  `enforced` for a `becomes` held where it commits, `undeclared`, `refused`, `unreached`, `terminal`)
  are reports, not faults.
- **Footprints.** An entry that is no declared write is `{ name, entity, footprint }`:
  `Footprint.declared({ writes: [Product.fields.name], by })` keeps a state invariant by disjointness
  only (another Entity's field is a type error); `Footprint.unknown` writes every member and is
  `Undecided` against every invariant. `Write.footprint(write)` is a declared write's.
- **Evidence.** A pair kept by disjointness, enumeration, a create or a delete carries an `Enumerated`
  record in `pair.evidence` (`Evidence` from `foldkit-metadata`, issued by `foldkit-entity/laws`); one
  kept on its author's word, refused or undecided has none, and needs a walk, a scenario or
  `Evidence.runtimeOnly({ transition, law, why })`. Ids: `Laws.transition(entry)` is `write:Sell`,
  `Laws.law(invariant)` `Product.reservedWithinStock` (`transitionId` and `lawId` are the same functions
  by name, without the check). `Laws.facts(report)` is the law half of Surface's graph in its own shape
  (`GraphFacts`; `LawNode`: Path, Transition, Law, State; `LawEdge`: Reads and Writes with
  `space: 'entity'`, From, To, Keeps, drawn only where every pair of that transition and law has a
  record); a write's own `ensures` (`pair.postcondition`) is left out, an `Unknown` footprint
  writes each member a law reads, and a transition invariant (`pair.readsBefore`) reads its whole row. `lawFactsOf(entries)` is that shape read off the entries with no
  check run, which `Graph.of` derives a contract's `laws.entities` with. Pass `pair.evidence` records to `Graph.validate`'s `evidence`. Entries are told apart by name: `Laws.check` throws for two of one.
- Keep the report as a checked-in file (`examples/writes/LAWS.md`, `toMatchFileSnapshot`) so a new write
  changes it.

## Typed ids

Brand the `id` field and it flows: `IdOf<typeof Blog.Post>`, `EntityRef<'Post', PostId>`
from a relation selected with `true`, and `Relation.input` accepting only the
target's id type; `Data.get(selection, id)` in `foldkit-remote` takes it too. Ids are text; a numeric `id` gives refs a plain `string` id. An
Entity with `id: Schema.String` is unchanged.

```ts
import type { IdOf } from 'foldkit-entity'

const AuthorId = Schema.String.pipe(Schema.brand('AuthorId'))
const PostId = Schema.String.pipe(Schema.brand('PostId'))

const Writer = Entity.define('Author', Schema.Struct({ id: AuthorId, name: Schema.String }))
const Article = Entity.define('Post', Schema.Struct({ id: PostId, title: Schema.String }))
const Press = Entity.relate({ Writer, Article }, { Article: { author: Relation.one(Writer) } })

type WriterId = IdOf<typeof Press.Writer> // AuthorId

const ByLine = Entity.select(Press.Article, { author: true })
// { author: EntityRef<'Author', AuthorId> }

Entity.input(Press.Article, Schema.Struct({ authorId: AuthorId }), {
  authorId: Relation.input(Press.Article.relations.author), // a PostId, or any text, is a type error
})
```

## Saying something about a row: `Expr`

One language for every rule and question (a query's `where` and order, an
invariant, a state, a write's `when`, a guard's row rule). Three interpreters
answer it alike: SQL (`foldkit-remote-drizzle`), `evaluate` (every row of one
table, in memory) and `Judge` (what a holder has: a metakit `Verdict`, `Unknown` with
why). Before writing one:

- It follows SQL, not JavaScript: a comparison with null is unknown, and `not`
  of unknown is unknown. Over a nullable member, say what nulls mean
  (`Expr.or(Expr.isNull(x), Expr.not(…))`); never `Expr.eq(x, null)`.
- Field on the left, value on the right; an input is a placeholder
  (`Expr.input`, or `input.x` in `Query.define`), never branched on.
- Text compares and orders only under a declared collation
  (`Entity.annotateMembers({ title: Collation.of(Collation.binary) })`), or the
  comparison throws, `evaluate` refuses the order (`evaluateEach`, which only
  judges membership, does not) and a client cannot place rows in the list.
- An expression is a metakit `Expr`: its `node` is metakit's own (`Expr.eq`
  builds `eq.equals`, a field reads the path `row.<key>`, `Expr.path` reads
  `row.@relation.<key>`, `Expr.exists` is a `Rows` node), so metakit's
  evaluator, judge, checker and SQL lowering read it as it is. There is no
  `_tag` per kind of predicate to branch on, and two built separately are
  compared by `Node.key(a.node)`, not `toEqual`. The types are `Expr<T>`,
  `Predicate` (`Expr<boolean | null>`, so a boolean field is one) and
  `InputExpr<T>`; no type names a kind of node, and a value is tested through
  its `node`. `Expr`, `Query` and `Order` are namespaces, so a page keeps only
  the members it calls.
- A path or exists reads other rows: it is in `Query.dependencies(q).reaches`
  (each a `Path`, `ViewerPath` or `Exists` description with its `expr`), not
  `fields`; `evaluate` refuses it, `Judge` and SQL run it; a list never orders
  by one.
- `Expr.viewer` and `Expr.now` come from the run's context; a run without one
  is refused (`ContextMissingError`), a visitor's viewer is null.
- A derived member is not an operand, and there is no aggregate. Arithmetic is
  `Expr.add(a, b)` and `Expr.sub(a, b)` over numbers (the kernel's primitive
  `number.add` and `number.subtract`, `+` and `-` in every reader; null if
  either side is null; a text operand is a type error).

The guide, with one body run by all three:
https://github.com/doeixd/foldkit-plus/blob/main/docs/expressions.md

```ts
import { Expr, Order, Query, dependenciesOf } from 'foldkit-entity'

const byTitle = Expr.eq(Blog.Post.fields.title, Expr.input('title', Schema.String))
const published = Expr.eq(Blog.Post.fields.published, true)   // literal coerced
const newest = [Order.desc(Blog.Post.fields.title), Order.asc(Blog.Post.fields.id)]

dependenciesOf(byTitle, ...newest)
// { fields: [{entity:'Post',key:'title',owner}, {entity:'Post',key:'id',owner}], inputs: ['title'], operations: ['eq'] }
// owner is the Entity's identity: two Entities that share a name are two entries
```

Immutable data, frozen as it is built: building one reads nothing, names no
database, runs no query, and nothing can change it after `Query.where` checked it.
An interpreter compiles it (`foldkit-remote-drizzle` to SQL, an in-memory
evaluator to a row predicate). `Expr.eq` takes the field on the left and the
value on the right, typed from it (a comparison takes a field second as
`Expr.field(Post.fields.x)`; in an invariant `before.x` and `after.x` are
expressions already and go second as they are, `Expr.eq(after.authorId,
before.authorId)`); a field compared to the wrong type is an error where it is written.
A value counts as a member, an Entity or a query only if this copy of `foldkit-entity`
made it: a copy (`{ ...Post.fields.title }`) and decoded JSON that looks like one both
throw, so do not spread one. To compare with a decoded value that may be an object, pass
`Expr.literal(value)`.
Write a literal and give an input **encoded, as rows store it** (ISO text beside a
`Schema.DateFromString` field, not a `Date`): a decoded literal is a type error, and
`evaluate`, `evaluateEach`, `Judge` and the SQL compiler refuse a decoded input by name
(`Schema.encodeSync(Input)(input)` encodes one; `foldkit-remote` does it for you).
`Query.where` refuses, at compile time, a predicate over another Entity than the
query's (its type names the Entities its fields belong to). It also refuses predicates that expand past `maxQueryNodes` (1,000) nodes,
counting a shared node (`Expr.eq(n, n)`) on every path, since interpreters read
a predicate as a tree.

`Expr.isNull` / `Expr.isNotNull` (one node, the answer to absence flipped),
`Expr.contains` and `Expr.in(field, list | input)` (SQL's `in`; an empty list
matches nothing, a null list is unknown, as a null compared is) exist too, and the connectives `Expr.and`, `Expr.or` and
`Expr.not`, three-valued as SQL's: `not` of an unknown (a null compared) stays
unknown, so a null matches neither a comparison nor its `not`. A `Query`'s list
of predicates is already the conjunction; `and` is for one inside an `or`.
`Expr.whenGiven(input.status, status => Expr.eq(fields.status, status))` is a
filter that applies only when a nullable input is given; `Expr.implies(a, b)` is
`Expr.or(Expr.not(a), b)`, the same nodes, for a rule that binds only some rows. The operator set grows
from real queries, not from what SQL can express. `Expr.lt` / `lte` / `gt` /
`gte(left, right, { collation? })` compare numbers, and text only under
`Collation.binary` or `asciiFold` (declared on the field or passed) and against
a field, since backends order text by different defaults; a date stored as an
ISO string is text, compared under `binary`.

**Data-last.** `pipe(Post.fields.status, Expr.eq.step('draft'))` builds the node
`Expr.eq(Post.fields.status, 'draft')` builds; `step` is a member of `eq`, `lt`,
`lte`, `gt`, `gte`, `contains`, `in` and of every `Expr.operator` (the arguments
past the first, then the first: `Text.startsWith.step(prefix)`; `step()` for an operator of one argument),
with one signature so reads stay exact through `pipe` and `flow`. A comparison's
step takes `{ collation }`; an operator's takes none. There is no `dual`:
`Expr.eq(field)` is still an arity error.

**Naming a question.** `Expr.operator('acme.published', { input: [Schema.Unknown],
output: Schema.Boolean, definedAs: at => Expr.isNotNull(at) })` declares an operator
by what a call means; `published(Story.fields.publishedAt)` is then a predicate
(a boolean output) or a scalar, printed by name, listed in
`Query.dependencies(body).operators`, and run by every interpreter as its expansion
(a call is the expression its body builds), so it needs no SQL of its own. `definedAs` may read only its
arguments. `foldkit-cms`'s `Cms.published(entity)` is one, over the `published` role.
Without `definedAs` an operator is **primitive**: each interpreter implements it.
In memory, `Operators.memory(Operators.implement(op, (a, b, { collation }) => …))`
is a table passed to `evaluate(body, input, rows, { operators })`, `Entity.judge`,
`judgeInput` (`{ operators }`) and `Entity.check(entity, { operators })` (which throws where it is made
for an operator the table lacks); `Operators.kernel` is the
default and implements nothing: every table runs `Text.startsWith(text, prefix,
{ collation? })`, `Expr.add` and `Expr.sub` as metakit's own operations (as
every binding's SQL kernel holds them) and refuses an implementation of one. An
implementation is told no collation: a `'required'` operator is given its text
folded. The judge runs through metakit, so a refusal (NUL, an integer past
2^53 - 1, an answer of the wrong kind) throws `QueryEvaluateError` with its
`refusal`, and an Entity's input refuses text holding a NUL where it is decoded. A strict operator
(the default) never sees a null; `nulls: 'handled'` with
`Operators.implementHandlingNulls` does. `collation: 'operands'` makes a text result
carry its operands' collation; `'required'` refuses text with none. A body calling an
operator a table lacks is refused by name (`Query.unsupported(body, supported,
operators)`, `Expr.unsupported(nodes, { operations, operators })`); an invariant is
then `Undecided` with `operators`, which a form passes.

**Laws.** `Expr.operator(id, { …, laws: [Law.associative, Law.identity('')] })`
declares equations every implementation keeps (`commutative`, `idempotent`,
`absorbing`, `inverse`, `distributes`, `monotonic`, `preservesCollation`;
`Law.within(law, schema)` narrows one), checked where declared; they rewrite
nothing. `Conformance.laws(op, table)` (`foldkit-entity/conformance`) samples
each, seeded, and answers `Holds` with `Tested` evidence, a `Counterexample`, or
`Unanswered` for a law no case of which both sides answered (two refusals agree but count as no case);
`Operators.withEvidence(table, evidence)` records it, only for the implementation it was tested on, beside the same witnesses' (`Operators.testedOn`; an SQL table takes only `Conformance.lawsBy`'s records, `Operators.testedByRunner`), and `describeTable(table)`
lists each operator as `describe` does (its `name`, …), with its evidence. `Conformance.operator(op, {
implementations })` runs generated calls through several runners
(`Conformance.memory(table)`, an SQL one over `compileCall`) and reports where they
disagree. `Operators.describe(op)` is an operator's signature as JSON (`OperatorDescription`,
a Schema: name, version, each argument and the result as a JSON Schema of the stored side,
null and collation rules, laws, `defined`; never a body); `Query.operators(body)` names the
operators a body calls. A version is part of the name: a table holding `acme.slug` refuses
a call to `acme.slug@2`, naming both, from the versions every `OperatorTable` lists
(`versions(id)`, beside `has`) and `missingName(operator, table)`; a SQL table
(`DrizzleOperators`) lists them too.

**Asking about an input without branching on it.** An input is a placeholder, so
a query cannot pick a shape from a value. It does not need to:

<!-- docs-check
const Entry = Entity.define(
  'Entry',
  Schema.Struct({ id: Schema.String, label: Schema.String, archivedAt: Schema.NullOr(Schema.String) }),
)
const input = {
  archived: Expr.input('archived', Schema.Boolean),
  search: Expr.input('search', Schema.String),
  handle: Expr.input('handle', Schema.String),
  me: Expr.input('me', Schema.String),
}
-->

```ts
Expr.eq(Expr.isNotNull(Entry.fields.archivedAt), input.archived)  // archived ? … : …
Expr.contains(Entry.fields.label, input.search)                   // search === '' ? … : …
```

`contains` is **case-insensitive** (ASCII folding) — stated rather than left to
the backend, since SQLite's `like` ignores case and Postgres's does not. Over a
**nullable** column it is not the same as no filter: a null contains nothing,
not even the empty string, so its rows drop out.

### Which rows: `Query`

```ts
const onlyPublished = Query.where(published)          // a reusable fragment
const newestFirst = Query.orderBy(Order.desc(Blog.Post.fields.title))

const recent = Query.from(Blog.Post).pipe(onlyPublished, newestFirst)
Query.dependencies(recent)     // every field it reads, also split into `predicate` and `order`
```

- **A sort the reader picks belongs in the body:** `Query.orderBy(Order.chosen(input.sort,
  { title: Post.fields.title }))`, where `input.sort` is `{ by, direction } | null`
  (Crud's `Sort.make(...).Schema`). Every name needs a field or a call, or it does not compile;
  `null` chooses none. `Query.orderFor(query, input)` resolves it for one input and
  ends every order on the id, so ties break the same way on every interpreter.
- **A server's own read rule is declared, not run:** `Entity.annotate(ReadFilter.of(['ownerId']))`
  names what it filters rows by (`foldkit-guard`'s `attach` does it); Remote fetches a list
  rather than placing a row whose such member changed.
- **Text orders by a declared collation, or by the server:** `Entity.annotateMembers({ name:
  Collation.of(Collation.asciiFold) })`; `binary` (code point; ids default to it), `asciiFold`
  (ASCII folded), `locale(name)` (server only). `Query.placement(query, input, { operators })`
  is `Placeable` when every term is a number, boolean, portably collated text, or a call
  whose primitive operators the client's table runs.
- **A call orders when its result does:** `Order.asc(distance(Post.fields.rank, input.target))`
  takes a number, or text under `binary`/`asciiFold` (the call's, by `collation: 'operands'`,
  or the term's own); anything else is refused where written, `Order.chosen` alternatives
  included. `evaluate` runs it per row by its table; `compareRows(terms, a, b, query, { input,
  operators })` compares two rows so.
- **Nulls are placed by the term:** last ascending, first descending, or
  `Order.asc(field, { nulls: 'first' })`. Every interpreter is told (Drizzle
  compiles `NULLS FIRST/LAST`), so SQLite and Postgres agree and page alike.
- **Two `where`s conjoin; two `orderBy`s append.** Neither replaces, so piping a
  fragment only ever narrows a query. There is no reset combinator: nothing has
  needed one.
- A `Query` says which rows. Which fields is a Selection; how many, whether
  absence is an error, and whether to watch for changes belong to the consumer.
- A predicate or ordering term over a **different Entity** than `Query.from` is
  refused where it is piped (by identity, so same-named Entities still differ).
- `Query.unsupported(query, supported)` names the operations an interpreter does
  not run, so it can **refuse** rather than skip one — skipping answers a
  different question and still passes every case it does support. Both shipped
  interpreters declare a `supported` list and check it: `foldkit-remote-drizzle`
  at registration, and `evaluate` on every run.
- **`evaluate(body, input, rows)` is here**, not in a server package: it is the
  IR's *reference semantics* — what a body means over rows already in hand — and
  it may depend on the IR and nothing else. `foldkit-remote-server` re-exports
  it. The conformance suite that checks an interpreter against it is
  `foldkit-entity/conformance`, a subpath so the fixtures stay out of the main
  bundle: `cases` each name the ids a body matches, and `refusals` are bodies
  every interpreter must refuse rather than answer (text holding a NUL, NaN;
  `Expr.givesUnportable(...nodes)` finds such a constant).
  `evaluateEach(body, input, rows)` judges each row alone: a row holding such
  a value goes in `refused` and the others are answered (Remote's `matching` skips
  it); an input holding one still refuses the run.
- `Expr.contains` searches for a **value or an input**, never a field or call (SQL
  would have to escape one as a pattern), and takes a **text or nullable-text** operand only, checked by the
  type parameter: over a number it would compile to `lower(rank) like …`, which
  SQLite coerces and Postgres rejects. The check is a constraint rather than an
  `Invalid` brand intersected onto the parameter — a conditional over the type
  being inferred falls back to the constraint and passes everything, which is
  how the original version failed open.
- `Query.show(query)` and `Expr.show(node)` render a body as readable text
  (`FROM Post` / `WHERE Post.slug = $slug` / `ORDER BY ...`), for a person and
  never for an interpreter: an input is `$slug` rather than a bound parameter,
  `contains` is named rather than rendered as somebody's `like`, and no
  dialect's escaping or collation is implied.
- **An application using Remote imports `Query` from `foldkit-remote`**, not
  from here: that one is this namespace plus `define`, `make` and the window
  steps. `Query` from `foldkit-entity` has `from`/`where`/`orderBy` and no
  `define`, which is only what a package composing queries without Remote needs.

### Across relations, and what a holder has

<!-- docs-check
const UserFields = Entity.define('User', Schema.Struct({ id: Schema.String, handle: Schema.String }))
const Feed = Entity.relate(
  {
    User: UserFields,
    Post: Entity.define('Post', Schema.Struct({ id: Schema.String })),
    Follow: Entity.define('Follow', Schema.Struct({ id: Schema.String, followerId: Schema.String })),
  },
  {
    Post: { author: Relation.one(UserFields) },
    Follow: { followee: Relation.one(UserFields) },
  },
)
const { User, Follow } = Feed
-->

```ts
// Posts by a handle, and posts whose author the reader follows.
Expr.eq(Expr.path(Feed.Post.relations.author, User.fields.handle), input.handle)
Expr.path(Feed.Post.relations.author,
  Expr.exists(Follow.relations.followee, Expr.eq(Follow.fields.followerId, input.me)))
```

- `Expr.path(relation, end)` follows a `one` relation and reads a field, a
  further path, or an exists there; a null link or a row the reader may not
  see reads null. `Expr.exists(relation, where?)` names the **pointing** `one`
  relation of another Entity, as `Derived.count` does; `where` reads that
  row's own fields and the input only. At most four relations; no ordering by
  a path.
- `foldkit-remote-drizzle` compiles both to subqueries under each reached
  table's `visible`, for Entities bound together with `bind`. A path may meet a
  table twice; a relation not stored on its owner's table is refused at
  registration. Query bodies, invariants and a guard's Read, Update and Delete rules take
  paths ([guard.md](guard.md)); `when` and computed assignments do not yet.
- A `one` relation is itself an operand, the id it points at:
  `Expr.eq(Like.relations.user, Expr.viewer(User))`, or a guard's
  `Expr.eq(Like.relations.user, p.id)`. So no field over the same column repeats
  the link. SQL reads its column (a relation stored `{ field }`); a row given to
  `evaluate` holds it as the id, and a ref-keyed row (a Source's answer, the
  Remote store) is read through `Held.fromRefs(query, row)`, and a row known only by
  its Entity's identity (one pointing here) through `Held.isLink(identity, key)`. No
  list orders by one.
- `evaluate` (one plain row) refuses a path or an exists. `Judge.query(body,
  input, row)` reads a `HeldRow` (`Held.rows(tables)` over plain records) and
  answers a metakit `Verdict` (read with `Verdict.match` from `@doeixd/metakit`): `True` or `False`
  (SQL's answer), or `Unknown` with why, when the
  answer rests on a field or row the holder lacks or may not see, or an operator
  only the server runs. SQL's null is `False`; `Judge.query`'s `False` carries no witness, where
  `Judge.predicate`'s carries `'null'` for a null. An exists is false only
  where `HeldRow.pointing(relation, pinned)` misses no row: `pinned` is what its
  filter fixes (`Judge.pins(predicates, { input, context })`: each `eq` of a field
  and a literal, an input or the viewer, and whether that is all), so a holder of
  every row with those values (the viewer's whole `Following`) may say so. The law,
  held by `relationalCases` on SQLite and Postgres: where `Judge` knows, it is SQL's.

### Who asks, and when

`Expr.viewer(User)` is whoever asks, as a User's id (null for a visitor or a
viewer of another Entity), and `Expr.now` the time in milliseconds. Each side
provides them once: a server from `RemoteServer.make({ viewer })` and its clock,
a client from `Remote.make({ viewer })`. A run given no context refuses a body
that reads one (`ContextMissingError`) rather than reading a visitor. Each is
an expression that says which it is (`term`: `'viewer'`, `'viewerPath'` for a
path from the viewer, `'now'`); a reader of a write's context values branches
with `matchContext(value, { viewer, viewerPath, now })`. A reader outside the
package that runs expressions itself (a SQL compiler) reads them through
`foldkit-entity/lowering`: `readingOf(exprs, terms)` gathers what they read past
their own nodes (the order keys, the related rows an exists asks, the viewer's
Entity, the foreign operations), `envOf` builds the environment from held rows,
and `foreignOf` gives a memory table's implementations.

<!-- docs-check
const Note = Entity.define(
  'Note',
  Schema.Struct({ id: Schema.String, ownerId: Schema.String, orgId: Schema.String }),
)
const Team = Entity.define('Team', Schema.Struct({ id: Schema.String, orgId: Schema.String }))
const { Member } = Entity.relate(
  { Team, Member: Entity.define('Member', Schema.Struct({ id: Schema.String })) },
  { Member: { team: Relation.one(Team) } },
)
-->

```ts
Query.from(Note).pipe(Query.where(Expr.eq(Note.fields.ownerId, Expr.viewer(User))))

// A path from the viewer: what their row, or one reached from it, holds.
const orgOfViewer = Expr.path(Expr.viewer(Member), Expr.path(Member.relations.team, Team.fields.orgId))
Query.from(Note).pipe(Query.where(Expr.eq(Note.fields.orgId, orgOfViewer)))
```

SQL follows a path from the viewer under each table's `visible` rule; `Judge`
reads it from the rows a holder has (`Judge.query(body, input, row, { context,
rows })`), unknown where it lacks one. No list orders by one. `Entity.sets`
(above) takes the same terms.

## Variants: rows of several shapes

`Entity.defineVariants(name, cases)` takes each case's fields by tag (what
`Schema.TaggedUnion` takes). `Domain.variants` is that tagged union, the row,
branched on with its own `match`; `Domain.fields` is the stored row: `_tag`,
shared fields as declared, every other field nullable. Each case with fields
of its own gets an invariant (`variant_<Case>`, built when first read through
`Entity.invariants` or `Entity.judge`), so judging and the Drizzle binding's
CHECKs refuse a row mixing cases. `Expr.is` narrows to a case:

```ts
const DomainName = { id: Schema.String, name: Schema.String }
const Domain = Entity.defineVariants('Domain', {
  Available: { ...DomainName, price: Schema.Finite },
  Unconfirmed: DomainName,
})
const Cheap = Query.from(Domain).pipe(
  Query.where(Expr.is(Domain, 'Available', ({ price }) => Expr.lt(price, 20))),
)
const priceOf = (row: typeof Domain.variants.Type) =>
  Domain.variants.match(row, { Available: ({ price }) => price, Unconfirmed: () => 0 })
```

`Expr.is` also takes a `one` relation to a variant Entity, reading the case
of the row it reaches. `Entity.variantsOf(entity)` is the union, the cases and
the codec from a stored row to its case, or none. A Selection selecting
`_tag` is a tagged union of the cases (`Quote.schema.match`); without `_tag`,
selecting a field only some cases have is refused, and Remote reads such a
Selection's rows as their cases. A form over a variant input (`_tag`, and each
case's own keys `Schema.optionalKey`) takes `_tag` as its case picker; a guard
rule per case is a row guard over `Expr.is`. `Entity.selectFor(input, { also })`
reads members beside the input's (`also: { revision: true }`, what a lock reads).

## Gotchas

- Relations are **not** in `entity.schema`. Do not put `author` in the Struct.
- Relations are declared once, for all entities, in `Entity.relate`; there is no
  per-entity relations step, because entities that point at each other cannot
  each be typed in terms of the other.
- A key that is already a member, an owner or a target missing from the
  `relate` call: each is a type error and throws at definition time.
- `Entity.define` twice with one name makes two entities.
- `target()` returns the entity as `relate` returned it: members added since
  (a later `likeCount`) are on it, typed as related (read one as `AnyEntity`),
  but metadata annotated afterwards is not. Annotate before relating when a
  target should carry it.
- A member is added once per Entity. Two chains from one descriptor adding the
  same key are refused; a test that adds members defines a domain of its own.
- Nested selections are Selection values (`Entity.select(...)`), never inline
  objects, and never `[Selection]` for a `many` relation.
- There is no "one-to-many" vocabulary: `Relation.one` on one side and
  `Relation.many` on the other is that relationship.
- The identifier is the field named `id`, text; brand it to type refs and inputs (Typed ids).
- An invariant is not a check in `update`: one only `update` enforces is a UI rule, which
  a second device, an agent, a handler or raw SQL passes. Declare it on the Entity, and
  migrate `checkConstraints(binding)` (or put `entityChecks(Entity, t)` in the Drizzle table) so
  the database holds it, and the field rules SQL can say exactly, too.
- Inside `Entity.invariant`, read the row after through `after`. A bare `Product.fields.stock`
  reads the row before, and one reading nothing of `after` is refused where it is declared.
- An increment with neither `expect` nor a ledger recording its operation (a ledgered
  writer, and the operation id `Data.mutate` sends) is refused by the server: its retry
  would add twice.
- `Entity.judge(entity, { after })` without `before` skips transition invariants: pass the
  row before for an update.
- A schema's label and help text are `Words.of(schema)` (`title`, `description`, each an
  `Option`). Never `Schema.resolveAnnotations(schema)?.title`: under Effect 4 a checked
  schema resolves to its last check's annotations, so a title given before a check is lost.
- A variant Entity's case is read with `Domain.variants.match` or narrowed with
  `Expr.is`, never inferred from which fields are null. A case field outside
  `Expr.is`'s function is the stored column, null on other cases, so
  `Expr.not(Expr.lt(Domain.fields.price, 20))` drops them.
- An `Expr.input(...)` is a **placeholder**, not the value. A query body is
  built once, so `input.archived ? a : b` over one is always truthy and decides
  itself forever. Ask with a comparison over the placeholder, never a branch
  around it.

## Known traps

Met in applications on this stack: what failed, and what to do instead.

- **`Schema.isMaxLength` counts UTF-16 units; SQL's `length()` counts code
  points**, so a CHECK compiled from it is looser for an emoji. Use
  `Schema.isMaxCodePoints` for a rule the database should hold too, as
  [examples/chirp](https://github.com/doeixd/foldkit-plus/tree/main/examples/chirp)'s
  280-character body does.
- **`Schema.Struct({})` is not an empty object.** It accepts `{ foo: 1 }`, `[]`
  and `"str"`, even with `onExcessProperty: 'error'`. Use
  `Schema.Record(Schema.String, Schema.Never)`.
- **`Schema.Record` drops a key its key schema refuses**, silently, unless the
  decode passes `onExcessProperty: 'error'`.
- **PGlite collates by `C`, so a dropped collation passes there.** A text order
  on Postgres held on PGlite and failed on a database created with a locale.
  Test Postgres ordering on such a database, with rows the two orders
  disagree on (`a-c` and `ab`, `é` and `f`).

## See also

- https://github.com/doeixd/foldkit-plus/tree/main/examples/chirp (a whole app's domain in `src/domain.ts`: Users, Posts and Likes, derived counts, the checks its tables compile)
- https://github.com/doeixd/foldkit-plus/blob/main/packages/entity/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/docs/entity.md (one small domain carried through a check, the server and the page)
- https://github.com/doeixd/foldkit-plus/blob/main/docs/expressions.md (the `Expr` language in order)
- https://github.com/doeixd/foldkit-plus/blob/main/docs/operators.md (operators end to end)
- https://github.com/doeixd/foldkit-plus/tree/main/examples/entity
- https://github.com/doeixd/foldkit-plus/blob/main/packages/metadata/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/docs/design/entity-DESIGN.md
