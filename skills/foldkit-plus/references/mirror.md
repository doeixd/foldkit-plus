# foldkit-mirror

Checked against `foldkit-mirror` 0.11.0.

Keeps part of a Foldkit Model **represented** in the URL, an Effect
`KeyValueStore`, or a cookie. The Model stays authoritative, and `update` stays the only
place where state changes. A mirror only observes the state, so it never owns it.

## Ownership

| State | Owner | Representation |
| --- | --- | --- |
| Filter, sort, page, search text, open panel | local Model | URL, via `Mirror.url` |
| Preference, draft, collapsed sidebar | local Model | `KeyValueStore`, via `Mirror.kv` |
| A cart or preference a server renders, or a page without scripts keeps | local Model | a cookie, via `Mirror.cookie` |
| Offline edits that must converge across devices | `foldkit-sync` | not Mirror |
| Server facts | `foldkit-remote` | not Mirror (put only the id in the URL) |

Only use a mirror for disposable per-device state. It is last-write-wins, with
no log and no ordering, so two tabs writing to it do not converge.

## Mental model: four seams

```text
subscriptions  Model slice -> encode (defaults elided) -> URL / store   (throttled, deduped)
reduce         URL or MirrorRestored Message -> Model slice (a later URL: urlChanged)
restore        Command that reads the store on cold load -> MirrorRestored
bootstrap      pre-read keys (Flags) -> initial Model, before the first render
```

A URL mirror has no `restore` because startup already has the URL. A KV mirror
does have one. Cold-load precedence is: URL value, then KV restore, then initial.
When the store's keys are already in hand at boot (Flags the server embedded,
a synchronous read, a test fixture), `Prefs.bootstrap(keys)` folds them into
the initial Model instead of waiting for `restore`, and
`Mirror.bootstrap(initial, ...steps)` composes store steps with the URL step
(`model => Filters.reduce(model, url)`), stores first and URL last. A bootstrap
is pure: no Command, no Message. It is deliberately not part of `Wiring`, whose
`init` runs startup Commands after the Model exists.

## Minimal example

```ts
import { Schema } from 'effect'
import type { KeyValueStore } from 'effect/persistence'
import { Bundle } from 'foldkit-bundle'
import { defineMessageUnion } from 'foldkit/message'
import * as Subscription from 'foldkit/subscription'
import type * as Update from 'foldkit/update'
import { Url } from 'foldkit/url'
import { Mirror } from 'foldkit-mirror'
import { Projection, Surface } from 'foldkit-surface'

const Model = Schema.Struct({
  filter: Schema.Literals(['all', 'active', 'done']),
  page: Schema.Number,
  q: Schema.String,
  draft: Schema.String,
})
type Model = typeof Model.Type

const Message = defineMessageUnion({
  ...Mirror.messages,                 // adds MirrorRestored; required for Mirror.kv
  UrlChanged: { url: Url },
})
type Message = typeof Message.Type
type Return = Update.Return<Model, Message, KeyValueStore.KeyValueStore>

const initial: Model = { filter: 'all', page: 1, q: '', draft: '' }
const App = Surface.application({ Model, Message, initial, update })

// ?filter=active&page=2 ; keys default to field names, defaults are omitted
const Filters = Mirror.url(App, {
  name: 'filters',
  fields: [App.model.filter, App.model.page, App.model.q],
  keys: { q: { history: 'replace' } },          // others default to 'push'
})

// one versioned JSON document under 'todo/prefs'
const Prefs = Mirror.kv(App, {
  key: 'todo/prefs',
  fields: Projection.pick(App.model.draft),     // field refs or a writable Projection
})

function update(model: Model, message: Message): Return {
  return Message.match(message, {
    MirrorRestored: restored => ({ model: Prefs.reduce(model, restored) }),
    UrlChanged: ({ url }) => ({ model: Filters.urlChanged(model, url) }),
  })
}

// URL first; `restore` reads the store and answers with MirrorRestored later.
const init = (url: Url): Return => ({
  model: Filters.reduce(initial, url),
  commands: [Prefs.restore],
})

// Without foldkit-bundle, Mirror.routing wires URL mirrors into makeApplication:
// Mirror.routing({ mirrors: [Filters], urlChanged: 'UrlChanged', init, update,
//   routing: { onUrlRequest, onUrlChange } }) returns { init, update, routing } to spread.
// The mirrors read the starting URL and each UrlChanged before the app's update routes it.

const subscriptions = Subscription.make<Model, Message, KeyValueStore.KeyValueStore>()(() => ({
  ...Filters.subscriptions,                     // entry key: 'filters.mirror'
  ...Prefs.subscriptions,
}))

const link: string = Filters.href(initial, { page: 2 })   // current URL with mirrored keys patched

// One list instead of the hand-wiring above.
const Page = Bundle.parent({ Model, Message })
const wiring = Page.assemble(Filters.wiring('UrlChanged'), Prefs.wiring())
const wiredUpdate = wiring.update(model => ({ model }))
const wiredSubscriptions = wiring.subscriptions()
const wiredUrl = wiring.url(url => Message.UrlChanged({ url }))
```

Provide the store Layer where the runtime runs (for example,
`KeyValueStore.layerStorage(() => window.localStorage)`).

To keep a mirror's Message under one variant of the union, the shape a
Submodel gets, declare `GotPrefsMessage: { message: Mirror.Message }` instead
of spreading `Mirror.messages`, and fold it:
`const foldPrefs = Mirror.fold(Prefs, message => Message.GotPrefsMessage({ message }))`,
then `GotPrefsMessage: ({ message }) => foldPrefs(model, message)` in `update`
and `foldPrefs.init(model)` in `init`. A KV mirror's `wiring()` needs the
spread form.

## Under `Sync.mount`

`Sync.mount` has no `init` Commands. To wire a mirror in, derive the runtime
pieces from the assembly instead of writing them by hand (as
`examples/todo-app` does): `wiring.subscriptions()` for `subscriptions`,
`wiring.url(…)` for `url`, and `wiring.initial(…)` for the startup Commands to
dispatch once mounted (`TodoSync`, `replica`, `container` and `view` as in
[sync.md](sync.md)):

<!-- docs-check
import { DocumentId } from 'foldkit-sync'
import { MessageSet } from 'foldkit-surface'
import type { HtmlBuilder } from 'foldkit/html'
const TodoSync = Sync.forApplication(App).make({
  documentId: DocumentId.make('todos'),
  shared: Projection.pick(App.model.draft),
  durable: MessageSet.make(App, []),
})
declare const replica: Effect.Success<ReturnType<typeof TodoSync.openReplica>>
declare const container: HTMLElement
const view = (model: Model, h: HtmlBuilder<Message>) => ({ title: 'Todos', body: h.p([], [model.draft]) })
-->

```ts
import { Effect } from 'effect'
import { KeyValueStore } from 'effect/persistence'
import { Sync } from 'foldkit-sync'

const store = KeyValueStore.layerStorage(() => window.localStorage)
const start = wiring.initial(initial)
const mounted = Sync.mount(App, TodoSync, {
  replica,
  container,
  view,
  subscriptions: wiring.subscriptions(),
  resources: store,
  url: wiring.url(url => Message.UrlChanged({ url })),
})
for (const command of start.commands ?? []) {
  void Effect.runPromise(command.effect.pipe(Effect.provide(store))).then(message =>
    mounted.dispatch(message),
  )
}
```

## Behavior worth knowing

- For URL and cookie mirrors, import `urlMirror` and `cookieMirror` by name from
  `foldkit-mirror`. They share the existing constructors and let the bundler
  drop the rest of `Mirror`.
- Values equal to `App.initial` are omitted (`keys: { page: { keep: true } }`
  keeps one). Codecs follow the field type (string, number, boolean, else JSON).
  Override with `keys: { tags: { codec } }`.
- URL `reduce` sets the **whole** slice, so a missing or undecodable key
  (`?page=abc`) becomes initial. KV `reduce` fills only fields **still at
  initial**, which keeps early edits, and ignores other mirrors' restores
  (matched by `name`, which defaults to `key`).
- Read a later URL with `urlChanged`, not `reduce`: the URL mirror's own
  writes come back as `UrlChanged`s, under load after newer edits, and
  `urlChanged` returns the Model for each such echo and for a URL leaving its
  keys as it last read or wrote them, so a keystroke is never undone (#379).
  The wiring and `Mirror.routing` use it.
- A KV mirror's writes wait until the Model holds what `restore` answered (per
  runtime), so a slow store cannot lose its document to the first write.
  Before any answer, a write is checked against what the store holds, so a
  mirror that is never restored writes once its slice agrees with the store.
- Writes are throttled (URL 50 ms, KV 250 ms, cookie 0, `throttle`) and deduped, so
  `popstate` cannot loop. `location: 'hash'` is supported, and SSR writes nothing.
- `Mirror.kv({ scope })` scopes to a user or tenant. Another scope or version,
  or a malformed document, is removed. Store failures never throw; they, and a
  malformed document, are reported on `Diagnostics` (`foldkit-surface`) as
  `StoreUnread`, `StoreUnwritten` and `StoreMalformed`, and a cookie past
  `maxBytes` as `CookieTooLarge` (`MirrorDiagnostic`).

## Cookie mirror

`Mirror.cookie(App, { name, fields, attributes?, maxBytes? })` keeps the slice
in one cookie named `name`, its keys form-encoded in the value. The server
reads it for the first render, an answer to a form posted without scripts sets
it, and the browser writes `document.cookie` when the slice changes (at once
by default):

<!-- docs-check standalone
import { Option, Schema } from 'effect'
import { Bundle } from 'foldkit-bundle'
import { defineMessageUnion } from 'foldkit/message'
import { Mirror } from 'foldkit-mirror'
import { Surface } from 'foldkit-surface'
const Model = Schema.Struct({ cart: Schema.Array(Schema.String) })
type Model = typeof Model.Type
const Message = defineMessageUnion({})
const initial: Model = { cart: [] }
const App = Surface.application({ Model, Message, initial, update: (model: Model) => ({ model }) })
const Page = Bundle.parent({ Model, Message })
declare const request: Request
declare const reached: Model
-->

```ts
const Cart = Mirror.cookie(App, { name: 'cart', fields: [App.model.cart] })

// Server, before rendering: the request's cookie into the Model.
const opened = Mirror.bootstrap(initial, Cart.bootstrap(Cart.keysOf(request.headers.get('cookie'))))
// Server, answering a post: the Set-Cookie for the Model it reached.
const setCookie: Option.Option<string> = Cart.setCookie(reached, request)
// Browser: its Subscription writes the cookie.
const wiring = Page.assemble(Cart.wiring())
```

- `keysOf` reads only the mirror's own keys, and nothing from a cookie whose
  `name=value` is past `maxBytes` (4096). `bootstrap` decodes through the
  field Schemas, so a key that does not decode stays initial.
- A cookie is the visitor's to edit: decoding checks its shape, and what the
  app trusts (a price) it checks again on the server.
- Defaults: `Path=/`, `SameSite=Lax`, `Max-Age` 365 days, `Secure` on https
  (`secure: 'auto'`); behind a TLS-terminating proxy the server's request is
  http and `auto` drops `Secure`, so set `attributes: { secure: true }` in
  production there. A name, path or domain a header cannot carry, or
  `SameSite=None` without `secure: true`, throws at declaration. Never
  `HttpOnly`: the browser writes it.
- `setCookie` is `None`, and a browser write is skipped and reported as
  `CookieTooLarge`, when the slice encodes past `maxBytes`; a slice at its
  defaults clears the cookie (`Max-Age=0`).
- The wiring handles no Message and reads nothing at startup; the server's
  render holds the slice. A page with no server bootstraps
  `Cart.keysOf(document.cookie)` in `init`.

## Contract, Module, gotchas

- `mirror.contract` has kind `mirror`, so `Module.manifest` shows the field as
  `local` with the mirror beside it. `Module.validate` reports a KV mirror
  whose `MirrorRestored` is missing from the union.
- Each URL key belongs to one URL mirror per app. A second claim throws and
  names the first mirror. Always set `name`, or the entry key is derived.
- Without `MirrorRestored` in the union (spread or wrapped) and the restore,
  the KV value never returns.
- Don't mirror Sync or Remote state, or route path segments. Keys that differ
  from `route.query(schema)` coexist with it.
- A mirror installs top-level fields; it cannot run a transition. State a
  child owns (an editor's preview, a Builder's panel, which entry is open)
  goes through the owner's Messages from the application's own `UrlChanged`
  branch. The wired `update` hands `UrlChanged` to every URL mirror and then
  to that branch, so routing sees the slices the mirrors have already read.
- Kernel: `Mirror.make(App, store, config)` over any `MirrorStore`
  (`read`/`write`). Built-in stores are `MirrorStore.url`, `.kv`, and `.memory`.

## Known traps

Met in applications on this stack: what failed, and what to do instead.

- **A URL a Command writes comes back as a `UrlChanged`** for the address the
  Model already shows (Foldkit's `pushUrl` and `replaceUrl` dispatch it, and a
  URL mirror's write is one). A CMS cleared a new entry's pending state on that
  echo and showed "That entry does not exist." Make a `UrlChanged` for the
  shown address a no-op, pending work included.
- **`Schema.Option` does not survive storage.** Its encoded side is an
  `Option`, not JSON, so a stored draft with one failed to decode ("Expected
  Option"). A Model slice that is stored or sent uses `Schema.OptionFromNullOr`.
- **What the first frame shows comes from `bootstrap`, not a Subscription**,
  which starts after the first render; a value restored there draws a frame
  without it ([#262](https://github.com/doeixd/foldkit-plus/issues/262)).

## See also

- https://github.com/doeixd/foldkit-plus/blob/main/packages/mirror/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/docs/mirror.md
- https://github.com/doeixd/foldkit-plus/blob/main/docs/design/MIRROR.md
- https://github.com/doeixd/foldkit-plus/tree/main/examples/todo-app
