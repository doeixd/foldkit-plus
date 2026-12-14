# Second security review of the history design (W12 item 63), 2026-12-14

**The problem.** A history is a file that says "this machine started here, was sent these messages, and this happened". It is stored, posted between a browser and a server, kept as a test and loaded back. The first review (`d72ab1aa1`) found four ways the first draft let a file's author install a state no rule checked, or let a secret or another person's data out. The design was revised (`fbcdf9d31`). This review asks again, from scratch, the same two questions of the revised note: what private data can end up in a history or in the answer to checking one, and what can someone do by handing the application a history they wrote.

**Scope and method.** The subject is [`metakit-history-DESIGN.md`](../../metakit-history-DESIGN.md) at `fbcdf9d31`, read with `packages/metakit/docs/semantics.md` §6, rows 153, 184, 192, 248 and 249, the first review and Effect 4.2's `Schema.Redacted` (`node_modules/.pnpm/effect@4.2.0/node_modules/effect/src/Schema.ts:16813-16886`: the declaration's representation id is `effect/schema/Redacted`, and its `toCodecJson` annotation is a per-declaration link). No code exists and no probe was run; every claim about the design is a reading of the note, cited by section. Severity, as in the first review: **High** means a secret or another principal's data leaks, or a state is installed without its checks, through the API the design documents; **Medium** needs a second mistake or an unusual deployment; **Low** is hardening.

**Result.** 2 High, 7 Medium, 3 Low. Of the original Highs, H1, H2 and H3 hold (H1 and H3 with Mediums below that make them fail closed); H4 does not hold: confining the runner fixed what the runner can reach, but `verifyFrom`, the form the revision added for servers, answers the caller with values computed from the server's own state.

## The original Highs

| | What it was | Held? | Why |
|---|---|---|---|
| H1 | `replay` installs any state a file names | **Held**, with M1 | Decoding gives `Claimed`; `replay`, `cut` and `adopt` take `Trusted` only, by type (§5, law 7); every replayed state is checked against the Schema and invariants; chains link by `previous` and by start (§4). What remains is who may make a `Trusted`: `History.Store` is any value the application writes, and nothing stops one over data a client wrote (M1). |
| H2 | `Raw` bodies and refusal prose hold secrets | **Held**, with M5 | A recorder never writes `Raw` (§2.2: decoding refuses `Raw` outside `Authored` and `Rejected` outside `Recorded`); no prose is stored (§2.3). A gap remains for a body that decodes but whose input check refuses, and for `UnknownMessage.tag` (M5). |
| H3 | Effect's codec writes a `Redacted` value in plain | **Held**, with M3 and M4 | The marker is in the Schemas of the history, of `Verification` and of a `Witness`, at the depths §2.6 lists, decoding only at a redacted node, and law 8 tests that no byte holds a secret. The rewrite is written as a list of positions, not as a rule that fails closed (M4), and the codec that carries values to an out-of-process host is not said (M3). |
| H4 | `verify` on a server leaks the server's data | **Not held** | The runner is confined (scratch SQL, declared `History.Foreign`, supplied values from the receiver, `Differs` with compared fields only). But under `verifyFrom` the compared fields are computed from the receiver's state, and the result hands them back (new H1). |

## High

### H1. `verifyFrom` answers the caller with the server's own values, and is a free oracle on its state

**Scenario.** §6 makes `History.verifyFrom(history, runner, { start, supplied })` "the receiver's form", and says checking a client's sequence on a server is `verifyFrom` "with the server's state and supplied values". A bank root keeps, beside the caller's account, fields the caller may not read: a fraud score, another account's balance in a shared ledger, a server-only `limit`. The client posts a `Claimed` history.

1. **The start comparison returns the server's values.** The receiver's state "must equal the history's start or the run is `Differs` at `'start'`". `Differs` holds "for an admitted step, each place whose two values differ, with both values" (§6); nothing narrows that for `'start'`. The client posts a start with zeros everywhere and receives every place of the server's state that is not zero, with its value. `History.forCaller`, which `verifyFrom` returns, drops hashes only.
2. **An entry's comparison returns what the step computed.** A client posts one `Sent` entry whose `Admitted` outcome has no writes. The runner, stepping the server's state, writes `state.lastScore := state.fraudScore + 1`; every place it wrote differs from "the state before plus the recorded writes", so `Differs` returns each with the runner's value. A record the step emits is returned the same way ("the first record that differs").
3. **Even without values, each run is one guarded bit, with no consequence.** Admitted against refused is told apart (`Agreed` against `Differs` at that entry, with `Guard`'s `answer`). A real dispatch of `CheckPin` increments `state.attempts` and locks the account after three; `verifyFrom` never commits, so the lockout never fires. A plain `Int` PIN, or any guard comparing an input with server-only state (`input.amount <= state.otherBalance`), can be searched for at the server's request rate.
4. **The file chooses the mode.** `mode` is read from the header (§2.1), and nothing in §6 says `verifyFrom` refuses `host`. A posted history in host mode runs answer arms and internal arms the client can never send, whose guards were written for the host, and the points above return what they compute.
5. **Differing supplied values are "reported in the result"** (§6). If the report carries the receiver's value, a client that sends a wrong session id learns the server's.
6. **`History.Foreign` is "a set the caller provides on purpose"** (§6); a server that provides its real implementations so foreign arms are not `Unsupported` reruns them with the file's inputs and returns their results by 2.

**Design sections.** §5 (the operations table), §6 ("`verifyFrom`", "Where `verify` runs", `Differs`, `History.forCaller`), the decision row's point 7.

**Fix.**
1. Say what `verifyFrom` may reveal, as a rule: **no more than dispatching the same commands as that principal would.** Then derive the rest from it.
2. `verifyFrom` takes no start from the file. The run starts from the receiver's state; the file's `start`, if present, is ignored, or the receiver passes a projection (`{ state, visible }`) and only the places the caller may read are compared.
3. `verifyFrom` always dispatches in client mode (`Machine.dispatchClient`), whatever the header says; a host-mode file is refused before any step.
4. Its result is its own type, `Verification.ForCaller`: `Differs` holds the entry index and the compared field names, never a value; a differing supplied value is named by its field, never with the receiver's value; a differing start has no places. `forCaller` is that projection, not a hash filter.
5. A guard's answer is itself what a caller would learn by dispatching, so `verifyFrom` must cost what a dispatch costs: the note says it is subject to the same rate limits and authorization as dispatching the commands, and that state-kept limits (an attempts counter) do not apply to it, so an application whose guard compares an input with server-only state must not expose `verifyFrom`. Better still, drop "checking a client's sequence on a server" as a documented use: a server that wants to know what a client's commands do dispatches them, with every check, and returns the authoritative outcome.
6. Under `verifyFrom`, `History.Foreign` accepts only stubs and recorded results (a separate type from an implementation layer), so a server cannot hand it its real implementations.
7. Add to "Done when": a `verifyFrom` whose start differs returns no value of the receiver's state; one whose entry differs returns no runner value; a host-mode file is refused.

### H2. `History.export` cannot withhold a keyed row's key, and names only state places

**Scenario.** A shared-document root keeps `members: Arr.keyed(Member, by email)`. A support engineer exports a recorded history for a bug report with `History.export(history, policy)`, allowing only `title`. §7 promises "every place outside it is withheld exactly as a redacted one is". But a keyed row's key is in the place itself: every `ObservedWrite` path (`members[key = "bob@example.com"].role`), every `keyed-insert`, every `Invalid.at` and `Unwritable.target` (§2.3) carries the key in clear, and keys cannot be redacted at all (`keyAdmission.ts:172-175`, cited in §2.3). So every other member's email, and which ones changed when, leaves in the report. The policy is also "an allow-list of places", which reads as state places: a message's input (the chat text, the address typed) and an emitted record's fields are not places of the state, and the note does not say whether the policy withholds them.

**Design sections.** §7 ("Leaving the process"), §2.3 (`Segment.Key` written by the codec), decision row point 4.

**Fix.** The export policy names input fields, supplied fields and record fields as well as state places, each by typed reference, and withholds everything else. A key in any place (write paths, `at`, `target`, `keyed-insert`) of a list outside the policy is replaced by a pseudonym: an HMAC of the key under a key made for that one export, so the same row keeps one name within the export and none across exports; or export refuses a history whose places hold keys outside the policy, naming them. `History.unmarked` lists keyed lists by their key Schemas too. Law 8 gains: no byte of an export holds a key or an input text outside its policy.

## Medium

### M1. `Trusted` is only as good as a `History.Store` the application writes, and the MAC binds too little

**Scenario.** §5 says only the module makes a `Trusted`, and that a `History.Store` is "a value the application provides". An application writes a store over a `saved_replays` table that its "share this session" feature lets users fill, or over a page's IndexedDB that the server later reads back. Every history it returns is `Trusted`, and `replay` installs its writes. The "would change it" line says a store that cannot authenticate "gives `Claimed`", but nothing in the API makes it.

Item 46's MAC is "over the segment's hash" (§5). The hash binds `previous` and the content but not the principal, the root or the chain's head: a writer of the store can move principal A's MAC'd segment under B's key (the start-equals-end check stops it only when the states differ, and empty or default states agree), or roll a chain back to an older segment that still verifies, restoring a state from before a debit. And §4's link check has no operation of its own: `replay(trusted)` takes one history, so a journal that replays its segments one at a time never checks a link.

**Fix (§4, §5).** `History.Store` has two makers the module owns: `History.Store.files(dir)` for build-time files, and `History.Store.authenticated(key, backend)`, which checks a MAC itself, so a backend returns bytes and never a `Trusted`. Any other store gives `Claimed`. The MAC covers the key id, the principal, the root, the segment's position and its hash; the store keeps an authenticated head (the latest segment's hash and position) so an old chain is refused. Name the chain operation (`History.replayChain(store, head)`), and make `replay` refuse a segment whose `previous` is some unless it is given that predecessor's end. The first retained segment after retention is accepted only by its MAC, not by a missing link.

### M2. The scratch SQL database is not confined by what the note says

**Scenario.** §6 says `Sql.runner` steps "inside a transaction it always rolls back, over tables seeded only from the history's start (temporary tables or a scratch schema)", with its own `Sql.VerifyClient`. (a) If the lowered SQL qualifies table names (`public.accounts`), or a guard reads a table the history's start did not seed, it reads and locks the real tables: rolled back, but the read is returned by H1 and the row locks stall real writes. Triggers, sequences and advisory locks are not rolled back. (b) D1, the project's own Cloudflare database, has no interactive transaction, so "a transaction it always rolls back" cannot be kept there. (c) Nothing says `VerifyClient` has fewer privileges than the application's client; providing it with the same connection string satisfies the type.

**Fix (§6).** `VerifyClient` is a separate database (an in-memory SQLite, a throwaway Postgres database), or a role with no grant on any application table; the note says which. `Sql.runner` refuses, as `Unsupported`, an arm whose lowering reads a table the start did not seed. On a database without a rollback-able transaction, `Sql.runner` runs only against a separate database.

### M3. The codec that carries values to an out-of-process host is not said

**Scenario.** `History.fromHost(host)` lifts a row 248 point 6 host, whose batch carries values "in the artifact's value codec" (row 249 point 4). §11 lists "the redaction rewrite" as one of "this note's two additions" to that codec. If the rewrite is in the shared codec, a host receives a marker where the state holds a secret, and every arm whose guard reads it answers wrongly (a `Differs` that blames the host). If it is not, the batch carries every secret in plain text across a process boundary, to a host that may run elsewhere, and a `Crashed` answer from that host is free text.

**Fix (§2.6, §6, §11).** Say that the rewrite belongs to the history's and the verification's Schemas only, not to the artifact codec. Say that a host batch carries plain values and is a boundary of trust: `History.fromHost` accepts only a host the application runs in its own trust domain, or `prepare` answers `Unsupported` for an arm whose footprint meets a redacted place. `Crashed` maps to a typed `RunFailed`, never its text.

### M4. The redaction rewrite is a list of positions, not a rule that fails closed

**Scenario.** §2.6 replaces "every `Schema.Redacted` node, at any depth (under `Option`, in a list, a keyed row, a union member, a class field, a record, an input, a supplied value, a record field)". Missing from the list: a `ReadonlyMap` or `ReadonlySet` holding a `Redacted` (declarations with type parameters, which the step accepts, semantics §6 step 6), a tuple element, a `Schema.suspend` (a recursive state), and an application's own `Schema.declare` whose `toCodecJson` writes a secret it holds (a `SecretKey` class). A rewrite that walks only the listed node kinds leaves the plain codec in place at the rest, and Effect writes the value (`Schema.ts:16879`). Separately, the marker `{ "_id": "metakit/Redacted" }` is an ordinary value of a struct with an `_id: String` field: at a union of `Redacted(String)` and such a struct, the marker and a real value encode to the same bytes, so one decodes as the other and two different histories share a hash.

**Fix (§2.6).** Make the rewrite total and fail closed: `History.schema(machine)` walks every AST node kind, through `Suspend` lazily and through every declaration's type parameters, recognises a redacted node by its representation id `effect/schema/Redacted` (so `RedactedFromValue`, labels and checks are covered), and refuses to build where a declaration it cannot look inside (a user `declare` with its own `toCodecJson`) could hold a secret, naming the place. Real data that has the marker's shape is escaped by row 249's `metakit/Escape` at every node, and law 8's generator places a `Redacted` inside a map, a set, a tuple and a recursive Schema, and an `_id`-shaped struct beside one in a union.

### M5. A body that decodes but fails its input check, and an unknown tag, are not covered by `Rejected`

**Scenario.** `Rejected` is written for "a body that does not decode" (§2.2, §7). A login body `{ email: "bob@example.com", password: <a Redacted of six characters> }` whose password fails `minLength(8)` is a well-formed message: the step refuses it as `Input`. The note does not say whether the recorder writes it as `Sent` (whose input is then "written by the arm's input Schema" although it is not a value of it, which a strict encoder refuses and a loose one writes field by field) or as `Rejected`. The plain-typed fields beside the secret are the case: an email that fails its pattern is exactly where a user pastes a password. And `UnknownMessage` stores `tag`, which is whatever text the client sent as `_tag`, unbounded except by the string limit.

**Fix (§2.2, §2.3).** A recorder writes every entry refused at step 1 (`Input`, `Supplied`, `Unreadable` at stage `Input` or `Supplied`) as `Rejected`, holding the arm's tag and the refusal's compared fields only. `UnknownMessage` in a recorded history stores no `tag` (the reason alone), or a hash of it. Law 8's generator covers a refused input whose plain fields hold the secret's text.

### M6. The copied-secret check does not say what an opaque term reads

**Scenario.** §2.6 refuses an arm where a write or emit field "whose read footprint meets a redacted place" targets a plain place. A custom operation, a foreign call or a `Transition.opaque` term passes its argument to code MetaKit cannot read: if its footprint is taken as its declared arguments only, `state.fingerprint := Ext.digest(input.password)` passes when the foreign call's arguments are recorded as footprint; if an opaque term's body closes over a value and has no footprint, the check sees nothing.

**Fix (§2.6).** Say it: a term whose reads MetaKit cannot see (opaque, or a foreign call whose arguments include any redacted place) is taken as reading every redacted place its arguments or scope reach, so its result may only go to a redacted place; a law with a foreign digest of a redacted input.

### M7. Evidence follows `verifyFrom` whatever it answered

**Scenario.** §5's table lets an evidence key cite "a `Claimed` one after `verifyFrom`". A `Claimed` history whose first entry holds a marker stops there and answers `Partial` with `compared: 0` (§6); one run by `Sql.runner` answers `Agreed` at `state-only`. Neither is evidence that the definition does what the file says, yet the rule cites "after `verifyFrom`", not "after a passing one".

**Fix (§5).** An evidence key cites a `Claimed` history only after `History.passed` (now: `Pinned` or `Unpinned`, `Agreed`, `full`), and records the runner's target identity; `Partial` is never evidence.

## Low

### L1. Core-only predicates are said of authored entries, not of every expression a file carries

§2.5 refuses foreign and custom operations and `Opaque` terms in an authored entry's predicates. A `Witness`'s `claim: Predicate { expr }` (§2.4) and header invariants are expressions from the file too, and `verify` evaluates the claim. **Fix (§2.4, §3):** decoding applies the core-only rule to every expression in a history, named once in §3.

### L2. `verifyFrom` has no budget by default

`verify` "takes a budget" (§6) and §3's limits have defaults, but `verifyFrom`'s signature has no budget and the note does not say a server's call gets the default. **Fix (§6):** `verifyFrom` requires a budget, or uses `History.Limits`' defaults with steps and evaluations capped, and its decoding limits are the defaults unless widened on purpose.

### L3. Absence at a redacted place that does not allow it

The marker decodes as absence (§2.6). A state Schema with `token: Schema.Redacted(String)` (not under `Option`) then has a decoded start that is not a value of the state Schema, so every recorded history of it fails to verify or replay, and a decoded `Witness` over such a state no longer stands. Applications will widen the type to make the feature work. Also, the rewritten node must decode the marker only, never a plain value, or a start comparison becomes an equality test against a secret. **Fix (§2.6):** `History.recording` refuses, naming the place, a state Schema whose redacted place does not allow absence (row 168's rule, made general), and the note says the rewritten node decodes the marker and nothing else.

## What the revision gets right

Claimed and trusted histories are types, not advice; a recorder never writes `Raw`; no prose is stored; redaction lives in the Schemas with no second encoder; `Differs` and `Failed` no longer carry the whole state or a driver's text; supplied values under `verifyFrom` come from the receiver; foreign operations under `verify` are declared; the runner's limits, budgets and `Partial` are named; `verify` of a `Claimed` history from its own start, with the reference or compiled runner, reaches nothing of the receiver's, so it is safe to offer. The findings above concern the one place the revision meets the receiver's data (`verifyFrom`), the one route out of the process (`export`), and who may make a `Trusted`.

## Proposed changes to the decision row

Point 4: the export policy covers inputs, supplied values and records, and pseudonymises keys outside it; the rewrite is total and fails closed, recognising `effect/schema/Redacted` at every node kind; real data shaped like the marker is escaped; every step-1 refusal is recorded as `Rejected`; a redacted state place must allow absence. Point 5: `History.Store` has two makers the module owns, and the MAC covers key id, principal, root, position and hash with an authenticated head. Point 7: `verifyFrom` starts from the receiver's state, dispatches as a client, returns `Verification.ForCaller` with no values, takes stubs only for foreign operations, has a budget, and reveals no more than dispatching would; evidence cites a `Claimed` history only after `History.passed`. Point 8: `VerifyClient` is a separate database or a role with no grants; `fromHost` is a boundary of trust. "Done when" gains the tests named in H1 and H2.

Since this review found Highs, a third review of the next revision is owed (`reviews.md`).
