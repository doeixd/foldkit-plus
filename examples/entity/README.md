# `foldkit-entity` example

One domain declaration, read from both ends and written back through a form,
and its query language asked of three interpreters.

| Run | It shows |
| --- | --- |
| `pnpm --filter foldkit-example-entity demo` | a read from plan to SQL to decoded value, then a list, an edit, a save and a delete through a form |
| `pnpm --filter foldkit-example-entity language` | five query bodies answered by SQLite, by `evaluate` and by `Judge`, with the SQL each compiled to |
| `pnpm --filter foldkit-example-entity page` | the same five bodies in a browser: pick one, and see it asked of SQLite (running in the page), `evaluate` and `Judge` side by side |
| `pnpm --filter foldkit-example-entity dev` | the post list and editor in a browser |

The guides are [One domain declaration](../../docs/entity.md) and
[Expressions](../../docs/expressions.md).

```text
                    domain.ts
   Entities · relations · Selections · EditPostInput
        (imports neither Remote nor Drizzle)
              |                     |
              v                     v
   demo.ts + editForm.ts        server.ts
   Remote.make({ entities })        bind(Blog, { tables })
   Data.get(PostPage, id)           Drizzle sources, RemoteServer
   Form.make(Entity.input(…))       RemoteServer.write(EditPost, writer)
   Crud.editor({ form, mutation })  query(PostsQuery), query(AuthorsQuery)
   Crud.list({ query, selection })
              |                     |
              +---- in process -----+
   read:  plan -> read -> SQL -> refs -> store -> decoded value
   write: keystroke -> form -> mutation -> SQL row -> patches -> store
```

The point is what each file is allowed to know. `domain.ts` says a Post has one
Author and many Comments, and that editing a post may change its title, whether
it is published, and its editor. It says nothing about refs, tables, foreign
keys, or controls. The client learns that relations arrive as refs and that
`editorId` is edited with a picker. The server learns that `author` is the
`author_id` column and `title` is stored as `headline`. Neither repeats what the
domain already said, so neither can disagree with it.

## A first pass through the code

Begin with one scalar: follow the Post title in [domain.ts](src/domain.ts),
its `headline` column mapping in [server.ts](src/server.ts), and its selection
in the client. A domain field name does not have to match a SQL column name.
Only after that path is clear, follow `author` and then `comments`.

In the browser, change a title and save. The form owns the unsaved draft;
the server owns the row; Remote installs returned patches into its cache.
Canceling an edit should not require undoing a database write. Use this
ownership split when adapting the example to another domain.

## Run it

```bash
pnpm install
pnpm build
pnpm --filter foldkit-example-entity demo
```

It seeds an in-memory `node:sqlite` database, so there is no service to start.

### In a browser

```bash
pnpm build
pnpm --filter foldkit-example-entity dev
```

This starts the same server behind one HTTP endpoint and Vite on
<http://127.0.0.1:5174>. Click a post to edit it; the table row changes when the
save lands, with no refetch. The page is the application the trace runs
(`app.ts`), drawn by `view.ts`: the table from the list's own columns, the form
by `foldkit-mixins-form`. The data is in memory, so a restart resets it.

The first load after an install is slow: Vite pre-bundles the workspace packages
and reloads the page once.

## What the trace shows

### Reading

```text
plan: Post:p1 [title,published,commentCount,author,editor,comments]
plan follows: author,editor,comments
before fetch: Initial
after fetch: Ready {"title":"Notes on the Engine", … "editor":null,"comments":[…]}
matches the domain's Selection: true
second plan: Author:a1 [posts]
author: Ready {"name":"Ada","posts":[…]}
```

- **`plan`** comes from `Data.get(PostPage, id)`: the domain's Selection,
  compiled into the requirement graph Remote plans from. Nested Selections
  become the relations it follows.
- **`after fetch`** is real SQL. `RemoteServer` reads through the bound sources:
  a foreign key for `author`, a null one for the optional `editor`, an ordered
  child query for `comments`, and a count for the derived `commentCount`.
- **`matches the domain's Selection`** checks the value the client assembled
  against `PostPage.schema`, the schema `foldkit-entity` built without knowing
  how the value would be fetched.
- **`second plan`** walks the graph from the other side. Ada's name arrived as
  the post's author, so the normalized store already holds it and only `posts`
  is planned.

### Managing

```text
form controls: Title:Text*, Published:Toggle, Editor:RelationOne
post list: p1 "Notes on the Engine", p2 "Compilers" (draft)
row before: {"id":"p2","headline":"Compilers","published":0,"author_id":"a1","editor_id":"a2"}
editor plan: Post:p2 [editor]; status Loading
filled: Title="Compilers", Published=false, Editor="a2"; status Editing
editor choices: a1 Ada; more true
after more: a1 Ada, a2 Grace; more false
invalid submit: Title="" (Title is required), Published=false ok, Editor="a2" ok; status Editing
valid submit:
  command Remote.mutate(EditPost): MutationSucceeded
status: Saved
row after: {"id":"p2","headline":"Compilers, revised","published":1,"author_id":"a1","editor_id":"a1"}
edited: Ready {"id":"p2","title":"Compilers, revised","published":true,"editor":{"entity":"Author","id":"a1"}}
author again: Ready {"name":"Ada","posts":[… "Compilers, revised" …]}
post list again: p1 "Notes on the Engine", p2 "Compilers, revised"
```

- **`form controls`** is what `Form.make` resolved from the input and the Entity,
  with nothing said about controls except that `id` is hidden. `Title` is
  required because its schema admits no empty value; `Editor` is a picker
  because `editorId` is mapped to the `editor` relation, and its label is Entity
  metadata since a relation has no schema to annotate.
- **`post list`** is `Crud.list`: a query and a Selection, run as keyset SQL by
  the Drizzle query source. The list holds no state; its page is Remote's.
- **`editor plan`** is `Crud.editor` at work. Opening the draft row makes the
  members the form writes a requirement, like a Surface's. Only `editor` is
  planned: the list already brought `id`, `title` and `published` into the store.
- **`editor choices`** is `Crud.options`: the form's editor picker is fed by the
  author list, because that list is over the relation's target. Nothing reads the
  authors table because a relation points at it; a query someone declared does.
- **`filled`** is the form starting from the loaded value. Neither what to load
  nor how to fill is written: both follow from the form's input, the editor's ref
  read back as the id the form holds.
- **`invalid submit`** goes nowhere: the form emits no out Message while a key
  fails the input's schema, so no mutation starts.
- **`valid submit`** is the editor's `onOut` (in its `placement`) turning the
  decoded `EditPostInput` into `Data.mutate`, and **`status`** reading Remote's
  own mutation state. The form knows nothing of Remote. The editor was picked
  from the choices. In the page, the same placement draws the form busy
  (`aria-busy`, its button "Saving…") until the save is answered, read from
  Remote's ledger by the save's request id; the e2e test holds the save at the
  network to see it.
- **`row after`** is the database itself: `headline`, `published`, and
  `editor_id` changed by one `update`. `EditPost` is a declared write
  (`Mutation.write` over `Write.update`), so the server has no handler for it:
  `RemoteServer.write(EditPostMutation, writer(Db.Post))` sets the columns and
  the editor's foreign key from the binding, and only the keys the form
  changed.
- **`edited`**, **`author again`** and **`post list again`** moved without a refetch. The mutation
  answered with the columns it wrote, and both Projections read the one
  normalized post. The list is not fetched again either: the save changed a
  title, and `PostsQuery`'s body orders by title (binary, as SQLite does), so
  Remote places the row where the new title sorts among the rows loaded.

### A page of a relation

```text
page plan: [comments@first=1] {"comments@first=1":{"first":1}}
latest comment: Ready {"title":"Notes on the Engine","comments":{"items":[{"body":"Remarkable."}],"hasNext":true,"hasPrevious":false}}
```

`LatestComment` selects `comments` with `Entity.page(..., { first: 1 })`. The
window travels with the read, SQL answers with one row and whether more follow,
and the value is the page the Selection's schema describes. The Model already
held every comment of that post from the read above; the page is read under a
name of its own, so only it is planned, and afterwards both are there
(`every comment, still: 2`).

### A nested write

```text
nested invalid submit: author.name Invalid; sent false
nested submit: {"title":"On Looms","author":{"name":"Joseph"}}
  command Remote.mutate(WritePost): MutationSucceeded
rows after write: 2 posts, 3 authors
new post: Ready {"title":"On Looms","author":{"name":"Joseph"}}
```

`WritePost` maps its `author` key with `Relation.nested`, so `WritePostForm`
holds a row of the author's own form. An empty submit fails inside the row; a
valid one carries the author in the value. The server inserts the author, then
the post, in one transaction (a post that fails leaves no author), and returns
both as patches, so the new post reads with its author and no fetch. This runs in the printed trace; the browser page does not draw it.

### The drawn list

The post table is `foldkit-mixins-crud`'s `ListView` over `PostList`: its
columns, labels and cell text come from the list and its Displays, and the page
passes in what opening a row, sorting, "more" and "try again" mean as Messages.

### When the list cannot be read

If the query fails, the table says so in a `role="alert"` line, with a **Try
again** button. Remote does not retry a failed read on its own, so the button
is the retry: `onRetry` sends `RetriedPosts`, and `update` returns
`Posts.refresh(model)`, with a `Dom.focus` Command that moves keyboard focus
to the list, since the button leaves the page once the refresh starts. A
refresh that fails with rows already shown keeps them below the error. `test/page.test.ts` drives this against a server that is
unreachable and then comes back.

### Searching and sorting

The post list's search box and its sortable Title header change two Model
fields, `postSearch` and `postSort`. Those are `PostsQuery`'s input, so the list
now names another connection, and Remote fetches it because it is on screen. No
Message asks for data. The query's body says what the input means: a search
is `Expr.contains` on the title, and the sort is a name (`'title'`) that
`Order.chosen` maps to the field, never a column. The server compiles the
body; the client reads it to place an edited post. `Sort.make(['title'])` is
that state written once: the Model's field, the header's toggle, and the
query's input.

`app.ts` turns on `verifyPredictions` in development and tests: a list Remote
placed a post in is fetched as well, and SQLite's order compared with the
one placed, and each answer is compared with what its write showed. `test/http.test.ts` renames a post to a lowercase title, which
binary order puts after every capital and a case-folding order would not,
and checks the two agree.

`test/law.test.ts` holds the page to the server for every edit it can make:
`Law.check` (`foldkit-remote/testing`) runs `EditPost` through the page's own
`Data.mutate` and through the server over a seeded SQLite, and compares each
field, the editor relation and both lists' order as the page showed them while
pending with what SQLite then stores.

### A picker that searches

The editor's Editor picker has a search box. Its text is the form's
(`EditPostForm.search`), and the author list takes it as `AuthorsQuery`'s input,
so the server finds authors by name. Its body (`Expr.contains` on the name, by
id) is what the server compiles, and what lets an author a nested write
creates join a loaded author list with no request. The post's current editor stays a choice
when the search no longer finds them: `Crud.options` was given the form's Model
as `chosen`, and `pickers.active` is wired beside the lists.

### Deleting

```text
asked to delete p1: Confirming; rows 2 posts, 2 comments
  command Remote.mutate(DeletePost): MutationSucceeded
confirmed: Deleted; rows 1 posts, 0 comments
post list after delete: p2 "Compilers, revised"
author after delete: Ready {"name":"Ada","posts":[{"title":"Compilers, revised", …}]}
```

`Crud.remover` asks first; the yes becomes the mutation. The server deletes the
rows and says only what is gone. The post left the list and Ada's `posts` with no
refetch and with no list named, and on the page the editor open on it reads that
its post no longer exists.

### Ids

`AuthorId` and `PostId` are branded in `domain.ts`. The editor opens a `PostId`,
the remover is asked about a `PostId`, the form's editor picker submits an
`AuthorId`, and a list row's `id` arrives as one; passing one where the other
belongs does not compile. On the wire and in SQLite they are plain text.

## The language: one body, three interpreters

```bash
pnpm --filter foldkit-example-entity language
```

[`src/questions.ts`](./src/questions.ts) declares five query bodies over the
blog (and the rows they are asked of), and [`src/language.ts`](./src/language.ts)
asks each of SQLite (through `foldkit-remote-drizzle`, with the
statement it ran), of `evaluate` over every post, and of `Judge` twice: holding
every row, and as a page holding one author and one comment.

```text
NotEditedBy: posts not edited by an author
  FROM Post
  WHERE not (Post.editor = $editor)
  ORDER BY Post.title ASC
  given {"editor":"a2"}, asked by a visitor
  reads its own row's editor, title
  SQLite ran: select "id", "headline" from "posts" where (NOT ("posts"."editor_id" COLLATE BINARY = ?)) order by "posts"."headline" collate binary asc, "posts"."id" collate binary asc limit ? ["a2",101]
  SQLite: p3
  evaluate, every post: p3
  Judge, every row held: p3
  Judge, a page holding Ada and one comment: p1 out, p2 out, p3 in, p4 out
```

- **Two posts have no editor, and neither answer has them.** `null = 'a2'` is
  unknown and so is its `not`, in SQLite and in memory alike. The next body,
  `NotEditedByOrUnedited`, says what it means for them with `Expr.isNull`.
- **`ByAuthorName` reads another row** (`Post.author.name`). SQLite answers it
  with a subquery, `evaluate` refuses it by name (it is handed one table), and
  the page, holding one author of three, says `unknown (Author a2 is not
  held)` for the posts it cannot judge.
- **`Discussed` asks about whoever asks** (`Expr.viewer`) and whether a comment
  of theirs exists. The page holds one comment: enough to say `p1` is in, not
  enough to say any other post is out.

### The same five bodies, in a browser

```bash
pnpm --filter foldkit-example-entity page
```

This opens <http://127.0.0.1:5174/language.html> (Vite alone; the page needs no
server). Choose a body and the page prints it as the guide writes it
(`Query.show`), then answers it four ways over the same four posts:

- **SQLite**, running in the page (`sql.js`, loaded on the first question): the
  statement the adapter compiled, its parameters, and the rows it answered;
- **`evaluate`**, over every post, or the sentence it refuses with;
- **`Judge` holding everything**, which knows every verdict;
- **`Judge` holding part** (Ada and one comment), post by post: `in`, `out`, or
  `unknown` with the reason.

Each in-memory pane carries a mark computed by comparing its ids with SQLite's,
in order; the sentence in the live region says the row count and who agrees.
Try `ByAuthorName`, where `evaluate` refuses, then `Discussed`, and switch who is
asking.

The page is the `language` command made interactive, not a second
implementation: [`src/questions.ts`](./src/questions.ts) holds the bodies, rows
and in-memory readers both read, and the SQLite pane runs the same `query`
source over `sql.js` (`src/browserSql.ts`) that the trace runs over
`node:sqlite`. `src/languageApp.ts` is the Model: the chosen body and its
inputs, with each reader's answer derived from them (five rows are cheap; a
render reads all four in about 0.3 ms, so nothing is memoized); only SQLite's
answer is a Command, and an answer for an earlier question is dropped by its
key. `test/languageApp.test.ts` pins that Model and its derived output against
the trace, `e2e/language.e2e.ts` drives the real page (a choice, typing, the
refusal, the viewer, and a phone's width), and
`test/languageApp.mutations.ts` breaks the Model in turn.

`test/language.test.ts` pins that trace, then generates rows and inputs from
120 seeds (mixed case, accents, `%`, `_`, missing editors, a visitor) and holds
the three interpreters to one answer for each, and a `Judge` holding half the
rows to never being wrong where it says it knows.
`test/language.mutations.ts` breaks `evaluate`, the SQL compiler and the
page's claim to completeness in turn (`pnpm mutate
examples/entity/test/language.mutations.ts`); each is caught.
`test/expressionsGuide.test.ts` runs the snippets of the Expressions guide.

## What to read

| File | Read it for |
| --- | --- |
| [`src/domain.ts`](./src/domain.ts) | `Entity.define`, `Entity.relate` (a cycle: Post, Comment, Author), `Entity.derived`, reusable `Entity.select` views, and the operation's input struct |
| [`src/operations.ts`](./src/operations.ts) | The mutation and the two list queries both sides share |
| [`src/editForm.ts`](./src/editForm.ts) | `Entity.input` and `Form.make`: a relation key, a relation's label, a hidden id |
| [`src/server.ts`](./src/server.ts) | `bind`: tables, a renamed column, the kinds of relation storage, a derived count; a mutation as plain Drizzle with `returning` |
| [`src/app.ts`](./src/app.ts) | The client application: `Crud.editor` placed as a Bundle (`at`, `onOut`, `after`, `status`), two `Crud.list`s, `Crud.options` joining them, and `Data.wiring` putting all three on screen |
| [`src/view.ts`](./src/view.ts) | The page drawn: a table from `PostList.columns`, the form through `foldkit-mixins-form`, the editor's `status` and `saveError` |
| [`src/demo.ts`](./src/demo.ts) | The trace above, over that application and the in-process server |
| [`src/questions.ts`](./src/questions.ts) | The five bodies as values, the rows, `evaluate`, `Held.rows`, `Judge.query` and the `query(...).run` the trace and the page share |
| [`src/language.ts`](./src/language.ts) | The language trace over `node:sqlite` |
| [`src/languageApp.ts`](./src/languageApp.ts), [`src/languageView.ts`](./src/languageView.ts) | The browser page: a Model of the chosen body, its Messages, and the cards each reader draws (`Table`, `Card`, `Segmented`) |
| [`src/browserSql.ts`](./src/browserSql.ts) | SQLite in the page: `sql.js` and Drizzle's `sql-js` driver, loaded lazily |
| [`src/http.ts`](./src/http.ts) | The server behind one endpoint, answering with `RemoteServer.answer`; the browser reaches it with `Remote.http('/remote')` |
| [`e2e/language.e2e.ts`](./e2e/language.e2e.ts) | The language page in Chromium: SQLite's rows against the in-memory ones, typing, the refusal, the viewer, a phone's width |
| [`e2e/entity.e2e.ts`](./e2e/entity.e2e.ts) | The server and Vite started, and Chromium saving a title read back from the table (`pnpm e2e` from the root) |

`Remote.make` and `Data.get` take the domain's Entities and Selections as they
are, so the client imports nothing of Remote's own `Entity` or `Selection`.

## What it leaves out

The HTTP transport has no live stream and no authentication. Live updates and
paginated lists work on these descriptors as they do on any other, and are
covered by the [`remote`](../remote) example and the
[`foldkit-remote-drizzle`](../../packages/remote-drizzle) README. Rules
(invariants, states, guards) and writes that must hold where they commit are
in [`examples/writes`](../writes).
