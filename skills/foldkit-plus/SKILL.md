---
name: foldkit-plus
description: Explains Foldkit Plus packages (foldkit-surface, -remote, -sync, -durable, -mirror, -site, -ssr, -host, -agent, -mixins, -mixins-ui, -react, -bundle, -primitives, -entity, -guard, -auth, -form, -crud, -cms, -data-grid, -media, -richtext, -composition, and their adapters), which owns which state, basic use. Use when starting a Foldkit app, writing or reviewing one with a foldkit-* package, picking one for server data, live lists, offline writes or sync, URL or storage state, server rendering, AI agent tools, view styling, UI widgets (search field, toolbar, file input, command palette, dialog), writing a widget or recipe, key routes, focus recovery, accessibility conformance, reusable Submodels, domain entities, authorization, Yielded Auth, forms, a data grid, a CMS, rich text, images, or when the user names Foldkit Plus, Surface, Projection, Remote, Data.query, Sync, Mirror, Site.target, Agent.expose, Mixins, Bundle, Entity.select, Guards.declare, Form.make, Crud.editor, DataGrid.make, or Cms.content.
license: MIT
metadata:
  version: '0.43.0'
  repository: https://github.com/doeixd/foldkit-plus
---

# Foldkit Plus

Foldkit Plus is a set of packages that extend a [Foldkit](https://foldkit.dev/)
application to agents, servers, other devices, the URL, and design systems
**without adding a second place to keep state**. The application stays one state
machine: a Schema-typed **Model**, a **Message** union, and one pure **`update`**.

Every package keeps that rule: an agent sends only Messages `update` handles;
server data and replicas' edits are reduced by `update`; the URL and storage
mirror a slice of the Model, never own it; views are extended from outside.

Targets Foldkit `0.170.x` and Effect 4.1, tested on `effect@4.1.4`. APIs are
`0.x` and may break between minors. Two whole apps show the packages together. [`examples/chirp`](https://github.com/doeixd/foldkit-plus/blob/main/examples/chirp), a Twitter clone in about 2,000 lines: a post's Entity in [`src/domain.ts`](https://github.com/doeixd/foldkit-plus/blob/main/examples/chirp/src/domain.ts), its guards in [`guard.ts`](https://github.com/doeixd/foldkit-plus/blob/main/examples/chirp/src/guard.ts), its writes in [`operations.ts`](https://github.com/doeixd/foldkit-plus/blob/main/examples/chirp/src/operations.ts), its forms in [`compose.ts`](https://github.com/doeixd/foldkit-plus/blob/main/examples/chirp/src/compose.ts), its views in [`view.ts`](https://github.com/doeixd/foldkit-plus/blob/main/examples/chirp/src/view.ts), its look in [`style.ts`](https://github.com/doeixd/foldkit-plus/blob/main/examples/chirp/src/style.ts). [`examples/reference`](https://github.com/doeixd/foldkit-plus/blob/main/examples/reference), the recommended stack end to end on one Worker over D1 (workerd, Yielded Auth, SSR): [`src/worker.ts`](https://github.com/doeixd/foldkit-plus/blob/main/examples/reference/src/worker.ts), [`wrangler.toml`](https://github.com/doeixd/foldkit-plus/blob/main/examples/reference/wrangler.toml), [`src/stack.ts`](https://github.com/doeixd/foldkit-plus/blob/main/examples/reference/src/stack.ts).

## Pick the package by who owns the data

| The state or job | Owner | Package | Reference |
| --- | --- | --- | --- |
| What a feature may observe and which Messages it may cause | the application | `foldkit-surface` | [surface.md](references/surface.md) |
| Which transitions can break which laws, and what shows they keep them | each contract its declared laws; `Evidence`'s producers their records | `foldkit-surface` (`Graph.of`, `Graph.validate`) | [surface.md](references/surface.md) |
| Facts a server owns: entities, queries, live rows and lists, writes (queued across reloads with `durable`) | the server | `foldkit-remote` (+ `-server`, `-drizzle`; live reads, the outbox and persistence from entries of their own, which install what they need on the domain) | [remote.md](references/remote.md) |
| Client-authored edits that must survive offline and converge across devices; facts only the server records (`serverOnly`) and work after a commit (reactions, at least once) | the durable log; a reaction's cursor beside its effect ledger | `foldkit-sync` + `foldkit-durable` | [sync.md](references/sync.md) |
| A filter in the URL, a draft or preference remembered on a device, a cart a server renders from a cookie | the local Model | `foldkit-mirror` | [mirror.md](references/mirror.md) |
| Where the application is: route nodes in a hierarchy, typed targets, titles, history intent | the tree, as data; the route value stays in the local Model | `foldkit-site` (early) | [site.md](references/site.md) |
| What an AI agent may see and do, over MCP, WebMCP, A2A, or Agent Native | the application | `foldkit-agent` + one adapter | [agent.md](references/agent.md) |
| Restyling or adding behaviour to views, including `@foldkit/ui`; about ninety ready widgets (`Table`, `Tabs`, `Combobox`, `Calendar`, `FileUpload`, `Command`, …) each as look (`Recipes.X.style(selection)`, `.extend`, `.add`), state (`Bundles.X`), drawing (`X.view`, `X.configure`, `words` text with `{blanks}`) and features passed as values (`Table.fluid`, `Chart.bars`); the application's key routes, accessibility obligations | the view contract; a component's state is the parent Model's | `foldkit-mixins` (+ `-surface`, `-ui`) | [mixins.md](references/mixins.md); your own component, widget, recipe or primitive: [authoring.md](references/authoring.md) |
| A reusable Submodel placed several times or per key, with every part wired | the parent Model | `foldkit-bundle` (+ `-surface`) | [bundle.md](references/bundle.md) |
| Responsive images (widths, `srcset`, formats, placeholders) and icons as data | the image's source; variants are a cache; an uploaded file is the `FileStore`'s, the row holding it the app's | `foldkit-media` (+ `Image`, `Icon` in `foldkit-mixins-ui`; early) | [media.md](references/media.md) |
| A media query, presence, timer, pagination, undo history, socket, resize, clipboard, a virtual list's measured rows; keyboard navigation, reorder, inline edit, focus recovery | the parent Model | `foldkit-primitives` | [primitives.md](references/primitives.md) |
| A React component in a Foldkit view, a Foldkit program in a React app, or views compiled to TSX | the Model / the embedded program | `foldkit-react` (+ `-codegen`) | [react.md](references/react.md) |
| Typed facts a package attaches to another package's declaration (package authors only) | the key's package | `foldkit-metadata` (re-exported by `foldkit-surface`) | [surface.md](references/surface.md) |
| Standalone inspectable rules, transitions, SQL/Drizzle lowering, SSR pruning, and Zone/Z3 proofs over Effect `Schema` (zero Foldkit dependency) | the Schema and `Transition` declarations | `@doeixd/metakit` (`/domain`, `/aggregates`, `/fn`, `/operation`, `/language`, `/syntax`, `/artifact`, `/tooling`, `/machine`, `/interpreter`, `/inspect`, `/graph`, `/sql`, `/drizzle`, `/prove`, `/conformance`) | [metakit.md](references/metakit.md) |
| An Alchemy Domain model (Commands, Aggregates, Views) read and written through Remote | the Domain model decides and records Events; Remote keeps the client's copy and pending state; the adapter owns no row and decides nothing (it keeps recent replies only to spare a retry its call) | `foldkit-remote-domain` (experimental) | [remote-domain.md](references/remote-domain.md) |
| A domain entity's fields, relations and derived members, its invariants, and writes declared as data | the domain declaration; the server's writer enforces it where it commits | `foldkit-entity` | [entity.md](references/entity.md) |
| Where a rule goes: a value's Schema, an invariant, a state, a write's `when`, a guard, a document's law; which refusal each gives; `Laws.check`, evidence, `Data.can` | the owner of the state; declared once, held where it changes | `foldkit-entity` + `foldkit-guard` + `foldkit-sync` | [laws.md](references/laws.md) |
| Who may do what, on reads, writes, Sync edits, agents and uploads | the domain declaration, decided on the server; the client's `may` is only a hint | `foldkit-guard` (`/server`, `/drizzle`, `/sync`, `/agent`) | [guard.md](references/guard.md) |
| Who is signed in: a Yielded Auth session as the principal a Remote or Sync host answers as | Yielded Auth's session; the principal is the application's; which resolver `/remote` and a page render take, `AuthServer.host` | `foldkit-auth` (+ `/server`; early) | [auth.md](references/auth.md) |
| A form: drafts, validation, and a decoded value handed to the parent | the parent Model | `foldkit-form` (+ `foldkit-mixins-form` to draw it, `foldkit-form-recipes` for dates, money, addresses) | [form.md](references/form.md) |
| An edit or create screen, or a list over a query | Remote and the form; the editor only joins them | `foldkit-crud` (+ `foldkit-mixins-crud`) | [crud.md](references/crud.md) |
| An interactive data grid over rows the application supplies | the grid owns geometry and interaction; the application owns the rows | `foldkit-data-grid` (+ `foldkit-mixins-data-grid`; experimental) | [data-grid.md](references/data-grid.md) |
| Drafts, revisions, a schedule, and what a visitor may see | the application's tables; a draft is kept beside the row | `foldkit-cms` + `foldkit-cms-drizzle` | [cms.md](references/cms.md) |
| What crosses from a server render to the browser, instead of rerunning `init` | the application, in a resume plan | `foldkit-ssr` (early) | [ssr.md](references/ssr.md) |
| A server's one `fetch`: assets, the configured origin, routes in order, values built once per isolate, the page template, the same handler on Node | the application's routes; the host keeps no cache, page table or principal | `foldkit-host` (early) | [host.md](references/host.md) |
| What a page is: Blocks in Regions, stored as a Document checked against a Catalog; editing it | the Document, as a stored field; the Builder, as one form key | `foldkit-composition` + `foldkit-builder` (+ `foldkit-mixins-builder`; experimental) | [composition.md](references/composition.md) |
| A rich-text document and its commands; the `contenteditable` island, editor chrome, Markdown, code highlighting | the local Model; the DOM adapter only edits the island; tokens are derived | `foldkit-richtext` (+ `-dom`, `foldkit-mixins-richtext`, `-markdown`, `-code`, `-code-shiki`; early) | [richtext.md](references/richtext.md) |
| Every package above in one install, each under a subpath, and a project-specific setup guide | nothing: it re-exports the packages | `foldkit-plus` | this file |
| The route, a selection, a transient error | the local Model (topology in `foldkit-site`) | none: plain Foldkit | — |

Remote and Sync both keep writes across a reload: Remote's `durable` outbox holds a write until
the server judges it, and the answer is the truth; Sync's log holds client-authored edits every replica
replays in the log's order.

Read only the reference for the package at hand; its first line names the
versions it was checked against. This skill and the guides ship inside the
`foldkit-plus` npm package, at the code's version; `npx foldkit-plus skill`
installs that copy, and `npx foldkit-plus docs Data.preload` answers offline from them and the
READMEs; `docs --list remote`, an outline. An application's `AGENTS.md` takes the block in
[agents-md.md](references/agents-md.md).

## How they connect

```text
Foldkit app (Model · Message · update)
  └─ foldkit-surface: Projection, Surface, MessageSet, Module (Metadata from foldkit-metadata)
       ├─ foldkit-agent ─ webmcp · mcp · a2a · native
       ├─ foldkit-remote ─ foldkit-remote-server ─ foldkit-remote-drizzle
       ├─ foldkit-sync ─ foldkit-durable (server journal)
       │    └─ foldkit-sync/remote: edits to server rows (foldkit-sync/entity) drawn as foldkit-remote overlays
       └─ foldkit-mirror · foldkit-site · foldkit-mixins-surface
foldkit-mixins, foldkit-bundle (standalone) ─ their -surface packages join Surface; -ui, -form, -crud draw the others
foldkit-entity (standalone) ─ the domain, read by remote, remote-drizzle, form, crud and cms
foldkit-guard ─ rules over foldkit-entity, enforced by its subpaths in remote-server, -drizzle, sync and agent
foldkit-auth ─ the Yielded Auth session remote-server's and sync's hosts resolve as the principal
foldkit-crud, foldkit-cms (+ -drizzle) ─ join form, remote and entity: editors, drafts beside the row
```

`foldkit-surface` is the shared seam: most packages consume a Projection (what
to read) and a Message subset (what may happen).

## The one-screen example: Surface, where almost every integration starts

```ts
import { Schema } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { modifyFields } from 'foldkit/struct'
import { Surface } from 'foldkit-surface'

const Todo = Schema.Struct({ id: Schema.String, title: Schema.String })
const Model = Schema.Struct({ todos: Schema.Array(Todo), filter: Schema.String })
const Message = defineMessageUnion({
  CreatedTodo: { id: Schema.String, title: Schema.String },
  ChangedFilter: { filter: Schema.String },
})

// Still the ordinary application: one Model, one Message union, one update.
const App = Surface.application({
  Model,
  Message,
  initial: { todos: [], filter: 'all' },
  update: (model, message) =>
    Message.match(message, {
      CreatedTodo: ({ id, title }) => ({
        model: modifyFields(model, { todos: todos => [...todos, { id, title }] }),
      }),
      ChangedFilter: ({ filter }) => ({ model: modifyFields(model, { filter: () => filter }) }),
    }),
})

// A named boundary: what this feature reads and the Messages it may send.
const TodoList = App.surface('TodoList', {
  model: ({ model }) => ({ todos: model.todos }),
  messages: [Message.CreatedTodo],
})
```

From here: `Sync.forApplication(App)`, `Agent.forApplication(App)`, `Remote.make({ model:
App.model.<field>, … })`, `Mirror.url(App, …)`, and `SurfaceView.define(TodoList, …)`.

## Rules that apply to every package

- **One owner per datum.** Never keep a fact in the Model and in a package-side
  cache, a URL store, or a second reducer. Pick the owner from the table.
- **Rendering performs no I/O.** Fetching, syncing, and mirroring run in
  Commands and Subscriptions derived from the Model.
- **Join integrations through one wiring list.** `Page.assemble` takes placements
  and wirings (`Data.wiring(…)`, `….wiring('UrlChanged')`, `….wiring()`); routing,
  startup Commands, Subscriptions and the Module derive from it (`bundle.md`).
- **Install** with `npx --legacy-peer-deps foldkit-plus setup`, which prints the
  steps for its project: Effect pins at 4.1.4, or a later 4.1 patch an npm
  lockfile already holds (Foldkit takes `~4.1.0`), the `add` command, a `.gitattributes`. With `foldkit-plus`, import each
  package through its subpath (`foldkit-plus/remote-server`); the snippets
  name each package itself, as installed alone. Adapters with a library of their own
  (`foldkit-auth`, `foldkit-react`, the Drizzle packages, `foldkit-mixins-ui`,
  `-richtext-code-shiki`, `-agent-native`) go beside it. `foldkit-durable`
  needs Node >= 22.
- **A new application** starts with the user, not code: brief, look, domain
  rounds, then an agreed plan. Follow [greenfield.md](references/greenfield.md).

## More

- Repository and guides: https://github.com/doeixd/foldkit-plus; examples, each with a pinned transcript: https://github.com/doeixd/foldkit-plus/tree/main/examples
- How failures work across the packages (who owns each, what the reader sees, `Diagnostics`): https://github.com/doeixd/foldkit-plus/blob/main/docs/errors.md
- Versions and publish matrix: https://github.com/doeixd/foldkit-plus/blob/main/docs/releases.md
