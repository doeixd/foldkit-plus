# Remote: server-owned data cached in the Model

Checked against `foldkit-remote` 0.29.0, `foldkit-remote-server` 0.26.0, `foldkit-remote-drizzle` 0.23.0 and `foldkit-plus` 0.25.0.

`foldkit-remote` keeps a **normalized, disposable cache of server-owned facts
inside the Foldkit Model**. Features declare which entity fields they need;
active Surfaces turn those needs into reads; results come back as ordinary
Messages reduced by one pure reducer. There is no hidden cache next to the app.

> A Remote Projection does not fetch. It declares requirements. I/O happens in
> Subscriptions/Commands, and results reduce back into the Model.

## When to use it

| State | Owner |
| --- | --- |
| Route, selection, form drafts, transient UI errors | app Model + `update` |
| Server-owned facts that can be refetched | `foldkit-remote` |
| A write the server decides, which must be sent even after a reload or offline | `foldkit-remote`: `Data.mutate(…, { durable: true })` + `outbox(Data, …)` |
| Client-authored edits that must survive offline/restart and converge | `foldkit-sync` (+ `foldkit-durable`) |
| Local state reflected in the URL or a preference store | app Model, observed by `foldkit-mirror` |

Remote recovery is "discard and refetch". A Remote mutation is an immediate
server request unless made `durable`, when the outbox stores it and sends it
later (Remote = send it later; Sync = converge). If edits must merge with other
devices' or build on their own unsent effects, it is not Remote. Also not for
local-only state or single-endpoint request caching.

Packages:
- `foldkit-remote` (client): entities, normalized store, `Remote.Model` + reducer, queries, optimistic overlays, live cursors, `RemoteClient`. `Remote` is an ES module namespace, not an object: a page keeps only the members it calls (one that never calls `Remote.http` or `Remote.resume` keeps no transport or resume code).
- `foldkit-remote-server`: interprets requirements against your Sources with field authorization and a live hub; not transport, auth, or a DB.
- `foldkit-remote-drizzle` (provisional): compiles selections and queries into Drizzle SELECTs; needs a `DrizzleDatabase` you provide.

## Mental model

```text
Entity.define + Entity.select  what a fact looks like / what a consumer needs
Data.get / live / query         pure Projection; requirements ride in Projection metadata
Data.subscriptions({...})       per active Surface: `<key>.read`, `<key>.live`, plus one `retain`
RemoteClient (Effect service)   read / query / mutate / live I/O
Remote Messages                 ReadStarted, ReadReceived, ConnectionMerged, MutationSucceeded, ...
Data.reduce(model, message)     the only way the cache changes
```

The read entry diffs requirements against the store and fetches only missing or
stale fields. An inactive Surface creates no work. `RemoteData` is a closed union
(`RemoteData.match` is exhaustive; `RemoteData.answered(data)` is whether it has an answer yet;
`RemoteData.held(data)` is the value it holds, an `Option`, kept through `Refreshing` and a failed refresh;
`RemoteData.all({ a, b })` joins reads into one `RemoteData` of the struct of values, the first state any entry is in
deciding it: `Failed`, `NotFound`, `Initial`, `Loading`, else `Refreshing` if any entry is, else `Ready`):

- `Initial`: absent, **nothing is fetching it** (often a wiring bug: not observed).
  `why(Data, model, projection, { surfaces })` says which: its first reason is
  `NotObserved` (no active Surface reads it), `NotFetching` (one does;
  Subscriptions not installed) or `CacheOnly` (the policy asks for nothing). See "Why a read is in its state" below.
- `Loading`: absent, a read or a list's query is in flight (`QueryStarted`).
- `Ready`: all selected fields present and decode.
- `Refreshing`: old value still visible while refetching.
- `Failed`: stored data does not decode against the Selection, the read or
  query behind it failed (keeping the old value as `previous`, if any), or the
  server settled a selected field without a value (`error._tag` `Unavailable`,
  naming the field; select without it, or `Data.refresh` asks again).
- `NotFound`: tombstone (server answered with nothing about the entity).

**Why a read is in its state.** `why(Data, model, read)`, from
`foldkit-remote/why` (development tools, an entry of their own so a page
that never explains a read keeps none of them), returns a `ReadWhy` (`state`,
`because`, `message`, `surfaces`), pure over the Model. `because` is every
fact about what the read reads, typed (`Why`, matched with `Why.match` or
`Why.guards`): `List`/`Fields` `Missing`, `Evicted` or `Stale` and `inFlight` (`via` is
the relation path to a row), `Invalidated` (why a stale list went stale: a write it could not
place, its live stream, a refresh), `HeldForHistory` (a list Back or Forward came back to, shown
as it was), `ListFailed`/`FieldsFailed` (nothing retries
them; `Data.refresh` does), `Unavailable`, `Undecodable`, `OverlayOnly`,
`Deleted`, `LiveReconnecting`/`LiveRefused`, `Pending`, and `Joined`/`Left`
with `terms` (`WhyTerm`: each `where` predicate `True`/`False`/`Null`/`Unknown`).
`by` is a `ShownBy` (`Write`, `Overlay`, `Live`). The deciding reason is first;
`message` says it.

<!-- docs-check
import { Option } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Entity, Order } from 'foldkit-entity'
import { Query, Remote } from 'foldkit-remote'
import { Surface } from 'foldkit-surface'
const Project = Entity.define('Project', Schema.Struct({ id: Schema.String, name: Schema.String }))
const All = Query.define('All', {}, () =>
  Query.from(Project).pipe(Query.orderBy(Order.asc(Project.fields.id))),
)
const Model = Schema.Struct({ remote: Remote.Model })
type Model = typeof Model.Type
const Message = defineMessageUnion({ ...Remote.messages })
type Message = typeof Message.Type
const App = Surface.application({ Model, Message })
const Data = Remote.make({ model: App.model.remote, entities: [Project], queries: [All] })
const list = Data.query(All, {}, { select: Entity.select(Project, { name: true }), first: 10 })
const Projects = App.surface('Projects', { model: () => ({ list }) })
const active = { projects: Surface.at(Projects, undefined) }
declare const model: Model
declare const start: Model
declare const history: ReadonlyArray<{ readonly message: Message; readonly model: Model }>
-->

```ts
import { Schema } from 'effect'
import { ReadWhy, timeline, why, Why } from 'foldkit-remote/why'

const said = why(Data, model, list, { surfaces: active })
const waiting = said.because.filter(Why.guards.Fields) // row, via, fields, held, inFlight
const json = Schema.encodeSync(ReadWhy)(said) // for a log or a devtools client
// each change of each read's tag across recorded (Message, Model) pairs
const steps = timeline(Data, start, history, { list }, { surfaces: active })
```

## Minimal client

```ts standalone
import { Option, Schema } from 'effect'
import { Bundle } from 'foldkit-bundle'
import { defineMessageUnion } from 'foldkit/message'
import * as Subscription from 'foldkit/subscription'
import type * as Update from 'foldkit/update'
import { Entity, Relation } from 'foldkit-entity'
import { Freshness, Remote, RemoteClient, RemoteData, type RemoteRpcClient } from 'foldkit-remote'
import { Surface } from 'foldkit-surface'

// Declare the domain with `foldkit-entity`. Only its entities have addressable
// `fields`, which relations, derived members, and query bodies point at.
const UserBase = Entity.define('User', Schema.Struct({ id: Schema.String, name: Schema.String }))
const ProjectBase = Entity.define('Project', Schema.Struct({ id: Schema.String, name: Schema.String }))
// A relation is stored as a ref, never a nested copy.
const { User, Project } = Entity.relate(
  { User: UserBase, Project: ProjectBase },
  { Project: { owner: Relation.one(UserBase) } },
)
const ProjectSummary = Entity.select(Project, {
  id: true,
  name: true,
  owner: Entity.select(User, { id: true, name: true }),
})

const Model = Schema.Struct({ projectId: Schema.Option(Schema.String), remote: Remote.Model })
type Model = typeof Model.Type
// Remote's Messages under one variant, the shape a Submodel gets.
const Message = defineMessageUnion({ GotRemoteMessage: { message: Remote.Message } })
type Message = typeof Message.Type

// Annotate update's return type: Data is bound to App, App is built from update.
function update(model: Model, message: Message): Update.Return<Model, Message, RemoteClient> {
  return Message.match(message, {
    GotRemoteMessage: ({ message }) => foldData(model, message),
  })
}

const App = Surface.application({ Model, Message, initial: { projectId: Option.none(), remote: Remote.initial }, update })

const Data = Remote.make({ model: App.model.remote, entities: [User, Project] })
const foldData = Remote.fold(Data, message => Message.GotRemoteMessage({ message }))
// `foldData(model, message)` reduces; `foldData.mutate` and `.subscriptions` yield
// the wrapper with the lift recorded. Shorter, for an update that only reduces:
// spread `...Remote.messages` and `if (Remote.reduces(message)) return { model: Data.reduce(model, message) }`.

const ProjectPage = App.surface('ProjectPage', {
  params: { projectId: Schema.String },
  model: ({ params }) => ({ project: Data.get(ProjectSummary, params.projectId) }), // no I/O
})

const label = (data: RemoteData<{ readonly name: string }>) =>
  RemoteData.match(data, {
    Initial: () => 'not requested', Loading: () => 'loading',
    Ready: p => p.name, Refreshing: p => `${p.name} (refreshing)`,
    Failed: e => `failed: ${e.message}`, NotFound: () => 'gone',
  })

// For a view, the three-way fold that keeps useful data on screen:
// Initial/Loading -> loading; Ready/Refreshing -> data; Failed carrying a
// previous value -> data (freshness `Stale`, with the error); only a Failed
// with nothing to show -> failed. `freshness` is a `Freshness` (exported):
// `Fresh | Refreshing | Stale`, the last carrying the error that left it behind,
// folded with the union's own exhaustive `Freshness.match`.
const drawn = (data: RemoteData<{ readonly name: string }>) =>
  RemoteData.render(data, {
    loading: () => 'skeleton', notFound: () => 'gone',
    failed: e => `error: ${e.message}`,
    data: (p, freshness) =>
      Freshness.match(freshness, {
        Fresh: () => p.name, Refreshing: () => `${p.name}…`, Stale: () => `${p.name} (offline)`,
      }),
  })

const subscriptions = Subscription.make<Model, Message, RemoteClient>()(() =>
  foldData.subscriptions({
    // No params (none) = Surface inactive = no reads.
    page: Surface.at(ProjectPage, m => Option.map(m.projectId, projectId => ({ projectId }))),
  }),
)

declare const rpcClient: RemoteRpcClient // what RpcClient.make(RemoteRpc) builds
const clientLayer = Remote.clientLayer(rpcClient) // provide RemoteClient to the runtime

// One list instead of the hand-wiring above, for a Message union that spreads
// Remote's Messages rather than wrapping them.
const Flat = defineMessageUnion({ ...Remote.messages })
// The active record: what each Surface reads, with params from the Model.
const actives = {
  page: Surface.at(ProjectPage, m => Option.map(m.projectId, projectId => ({ projectId }))),
}
const Page = Bundle.parent({ Model, Message: Flat })
const wiring = Page.assemble(Data.wiring(actives))
const wiredUpdate = wiring.update(model => ({ model }))
```

`Remote.Model` is a Submodel, not a second store. `Data` is the bound domain API.
Register every entity, query and mutation used through `Data` when creating
the domain. Unregistered descriptors are type errors. `wiring` is the one
list for this integration: routing, Subscriptions, and the contract derive from
it, and `RemoteClient` joins the assembly's services. One assembly holds at
most one Remote domain.

**Transports.** `RemoteClient` is a Layer; pick the one that reaches your server.
A transport failure becomes the call's Remote error, not a defect.

- Effect RPC: `Remote.clientLayer(rpcClient)` as above, with
  `Remote.rpcProtocolHttp(url)` as the protocol (Effect's
  `RpcClient.layerProtocolHttp` loses a 401's, 403's or 413's status, so a
  write so refused would be resent for good); on the server
  `RemoteRpc.toLayer(handlers)`, `bodyLimit(maxBytes)` in front.
- JSON over HTTP: `Remote.clientLayer(Remote.http('/remote', { headers }))`,
  answered by `RemoteServer.answer(handlers, body)`; `Remote.json(send)` for a
  worker or a server in the page (`send(request, signal, askedAs)`, stop on abort).
  Use `Remote.makeDomain` with the same `model`, `entities`, `queries` and
  `mutations` as `Remote.make` so the bundle can omit the Effect RPC group.
  For live changes use `httpWithLive` from `foldkit-remote/live` with the
  same domain. Use `Remote.make` for a bound `Data.rpc` or `Remote.define`
  for an unbound definition with `.rpc`.
- Every transport takes `Remote.clientLayer(client, { timeout, maxIdsPerEntity,
  maxBodyBytes, window })`. `timeout`: a call past it fails
  `RemoteUnreachable`; a read/list is retried like a failed read, a durable
  mutation resent by the outbox (same operation id). Per call: `Data.subscriptions(active, { timeout })`,
  `Data.mutate(…, { timeout })` (not with `durable`, which throws). A read or
  list nobody has waited on for a frame is interrupted and its `fetch`
  aborted; a restart asking for some of the same rows joins it. One plan is
  one batch, cut to `maxIdsPerEntity` (1000) and `maxBodyBytes` (1 MiB), the
  server's defaults; set them to the server's own limits.
- A MessagePort (a sandbox's worker): `port(open)` from `foldkit-remote/port`,
  `servePort(handlers, port)` from `foldkit-remote-server/port`. Live data,
  typed errors and interruption cross it.
- A Worker's fetch: `serveFetch({ server, resolvePrincipal, layer })` from
  `foldkit-remote-server/fetch` answers what `Remote.http` posts, and a live
  open with a `text/event-stream` (`httpWithLive` (`foldkit-remote/live`)), heartbeating every
  `liveHeartbeat` (15 s). `resolvePrincipal` is an Effect per request over
  what `layer(env)` provides; failing with `RemoteServer.unauthenticated(reason?)`
  answers 401. `revalidate: { every, key? }` asks again while a live stream is
  open and ends it on a refusal. Every answer is one principal's, so it says
  `cache-control: private, no-store` unless `headers` gives its own, or the
  read is public under `cache` (below). `maxBodyBytes`
  (1 MiB) refuses a larger body with a 413 `{ error, tooLarge: { limit } }`
  before decoding it; `bodyLimit(n)` (root export) is the same as HTTP
  middleware for an `RpcServer` route. A Worker request
  cannot wake another's stream, so a `LiveHub` fed from a second request
  reaches nobody: poll the durable store (D1) inside the subscriber's request
  (`pollLive`, below).
- A page render's reads in the same Worker: `pageReader({ ...remote,
  resolvePrincipal })(request, env)` is the request's `Layer<RemoteClient,
  RemoteUnauthenticated>` over `serveFetch`'s server and limits, with no HTTP.
  Provide it to the pre-read (`Data.satisfy`); it only reads. A page GET
  carries no CSRF header: with `foldkit-auth`, give it `AuthServer.host`'s
  `navigation`, typed by `NavigationRequest` so `serveFetch` (which takes a
  `ScriptedRequest` resolver) refuses it at compile time.
- Keeping public reads (#428): `serveFetch({ ..., cache: { store, visitor,
  check? } })`. Freshness is declared, publicness proved: an Entity says
  `Entity.annotate(EdgeCache.of({ maxAge: '60 seconds' }))`, a Query
  `Query.make(name, { Input, Result, cache: { maxAge } })` (or `Query.define`'s
  options). A read or query is public only when no Source on its way (its
  Entity's, each relation's, that of the rows a ref, a list or a count tells
  of, a query's own and its `select`'s) has
  `authorize`, `filter`, `visible` (guards, Drizzle `visible`, `memory`'s
  `readable`) or a `perViewer` member, and each declares a freshness. What a
  Source does not say is not kept: name what a `Derived.make` member reads in
  `through`, and what a bodiless `Query.make` reads in
  `RemoteServer.query(q, run, { tellsOf: [] })`. A body reading `Expr.viewer` is
  never kept. A public read is
  answered as `visitor` (refused if the server's `viewer` names a row for
  it), without `principal`, kept by its body's SHA-256 for the shortest
  `maxAge`, `cache-control: public, max-age=…`. A write answered there purges
  each row its answer names and every list of their entities; other writers
  purge nothing. `CacheStore.memory()` / `CacheStore.workers(caches.default)`
  / `CacheStore.kv(env.CACHE, { keep? })` (per-isolate purge index; KV writes
  an answer on its second ask, serves it for its `maxAge`, and fails open:
  a failed read is a miss, a refused write keeps nothing; `keep` serves a
  page past a shorter `maxAge` and makes it a `PageCacheStore`, which
  `foldkit-ssr`'s `cache` takes and `serveFetch` refuses at the type). `pageReader` with the same `cache` answers public
  reads as the visitor and notes each read in `PageReads` for
  `foldkit-ssr`'s page cache and prerender check (a private one named by its
  rows or query: `CachedRead.Private({ read: 'Price a' })`). Checker: `cache.check` reports
  `CachedReadDiffers`; `checkCache(config, requests, env)` rejects a
  difference between the visitor's and each asker's answer, or no public read.

## Common tasks

Register queries and mutations: `Remote.make({ model, entities, queries: [ProjectsByOwner], mutations: [RenameProject] })`.

```ts sketch
import { Mutation, Query, RemotePolicy } from 'foldkit-remote'

const ProjectsByOwner = Query.make('ProjectsByOwner', { Input: { ownerId: Schema.String }, Result: Project })
const RenameProject = Mutation.make('RenameProject', {
  Input: { id: Schema.String, name: Schema.String }, Output: { id: Schema.String },
})

// Query Projection: RemoteData<Page<Value>>; Loading while its page is in flight; Refreshing with the rows it can assemble while others' fields arrive; Ready once all are present.
const projects = Data.query(ProjectsByOwner, { ownerId: 'u1' }, { select: ProjectSummary, first: 25 })
// The select travels with the query: the server returns those fields with the page, so a fresh list lands Ready in one response.
// Data.meta(model, projects) is when what is shown was last received ({ updatedAt, stale, loading }), pure for "updated 5s ago".

// live(Data, …) from foldkit-remote/live: same as get, but also opens a live stream while the Surface is active.
// model: ({ params }) => ({ project: live(Data, ProjectSummary, params.projectId), projects })
// A list read live: liveQuery(Data, ProjectsByOwner, input, { select, first: 25 }) streams
// the rows that join, change or leave it (needs first; a live source that watches lists, pollLive).

// Policy for fields already cached (default RemotePolicy.cacheFirst), as the second argument:
// Data.subscriptions({ page: Surface.at(...) }, { policy: RemotePolicy.staleWhileRevalidate({ maxAge: 30_000 }), grace: '5 seconds' })
// A policy covers one call: use one call per policy and spread the records together.
// Data.wiring is one call: policies gives entries their own, by key, over policy (a key the record lacks is a type error):
// Data.wiring({ page, editor }, { policy: ageing, policies: { editor: RemotePolicy.networkOnly } })
// A list two entries read is held stale once left unless both policies age it.
// Its subscriptions are named by the record's keys: wiring.subscriptions['editor.read'], no `!`.
// Retention is the domain's: any call's `retain` entry roots the reads of every call.
// `now` defaults to Date.now read at each use (fake timers move it; pass `now` under TestClock).
// Entry dependencies are typed: ReadDependencies / LiveDependencies / RetentionRoots.
// A read that is not a Surface's, active while its function gives it:
// Data.active('ProjectDetail', m => Option.map(m.openId, id => Data.get(Selection, id)))
// Its projectionOf(model) is Option<Projection> of that read, typed by its value.
// Under staleWhileRevalidate the read entry sleeps (Effect clock) until the earliest held value
// or list ages out and emits RefreshStarted for it (`connections` names the lists): time reaches
// Remote only as a Message, and a Projection never reads the clock. The deadline is a dependency
// (`expires`), so a write moves it. A list's age is its last whole page (`Connection.receivedAt`);
// an aged list is asked for again whole and reads Refreshing with its rows meanwhile.
// A row's age is its oldest field's (`oldestAt`): writing one field never makes the others fresh.
// The read entry's RefreshStarted names only what it reads again though held (ReadDependencies'
// `refreshes` and `refreshing`), never what is missing or already stale: an answer queued
// before the mark would be made stale again, and two overlapping reads would loop (#399).
// A mutation's answer dates what it writes too: `MutationSucceeded.now`, Effect's Clock when the
// answer lands (drive TestClock). Data.mutate's `now` option is the write's time sent to the server.

// Cases of update's switch on Message (ClickedRename {id,name}, ClickedMore, ClickedRefresh,
// ClickedTryAgain, SignedOut), with Data registering ProjectsByOwner and RenameProject:
case 'ClickedRename': {
  const { model: started, command } = Data.mutate(model, RenameProject,
    { id: message.id, name: message.name },
    { optimistic: [Remote.patch(Project, message.id, { name: message.name })] })
  return { model: started, commands: [command] } // command yields MutationSucceeded/MutationFailed
}
case 'ClickedMore': // grows the read's window by a page; the read entry fetches the rest
  return { model: Option.getOrElse(Data.more(model, projects), () => model) }
// A query read shows at most its window (`first` from the start, `last` from the end),
// whatever else loaded the connection; a wider window fetches only the rows it lacks.
case 'ClickedRefresh':
  // Mark-only, no I/O: what each active Surface reads for this Model (params from the Model) reads
  // Refreshing, a NotFound is asked for again (still NotFound until answered), connections invalidated.
  return { model: Data.refresh(model, actives) }
case 'ClickedTryAgain': // only what failed; a failed read reads Loading, then Ready or Failed again
  return { model: Data.refresh(model, actives, { failed: true }) }
case 'SignedOut': {
  // Everything Remote knows, it knows for a principal. No I/O: values, tombstones, unavailable
  // fields, connections, live cursors, failures and in-flight reads go; every active read and
  // live entry restarts; a mutation in flight settles into nothing; request ids stay unique.
  return { model: Data.forget(model) }
}
```

- Optimistic patches are **layers** over the base store (recomputed base +
  pending layers), released on settle by `requestId`; settlement is idempotent.
  Answers settle in the order their requests started: an answer leaves a field,
  or a row's deletion, that a later-started request already settled. A repeated
  or late `MutationSucceeded`/`MutationFailed` returns the Model it was given.
  A field only a pending patch shows is still fetched, so a failure leaves the
  server's value. The live ledger keeps the 256 streams most recently heard from.
  Optimistic list edits: `optimistic: ({ tempId }) => [Remote.patch(Project, tempId, {...}), ConnectionChange.prepend(projects.ref, Remote.ref(Project, tempId))]`,
  where `projects` is the `Data.query(...)` Projection above. `Remote.patch`
  values are wire-shaped, except a relation, which is a ref
  (`owner: Remote.ref(User, 'u1')`), an array of refs for a `many`, or `null`
  where optional; a ref key typed by hand or a ref to another entity is
  refused, by the type and when the patch is made.
- An answer carries what the page shows of each row it names: `Data.mutate`
  sends what the active Surfaces read of each entity and every field its own
  layer shows (`shown`: a count moved on a page left behind), and, for a
  created or edited row, every supplied member its Entity foresees (`may`,
  for a page opened on the row while it is pending), and the server
  reads those fields after the write, as any read, beside the answer (`read`),
  written in the reduction that releases the layer. No option: a declared
  insert lands with the derived counts, `may` and relations the list reads. A
  handler names a row it changed that the server cannot see with an empty
  patch, `Remote.patch(Post, id, {})`. A declared write also reads each row its
  row points at (`one` relations, before and after, through the writer's
  `linked`) where the link can change a derived member of it (a count or
  exists over that relation, or a supplied member), so a like's answer carries
  its post's new count and not its user.
- A list a write moves comes back with its answer (one request): `Data.mutate`
  judges its prediction as the answer will be judged and sends, as `lists`,
  the first page of each active list it leaves to be fetched or short of its
  window; the server reads each after the write as a query (`authorize`,
  `filter`, `maxIdsPerEntity` across them, at most `MAX_ANSWER_LISTS`), and the
  answer's page replaces each list the answer moved in the reduction that
  releases the layer, so it reads `Ready` throughout. A write that predicts
  nothing, a cursor or `last` window, or a list the server leaves out is
  fetched again as before.
- A row that reads `Loading` for a frame after a mutation settles is a field
  the answer left out: the layer came off and the store lacks it, so it is
  fetched again. `Remote.make({ verifyPredictions: true })` (dev and tests)
  settles as usual and records a `PredictionMismatch` diagnostic whose `part`
  (`PredictionPart`) is a `Gap` (`{ requestId, mutation, entity, id, fields }`)
  for each field the request's optimistic patch wrote, or an active Surface
  reads of a row it patched or listed, that the answer left out and the store
  does not hold (name that row in the answer), or a `Value` (`{ …, field,
  shown, answered }`) for each field the patch showed that the answer carries
  another value of.
- `Query.define(name, Input, ({ input }) => body, options?)` declares a query by
  what it *means*: `Query.from(Task).pipe(Query.where(Expr.eq(Task.fields.ownerId,
  input.ownerId)), Query.orderBy(Order.asc(Task.fields.id)))`. Returns an ordinary
  descriptor (a `DefinedQuery`: `body` is always present and typed as built, so
  it passes to `evaluate` or `Query.show` unchecked) — same name, `Input`, `ref`,
  connection identity — carrying `body` besides, with the result a connection over the Entity the body reads, and the
  code that runs the body on the client, which a domain registering it
  installs (a page whose lists have no body keeps none of it). The body
  needs a **`foldkit-entity`** Entity (`Entity.define`), since that is what has
  addressable `fields`; this package's `Entity.make` has none to point at.
  `Query.make` stays for queries whose meaning lives on the server, and such a
  descriptor has no `body`; its list is refetched after any change to its
  Entity, so declare a body for any list the client should place a write in
  (a body can follow relations, so a follow feed is one). A filter a body
  cannot state goes in remote-drizzle's `where`, conjoined with the body; the
  body must then admit no row the client makes or moves that the `where`
  refuses, or that row shows in the list until it is read again. The body is built **once**: `input.x` is a
  placeholder, so never `input.x ? a : b`. `Input` must be fields or a plain
  `Schema.Struct` — a codec exposing no keys throws at declaration rather than
  handing the body an empty object.
- `foldkit-remote-drizzle`: a descriptor with a body needs only
  `query(descriptor, { entity: binding })` — the address column and the order come
  from the body through the binding. Every field the body reads, in a predicate or
  an ordering, is checked at registration — not on the first request. A body order
  that does not end on the id gets it appended, so keyset paging stays stable; a
  literal `orderBy` given here is left exactly as written. The compiled predicates are **conjoined** with the server's own
  `where` and the binding's `visible`, so a body never widens what a principal may
  see; an `orderBy` given there replaces the body's, since a connection pages on
  one order.
- `evaluate(body, input, rows, { operators?, context? })` (from `foldkit-entity`,
  re-exported by `foldkit-remote-server`) runs a query body over rows in memory —
  pure, the reference the compiled interpreters are checked against. It follows
  **SQL, not JavaScript**: `null = null` is unknown and matches nothing. It
  throws rather than guess when ordering by a column that is null in some row
  (SQLite sorts nulls first, Postgres last) or comparing values it has no order
  for. The **conformance suite** (`cases`, `rows`, `Subject`, from
  `foldkit-entity/conformance`) is what each operator means, as cases to run a
  new interpreter against; both shipped interpreters run it. Its cases are
  chosen to make interpreters disagree (case, nulls, `%`/`_` as literal text,
  empty search).
- `placeIn(remote.entities, connection, body, encodedInput, key, operators)` says where a row falls in
  a loaded list by the body's order: `Before { segment, edge }`, `End { segment }`,
  `Outside` (past a `Cursor` or in a gap), or `Unknown { reason }`. A list whose body is
  placeable (`Query.placement`) also reads its body's fields for it.
- `overlays(Data, model)` (`foldkit-remote/overlay`) is the ids `overlay` shows
  now, in drawing order, for a caller that reconciles overlays against its own
  state (`foldkit-sync/remote`).
- `overlay(Data, model, id, operations)` (`foldkit-remote/overlay`) shows
  optimistic operations with no request (a preview) until `lift(Data, model,
  id)`; same id replaces; both pure, from `update`.
  A preview of an unsaved entity that lacks a field its Selection reads is
  `Failed` (`_tag: 'Overlaid'`, naming the fields), not `Initial` forever.
- `Data.confirmed(projection)` is the same projection read over the
  server-derived store alone, with pending layers and connection overlays left
  off; it plans exactly what the projection plans. For a reader that must not
  believe a change until the server agrees — typically
  `Agent.when({ projection: Data.confirmed(...), predicate })`. A view wants the
  projection itself, which is already the visible read; there is no
  `Data.visible`.
- `Data.refresh(model, target, { failed? })` accepts the active record, one
  entry of it (`actives.page`, params from the Model), a Projection, a
  Surface **without params**, or a registered query's ref
  (`Everyone.ref({})`), which invalidates that list for every window and
  marks no row's fields. It only works if something observes what it
  marks (an active read entry). For unobserved data use `Data.prefetch` with
  `RemotePolicy.networkOnly`.

Server rendering with `foldkit-ssr` (in development): `Remote.resume(Data)` in
`SSR.plan({ parts })` sends what the plan's active Surfaces read, field by
field, with connection boundaries and live cursors, and nothing else of the
store; the browser plans no request for it. The part also vouches for
Remote's Subscription entries, so a plan with `start: 'idle' |
'on-interaction'` may defer its boot without naming them in `deferrable`. Use
it rather than a `Snapshot`, which is for a cache that survives a reload and
keeps no cursors.

A render that fetches nothing needs everything the page's active Surfaces
read, and one read can decide what another asks for (a page's Blocks once its
document is read). `Data.satisfy` takes the record `Data.wiring` takes and
prefetches, cache-first, pass after pass until nothing is missing, one read a
pass for every Surface (what one reveals waits for the next pass); past its
bound (8 passes, `{ passes }`) it fails with `RemoteUnsatisfied`, naming the
Surfaces still reading. A `Surface.each` family is one record entry: its
parent's requirements join its instances', and a still-reading instance is
named `Child[key]`:

```ts
const prefetched = await Effect.runPromise(
  Data.satisfy(App.initial, {
    page: Surface.at(ProjectPage, () => Option.some({ projectId: 'p1' })),
  }).pipe(Effect.provide(clientLayer)),
)
```

In a running app, preload a destination with `Data.preload(model, actives)`
from `update`: the Command reads what `actives` read in the Model you give it
(the live one with the target route) and yields one `Preloaded` Message with
the reads, reduced into the Model as it is when it lands. It never fails; a
failed read leaves the rest for the destination. Use it for hover prefetch,
not `prefetch`/`satisfy`, whose returned Model would overwrite what changed
meanwhile.

Prefetch (SSR, route/hover, tests) and persistence:

```ts
import { Effect, Option } from 'effect'
import { Remote, RemotePolicy } from 'foldkit-remote'
import { RemotePersistence } from 'foldkit-remote/persistence'

const ssr = Effect.gen(function* () {
  // Performs I/O explicitly; returns the Model with results reduced in.
  const loaded = yield* Data.prefetch(App.initial, ProjectPage.projection({ projectId: 'p1' }), {
    policy: RemotePolicy.networkOnly,
  })
  // A snapshot is the rows and the lists named, each with when it expires.
  // Connections are session state unless named, so this keeps the rows alone.
  const text = RemotePersistence.dehydrate(RemotePersistence.snapshotOf(loaded.remote), {
    scope: 'user-1',
  }) // string
  // client side:
  const restored = Option.getOrElse(
    RemotePersistence.hydrate(text, { scope: 'user-1' }), // none when refused
    () => RemotePersistence.emptySnapshot,
  )
  return Data.reduce(
    App.initial,
    RemotePersistence.hydrated(restored, { merge: 'preserve-existing' }), // or 'replace'
  )
}).pipe(Effect.provide(clientLayer))
```

To keep the cache across reloads, assemble `persistence(Data, …)` beside
`Data.wiring`. It restores under a key and saves once the cache has been
unchanged for `debounce` (250 ms), and needs a
`KeyValueStore` (for example `BrowserKeyValueStore.layerLocalStorage`):

<!-- docs-check
declare const actorOf: (model: Model) => string
declare const inbox: Parameters<typeof Data.subscriptions>[0]
declare const account: Parameters<typeof Data.subscriptions>[0]
-->

```ts
import { persistence } from 'foldkit-remote/persistence'

// actorOf(model): who is signed in, as the application's Model says
const cache = persistence(Data, {
  key: model => `remote-cache:${actorOf(model)}`,
  scope: actorOf,
  // optional: `connections: [ref.identity]`, `maxAge` (ms, default a day),
  // `maxBytes`, `debounce`, or `snapshot: (remote, { maxAge }) => ...`
})

// What a call reads is saved for its own `maxAge`, or not at all:
Data.subscriptions(inbox, { persist: { maxAge: 7 * 86_400_000 } })
Data.subscriptions(account, { persist: false })
```

A saved row or list expires `maxAge` after it was **fetched**; a restore keeps
that time, so reading it back does not make it younger. What has expired is
dropped when the snapshot is written and again when it is read (`save` and
`restore` read Effect's `Clock`; `dehydrate`/`hydrate` take `now`). Past
`maxBytes`, the batches read least recently go first, in retention's own
order (`recent`: the Surfaces on screen, then those left, newest first, then
what no read reaches); a row a kept batch reaches stays, and lasts as long as
the kept list naming it. Where two calls that name `persist` read one row,
`false` wins, else the longer age.

Start `init` from `cache.restore(model)`, resolved as the runtime's
`flags` (`Flags: Model, flags: cache.restore(initial), initial: (model:
Model) => ({ model })`), so a reload draws the stored rows in its first frame
instead of `Loading`; the wiring then restores only a key the Model is not
restored from. The restore hydrates with `preserve-existing`, and records the
key it came from in `model.remote.restoredFrom`. Saving waits until that key is
restored, so startup never writes the empty store over the snapshot. Since a
restore keeps what memory holds, a change of principal must be `Data.forget`
in the same `update`, or one person's rows are saved under the next one's key.
`forget` keeps `restoredFrom`, so an unchanged key is never restored again: the
emptied cache is saved over it.

`RemotePersistence.save(snapshot, { key, scope, maxBytes })` /
`restore({ key, scope, maxBytes })` use Effect's `KeyValueStore`. Wrong
version/scope (a version-5 snapshot, from before ages, included), oversized, or
malformed snapshots yield `Option.none()` from `hydrate` (`restore` yields
`RemotePersistence.emptySnapshot` and removes the key). A `dehydrate` that
cannot fit even after evicting (or has no `recency` to evict by) returns
`undefined`, and such a `save` removes the key instead of writing.

**A connection can be declared to survive a reload**:
`snapshotOf(model.remote, { connections: [ref.identity] })` (or
`persistence(Data, { …, connections })`). Nothing survives that is
not named — the default is the disposable, server-derived cache Remote always
had. A declared one keeps its **edges only**: the snapshot has nowhere to put a
cursor, because a cursor names server state that may be gone. It comes back with
`Unknown` boundaries and stale, so the rows show at once and the connection is
refetched — and it claims completeness in neither direction, since `Unknown` is
not `Terminal`. Optimistic layers, live cursors, gaps and the mutation ledger
are still session state and are never in a snapshot.

**Entities declared with `foldkit-entity`.** `Remote.make` registers them and
`Data.get` / `live(Data, …)` / a query's `select` take their Selections as they are;
nothing downstream changes. Relations become ref fields, derived members become
fields the server supplies, and the Entity needs an `id` field. `Entity.from` /
`Selection.from` give the compiled descriptor and Selection when a handler
needs `patch` or `ref`. `Entity.page(selection, window)` in an Entity Selection
compiles to `Selection.connection`. A page of a whole list is read under an alias
(`comments@first=10` in a requirement's `fields`, `windows`, and `relations`), so the
list and a page of it can be read at once; `RemoteServer` resolves it, so upgrade
both packages together. The server refuses a request that pages one relation more than
four ways, and a field's own name may not contain `@`. A variant Entity's Selection
with `_tag` reads each stored row as its case (its union). `Entity.make` + `Entity.ref`
still works alongside.

```ts
// User and Project as the minimal client relates them, and its Data.
const ProjectCard = Entity.select(Project, {
  name: true,
  owner: Entity.select(User, { name: true }),
})
const card = Data.get(ProjectCard, 'p1') // Projection<Model, RemoteData<{ name; owner: { name } }>>
```

**Deleting.** A server mutation returns `deleted: [{ entity, id }]` in its
outcome. The client tombstones them: `NotFound`, and gone from every connection
and relation, so the server names no list. To show it before the answer, put
`Remote.tombstone(Post, id)` in `optimistic` (a `Write.delete` mutation does
it for you): a pending tombstone hides the row the same way, no
`ConnectionChange.remove` per list, and a failure brings it back.

**Lists after a mutation.** Each answered patch's new values (a field equal to
what the client held does not count) are judged against every loaded
list over its Entity by the list's query body (`Query.dependencies`'
`predicate`/`order`, `belongsEncoded`): a list stands when the body proves its
rows and order unchanged. Otherwise a placeable list (`Query.placement`) has
the change placed in its pages with no request: a row that stops matching
leaves, one that joins (by its filter, new to the client, or from past a
`Cursor`) or moves goes where the body's order puts it among the
loaded rows, or out of them when it sorts past a `Cursor` (a row that was
itself the edge beside that `Cursor` cannot be told, and invalidates; so does one that
ties with it by a date or a number that is not an `Int`, which the server may hold more of). What
cannot be placed is invalidated, restarting any read of it in flight, so its read entry
refetches it. A body's primitive operators run on the client by
`Remote.make({ operators })` (`Operators.kernel` by default; a domain bound by hand
takes it as `Remote.at(definition, store, { operators })`), which also predicts a
pending computed assignment; one the table lacks is the server's to judge. The
domain carries only the table it was given (`Data.operators`, an `Option`): what
judges a body takes the kernel's for none, so a page that only reads keeps no
expression code. A pending custom-operation `combine` write is replayed over a newer value, rather than its field read again, only when `Remote.make({ replay: { foreign, rewritePolicy } })` holds the operation's implementations and a policy applying its claims. `Remote.make({ verifyPredictions: true })` (dev and tests) also
fetches each list it placed an answer, a read or a live patch in, and keeps
any disagreement with the server's first page as a `PredictionMismatch`
diagnostic whose `part` is a `Placement`: an order it does not share, or a row placing
took out that it still lists (`remote.placed` holds `{ order, dropped }` until
the page arrives). A pending edit (an `optimistic` patch, a
`overlay`) shows its row placed in what a read shows until it settles,
and a read or a live `EntityPatched` places a held row in the pages; neither
brings a row into a list or fetches. A row an insert overlay or a live
`ConnectionInsert` shows is drawn where the body's order puts it, in a list
the client can place; `Data.visibleItems(remote, connection)` gives the edges
as reads draw them. A body that reads through a path (or a path from the viewer) is
judged over every row the path reaches, and judged again when one of those changes,
by a pending write as well (a follow brings the followed account's held posts into a
feed over `Expr.exists`), and fetched once answered unless the answer carries its page;
a row whose path reaches what the store lacks cannot be told. An exists is true where a
held row points here and passes its filter, and false only where a list held whole (both
ends, not stale) whose body only fixes fields the exists' filter fixes to the same values
holds every row it may count, each with the link held: with the viewer's whole `Following`
loaded, an unfollow takes the posts out at once; without it, it waits for the page. A
change through other rows that moves a row of the list by its order moves it too. A `Query.make` list (no body) is
invalidated by any change to its Entity, and a list whose body declares no
order (the server's `orderBy` decides it) by any change to a row it holds. `Data.refresh` remains for effects the answer does not name.

**Which lists a declared write can reach, before it is sent.** `reaches(write, query)` (a `Write` or a
`Mutation.write`, and a query descriptor) compares `Write.writes` with what the body reads (`fields`, and `reaches`:
a path, an exists with its `where`, a path from the viewer) by owner identity, and answers a `Reach`: `Reads`,
`Unaffected`, or `Unknown({ why: 'NoBody' | 'Handler' })` for a `Query.make` query or a `Mutation.make` handler.
A mutation that is no `Write` may carry a `footprint` (`{ entity, footprint }`, which `Imported.mutation` of
`foldkit-remote-domain/imported` sets): a `Declared` one is read as an in-place update of those fields only (a command that creates or deletes rows, or changes relations, must declare `Footprint.unknown`, or `reachedBy` under-reports), an `Unknown` one as a handler.
Never `Unaffected` where the declarations are silent; `explain`'s `reachedBy` lists the registered mutations that `Reads` a list.

**Declared writes.** `Mutation.update('Rename', Product, { set: { name: Schema.String } })`
(or `Mutation.insert`, with a client-minted id, or `Mutation.delete`) declares one in a call: its
input is the Entity's `id` beside the fields `set` names by key (a key that is no field, the id, or a
value the field does not store is a type error there), and `when`, `from`, `becomes`, `expect`,
`increment`, `decrement` and `compute` are the write's. An update's `input: { amount: Schema.Number }`
holds keys about the operation alone (each `Entity.unmapped`), which `increment`, `decrement`,
`compute` and `when` (`({ row, input }) => Expr.lte(input.amount, row.balance)`) read; a key in
both `set` and `input`, or the id there, is refused at the key and where declared. It is the same
value as the long form `Mutation.write(name, Write.update(Entity.input(Product, input, mapping),
{ id: 'id' }))`, which a write needs when an input key is named otherwise than its field or points a
relation (`Relation.input`); `Entity.input` alone is what a `Form` takes. Either is a
mutation whose effect is data: `Data.mutate` derives its optimistic patch
(`Write.bind`), and `options.keys` narrows it to the input keys an author
changed and sends them with the request. A write may ask of its row (`when`, `expect`)
and compute where it commits (`increment`, `decrement`, bound as the amount negated, and
`compute`); Remote shows an increment as an
amount added to whatever the store holds when it is read, and a computed field worked
out by `Remote.make`'s `operators` over the row as read, so a live update meanwhile is
added to or computed from, not hidden; without the operator it shows the stored value.
A `Derived.count` a registered Entity declares over the written Entity's relation
(`Post.likeCount` over `Like.post`) moves too: an insert adds one where it points, a
delete of a row the client holds takes one away where it pointed, a relink does both,
and only on a row whose count the client holds. A `Derived.exists` (`Post.liked`,
the id of the viewer's Like, or none) is predicted for `Remote.make({ viewer: model =>
Option.some(Remote.ref(User, model.me)) })`: an insert pointing at a post and at the
viewer shows its id there, and a delete or relink takes it from the post showing it,
which also tells the count where a Like the client never read pointed. A delete also
removes every held row declared to go with it (`Relation.one(Post, { onDelete: 'cascade' })`,
transitively: a reply's replies, the likes of each), from every list, and moves the counts
and exists over each; a row the client does not hold is the answer's to name. A held row
it takes whose own `may` refuses `Delete` (unless the relation says `authorizedBy: 'parent'`)
refuses the delete where it is made, as the server would. A delete of a row a relation
declared `onDelete: 'restrict'` points at is shown pending, and the server refuses it as
`Refusal.referenced` (a 409), so the row comes back. A held row whose link the delete clears
(`onDelete: 'setNull'`) is shown pointing nowhere while it is pending, and one whose `may`
refuses that unlink (unless the relation says `authorizedBy: 'parent'`) refuses the delete
where it is made. The store is
one viewer's, so a change of viewer is `Data.forget`. A write of an Entity with
`Entity.sets` shows what the server will set: the viewer, and as the time
`Data.mutate(model, M, input, { now })`, the time the reader acted (an update those set
`on: 'write'`); a new row's counts
read 0 and its exists none, a supplied member with a `predict` (Guard's `may`) reads
what that foresees over the row the write leaves, and it joins each loaded list whose body admits it, where
the order puts it (a list without a body is the server's to order). `update` reads no
clock, so read it at the action with `Remote.now(now => Message.Clocked({ ..., now }))`
and start the write from that Message; without `now` the time is not predicted. The
server fills them from `RemoteServer.make({ viewer })`, required when a write
sets the viewer, and the sent `now` when it lies within `clockSkew` (default 60
seconds, `0` never) of its Effect clock, else its own clock, reporting `ClockSkewed`.
`Data.retry` sends the same `now`. `Data.mutate` also sends an operation id, kept across a retry with the
same `requestId`, which a ledgered writer answers from its record. Declaring them, and
invariants: [entity.md](entity.md).

`Data.can(model, M, partialInput)` reads what the Model holds and answers a metakit `Verdict` (`Verdict.match` from `@doeixd/metakit`): `True`;
`False` whose witness is the `CanRefusal` (`Forbidden { reason }`, `Unmet`, `Invalid { entity, rule, message, path }`,
the server's order); or `Unknown` (row, field, `may` member or input key missing; an
increment or computed field not worked out), its reasons joined by `; `. A hint: `Data.mutate` still asks the server.
Throws for a mutation not declared with `Mutation.write`. `Can.toWire` and `Can.fromWire` convert to and from
the JSON shape `CanWire` (`Yes`, `No { refusal }`, `Undecided { reasons }`).
`Data.capability(M, toInput)` gives a `foldkit-agent` variant `{ authorize, applies }` from it
(`Forbidden` refuses in `authorize` with its words, `Unmet` and `Invalid` in `applies`, `Unknown`
allows), and `Data.available(M, model => Option<partialInput>)` an `available` (false with no row
named or on `False`). Judged as the Model's viewer, so compose `authorize` with the agent's principal
check, and `available` (asked at discovery, before `authorize`) shows any caller the viewer's answer;
plain functions, so Remote needs no agent package.

`Input`, `Output`, `Refusal` and a query's `Input` cross as JSON by one codec made at the declaration, so `Schema.Date`,
`Schema.BigInt`, `Schema.Void`, `Option`, classes, Maps and Sets work; an optional key holding `undefined` is left out.
`Schema.Unknown` there throws at the declaration (use `Schema.Json`), as does a required key that may be `undefined` or
`null`. A row's `Date`, bigint, bytes or `NaN` crosses as `{ "~remote": kind, v }`, which Remote's client reads back;
an Entity field that stores a class instance (`Schema.URL`) is refused by `Remote.make` (use `Schema.URLFromString`).

**Refusals.** `Mutation.make(name, { Input, Output, Refusal })` declares what
the server may refuse with (`Refusal.field(key, reason)`, `Refusal.conflict`,
or any codec); a `Mutation.write` whose write has a `when` may also be refused
as `Refusal.unmet`, and only then does its `Refusal` type include it; one over `Write.insert` is
refused as `Refusal.taken` (`{ entity, id }`, nothing of the row) when its id is a row's, and never
as `Refusal.conflict`; every `Mutation.write` may be refused as
`Refusal.invalid` (`{ entity: Option<string>, rule: Option<string>, message, path }`), when the row it would leave breaks an invariant (the server names the rule and path only where every field the rule reads was in the caller's input or is shown to them on every row; otherwise `The row would be invalid`, no rule, no path), and `Refusal.isInvalidBy(refusal, invariant)` matches it, by Entity and id (ids are unique only within an Entity), against the value `Entity.invariant` returned once attached; a Source fails with `RemoteServer.refuse(mutation, value)`, and
`Data.refusal(model, requestId, mutation)` reads it decoded, as an `Option`.
Its counterpart `Data.output(model, requestId, mutation)` reads what a write that
applied answered, by the mutation's `Output`: none while pending, refused, unknown,
another mutation's, or `Schema.Void`. The first answer stands; it is never encoded
with the Model. One the `Output` does not read leaves the write applied and records
`OutputUnreadable`.
A declared write (given no `optimistic` of its own) whose row the client can tell breaks an invariant (judged over
the store's row with the write's values over it) is refused by `Data.mutate`
itself: nothing shown or sent, and `MutationFailed` with that same
`Refusal.invalid`; an invariant over a field the client lacks refuses nothing.
Before that, a held supplied member with `forbids` (Guard's `may`: `Update`,
`Delete`, a written member's or a relinked relation's rule reading `false`)
refuses it the same way with `_tag: 'Forbidden'` and the `explain` as
`reason`; a `may` not held refuses nothing.
`RemoteServer.forbid(reason?)` refuses who is asking, for any mutation: a 403
over JSON, and `Data.mutation` is `Failed` with `error._tag === 'Forbidden'` and
`error.reason` when given. A visitor is refused with
`RemoteServer.unauthenticated(reason?)` (a 401) instead: `RemoteServer.write`
does for a write whose Entity sets a member from who asks, `GuardServer` for
every write it refuses one, so a client tells a session that ended from a
person refused. `Remote.http` reads a 403 that is not Remote's
answer (middleware) as `Forbidden` too. A 401 (`RemoteServer.unauthenticated`,
or middleware) fails every call kind, reads and live streams included, with
`_tag: 'Unauthenticated'` and `reason` when given: the session is gone; read it
with `RemoteData.denied(error)` (`Option<Denied>`: `Unauthenticated` or `Forbidden`, read with `Denied.match`; not a mutation's `refusal`). Remote
treats it as any failure (a live stream restarts with backoff, refused each
time). The application signs in again and `forget`s.

**One client, several principals.** Import `AskedAs` from `foldkit-remote`.
On a shared client, pipe each request through
`Effect.provideService(AskedAs, Option.some(sessionId))`. Remote batches
compatible reads and joins identical in-flight reads or queries only
within the same `AskedAs` value. Use that value in the `Remote.http`
callback [`headers(askedAs)`](https://github.com/doeixd/foldkit-plus/blob/main/packages/remote/README.md#the-transport-seam)
to choose the session header. Requests without a key share `Option.none()`,
so omit the session header for those. If the transport reads the user from
a global, build a client per principal.

A read, a query or a mutation nothing answered (the
request not sent, an RPC transport failure, or a response that is no Remote answer: not JSON, JSON that is not `{ result }`
or `{ error }`, or a 408, 429, 502, 503 or 504) fails with `_tag:
'Unreachable'` (`RemoteUnreachable`), which `RemoteClient`'s types name: a mutation may or may not have run;
`RemoteData.isUnreachable(error)` asks it without comparing tags. A failure on the server's own side (a Source's `RemoteServerError`, a throw, a defect) reads `Internal error` and carries an `incident`, the id the server reported the cause under: `RemoteData.incident(error)` is `Option<string>`, some for such a failure only. On the server, `RemoteServer.tell(message)` fails a Source with words for the reader, sent as written; any other `new RemoteServerError({ message, cause })` is reported as a `ServerDefect` (with `incident` and `during`) and never sent.

**Outcomes in the Model.** `Data.mutation(model, requestId)` is `Pending`,
`Applied`, `Failed` (with its `error`), or `Unknown`, for the id `Data.mutate`
returned. A failed write releases its optimistic layer but stays in the ledger
with its mutation and input: `Data.failedWrites(model)` (or `(model, CreatePost)`,
typed by it) lists `{ requestId, mutation, input, error, refusal }`, oldest
first, so a view can say "your post did not send" and give `input.text` back
without an app-kept list. `Data.retry(model, requestId)` is
`Option<MutationStarted>`: the same input, request id and operation, its
optimistic change shown again. `Data.dismiss(model, requestId)` forgets it.
Nothing drops one on a timer. To act on a failure in `update`, wire
`Data.wiring(actives, { shared: ['MutationFailed'] })`: the own update then
receives `MutationFailed` after Remote reduced it, and its match must answer it;
without that, each failure is a `WriteUnheard` diagnostic.

**Durable writes: the outbox.** `Data.mutate(model, M, input, { durable: true,
now })` queues the write instead of sending it: its layer shows, its request id
is its operation id (`<session>-<n>`), and its Command answers `MutationQueued`.
Assemble `outbox(Data, { key, scope, retry? })` from `foldkit-remote/outbox`
beside `Data.wiring` (it needs a `KeyValueStore` and `RemoteClient`), and start
`init` from its `restore(model)` as the runtime's `flags`, which mints the session (a
durable `mutate` before it throws) and shows what a reload left. A page a
server rendered (`SSR.hydrate`) runs no `init` and must first draw the served
page: pass `prepare: durable.session` to `SSR.hydrate`, which mints the
session and reads nothing; the outbox's `outbox.restore` Subscription reads
the queue after the first frame, keeping any write made before it. The outbox
stores a write before sending it, sends the oldest one at a time under a Web
Lock (one tab sends), sends again with the same operation id and `now` after a
reload or an `Unreachable` failure (backoff 1 s doubling to 30 s, and on
`online`; `OutboxDelayed` per attempt), and settles a refusal as `Failed`
(`failedWrites`, `retry` queues again, `dismiss` removes it from the store).
A send answered `Unauthenticated` is not settled: the write stays queued as
`WaitingForSignIn` (layer shown, `Pending`, not dismissable) and every write
after it waits behind it, in order, across reloads, until `update` reports a
sign-in with `Data.signedIn(model)`, after moving `scope` to whoever signed in;
only that scope's queue is sent, so another person's never is. `Forbidden`
stays final. Every answer (read, list, mutation) carries `principal`, the
server `viewer`'s key or `null` for a visitor (absent without a `viewer`); a
durable write is stamped with the last one heard when queued (`Data.forget`
forgets it; a retry keeps its stamp) and sent with it as `MutationRequest.principal`.
`RemoteServer.handlers` refuses one naming someone else before its Source runs,
a ledger replay included: `RemotePrincipalChanged` (`_tag: 'PrincipalChanged'`,
a 409 `{ error, principalChanged }` over JSON), or `Unauthenticated` for a
visitor, and the outbox keeps it `WaitingForSignIn` with that error. A
visitor's write sends `principal: null`, run only for a visitor (refused
`PrincipalChanged` to anyone signed in). A queue's owner is the first person
signed in heard under its scope, saved with it: a write made while the page
heard a visitor is the owner's when someone owns it, and a reloaded page
stamps its writes with it before its first answer; an answer to a request sent before
`Data.forget` (each Message carries the `generation` it was sent under) is
not heard. An answer naming someone other than whom the queue's writes were
made for, under the same scope, holds them unsent (`outboxStatus`:
`WaitingForSignIn` with `PrincipalChanged`) and says `OutboxHeld { requestIds,
scope }` once per page. A visitor's waiting writes in the queue the page held
before (never one someone signed in owns) move, once an answer names who signed in, into the queue it holds now,
stamped as them; under the same scope they, and writes queued before any
answer said who, are stamped in place before any is sent. The moving tab says
`OutboxMoved { requestIds, from, to }` once (share both Messages from
`Data.wiring` to hear them in `update`).
Other tabs read the store over a `BroadcastChannel` and show each other's
writes. `outboxStatus(Data, model)`, from the same entry, is `{ waiting, failed,
waitingForSignIn, items }`, each item's `state` `Waiting { attempt, error }`,
`Failed { error }`, `WaitingForSignIn { error }` or `Unreadable { reason }` (a stored write this version's Mutations cannot read: kept, never
sent, `OutboxUnreadable`, dismissable). A store that cannot be written reports
`OutboxUnsaved` and still sends. A page sends only the queue it read for the
current `key` and `scope` (one per principal): after a change of principal it
sends nothing of the last one's, and never writes over another scope's waiting
writes (`OutboxUnsaved`). A durable Mutation needs a ledgered writer,
so a second send is answered from its record. Past `clockSkew`, the server
writes its own time. `Trace.run(Data, { …, outbox })` runs the outbox as one
tab, so a traced durable write is sent.

**What is being saved: `writing`.** `writing(Data, model, filter?)`, from
`foldkit-remote`'s root (a function, not a method of `Data`, so a page that
never calls it keeps none of it), is one derived read of the ledger and the
outbox, right after a reload and in a second tab: `Writing.None`, `Sending`,
`Unanswered`, `WaitingForSignIn`, `Unreadable` or `Failed`, matched with
`Writing.match`. The worst state of the matching writes wins (`Failed`, then `Unreadable`,
`WaitingForSignIn`, `Unanswered`, `Sending`), and `requestIds` lists the writes in it (request
ids: a durable write's operation id is its request id). `Sending` is every
write's first state, so a "waiting to send" line reads `Unanswered` (a durable
write sent with no answer; its `error` is the last send's), never `Sending`.
The filter is `{ mutation }`, the Mutation itself (a string is a type error;
one the domain does not register throws), and `{ row }`, an `EntityRef`
(`Remote.ref(Item, id)`): the writes whose pending layer patches or deletes
that row, so a refused write is in no row. Built from `outboxStatus`'s own
reading, which stays the list of durable writes. Do not keep a "saving" flag
in the Model: it is wrong after a reload and in a second tab.

**Diagnostics.** `remote.diagnostics` (`Data.inspect(model).diagnostics`) holds,
typed and oldest first (the newest 256), what Remote met and kept going past:
`PredictionMismatch`, `WriteUnheard`, `LiveRefused`, `OutboxUnreadable` and
`OutboxUnsaved`, each with `source`, `level` and `message` (`ReadUnmade` is only reported: `Remote.resume`'s capture finds a field or list the page's Surfaces read that no `Data.satisfy` read made). The reducer only records; the wiring's route and `Remote.fold`
report each new one through the `Diagnostics.Reporter` in the Effect context
(`foldkit-surface`'s, re-exported by `foldkit-remote`), by default Effect's log
(an `error` diagnostic with `console.error`, a `warning` with `console.log`),
then answer `CompletedReportDiagnostics`, a no-op. Replace it with
`Layer.succeed(Diagnostics.Reporter, report)` in the runtime's resources; collect
in a test with `Diagnostics.collect()` (`{ report, reported }`), or assert
`Data.inspect(model).diagnostics` is `[]`. A hand-written `Data.reduce` path
records but reports nothing.

A read the server answers with nothing about an id it was asked for
makes that entity `NotFound`; it is refetched only by `Data.refresh` or brought
back by a later write. A field the server answers without, and names in the
result's `settled` (withheld by `authorize`, or absent from the Source's
record), is recorded **unavailable**: not planned again, forgotten by
`Data.refresh`, cleared by a write of the field; the entity's other fields stay.
The server settles without reading the Source when every field is withheld, so
a hidden id and an absent one answer alike. The unexpanded target of a returned ref is asked for by id next, and
only then can it become `NotFound`.

Debugging: `Data.plan(model, projection)` shows what is missing;
`Data.inspect(model)` is a serializable cache summary, whose `loading` lists
the reads in flight (`entity\0id\0field` marks) beside `mutations.pending` for
the writes — both read from the Model, never from the fibers doing the work.

`filtered(Data, model, over, by, input)` from `foldkit-remote/filter` filters a **loaded list** by a query
body without asking the server, returning `Matched<Value>` — `items` decoded
through the list's own Selection, plus `complete`. It filters a list rather than
running a query on purpose: "which rows match" would need predicate containment,
which is deliberately not built, while "which rows *of this list* match" is
decidable. `complete` requires every edge judged, every match showable, and the
list terminal at both ends — so empty-and-complete and empty-and-partial stay
different answers; an input every interpreter refuses (text holding NUL) is
empty and incomplete, never a throw. It creates no connection, so nothing new is retained or
fetched.

A total, count, minimum or every/any over those same rows, kept from the rows
that change: `aggregated` (see "A kept aggregate over a loaded list" at the end).

Remote reads (`Data.get`, `Data.query`, live reads, `Data.confirmed`) declare
the store's field as their `dependencies`, so `Projection.derive` and
`SlotView.region` over them skip while that field is the same object; a domain
on a raw optic declares none and is read every time. A read entry for a bare
Surface or `Remote.observe` reuses its plan without building the Surface's
projection while the store is unchanged.

Local execution is not a second authority: `matching` and `filtered` conclude
from held facts (this row matches) and never claim the whole dataset (the list
is these rows) unless the connection is terminal at both ends (`complete`).

`matching` and `belongsEncoded` (both exported by `foldkit-remote`) are the two entry points, and the
asymmetry is deliberate: `matching` takes the input **decoded** (an application
writes it that way), `belongsEncoded` takes it **encoded** (its caller holds a
connection identity, which carries the encoded input).

`matching(store, descriptor, input, { among?, operators?, context? })` runs a query body, its primitive operators by `operators` (the kernel's when not given; `Remote.make`'s on a domain's own paths) and its `Expr.viewer`/`Expr.now` by `context`, over
the rows the store already holds, returning `{ matched, skipped }` — keys that
satisfy it in the body's order, and keys held but missing a field the body reads
or holding a value no interpreter answers for, such as text with a NUL (neither a
match nor a non-match; naming them keeps "could not tell" from becoming "no").
Each row is judged alone, so one such row never voids the others. A body over
a path or a path from the viewer is judged over the whole store (`Judge`): a row
whose path reaches what the store lacks is skipped. It uses the same reference interpreter the server is checked
against, takes the input **decoded** and encodes it itself (a decoded value
produces an empty answer that no error catches), and answers *which of the rows
I hold match* — never *which rows match*. It applies no `visible` rule and is
not an access decision.

A connection's identity is its query plus its **input**, so an input that changes
per keystroke mints a connection and a request per keystroke. Remote has no
debounce and should not — it is a faithful function of the Model. Debounce
between the input Message and the Model field the query reads, with
`debounce` from `foldkit-primitives/time` placed as a Bundle: its `latest` is
what the box draws, its settled `OutMessage` moves the field the query reads.
Two fields, on purpose. `examples/entity` does this.

A page carrying more edges than its window asked for (`first ?? last`) is
refused: it becomes `QueryFailed` with a protocol error and none of its edges
reach the store, leaving an already-loaded connection untouched. A window with
neither bounds nothing.

A failed read is kept on the Model: `QueryFailed` (including an overrun) per
connection, `ReadFailed` per field. The read reads `Failed`, with the old value
as `previous` if there was one (`render` draws that as data with `Stale`
freshness). A list fails when a row's field failed, and a read through a
relation fails when the target's did. It is **not retried automatically**:
what failed leaves the plan, everything else is still fetched. Retry with
`Data.refresh(model, actives, { failed: true })`, which also works on something
that never loaded; the read reads `Loading` meanwhile and `Failed` again if the
retry fails. The value arriving (page, read, live patch, mutation result), a live
invalidation or delete, or retention dropping it also clears it.
`Remote.inspect(remote).failures` is `{ connections, fields }`. A live stream
breaking emits `ReadFailed` with its `stream`, which records a gap and fails no
field. The live entry restarts a broken stream itself: after Sync's backoff
(50 ms doubling to 5 s, ±20% jitter; `retryBase`/`maxRetryDelay` in the
subscriptions options) it resubscribes from its cursor and refetches what the
stream covers, since no server replays missed events.
Live reads are `foldkit-remote/live`'s, an entry of their own: `live(Data,
selection, id)`, `liveQuery`, `liveStatus`, `observeLive` (one Surface's live
entry) and the `httpWithLive` client. A live read installs on its domain the
code that streams and applies changes (the live capability), so a page that
reads nothing live keeps none of it, and a domain that reads nothing live
refuses a `LiveReceived`, naming itself. The transport's `RemoteClient.live`
is unchanged. Where the domain reads live, a read answered beside a pending
write is kept as a live patch is: when the read brought a field a value other
than the one the write's late answer names, the field is written and then read
again (only a read says which is newer), so another writer's later change is
not overwritten for good.
A list read with `liveQuery(Data, Q, input, { select, first })` rides the same
live entry while a Surface reads it: the stream sends
the list as the read does (at most 32 lists a stream), and the server's live
source sends the rows that join, change or leave its window, so no made-up row
is needed to watch a list. On a Worker that source is `pollLive` (below).
`liveStatus(Data, model, active)` is `Idle | Live | Reconnecting { attempt, error } |
Refused { error }` for a view. `Refused` is the server's `RemoteLiveRefused` (a
subscription naming more ids of one Entity than `maxIdsPerEntity`): it is not
restarted until the live requirements change, and a `LiveRefused` diagnostic
records it.

`explain(Data, model, queryProjection)`, from `foldkit-remote/why`, explains one query read as a single
serializable value: `domain`, `query`, `input`, `identity`, `window`, `select`,
the `body` as readable text with its `dependencies` (each field `{ entity, key }`,
without the owner identity `Query.dependencies` carries; absent for a
`Query.make` descriptor, whose meaning lives on the server), `reachedBy` (the registered mutations whose declared write can change the list), and `state` — taken from the
projection's own read, so an explanation and the view cannot disagree. Given
`{ surfaces }` — the same active record `subscriptions` takes — it also reports
every active Surface reading the connection and, for those placed with
`Surface.when`, why each is active. It names no executor: what answers a query
is a `RemoteClient` Layer, not a value in the Model.

**Testing that a read never blinks, without a browser.** `foldkit-remote/testing`
runs the app's `update` and the domain's real Subscriptions, holds every request,
and records every Model:

```ts sketch
import { Respond, Trace } from 'foldkit-remote/testing'

const trace = await Trace.run(Data, {
  start, update, active,
  client, // RemoteClient['Service']: answers a request once a step releases it
  steps: [Message.Created({ id: 'p2', name: 'Two' }), Respond.mutation(Create), Respond.all],
})
expect(Trace.regressions(trace, { list })).toEqual([]) // no Ready/Refreshing -> Loading/Initial
expect(Trace.tags(trace, list)).toEqual(['Ready', 'Refreshing', 'Ready'])
```

`Respond.query(ref)`, `Respond.read(Entity, id)` and `Respond.mutation(M)` answer
the oldest held request of their kind (`{ fail }` to fail it); reorder steps for
another interleaving. A `Respond` that matches nothing held throws. The clock
stands still (no `grace`, age-out or live restart fires), live streams send
nothing (script `LiveReceived`), and only Remote's Commands run. `update` must
take Remote's Messages; a `Remote.fold` domain is not supported yet. Each
regression carries `why`, a `ReadWhy` (its `because[0]` says what the read
waits on); `trace.timeline({ list })` is `timeline` over the trace, every
change of tag and not only regressions.

**A disagreement fails the test (#350).** `Trace.run` refuses a domain that
registers a mutation and does not verify its predictions, and throws after its steps on any
`PredictionMismatch` a Model recorded, or on a regression of a read named in
`reads` (`regresses: { list: 'why' }` allows one on purpose), naming the
Message and `why`. Declare the domain with
`verifyPredictions: import.meta.env?.DEV === true` (Vite dev and Vitest on, a
build off; no package reads a build mode); a part the server answers
otherwise on purpose goes in `verifyPredictions: { on, expected: { mutations:
{ PostChirp: { Value: 'why' } }, queries: { Feed: { Placement: 'why' } } } }`,
names checked against the domain. Under it, `Data.query` also reports (to the default
log, not the Model) an `InsertUnpredicted` warning naming a list that selects members a
declared `Write.insert` of its Entity cannot predict (neither its input, `Entity.sets`,
a count, an exists nor a supplied member's `predict`): a row it makes is not drawn
there until the answer, and the list reads `Refreshing`. Map the member in the input, set
it with `Entity.sets`, or select fewer. `Trace.record(Data, update, { reads })`
wraps a running app's `update` (a browser test's `Runtime.embed`); call
`check()` after the steps. A mismatch is reported at error level, so it
reaches `console.error` and `Behaviors.consoleErrors`.

**Testing that a prediction is the truth.** `Law.check` (`foldkit-remote/testing`)
runs one write through `Data.mutate` and through the server, with the same
principal and `now`, and compares every part the client predicted (fields,
whether a row is there, list order) with what the server then holds, while
pending and again once the answer has landed (each disagreement's `when`):

```ts sketch
const report = await Effect.runPromise(
  Law.check(Data, { model, holds: [{ entity: Card, ids: ['c1'] }], lists: [ByRank.ref({})],
    mutation: AddCard, input, now }).pipe(
    Effect.provide(Remote.clientLayer(RemoteServer.handlers(server, 'u1')).pipe(Layer.provide(db))),
  ),
)
expect(report.disagreed).toEqual([])
expect(report.agreed).toEqual(expect.arrayContaining(['Card:c9.createdAt']))
```

Pin the server's `Clock` to `now`. What the client left unknown is not
compared; a check that compared nothing throws.

**Walking Messages from starts you did not build.** `Walk.run`
(`foldkit-remote/testing`) applies seeded random Messages to a Model and
checks a law after every step. It begins from a list of named starts, because
a law that holds from the Model an example builds may break from one no
Message produces (a checkpoint, a hydrated snapshot, a row written by SQL):

```ts sketch
const cases = Walk.cases<Model, Message>()({
  Add: { 'one': () => ({ _tag: 'Add', by: 1 }), 'two': () => ({ _tag: 'Add', by: 2 }) },
}) // a Message variant with no entry does not compile
const result = await Walk.run({
  cases: cases.list,
  from: [{ name: 'loaded', start: loaded }, ...Walk.states(Model, { count: 20, seed: 7 })],
  step: (model, message) => Data.reduce(model, message), // may return a Promise
  violations: (before, message, after) => [{ law: 'below 100', message: '…' }], // [] when it holds
  laws: ['below 100'], // every law violations judges; another name throws
  transition: tag => `write:${tag}`, // its id in evidence; the tag by default
  seeds: 200,
  steps: 12,
  regressions: [{ name: 'a fixed case', from: loaded, case: () => message }], // run first
})
expect(result.failures).toEqual([]) // each: { start, seed, path, broken }
```

With no failure, `result.evidence` holds a `Walked` record (`foldkit-metadata`'s `Evidence`, issued
by `foldkit-remote/walk`) for each transition a walk drew against each law; with any failure, none.
A listed law that `violations` never checks still gets its records, on the author's word: list only
laws `violations` judges, named as the graph names them (`Laws.law(invariant)`), and walk a check
that is no law (what the writer answers) with a `Walk.run` of its own.

Those records, `Laws.check`'s `Enumerated` ones and scenarios' are what `Graph.validate(module,
{ evidence })` takes: the domain's contract declares each declared write (`Mutation.write`) in
`contract.laws.entities`, from which `Graph.of` derives `write:<name>`, the members it writes,
its Entity's invariants and what each reads, its states, `from` and `becomes`; each write that
writes what an invariant reads is `law-unwitnessed` until a record keeps it
(`examples/writes/test/graph.test.ts`). Only a page that asks for the graph carries that code.

A failure names its start, seed and the cases applied. The same seed draws
the same walk, so a seed in a test name stays reproducible. `Walk.states`
builds values over the Schema's encoded side, decodes each through the
Schema (a check refuses what it should; a refused value is drawn again, up to
a bound), and gives the same starts for the same seed. A kind it has no
generator for (`Option`, `Date`, a recursive Schema) throws at the call,
naming the kind and its path: give such a Model's starts by hand.

**Scenarios: a write as data.** `Scenario` (`foldkit-remote/testing`) is a write,
the rows it starts from and what must come of it, as plain data run by runners:

```ts sketch
const scenario = Scenario.write<User>({
  name: 'a published product does not go back to draft',
  given: [{ entity: Product, row: { id: 'p2', /* every field, encoded */ } }],
  principal: Option.some({ id: 'ada' }), now: 0, operation: 'op-1',
  when: [Revert, { id: 'p2', status: 'draft' }],
  expect: Scenario.refused({ entity: 'Product', id: 'publishedStaysPublished' }),
  // Scenario.accepted({ status: 'draft' }) | refused('Unmet' | 'Conflict' | 'Taken' | 'Referenced') | forbidden | unauthenticated
})
const runner = Scenario.remote({ data: Data, model, backend: (rows, principal) => layerOver(rows, principal) })
const { mismatches, evidence } = await Effect.runPromise(Scenario.run(scenario, [runner], { report }))
const generated = Scenario.fromReport(report, { writes: [Revert], starts, principal, now: 0 })
```

`Scenario.remote` runs it through `Law.check` and the server alone (`backend` is called twice,
once per run, and must give a fresh backend each time); its steps are `law`, `decision`, `row`
(`Forbidden`/`Unauthenticated` have no `law` or `row`). A scenario outside any runner's reach
is a `ScenarioRunner<Principal>` of its own (`{ name, run }` giving `ScenarioStep`s). With
`report`, a scenario that expects what `Laws.check` disproved (a refused write landing) throws
before running, naming the invariant; a run issues one `Scenario` record per runner with no
mismatch, for each invariant the accepted write could break. `Scenario.fromReport` gives an
acceptance per holding arrow and a rejection per refused pair, over your `starts`.
`Scenario.messages` / `Scenario.runMessages(scenario, { app, readers, judge, evidence })` do the
same for a history of Messages (`Scenario.reads(reader, value)`, `Scenario.breaks(law)`).

**The same properties in a real browser.** `foldkit-plus/testing/playwright`
checks the drawn page over the real network, where SSR, persistence and the
Worker take part (`playwright` is an optional peer, for its types):

<!-- docs-check
import type { Page } from 'playwright'
import { expect } from 'vitest'
declare const page: Page
-->

```ts
import { Behaviors } from 'foldkit-plus/testing/playwright'

const errors = Behaviors.consoleErrors(page)
await Behaviors.neverShows(page, {
  text: 'Loading…', // searched in the rendered text after every DOM change
  during: () =>
    Behaviors.optimistic(page, {
      act: () => page.getByRole('button', { name: 'Add' }).click(),
      shows: page.getByRole('button', { name: 'Buy milk', exact: true }),
    }), // every write held 3 s (`hold`); shows within 1 s (`within`) and stays put until the answer is drawn
})
expect(errors()).toEqual([]) // console.error, uncaught exceptions and error diagnostics
```

When `neverShows` fails, a `Trace` test finds the Message. The Worker those
tests run against comes from `foldkit-plus/testing/workers`: `Stack.start({
wrangler, entry, vars?, secrets?, plugins?, pageRoot?, console? })` reads `wrangler.toml`
through Wrangler's test harness (fresh, migrated D1 per stack; `env()` re-read
after a swap). `vars` may be a function of the stack's origin (`origin => ({
ORIGIN: origin })`); the Worker's console is printed by level as it arrives
unless `console: 'quiet'`, and `logs()` takes the lines since the last call.
`watch({ onSwap, onRefused, onStopped })` rebuilds on source changes and
rereads `wrangler.toml`; each change is started on a workerd of its own
first, so one that does not build or start goes to `onRefused` and the
running Worker keeps its storage. `Stack.writeBundle` writes the deploy
bundle the same way (`wrangler`, `esbuild` and `@foldkit/vite-plugin` are
optional peers). Both brand the Worker's views as `@foldkit/vite-plugin`
brands the page's, named from `pageRoot` (the folder of `wrangler.toml` by
default), so hydration adopts what the Worker served instead of rebuilding
it; a root that resolves no `foldkit` is bundled as written.
`Cpu.budget(stack.cpu, { warm, cold?, runs?, routes })` fails a test when a
route spends more CPU than a deployed Worker may (Miniflare reports none);
`Cpu.inThread(handler)` meters a handler run in Node instead.

## Server: `foldkit-remote-server`

<!-- docs-check
import { Mutation } from 'foldkit-remote'
const RenameProject = Mutation.make('RenameProject', {
  Input: { id: Schema.String, name: Schema.String },
  Output: { id: Schema.String },
})
-->

```ts
import { RemoteServer } from 'foldkit-remote-server'

type Principal = { readonly isAdmin: boolean }
declare const loadProjects: (req: { ids: ReadonlyArray<string>; fields: ReadonlyArray<string> }) =>
  Effect.Effect<ReadonlyArray<{ id: string; values: Record<string, unknown> }>>

// Pass the principal type explicitly; it defaults to `unknown`.
const ProjectSource = RemoteServer.entity<Principal>(Project, {
  authorize: (principal, fields) => fields.filter(f => f !== 'owner' || principal.isAdmin), // may only remove
  // Two members your store keeps as one value: held back under one name is held back under both.
  // sharedMembers: [[Task.fields.ownerId, Task.relations.owner]]
  read: ({ ids, fields }) => loadProjects({ ids, fields }), // only declared + authorized fields arrive
})
const RenameSource = RemoteServer.mutation(RenameProject, ({ input }) =>
  Effect.succeed({
    output: { id: input.id },
    entities: [Remote.patch(Project, input.id, { name: input.name })],
  }))

const Server = RemoteServer.make({ entities: [ProjectSource], mutations: [RenameSource] })
RemoteServer.validate(Remote.define({ entities: [User, Project], mutations: [RenameProject] }), Server)

// A mutation's `entities` are patches of rows the caller may read: the answer cuts each to what
// `authorize`/`filter` let the caller read (a source with no `authorize`, `filter` or `visible` is answered as is, unread);
// what the caller may not read goes in `output`, not `entities`.
// A write that computes a served field from one the server does not serve is refused by `make`, unless
// RemoteServer.write(Mutation, writer, { discloses: [Project.fields.budget] }) names it (a stale entry is refused);
// from a field served to some callers only, it is Forbidden to the others before a row is read. Whether a
// `when`, guard or invariant over an unserved field lets the write land is visible to its caller.

declare const principal: Principal // authentication happens outside this package
const handlers = RemoteServer.handlers(Server, principal) // once per authenticated principal
const inProcess = Remote.clientLayer(handlers)            // tests/SSR/worker
// Over JSON: RemoteServer.answer(handlers, parsedBody) -> { status, body }:
// 200, 400, 401 (unauthenticated), 403 (forbid), 409 (Refusal.taken), 422 (a declared refusal)
// or 500.
// The body is { operation: 'read' | 'query' | 'mutate', payload }; test a server over HTTP
// with the real client, Remote.http(`${origin}/remote`, { headers, fetch }).
// It decodes the request by the protocol's schemas first; a failure on this side (a Source's
// RemoteServerError not made with RemoteServer.tell, a throw, a defect) answers 'Internal error'
// and an incident, and its cause is reported as a ServerDefect diagnostic (Diagnostics.Reporter, by default the
// log); serveFetch({ diagnostics: (diagnostic, request) => ... }) takes the request too. A
// committed write whose answer read or live publish failed reports AnswerUnread / PublishFailed,
// and one whose output or row does not encode is answered without it and reports AnswerUnsent.
// A read, query or live change that does not encode answers 'Internal error' and an incident where it
// is sent, over RPC too. In process (Remote.clientLayer(handlers)) nothing is encoded or checked.
// Outside a handler (a scheduled job, an adapter's own transport): yield* RemoteServer.report(
// 'publish due', cause) reports a ServerDefect the same way and answers only
// { message: 'Internal error', incident }.
// No server yet: RemoteServer.memory({ domain: Data, rows: { Project: [...] } }).layer.
// Rows in wire shape (a relation is 'User:u1'); Query.define bodies run over them;
// mutations: store => [...] write through store.write. No live.
// A declared write over the rows: mutations: store => [RemoteServer.write(Reserve,
//   RemoteServer.memoryWriter(store, Stock, { operators }))] decides what the Drizzle writer
// decides (expect, when, increments, computed fields over the row before, invariants, a
// taken id), refused as Conflict, Unmet, Invalid or Taken. It holds no ledger and judges no
// rule reading another row, nor cascades, restricts or clears: RemoteServer.write and
// GuardServer.writer refuse, by name, what needs one where it is served.
// authorize: { Project: (principal: Principal, fields) => ... } plus principal: the layer's.
// filter: { Project: (principal, fields) => Effect<{ fields, apply, hides }> } decides per record
// (`hides`: the fields `apply` may drop or replace for this principal, known before a row is read);
// readable: (principal, row) => Effect<(entity, values) => boolean> hides rows from reads,
// queries and refs (`row(entity, id)` looks another stored row up).
// entities: [MeSource] serves an entity no row backs (not in the rows' domain) beside the rows.
// No principal: no layer, only .server, answered per request through serveFetch or handlers.
```

Also: `RemoteServer.query(Q, ({ input, window, principal }) => ...)` returning
`{ edges, start, end }` with `Boundary` values. A query with a body that orders by a member
no source serves, or compares one with its input, is refused by `make`; for a caller who may
not read it the query is `Forbidden`. `{ discloses: [Part.fields.cost] }` (third argument, or
an option of foldkit-remote-drizzle's `query`) says it is meant; that `query` then puts no
values in its cursors. A relation's `orderBy` is held to the same: `make` refuses an unserved
member, a caller who may not read one gets the row without the relation, and
`source(Db.Post, { discloses: [comments.createdAt] })` says it is meant. A Drizzle list, its
pages, `Derived.count` and `Derived.exists` leave out rows whose link (or a field their `where`
reads) a guard hides from the caller, and a query body's path or exists does not find them;
`discloses: [Comment.relations.post]` opens one (both links of a table between);
`RemoteServer.live(Entity, { subscribe: ({ requirements, queries, after, principal }) => … })`
gets the lists of its Entity read live as `LiveQuery`s (`identity`, `select`, and `edges`, the
registered query already run as the subscriber with the page's window); such a Source sends
what a read would by reading through `RemoteServer.readAs(entitySource, context)`, and
`RemoteServer.readAsked(entitySource, { requirements, principal, viewer })` reads the rows a stream
must open with (a write may land between the page's read and its subscription), each by id, none for
one to send as deleted; `RemoteServer.allowedFields(entitySource, principal, fields)` says which fields that is;
`const hub = yield* RemoteServer.liveHub(entitySources)` then `handlers(Server, principal, { live: hub })`
and every mutation's answered patches and deletions are then published to the hub by the handlers (a Source's `shared: ['name']`, fields every principal reads alike, lets a declared write's value of one go out with no re-read per principal), and after a declared write each count, exists, supplied member and list on the rows its links pointed at before and after (a hand-written Source names its lists' links in `through`); call `yield* hub.changed(Project.ref(id), ['name'])` / `yield* hub.deleted(ref)` only for writes that are not mutations, and for counts and lists on other rows after a handler's own mutation (each re-reads per subscriber and sends only what differs from what it was last sent: a row the read no longer finds is sent as deleted, once, one still there as a patch of the fields that changed, and an unchanged answer not at all; a stream opens with every row it asked for, or its deletion, read under its own rules) — and only from a process that can wake the subscriber's fiber (not another Worker request). Connection changes
from mutations via `RemoteServer.prepend/append/remove`. `handlers` options:
`maxIdsPerEntity` (default 1000), `maxDepth` (default 8). The handler admits a live
subscription once, before any live Source (`pollLive`, `RemoteServer.live`) or the
hub sees it: over `maxIdsPerEntity` ids of one Entity (a live list's `first` counted
with them), more than four pages of one relation, or a live list of an unregistered
query, an input that does not decode, no `select` or `first`, or a `select` of
another Entity than the query lists (a `QuerySource`'s `entity`), it fails with
`RemoteLiveRefused` and nothing is read. `foldkit-remote-drizzle`'s `pollLive(source,
{ every, changes })` opens with each subscribed row (or its deletion), and diffs every list it is handed, running its window again each tick
that may have moved it (with a row log, a tick that logged a row of its Entity), so a row
joins by the query's filter and window; a row that leaves but is still readable is only
removed from the list, never deleted. It is handed the lists by the
subscription and takes none of its own; the hub watches none.

On the client, a live row inserted into a connection is decided in this order:
if the query has a body and the row is held with fresh values for every field
the body reads, **membership decides** (a row that does not match is ignored);
otherwise the connection's declared `live` policy decides (`visible`,
`boundary`, `invalidate`, `ignore`; default `visible`). `invalidate` — and a
server's `ConnectionInvalidate` event — mark the *connection in the Model*
stale, exactly as the `ConnectionInvalidated` Message does, so the planner
refetches it and a read of it is `Refreshing`.

## Drizzle: `foldkit-remote-drizzle`

`foldkit-remote-drizzle` peers on `drizzle-orm` `1.0.0-rc.5` exactly: install
that version beside it, so the app and the adapter share one copy.

SQLite needs no extra setup. A Postgres app calls `postgres()` from
`foldkit-remote-drizzle/pg` once, at the top of the module that binds its
tables; a Postgres table bound without it throws an error naming that entry.
The main entry therefore bundles no `drizzle-orm/pg-core` into a SQLite-only
application.

```ts standalone
import { eq } from 'drizzle-orm'
import { sqliteTable, text } from 'drizzle-orm/sqlite-core'
import { Layer, Schema } from 'effect'
import { Query, Remote } from 'foldkit-remote'
import { databaseLayer, entity, one, query, source } from 'foldkit-remote-drizzle'
import { RemoteServer } from 'foldkit-remote-server'

const users = sqliteTable('users', { id: text('id').primaryKey(), name: text('name').notNull() })
const projects = sqliteTable('projects', {
  id: text('id').primaryKey(), name: text('name').notNull(), ownerId: text('owner_id').notNull(),
})

// The binding IS the Remote EntityDescriptor: use it on the client too (User.select(...)).
const User = entity('User', users) // table must have an `id` column
const Project = entity('Project', projects, { relations: { owner: one(User, { field: projects.ownerId }) } })
const ProjectsByOwner = Query.make('ProjectsByOwner', { Input: { ownerId: Schema.String }, Result: Project })

// A declared write needs no handler: RemoteServer.write(EditProject, writer(Db.Project)),
// with Db = bind({ Project }, { Project: { table } }); it writes only the keys named, and an
// `expect`ed revision guards the row and moves on in the same statement (else a conflict).
// An insert of a taken id is refused as Refusal.taken (the writer fails with
// RemoteServer.taken()), alike whatever the row holds; only a writer's ledger
// answers a retry of it, by operation, with its row; a delete of a row already gone succeeds;
// a guarded write retried after it landed answers its row (a writer of your own compares what the row
// holds by `StoredRow.same(held, given)`, never as JSON text: jsonb reorders keys; its delete answers a
// DeleteOutcome: Deleted({ cascaded, cleared, unseen }), Absent, Moved or Referenced; `unseen` holds the rows its principal may not see; a writer that removes what a
// delete takes with it says `cascades: true`, and holds those rows to the `cascading`
// rules a guard hands it, refusing the whole delete). A binding with `visible` reads the answer back
// through it (EntityWriter.read): a row the write hid from its writer answers in `deleted`.
const Server = RemoteServer.make({
  entities: [source(User), source(Project)], // source(binding, { authorize }) for field policy
  queries: [query(ProjectsByOwner, {
    entity: Project,
    orderBy: [{ key: projects.id, direction: 'desc' }], // keyset pagination; end with a unique column
    where: input => eq(projects.ownerId, input.ownerId),
    // Or `orderBy: input => [...]` to sort by what the input names; the id breaks its ties.
    // A Query.define body declares its own order (Order.chosen for a picked sort), and
    // then refuses an orderBy here.
  })],
})
declare const db: Parameters<typeof databaseLayer>[0]
const RemoteClientLive = Remote.clientLayer(RemoteServer.handlers(Server, 'user-1')).pipe(
  Layer.provide(databaseLayer(db)), // handlers require DrizzleDatabase because the Sources do
)
// In a statement of your own, `among(column, ids)` (not Drizzle's `inArray`) binds one parameter
// for a list of any length, so D1's limit of 100 does not bound it.
// In a mutation handler: `const writes = yield* drizzleWrites` (insert/update/delete typed by
// the table), run each with `yield* runStatement(() => writes.update(…)…, 'Database write
// failed')` (a refusal fails as a RemoteServerError, which the caller reads as 'Internal error'
// and an incident; the driver's error, with its SQL, is
// reported as a StatementFailed diagnostic, never sent), then name each row it wrote in `entities` (`yield* returning.row(Project,
// id)`, its stored values, or `Remote.patch(Project, id, {})`): the answer carries what the
// page shows of each row it names, and only those, cut to the fields the server's Source for
// the Entity serves (with no Source: the id and revision alone). `returning(Project, fields)` gives
// `columns` for the driver's own `.returning(…)` (typed by the table's dialect: Postgres and
// SQLite both take them uncast) and `patches(rows)` for `entities`.
```

Nullable foreign keys must say `one(User, { field, nullable: true })` (a NULL
becomes a present null). `many(...)` + `computed: { count: { relation } }` exist; `relation` is typed
by the binding's `many` and `manyToMany` keys.
A mutation declared as a `Write` needs no handler (`writer`, below); write any
other with `RemoteServer.mutation`. Page size default
20, max 100; pagination semantics follow Postgres NULL ordering.

**What a rule reads of a column.** A filter, a guard's rule, an invariant, a write's
`when` and an order that declares a collation read a column as the value the server
sends of it. A rule over a column with no such reading is refused where the query,
source or writer is made, by the column's name: Postgres `timestamp` with time zone
read as text (use `mode: 'date'` with `Schema.DateFromString`), any `Date` column under
`Schema.Date` (use `Schema.DateFromString`), Postgres `real` (`double precision`), `char(n)`
and `citext` (`text`), SQLite `numeric` read as text (`text`, or `mode: 'number'`). Selecting
it, asking whether it is null and ordering by it with no collation still work.

**Drizzle over a `foldkit-entity` domain.** `bind` takes an `Entity.relate`
result and says only how each member is stored; target and cardinality come
from the Entity. Each result is an ordinary binding for `source` / `query`, and
two may point at each other, which `entity(…, { relations })` cannot express.

<!-- docs-check
import { primaryKey } from 'drizzle-orm/sqlite-core'
const posts = sqliteTable('posts', {
  id: text('id').primaryKey(), title: text('title').notNull(), authorId: text('author_id').notNull(),
})
const postFans = sqliteTable(
  'post_fans',
  { postId: text('post_id').notNull(), userId: text('user_id').notNull() },
  table => [primaryKey({ columns: [table.postId, table.userId] })],
)
-->

```ts
import { Derived, Entity, Relation } from 'foldkit-entity'
import { bind, source } from 'foldkit-remote-drizzle'

const UserFields = Entity.define('User', Schema.Struct({ id: Schema.String, name: Schema.String }))
const PostFields = Entity.define('Post', Schema.Struct({ id: Schema.String, title: Schema.String })).pipe(
  Entity.derived({ fanCount: Derived.make(Schema.Number) }),
)
const Blog = Entity.relate(
  { User: UserFields, Post: PostFields },
  { Post: { author: Relation.one(UserFields), fans: Relation.many(UserFields) }, User: {} },
)

// users, posts (id, title, author_id) and postFans (post_id, user_id) are Drizzle tables.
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

A collection relation read whole (`fans: true`, no window) holds at most
`maxCollection` rows of one parent (`source(Db.Post, { maxCollection: 500 })`,
default 100); a read finding more is refused, naming the relation, never cut
short. The statement asks each parent for one row past the bound (a window,
for its page), so with an index on the child's parent column followed by the
relation's order (by default the child's id; for a through table, its two
columns in that order) a parent with a million children costs what one with
101 does, on a read and on every `pollLive` tick; without that index the
database reads and sorts every child of the parent. A collection that can grow
without limit is read with `Entity.page`.

`queryPlans([{ source, input, principal }])`, in a test over a migrated and
seeded database, runs a first and a later page of each `query` source, for
every order its body offers, and asks the database how it plans each: `served`
(in order from an index) or `sorted`. An index serves only in the order's
directions, the id tie-break's included, and on Postgres only with a text key's
column under `collate "C"`, as the compiled order says.

Storage: field = same-named column or `fields: { name: column }`; `one` =
`{ field }`, or for an optional `one` read from the target's table
`{ foreignKey, localKey?, assumeUnique? }` (the column must be unique); `many` = `{ foreignKey, localKey? }` or `{ through, localColumn,
foreignColumn, assumeUnique? }` (a key or unique index over the two columns, or bind refuses); a `Derived.make` member = `{ relation, where? }` (a count) or
`{ supplied: true }`; a `Derived.count` takes no entry (bind counts the pointing
table by its foreign key, under its `visible`), nor does a `Derived.exists`, read for
`RemoteServer.make({ viewer: principal => Option<{ entity, id }> })`, the one viewer of
every source it mounts (a server without one refuses such a source, and it is never
`shared`; `source` takes no `viewer`); its key is also each answer's `principal`,
which a durable write must match to run. A query body's `Expr.viewer(User)` and `Expr.now`
read the same viewer and the server's clock; a write's `when` and its Entity's invariants
may not read them yet, which `writer` refuses where it is built. A required `one`
over a nullable column throws: declare it `{ optional: true }`. So does a column
that plainly cannot hold its field (text under a number, a nullable column under
a field that admits no `null`); transforming schemas and custom columns pass
unchecked. `entity(name, table, { fields })` may name some fields or none: a declared write is
judged by the Entity it is declared on. A Schema you do give must be that Entity's own
(`Entity.fields(Item, 'id', 'name')`, or one shared constant), or `RemoteServer.write` throws. A foreign key that sets null or a default on delete needs the
relation to declare `onDelete: 'setNull'`, or `bind` refuses it.

**Rows by principal.** `bind(..., { Post: { table, visible: (principal, self) => SQL | undefined | Effect<SQL | undefined> } })`
(or `entity(name, table, { visible })`) hides rows from a principal on every path
the table is read: by id (`NotFound`), as a relation's children (list, count,
page), as a `one` ref's target (reads `null`), and through a query. `authorize`
is for fields; `visible` is for rows. Rules declared once for every seam, rows,
members, writes and the client's `may`, are `foldkit-guard`'s (see [guard.md](guard.md)):
`GuardDrizzle.visible` compiles them into `visible`, `GuardServer.filter` into a
Source's `filter`.

**Primitive operators.** `bind(entities, storage, { operators: { memory, sql } })`
(or `entity(name, table, { operators })`) gives every binding the tables its
bodies' primitive operators run by, each its kernel (`Text.startsWith`) when not
given: `sql` from `DrizzleOperators.make(DrizzleOperators.implement(op, ({ args,
dialect }) => …))`, whose function returns Drizzle `SQL` (`merge`, `override`,
`kernel`, which is empty: the kernel's three operators are metakit's own and take no
implementation), `memory` from `Operators`. A literal or input argument taken as a number or boolean is cast on
Postgres (`cast($1 as integer)` while the value fits one, `bigint` past 32 bits); SQLite takes none, and binds a boolean as 1 or 0. A query, an invariant or a
write's `when` calling one either table lacks is refused where it is registered
or the writer built; `GuardDrizzle.visible(Policy, entities, { operators })`
checks Read rules against the SQL table it is given. A body ordered by a call
compiles it as an expression under its collation and pages by its value, the
same in SQLite and Postgres; index the expression if it must be fast. An order
term `query({ orderBy })` takes is `{ key, direction, nulls?, collation? }`,
`key` a column or a Drizzle `SQL` expression (which says its own collation).

**What `writer(binding)` guarantees.** One `update … where … returning` per update:
the id, an `expect`ed revision, the write's `when` and every invariant of the Entity it is declared
on, through `bind` or `entity(...)` (set fields read as their new values, an increment as
`column + amount`, the revision as moved on) are in the
same `WHERE`, so all of them hold of the row the statement changes, and so does a
guard's rule that reads another row, which `GuardServer.writer` hands it as `requires`
(`requires: 'before-and-after'` on the writer: a delete's `WriteRequirement`, and an update's
`UpdateRequirement`, `{ before, after }`, each an `Option`). `after` is judged once the row is
written, in the same transaction or D1 batch, and an update that fails it is undone. Each field of the
row it leaves, written or not, is held to its Schema on the Entity the write is declared on, in
that `WHERE` as the field's CHECK states it, whichever name writes its column (a link or a field); a rule SQL cannot state is judged in memory over the row read just before, the
statement written only while the row still holds what was read (`RemoteServer.memoryWriter`
judges the whole row too). When nothing was
written, the row read back says why, in this order: gone, `Forbidden` (a `requires` it fails),
`Conflict`, `Unmet`, `Invalid`.
Every writer says how its database runs concurrent writes (`EntityWriter.store`, required, a
`StoreCapabilities` from `@doeixd/metakit/store`): `writer(binding)` says serializable over SQLite and
read-committed over Postgres, `writer(binding, { isolation: 'serializable' })` runs each write
in a serializable transaction of its own, or in the one you opened, refusing a lower level. At either
level a write Postgres undid for another one (`40001`, a deadlock, or a delete whose row was linked to
meanwhile through a relation declared `onDelete`) runs again, up to 8 times over about a second; in a transaction you opened
it runs once (`isSerializationFailure(error)` says when to run yours again). At read committed an
update locks (`for share`) the other rows its guard's rule read, and an insert or update those an invariant
of its Entity read, unless the rule can hold because a
row is missing (`not` over an `exists`, `isNull` of a path). The writer says so
(`EntityWriter.mayLapse(rule, 'insert' | 'update' | 'delete')`: why a rule may stop holding before the write
commits, none where it is held), and `RemoteServer.write` registers an insert or update under a held rule and
refuses the others, and every delete whose rule reads another row, naming the part of the rule. Prefer
the locks where they hold the rule: updates under one parent do not wait for or undo each other, while
in serializable transactions Postgres may undo them, and each then runs again. The database user needs
`UPDATE` on each table a held rule reads. And `RemoteServer.memoryWriter` says serializable. `isolates` says how far that reaches:
`'statement'` over SQLite, since a SQLite table may be D1's, which shares no transaction between a
read and a later write; `'transaction'` over Postgres and in memory. The Drizzle writer also says
`judgesInStatement: true`: every rule it is handed is judged in the statement that writes, or in the
one transaction or batch it is in. A
writer you write by hand names its own store, and a wrapping writer passes its inner writer's on,
with its own rules' needs (`EntityWriter.needs`, which a guard fills). `RemoteServer.write`
throws, where the write is registered, for a writer that names no store, and for a precondition,
invariant or writer's own rule that reads other rows, and that the writer does not hold itself,
through a store that cannot run those rows' writers one at a time: Postgres at read committed with no parent lock, or a store isolating one
statement (D1) through a writer that reads first and writes in a second round trip. Both shipped
writers run an invariant over other rows (judged once the write has run, over the rows as it leaves
them, and undone where it fails), and refuse a precondition over them before that.
A relation declared `onDelete` (`restrict`, `cascade`, `setNull`) promises that no row points at a
row that is gone, so a delete of its target, and a write setting a link through it, need the same
(`"DeleteTopic restrict Note.topic"`, `"AddNote link Note.topic"` in the refusal). Postgres at read
committed holds them only where the table's own foreign key holds the link
(`EntityWriter.foreignKey`, judged as `'constraint'`): there `writer(binding)` is refused for them
unless the table declares the foreign key or you say `isolation: 'serializable'`. The Drizzle writer
writes such a link only while its row is there, in the statement that writes
(`checksTargets: true`), and otherwise answers `Invalid` with the relation's key as the path (a
taken id is still answered `Taken`, and a new row may point at itself); `RemoteServer.memoryWriter` checks the same in its one step. A
writer without `checksTargets` is refused for such a link unless a foreign key holds it.
A row already holding what the write sets answers as written (taken for the retry of one that
landed), unless it increments or a ledger was consulted for it: a ledger answers a retry itself, so
under one a new write is judged by its `when` and transition invariants. An insert's values are judged before it is written, by its state invariants
only. Retries, by kind of write:

| Write | A retry after a lost answer |
| --- | --- |
| sets values | written again; answered as written |
| `expect`s a revision | `Conflict`; the client re-reads |
| increments, under `writer(binding, { ledger: { table, scope } })` | found in the ledger by its operation id, not written again |

The ledger table has a nullable `request` column: a digest of the mutation, keys and input
(`EntityWriter`'s `request`), so an operation id sent again with another request is refused, not
answered. An older ledger gains it with `alter table write_ledger add column request text`. On
Postgres a copy sent while its original writes waits for it (an advisory lock), then is answered.

An increment with neither an `expect` nor a ledger is refused, and so is one of a real number without
`expect` even under a ledger (unless the writer `pins`, as a guard with a revision does). A computed
assignment (`compute`) is its compiled computation in the same `set`; without `expect` it needs a ledger
and a writer that `pins` the row it read, or an operator the writer `commutes`: `op(field, amount)`, implemented
in both of the binding's tables, whose `commutative` and `associative` claims the writer's `rewritePolicy` applies
(`writer(binding, { rewritePolicy: Expr.RewritePolicy.verified(Conformance.claims(op, memory).evidence) })`,
`Conformance` from `foldkit-entity/conformance` and `memory` the binding's own memory table; `trusted` applies
them untested; with none, no claim applies).
The ledger records a write atomically with it: in a transaction on SQLite and Postgres, and on D1,
which refuses `BEGIN`, by reading the record first and then pruning, writing the row and recording it
in one `batch` that commits whole or not at all, the record decided in SQL (`changes() > 0`). Two
copies sent at once meet at the ledger's primary key, and the second is answered from the first's
record. On D1 a column the answer holds may not be a `blob` (`json_object` refuses one, so the write
fails rather than landing unrecorded).
An increment of a column that holds integers needs a `Schema.Int` amount, whatever the field is
declared as: the writer refuses it through `EntityWriter.refuses`, which `RemoteServer.write` asks
where the write is served (`GuardServer.writer` passes it on). Each `Write` increment says whether
its amount is an integer (`WriteIncrement.integer`), and each assignment whether it computes one
(`WriteAssignment.integer`), which the writer asks of an integer column the same way. A sum past
±(2^53 − 1), incremented or computed, writes nothing and is the server's error, as in memory.
Migrate `checkConstraints(binding)` (each state invariant as `check ((…) is true)`, and each
column's field rules SQL holds exactly; `serverOnly` lists the rest, which a binding's first
write through `writer` reports as one `ServerOnlyRules` warning: on SQLite a number bound
compiles only over `Schema.Finite`, since SQLite stores NaN as NULL, and on Postgres no number
rule compiles over a float4 `real` column, and no text rule over `char(n)`, `citext`,
a `timestamptz` given as text or a `bigint` column) or put `entityChecks(Entity, t)`
in the Drizzle table for `drizzle-kit`, never a CHECK written by hand; and,
for a guarded writer's `revision` pin, `revisionTrigger(binding, 'revision')`, so a
handler's write and raw SQL are held to the invariants and move the revision too.
`writer(binding, { revision: 'revision' })` (and `RemoteServer.memoryWriter(store, E,
{ revision })`) moves that column on by one in every update and answers it as the row's
revision: a pending `add` whose answer is the newer value plus the amount, one revision
after it, settles with no second read; without it the field is read again. A read answered
beside a pending `add` shows its own value, not the value plus the amount: it may include it.

## Gotchas

- A domain's `store` is its ref's `Focus`, not the ref: read it as
  `Data.store.get(model)`, and pass the ref itself (`App.model.remote`) where
  a ref is asked for.
- A Projection used by no active Surface stays `Initial` forever; do not render
  `Initial` as a spinner. Check `Data.plan` and your `Surface.at` wiring.
- Give `update` an explicit `Update.Return<...>` / `{ model: Model }` return type;
  otherwise `App` and `Data` are mutually inferred and TypeScript errors.
- `Data.refresh`, `lift`, and `Data.reduce` of the common no-op Messages
  (a duplicate live event, a repeated `ReadStarted`) return the **same Model**,
  so Foldkit does not render.
- Reading every row on every render is cheap: `Data.get(selection, id)` is one
  Projection per Selection and id, and a read is the object it was while the
  store entries it reaches are (the row's own and its relations' targets). A
  changed row gives a new value, a new page and a new `RemoteData`, nothing
  else new; equal data (a refetch, an optimistic patch while other writes
  land, a row evicted and read again) keeps its value. So key list rows and
  draw them with a lazy view keyed by the row, and work out what a view
  derives from many reads with `Projection.derive([App.model.remote, …], f)`.
  A Remote read declares no Model path, so name the store's field; `derive`
  refuses a Remote Projection in `on`.
- A domain loads the code that shows pending writes and overlays only through
  what makes one: a Mutation it registers, `overlay`, a live insert. Reducing a
  hand-made `MutationStarted` or `MutationSucceeded` on a domain that registers
  no mutation throws, naming the domain; register one in such a test, or reduce
  with `updateRemote`, which has everything. `RemoteDescriptor.update` is gone.
  `mutate` and `retry` come with the Mutations a domain registers: on a domain
  with none, both are type errors, and called past the types they throw.
- Selections must pick at least one field (`Selection.make` throws otherwise).
- Presence is not `value === undefined`: missing, present-undefined, present-null,
  stale, and not-found are distinct.
- Retention: after the `grace` period, data no active Surface reaches is
  garbage-collected (safe; it refetches), except what the Surfaces
  left reached, within `Remote.make({ budget })` (default 1,000 entries, a row
  or a list each; what active Surfaces read is never evicted; the Surface left
  longest ago goes first, and `why` says `Evicted`). A list held
  that way is stale, so going back reads `Refreshing` and refetches it, unless
  every call reading it is `staleWhileRevalidate`: then it keeps its age, and
  going back inside `maxAge` draws it with no request. Back and Forward read
  a list left within `Remote.make({ historyWindow })` (default 5 minutes)
  `Ready` with no request, once the app reduces `Navigated({ kind:
  'history' })` before the route changes (`Site.routing`'s `navigated:
  (model, kind) => Data.reduce(model, { _tag: 'Navigated', kind })`); past
  the window, after a `push`, or once it changed while held, it refetches.
- `staleWhileRevalidate` ages rows and lists; a list also refetches when
  invalidated, or under `networkOnly` (reading `Refreshing` meanwhile).
  `cacheOnly` asks for nothing: it shows what the store holds and follows
  answers, live events and writes, and what it lacks reads `Initial` (`why`:
  `CacheOnly`). A call's `policy` may be `model => RemotePolicy` (an offline
  screen: `model.online ? cacheFirst : cacheOnly`); a change of it restarts
  the read entry, so going online asks what `cacheOnly` left missing. A
  read entry that restarts and no longer asks for what it marked `Loading`
  takes its marks back (`ReadAbandoned`); calls wiring a reader under the
  same key replace its policy.
- Live cursors count on from the `after` a stream opened with (a new stream's
  first event is `1`): duplicates ignored, an ahead-of-cursor event is a **gap** (not
  applied, recorded in `remote.gaps`). It restarts the stream; only the
  restart clears it, not a later in-order event. A stream the 256-stream
  ledger dropped meets its next event as a gap.
- Coalescing is per `RemoteClient` layer; separate layers do not share batches.
- Wire limits: 256 fields per entity request, relation depth 8, 256 rows per
  `after`/`floors`/`behind`; protocol version (7) mismatch fails with
  `RemoteProtocolError`.
- **Revisions and read-after tokens (#544).** A row may carry `revision`
  (`NormalizedEntity`, `EntityPatched`): one lower than the row held writes
  nothing, from a read, a live patch or an answer; a tombstone keeps the
  revision it was gone at, and takes a row of it again only while asked about
  again (a row hidden from the reader, then shown unchanged). A write's
  answer may carry `after: { token, rows }`: each row is held to the token
  (`EntityEntry.floor`, kept by `persistence` and `Remote.resume`), read again carrying it
  (`ReadBatch.after`, `LiveRequirement.floors`), and written only by an answer
  read at it, a live patch on a stream opened at it, or either at a newer
  revision than held; a row the server names in `behind` keeps what is held
  and is asked again after 1s, doubling, at most 30s. `Data.inspect(model).floors`, `why`'s `ReadAfter`.
  A live stream names the revision it holds each row at, unfloored and with every
  field it follows written at that revision (a partial read that moved it names none), as it
  starts (`LiveRequirement.revisions`, at most 256, never more than its rows; a moved one does not restart it): a
  server may leave out a frame at or before it, as `foldkit-remote-domain` does.
  `source(binding, { revision })` in `foldkit-remote-drizzle` sends the revision;
  `foldkit-remote-domain` sends both.
- `RemoteServer.handlers` takes an already-authenticated principal; it never reads
  headers/cookies. Pass a Context key instead of a value and each call reads it, so
  one handler set serves every request: `handlers(Server, CurrentUser)`, then
  `Effect.provideService(CurrentUser, user)` per request. `liveHub(sources, { key })`
  shares a re-read between subscribers whose principals have one key (default: the
  same value). Query/mutation authorization belongs inside those Sources, or, for
  rules declared on the domain, in `foldkit-guard/server` (`GuardServer.writer`,
  `GuardServer.mutation`, `GuardServer.validate` at startup); see [guard.md](guard.md).

## Known traps

Met in applications on this stack: what failed, and what to do instead.

- **A `Query.make` list is invalidated by any change to its Entity**, since
  the client cannot read its meaning. Declare a list the client should place
  with `Query.define` ([#238](https://github.com/doeixd/foldkit-plus/issues/238)).
- **A mutation's answer is read back only for the rows its handler names.** A
  row the write predicted (a derived count) and the handler did not name falls
  back to its old copy when the write settles. Name each row the handler changed
  (`Remote.patch(Entity, id, {})`); `Remote.make({ verifyPredictions: true })`
  reports the gaps in development ([#226](https://github.com/doeixd/foldkit-plus/issues/226)).
- **Fresh is not answered.** A row asked for again keeps its tombstone and
  reads `NotFound` until the answer ([#263](https://github.com/doeixd/foldkit-plus/issues/263)),
  so a CMS overwrite that saved at once saved against the old copy. Wait until
  `Data.plan(model, projection)` is empty.
- **On Workers, one request cannot wake another's stream.** A hub fed by a
  write's request tears the subscriber's response down ("Promise will never
  complete"). Serve live updates with `foldkit-remote-drizzle`'s `pollLive`,
  which re-reads D1 inside the subscriber's own request.
- **A Source's `read` is not what the reader may see**: the handlers wrap it in
  guards' `authorize` and `filter`, and a loop that called `read` itself sent
  withheld members. Read to send through `RemoteServer.readAs`
  ([#264](https://github.com/doeixd/foldkit-plus/issues/264)).
- **A hand-written Source gets the client's field names as sent.** `fields:
  ['__proto__']` read `Object.prototype` as a relation and crashed a read:
  look names up with `Object.hasOwn` or a `Map`, never `name in table`.
- **A lazy row view hits only with the same function and arguments.** An arrow
  made inline, or an array rebuilt per render (`flatMap`), misses every
  render; a memoized drawing is reused at one position only, so key the row.
- **Drizzle's SQLite transaction is synchronous.** `db.transaction(async tx =>
  …)` commits before its awaits run, so a failure after one rolls nothing
  back. Write it synchronously (`.run()`, `.all()`); D1 has only `batch`.
- **Node's SQLite runs the transaction path, not D1's batch.** Test a D1
  write on workerd (`Stack.start`, [greenfield.md](greenfield.md)), and a
  race against `stack.env().DB` from Node: requests sent through the stack's
  HTTP origin did not interleave, so the race test passed with the handling removed.
- **sql.js leaves SQLite's foreign keys off; Node's `node:sqlite` turns them
  on.** An `on delete cascade` held in every Node test and would have left
  rows behind in a browser database. Run `pragma foreign_keys = on` yourself
  ([examples/chirp](https://github.com/doeixd/foldkit-plus/tree/main/examples/chirp)'s
  `src/server/server.ts`).
- **One `drizzle-orm` per install.** The Drizzle adapters peer on it; a second
  copy, resolved with other optional peers, makes the application's tables
  fail to type-check against the adapter. Count the copies in the lockfile.

## A kept aggregate over a loaded list

`Maintained.value(Data, model, over, definition, { where, input })` from
`foldkit-remote/maintained` updates a value from the rows that changed. Pass
a `@doeixd/metakit/aggregates` definition for a sum, count, minimum, maximum, `every`
or `any`. Pass `Maintained.list` to keep the rows in the connection's order.
The optional `where` query picks which rows count. The result is
`{ value, complete }`, with `filtered`'s completeness rules. With 120 rows
loaded for a query, the value covers all 120 even if `over` asks for 50.
When a change cannot be traced to rows, such as after restoring a snapshot,
Remote compares the loaded rows and updates the value from their differences.

<!-- docs-check standalone
import { Schema as S } from 'effect'
import { defineMessageUnion } from 'foldkit/message'
import { Entity, Expr, Order } from 'foldkit-entity'
import { Query, Remote } from 'foldkit-remote'
import { Surface } from 'foldkit-surface'
const Invoice = Entity.define('Invoice', S.Struct({ id: S.String, cents: S.Int, status: S.String }))
const All = Query.define('All', {}, () => Query.from(Invoice).pipe(Query.orderBy(Order.asc(Invoice.fields.id))))
const Unpaid = Query.define('Unpaid', {}, () =>
  Query.from(Invoice).pipe(Query.where(Expr.eq(Invoice.fields.status, 'unpaid')), Query.orderBy(Order.asc(Invoice.fields.id))),
)
const Model = S.Struct({ remote: Remote.Model })
const App = Surface.application({ Model, Message: defineMessageUnion({ ...Remote.messages }) })
const Data = Remote.make({ model: App.model.remote, entities: [Invoice], queries: [All, Unpaid] })
const invoices = Data.query(All, {}, { select: Entity.select(Invoice, { cents: true }), first: 50 })
declare const model: typeof Model.Type
-->

```ts
import { Schema } from 'effect'
import * as Rows from '@doeixd/metakit/aggregates'
import { Maintained } from 'foldkit-remote/maintained'

// Once, at module level: the kept value belongs to this aggregate value.
const UnpaidCents = Rows.sum(Schema.Struct({ cents: Schema.Int }), $ => $.cents)
const { value, complete } = Maintained.value(Data, model, invoices, UnpaidCents, {
  where: Unpaid,
  input: {},
})
// value is the total in cents for the loaded unpaid invoices.
```

Mistakes: an aggregate made in the view is new each render and adds up from
nothing every time (a `{ where, input }` object made in the view only costs
re-reading what the list and query say: define it once too); `Rows.sum` over a `Schema.Number` field throws (only
integer contributions keep exact deltas); the aggregate's row may name fewer
fields than the list selects, never one it does not select (a type error).
Guide: [aggregates.md](https://github.com/doeixd/foldkit-plus/blob/main/packages/remote/docs/aggregates.md).

## See also

- https://github.com/doeixd/foldkit-plus/blob/main/packages/remote/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/packages/remote-server/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/packages/remote-drizzle/README.md
- https://github.com/doeixd/foldkit-plus/blob/main/docs/remote.md
- https://github.com/doeixd/foldkit-plus/tree/main/examples/chirp (a whole app: declared writes and the outbox in `src/app.ts`, the server in `src/server/server.ts`)
- https://github.com/doeixd/foldkit-plus/tree/main/examples/remote (asserted client trace)
- https://github.com/doeixd/foldkit-plus/tree/main/examples/kitchen-sink (real server + Drizzle + liveHub)
- https://github.com/doeixd/foldkit-plus/tree/main/examples/cloudflare (one worker: Remote over D1, Sync through a DO, polling live inside the subscriber's request; the Pages site subscribes to that stream — Entity, Form, Crud, optimistic Remote mutations)
