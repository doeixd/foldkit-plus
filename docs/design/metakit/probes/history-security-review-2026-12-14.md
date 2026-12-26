# Security review of the history design (W12 item 63), 2026-12-14

**The problem.** A history is a file that says "this machine started in this state, was sent these messages, and this is what happened". The design ([`metakit-history-DESIGN.md`](../../metakit-history-DESIGN.md), commit `789494b16`) means it to be stored, posted between a browser and a server, kept as a test, and loaded back. Anything that is stored or posted can be read by the wrong person, and anything that is loaded back can have been written by the wrong person. This review asks two questions of the design: what private data can end up inside a history, and what can someone do by handing the application a history they wrote themselves.

**Scope and method.** A security review in the sense of [`reviews.md`](../reviews.md): untrusted input crossing a boundary, authority, and shared storage. No code exists; the subject is the note at `789494b16`, read with `packages/metakit/docs/semantics.md` §6, rows 153, 167, 168, 184, 192, 249, 250 and 251, `Machine.applyObserved` and `reviveAgainst` as they are today (`packages/metakit/src/transitionObserve.ts:315`, `transitionObserveSchema.ts:374`), and Effect 4.2's `Schema.Redacted` (`node_modules/.pnpm/effect@4.2.0/node_modules/effect/src/Schema.ts:16813`). Claims about Effect come from reading that source; no probe was run. Severity: **High** means a secret or another principal's data leaks, or a state is installed without its checks, through the API the design documents; **Medium** is a weakness that needs a second mistake or an unusual deployment; **Low** is hardening.

**Result.** 4 High, 8 Medium, 3 Low. The two themes: the design treats a decoded history's contents (its start, its writes, its origin tag, its pins, its supplied values) as facts when they are claims made by whoever wrote the file; and its redaction rule covers one route a secret takes (a value at a place typed `Schema.Redacted`, encoded by MetaKit's own walk) while a secret has at least four others.

## High

### H1. `replay` and `cut` install any state the file's author chooses

**Scenario.** A bank machine keeps `{ a, b }` with a guard `a >= amount`. An attacker posts a `Recorded` history: `start: { a: 1_000_000, b: 0 }`, or a real start followed by an entry whose `Admitted` outcome writes `a := 1_000_000`. Its `pins` are the real executable hashes (they are not secret: `Drifted` prints them, L1). `History.replay` folds the writes with `Machine.applyObserved`, "runs no rule and loads no transition" (§4), and returns a state every Schema accepts, which no step ever produced. Row 167 names replay's uses as "time travel and replica catch-up", and §8 names item 14's resume law and the journal as consumers: each is a place where the result becomes the application's state. The guard, every `Invalid` check after the first, every policy rule: none ran.

**Why the design allows it.** §2.6 says "a stored history is untrusted input" but its only defence is decoding limits and no code. Decoding proves each value has the right shape; it cannot prove the writes came from a step. Nothing says who may call `replay`, nothing distinguishes a history the application wrote from one it was handed, and §3's segment link is a hash of the previous segment, not a check that this segment's `start` equals where the previous one ended.

**Fix to the design (§2.6, §3, §4).**
1. State the trust rule as a rule of the API: **`replay` and `cut` are for histories the application itself wrote and kept in a store it controls**, never for a history from a request body, a shared file or a client. A history from anywhere else may only be `verify`ed, from a start the receiver supplies (below).
2. Make that rule a type, not advice: decoding gives `History.Claimed<M>`; only the recorder (`History.record`) and a store the application provides (which may authenticate entries with a MAC under a server key, by key id, over the history's hash) give `History.Trusted<M>`. `replay` and `cut` take `Trusted` only. This follows the same pattern as law 7 (no implicit adoption) and is checked the same way.
3. `verify` gains a form `History.verifyFrom(history, runner, start)` where the receiver supplies the start (its own current state) and the history's `start` must be equal to it, or the result is `Differs` at entry 0. A client-posted sequence then proves only "these commands, run on my state, give this".
4. Replaying a chain checks that each segment's `start` equals the replay end of the segment its link names, and refuses the chain at the first break.
5. Every state `replay` gives is checked against the state Schema and the header's invariants (as §6 step 6 checks a step's state), so a decoding gap cannot install an invalid state either. This does not make an untrusted replay safe (a Schema-valid state can still be one no step reaches) and the note should say so.

### H2. `Raw` commands and refusal prose carry secrets in clear

**Scenario A (`Raw`).** A login arm's input is `{ email, password: Schema.Redacted(Schema.String.check(minLength 8)) }`. A user types a 6-character password; the body is not a valid `Login`. A recorder must store this entry, and the only kind that holds an undecodable body is `Raw`, "a message stored as the JSON it was" (§2.2). No Schema decoded it, so §2.6's walk never finds the `Redacted` place, and the password is written verbatim. The same holds for every body with a typo, an extra field, or a tag no arm has: exactly the bodies a user's real password is most likely to be in when they mistype.

**Scenario B (prose).** §2.3 says a refusal's `detail`, `Unwritable`'s `detail` and `Unreadable`'s `kind` are "carried, so a log reads well". An `Input` refusal's detail is worded from Effect's parse issue. Effect's JSON codec for `Schema.Redacted` is a link to the inner Schema's codec (`Schema.ts:16869`), so a check failing on the encoded side reports the plain encoded value, and Effect's formatter prints an issue's actual value (`got "hunter"`). An `Evaluation` refusal from a value (`unsafe-integer` over an amount, `unmatched` over a subject) can name the value too. A guard over a secret (`Eq.is(input.code, state.expected)`) does not put the value in the record, but any future refusal that quotes its operands would.

**Fix (§2.2, §2.3, §2.6).**
1. **A recorder never writes `Raw`.** `Raw` is an authoring kind only (`sendRaw`, for tests). When a recorded body does not decode, the recorder writes a `Rejected` command that keeps the tag (if it names an arm) and the refusal's compared fields (§2.3's right column) and nothing of the body. `verify` reports such an entry as skipped with its own reason. `replay` is unaffected (a refused entry writes nothing).
2. **Prose is not stored in a recorded history.** Store only the compared fields; a reader that wants text words it again from the fields. If the note keeps prose for logs, then prose must be produced by a formatter that prints no value (Effect's formatter can be given one), and a law: for a generated machine whose every input field is `Redacted`, no byte of a recorded history (prose included) contains any input's text.
3. Item 63's done-when already asks that "a redacted input appears in no byte of the encoded history"; extend it to a refused input, a `Rejected` body and every prose field.

### H3. The redaction marker is MetaKit's walk; every other encoding of the same values uses Effect's codec, which writes the plaintext

**Scenario.** `Verification` "is itself an Effect Schema, so the CLI prints it and a report stores it" (§4). `Differs` holds `expected` and `actual`: the runner's next state and emitted records, values of the state and record Schemas. Encode it with those Schemas' JSON codecs and every `Schema.Redacted` in them is written as its plain value: Effect's `Redacted` codec encodes with `SchemaGetter.transform(Redacted_.value)` unless the Schema was made with `disallowJsonEncode` (`Schema.ts:16874-16879`). A `Differs` on an entry that set a token, stored as a CI report or printed in a log, prints the token. The same holds for `Failed.cause`, for a `Witness` whose start the prover built from a recorded state, for item 50's devtool if it encodes a state it rebuilt, and for any `History` value encoded by a caller who reaches for `Schema.toCodecJson(History.schema(M))` directly instead of the history module's encoder.

The marker rule also says "a value at a place whose Schema is `Schema.Redacted`". A secret is often not at such a place but under one: `Schema.Option(Schema.Redacted(T))` (which row 168 requires in journaled state), a list of `Redacted`, a union member holding one, a `Schema.Class` field, a record's field, a supplied value.

**Fix (§2.6, §4).**
1. Define redaction on the Schema, not on a walk the history encoder does: **`History.schema(machine)` and `Verification`'s Schema are built from the machine's Schemas with every `Redacted` AST node, at any depth (under `Option`, lists, keyed rows, unions, classes, records, inputs, supplied values), replaced by a codec whose encode writes the marker and whose decode gives absence.** Then any route that encodes a history or a verification through its own Schema (the CLI, a report, `toCodecJson`) redacts, and there is no second encoder to forget.
2. A law over generated Schemas that places a `Redacted` at each of those positions: no byte of an encoded history, `Verification` or `Witness` contains the secret.
3. Say what `disallowJsonEncode` means here: it is honoured by failing the encode, never by writing the marker silently, or the note decides the marker wins and says why.

### H4. `verify` on a server runs the application's environment with the file author's inputs and returns what it saw

**Scenario.** §4 gives the SQL runner its database client through the Effect environment ("the SQL runner needs a database client, and `verify` asks for it"), and §7 says a step that calls a foreign operation reruns it. Nothing says where `verify` may run or what environment it gets. An application that offers "upload a log and we'll check it against the current build" (the note's own use for a log on a new build) then:
- runs `Sql.runner` against its own tables. A history whose start names keyed rows the attacker does not own, or whose step reads a keyed list whole, makes the runner's next state hold other principals' rows; `Differs.actual` returns that state. The note does not say the SQL runner steps over a scratch copy seeded only from the history's start;
- reruns foreign operations with attacker-chosen inputs. A foreign operation that reads (`userByEmail`) returns another principal's data into the next state or a record, which `Differs.actual` returns; one that acts (sends a mail, charges a card) acts once per entry per call;
- takes supplied values from the history. §8 makes Remote's principal "a supplied value", and the instant is one (row 25). A posted history therefore chooses the principal and the time every policy check in the run sees;
- returns `Failed.cause`, a cause from the runner (a database error, a driver message) with server internals.

Each of these leaks data the caller could not read, through `verify`, `Differs` and `Failed` as documented.

**Fix (§4, §7).**
1. State that `verify` is a build-time and test-time operation, and that an authority (a server step that decides what is stored) never runs it on a history it did not write. If the note wants server-side checking of client sequences, it is `verifyFrom` (H1.3) with the server's own state and the server's own supplied values.
2. **Supplied values that carry authority are never read from a history at a receiver.** The arm's supplied Schema marks which ones are the host's (a principal, a session); `verify` takes those from the runner's environment, and an entry whose recorded value differs is reported, not used.
3. `Sql.runner` steps inside a transaction it rolls back, over tables seeded only from the history's start (a scratch schema or temporary tables), and its database client is a separate service from the application's (`Sql.VerifyClient`), so providing the application's layer does not satisfy it.
4. Foreign operations under `verify` come from the runner's environment as a separate, declared set (`Verify.foreign`), typically a stub or the recorded result; the application's implementations are not picked up by default. Stage 2's effects half (row 150) records results; until then a step with a foreign call under `verify` is `Unsupported` unless the caller supplies the set.
5. `Differs` reports the compared fields only (§2.3's right column for a refusal; for an admitted step, the places that differ and their two values, redacted by H3's Schema), not the whole next state. `Failed.cause` is a typed reason with no driver text.

## Medium

### M1. A secret copied into a place not typed `Redacted` is recorded in full

**Scenario.** A transition writes `state.lastAttempt := input.password` (a mistake, or a hash of it under a custom operation), or emits a record `LoginFailed { attempted: input.password }` with a plain `String` field. Redaction follows the destination's type (§2.6), so the written value and the record are encoded as text. Row 153 relied on authors marking fields; this is the case where they marked the input and the value still escaped.

**Fix (§2.6).** MetaKit already computes each write's and emit's footprint (what it reads). Refuse at definition (or at `History.recording`, which names the machine) a write or emit field whose expression reads a `Redacted` place unless its target is `Redacted`; an explicit `Redacted.reveal`-style operator is the one way out and is named in the refusal. This is a taint rule that tools can check, as rule 7 already does for Schema authority.

### M2. `verify` can be told to skip everything, and continues from writes it did not check

**Scenario.** §2.6: "`verify` skips an entry whose command holds a marker". A file author puts a marker at every `Redacted` input place, or at any place (L2), and every entry is skipped; `Agreed` comes back with `compared: 0` and a `skipped` count a caller may not read. After a skipped entry, `verify` can continue only by folding the entry's recorded writes, which the author wrote; every later entry is then compared on a state nobody checked. Rows 184 and 192 decided that the journal's `verify` also skips each later entry whose read footprint meets a place a skipped entry wrote, tracked per keyed row; this note does not carry that over.

**Fix (§2.6, §4).** Carry rows 184 and 192 into the history's `verify`: a skipped entry taints the places it wrote, and an entry reading a tainted place is skipped too. `Agreed` requires `skipped` to be empty; otherwise the run is `Partial { compared, skipped }`, a separate tag a caller must match. A history from a `Claimed` source (H1) with any skipped entry cannot be adopted as evidence (M5).

### M3. Decoding limits are named for bytes and nesting, not for the work a history makes

**Scenario.** Rule 13's limits bound the bytes and the depth of one JSON value. A history within them can still hold: 100,000 entries, each a step `verify` runs; a `start` with a keyed list of 1,000,000 short rows (each step then copies and checks it, semantics §6 step 6); an `Authored` history with many invariants, each checked after every entry (entries × invariants evaluations, each a `Rows` fold over that list); a `Generated` header whose `bounds` (depth, states) a reproducing tool reruns (law 6); a `Witness` whose `reached` a checker re-establishes with a walk; a chain of segments a reader follows by link. Today's `applyObserved` also throws a plain `Error` on a write that names a missing row (`transitionObserve.ts:282-300`), which on untrusted input is an uncaught defect.

**Fix (§2.6, §4).** Name the limits as part of the format and check them before any step runs: entries per history, rows per keyed list in `start`, predicates per entry and invariants per header, total predicate size, segments followed per chain. `verify` takes a budget (steps and evaluations) and answers `Exceeded` when it runs out. Bounds and `reached` in a decoded header are read, never acted on: rerunning a walk takes the caller's bounds. `replay` returns a typed failure for a write that does not fit the state, never a throw.

### M4. Predicates in an authored history are code the receiver runs

**Scenario.** §2.5 decodes predicates "with the artifact codec's operator allowlist" and says "a history cannot name an operator the receiver lacks". The receiver usually has more than core operators: custom operations and foreign operations the application registered. A predicate that calls a foreign operation runs host code with the file author's arguments at every entry (H4's reads and effects again, from a predicate rather than a step).

**Fix (§2.5).** A predicate in a history may use the core operators only: no foreign calls, no custom operations, no `Opaque`. Say this in the decision row, and test that decoding refuses each.

### M5. The origin tag and the pins are claims, read as evidence

**Scenario.** Plan rule 4 makes the `_tag` the evidence's strength, and law 7 keeps a `Recorded` from passing as `Authored` in memory. A decoded file can say `_tag: 'Recorded'` with any outcomes and copy the real pins; it decodes as a recorded history `Pinned` to the current build. An evidence key that cites a history by hash (§3) then counts a file someone wrote by hand as "the run is reproduced". `History.adopt` likewise turns any decoded history into an author-vouched test with no record of who vouched.

**Fix (§2.4, §3).** The origin of a decoded history is `Claimed` (H1.2) until a store the project trusts (the repository's corpus, a MAC-checked journal) says otherwise. An evidence key may cite only a `Trusted` history, or a `Claimed` one that `verify` has run with the receiver's start. State in §4's evidence table that `Pinned` means "the hashes written in the file match", never "this file was produced by this build".

### M6. A history names no principal, and its hash is a guessable name

**Scenario.** §7 leaves out where and by whom a history was recorded, and §3 names a history by the hash of its canonical bytes. (a) Stored by hash in a shared store or a devtool, a history is fetched by anyone who has the hash; the hash is not a capability. (b) A history of a few small, unmarked inputs (a one-step sign-up with an email, a PIN-length field typed `Int`) has a hash an attacker can confirm a guess against: write the candidate history, hash it, compare with a published hash (an evidence key, a corpus listing, a URL). (c) Segments carry no root or principal, so a store keyed by hash can splice one principal's segment onto another's chain where the states happen to agree.

**Fix (§3, §7).** A store of recorded histories keys them by principal and root as well as hash and checks the principal on read; the note says so for item 46's store. A history hash published outside its store (an evidence key) is a keyed hash (an HMAC under a project key) or covers only trusted, non-personal histories. Chains (H1.4) also compare a root id carried in the segment header, a field the note can add in version 1 rather than in stage 2.

### M7. A witness can be an attack recipe

**Scenario.** A `Witness` of an authorization or fraud rule is, by definition, a concrete state and message that breaks the rule's claim (§2.4, §6). Its `claim` names the clause. Where the prover's `before` was seeded from real data, or item 16's walk started from a recorded state, the witness also holds that data. Shipped in a test fixture of a published package, attached to an issue, or shown in a devtool on a page, it tells an attacker exactly which input defeats the policy and, by its boundary, the threshold the rule uses.

**Fix (§2.4, §6).** A `Witness` over a machine marked as policy (item 22) or whose claim names a guard over server-only state is a server-side artifact: it is not written to the corpus or to any page bundle, and the note says so. `History.witness` takes its start only from the prover or the walk from the machine's declared start, never from a recorded state, unless the caller passes a `Trusted` recorded history and accepts that its data is in the witness.

### M8. Histories travel further than the journal row 153 decided for

**Scenario.** Row 153's deny-list (record everything not `Redacted`) was decided for a page's journal, which "leaves the page only by an export the application calls". This note makes the same values a file that is exchanged between a browser, a server and tests, attached to bug reports, kept in the corpus and read by a devtool. Every unmarked field (a name, an address, a message body) goes with it. Row 153's own "would change it" anticipated this: tooling that lists unmarked text fields.

**Fix (§2.6, §9).** A recorded history leaves the process that recorded it only through `History.export(history, policy)`, where the policy is an explicit allow-list of places (or `History.export.all`, written on purpose), so moving a journal into a test or a bug report is a decision someone writes; `History.unmarked(machine)` lists the text and number places not marked `Redacted`, for review. Recording in memory keeps row 153's default.

## Low

### L1. `Drifted` and `Unsupported` describe the running build

`Drifted` returns `running`, the executable hash of each arm the server runs; `Unsupported` and `Missing` say which arms a runner cannot lower or lacks. Returned to an untrusted caller, they fingerprint the build (which rule changed since a log, which version is deployed). **Fix (§4):** `Verification` returned across a trust boundary holds `Drifted { arms: tags }` without hashes; the full form is for tools in the project.

### L2. The marker must be accepted only where a `Redacted` is

`{ _tag: 'Redacted' }` is also the shape of a union member named `Redacted` and a valid JSON body. If decoding accepts the marker at a place not typed `Redacted`, a file author can make `replay` install absence anywhere absence is allowed, and make `verify` skip any entry (M2). **Fix (§2.6):** with H3's Schema-level codec, the marker decodes only at a `Redacted` node; elsewhere it is ordinary data and the union's own member decides; inside a `Raw` body (authoring only) it is plain JSON.

### L3. A written place must be a place of the state Schema

Today an `ObservedWrite`'s `path` is a list of strings handed to `Path.set` (`transitionObserve.ts:327`). §2.6 encodes a written value "by the state Schema's member at the place written", which implies a decoder that looks the place up, but does not say that a place the Schema lacks (a key `__proto__`, `constructor`, a field of another variant) or a write `kind` that does not fit it (`keyed-field` on a list that is not keyed, a key of the wrong type) refuses the history. **Fix (§2.6):** say it: decoding refuses a write whose place is not a place of the state Schema, whose kind does not fit that place, or whose key is not a value of the list's key Schema, naming the entry; and add a test with `__proto__` as a field name.

## What the design already gets right

A history holds no code and finds definitions only in the receiver's machine; decoding checks limits before parsing; `Raw` is a separate kind so nothing guesses; prose is never compared; redaction is on by Schema rather than by a second annotation; `Authored` histories cannot be confused with run ones in memory; a differing pin is reported rather than hidden. The findings above extend these into rules about where a decoded history may be used, not a different design.

## Proposed changes to the decision row

Add to "Decision", point 4: decoding gives `Claimed`; `replay` and `cut` take `Trusted` only; redaction is a codec on every `Redacted` node in the history's and the verification's Schemas; a recorder never writes `Raw` and stores no prose; a written place must be a place of the state Schema; limits cover entries, rows, predicates and chains. Add to point 6: `verifyFrom` with the receiver's start; authority-bearing supplied values come from the runner; the SQL runner and foreign operations under `verify` use their own environment; `Differs` holds compared fields only; `Partial` when anything was skipped, with rows 184 and 192's tracking. Add to "Done when": the no-byte law for refused inputs, prose, `Verification` and `Witness`; a posted `Recorded` history is a type error where `replay` asks for `Trusted`; `verify` of a history whose every input is marked answers `Partial`, not `Agreed`.

A fresh security review of the revised note is owed, since this one found Highs (`reviews.md`, "a review that finds a High is run again after the fixes").
