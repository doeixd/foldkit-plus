# foldkit-guard

Checked against `foldkit-guard` 0.14.0.

A guard set is declared once, implemented on the server (`/policy`), attached to
Entities, and enforced by each seam through a subpath: reads and writes
(`/server`, `/drizzle`), Sync edits (`/sync`), agents (`/agent`), uploads (`/media`). The design
and its reasons are
[guard-DESIGN.md](https://github.com/doeixd/foldkit-plus/blob/main/docs/design/guard-DESIGN.md).

## What it owns

Who may do what, declared once in shared domain code. It owns the
declaration; the server owns the bodies and is the only place a rule is
enforced; authentication (who is asking) stays the application's, handed in
through `G.Principal`.

- **Principal guard**: `guard.principal()`. A name whose body only the server
  has (`GuardPolicy.implement(G, { isAdmin: principal => … })`, from
  `foldkit-guard/policy`), so its logic never ships to the client, and a page
  that declares the set carries no evaluator. Asked of the principal alone.
- **Row guard**: `guard.row(Entity, p => Expr…)`. A predicate over one
  Entity's fields, with the principal's fields as inputs (`p.id` is the input
  `principal.id`). Data, so the SQL compiler and `evaluate` both run it. A
  placeholder is not a value: branching on one is a type error, and so is a
  predicate that reads another Entity.

A rule is decided in two steps: each principal guard by its body, once per
request, then the row guards left over, as a condition over the row that SQL
or an evaluator runs.

## Minimal example

<!-- docs-check
import { Entity } from 'foldkit-entity'
const TodoFields = Entity.define(
  'Todo',
  Schema.Struct({ id: Schema.String, ownerId: Schema.String, projectId: Schema.String }),
)
-->

```ts
import { Option, Schema } from 'effect'
import { Expr } from 'foldkit-entity'
import { Guards, Interaction } from 'foldkit-guard'
import { GuardPolicy } from 'foldkit-guard/policy'

const User = Schema.Struct({
  id: Schema.String,
  role: Schema.String,
  projectIds: Schema.Array(Schema.String),
})

// Shared code: the guards' names and the row guards' predicates.
export const G = Guards.declare(
  'Todos',
  User,
  guard => ({
    signedIn: guard.principal(),
    isAdmin: guard.principal(),
    isOwner: guard.row(TodoFields, p => Expr.eq(TodoFields.fields.ownerId, p.id)),
    inProject: guard.row(TodoFields, p => Expr.in(TodoFields.fields.projectId, p.projectIds)),
  }),
  { key: user => user.id, unguarded: 'deny' },
)

// Server only: a body for every principal guard, and nothing else.
export const Policy = GuardPolicy.implement(G, {
  signedIn: principal => Option.isSome(principal),
  isAdmin: principal => Option.exists(principal, user => user.role === 'admin'),
})

const Archive = Interaction.make('Archive')

export const Todo = TodoFields.pipe(
  Guards.attach(G, {
    row: {
      Read: [G.isOwner, G.inProject, G.isAdmin], // a disjunction
      Write: [G.isOwner], // Create, Update and Delete
    },
    interactions: {
      [Archive.key]: Guards.on([G.isAdmin], Guards.explain('Only an admin may archive.')),
    },
    members: { ownerId: { Update: [G.isAdmin] } }, // governs Create too, unless named
    always: [G.signedIn], // ANDed after every surface
  }),
)
```

`TodoFields` is an Entity with `ownerId` and `projectId` fields
([entity.md](entity.md)); `Todo` is the same Entity carrying its rules.

- The principal is a `Schema.Struct`; its fields are what row guards read.
  `Expr.in(field, p.projectIds)` is how a membership it carries reads.
- `GuardPolicy.implement(G, bodies)` must give a body to every principal guard
  and nothing else (a type error on the missing or extra key, and refused at
  runtime too). It takes the set `Guards.declare` returned, not a copy of it.
  A body that returns an Effect needing services makes them the Policy's
  requirement, which `Policy.provide` supplies.
- `unguarded` is required: `'deny'` refuses a surface with no rule, `'allow'`
  lets anyone.
- `policy.decide(guard, { principal, interaction, row })` is an
  `Effect<Decision>`; a visitor is `Option.none()` and passes no row guard that
  reads the principal (one over the row alone, such as `published = true`,
  holds for anyone).
  Every rule is judged over the row as stored (`StoredRow` of
  `foldkit-remote-server`), never over what its reader is shown, where a link to
  a hidden row is `null`. A Source or writer of your own says `judges: true` and
  answers `stored: StoredRow.read(row, judged)` from the same query, or it is
  refused where the server is made.
- Two members stored in one column (`authorId` and the relation `author`, or two
  fields) are one value: a read or a write by either name is held to the rules of
  both. `bind` reads which from the table; a Source or writer of your own says
  `sharedMembers`, or the rules of the name not used are not asked. `may` answers
  each name by its own rules.
- `Decision` is `boolean | { allowed: false; reason }`. `G.inputOf(user)` is
  the principal's fields as query inputs, encoded.

## Attaching

To check whether someone allowed to update a row can also read a particular
member, call `GuardCheck.policy(Todo, 'ownerId')` on the Entity returned by
`Guards.attach`. `GuardCheck` comes from `foldkit-guard/check`, an entry of its
own because the prover behind it is large: use it in a test or a development
script, not in a page. The `consistent` verdict is false for a provably unreachable
Update. An unknown `consistent` verdict leaves reachability open. A true
`implication` means every allowed Update on a valid row also
passes the row and member Read rules. Check both verdicts because an
unreachable Update implies any Read.

For an undecided implication, pass the report's `definition`, then its rules
`definition.rules.Update` and `definition.rules.Read`, to `policyImplies` from
`@doeixd/metakit/prove` in a test.
The checker understands comparisons of row fields that always hold a number,
and state invariants over them. It can leave a result unknown when it depends
on a server-only check, a related row, a field that may be null, absent or
NaN, or an expression it cannot translate. Runtime authorization still uses the
attached rules on every request.

- Default refusals: a row Read is not found, a member or relation Read is
  omitted, a write is forbidden. `Guards.on(guards, Guards.redact(value))` and
  `Guards.explain(reason)` choose another.
- `Guards.all(a, b)` is a conjunction; `Guards.inherit('project')` makes a
  row's Read its `one` relation's Read; `Guards.anyone` lets anyone.
- A member the Entity lacks, a row guard over another Entity, a guard of
  another set, a mistyped redact or a misspelled interaction is a type error.
- The result is the same Entity (metadata only); attaching twice appends. It
  also declares `ReadFilter` (what the row's Read rules read), so Remote
  fetches a list, rather than placing a row it does not hold, on a change to one.
- The rules travel on the returned descriptor. Every seam that enforces them
  (`GuardServer.writer`, `filter`, `memory`, `mutation`, `GuardDrizzle.visible`,
  `GuardSync.document`) throws where it is built when given a descriptor
  without them of a guarded Entity (`Todo carries guards on another descriptor
  of it; pass the one Guards.attach returned`). Rules are still declared over
  the bare one (`guard.row(TodoFields, …)`). Code of your own that decides
  from the guards what is safe reads them with `Guards.enforced(Todo)`, which
  throws the same way; `Guards.attached` answers "none" for the bare one, and
  `Guards.matrix` prints it as `Todo: guards on another descriptor`.
- A relation's Read rules are guards over the parent row: where they refuse,
  the relation is withheld, like a member.
- `Guards.matrix([Todo])` prints every surface; `Guards.guardFields(Todo,
  'Read')` names the row's own members a row interaction's guards read, not
  what a path or an exists reads of another row.

### Rules over who asks and over other rows

- `{ viewer: UserRow }` in `declare`'s options names the Entity each principal
  is a row of (by `key`), so a rule reads who asks:
  `guard.row(Post, () => Expr.eq(Post.relations.author, Expr.viewer(UserRow)))`
  (a `one` relation compares as the id it points at). A set without `viewer`
  refuses such a rule. `Policy.viewer(principal)` is that ref:
  `RemoteServer.make({ viewer: Policy.viewer })`.
- A rule per case of a variant Entity is a row guard over `Expr.is`
  (`guard.row(Domain, p => Expr.is(Domain, 'Available', ({ price }) =>
  Expr.lte(price, p.budget)))`): false on another case's rows.
- A row's `Read`, `Update` and `Delete` rules may reach other rows (`Expr.path`,
  `Expr.exists`, a path from the viewer); SQL reads them as stored. Update and
  Delete rules are judged in the write's statement (remote-drizzle's `writer`,
  whose `requires` the guard fills; another writer throws when guarded). An
  Update rule is judged again over the rows the write left: one that fails then
  is undone and `Forbidden`, so a move to another parent lands where the rule
  holds under both, and a new link to a row that is not there is `Forbidden`
  too. That needs a driver with transactions (not `neon-http`). A clear
  (`onDelete: 'setNull'`) is judged as such an update of the row it unlinks: the
  whole delete is undone where a row it leaves fails its rule. So a rule that reads
  the link refuses the clear, unless the relation says `authorizedBy: 'parent'`. `may` leaves the interaction out. `Guards.attach` refuses such a rule on `Create`, `Write`,
  a member, relation, named interaction or `always`, judged over one row.
- A path or an exists may come back to a table it has been through (a folder by
  its parent folder). A rule through a relation not stored on its owner's own
  table, or over an Entity not bound beside it, is refused where `source`,
  `query` or `GuardServer.writer` is made, naming the rule.
- Such an Update or Delete rule (and one of a row a delete takes or unlinks)
  decides from a row a concurrent write can change. SQLite, D1 and
  `writer(binding, { isolation: 'serializable' })` over Postgres hold every one.
  Over Postgres at read committed the writer locks the rows an Update rule read
  until it commits, which needs the database user's `UPDATE` right on each table
  the rule reads; `RemoteServer.write` refuses, where the write is registered,
  an Update rule that can hold because a row is missing (`not` over an `exists`,
  `isNull` of a path) and every Delete rule over another row, naming the guard,
  the part of the rule and what to do.

## On the server

- Who is asking: `RemoteServer.handlers(server, G.Principal)` reads it per
  call; authentication provides it per request
  (`Effect.provideService(G.Principal, principal)`, or `foldkit-auth`'s
  resolver, [auth.md](auth.md)). The principal is an `Option`: none is a
  visitor. Give a live hub `{ key: Policy.keyOf }` (every field the rules may
  read, so a changed claim is not shared) so two requests by one person share
  a re-read. On the client, scope a cache snapshot by `G.key(user)` and
  `Data.forget` on sign-in or sign-out.
- A body may need a service (`Effect.map(Memberships, …)`). The read seams
  (`GuardDrizzle.visible`, `GuardServer.memory`, `GuardSync`) take a Policy
  needing nothing: `Policy.provide(context)` gives one, once at startup, and
  a seam built from it counts as built from `Policy` for `validate`.
  Per-request facts belong in the principal.

### Reads

- A guarded read is never kept by `serveFetch`'s `cache` (#428): each read
  seam is a Source rule (`visible`, `filter`, `readable`), a function of the
  principal the server cannot read, so even a rule over the row alone keeps
  the read, and any page that made it, private.
- `foldkit-guard/drizzle`: `GuardDrizzle.visible(Policy, [Todo, Project])`
  gives each binding's `visible` (`bind(..., { Todo: { table, visible:
  visible.Todo } })`); an inherited Read compiles to a subquery, checked
  (listed, ruled, no loop) when built, its primitive operators against the SQL
  table passed as `{ operators }` (`bind`'s). Member and relation Reads are the Source's
  `filter`: `source(Db.Todo, { filter: GuardServer.filter(Todo, Policy) })`.
- `foldkit-guard/server`: `...GuardServer.memory(Policy, [Todo, Project])`
  spread into `RemoteServer.memory` enforces row and member Reads, inherited
  Reads included; `GuardServer.filter(Todo, Policy)` is a Source's `filter`
  for member Reads. It throws where it is made for an Entity whose Read rule
  reads another row (a path, an exists): a memory server judges each stored
  row alone, so serve such an Entity through `GuardDrizzle.visible`.
- Each subpath also exports its namespace's members by name
  (`import { filter, memory } from 'foldkit-guard/server'`). A Worker bundled
  by esbuild (Wrangler) keeps every member of a namespace it imports by name,
  so a Worker imports the members it calls; a page's bundler keeps only the
  members read either way.
- Underneath: `Policy.readable(Todo, principal)` decides every principal guard
  and returns a `Condition` over the row (`Always`, `Never`, or row guards
  joined by and/or, plus inherited Reads); `Condition.holds(condition, values,
  Policy.inputOf(principal), inherit, Policy.operators)` runs it over stored
  values, the row guards' primitive operators by the policy's table
  (`GuardPolicy.implement(G, bodies, { operators })`, `Operators.kernel` by default). Each
  rule of a list is judged alone and one that holds is enough, in memory as in
  SQL: a guard that is refused (text holding a NUL, NaN, a sum past the safe
  integer range), that one row cannot judge, or that reads a principal's field
  holding a NUL or a non-finite number does not hold, nor does what
  `Guards.all` joins it to, and a rule beside it still may. The server's log
  names such a field: for "no limit" use null, never `Infinity`.
  `Condition.residual(condition, values, input, operators)` decides it as far
  as one row can, keeping the row guards that read another row (what a
  writer's `requires` then judges); `Condition.decided` reads `Always`/`Never`
  off it, and `Condition.reachedFrom(condition, { entity, id })` names what
  those guards read of the row written (a path from the viewer's, where it is
  theirs).
  `Policy.readMembers(Todo, principal, members)` gives each ruled member's
  condition and its refusal (`Omit` or `Redact`);
  `Policy.writable(Todo, principal, 'Update' | 'Create' | 'Delete' | Archive.key)`
  is `{ condition, deny }`; `Policy.writeMembers(..., 'Create' | 'Update')` and
  `Policy.linkable(Todo, principal, 'project', 'Link' | 'Unlink')` likewise.

### Writes

- Declared writes: `RemoteServer.write(EditTodo, GuardServer.writer(Todo, Policy,
  writer(Db.Todo)))` checks a declared write before it lands (row rule over
  the row as it is and, for an update, as it would be; each member's and
  relation's own, an update's member and `Link` rules also over the row after
  with that one change undone, so each change is judged given the rest of the
  write, an `Unlink` over the row before alone; a create over what it proposes, an unset field matching no
  guard), refuses as `Forbidden` (a visitor as `Unauthenticated`, so a
  durable write waits for a sign-in), and answers as the writer now sees the row:
  a row the write hid from them in `deleted`. The binding needs `visible`. A
  delete that cascades holds each row it takes to that row's own `Delete`
  rule, for the same person, in the writer's statement before anything goes:
  one refused, and the whole delete is `Forbidden` ("It would delete a Like
  you may not delete"), naming the Entity, never the row. Give each child's
  guarded Entity: `GuardServer.writer(Post, Policy, writer(Db.Post), {
  children: [Like] })` (one missing, or one nothing judges, is refused where
  it is made); a relation declared `authorizedBy: 'parent'` takes its rows, or
  clears their links, unjudged, and its Entity is left out of `children`. A held `may` refusing a taken row's `Delete` refuses the delete
  on the page too.
- Who owns a new row is the Entity's to say, not the writer's:
  `Entity.sets({ ownerId: Expr.viewer(UserRow), createdAt: Expr.now }, { on: 'create' })`, and
  `RemoteServer.write` sets them before the rules run, so a rule over the owner
  holds of the creator. A create of a taken id is refused alike whatever the
  row holds; only a ledgered writer answers a retry, by its operation, with
  the row and its own time.
- Pass `revision: 'revision'` (a field stored as a number, which the writer
  moves on with each write it lands) so an update or delete lands only on the
  revision its rules were decided over, decided again if the row moved; an
  input may `expect` only that field. A change that does not move it (a
  handler, raw SQL) is not seen, unless the table carries
  `revisionTrigger(binding, 'revision')` (`foldkit-remote-drizzle`, run with its
  migration), which moves it on every other update. Without `revision`,
  `GuardServer.validate` reports an update, or a delete of an Entity something
  updates (never an insert), as an `UnpinnedWrites` diagnostic to its `diagnostics?`
  option (default: the log). With `revision` the guarded writer `pins`, so under a
  ledger a real-number increment or a computed assignment needs no `expect` of its own.
- A computed field needs its member's Update rule, and its rules judge the row
  `Write.apply` works out by the writer's table (`EntityWriter.operators`),
  which the writer writes. An operator refusing a computed value refuses the
  write with a fixed message and reports `ComputeRefused` through
  `Diagnostics.report`. A `when`, an `expect` or a computed assignment over a
  member with a Read rule is refused by the writer itself, and by `validate`
  at startup.
- An Entity's invariants (`Entity.invariant`) are not rules: the writer judges
  them after the rules, so neither grants the other, and one reading a
  Read-ruled member is refused as `Invalid` naming no invariant.
- Handlers: `GuardServer.mutation(ArchiveTodo, { entity: Todo, policy: Policy,
  interaction: Archive.key, id: input => input.id, source: source(Db.Todo) },
  ({ input, row }) => …)` checks the row's rule for that interaction over the
  row as its writer sees it before the handler runs, and reads its answer's
  rows back as the writer now sees them; what it writes is its own to check.
  It refuses as `Forbidden`, or a visitor as `Unauthenticated`, as the writer does.
  An `id` answering an `Option` (`Schema.OptionFromNullOr` in the input) is
  create-or-edit: `none` is checked against `Create`. It throws where it is
  made when the interaction's rule reads another row (a path, an exists): the
  check reads one row and runs no statement, so land such a write as a
  declared one through `GuardServer.writer`.

### Checked at startup

`GuardServer.validate(Policy, { entities, domain, server })` throws for:

- a guarded Entity whose Source, or a query listing it, lacks the rule or
  filter the guard seams built for it (a hand-written Source would serve every
  row); every guarded Entity needs both;
- a declared write of a guarded Entity not landing through its
  `GuardServer.writer` (a handler cannot be checked), or one whose interaction
  has no rule under `unguarded: 'allow'` (give it one, or `[Guards.anyone]`);
- a query whose body filters or orders by a member with a Read rule, a member
  of a row it reaches through a path or an exists included: its answer would
  tell what the member hides;
- a `many` relation, a count or a `Derived.exists` answered from a member with a
  Read rule (`Project.notes` or `noteCount`, from a hidden `Note.project`) that
  has no Read entry of its own: give it a rule, or `Read: [Guards.anyone]` where
  everybody may ask for it. That entry does not open the link: a Drizzle source and
  `GuardServer.memory` list and count only rows whose `project` the reader may read
  (through a table between, only by rows there they may see), unless the source says
  `discloses: [Note.relations.project]`. A hand-written Source names what each list is found by with
  `through: [{ member: Project.relations.notes, from: [Note.relations.project] }]`, and
  is refused while it says nothing of a list a Read rule may bear on (`from: []` for none);
- a field a Source declares `shared` when a Read rule (rows', `always`, its
  own, a relation target's) could tell its readers apart, and a Source sharing
  `may`;
- a live Source over a guarded Entity that does not read through its checked
  Source (a live hub, or `pollLive` over that Source, passes), a served query
  the domain does not declare, and a seam built from the Entity before
  `Guards.attach` (seams are matched by attachment, not name).

## `may`: a hint for the UI

`TodoFields.pipe(Guards.attach(G, { … }), Guards.may)` adds a derived member
`GuardServer.filter` answers per row (over Drizzle, bind it `derived: { may: {
supplied: true } }`). Select `may: true` and read it with
`May.can(may, Archive.key)`, `May.canSet(may, Todo, 'ownerId')`,
`May.canLink(may, Todo, 'project', 'Link')`, and `May.reason(may, 'Delete')`
(an `explain`'s sentence for a refusal, else none).

`may` says one of three things of a row interaction: yes, no, or nothing, where
its rule needs a hidden or redacted field or another row. `May.answer(may,
'Update')` is the three as a metakit `Verdict` (`True`, `False`, `Unknown`). `May.can` is true only on a
yes and `May.refused(may, 'Update')` only on a no: hide or disable on
`refused`, so what was not said stays live and the server decides it.
`May.locks(Todo)` (`Crud.editor`'s `locks`) locks a key only where the row's
`Update` or the key's own rule said no, and `GuardAgent` refuses only a no.
`canSet` and `canLink` are true only where the row's `Update` said yes.

- For a row the client writes, Remote foresees it from the shared rules before
  the answer, where principal guards, the principal's fields and what the store
  lacks cannot change it; otherwise it waits for the server.
- A held `may` that says no (row `Update`/`Delete`, a written member, a
  relinked relation) has `Data.mutate` refuse the write where it is made, with
  `Forbidden`. The server leaves out of `may.row` an interaction whose rule
  reads another row, which one row cannot decide (the write's statement does),
  so it refuses nothing, locks no editor key and hides no agent capability.
- Threat model: `may` is a UI hint; enforcement is server-only. The server
  never reads `may` from a request, so a stale, foreseen or forged yes is
  refused when written. A row the reader cannot see is read, `may` and all,
  as one that does not exist. `may` names the same keys for every reader
  (the shared declaration's); `reasons` is only an `explain`'s sentence,
  which ships in the bundle anyway: never name another person, an id, or the
  rule's logic in it. `serveFetch` answers `no-store`; SSR pages set their own
  `private, no-store`.

## Other seams

- `Me`, the visitor as an Entity: `const Me = Guards.me(G, { interactions: {
  [OpenAdmin.key]: [G.isAdmin] } })` in shared code, `GuardServer.me(Me,
  Policy)` among the server's Sources (`RemoteServer.make({ entities:
  [GuardServer.me(Me, Policy), …] })`), with `Me` left out of the rows' domain. One row, `me` (`ME`): `signedIn`, `key`
  (`Policy.key` of the principal; none for a visitor), `may`. Its Read is
  `Guards.anyone`, its writes nobody's. Read it as any row for nav links,
  "who am I", and route-level `may`; `Remote.forget` on any change of principal
  drops it. `key` is shown to its own principal: an id, never a token.
- Sync: `foldkit-guard/sync`. `GuardSync.document(ProductEdits, { readers: [G.isStaff] })`
  (refused at definition when an edit could reach a reader its rows hide it from,
  or when the row's `Update` rule reads another row, which an edit admitted over
  the one row read cannot judge);
  `authorize: { EditedProducts: GuardSync.authorize(Policy, Edits) }` under the
  journal's lock (principal guards only); `journalExchange({ …, opens:
  GuardSync.opens(Policy, Edits, principal), admit: GuardSync.admit(Policy, Edits,
  { principal, source, changesOf }) })` reads each edited row before the journal,
  judging the row's `Update` over it as it is and after the edits, and each changed
  member's over it as it is and after the edits with that member's own undone.
- Uploads: `foldkit-guard/media`'s `GuardMedia.uploadPolicy(Policy, { resolve, Upload: [G.isEditor],
  DescribeUrl: [G.isAdmin] })` is `foldkit-media`'s `UploadPolicy`: principal guards per route
  (any one allows; a route not named admits nobody; a row guard is a type error), for who
  `resolve` (Remote's resolver, `AuthServer.resolver`) says is asking, read from the headers
  alone. A resolver failure is a `401`, a refusal a `403`, each its kind only. `Policy` needs no
  service (`Policy.provide`).
- Agents: `foldkit-guard/agent`'s `GuardAgent.authorize(Archive.key, ({ input,
  model }) => Data.get(TodoRow, input.id).read(model))` and
  `GuardAgent.available(...)` gate a capability on the row's `may` (refused
  until the row is read and where `may` says no, allowed where it does not
  say; an explained refusal is the agent error's message);
  `Agent.forApplication(App).withPrincipal(G.Principal)`.

## How Guard works as a constraint system

Guard, `Expr`, and `Laws` share one typed expression tree (`Guard and from/when and invariants and Schema`):

- **Two-step reduction (`Policy.readable` / `writable`):** principal guards decide once per request into `Always` or `Never` and simplify the `Condition` tree; only surviving `RowGuard`s reach SQL (`GuardDrizzle.visible`) or memory (`Condition.holds`).
- **Partial evaluation & residualization:** `Condition.residual` decides single-row guards immediately and leaves only cross-row guards (`Expr.path`, `Expr.exists`) for the write's SQL statement. `Condition.judge(condition, row, rows)` judges partial client rows with metakit and returns a `Verdict`: `Unknown` for a rule over the principal's fields, an inherited Read, or a row or field the client lacks, and for a yes beside any of them; `False` for a condition known to be false, null or refused, the refusal as its `witness` (a `Node.Refusal`), so `may` foresees a refusing rule as not allowed, as the server decides it. `may`'s prediction decides principal guards both ways and stands only where every rule is decided and both agree.
- **Structural safety guarantees:**
  - `GuardServer.writer` checks `Update` row rules on **both `before` and `after`** (blocking privilege escape), checks each member/`Link` rule on `after` with that one change undone, checks cascading `Delete` child rows in the same statement, and pins writes with `revision` (retrying up to 3 times on concurrent edits).
  - `GuardServer.validate` and `GuardServer.writer` block hidden-field side channels: queries cannot filter/sort by Read-ruled members, writes cannot read them in `when`/`expect`/`compute`, and invariant failures over them return generic `Invalid`.
  - `May.answer` is three-valued (a metakit `Verdict`); disable UI only on `May.refused` so undecided actions stay live for the server.
- **Authority stays separate from validity:** `Entity.invariant` and `Laws.check` never assume discretionary Guards as hypotheses. Guards are alternatives (`[isOwner, isAdmin]`) that change with roles; invariants hold for everyone (`Forbidden` vs `Unmet` vs `Invalid`).

## Known traps

Met in applications on this stack: what failed, and what to do instead.

- **A Source's `read` is not what a reader may see.** The handlers apply
  `authorize` and `filter` around it, so a member's Read rule lives outside
  `read`, and a live loop that called `read` itself sent a withheld member in
  every patch while the Source passed `GuardServer.validate`. Anything that
  reads to send reads through `RemoteServer.readAs`, as `pollLive` does
  ([#264](https://github.com/doeixd/foldkit-plus/issues/264)).
- **A page render is a navigation**: the resolver that reads its principal
  needs `requests: 'navigation'`, or every signed-in page renders for a
  visitor ([auth.md](auth.md)).

Worked app: [examples/chirp](https://github.com/doeixd/foldkit-plus/tree/main/examples/chirp)'s
`src/guard.ts` (a post is written by its author or an admin), enforced in
`src/server/server.ts`.

See the [How Guard works guide](https://github.com/doeixd/foldkit-plus/blob/main/docs/guard.md) and the [README](https://github.com/doeixd/foldkit-plus/blob/main/packages/guard/README.md).
