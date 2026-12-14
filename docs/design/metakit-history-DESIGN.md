# How do you write down what a machine did, once, for every tool?

You have a rule that moves money between two accounts. You want four things from it, and each of them is a list of steps with what happened at each one:

- **A test you write by hand.** Start with `a = 10, b = 0`. Transfer 5: it is admitted and `a` is now 5. Transfer 20: it is refused, because `a` holds too little. You want this one file to run against the rule as written, against the same rule compiled into a page, and against the same rule run as SQL, with one call each.
- **A log of what really happened.** A running application records each step it took. Later you replay the log to rebuild the state, or run it against a new build to find out which rule changed.
- **A counterexample you can rerun.** The prover says "this rule can break your invariant" and shows a state. You want that as a file that fails when you replay it, so it becomes a regression test.
- **A sequence a generator found.** A walker sends seeded random messages to the machine and finds the shortest sequence that reaches a bad state.

MetaKit is about to build all four, and each one would invent its own format. This note proposes one value for all of them, called a **history**: a start state, then a list of steps, each with what was sent and what came of it. A test is a history someone wrote. A log is a history a run wrote. A counterexample is a history a prover wrote. One function checks any of them against any program that can run the rule.

A history is also a file, and files travel: into a store, between a browser and a server, into a bug report. So the note says just as plainly what a history may never hold (a secret, in any byte) and what a receiver may do with one it did not write itself (check it, never install it).

**For maintainers building MetaKit, the first stage of the project** (`docs/direction.md`). This is the design note for [W12 item 63](./metakit/workstreams/W12/item-63.md), which [row 209](./metakit/decisions/209.md) and [row 210](./metakit/decisions/210.md) added from issue `#750` ([the review](./metakit/probes/fable-rfc-751-750-2026-12-11.md)). §7 of [the plan](./metakit-PLAN.md) puts it before the code of item 16 (generated scenarios) and item 46 (the journal), because each of those would otherwise freeze a format for a list of steps. Nothing here is built. Source locations are at `1fc130e55`, relative to `packages/metakit/src/` unless stated. Code blocks are sketches, not compiled: they show proposed names, which do not exist yet.

**Revised 2026-12-14** after two reviews, both adopted by the coordinator: the [design review](./metakit/probes/history-design-review-2026-12-14.md) (`6c0342fe7`), which found six factual errors and asked the design to compose with rows 248 and 249 instead of building beside them, and the [security review](./metakit/probes/history-security-review-2026-12-14.md) (`d72ab1aa1`), which found four Highs. The decision row at the end lists what each changed.

**Revised again 2026-12-14** after the [second security review](./metakit/probes/history-security-review-2-2026-12-14.md) (`18d902ab3`, 2 High, 7 Medium, 3 Low), adopted by the coordinator. Its main finding: `verifyFrom`, the form a server uses to check a client's sequence, answered the caller with values computed from the server's own state. `verifyFrom` now reveals no more than dispatching the same commands would (§6), `History.export` withholds keys, inputs and records as well as state (§7), a `Trusted` history's MAC binds its principal, root and chain head (§4, §5), and the redaction rewrite is a rule that refuses what it cannot rewrite (§2.6). The decision row's "What the second security review changed" lists each finding. A third security review is owed before code.

## Terms used below

- A **transition** is one guarded change of a state: a guard (a condition that must be true), writes (each gives a field its next value) and emits (records the change reports). It is data, not a function, so tools can read it.
- A **machine** is a state Schema plus named transitions, its **arms** (`Machine.make({ state, transitions: { Transfer } })`). You step it by sending a **message**, `{ _tag: 'Transfer', input }`, whose tag names the arm. In code you refer to an arm by the value `Bank.transitions.Transfer`, as every other MetaKit reader does. A machine built with `Machine.states` has three kinds of arm: client arms a caller may send, answer arms (`state.<Name>.answers(...)`) and internal arms; all three are in `machine.transitions`.
- A step is **dispatched** in one of two modes: as the host (`Machine.dispatch`, every arm) or as a client (`Machine.dispatchClient`, client arms only).
- A **step** is one message applied to one state. It is **admitted** (it gives a next state and records) or **refused** (it gives a reason and changes nothing). `docs/semantics.md` §6 lists every reason, and §2.3 below repeats them.
- **Supplied values** are inputs the host provides rather than the caller, such as the current time or the principal. MetaKit has no clock and no randomness, so anything that varies between runs enters as a supplied value.
- The **reference** is `Transition.step` and `Machine.dispatch`: the evaluator every other reader must agree with or refuse (plan rule 1).
- A **runner** is anything that can perform a step: the reference, the compiled page step (`Compile.machine`), or a SQL `UPDATE` over rows (`Sql.toUpdate`).
- A **target** is row 248's value that every lowering door runs (`Compile.jsTarget`, `Sql.sqlTarget`); a **host** is row 248's out-of-process runner, asked in batches.
- A transition's **executable hash** is the content hash of everything its step runs and checks: its guard, writes and emits as node hashes, and the interfaces of every Schema the step checks (`metakit/transition@6`, rows 249 and 251). Two transitions with the same executable hash give the same outcome on the same values. The **contract hash** adds what provers read (`ensures`).
- A **Schema** here is always an Effect Schema. The **artifact value codec** is row 249 point 4's one Schema-directed JSON codec for values, with escapes for what JSON cannot hold (`-0`, `NaN`, `Infinity`, `undefined`). It is decided and not built.
- A place is **redacted** when its Schema is `Schema.Redacted`, at any depth. Effect's own JSON codec writes a redacted value's plain text (`Schema.ts:16869-16881`, probed: see the appendix), so "redacted" in this note always means "written as a marker, never as its value".

## 1. What records a list of steps today

Six things in the repository already hold "a start, then steps, then what happened", each in its own shape. None of them is the history; each is a producer or a reader that moves onto it.

| What | Where | What it holds | Stage |
|---|---|---|---|
| An observed step | `Machine.stepObserved` (`transitionObserve.ts:193`) | One step's writes, each an `ObservedWrite` (an Effect Schema, `transitionObserveSchema.ts:117-157`) of seven kinds: `path`, `delete`, `membership`, `keyed-field`, `keyed-field-delete`, `keyed-remove` and `keyed-insert` (with its index). `Machine.applyObserved(state, writes, { schema })` folds them onto a state with no rule run, decoding each value by the state Schema's cached `ObservedPlan` (`transitionObservePlan.ts:127-139, 267-370`). Built for item 46(g) | 1 |
| A test vector | `BundleVector`, `BundleOutcome` (`conformanceVectors.ts:37-50`) and the corpus file (row 103) | One call of a bundle: slot values and the outcome. A step's outcome is guard not met, refused with a reason (including `invalid`), unwritable, or admitted with every declared target's value in write order (no-op writes included) and each record; an `outsideProfile` vector holds a state no Schema admits. The corpus's step cases are bare transitions, not machines (`test/corpus/rules.ts:50-133`). Plain TypeScript types | 1 |
| A closure scenario | `Temporal.walk` (`temporalWalk.ts`) | Named steps that are functions (`run: (state) => state`), with an `after` order between them, walked in seeded orders. A `Broken` result names the steps, not the values | 1 |
| A Remote scenario | `packages/remote/src/scenario.ts` | A write against Entity backends, with seeded rows, a principal and an expected `Accepted`, `Refused`, `Forbidden` or `Unauthenticated`; and the multi-step `MessageScenario` (`:564-646`: `given`, `when`, `expect: Reads | Breaks`) | 3 |
| The successor's journal | `packages/successor/src/journal.ts` | Commits per stream: an input fact, a revision, a dispatch id, and either accepted events and commands or a rejected reason; snapshots | 2 |
| Sync's journal | `packages/sync/src/journal.ts`, `migrations.ts` | Operations over a `foldkit-durable` journal, with upcasting of old operations by plain functions | 3 |

Four more are designed and not built: item 16's traces and exported counterexamples, item 46's journal (whose entry shapes were probed in `packages/metakit/.rdesign2/shapes.ts`), the harness that holds the interpreted, prepared and compiled runners equal on message sequences (row 150), and item 13's agreement harness (`test/lower.test.ts`) generalised from one step to many.

Four facts from this inventory shape the design:

1. **A refusal cannot be stored today.** A step's refusal reason (`Why`, `transitionStep.ts:43`) is an Effect `Data.TaggedEnum`, not a Schema. Its payload holds a `Refusal` (a frozen `Data.TaggedError` with a private brand, `nodeOps.ts:89-127`), an `Origin` (`transitionStep.ts:32-37`, another `Data.TaggedEnum`, carried by `Invalid`), and places made of `Segment`s (`storedPath.ts:10-14`), where a field may be named by a symbol and a key is any value. These live in modules every page loads, which import no runtime `Schema`.
2. **Recording refuses a secret.** `Machine.stepObserved` answers `Unobservable` for a written `Date`, `Map`, `URL`, class instance and every `Redacted` (`transitionObserveDomain.ts:54-115`), because its wire is plain JSON. So today a step that writes a redacted field cannot be recorded at all.
3. **Effect's JSON codec writes secrets.** `Schema.toCodecJson(Schema.Redacted(S))` encodes the plain value unless the Schema was made with `disallowJsonEncode` (`Schema.ts:16874-16879`). A history encoded by its Schemas through Effect's codec would leak every secret it holds.
4. **The SQL path replays one call, not a machine.** W4 A5 replays expression bundles only (`test/a5-sql-replay.test.ts:149`). `Sql.toUpdate` lowers one transition for one input at a time (`sqlStatements.ts:591-647`), refuses a transition with no writes (`:615`), passes `supplied: {}` (`:599, 627-629`), returns no records, and leaves a refused row unwritten without saying which reason refused it.

## 2. What a history holds

In one sentence: a history is a header (which definitions it is about, how it was dispatched and the state it starts from), a list of entries (each a command and what came of it), and a tag saying who wrote it.

**Sketch, not compiled.** The shape, for a machine `M`:

```ts
type History<M> =
  | Recorded<M>   // a run wrote it
  | Authored<M>   // a person or agent wrote what should happen, without running it
  | Generated<M>  // a seeded walk wrote it
  | Witness<M>    // a prover's counterexample, as steps

interface Recorded<M> {
  readonly _tag: 'Recorded'
  readonly format: 'metakit-history@1'
  readonly mode: 'host' | 'client'
  readonly pins: Pins<M>                          // §2.1: the hashes it was made with
  readonly previous: Option<Digest<'history'>>    // §3: the segment this one continues
  readonly start: StateOf<M>
  readonly entries: ReadonlyArray<{ readonly command: Recorded.Command<M>; readonly outcome: Outcome<M> }>
}

interface Authored<M> {
  readonly _tag: 'Authored'
  readonly format: 'metakit-history@1'
  readonly mode: 'host' | 'client'
  readonly start: StateOf<M>
  readonly invariants: ReadonlyArray<Predicate<M>>   // checked at the start and after every admitted entry
  readonly entries: ReadonlyArray<{ readonly command: Authored.Command<M>; readonly expect: Expectation<M> }>
}
// Generated adds { seed, bounds, assumptions }; Witness adds { claim, reached } (§2.4).
```

The four variants are one Effect Schema built from the machine, `History.schema(machine)`, a tagged union over `_tag` made with `Schema.toTaggedUnion` (as `ObservedWrite` already is). `.cases.Authored` is the Schema of an authored history alone, and the types differ by their tag, so a function that asks for `History.Authored<M>` refuses a `History.Recorded<M>` at compile time. The Schema is built lazily per arm: an arm's input, supplied and record Schemas are derived the first time a history names that arm, so an arm whose emits `Machine.records` cannot describe (`machineRecords.ts:85-133`) stops nothing until a history sends it.

A history decoded from bytes is not the same type as one the application made; §5 says why and what each may do.

### 2.1 The header: what it is about, and where it starts

- **`format`** is `'metakit-history@1'`. §4 says when it changes.
- **`mode`** says how each command was dispatched, as the host or as a client. A client history may name only client arms; a host history may name any arm.
- **`pins`** (all but `Authored`) names the exact definitions the history was made with: the interface hash of the machine's state Schema (`Artifact.schemaFingerprint`); for each arm the history names at least once, its tag and its executable hash, or none where the arm cannot be hashed (an `Opaque` arm); and the identity triple of each foreign operation those arms call. Only the arms used are pinned. A history then depends on exactly what it reads, so editing an arm it never sends does not make it stale. The arm's tag is its name on the wire; in memory you never write it.
- **`previous`** (`Recorded` only) is the hash of the segment this one continues, or none (§4).
- **`start`** is a whole state, written by the state Schema. A machine's declared start is not referred to instead, because the start is in the machine's contract hash and not its executable hash (row 251), so a pin could not show that it changed.

### 2.2 An entry: what was sent

A **command** is the message as a host would receive it, plus its supplied values. There are three kinds, and which origin may hold which is part of the Schema:

| Kind | Holds | Who may write it |
|---|---|---|
| `Sent` | the arm's tag, the input written by the arm's input Schema, the supplied values written by its supplied Schema | every origin |
| `Raw` | `{ message, supplied? }` as JSON, handed to the step undecoded | `Authored` only, through `sendRaw`, to test what a bad body does |
| `Rejected` | the arm's tag where the body named an arm of the machine, and nothing else of the body | `Recorded` only: what the recorder writes for every body refused before the step reads it |

`Raw` is a separate kind so that nothing guesses: a `Raw` message whose JSON happens to decode is still handed over raw. It is never written by a recorder, because a body that does not decode was never walked by a Schema, so nothing in it can be found and redacted: a mistyped password is exactly such a body.

The same holds for a body that decodes but fails its input check. A login body whose password fails `minLength(8)` is well-formed, but it is not a value of the arm's input Schema, so that Schema cannot be trusted to write it, and the plain fields beside the secret are where people paste one (an email field holding a password fails its pattern). So a recorder writes `Rejected` for **every entry refused at step 1** of `semantics.md` §6: `Input`, `Supplied`, `UnknownMessage`, and `Unreadable` or `Unavailable` at stage `Input` or `Supplied`. Its outcome is the refusal's compared fields (§2.3), and the arm's tag is stored only when it names an arm of the machine, so it is one of a fixed set, never client text. `verify` reports a `Rejected` entry as skipped with its own reason, and `replay` passes over it (a refused entry writes nothing). Decoding refuses a `Raw` in any origin but `Authored`, and a `Rejected` in any but `Recorded`.

An instant is a supplied value (row 25), so a recorded clock reading is in the command and replays the same.

### 2.3 An outcome: what happened, exactly

An **outcome** is one of two things:

- `Admitted`: the writes, each an `ObservedWrite` of the seven kinds above, with its value written by the state Schema's member at that place; and the emitted records, each written by its own record Schema.
- `Refused`: the reason's compared fields, below, and no prose.

The reasons are those of `semantics.md` §6:

| Reason | When | Stored and compared |
|---|---|---|
| `Input`, `Supplied` | The input or supplied values are not values of their Schemas | the tag |
| `UnknownMessage` | The message names no arm | nothing: the reason alone (the tag the client sent is its own text) |
| `Guard` | The guard answered `false` or null | `answer` |
| `GuardRefused` | The guard itself refused | the refusal's `reason` and `at` (operator id) |
| `Evaluation` | A written value or an emit refused | the refusal's `reason` and `at` |
| `Unwritable` | A write cannot go where it points | `target` |
| `Invalid` | The next state is not a value of a Schema the step keeps (item 66) | `at`, `origin` |
| `Unreadable` | A value is not data (a function, a throwing getter) | `stage`, `at` |
| `Unavailable` | A check could not finish synchronously | `stage`, `at` |

**Text written for people is never stored.** A refusal's `detail`, `Unwritable`'s `detail` and `Unreadable`'s `kind` are not in a history: an `Input` detail is worded from Effect's parse issue, which prints the value it got (a mistyped password included), and an `Evaluation` detail may name an operand. A reader that wants a sentence words one again from the stored fields. Nothing compares prose, so nothing is lost.

**The wire form is the history's, the runtime types stay where they are.** `Why`, `Refusal`, `Origin` and `Segment` stay as they are in the modules every page loads, with `Refusal`'s private brand. `@doeixd/metakit/history` owns their wire Schemas (`Why.Wire`, `Origin.Wire`, `Segment.Wire`), and two pure functions convert between the runtime values and the wire. A `Segment.Field` named by a string is written as the string, one named by a registered symbol by `Symbol.keyFor`, and one named by an unregistered symbol makes recording answer `Unrecordable` naming the place. A `Segment.Key` is written by the artifact value codec under the list's key Schema; keys cannot be redacted (`keyAdmission.ts:172-175` refuses a `Redacted` key Schema), so a key is in clear in every place that names its row (a write's path, `keyed-insert`, `Invalid.at`, `Unwritable.target`); §7 says how an export withholds it. Nothing on a page grows: a page that does not import `/history` loads no Schema it did not load before.

A place (`at`) can be compared across runners once [#769](https://github.com/doeixd/foldkit-plus/issues/769) is built: row 249 point 2(b) fixes which failing place a refusal reports, but today `Invalid.at` still follows Effect's property declaration order. Item 63's code waits for it (§10).

`Unobservable` (`transitionStep.ts:62`) is not an outcome of the definition: it is `Machine.stepObserved` saying its wire cannot carry a written value. It never appears in a history; §7 says what recording does instead.

### 2.4 Who wrote it, and what that claims

The `_tag` is the evidence's strength (plan rule 4), and a few fields go with each:

| Origin | Who wrote it | Extra fields | Entries hold | Pinned |
|---|---|---|---|---|
| `Recorded` | a run | `previous` | exact outcomes | yes |
| `Authored` | a person or agent, without running the rule | `invariants` | expectations (§2.5) | no |
| `Generated` | a seeded walk (item 16) | `seed`, `bounds` (depth, states), `assumptions` (the narrowed Schemas of the start and each arm's input, by fingerprint) | exact outcomes | yes |
| `Witness` | a reader's counterexample | `claim` (below), `reached` (whether a walk from the machine's start reached the first state; row 69) | exact outcomes | yes |

**The pinning rule, in one line: a history whose outcomes came from running a definition is pinned to it; one written without running it is not.** This is what lets a test be written before the rule exists (item 64: a contract carries its histories before it has writes, so it has no executable hash to pin), and what keeps a log from passing as a test. Nothing turns a run history into an `Authored` except `History.adopt(history)`, which takes a trusted `Recorded`, `Generated` or `Witness` (§5), drops the pins and turns each exact outcome into an exact expectation: someone has read it and vouches for it.

The tag of a decoded history is what its author claims, not a fact: §5 says what makes it one.

**A witness names the claim it breaks.** Since item 66, a step never returns a state its Schemas refuse: it refuses with `Invalid` and changes nothing. So "the claim fails after the last entry" is wrong for a state invariant, whose last state is the unchanged `before`. `claim` is a tagged union of what can actually fail on replay:

- `StateInvariant { at, origin }`: stands when the last entry is refused with `Invalid` at that place and origin.
- `Ensures { arm }`: stands when the last entry is admitted and the arm's `ensures` answers `false`, null or a refusal over `{ state, input, supplied, next }`.
- `Predicate { expr }`: stands when the last entry is admitted and the portable predicate fails on the state it reaches (item 16's walks, whose bad states are predicates).

### 2.5 What an author may expect

An authored entry's **expectation** is one of:

- `Exact`: an outcome as in §2.3.
- `Admitted`: the step is admitted, each predicate holds, and, when given, the emitted records match: an exact list of records or a predicate over them. A **predicate** is a MetaKit expression over `{ state, input, supplied, next }`, the environment `ensures` already has (`TransitionPostEnv`, `transitionShape.ts:62`). So a predicate in a history and a transition's `ensures` are the same kind of thing: one checked on the inputs a test chose, the other proved for every input. Either can be moved to the other place.
- `Refused`: the step is refused, with a pattern: the reason's tag and any of its compared fields (§2.3), such as `Guard` alone or `Invalid` at a place.

There is no "anything" expectation: every entry says at least admitted or refused. A header **invariant** is a predicate over the state, checked at the start and after every admitted entry (a refused entry leaves the state as it was checked). A predicate that answers null or refuses fails, the same as one that answers `false`.

**A predicate uses core operators only**, as does every expression a history carries (§3). It travels as a portable expression (`Artifact.encodeExpr`). The receiver usually has more operators than the core ones; a predicate that could call a foreign operation would run host code with the file author's arguments at every entry. A predicate that cannot be encoded is refused when the history is encoded, naming the entry.

An authored history may hold a `Raw` command and redacted inputs, but an entry with a non-exact expectation may not hold a redacted command: `verify` could neither run it nor advance past it, since no recorded writes exist to fold (§6).

### 2.6 How a value is written down

**Every value is written by the Schema that types it, through one codec.** The start by the state Schema, a `Sent` input by its arm's input Schema, supplied values by the supplied Schema, a record by its record Schema, and a written value by the state Schema's member at the place written (the field of a keyed row, the list for a change of membership, the subtree for a path). The codec is row 249 point 4's artifact value codec, not a third one: the same Schema-directed JSON codec bundles and hosts use, built over Effect's `Schema.toCodecJson` of each Schema's type side. It needs two changes that are its own work and that this note depends on:

1. `Arr.keyed`'s declaration gains a `toCodecJson` annotation (`ops/arrKeyed.ts:302-346`), so the type side of a state Schema round-trips a keyed list without running the Schema's wire transformations (`NumberFromString` and the like).
2. Leaves use row 249's lossless escapes (`metakit/NonFinite`, `metakit/Undefined`, `metakit/Escape`), so `-0`, `NaN`, `Infinity` and `undefined` round-trip and `Hash.canonical` accepts every written value (it refuses them today, `hash.ts:107-112`). The reserved ids become the whole `metakit/` prefix, so `metakit/Redacted` and `metakit/Pseudonym` (§7) are reserved too: a real record whose `_id` starts with `metakit/` is written inside an escape, `{ "_id": "metakit/Escape", "value": … }`, at every node.

The codec itself does not redact. **Every redacted node is replaced in the Schemas the codec is given** (below), which is this note's own work, in `/history`. The same codec carries values to an out-of-process host, given the same rewritten Schemas (§6).

The written values reuse `ObservedPlan`: the plan the state Schema already derives for `applyObserved` (`observedPlanOf`) says, for each place, which member of the Schema writes it, so recording and decoding look the place up once and cache it. The schema-free revival (`reviveAgainst`) is for the in-memory and page paths only, where no Schema is at hand; the page fold (`@doeixd/metakit/lowered/observed`) does not change, and a page reads no stored history in stage 1.

With a state Schema at hand, `Machine.stepObserved` accepts what the codec can write: a redacted value (written as the marker), a `Date`, a `BigDecimal` and any value its Schema can encode. `outsideWire` stays strict only for the Effect-free page fold.

**A secret is never written, in any byte, by any route.** The redaction is in the Schemas, not in a walk the history's encoder does:

- `History.schema(machine)` is built from the machine's Schemas with every redacted node replaced by a declaration whose encode writes the marker `{ "_id": "metakit/Redacted" }` and whose decode accepts the marker and nothing else, giving absence. Any route that encodes a history through its Schema (the module's encoder, a caller's own `Schema.toCodecJson`, a CLI, a report) writes the marker, and there is no second encoder to forget.
- **The rewrite is a rule over every node, and it refuses what it cannot rewrite.** It does not look for redacted nodes in a list of positions; it walks every AST node kind: struct properties and index signatures, tuple elements and rest elements, unions, refinements and checks, every declaration's type parameters (so a `ReadonlyMap`, a `ReadonlySet` and an `Option` are walked inside), and `Schema.suspend` lazily, once per node, so a recursive state ends. It recognises a redacted node by its representation id, `effect/schema/Redacted`, not by a constructor, so `RedactedFromValue`, a labelled `Redacted` and one with checks are all caught. A declaration whose codec it can see through (Effect's own declarations, listed by representation id; a `Schema.Class` through its fields; `Arr.keyed`) is rewritten inside. Any other declaration, such as an application's `Schema.declare` with its own `toCodecJson` (a `SecretKey` class whose codec writes the key), may hold a secret the walk cannot find, so building the history's Schema refuses it, naming the place. The application types that place by a Schema MetaKit can see through, or redacts it whole (`Schema.Redacted(SecretKey)` writes the marker).
- The same rewrite builds the Schemas of `Verification` (§6) and of the values in a `Witness`, so a stored CI report and a witness built from a recorded state carry markers too.
- **The marker cannot be mistaken for real data.** Real data shaped like it (a struct with an `_id: String` field holding `"metakit/Redacted"`) is written inside a `metakit/Escape` by the codec's escape rule above, so the marker's bytes are never the bytes of a value. At a node that is not redacted, decoding refuses an unescaped marker, naming the place; inside a `Raw` body it is plain JSON, since `Raw` is not decoded by a Schema. So a file author cannot make `replay` install absence, or make `verify` skip an entry, at a place that is not redacted, and two different histories cannot share a hash by trading a marker for real data.
- `Schema.Redacted(S, { disallowJsonEncode: true })` gets the marker too. The flag promises that the value never reaches JSON; the marker holds nothing of the value, so it keeps that promise, and failing instead would make every step that writes such a field unrecordable.
- The marker is in row 249's escape family (`metakit/…` under `_id`), not row 168's `{ _tag: 'Redacted' }`, which is the shape of an ordinary union member named `Redacted`.

**A redacted state place must allow absence.** `replay` installs absence at a redacted written place, and a recorded start decodes absence there. A state Schema with `token: Schema.Redacted(String)`, not under `Option`, would then have starts and replayed states that are not values of it, so every recorded history of it would fail. `History.recording(machine, start)` refuses such a state Schema, naming the place; the place is typed `Schema.Option(Schema.Redacted(T))` (row 168's rule for the journal, item 46(d), made general).

**A secret copied to a place that is not redacted is refused at recording.** A transition can write `state.lastAttempt := input.password`, or emit `LoginFailed { attempted: input.password }` with a plain `String` field, or pass the password through a custom operation that hashes it. Redaction follows the destination's type, so each would be recorded in clear. `History.recording(machine, start)` therefore checks each arm once: a write or an emit field whose read footprint (item 2's footprints) meets a redacted place must target a redacted place, or recording refuses, naming the arm, the write or field, and the redacted place it reads. The fix is to type the destination `Schema.Redacted`. A term whose reads MetaKit cannot see (a `Transition.opaque` term, a custom operation, or a foreign call such as `Ext.digest(input.password)`) is taken as reading every redacted place its arguments or its scope reach, so its result may go only to a redacted place. Stage 1 adds no operator that reveals a secret into a plain place; nothing that records needs one.

**A place a history writes must be a place of the state Schema.** Decoding refuses a write whose place the state Schema does not have (a field `__proto__` or `constructor`, a field of another union member), whose kind does not fit the place (`keyed-field` on a list that is not keyed), or whose key is not a value of the list's key Schema, naming the entry. Today's `applyObserved` throws a plain `Error` on a write naming a missing row (`transitionObserve.ts:282-300`); `replay` answers a typed failure for it instead (§6).

## 3. Decoding: limits, strictness and the format

A history decoded from bytes is untrusted input (rule 13). Decoding, in order:

1. Checks the byte length and nesting depth before parsing.
2. Reads `format` alone and refuses a version it does not name, by name.
3. Checks the work limits before any Schema runs or any step is taken: entries per history, rows per keyed list in `start`, predicates per entry, invariants per header, nodes per predicate and in all, string length, segments followed per chain. Each is a named field of `History.Limits` with a default; `artifactLimits.ts` gains the ones it lacks (`maxEntries`, `maxBytes`).
4. Decodes with `onExcessProperty: 'error'`, finding every definition only in the receiver's own machine. A history holds no code and cannot name an operator the receiver lacks.
5. Refuses, naming where it is, any expression that uses a foreign operation, a custom operation or an `Opaque` term. This covers every expression in the file: an authored entry's predicates and record expectations, the header's invariants, and a `Witness`'s `Predicate` claim, which `verify` evaluates too.

Decoding accepts formatted JSON within the limits, since the corpus files are formatted (row 103); the history's hash is taken over `Hash.canonical` of the decoded wire value, so formatting does not move it. A `Generated` header's `bounds` and a `Witness`'s `reached` are read, never acted on: rerunning a walk takes the caller's bounds.

## 4. Identity, versions and chains

**A history has a content hash** of its own, under a new domain `metakit/history@1`: the hash of the canonical JSON of its wire form. The corpus names a history by it, W9's `context` command lists a definition's histories by it, and an evidence key (`Artifact.evidenceKey`, whose `EvidenceKeyInput` gains a `history` field, `artifactEvidence.ts:17-49`) cites it as the test that produced a verdict, under §5's rule.

**A history's hash is a name, not a capability.** A history of a few small inputs has a hash an attacker can confirm a guess against. A hash published outside the store that holds the history (an evidence key in a report, a corpus listing) covers only a history the project trusts and that holds no personal data, or is a keyed hash (an HMAC under a project key). A store of recorded histories keys them by principal as well as hash and checks the principal on read; that is item 46's store's rule, written here so it is not forgotten.

**A format version names the set of entry kinds and fields.** A reader accepts the versions it names and refuses any other by name. A later version may only add (a new entry kind, a new origin), so a reader of version 2 reads version 1 unchanged. Changing the meaning of an existing field is a new format name, not a new version.

**A long log is a chain of histories, not one history with checkpoints in it.** The journal design (item 46(c) and (f)) has checkpoint entries and segments. Here a **segment** is a `Recorded` history whose `previous` is the hash of the segment before it and whose start is the state that segment's replay ends in. A checkpoint is the start of the next segment; a migration to a new state Schema starts a segment whose `pins` name the new Schema; retention drops whole old segments, which are never rewritten. So the journal needs no entry kind beyond those above, and every segment can be verified like any history.

**Replaying a chain is its own operation**, `History.replayChain(store, head)`, because the links are what make it safe and `replay` sees one history at a time. It reads the segments from the store's authenticated head back to its retention floor, checks both links for each (its `previous` is the hash of the one before, and its `start` equals where that one's replay ended), and refuses the chain at the first break. `replay` alone takes only a segment whose `previous` is none; one that continues another is replayed only by `replayChain`, so a journal that replays segments one at a time cannot skip the link check. The first segment kept after retention has no predecessor to link to, and is accepted by its MAC at its position, never because a link is missing.

**What a segment's MAC binds.** A segment carries no root or principal in version 1 (the root's name in a journal is stage 2's field, item 52(c)). The store knows both: it is opened for one root and one principal. So `History.Store.authenticated` (§5) takes its MAC over the key id, the principal, the root, the segment's position in its chain and its hash, and keeps an authenticated head: the latest segment's hash and position, under the same MAC. A segment moved under another principal's or root's key fails its MAC even when the two states agree (empty or default states do); a chain rolled back to an older segment, to restore a balance from before a debit, fails against the head.

## 5. Who wrote the file: claimed and trusted histories

Decoding proves that each value has the right shape. It cannot prove that the writes came from a step, that the outcomes came from a run, or that the pins are the hashes the history was made with: a file can say `_tag: 'Recorded'`, copy the real pins (they are not secret) and write `a := 1_000_000`. So the module tells two kinds of history apart by type:

- **`History.Claimed<M>`** is what decoding gives: what a file says.
- **`History.Trusted<M>`** is a history the application itself made (`History.record`, `History.author`, `History.witness`, item 16's walk) or loaded from a store that proves it wrote it. Only the module can make a `Trusted`; it is a brand, like law 7's origin types.

**A store is made only by the module, in one of two ways.** If an application could write its own `History.Store`, nothing would stop one over a table its users fill (a "share this session" feature, a page's IndexedDB read back by the server), and every history in it would come back `Trusted`. So `History.Store` has two makers, and any other source of bytes is decoded to `Claimed`:

- `History.Store.files(dir)`: the repository's own files, read at build and test time (the corpus, checked-in tests).
- `History.Store.authenticated(key, backend)`: a backend that stores and returns bytes, never a `Trusted`. The store checks each segment's MAC itself (§4: over the key id, the principal, the root, the position and the hash) and the authenticated head, and gives `Trusted` only when both hold. Item 46's journal is this store.

What each may do:

| Operation | Takes | Why |
|---|---|---|
| `replay`, `cut`, `replayChain` | `Trusted` only | they install a state no rule checked |
| `adopt` | `Trusted` only | adopting is vouching; a claimed file has no one behind it |
| `verify` | either | it reruns every command from the file's own start; its result is evidence about the runner, not the file |
| `verifyFrom` | either | the receiver's form: its own state, as a client, revealing no more than dispatching would (§6) |
| an evidence key | `Trusted`, or `Claimed` after a `verify` that `History.passed` | `Pinned` only says the hashes written in the file match |

**Evidence follows a pass, not a run.** A `Claimed` history whose first entry holds a marker stops at once as `Partial` with nothing compared, and one run by `Sql.runner` agrees only at `state-only` fidelity. Neither shows that the definition does what the file says. So an evidence key cites a `Claimed` history only after a `verify` whose result `History.passed` (`Pinned` or `Unpinned`, `Agreed`, `full` fidelity), and it records the runner's target identity. `Partial` is never evidence, and `verifyFrom`'s answer, which carries no identity, is never evidence either.

Every state `replay` gives is checked against the state Schema and the header's invariants, so a gap in decoding cannot install an invalid state either. That is not what makes replay safe: a state every Schema accepts can still be one no step reaches. Replay is safe because it takes only a history the application wrote.

## 6. Replaying and checking

Two operations, as row 167 decided for the journal:

- **`History.replay(trusted)` rebuilds the state** by folding each admitted entry's writes onto the start with `Machine.applyObserved`. It runs no rule and loads no transition. It takes histories whose entries are exact (all but `Authored`, and an authored history whose every expectation is `Exact`, checked when it is called), and answers a typed failure, never a throw, for a write that does not fit the state. `History.cut(trusted, n)` gives the history of the entries after the *n*th, starting from the state replay reaches there, which is what item 14's resume law replays from. An *n* past the last entry is a typed failure, and a `Witness` cannot be cut (its claim is about its last entry from its first state).
- **`History.verify(history, runner)` reruns it** from the history's own start, with the history's own supplied values. It sends each command to the runner, compares what the runner answers with the entry, and stops at the first entry that differs, naming it. An `Admitted` is compared by the next state (the runner's, against the state before plus the recorded writes) and the emitted records. A refusal is compared on the fields §2.3 stores. Invariants are checked at the start (a failure there is `Differs` at `'start'`) and after every admitted entry. A `Witness` passes when its claim stands at its last entry (§2.4). An empty history is valid: it checks the start and the invariants.
- **`History.verifyFrom(history, runner, options)` is the receiver's form**, for a server asked "would these commands, from my state, do what this file says?". It starts from the receiver's state, runs as a client and answers a verdict with no values; its own part, at the end of this section, says why.

**Values are compared by their written form.** A runner answers decoded values (`Compile.runner` turns `Compile.machine`'s held state, `Compile.Held<State>`, back into the state Schema's values first). Two values are equal when the codec writes them to the same canonical bytes, so `-0` and `0` differ, `NaN` equals `NaN`, and a set is compared as a set (the codec writes it in canonical order). A redacted place is compared in memory, by its inner Schema's equivalence, and never written into the result.

**Skipped entries, and what follows them.** An entry is skipped when its command holds a marker (a redacted input or supplied value), when it is a `Rejected` command, or when it reads a place a skipped entry wrote. Rows 184 and 192 decided this for the journal and it carries over whole: a skipped entry taints the places it wrote, tracked at the concrete instance place (a keyed row's key included); a taint clears when a later checked write replaces the place, its row is removed, its parent is replaced or its state is left; and a read of a whole list or with a wildcard meets every tainted row in it. How a run continues past a skipped entry depends on who wrote the file:

- In a `Trusted` history, `verify` folds the skipped entry's recorded writes (installing absence at redacted places) and goes on.
- In a `Claimed` history, the recorded writes are the author's, so the run stops at the first skipped entry.

Either way the run is `Partial`, not `Agreed`: `Agreed` means every entry was compared.

**A runner** is a value with a name, what it reports, and two functions:

**Sketch, not compiled.**

```ts
interface Runner<R = never> {
  readonly name: string
  /** What it observes: every field of an outcome, or the next state alone. */
  readonly fidelity: 'full' | 'state-only'
  /** Row 248 point 5's identity of the target it runs through, if any. */
  readonly target: Option<Target.Identity>
  /** Get ready to run the arms a history names, in its mode. */
  readonly prepare: <M>(machine: M, arms: ReadonlyArray<ArmOf<M>>, mode: 'host' | 'client') =>
    Effect.Effect<Prepared<M, R>, LowerUnsupportedError>
}

interface Prepared<M, R> {
  /** The executable hash of each prepared arm as this runner will run it. */
  readonly hashes: ReadonlyMap<TagOf<M>, Option<Digest<'transition'>>>
  readonly step: (state: StateOf<M>, command: Command<M>) =>
    Effect.Effect<Answer<M>, RunFailed, R>  // Admitted { next, emitted } | Refused { why }
}
```

`prepare` takes only the arms the history names, so an `Opaque` arm the history never sends does not stop it, and it fails with row 248's `LowerUnsupportedError`, not an error of its own. `History.runner` is the reference. Each other runner lives with its reader, so the history module imports no compiler and no SQL:

- **`Compile.runner`** runs through `Compile.jsTarget`, with `fidelity: 'full'`, and dispatches with `Compile.machine` or `Compile.machineClient` by mode.
- **`Sql.runner`** runs through `Sql.sqlTarget`, with `fidelity: 'state-only'`, over flat rows. `Sql.toUpdate` is staged per call, so it lowers each step from its input as it goes. It refuses, as `LowerUnsupportedError`, an arm with supplied values (it passes `supplied: {}` today) or with no writes. It reports admitted or refused and the next rows, never a record or which reason refused. Its confinement is below.
- **`History.fromHost(host)`** lifts any row 248 point 6 host into a runner. What its batches carry is below.

**The SQL runner runs in a database of its own, never beside the application's tables.** A rolled-back transaction over scratch tables is not enough: lowered SQL that names `public.accounts`, or a guard that reads a table the start did not seed, reads and locks the real table; triggers, sequences and advisory locks are not rolled back; and a client typed `Sql.VerifyClient` could be given the application's own connection string. So `Sql.VerifyClient` has makers only, one per backend, and each says how it confines:

- **SQLite** (`Sql.VerifyClient.sqliteMemory()`): a fresh in-memory database per run, with nothing attached. Nothing outside it exists to read.
- **Postgres** (`Sql.VerifyClient.postgresScratch(admin)`): a throwaway database created for the run and dropped after it, reached as a role made for it that owns only that database, is not a superuser, has no grant on any other database, holds none of the predefined roles that read server files or run programs (`pg_read_server_files`, `pg_execute_server_program`), and cannot use `dblink` or `postgres_fdw`. A query cannot reach another Postgres database without those, so the application's tables are out of reach whatever the lowered SQL names.
- **D1** has no interactive transaction and no second database the runner could make and drop on request, so it cannot confine. `Sql.runner` with a D1 client is refused by name (`Unsupported`, naming D1). D1 runs SQLite, so a D1 application verifies its SQL against `sqliteMemory()`, under SQLite's target identity.
- Any other backend is refused by name until it has a maker that says how it confines.

Inside that database, `Sql.runner` seeds tables from the history's start (or, under `verifyFrom`, from the receiver's state) and refuses, as `Unsupported` before any step, an arm whose lowering reads a table it did not seed.

**A host is asked in the artifact value codec, with the marker.** A row 248 host runs in another process, perhaps on another machine. Its batches carry values in row 249's artifact value codec, given the rewritten Schemas of §2.6, so a redacted value crosses as the marker and no secret leaves the process. A host that receives a marker where the state holds a secret would answer wrongly, so `prepare` answers `Unsupported` for an arm whose footprint (§2.6's rule for opaque terms included) reads a redacted place. A host's `Crashed` answer maps to a typed `RunFailed`, never its text.

**Foreign operations under `verify` are declared, not found.** A step that calls a foreign operation reruns it. `verify` takes the implementations from its own service (`History.Foreign`), a set the caller provides on purpose (a stub, or the recorded results once stage 2's effects half records them); the application's implementations are never picked up. Without that service an arm with a foreign call is `Unsupported`. A nondeterministic implementation makes a `Recorded` history fail to verify, which is the right answer. `verifyFrom` takes stubs only (below).

**Where `verify` runs.** `verify` is a build-time and test-time operation. An authority (a server step that decides what is stored) never runs `verify` on a history it did not write; on a server, `verifyFrom` is the only form, under its rule below.

**The result is two facts, kept apart**: whether the definitions are the ones the history was made with, and whether running them gave what the history says.

**Sketch, not compiled.**

```ts
interface Verification<M> {
  readonly identity:
    | { readonly _tag: 'Pinned' }                       // every pin matches
    | { readonly _tag: 'Drifted'
        readonly state: Option<{ pinned; running }>     // the state Schema's interface hash, when it moved
        readonly arms: ReadonlyArray<{ tag; pinned: Option<Digest>; running: Option<Digest> }> } // running none: removed
    | { readonly _tag: 'Unhashable'; readonly arms: ReadonlyArray<Tag> }  // an arm with no hash on either side
    | { readonly _tag: 'Unpinned' }                     // an authored history
  readonly run:
    | { readonly _tag: 'Agreed'; readonly fidelity: 'full' | 'state-only'; readonly compared: number; readonly reached: Reached }
    | { readonly _tag: 'Partial'; readonly fidelity; readonly compared: number; readonly skipped: Skipped; readonly reached: Reached }
    | { readonly _tag: 'Differs'; readonly entry: 'start' | number; readonly fields: ReadonlyArray<Difference> }
    | { readonly _tag: 'Unsupported'; readonly refusal: LowerUnsupportedError }
    | { readonly _tag: 'Missing'; readonly arm; readonly hash }         // a runner that finds definitions by hash lacks one
    | { readonly _tag: 'Exceeded'; readonly budget: 'steps' | 'evaluations'; readonly entry: number }
    | { readonly _tag: 'Failed'; readonly entry: number; readonly reason: RunFailed['_tag'] }
}
```

`Verification` is itself an Effect Schema, built with the redacted nodes replaced (§2.6), so the CLI prints it and a report stores it with no secret in it. Keeping identity apart from the run answers three questions that one verdict would blur. A log loaded onto a new build is `Drifted` on the arm that changed (or on the state Schema, or on an arm removed), and its run says whether the change mattered on that log (`Agreed`: the edit kept this behaviour; `Differs` at entry 41: it did not). A mutant (item 65) is `Drifted` by construction, and it is killed exactly when the run `Differs`. A runner that cannot lower a definition answers `Unsupported`, which is not a failure (row 209 D).

- **`Differs` holds only the compared fields**: for a refusal, §2.3's stored fields on both sides; for an admitted step, each place whose two values differ, with both values; for records, the first record that differs. Never the whole next state, which on a server would hold whatever the runner read.
- **`Failed` holds a typed reason** (`RunFailed`'s tag), never a driver's message.
- **`Exceeded`**: `verify` takes a budget (steps and expression evaluations) and stops when it runs out.
- **`reached`** counts the outcomes the run met: admitted, and each refusal reason. It is row 210 C's outcome count, so a suite shows which kinds of outcome it never reached.
- **`fidelity`** records what the runner observed, so a `state-only` `Agreed` from the SQL runner is never read as full-outcome evidence (rule 4).
- **`History.passed(verification)`** is the strict check a CI step uses: true only for `Pinned` or `Unpinned` with `Agreed` at `full` fidelity. `Drifted` with `Agreed` is a fact worth printing and not a pass.
- **`Verification.ForCaller`** is the form returned across a trust boundary, and the only form `verifyFrom` returns. It is its own type, not a filter of the one above: it has no identity (pins and hashes fingerprint the running build), and its run is `Agreed { compared }`, `Partial { compared }`, `Differs { entry, kind }` with `kind` one of `Outcome` (admitted where the file said refused, or the reverse), `Refusal` (a different reason's tag), `Writes` or `Records` (seen through the caller's view), `Unsupported`, `Exceeded { entry }`, `Throttled { entry }`, `Failed { entry }`, or `Refused` before any step (a host-mode file, an expression reading outside the view). No variant holds a value, a place or a hash. `History.forCaller(verification)` maps a full `Verification` to it, for a `verify` result that must cross a boundary.

**What a passing verification is evidence of**:

| Origin | `Agreed` under `Pinned` means | Under `Drifted` |
|---|---|---|
| `Recorded` | the run is reproduced: the definition is deterministic on these inputs | the new definitions behave as the old ones did on this log |
| `Authored` | (always `Unpinned`) the definition meets the author's expectations on these inputs: independent, tested evidence | (not applicable) |
| `Generated` | the walk's findings stand for this build | the walk's sequence behaves as it did; its coverage is not re-established |
| `Witness` | the counterexample still breaks the claim: the refutation stands | the counterexample still breaks it on the new build |

For a `Claimed` history, `Pinned` means "the hashes written in the file match this build", never "this file was produced by this build" (§5).

### `verifyFrom`: no more than dispatching would reveal

A server holds data its caller may not read: a fraud score beside the caller's account, another account's balance in a shared ledger, a limit. The previous revision let `verifyFrom` compare the file's start with the server's state and return each place that differed, with the server's value; a client posting a start of zeros got the server's state back, and an entry's writes returned what the step computed from server-only fields. One rule closes this and decides every detail: **`verifyFrom` reveals no more than dispatching the same commands, as that caller, would.** A dispatch tells a caller whether each command was admitted or refused, and why, and whatever the application chooses to show it. So `History.verifyFrom(history, runner, { state, supplied, visible, foreign, admit, budget })`:

- **Starts from the receiver's own state.** `state` is the receiver's current state; the file's `start` is ignored and never compared. There is no `Differs` at `'start'`.
- **Always dispatches as a client** (`Machine.dispatchClient`), whatever the header's `mode` says, and refuses a history whose header says `host` before any step. Answer and internal arms, whose guards were written for the host, never run on a caller's behalf.
- **Takes every supplied value from the receiver** (`supplied`: the time, the principal, the session). The file's supplied values are ignored and never compared: reporting that one differs would be an equality test against the server's session id.
- **Compares only what the caller may read.** `visible` is a view of the state places and record fields this caller may read, named by typed reference (`History.view(Bank, { state, records })`): the same projection the application answers a dispatch through. An entry is compared by admitted against refused, by the refusal's tag, and by its writes and records seen through the view. With `History.view.none`, only admitted or refused and the tag are compared. Every expression in the file (an expectation's predicate, a header invariant, a witness's claim) may read only the input and the view; one whose footprint reads anything else is refused before any step, since its answer would be a question about server-only state.
- **Returns no values**: a `Verification.ForCaller` (above), a verdict with the failing entry's index and the kind of difference.
- **Accepts only stubs for foreign operations.** `foreign` is a `History.Stubs` value (constant answers or recorded results), a different type from a layer of implementations, so a server cannot hand `verifyFrom` its real foreign operations to rerun with a caller's inputs.
- **Costs what the same dispatches cost.** Each entry is one dispatch to `admit`, the application's own check of authorization and rate, the same one its dispatch path runs. Every entry in the file is charged before the first step, so stopping early makes a probe no cheaper, and an entry that is refused counts as a refused dispatch. When `admit` refuses, the run answers `Throttled` at that entry. `budget` (steps and evaluations) defaults to `History.Limits`' defaults and cannot be unlimited; the decoding limits are the defaults unless the receiver widens one on purpose.

**What it cannot protect.** A guard's admitted-or-refused is one bit per entry, and a dispatch reveals it too, which is why each entry is charged as one. But `verifyFrom` never commits, so a limit kept in the state (an `attempts` counter that locks an account after three wrong PINs) never moves. An application whose guard compares an input with a server-only value, and whose limit lives in the state, must not expose `verifyFrom`, or its `admit` must count outside the state. A server that wants the authoritative outcome of a client's commands dispatches them, with every check, and does not need `verifyFrom`.

A client-posted sequence then proves only "these commands, sent as me to the server's current state at the server's time, are admitted and refused as this file says, as far as I may see".

## 7. Making one

**Authoring.** You name each arm by its typed reference, `machine.transitions.<Tag>`, and the input and supplied values are inferred from it, with no cast:

**Sketch, not compiled.**

```ts
const transfers = History.author(Bank, { a: 10, b: 0 })
  .send(Bank.transitions.Transfer, { amount: 5 }, Expect.admitted(({ next }) => Eq.is(next.a, 5)))
  .send(Bank.transitions.Transfer, { amount: 20 }, Expect.refused(Why.Wire.cases.Guard))
  .done()
// History.Trusted<History.Authored<typeof Bank>>

const results = yield* Effect.forEach(
  [History.runner, Compile.runner, Sql.runner],
  runner => History.verify(transfers, runner),
)
```

`send` with an arm of another machine, or with an input of the wrong shape, is a type error on that line. An arm that declares supplied values takes them as a fourth argument, `{ supplied }`, which TypeScript requires exactly when the arm declares them, as `Machine.dispatch` does. `History.author(Bank, start, { mode: 'client' })` accepts only client arms. `sendRaw({ message, supplied }, expectation)` writes a `Raw` command, for testing what a bad body does.

**Recording.** `History.recording(machine, start)` checks the machine once (§2.6's rule for a secret copied to a plain place) and is an immutable value; `History.record(recording, message, supplied)` steps it through `Machine.stepObserved`, appends the entry, and gives the new recording with the step's result. A body refused before the step reads it (one that does not decode, fails its input or supplied check, or names no arm) is appended as `Rejected` (§2.2). The application's loop stays the application's. Where a value cannot be written by its Schema (a place typed `Schema.Unknown` holding something JSON cannot hold, a field named by an unregistered symbol), recording answers `Unrecordable` naming the place, and the history so far stands.

**Leaving the process.** A recorded history holds every field that is not redacted: names, addresses, message bodies. Row 153 accepted that for a page's journal, which leaves the page only by an export the application calls; a history goes further (a test, a bug report, a devtool). So a `Trusted` recorded history is written to its own store with `History.encode`, and leaves for anywhere else only through `History.export(history, policy)`.

**The policy is an allow-list of everything a history holds**, not only state places: state places, each arm's input fields, its supplied fields and each record's fields, every one named by typed reference (`History.policy(Chat, { state: …, inputs: …, supplied: …, records: … })`), or `History.export.all` written on purpose. Everything outside it is withheld exactly as a redacted value is: the export's Schema treats it as redacted, so the marker, the skipping and the taint tracking are the same machinery. A message's text and an address typed into an input are withheld unless the policy names them.

**A key outside the policy is replaced by a pseudonym.** A keyed row's key is part of the place itself: `members[key = "bob@example.com"].role` in a write's path, in `keyed-insert`, in `Invalid.at`, in `Unwritable.target`. A key cannot be redacted, and withholding the row's fields leaves its key in every path. So for a keyed list whose keys the policy does not allow, every key in every place is written as `{ "_id": "metakit/Pseudonym", "value": p }`, where:

- `p` is HMAC-SHA-256, under a key made for this one export, of the list's place and the key's canonical bytes (the artifact value codec's writing of it under the list's key Schema, through `Hash.canonical`), written in base64url.
- The export key is 32 bytes from a cryptographic random source, drawn when `export` is called and discarded when it returns. It is never stored and never written.

So within one export the same row keeps the same name in every path, and a reader can follow it from insert to removal. Across exports the names are unlinkable: a new export draws a new key, and without it no name can be tested against a guessed email. The list's place is in the input, so the same key in two lists gets two names. `verify` reads a pseudonym as a key it can compare for equality and never read: an entry whose guard or writes read a pseudonymised key's value is skipped, like an entry holding a marker. `History.unmarked(machine)` lists the text and number places that are not redacted, the input, supplied and record fields, and each keyed list with its key Schema, for a person to review before writing a policy.

**From the prover.** `History.witness(report, arm)` turns a refuted arm of a `Prove.machine` report into a `Witness`: the start is the arm's `before`, the one entry is the refuting step, and `reached` is false unless item 16's walk found a way to `before`, in which case the walk's path is prepended and `reached` is true (row 69). It runs the reference and refuses to build a witness whose claim does not stand. Two changes in `Prove` come first: its `Replay` and `WitnessReport` (`prove/witness.ts:305-319`, `prove/transition.ts:575-599`) carry `supplied`, which they drop today, and which claim failed (a state Schema or `ensures`); and an arm refuted with no model (`witness: Option.none()`, `prove/machine.ts:155`) makes `History.witness` answer a typed `NoWitness`, not a throw. `History.witness` reads the report by a type-only import, so `/history` never loads the solver.

A witness takes its start from the prover or from item 16's walk from the machine's declared start. Building one from a recorded state is a separate call that takes a `Trusted` recorded history, because the witness then holds that history's data.

**A witness can be an attack recipe.** A witness of an authorization rule, or of a guard over state only the server holds, is a concrete state and message that defeats the rule, and its boundary shows the threshold. Such a witness is a server-side artifact: it is not written to the corpus or into any page bundle. Item 22's policy machines are marked so `History.witness` can say so in its result.

**From the walk.** Item 16's walk writes `Generated` histories, and its shortest path to a bad state is a `Witness` with `reached` true and a `Predicate` claim. It writes no format of its own (item 16's sharpening).

**`Temporal.walk` stays as it is, and gets no constructor into histories** (row 209 F's open question). Its steps are functions, such as "the server answers" or "the socket reconnects", walked in every order an `after` relation allows. Those are events of the host around a machine, not commands of the machine, and a function cannot be stored or replayed by another runner. Sequences of a machine's own commands are item 16's walk, which writes histories. A constructor from machine commands into `Temporal.walk` would be a second way to walk them.

## 8. The laws that hold it to the reference

Each is a generated test that can fail (rule 24), and each gets a mutation.

1. **Record, then verify.** For generated machines (with client, answer and internal arms), starts and message sequences, a history recorded from a run verifies against the reference as `Pinned` and `Agreed`, with every entry compared.
2. **Replay equals stepping.** At every prefix of a recorded history, `replay` gives the state the reference gave (the law `test/observed-values.test.ts` already holds for writes, lifted to histories).
3. **Round trip.** Encoding then decoding gives an equal history, and the hash of the encoded value is stable whether the bytes were formatted or not.
4. **Runners agree.** For every runner that supports the machine, `verify` gives the reference's result on the fields its fidelity reports: the same first differing entry, the same reason. This is how a cross-reader fixture holds a runner to the reference.
5. **A witness stands.** `History.witness` refuses to build a `Witness` whose claim does not stand at its last entry, for each of the three claims.
6. **A generated history is reproduced.** Rerunning the walk with the recorded seed and assumptions, and the caller's bounds equal to the recorded ones, gives the same bytes.
7. **No implicit adoption, no implicit trust.** Type tests: `Recorded`, `Generated` and `Witness` are each a compile error where `Authored` is asked, and a `Claimed` history is a compile error where `replay`, `cut` or `adopt` asks for `Trusted`.
8. **No secret in any byte.** Over generated Schemas that place a `Redacted` at every node kind (in a struct, a tuple, a union member, an `Option`, a `ReadonlyMap`, a `ReadonlySet`, a keyed row and a recursive `Schema.suspend`, with labels and checks), with a struct whose `_id` holds `"metakit/Redacted"` beside one in a union, and generated machines whose every input field is redacted, no byte of an encoded history (accepted inputs, refused inputs whose plain fields hold the secret's text, `Rejected` entries, written values, records), of an encoded `Verification` (including `Differs`), of a `Witness` or of a host batch contains any secret's text; encoding the history with a caller's own `Schema.toCodecJson(History.schema(M))` writes the marker too; a real struct shaped like the marker round-trips as itself; and building the Schema refuses a user declaration with its own codec. Recording refuses an arm that passes a redacted input to a foreign digest and writes the result to a plain place. No byte of an export holds a key, an input field or a record field outside its policy, and one row keeps one pseudonym within an export and different ones across two.
9. **`verifyFrom` reveals no more than dispatching.** For generated machines, server states and posted histories: the answer holds no value of the receiver's state, whatever the file's start; an entry whose writes or records differ outside the caller's view answers as one that agrees; a host-mode file is refused before any step; a supplied value in the file that differs from the receiver's changes nothing in the answer; every entry is charged to `admit`, and a refusing `admit` answers `Throttled`.

`verify` itself is not an answering reader: it says whether two runs agree, it does not claim a property. Its own errors (a comparison that ignores a field, a stop one entry late, a skip that does not taint) are held by mutations of a known history: change one written value, one refusal field, one emitted record, and the result must name that entry.

## 9. What a history leaves out, on purpose

- **Code.** A history names definitions by hash and tag; it never carries a transition. A bundle carries a definition, and the two travel side by side when a host needs both.
- **The state after each entry.** It is a fold of the writes. A long log is cut into segments instead (§4).
- **Derived values, footprints and the reasons inside a guard.** Each is a function of the state and the definition, and has its own reader (item 1's kept values, item 2's footprints, item 50(a)'s explanation).
- **Effects, timing and order between roots.** A history is one machine's steps in one order. What work was running, when an answer arrived and how two runners schedule it are stage 2's runner contract (row 150's five laws), which reads a history as its state half beside a second part for the effects. A view's observations in a UI test are the same: a second part beside the history (row 209, "Would change it"), not a second history.
- **A foreign operation's results.** `verify` reruns the call with the implementations the caller declares (§6).
- **When, where and by whom it was recorded.** No date, no commit, no machine name and no principal, as the corpus has none (row 103). The pins say what it was made with; the store says whose it is (§4).
- **Prose**, in comparisons and in storage (§2.3).

## 10. How each producer moves

| Producer | Moves to | Stage | When |
|---|---|---|---|
| `Machine.stepObserved`, `applyObserved` | the recorder and `replay`; `stepObserved` admits Schema-codable values when a state Schema is given; `applyObserved` gains a typed failure in place of its throws | 1 | with item 63's code |
| `ObservedWrite`'s stored JSON | written by the artifact value codec through `ObservedPlan` inside a history (§2.6); in memory unchanged | 1 | with item 63's code, after row 249 point 4 |
| `Why`, `Refusal`, `Origin`, `Segment` | unchanged; their wire Schemas and converters live in `/history` | 1 | with item 63's code |
| `BundleOutcome`'s step outcomes | unchanged. A helper projects a one-entry history's outcome, given the start and the declared write targets, into a `BundleOutcome`, so the corpus's step cases (bare transitions, with no-op writes and `outsideProfile` starts) keep their shape | 1 | with item 63's code |
| The corpus | gains a top-level `histories` field in `safe-int-k3.corpus.json` with one history under row 103, and its golden `metakit/history@1` hash in `golden.ts` under row 110, read by the JavaScript runners; a host outside JavaScript reads history cases after row 249's version-3 bundles carry Schemas (W4 C8 and A7) | 1, then after the gate | item 63; then W4 A7 |
| `Prove`'s `Replay` and `WitnessReport` | carry `supplied` and the failed claim's kind | 1 | with item 63's code |
| Item 13's agreement harness | generated histories verified with `Compile.runner` | 1 | after item 16 |
| Item 14's resume law | `History.cut` | 1 | optional; item 14 is done |
| Item 16's walk, `Prove.machine` | `Generated` and `Witness` | 1 | item 16's code |
| Item 46's journal | a chain of `Recorded` segments (§4) in a MAC-checked `History.Store` keyed by principal; its stage-2 fields below | 1 for the segments; 2 for the rest | item 46 |
| Item 50's devtool | reads a trusted recorded history; shows markers, never values, at redacted places | 1 for the data | item 50 |
| Item 64's contract, item 65's mutants | an authored history per contract; a mutant killed by `Differs` | 1 | after item 63 |
| Row 150's runner harness | the state half; the effects half is its own | 2 | W7 |
| `packages/successor`'s journal | its commits become `Recorded` entries once its machines are MetaKit machines; `dispatchId` and `revision` are stage 2's journal fields | 2 | W7 |
| Remote's `Scenario` and `MessageScenario` | authored histories whose start is the seeded rows and whose principal is a supplied value, once Entity's writes are transitions; `Forbidden` and `Unauthenticated` are policy outcomes (item 22) that a history then needs a place for | 3 | row 84's first slice |
| Sync's journal and upcasts | segments and item 46(f)'s migrations as expressions | 3 | stage 3 |

## 11. What is stage 1, and what waits

**Stage 1 (W12 item 63).** The `History` Schema with its four origins and its header (`mode`, `pins`, `previous`); the three command kinds, outcomes and expectations; the wire Schemas of `Why`, `Origin` and `Segment`; the redaction rewrite of every Schema a history, a verification or a host batch writes; claimed and trusted histories and `History.Store`'s two makers; the decoding limits; the history hash domain; `replay`, `replayChain`, `cut`, `verify` and `verifyFrom` (with `Verification.ForCaller`, `History.view`, `History.Stubs` and `admit`) with the reference runner and `History.fromHost`, and the compiled and SQL runners (with `Sql.VerifyClient`'s makers) in their own modules; the authoring constructor; recording, `export` with its policy and pseudonyms, and `unmarked`; `History.witness`; the corpus case. Each is a reader or a record of a machine, which is what stage 1 is (`docs/direction.md`, Stage 1), and none names a root, an application or an effect. The public surface is one new entry point, `@doeixd/metakit/history`, admitted under plan §4.3 by the consumers above. Its closure (`entry-closures.test.ts`) excludes SQL, Drizzle, the solver (`prove*`), `compile*`, `temporal*` and `storeCheck`.

**Before its code.** Item 63's code waits for [#769](https://github.com/doeixd/foldkit-plus/issues/769) (the least failing place), [#770](https://github.com/doeixd/foldkit-plus/issues/770) (a check's identity is a claim), row 249 point 4 (the artifact value codec with its escapes, plus this note's two changes to it: `Arr.keyed`'s `toCodecJson` and the reserved `metakit/` prefix; the redaction rewrite is this note's own, applied to the Schemas the codec is given), and row 248's runner pieces (`LowerUnsupportedError` and `Target.identity` as built); and for a third security review, of this revision.

**Stage 2, designed here only as a place to grow (format version 2, not built).** A journal's root name and revision (the stream, item 52(c)); an `Installed` entry, writes decided elsewhere and applied with no guard; a `Pending` entry, a command its authority has not decided; the cause of a command (the user, an answer to named work, an authority); retention policies; recorded results of foreign operations and the effects half of row 150's harness; a view's observations. Each is an added entry kind or field, which §4's rule lets version 2 add without changing a version-1 history.

## 12. Where this note departs from what was decided

- **The command names its arm by the message's tag, not by an index into a table** (row 209 A, item 46(a)). The tag is already the arm's name, is unique in a machine (`machineMakeStates.ts:470-474`), and is what the arm's own Schema decodes; an index would be a second name to keep in agreement. The hash is still written once per arm, in `pins`.
- **No checkpoint entry kind** (item 46(a), (c), (f)). A checkpoint is the start of the next segment, and a segment is a history linked to the one before by `previous` and by its start.
- **A differing hash is reported, not refused** (item 63's done-when: "refused, naming the definition, where a hash differs"). The result names the drifted arm or state Schema and still says whether the run agreed, because both answers are wanted: which rule changed, and whether that change mattered. `History.passed` is the refusal a CI step wants.
- **Stored written values are written by their Schema through the artifact value codec** (item 46(g)'s wire). The revival heuristic stays for the in-memory and page paths only.
- **Authored histories are never pinned** (row 209 A put the hash table in every header). Item 64's contract-first histories exist before any hash does.
- **The redaction marker is `{ "_id": "metakit/Redacted" }`, applied by the Schemas at every depth** (row 168 named `{ _tag: 'Redacted' }`, written by the journal's own walk). Row 168's shape is an ordinary union member's, and a walk is a second encoder a caller can bypass.
- **A recorded history stores no prose** (row 167's journal kept refusal text for reading).
- **Every supplied value under `verifyFrom` comes from the receiver** (the security review proposed marking the authority-bearing ones in the supplied Schema). A receiver has every supplied value at hand, and one rule needs no marking an author can forget.
- **`Temporal.walk` keeps its closure scenarios and gets no constructor** (row 209 F asked which).

## 13. Cost and what it breaks

Nothing published is removed, and no call site of `Why`, `Refusal`, `Origin` or `Segment` changes: their wire forms are new Schemas in `/history`. `ObservedWrite` and the page fold keep their shapes; `Machine.stepObserved` accepts more values when given a state Schema, and `applyObserved` answers a typed failure where it threw. `Prove`'s `Replay` and `WitnessReport` gain `supplied` and a claim kind. `EvidenceKeyInput` gains a `history` field. `BundleOutcome` and the corpus's existing cases are unchanged; the corpus gains a `histories` field. A new hash domain. A rough size: the Schemas, the wire converters and the redaction rewrite over every node kind about 1,000 lines; `verify`, `verifyFrom` with its view and charging, `replay`, `replayChain`, `cut`, taint tracking and the three runners about 1,200; `Sql.VerifyClient`'s makers about 200; recording, export with pseudonyms, authoring and the two stores about 650; the laws, type tests and mutations about 1,900. The codec additions are counted in row 249 point 4.

## Proposed decision row

**Question.** What one history is: what a step record holds, how a history is identified, versioned and trusted, how it is replayed and checked against a runner, what holds it to the reference, what it may never carry, and how each producer moves onto it (W12 item 63; rows 209 and 210).

**Arises in.** W12 items 2, 13, 14, 16, 22, 46, 50, 53, 63, 64, 65 and 66; W4 A4, A5 and A7; rows 25, 69, 103, 110, 150, 153, 167, 168, 184, 192, 248, 249, 250 and 251; `semantics.md` §6; issues #769 and #770.

**Decision.**

1. **One Schema, four origins.** `History.schema(machine)` is an Effect tagged union of `Recorded` (with `previous: Option<Digest<'history'>>`), `Authored`, `Generated` and `Witness`, each with `format: 'metakit-history@1'`, `mode: 'host' | 'client'`, a start state and entries, built lazily per named arm. Arms are named in code by `machine.transitions.<Tag>` (client, answer and internal arms alike) and on the wire by tag. An entry's command is `Sent` (every origin), `Raw` (`{ message, supplied? }`, `Authored` only) or `Rejected` (the tag only, `Recorded` only); its result is an exact outcome (all but `Authored`) or an expectation (`Exact`, `Admitted` with predicates over `TransitionPostEnv` and optional record expectations, or `Refused` with a pattern). Header invariants are checked at the start and after every admitted entry; a null or refused predicate fails. Predicates use core operators only.
2. **Outcomes store compared fields, never prose.** `Admitted` holds `ObservedWrite`s (all seven kinds) and records; `Refused` holds the reason's compared fields from `semantics.md` §6. `Why`, `Refusal`, `Origin` and `Segment` stay unchanged and Schema-free; `/history` owns their wire Schemas and converters (a symbol field by `Symbol.keyFor` or `Unrecordable`). `Unobservable` is not an outcome. A witness's claim is `StateInvariant` (stands on `Invalid`), `Ensures` or `Predicate`.
3. **Pinned when run.** `Recorded`, `Generated` and `Witness` pin the state Schema's interface hash, each named arm's executable hash (none for an unhashable arm) and the foreign identities those arms call; `Authored` pins nothing. `History.adopt` turns a trusted `Recorded`, `Generated` or `Witness` into `Authored`, and nothing else does.
4. **One codec, redaction in the Schemas, by a rule that fails closed.** Every value is written by its type-side Schema through row 249 point 4's artifact value codec (with `Arr.keyed`'s `toCodecJson` annotation, the lossless escapes, and the whole `metakit/` `_id` prefix reserved and escaped in real data) and `ObservedPlan`. The Schemas of a history, a `Verification`, a `Witness` and a host batch replace every node whose representation id is `effect/schema/Redacted`, found by a walk over every AST node kind (declarations' type parameters, tuples, `Suspend` lazily), with a codec that writes `{ "_id": "metakit/Redacted" }` and decodes that marker alone, as absence; a declaration the walk cannot see through is refused, naming the place; `disallowJsonEncode` gets the marker; at a node that is not redacted an unescaped marker is refused. A redacted state place must allow absence. A recorder never writes `Raw`, writes every step-1 refusal as `Rejected` (tag only when it names an arm), stores no `UnknownMessage` tag and no prose. Recording refuses an arm that copies a redacted value to a plain place, an opaque term or foreign call counting as reading every redacted place it reaches. A written place must be a place of the state Schema, of a fitting kind, with a key of the key Schema. Leaving the process is `History.export` with an allow-list of state places, input, supplied and record fields; keys of keyed lists outside it become per-export HMAC pseudonyms; `History.unmarked` lists every field and keyed list a policy should consider.
5. **Decoding gives `Claimed`; only the module gives `Trusted`.** Decoding checks bytes and depth, then `format`, then named work limits (entries, rows, predicates, invariants, nodes, strings, segments), then decodes with `onExcessProperty: 'error'` against the receiver's machine, then refuses any non-core operator in any expression. Only the recorder, the authoring constructor, the witness and walk constructors and the two store makers (`History.Store.files`; `History.Store.authenticated`, which checks a MAC over key id, principal, root, position and hash and an authenticated head) give `Trusted`. `replay`, `replayChain`, `cut` and `adopt` take `Trusted` only; an evidence key cites a `Trusted` history or a `Claimed` one after a `verify` that `History.passed`, with the runner's target identity.
6. **Identity, versions and chains.** A history's hash is under `metakit/history@1` over `Hash.canonical` of its wire value. A format version only adds; a reader refuses versions it does not name. A long log is a chain of `Recorded` segments replayed by `History.replayChain(store, head)`, refused at the first segment whose `previous` is not the hash of the one before or whose start is not where that one's replay ended; `replay` takes only a segment with no `previous`. A hash is a name, not a capability: a store keys histories by principal, and a hash published outside it is keyed or covers only trusted, non-personal histories.
7. **Two operations, and a receiver's form that reveals no more than dispatching.** `replay` folds writes with no rule run and answers a typed failure for a write that does not fit. `verify(history, runner)` reruns from the history's start with its supplied values, stops at the first differing entry, skips and taints per rows 184 and 192 (a `Trusted` history advances by its recorded writes, a `Claimed` one stops), and takes a budget. The result keeps identity (`Pinned`, `Drifted` with the state Schema and each arm, removed arms included, `Unhashable`, `Unpinned`) apart from the run (`Agreed` and `Partial` with fidelity, `Differs` at `'start'` or an entry with compared fields only, `Unsupported` with `LowerUnsupportedError`, `Missing`, `Exceeded`, `Failed` with a typed reason); `History.passed` is the strict check. `verifyFrom(history, runner, { state, supplied, visible, foreign, admit, budget })` starts from the receiver's state, ignores the file's start and supplied values, dispatches as a client and refuses a host-mode file, compares only through the caller's view, takes `History.Stubs` for foreign operations, charges every entry to the application's `admit` as a dispatch, has a bounded budget, and returns `Verification.ForCaller`: a verdict, an entry index and a kind of difference, with no value, place or hash.
8. **Runners compose with row 248.** A runner has a name, a fidelity (`full` or `state-only`), an optional target identity, and `prepare(machine, arms, mode)` failing with `LowerUnsupportedError`. `History.runner` is the reference; `History.fromHost` lifts a row 248 host, whose batches carry the marker and whose `prepare` answers `Unsupported` for an arm reading a redacted place; `Compile.runner` runs through `Compile.jsTarget`; `Sql.runner` runs through `Sql.sqlTarget` at `state-only` fidelity over flat rows, refusing arms with supplied values or no writes or reading an unseeded table, in a database of its own made by a `Sql.VerifyClient` maker (in-memory SQLite; a throwaway Postgres database and role with no other grants), and refused by name on D1 and any backend without a maker. Foreign operations under `verify` come only from a declared `History.Foreign`; without it such an arm is `Unsupported`. An authority never runs `verify` on a history it did not write.
9. **`Temporal.walk` is unchanged and gets no constructor into histories.**
10. **Stage 1 is items 1 to 9 in a new entry `@doeixd/metakit/history`**, whose closure excludes SQL, Drizzle, the solver, `compile*`, `temporal*` and `storeCheck`; `History.witness` reads `Prove`'s report by type only, and `Prove`'s `Replay` and `WitnessReport` gain `supplied` and the claim kind. Its code follows #769, #770, row 249 point 4 and row 248's runner pieces. Roots, revisions, installations, pending commands, causes, retention, recorded foreign results and the effects and view halves are stage 2's, added as format version 2.

**What the reviews changed.**

- *The design review* (`6c0342fe7`, verdict Amend): arms by `machine.transitions.<Tag>` over all three arm kinds, with `mode` in the header (was `Machine.messages`, client arms only); `Why`, `Refusal`, `Origin` (which the first draft missed) and `Segment` stay Schema-free with wire Schemas in `/history` (was: become Schemas, changing every call site and loading Schema on every page); a witness's claim is a union that stands on `Invalid` after item 66 (was: the claim fails after the last entry), and `Prove` carries `supplied`; `previous` on `Recorded`; `Drifted` covers the state Schema and removed arms, `Unhashable` is its own tag, and `History.passed` is the strict check; values through row 249's codec and `ObservedPlan` (was: a third codec, and a wrong account of `applyObserved`); `Runner` composes with row 248 (`LowerUnsupportedError`, fidelity, `Target` identity, `History.fromHost`), and `Sql.runner` is `state-only` with its real limits stated; `adopt` takes `Recorded | Generated | Witness`; rows 184 and 192's taint tracking; and the open decisions it listed (supplied values in authoring, `Raw` supplied values, invariants at `'start'`, lazy record Schemas, limits, empty histories and `cut`'s bounds, the corpus's `histories` field, `BundleOutcome` as a projection helper rather than a rewrite, #769 as a prerequisite).
- *The security review* (`d72ab1aa1`, 4 High, 8 Medium, 3 Low): H1, decoding gives `Claimed` and only `Trusted` histories replay, cut or adopt, `verifyFrom` checks against the receiver's state, and a chain's segments must link by `previous` and by start; H2, a recorder writes `Rejected` and never `Raw`, and no prose is stored; H3, the marker is in the Schemas at every depth, for histories, verifications and witnesses, with the no-byte law, and `disallowJsonEncode` gets the marker; H4, `Sql.runner` in a rolled-back scratch database with its own client, foreign operations declared for `verify`, every supplied value from the receiver under `verifyFrom`, `Differs` with compared fields only and `Failed` with a typed reason. M1, recording refuses a secret copied to a plain place; M2, `Partial` and taint tracking; M3, named work limits, a budget with `Exceeded`, header bounds never acted on, `replay` never throws; M4, core operators only in predicates; M5, the origin is a claim and evidence keys follow trust; M6, hashes are names and stores key by principal (a root id in the segment header is not added: it is stage 2's field, and the start-equals-end link and the store's principal key cover splicing); M7, policy witnesses stay on the server and a witness from a recorded state needs a trusted history; M8, `History.export` and `History.unmarked`. L1, `History.forCaller`; L2, the marker decodes only at a redacted node; L3, a written place must be a place of the state Schema.

**What the second security review changed** (`18d902ab3`, 2 High, 7 Medium, 3 Low; every finding applied, one in a different form, noted).

- *H1, `verifyFrom` answered with the server's values and was a free oracle.* It now reveals no more than dispatching the same commands as that caller would: it starts from the receiver's state and ignores the file's start and supplied values, dispatches as a client and refuses a host-mode file, compares only through the caller's view (`History.view`), restricts the file's expressions to the input and the view, takes `History.Stubs` only, charges every entry to the application's `admit` as a dispatch (a refusal counts; `Throttled` when admission refuses) under a bounded budget, and returns `Verification.ForCaller` with no value, place or hash (§6). The note says what it cannot protect (a limit kept in the state) and that a server wanting authoritative outcomes dispatches. Law 9.
- *H2, `export` leaked keys, inputs and records.* The policy names state places and input, supplied and record fields by typed reference; keys of keyed lists outside it become `metakit/Pseudonym` values, an HMAC-SHA-256 of the list's place and the key's canonical bytes under a 32-byte key drawn per export and discarded, so stable within one export and unlinkable across exports (§7). Law 8 covers it.
- *M1, `Trusted` from any store, and a MAC that bound too little.* `History.Store` has two makers the module owns; any other bytes give `Claimed`. The MAC covers key id, principal, root, position and hash, with an authenticated head; `History.replayChain` checks the links, `replay` takes only a segment with no `previous`, and the first retained segment is accepted by its MAC (§4, §5).
- *M2, the scratch database was not confined.* `Sql.VerifyClient` has makers only: an in-memory SQLite per run; a throwaway Postgres database and a role with no other grants, no server-file or program roles, no `dblink` or `postgres_fdw`. D1 cannot confine and is refused by name (its SQL verifies on in-memory SQLite), as is any backend without a maker; an arm reading an unseeded table is `Unsupported` (§6).
- *M3, the host codec was unsaid.* Host batches use row 249's artifact value codec over the rewritten Schemas, so a redacted value crosses as the marker; `prepare` answers `Unsupported` for an arm reading a redacted place; `Crashed` maps to a typed `RunFailed`. The review proposed plain values to a host in the application's trust domain instead; not taken, because "in our trust domain" is a claim no type checks, and a host may run on another machine (§6).
- *M4, the rewrite was a list of positions.* It is a walk over every node kind, recognising `effect/schema/Redacted` by representation id, through declarations' type parameters and `Suspend`, refusing a declaration it cannot see through; the `metakit/` prefix is reserved and real data with it is escaped, so the marker never shares bytes with a value (§2.6).
- *M5, a decoded body failing its check, and `UnknownMessage.tag`.* Every step-1 refusal is recorded as `Rejected`, with the tag only when it names an arm; `UnknownMessage` stores no tag (§2.2, §2.3).
- *M6, opaque reads.* An opaque term, custom operation or foreign call is taken as reading every redacted place its arguments or scope reach (§2.6).
- *M7, evidence after any `verifyFrom`.* Evidence cites a `Claimed` history only after a `verify` that `History.passed`, with the runner's target identity; `Partial` and `verifyFrom`'s answer are never evidence (§5).
- *L1:* decoding refuses non-core operators in every expression, invariants and witness claims included (§3). *L2:* `verifyFrom` has a bounded budget and default decoding limits. *L3:* a redacted state place must allow absence, and the rewritten node decodes the marker only (§2.6).

**Rejected.**
- *A table index per command* (row 209 A): a second name for the arm beside its tag.
- *Pinning authored histories:* a contract's histories precede any hash (item 64).
- *Refusing a history whose pins differ:* it hides whether the change mattered, which is what a log on a new build and a mutant are run to find out.
- *Checkpoint entries:* a segment that starts at the checkpoint is the same thing with no new kind.
- *Keeping `ObservedWrite`'s revival for stored values,* and *a history codec of its own:* the first guesses a shape from the prior state; the second is a third value codec beside row 249's and `ObservedWrite`'s.
- *Turning `Why`, `Refusal`, `Origin` and `Segment` into Schemas in place:* every page would load Schema, every call site would change, and `Refusal`'s private brand would be at risk, for a wire form only `/history` needs.
- *Redaction as a walk in the history's encoder* (row 168's form): any other route through Effect's codec writes the plain value.
- *Failing the encode on `disallowJsonEncode`:* the marker carries nothing of the value and keeps recording total.
- *Storing refusal prose for readable logs:* Effect's parse messages print the value they got.
- *Marking authority-bearing supplied values in the supplied Schema:* under `verifyFrom` the receiver supplies them all, which needs no marking.
- *A constructor from machine commands into `Temporal.walk`:* a second walk of the same sequences.
- *Comparing prose:* rewording a message would move every test.
- *An application-written `History.Store`:* nothing would stop one over data its users wrote, and every history in it would be `Trusted`.
- *Comparing the file's start under `verifyFrom`, or returning differing values to the caller:* either answers the caller with the server's state.
- *Refusing an export whose places hold keys outside the policy* (the review's alternative): pseudonyms keep a bug report readable and leak nothing across exports.
- *Plain values to a host the application calls trusted* (the review's M3 proposal): a brand no check can back, for a process that may run elsewhere.
- *Running `Sql.runner` on D1 inside a batch:* D1 has no interactive transaction and no scratch database to confine it.

**Breaks.** No call site of `Why`, `Refusal`, `Origin` or `Segment`. `Machine.stepObserved` accepts more values with a state Schema; `applyObserved` answers a typed failure where it threw. `Prove`'s `Replay` and `WitnessReport` gain fields. `EvidenceKeyInput` gains `history`. The corpus gains a `histories` field with its existing cases unchanged. A new entry point and a new hash domain. Row 249 point 4's codec reserves the whole `metakit/` `_id` prefix (it escaped three ids). About 5,000 lines with tests, beside row 249 point 4's codec.

**What would change it.** A journal entry that a test must not carry, or the reverse, that an added field cannot express (row 209's own condition); a runner that cannot report a next state, only writes (then comparison by writes is weighed); per-place encoding costing a recorded step more than the step itself (then a cached codec per place, or the revival kept for recording with Schema decoding on read); W7 finding that a UI test needs observations the state does not determine (then the second part beside the history, as §9 says); an application that needs `verifyFrom` where its limits live in the state (then a commit-free counter beside `admit`, or `verifyFrom` is dropped as a server form); a backend the project adopts with no way to make a scratch database (then `Sql.runner` stays refused there).

**Owed.** A third security review, of this revision (`reviews.md`: a review that finds a High is run again after the fixes; the second found two). #769, #770, row 249 point 4 and row 248's runner pieces before item 63's code. The H3 findings in today's code (appendix) as issues.

**Done when** (item 63's, amended by this row). For a transfer between two accounts, an authored history of an admitted step and one refused for insufficient funds verifies `Agreed` on the reference and the compiled step, and on the SQL replay at `state-only` fidelity, with one call each; a recorded history of the same run verifies through the same function as `Pinned` and `Agreed`, and the same recorded history against the rule with its guard edited reports `Drifted` naming `Transfer`; a refuted arm of `Prove.machine`, including one with supplied values and one refuted by the state Schema, becomes a `Witness` that `verify` reports as still standing (the latter through `Invalid`), and `History.witness` refuses a step that does not break its claim; a history round-trips JSON with a stable hash; `Recorded`, `Generated` and `Witness` are type errors where `Authored` is asked, and a decoded history is a type error where `replay` asks for `Trusted`; a `Machine.states` machine with an answer arm records and verifies; an arm a runner cannot lower reports `Unsupported`, not a failure, and `Sql.runner` reports arms with supplied values or no writes as `Unsupported`; a `Raw` body that is not a valid input verifies as refused with `Input`, and a recorder given that body writes a `Rejected` entry; no secret appears in any byte of an encoded history (accepted and refused inputs, `Rejected` entries, every stored field), `Verification` (`Differs` included) or `Witness` (law 8); a history whose every input is redacted verifies as `Partial`, not `Agreed`, and an entry reading a place a skipped entry wrote is skipped too; a `verifyFrom` whose posted start differs from the receiver's state returns no value of that state, one whose entry's writes differ returns no runner value, a host-mode file is refused before any step, and every entry is charged to `admit` (law 9); an export of a history over a keyed list of emails, allowing only `title`, holds no email, no input text and no record field outside the policy, and gives a row the same pseudonym within the export and a different one in a second export; a chain with a spliced segment, a segment moved under another principal's key and a chain rolled back behind its head are each refused; `Sql.runner` on a D1 client is refused by name; a body that decodes but fails its input check is recorded as `Rejected`; building the Schema refuses a user declaration with its own codec; decoding refuses a write to `__proto__`, a predicate with a foreign call, and a history past each named limit; a one-entry history's outcome projects to `BundleOutcome` and the corpus's existing cases are unchanged; the corpus holds one history under row 103 and its golden hash under row 110; laws 1 to 9 are generated tests; a mutation spec, including a `verify` that stops one entry late, one that skips a compared field and one that does not taint; the changelog entry.

## Appendix: does Effect's codec write a secret anywhere today?

The security review's H3 rests on one fact: Effect's JSON codec for `Schema.Redacted` writes the plain value (`Schema.ts:16869-16881`, `SchemaGetter.transform(Redacted_.value)` unless `disallowJsonEncode`). Probed at `6c0342fe7` with Effect 4.2.0, a struct `{ k: Redacted(String), o: Option(Redacted(String)) }` encodes:

- through `Schema.toCodecJson(Schema.toType(S))`: `{"k":"s3cret-a","o":{"_tag":"Some","value":"s3cret-b"}}`, the plain text at both depths;
- through `Schema.encodeSync(S)` then `JSON.stringify`: `{"k":"<redacted>","o":{…,"value":"<redacted>"}}`. A plain encode leaves the `Redacted` instance in place, and its `toJSON` (`Redacted.ts:209`) writes `<redacted>`. That leaks nothing, and silently loses the value.

Every place that writes a value of an application's Schema to JSON, checked by reading the source:

| Where | How it writes | A `Schema.Redacted` field becomes |
|---|---|---|
| `packages/metakit/src/definitionHash.ts:171-190` (a machine's start in its contract payload), kept by `transitionHash.ts:80-84` and written as text by `toolingManifest.ts:202-204, 271` into `Manifest.definitions[].canonical.contract` | `Schema.toCodecJson(Schema.toType(stateSchema))` | **the plain text.** Probed: `Tooling.manifest` of a machine whose declared start holds `Redacted.make('s3cret-zz')` returns a manifest whose JSON contains `s3cret-zz`, and the public contract hash is taken over it, so the hash confirms a guessed secret |
| `packages/guard/src/policyMembers.ts:125-127, 193-197` (`Policy.keyOf`) | `Schema.toCodecJson(principal)`, then `JSON.stringify` into a key | the plain text, in a string held in memory as a live-stream key (`remote-server/src/index.ts:1324, 1378`; `fetch.ts:463`); not written to a store or the wire by the code read |
| `packages/metakit/src/evidenceStore.ts:39-48` (`keep`, `recall`) | `Schema.fromJsonString(Schema.toCodecJson(schema))` | the plain text for a Schema that has one; today its only caller stores compiled SQL (`sqlStoredCompile.ts:164-176`), and `keep` is not exported, so nothing secret is written |
| `packages/metakit/src/transitionObserve.ts:218` and `transitionObserveDomain.ts:54-115` (item 46(g)'s observed writes) | refused before writing | nothing: the step is `Unobservable` |
| `packages/sync/src/sync.ts:548-586` (messages, shared state, the replica state) with `indexedDb.ts:194, 204`, and `serverJournal.ts:300-305, 429` | `Schema.encodeSync`, then IndexedDB's structured clone or `JSON.stringify` | `"<redacted>"` or an empty object: no leak, and the value is lost |
| `packages/durable/src/codec.ts:42-47` with `journal.ts:535-554, 1437, 1629` (Sync's journal store) | `Schema.encodeSync`, then `JSON.stringify` | `"<redacted>"`: no leak, value lost |
| `packages/remote/src/remote.ts:877`, `outboxStore.ts:326` (the outbox), `persistenceCore.ts:553` (the persisted cache, through `queryIdentity.ts:93`) | `Schema.encodeUnknownEffect`, then `JSON.stringify` or `stableStringify`, which writes own keys only | `"<redacted>"` or `{}`: no leak, value lost |
| `packages/successor/src/eventSourced.ts:171-172`, `sqlite.ts:27-32` (the successor's journal) | `Schema.encodeSync`, then decoding as `Schema.Json` | refused (a `Redacted` instance is not JSON) |
| `packages/agent/src/audit.ts:101-160` (the agent audit log) | its own `snapshot` and name-based `redact` | own keys only: no leak |

So one path writes a secret in plain text today: a machine's declared start, through `Tooling.manifest` and the machine's contract hash. It needs a secret in the start itself, which is rare in source but natural for a start built from configuration. The Sync, durable and Remote rows are a different defect: a redacted field in a stored value does not survive the round trip, silently. Both are owed as issues (the row's "Owed").
