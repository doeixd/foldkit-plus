# foldkit-cms

Checked against `foldkit-cms` 0.14.0 and `foldkit-cms-drizzle` 0.12.0.

What a CMS adds to a domain that is already declared: **audience** (a visitor
sees what is published, an author sees everything), **time** (drafts, revisions,
a schedule), and **address** (a slug). The domain is a `foldkit-entity` Entity,
editing it is a `foldkit-form` form, and the screens are `foldkit-crud`'s; none
of that is CMS-specific and none is repeated here.

**Status: core, editor state, server.** `foldkit-cms` is roles, content types,
three Entities, the operations as descriptors, the lifecycle, and `Cms.editor`.
`foldkit-cms-drizzle` is its server: the audience boundary, saving, discarding,
publishing and unpublishing, the worklist, an entry's derived state. The editor is state, not a screen: render its form with `foldkit-mixins-form`.

## Ownership

| Fact | Owner |
| --- | --- |
| Published content | the application's tables |
| Unpublished work | a draft, kept beside the row, never in it |
| Which state content is in | nobody stores it: `Cms.state` derives it |
| Who may make a transition | the application's guard set (`foldkit-guard`): `authors`, `transitions`, and `allow` for a rule about the entry |

## Mental model

**A draft is an unsent form.** The row holds what is published. A draft is the
saved input of the operation that would publish it. So publishing is the
application's own mutation run with the draft's value; a visitor's read cannot
reach unfinished work; a revision is the same value, kept; and a form that does
not validate yet can still be saved.

An **Entry** is a piece of content from first keystroke to archive. It exists
before the row does.

## Minimal example

<!-- docs-check
import { Schema } from 'effect'
import { Entity } from 'foldkit-entity'
import { Form } from 'foldkit-form'
import { Mutation } from 'foldkit-remote'
const Author = Entity.define('Author', Schema.Struct({ id: Schema.String, name: Schema.String }))
const Blog = Entity.relate(
  {
    Author,
    Post: Entity.define(
      'Post',
      Schema.Struct({
        id: Schema.String,
        title: Schema.String,
        slug: Schema.String,
        publishedAt: Schema.NullOr(Schema.String),
      }),
    ),
  },
  {},
)
const PostInput = Schema.Struct({ title: Schema.String, slug: Schema.String })
const PostForm = Form.make('PostForm', Entity.input(Blog.Post, PostInput))
const CreatePostMutation = Mutation.make('CreatePost', { Input: PostInput, Output: { id: Schema.String } })
const UpdatePostMutation = Mutation.make('UpdatePost', {
  Input: { ...PostInput.fields, id: Schema.String },
  Output: {},
})
-->

```ts
import { Cms } from 'foldkit-cms'

// A fact about the Entity: metadata, by a pipe step. Same Entity, new metadata.
const Post = Blog.Post.pipe(
  Cms.roles({ label: 'title', slug: 'slug', published: 'publishedAt' }),
)

// A fact about the application.
const Posts = Cms.content('posts', {
  entity: Post,
  form: PostForm, // Form.make('PostForm', Entity.input(Post, PostInput))
  publish: { create: CreatePostMutation, update: UpdatePostMutation },
  words: { one: 'Post', many: 'Posts' },
})

Cms.rolesOf(Post).slug // Post.fields.slug

const facts = { archivedAt: null, row: 'visible', draft: { scheduledFor: null, scheduleError: null } } as const
Cms.state(facts, new Date()) // { _tag: 'Changed', schedule: null }
Cms.offers(facts, new Date(), Posts) // ['save', 'discard', 'publish', 'schedule', 'unpublish', 'restore', 'archive']
```

## Common tasks

- **Mark the slug, the label, the visibility field:** `Cms.roles`. `label` and
  `slug` are text fields; `published` is a field that admits `null` (present
  means a visitor may see the row). A wrong member is a type error and throws.
- **Read roles elsewhere** (a policy, a sitemap): `Cms.rolesOf(entity)`.
- **Know what state an entry is in:** `Cms.state(facts, now)` gives `New`,
  `Published`, `Changed`, `Unpublished` or `Archived`, with a `schedule`
  (`at`, `overdue`, `error`) beside a state that has a draft.
- **Know what to enable:** `Cms.offers(facts, now, content)`.
- **Register the CMS's data:** `Remote.make({ entities: [...yours, ...Object.values(Cms.Entities)], mutations: [...yours, ...Cms.operations] })`.
  `Cms.Entities` is `Entry`, `Draft`, `Revision`; list them with `Crud.list`.

## The editor

<!-- docs-check
import { FormView } from 'foldkit-mixins-form'
const form = PostForm
const view = FormView.define(PostForm)
const surfaces = {}
const entryId = Cms.newEntryId()
// The page holding the editor's slot, as the block below declares it.
import { defineMessageUnion } from 'foldkit/message'
import { Remote, type RemoteClient } from 'foldkit-remote'
import { Surface } from 'foldkit-surface'
const PageSlot = Bundle.declare(Cms.editor('PostEditor', { content: Posts }).bundle, 'editor')
const Model = Schema.Struct({ remote: Remote.Model, ...PageSlot.fields })
const Message = defineMessageUnion({ ...Remote.messages, ...PageSlot.cases })
const App = Surface.application({ Model, Message })
const Data = Remote.make({
  model: App.model.remote,
  entities: [...Object.values(Blog), ...Object.values(Cms.Entities)],
  mutations: [CreatePostMutation, UpdatePostMutation, ...Cms.operations],
})
const Page = Bundle.parent({ Model, Message }).withServices<RemoteClient>()
declare const model: typeof Model.Type
declare const yourUpdate: (
  model: typeof Model.Type,
  message: typeof Message.Type,
) => { readonly model: typeof Model.Type }
-->

```ts
import { Bundle } from 'foldkit-bundle'

const Editor = Cms.editor('PostEditor', { content: Posts }) // rest?, version?, untitled?
const Slot = Bundle.declare(Editor.bundle, 'editor')
const PostEditor = Editor.at({ data: Data, model: App.model.editor })
const Placed = Page.at(Slot, { onOut: PostEditor.onOut })
const update = PostEditor.after(Page.assemble(Placed).update(yourUpdate)) // required: it syncs after every Message
Data.subscriptions({ ...surfaces, ...PostEditor.actives })

Placed.helpers.open(entryId)
Placed.helpers.create(Cms.newEntryId()) // make the id in a Command or handler, not in update
Editor.Message.PublishAsked() // ScheduleAsked({ at }), UnscheduleAsked, DiscardAsked, RestoreAsked({ revision }), UnpublishAsked,
// ArchiveAsked, UnarchiveAsked, ReloadAsked, OverwriteAsked
PostEditor.status(model) // Closed Loading NotFound LoadFailed Opened Editing Saving Saved Conflict SaveFailed
// Publishing (sent, or waiting on a check) Published PublishFailed
// Incomplete (the form's checks stopped it; until the next edit)
// Scheduling Scheduled ScheduleFailed
PostEditor.state(model); PostEditor.resumed(model); PostEditor.error(model) // each an Option
PostEditor.may(model, 'publish') // the server's answer (`transitions`, `allow`) for this principal, read with the entry; false until then.
// Hide what would be refused: EditorSlot.view(model, h, { submits: PostEditor.may(model, 'publish') })
PostEditor.pageId(model) // Option: row id, else the entry's: what the app's own pages and a preview use
PostEditor.entry(model) // Option: the entry open, none while closed
PostEditor.storedEntry(model) // Option: none until something new is first saved; what a link may name
Bundle.declare(Editor.bundle.pipe(Bundle.withView(Cms.editorView(FormView.submodel(form, view)))), 'editor')
```

- The editor's Messages are the form's plus its own, so a form view works as is.
- `Opened` is the form as it was found; `Editing` means edits that are not saved.
- Autosave: an edit rests (`rest`, 1s), then the form is saved, valid or not.
  Publish submits the form; invalid publishes nothing. A publish saves first.
  An edit is `form.authoredChanged`, so an `Input.bundle` control autosaves when
  its value changes, and the editor runs its Subscriptions and Resources while an
  entry is open.
- Opening resumes the draft: saved Model (same form name and `version`), else
  saved values key by key, else what is published. `resumed` is `Lost` when a
  draft fit nothing.
- Preview: give `Cms.content` a `preview: (value, id) => operations`; `PreviewShown` /
  `PreviewHidden` lay the form's decodable value over Remote's store (`overlay` from `foldkit-remote/overlay`),
  so the app's own views draw it. Nothing is sent. `PostEditor.canPreview`, `.previewing(model)`.
- `open`/`create`/`close` drop the form: run `PostEditor.flush(model)` first (it
  returns `{ model, commands }`) so edits made within the rest are saved.
- `Conflict`: `ReloadAsked` takes the server's copy; `OverwriteAsked` reads the
  server's draft again, waits for the answer (`Data.plan` empty), and saves over it.
- Register `Cms.Entities` and `Cms.operations` with `Remote.make`.

## Kinds

- Form `inputs` come from `foldkit-form-recipes`:
  `slug: FieldRecipes.slug('title', { prefix: '/blog/' }).control` (follows the title
  through `FieldRecipes.slugify` until written; a filled slug never follows),
  `goesLiveAt: FieldRecipes.dateTime({ stored: 'instant', zone }).control` (ISO
  instant out, read in the IANA `zone`); see [form.md](form.md).
- Columns: `Cms.Entities` are already annotated, so an entry's `state` and times
  show as `Cms.Display.State` / `Cms.Display.Moment`; `Moment.of({ now })` is relative.
- Draw them: `FormView.define(form, { renderers: renderers() })` (from
  `foldkit-form-recipes/html`),
  `ListView(...)({ page, renderers: Cms.displayRenderers() }, h)`. The state badge
  carries `data-cms-state` and `data-cms-schedule`.
- Entry views draw on your own slot builders: `Cms.stateBadge(badge, h, state)`
  (in `Cms.stateAttribute`, as the list's badge; style it with
  `Recipes.Badge.extend({ base: { badge: Recipes.badgeTones(Cms.stateAttribute, tones) } })()`),
  `Cms.revisionsOf(model, history)`, `Cms.historyCard(slots, h, history, { state,
  restore, authorName, locale, timeZone })` (both required: the runtime's
  own differ between a server and a browser), `Cms.moreCard(slots, h, { state, may, asks,
  archiveIcon })`. `revisionsOf` returns a `RevisionHistory` (`Ready` with
  rows, `Loading`, or `Failed`), so the card never mistakes a failed or
  pending read for nothing published. Who published and the archive icon
  are yours to name.
- Narrow with `FieldRecipes.Kinds.Slug.is(control)`, as with `Input.Text.is`.

## The server

<!-- docs-check
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Effect, Option } from 'effect'
import { GuardPolicy } from 'foldkit-guard/policy'
import type { DrizzleDatabase } from 'foldkit-remote-drizzle'
const Principal = Schema.Struct({ name: Schema.String, role: Schema.Literals(['author', 'editor']) })
type Principal = Option.Option<typeof Principal.Type>
const G = Guards.declare(
  'Cms',
  Principal,
  guard => ({
    isAuthor: guard.principal(),
    isEditor: guard.principal(),
    isPublished: guard.row(Post, () => Cms.published(Post)),
  }),
  { key: author => author.name, unguarded: 'allow' },
)
const Policy = GuardPolicy.implement(G, {
  isAuthor: Option.isSome,
  isEditor: principal => Option.exists(principal, author => author.role === 'editor'),
})
const posts = sqliteTable('posts', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  slug: text('slug').notNull().unique(),
  publishedAt: text('published_at'),
})
const authors = sqliteTable('authors', { id: text('id').primaryKey(), name: text('name').notNull() })
const CreatePost = RemoteServer.mutation<
  Principal,
  DrizzleDatabase,
  string,
  typeof PostInput.Type,
  { id: string }
>(Posts.publish.create, () => Effect.succeed({ output: { id: 'post-1' } }))
const UpdatePost = RemoteServer.mutation<
  Principal,
  DrizzleDatabase,
  string,
  typeof PostInput.Type & { readonly id: string },
  {}
>(Posts.publish.update, () => Effect.succeed({ output: {} }))
-->

```ts
import { CmsServer, Transaction, sqliteTables } from 'foldkit-cms-drizzle'
import { Guards } from 'foldkit-guard'
import { GuardDrizzle } from 'foldkit-guard/drizzle'
import { bind, source } from 'foldkit-remote-drizzle'
import { RemoteServer } from 'foldkit-remote-server'

// A guard set: G.isAuthor, G.isEditor (principal guards), G.isPublished (a row guard over Post).
// Guard the Post that carries the CMS roles, so the content type and its binding agree.
const ServedPost = Post.pipe(Guards.attach(G, { row: { Read: [G.isPublished, G.isAuthor] } }))
const Db = bind({ Author: Blog.Author, Post: ServedPost }, {
  Author: { table: authors },
  Post: { table: posts, visible: GuardDrizzle.visible(Policy, [ServedPost]).Post }, // a visitor sees published rows
})
const cms = CmsServer.make({
  tables: sqliteTables(), // or pgTables()
  // create/update: your own RemoteServer.mutation handlers of Posts.publish.create/.update
  content: [{ type: Posts, entity: ServedPost, binding: Db.Post, create: CreatePost, update: UpdatePost }],
  transaction: Transaction.statements, // one connection (SQLite); Transaction.drizzle for Postgres, libSQL
  policy: Policy,
  authors: [G.isAuthor], // who reads and writes unpublished work
  transitions: { publish: [G.isEditor], schedule: [G.isEditor], unpublish: [G.isEditor] },
})
RemoteServer.make({
  entities: [...cms.sources, source(Db.Author)], // cms.sources, not source(Db.Post)
  queries: [...cms.queries], // Cms.Entries: the worklist
  mutations: [...cms.mutations], // every Cms operation
})
```

- The audience boundary is a binding's `visible`, so it holds by id, through
  relations, refs and queries. To a visitor, entries, drafts and revisions are
  empty tables, and every CMS operation is refused.
- `CmsServer.make` throws for a content type with a `published` role whose
  binding has no `visible`.
- Every operation carries `version`, the entry's as its author was shown it, a
  random text with no order; each one made writes another and answers it as
  `output.version` (`null` from a discard that left no entry). A stale one writes nothing and is refused with
  `Cms.refusal.conflict({ change, by, at })` (read it with `Data.refusal`, or
  `PostEditor.conflict(model)`). `version: null` is a first save. The first save of an id nobody has makes the entry.
- `CmsPublish` runs `create` (no row yet) or `update` (the draft's value plus the
  row's `id`) inside `transaction`, with the row shown, the revision appended and
  the draft removed, all or nothing. Do not register `create`/`update` with
  `RemoteServer.make` yourself unless authors should also bypass drafts.
- A draft the mutation's Input refuses is not published.
- `CmsUnpublish` empties the `published` column; the row is kept.
- `CmsSchedule { entry, at }` promises a draft that would publish now; nothing runs
  until the host calls `cms.due(new Date(), { as: name => principal })` (cron, interval,
  queue: the package owns no timer). A failed one stays scheduled with its error
  (state reads overdue) and is not retried until the draft changes. The entry shows a
  reason written for a reader, else `Internal error, incident <id>` with the cause
  reported as a `ServerDefect` under that id; `due`'s own `error` is the failure's
  words, for the host.
- Seeding or migrating: `cms.import({ type, values, as, at?, entry? })` (an Effect needing the
  database) publishes content that exists already by the publish path (your `create` writes the
  row; entry and revision 1 follow), in one transaction. Never insert into the CMS tables by hand.
- A publish refused for a taken slug lands on the slug's field (`Form.Refused`);
  no wiring. There is no while-typing check: a check cannot know which row it edits.
- `CmsRestore { entry, revision }` makes that revision's value the draft (replacing
  it, clearing its schedule) and publishes nothing.
- A scheduled draft is published as its scheduler, so saving, restoring or
  discarding it is refused to an author `transitions` or `allow` would not let `schedule`.
- A statement the database refuses fails the operation as a `RemoteServerError`
  (`Database write failed`), which the author reads as `Internal error` with an incident;
  its SQL is reported, never sent; a `Transaction` may fail so. The CMS's own refusals
  (`There is no such entry`, `This draft is not ready to publish: check title`) are told
  with `RemoteServer.tell`; a handler of yours tells the author the same way.
- Every operation is one `transaction`; `Transaction.statements` serialises them
  on the connection. Wrap your own writes on that connection in it too.
- `CmsArchive` also hides the row of a type with a `published` role; `CmsUnarchive`
  brings it back unpublished.
- The worklist (`CmsEntries`, input `{ type, search, archived }`) is declared
  with `Query.define` too, so its three questions and its order live on the
  descriptor and `foldkit-cms-drizzle` registers it as
  `query(descriptor, { entity })`. Archived-or-not is asked as
  `eq(isNotNull(archivedAt), input.archived)` and the search as
  `contains(label, input.search)` — no branch on an input, since a body is built
  once. An empty search is everything because `label` is not nullable.
- A `slug` role adds `Cms.bySlug(Posts)` (`postsBySlug`, input `{ slug }`; it takes a `ContentReader`, the content's `name`, `entity` and `roles`, so a public site passes a form-free one) to
  `cms.queries`; a visitor finds only published rows. It is declared with
  `Query.define`, so it carries its body (`eq(slug field, input.slug)`, ordered by
  id) and `foldkit-cms-drizzle` registers it as `query(descriptor, { entity })`
  with no `where` or `orderBy` of its own; the audience boundary is conjoined as
  ever. A taken slug fails a publish
  with `Cms.refusal.field(key, reason)`, a typed refusal on the slug's key. Put a
  unique index on the column: the check alone loses a race. To say so while the
  author types, add `Cms.addressFree('posts')` to the form's slug key with the
  `Form.checks` step; it asks that query and excepts the row the editor says the
  form is about.
- `authors` and `transitions` are principal guards, decided once per read; `allow(principal,
  transition, entry)` adds a rule about the entry. A refusal is `Forbidden`. An author
  let `Update` and not `Read` writes and reads nothing: a write made answers its `output`
  and no patch of the entry, draft or revisions (the server answers only rows the caller may read), and one refused answers as for an entry that is not there, whatever refused
  it (a first save of a taken id reads `This draft cannot be saved as this entry`). A publishable
  type's Read rule must read its published field, and its binding's `visible` must be the
  guard set's (`GuardServer.validate` runs at `make`). The principal is an `Option`; `now` is the clock.

## Gotchas

- State is never stored. Do not add a `status` column to content; a draft beside
  the row is the model, and a status on the row is the design this rejects.
- `publish.create`'s input must be the form's value, and its output `{ id }`;
  `publish.update`'s input is that value plus `id`.
- No `published` role means the type cannot be unpublished and every row is
  visible. No `slug` role means no slug handling. Capabilities are declared.
- An entry's id is the branded `EntryId`, not the content row's id.
- A slug that follows a title is `foldkit-form`'s `Input.following('title', slugify)`.

## Known traps

Met in applications on this stack: what failed, and what to do instead.

- **The URL the editor writes comes back as a `UrlChanged`.** A new entry's
  reload cleared its pending state on that echo and showed "That entry does not
  exist." while every test passed. A `UrlChanged` for the shown address must
  undo nothing ([mirror.md](mirror.md)).
- **An overwrite must wait for the answer, not for "fresh".** A row asked for
  again reads `NotFound` until it lands, so a save made at once went against
  the old copy ([#263](https://github.com/doeixd/foldkit-plus/issues/263)).
  Wait until `Data.plan(model, projection)` is empty.
- **A studio drawn into a container with no id is a blank page.** The runtime
  fails before rendering, and every test mounted its own container; only an
  end-to-end test runs the real entry.
- **A slug is not URL-safe text**: route it through `schemaSegment` with an
  encoding Schema ([site.md](site.md)).
- **A draft with a `Schema.Option` field does not round-trip** ("Expected
  Option"); a stored Model uses `Schema.OptionFromNullOr`.

## See also

- https://github.com/doeixd/foldkit-plus/blob/main/packages/cms/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/packages/cms-drizzle/README.md
- https://github.com/doeixd/foldkit-plus/tree/main/examples/cms (a whole application, with a pinned transcript)
- https://github.com/doeixd/foldkit-plus/blob/main/docs/design/cms-DESIGN.md
