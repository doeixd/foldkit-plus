# How do you write down what a machine did, once, for every tool?

You have a rule that moves money between two accounts. You want four things from it, and each of them is a list of steps with what happened at each one:

- **A test you write by hand.** Start with `a = 10, b = 0`. Transfer 5: it is admitted and `a` is now 5. Transfer 20: it is refused, because `a` holds too little. You want this one file to run against the rule as written, against the same rule compiled into a page, and against the same rule run as SQL, with one call each.
- **A log of what really happened.** A running application records each step it took. Later you run the log against a new build to find out which rule changed, or fold it to rebuild the state.
- **A counterexample you can rerun.** The prover says "this rule can break your invariant" and shows a state. You want that as a file that fails when you replay it, so it becomes a regression test.
- **A sequence a generator found.** A walker sends seeded random messages to the machine and finds the shortest sequence that reaches a bad state.

MetaKit is about to build all four, and each one would invent its own format. This note proposes one value for all of them, called a **history**: a start state, then a list of steps, each with what was sent and what came of it. A test is a history someone wrote. A log is a history a run wrote. A counterexample is a history a prover wrote. One function checks any of them against any program that can run the rule.

A history is also a file that lands in test folders, logs and CI reports, so the note says plainly what one may never hold: a secret, in any byte. In stage 1 every history is one the application made and reads back itself. Taking a history from someone the application does not trust, or handing one to them, is designed in §11 as conditions and built later.

**For maintainers building MetaKit, the first stage of the project** (`docs/direction.md`). This is the design note for [W12 item 63](./metakit/workstreams/W12/item-63.md), which [row 209](./metakit/decisions/209.md) and [row 210](./metakit/decisions/210.md) added from issue `#750` ([the review](./metakit/probes/fable-rfc-751-750-2026-12-11.md)). §7 of [the plan](./metakit-PLAN.md) puts it before the code of item 16 (generated scenarios) and item 46 (the journal), because each of those would otherwise freeze a format for a list of steps. Nothing here is built. Source locations are at `1fc130e55`, relative to `packages/metakit/src/` unless stated. Code blocks are sketches with proposed names, not compiled.

**Reviews.** A [design review](./metakit/probes/history-design-review-2026-12-14.md) (`6c0342fe7`) and three security reviews ([first](./metakit/probes/history-security-review-2026-12-14.md) `d72ab1aa1`, [second](./metakit/probes/history-security-review-2-2026-12-14.md) `18d902ab3`, [third](./metakit/probes/history-security-review-3-2026-12-14.md) `5d6a1ddd7`), all on 2026-12-14. Each security review found Highs, and nearly all of them sat where a history crosses a trust boundary: a server checking a client's file, an export for a bug report, a store that vouches for bytes. So after the third, the coordinator cut stage 1 to the application's own trust domain and kept every requirement the reviews found as the conditions of §11. A [fourth security review](./metakit/probes/history-security-review-4-2026-12-14.md) (`8319c95bf`, 1 High, 4 Medium, 4 Low) checked the cut design; its fixes are applied here. The decision row at the end records what each review changed. Code waits for #769 and #778, and ends with a security review of the code.

## Terms used below

- A **transition** is one guarded change of a state: a guard (a condition that must be true), writes (each gives a field its next value) and emits (records the change reports). It is data, not a function, so tools can read it.
- A **machine** is a state Schema plus named transitions, its **arms** (`Machine.make({ state, transitions: { Transfer } })`). You step it by sending a **message**, `{ _tag: 'Transfer', input }`, whose tag names the arm. In code you refer to an arm by the value `Bank.transitions.Transfer`. A machine built with `Machine.states` has client arms a caller may send, answer arms and internal arms; all three are in `machine.transitions`.
- A step is **dispatched** as the host (`Machine.dispatch`, every arm) or as a client (`Machine.dispatchClient`, client arms only).
- A **step** is one message applied to one state. It is **admitted** (it gives a next state and records) or **refused** (it gives a reason and changes nothing). `docs/semantics.md` §6 lists every reason; §2.3 repeats them.
- **Supplied values** are inputs the host provides rather than the caller, such as the current time or the principal. MetaKit has no clock and no randomness, so anything that varies between runs enters as a supplied value.
- The **reference** is `Transition.step` and `Machine.dispatch`: the evaluator every other reader must agree with or refuse (plan rule 1).
- A **runner** is anything that can perform a step: the reference, the compiled page step (`Compile.machine`), or a SQL `UPDATE` over rows (`Sql.toUpdate`). A **target** is row 248's value every lowering door runs (`Compile.jsTarget`, `Sql.sqlTarget`); a **host** is row 248's out-of-process runner, asked in batches.
- A transition's **executable hash** is the content hash of everything its step runs and checks (`metakit/transition@6`, rows 249 and 251). Two transitions with the same executable hash give the same outcome on the same values.
- The **artifact value codec** is row 249 point 4's one Schema-directed JSON codec for values, with escapes for what JSON cannot hold (`-0`, `NaN`, `Infinity`, `undefined`). It is decided and not built.
- A place is **redacted** when its Schema is `Schema.Redacted`, at any depth. Effect's own JSON codec writes a redacted value's plain text (see the appendix), so "redacted" here always means "written as a marker, never as its value".
- The application's **trust domain** is the code and storage it controls: its own runs, its tests and corpus, a developer's tools, a server reading its own journals.

## 1. What records a list of steps today

Six things in the repository already hold "a start, then steps, then what happened", each in its own shape. Each becomes a producer or a reader of the history.

| What | Where | Stage |
|---|---|---|
| An observed step: one step's writes as `ObservedWrite`s, folded back by `Machine.applyObserved` | `transitionObserve.ts:193`, `transitionObserveSchema.ts:117-157` | 1 |
| A test vector: one bundle call and its outcome | `conformanceVectors.ts:37-50`, the corpus (row 103) | 1 |
| A closure scenario: named steps that are functions, walked in seeded orders | `Temporal.walk` (`temporalWalk.ts`) | 1 |
| A Remote scenario: a write against Entity backends, and `MessageScenario` | `packages/remote/src/scenario.ts` | 3 |
| The successor's journal: commits per stream | `packages/successor/src/journal.ts` | 2 |
| Sync's journal: operations, upcast by plain functions | `packages/sync/src/journal.ts` | 3 |

An `ObservedWrite` is one of seven kinds: `path`, `delete`, `membership`, `keyed-field`, `keyed-field-delete`, `keyed-remove` and `keyed-insert` (with its index). `applyObserved(state, writes, { schema })` decodes each value by the state Schema's cached `ObservedPlan` (`transitionObservePlan.ts:127-139, 267-370`). Four more formats are designed and not built: item 16's traces and counterexamples, item 46's journal, row 150's harness for the interpreted, prepared and compiled runners, and item 13's agreement harness generalised to many steps.

Four facts shape the design:

1. **A refusal cannot be stored today.** A refusal reason (`Why`, `transitionStep.ts:43`) is a `Data.TaggedEnum`, not a Schema. It holds a `Refusal` (a frozen `Data.TaggedError` with a private brand, `nodeOps.ts:89-127`), an `Origin` (`transitionStep.ts:32-37`), and places made of `Segment`s (`storedPath.ts:10-14`), where a field may be named by a symbol and a key is any value. These live in modules every page loads, which import no runtime `Schema`.
2. **Recording refuses a secret.** `Machine.stepObserved` answers `Unobservable` for a written `Date`, `Map`, `URL`, class instance and every `Redacted` (`transitionObserveDomain.ts:54-115`), because its wire is plain JSON.
3. **Effect's JSON codec writes secrets.** `Schema.toCodecJson(Schema.Redacted(S))` encodes the plain value unless the Schema was made with `disallowJsonEncode` (`Schema.ts:16874-16879`).
4. **The SQL path replays one call, not a machine.** `Sql.toUpdate` lowers one transition for one input at a time (`sqlStatements.ts:591-647`), refuses a transition with no writes (`:615`), passes `supplied: {}` (`:599, 627-629`), returns no records, and does not say which reason refused a row.

## 2. What a history holds

A history is a header (which definitions it is about, how it was dispatched, and the state it starts from), a list of entries (each a command and what came of it), and a tag saying who wrote it.

```ts
// Sketch, for a machine M
declare const Made: unique symbol                 // module-private: only the in-process constructors set it (§3)
type History<M> = (Recorded<M> | Authored<M> | Generated<M> | Witness<M>) & { readonly [Made]: true }

interface Recorded<M> {
  readonly _tag: 'Recorded'
  readonly format: 'metakit-history@1'
  readonly mode: 'host' | 'client'
  readonly pins: Pins<M>                          // §2.1
  readonly previous: Option<Digest<'history'>>    // §4: the segment this one continues
  readonly start: StateOf<M>
  readonly entries: ReadonlyArray<{ readonly command: Recorded.Command<M>; readonly outcome: Outcome<M> }>
}

interface Authored<M> {
  readonly _tag: 'Authored'
  readonly format: 'metakit-history@1'
  readonly mode: 'host' | 'client'
  readonly start: StateOf<M>
  readonly invariants: ReadonlyArray<Predicate<M>>
  readonly entries: ReadonlyArray<{ readonly command: Authored.Command<M>; readonly expect: Expectation<M> }>
}
// Generated adds { seed, bounds, assumptions }; Witness adds { claim, reached } (§2.4).
```

The four variants are one Effect Schema built from the machine, `History.schema(machine)`, a tagged union made with `Schema.toTaggedUnion` (as `ObservedWrite` already is). Its Type side is `History.Decoded<M>`, never `History<M>`: the brand `Made` is not part of any Schema, so every route that decodes bytes, the module's own or a caller's `Schema.decodeUnknownSync(Schema.toCodecJson(History.schema(M)))`, ends at a value that cannot be installed (§3). A function that asks for `History.Authored<M>` refuses a `History.Recorded<M>` at compile time. The Schema is built lazily per arm, so an arm whose emits `Machine.records` cannot describe (`machineRecords.ts:85-133`) stops nothing until a history sends it.

### 2.1 The header

- **`format`** is `'metakit-history@2'` (§4). A text of `'metakit-history@1'` is read as it was, and the history keeps that format, its text and its hash. Format 2 spells a null or an `undefined` as an envelope where a place takes both (#931).
- **`mode`** says whether each command was dispatched as the host or as a client. A client history names only client arms.
- **`pins`** (all but `Authored`) name the definitions the history was made with: the state Schema's interface hash (`Artifact.schemaFingerprint`); for each arm the history sends, its tag and executable hash (none for an `Opaque` arm); and the identity of each foreign operation those arms call. Only the arms used are pinned, so editing an arm a history never sends does not make it stale.
- **`previous`** (`Recorded` only) is the hash of the segment this one continues (§4).
- **`start`** is a whole state, written by the state Schema. The machine's declared start is not referred to instead, because it is in the contract hash, not the executable hash (row 251).

### 2.2 An entry: what was sent

A **command** is the message as a host would receive it, plus its supplied values. There are three kinds:

| Kind | Holds | Who may write it |
|---|---|---|
| `Sent` | the arm's tag, the input and the supplied values, each written by its Schema | every origin |
| `Raw` | `{ message, supplied? }` as JSON, handed to the step undecoded | `Authored` only, to test a bad body |
| `Rejected` | the arm's tag, only where the body named an arm of the machine | `Recorded` only |

A recorder never writes `Raw`: a body that does not decode was never walked by a Schema, so nothing in it can be found and redacted, and a mistyped password is exactly such a body. The same holds for a body that decodes but fails its input check (an email field holding a pasted password fails its pattern). So a recorder writes `Rejected` for **every entry refused at step 1** of `semantics.md` §6: `Input`, `Supplied`, `UnknownMessage`, and `Unreadable` or `Unavailable` at stage `Input` or `Supplied`. Its outcome stores the reason's tag and stage only, **never a place**: a place in an unvalidated body is a key the client chose, where a password can sit. `verify` reports a `Rejected` entry as skipped, and `replay` passes over it. Decoding refuses a `Raw` in any origin but `Authored`, and a `Rejected` in any but `Recorded`.

An instant is a supplied value (row 25), so a recorded clock reading is in the command and replays the same.

### 2.3 An outcome: what happened, exactly

An **outcome** is `Admitted` (the writes as `ObservedWrite`s, each value written by the state Schema's member at that place, and the emitted records, each by its record Schema) or `Refused` (the reason's compared fields, below, and no prose).

| Reason | When | Stored and compared |
|---|---|---|
| `Input`, `Supplied` | The input or supplied values fail their Schemas | the tag |
| `UnknownMessage` | The message names no arm | the reason alone |
| `Guard` | The guard answered `false` or null | `answer` |
| `GuardRefused` | The guard itself refused | the refusal's `reason` and `at` (operator id) |
| `Evaluation` | A written value or an emit refused | the refusal's `reason` and `at` |
| `Unwritable` | A write cannot go where it points | `target` |
| `Invalid` | The next state fails a Schema the step keeps (item 66) | `at`, `origin` |
| `Unreadable`, `Unavailable` | A value is not data, or a check could not finish synchronously | `stage`, `at` |

**Text written for people is never stored.** A refusal's `detail`, `Unwritable`'s `detail` and `Unreadable`'s `kind` are left out: an `Input` detail is worded from Effect's parse issue, which prints the value it got. A reader that wants a sentence words one from the stored fields.

**The wire form is the history's; the runtime types stay where they are.** `Why`, `Refusal`, `Origin` and `Segment` keep their shapes and `Refusal` its private brand. `@doeixd/metakit/history` owns their wire Schemas (`Why.Wire`, `Origin.Wire`, `Segment.Wire`) and two pure converters. A field named by a registered symbol is written by `Symbol.keyFor`; an unregistered symbol makes recording answer `Unrecordable`, naming the place. A page that does not import `/history` loads nothing new.

**A place never passes through a secret.** A place (`Invalid.at`, `Unreadable.at`, `Unavailable.at`, `Unwritable.target`, a write's path) can hold keys: a keyed row's key, a `Schema.ReadonlyMap` key, a `Schema.Record` key. Two rules keep a secret out of it:

- **A place stops at its first redacted ancestor, in memory as on the wire.** A failure inside `apiKeys: Redacted(Record(String, Int))` is placed at `apiKeys`. The rule is applied at the source, not only by the converter: the checker's decoded-form walk stops a place where it unwraps a `Redacted` (`wholeCheck.ts:348-352`), so every `Why` that `Machine.dispatch`, `Machine.stepObserved` and `History.record` return already holds the stopped place. That is the fix for today's checker, which does not stop there (the probe in the appendix shows `Machine.dispatch` refusing with the record's key in clear), and is [#778](https://github.com/doeixd/foldkit-plus/issues/778). Every typed failure `/history` defines (`Unrecordable`, `replay`'s failure for a write that does not fit, `RunFailed`) holds stopped places too. A host's or another runner's answer is not trusted to have stopped its places: the converter stops them again before the answer is compared or stored. So what an application logs (`Effect.logError`, `Cause.pretty`, `JSON.stringify` of a refusal) holds no key from inside a secret.
- **A key is written by its container's key Schema.** A redacted node anywhere inside a `ReadonlyMap` key or a `ReadonlySet` member is refused when `History.schema` is built (§2.6): two keys differing only in a redacted part would write the same bytes, and a place naming one would name several. `Arr.keyed` refuses a redacted key Schema (`keyAdmission.ts:172-175`), so a keyed row's key is in clear, as the row's own fields are.

**One bit of a secret can show.** A guard or a written value that reads a redacted place decides whether the step is admitted or refused, and a refusal's stored fields (`Guard`'s `answer`, an `Evaluation`'s `reason`, such as `non-finite` on a division by the secret) are a function of it. That is inherent in recording admitted versus refused, and is not a value written down; an application whose rule must not reveal even that does not record the arm.

A place can be compared across runners once [#769](https://github.com/doeixd/foldkit-plus/issues/769) is built: today `Invalid.at` still follows the order fields were declared in, which no hash reads. Item 63's code waits for it (§10).

`Unobservable` (`transitionStep.ts:62`) is `Machine.stepObserved` saying its wire cannot carry a value. It is not an outcome and never appears in a history.

### 2.4 Who wrote it, and what that claims

The `_tag` is the strength of the evidence (plan rule 4):

| Origin | Who wrote it | Extra fields | Entries hold | Pinned |
|---|---|---|---|---|
| `Recorded` | a run | `previous` | exact outcomes | yes |
| `Authored` | a person or agent, without running the rule | `invariants` | expectations (§2.5) | no |
| `Generated` | a seeded walk (item 16) | `seed`, `bounds`, `assumptions` | exact outcomes | yes |
| `Witness` | a reader's counterexample | `claim`, `reached` (row 69) | exact outcomes | yes |

**A history whose outcomes came from running a definition is pinned to it; one written without running it is not.** So a test can be written before the rule exists (item 64: a contract carries its histories before it has an executable hash), and a log cannot pass as a test. `History.adopt(history)` is the only way to turn a `Recorded`, `Generated` or `Witness` into an `Authored`: it drops the pins and turns each exact outcome into an exact expectation, because someone has read it and vouches for it. It refuses a history holding a `Rejected` entry, since `Authored` cannot hold one.

**A witness names the claim it breaks.** Since item 66 a step never returns a state its Schemas refuse, so `claim` is a union of what can fail on replay:

- `StateInvariant { at, origin }` stands when the last entry is refused with `Invalid` at that place and origin.
- `Ensures { arm }` stands when the last entry is admitted and the arm's `ensures` answers `false`, null or a refusal over `{ state, input, supplied, next }`.
- `Predicate { expr }` stands when the last entry is admitted and the predicate fails on the state it reaches (item 16's bad states).

### 2.5 What an author may expect

An authored entry's **expectation** is `Exact` (an outcome as in §2.3), `Admitted` (each predicate holds and, when given, the records match exactly or by a predicate) or `Refused` (a pattern: the reason's tag and any of its compared fields). There is no "anything" expectation. A **predicate** is a MetaKit expression over `{ state, input, supplied, next }`, the environment `ensures` already has (`TransitionPostEnv`, `transitionShape.ts:62`), so a predicate in a history and an arm's `ensures` can move between the two places. A header **invariant** is a predicate over the state, checked at the start and after every admitted entry. A predicate that answers null or refuses fails.

Every expression a history carries uses core operators only and travels as a portable expression (`Artifact.encodeExpr`); one that cannot be encoded is refused when the history is encoded, naming the entry. An entry with a non-exact expectation may not hold a redacted command, since `verify` could neither run it nor fold recorded writes past it.

### 2.6 How a value is written down

**Every value is written by the Schema that types it, through one codec**: the start by the state Schema, a `Sent` input by its arm's input Schema, supplied values by the supplied Schema, a record by its record Schema, and a written value by the state Schema's member at the place written, found once through `ObservedPlan`. The codec is row 249 point 4's artifact value codec, with two changes this note depends on:

1. `Arr.keyed`'s declaration gains a `toCodecJson` annotation (`ops/arrKeyed.ts:302-346`), so a keyed list round-trips without running the Schema's wire transformations.
2. Row 249's lossless escapes (`metakit/NonFinite`, `metakit/Undefined`, `metakit/Escape`) cover the whole `metakit/` `_id` prefix, so `metakit/Redacted` is reserved too.

The page fold (`@doeixd/metakit/lowered/observed`) and the schema-free revival (`reviveAgainst`) stay for in-memory and page paths; a page reads no stored history in stage 1. With a state Schema at hand, `Machine.stepObserved` accepts any value its Schema can encode: a redacted value (as the marker), a `Date`, a `BigDecimal`.

**A secret is never written, in any byte, by any route.** The redaction is in the Schemas, so there is no second encoder to forget:

- **The marker.** `History.schema(machine)` replaces every redacted node with a declaration that encodes `{ "_id": "metakit/Redacted" }` and decodes that marker alone, as absence. Any route that encodes through the Schema (the module's encoder, a caller's own `Schema.toCodecJson`, a CLI) writes the marker. `disallowJsonEncode` gets the marker too: it holds nothing of the value, so it keeps the flag's promise.
- **A rule over every node, failing closed.** The rewrite walks every AST node kind: struct properties and index signatures, tuple and rest elements, unions, refinements, every declaration's type parameters, and `Schema.suspend` lazily, once per node. It recognises a redacted node by its representation id, `effect/schema/Redacted`, so labelled and checked forms are caught.
- **Absence is rewritten with what holds it.** An `Option`, `NullOr` or `optionalKey` around a redacted node is rewritten as one node, so `{ "_tag": "Some", "value": <marker> }` decodes to `Option.none()`, never to some of nothing. A redacted node with no absence around it (`token: Redacted(String)`, `Array(Redacted(T))`) is refused when `History.schema` is built, naming the place: replay and recorded starts install absence there, which would not be a value of the Schema. A redacted node anywhere inside a `ReadonlyMap` key or a `ReadonlySet` member is refused too, with or without absence around it: a key or member cannot be absent, and two that differ only in a redacted part would encode alike.
- **Only declarations it can see through.** An explicit list (those `semantics.md` §6 step 6 admits, `Schema.Class` through its fields, `Arr.keyed`) is rewritten inside. Any other declaration is refused, naming the place, and so is any declaration, a `Schema.Class` included, that carries its own `toCodecJson` or `toCodec` annotation, since its code may write a field in clear. `Schema.Cookies` and `Schema.Error` are not on the list. `Schema.Unknown`, `Any`, `ObjectKeyword` and `Json` are refused unless the place carries a value guard that answers `Unrecordable` for a `Redacted` or any object that is not plain data.
- **The escapes are in the Schema's own codec.** Real data whose `_id` starts with `metakit/` is written inside `{ "_id": "metakit/Escape", "value": … }` by `History.schema`'s own codec, so a caller's direct `Schema.toCodecJson` escapes it too, and the marker never shares bytes with a value. Decoding requires exact own keys on every `metakit/` envelope, refuses an unknown `metakit/` id, refuses an `Escape` whose value is not an object with a `metakit/` `_id`, and refuses an unescaped marker at a node that is not redacted.
- **The same Schemas everywhere.** The rewrite builds the Schemas of `Verification` (§5), of a `Witness`'s values and of a host's batches.

**A secret copied to a plain place is refused when `History.schema(machine)` is built**, so recording, `verify`, `witness` and item 16's walk are all covered. A transition can write `state.lastAttempt := input.password`, emit `LoginFailed { attempted: input.password }`, or emit only `when: Str.startsWith(input.password, 'a')`. So for each arm: what a write, an emit field or an emit's `when` reads from a redacted place (its read footprint, item 2) must flow only into redacted places, or the build refuses. So `state.profile := { name: input.name, token: input.token }` is admitted where `profile.token` is redacted, and `state.lastAttempt := input.password` is refused; the build refuses, naming the arm, the term and the place it reads. A `Transition.replace` is checked per target field. A term whose reads MetaKit cannot see (`Transition.opaque`, a custom operation, a foreign call such as `Ext.digest(input.password)`) counts as reading every redacted place in `{ state, input, supplied }`; `Node.Opaque.reads` is not trusted, because the opaque function receives the whole environment (`transitionOpaque.ts:127, 174`).

**A place a history writes must be a place of the state Schema.** Decoding refuses a write whose place the Schema does not have (`__proto__`, a field of another union member), whose kind does not fit the place, or whose key is not a value of the key Schema, naming the entry. `applyObserved` throws a plain `Error` for a missing row today (`transitionObserve.ts:282-300`); `replay` answers a typed failure.

## 3. Reading a history back

In stage 1 the bytes of a history are always ones the application wrote: a corpus file, a test fixture, a log its own journal wrote. The API makes "check it" the only thing those bytes can do:

- **`History.decode(machine, json)` gives a `History.Decoded<M>`**, a different type from `History<M>`. `verify` (§5) takes either; `replay`, `cut` and `adopt` take `History<M>` only, and passing a `Decoded` is a compile error. So nothing read from bytes is installed into a state without every step running through the rule.
- **A `History<M>` is made only in the process**: by `History.author`, `History.record`, `History.witness`, item 16's walk, `History.adopt` and `History.cut`. It carries a private brand (a module-private `unique symbol`) that only these set. `History.schema(machine)`'s Type side is `History.Decoded<M>`, which lacks the brand and is not `History<M>` plus anything, so a caller's own `Schema.decode*` through it ends at `Decoded` too. An object literal of the right shape is not a `History<M>`, and `History.Verified<M>` exposes none (it holds the `Decoded` and its hash). No store, file reader or decoder makes one.

**The stage 1 API assumes storage only the application writes.** A store any other party can write is outside the trust domain even when the application wrote the original bytes: item 46's journal in a table users fill, item 50's devtool reading the page's own storage. Bytes from such a store are decoded and verified, never installed, and the cheap limits below bound what verifying them costs.

Decoding first checks the byte length and the nesting depth (`History.decode`'s required `{ maxBytes, maxDepth }`), before parsing. It reads `format` alone first and refuses a version it does not name. It then decodes with `onExcessProperty: 'error'`, finding every definition in the reader's own machine, so a file holds no code. It refuses any expression using a foreign operation, a custom operation or an `Opaque` term, wherever it sits (predicates, invariants, a `Witness`'s `Predicate` claim). It accepts formatted JSON, since corpus files are formatted (row 103); the hash is taken over the canonical wire value, so formatting does not move it. A `Generated` header's `bounds` and a `Witness`'s `reached` are read, never acted on.

What a decoder needs before it may read bytes from outside the trust domain (named work limits, duplicate keys, a store that proves who wrote the bytes) is in §11.

## 4. Identity, versions and chains

**A history has a content hash** under a new domain, `metakit/history@1`, over `Hash.canonical` of its wire form. The corpus names a history by it, W9's `context` command lists a definition's histories by it, and an evidence key cites it (§5). A hash is a name, not a capability: a history of a few small inputs has a hash anyone can confirm a guess against. So stage 1 publishes no hash of a `Recorded` history, and an evidence key takes only an `Authored` history or a `History.Verified<M>` (§5), never an unverified run's log.

**A format version names the set of entry kinds and fields.** A reader accepts the versions it names and refuses others by name. A later version only adds, so a version-2 reader reads version 1 unchanged. Changing the meaning of a field is a new format name.

**A long log is a chain of histories, not one history with checkpoints in it.** A **segment** is a `Recorded` history whose `previous` is the hash of the segment before it and whose start is the state that segment ends in. A checkpoint is the start of the next segment; a migration starts a segment whose `pins` name the new state Schema; retention drops whole old segments. So the journal (item 46) needs no entry kind of its own, and every segment can be verified like any history. In stage 1 a journal writes segments and the application's tests and tools verify them. Restoring an application's state from stored segments takes a store that proves it wrote them, which is in §11.

## 5. Replaying and checking

Two operations, as row 167 decided for the journal:

- **`History.replay(history)` rebuilds the state** by folding each admitted entry's writes onto the start with `Machine.applyObserved`. It runs no rule. It takes a `Recorded` or `Generated` history only, the origins whose outcomes came from running the rule in this process: an `Authored` history's outcomes are whatever its author wrote (an all-`Exact` one built from a decoded file would launder the file into a state), and a `Witness`'s last entry reaches a state that breaks a claim by construction. It takes only a segment whose `previous` is none, and answers a typed failure, never a throw, for a write that does not fit. `History.cut(history, n)` takes the same two origins and gives the history after the *n*th entry, starting where replay reaches there, which is what item 14's resume law replays from. An *n* past the end is a typed failure. Nothing in stage 1 replays an `Authored` history or a `Witness`; `verify` covers them.
- **`History.verify(history, runner)` reruns it** from the history's own start, with its own supplied values. It sends each command to the runner, compares the answer with the entry, and stops at the first entry that differs, naming it. An `Admitted` is compared by the next state (the runner's, against the state before plus the recorded writes) and the records. A refusal is compared on §2.3's stored fields. Invariants are checked at the start (a failure is `Differs` at `'start'`) and after every admitted entry. A `Witness` passes when its claim stands at its last entry. An empty history checks the start and the invariants.

`verify` runs in tests, CI and developer tools. A server step that decides what is stored never runs it on a history from outside its trust domain.

**Values are compared by their written form.** A runner answers decoded values (`Compile.runner` turns `Compile.Held<State>` back into the state Schema's values). Two values are equal when the codec writes them to the same canonical bytes, so `-0` and `0` differ and `NaN` equals `NaN`. A redacted place is compared in memory, by its inner Schema's equivalence, and never written into the result.

**Skipped entries.** An entry is skipped when its command holds a marker, when it is `Rejected`, or when it reads a tainted place. Rows 184 and 192 decided this for the journal and it carries over whole: a skipped entry taints the places it wrote, at the concrete instance (a keyed row's key included); a taint clears when a later checked write replaces the place, its row is removed, its parent is replaced or its state is left; a read of a whole list or a wildcard meets every tainted row in it. **The taint starts from the start state**: every place holding a marker in `start` is tainted, so an entry reading it is skipped, not run against absence. `verify` folds a skipped entry's recorded writes (absence at redacted places) and goes on. The run is then `Partial`, not `Agreed`: `Agreed` means every entry was compared.

**A runner** is a value with a name, what it reports, and a way to prepare:

```ts
// Sketch
interface Runner<R = never> {
  readonly name: string
  readonly fidelity: 'full' | 'state-only'       // every field of an outcome, or the next state alone
  readonly target: Option<Target.Identity>        // row 248 point 5
  readonly prepare: <M>(machine: M, arms: ReadonlyArray<ArmOf<M>>, mode: 'host' | 'client') =>
    Effect.Effect<Prepared<M, R>, LowerUnsupportedError>
}

interface Prepared<M, R> {
  readonly hashes: ReadonlyMap<TagOf<M>, Option<Digest<'transition'>>>
  readonly step: (state: StateOf<M>, command: Command<M>) =>
    Effect.Effect<Answer<M>, RunFailed, R>  // Admitted { next, emitted } | Refused { why }
}
```

`prepare` takes only the arms the history names, so an `Opaque` arm it never sends does not stop it, and it fails with row 248's `LowerUnsupportedError`. `History.runner` is the reference. Each other runner lives with its reader, so `/history` imports no compiler and no SQL:

- **`Compile.runner`** runs through `Compile.jsTarget` at `full` fidelity, with `Compile.machine` or `Compile.machineClient` by mode.
- **`Sql.runner`** runs through `Sql.sqlTarget` at `state-only` fidelity over flat rows, lowering each step from its input as it goes. It refuses, as `LowerUnsupportedError`, an arm with supplied values or no writes. It reports admitted or refused and the next rows, never a record or a reason.
- **`History.fromHost(host)`** lifts a row 248 point 6 host into a runner. A host receives every plain field of a history, so it must be inside the trust domain; handing a history to one outside it is `History.export`, §11.

**The SQL runner runs in a database of its own.** A rolled-back transaction over scratch tables is not enough: lowered SQL that names `public.accounts` reads and locks the real table, and triggers, sequences and advisory locks are not rolled back. So `Sql.VerifyClient` has makers only:

- **SQLite** (`Sql.VerifyClient.sqliteMemory()`): a private `:memory:` database per run (never a shared-cache URI), with `ATTACH` and extension loading disabled.
- **Postgres** (`Sql.VerifyClient.postgresScratch(admin)`): a database created `TEMPLATE template0` for the run, with `CONNECT`, `TEMP` and `CREATE ON SCHEMA public` revoked from `PUBLIC` at once. It is reached as a role made for it that owns only that database, is not a superuser, holds no predefined role that reads server files or runs programs, and has `statement_timeout`, `lock_timeout`, `work_mem` and `temp_file_limit` set. The database is dropped `WITH (FORCE)` under `Effect.acquireRelease`, and leftovers from a crash are found by name prefix and dropped. No redacted value is seeded into it: an arm whose footprint reads a redacted place is `Unsupported` on Postgres, since seeding sends the value over the network into its logs.
- **D1** has no interactive transaction and no scratch database, so `Sql.runner` with a D1 client is refused by name. A D1 application verifies its SQL on `sqliteMemory()`.
- Any other backend is refused by name until it has a maker.

Inside that database, `Sql.runner` seeds tables from the history's start by bound parameters only (never values spliced into SQL text), into tables it creates from the lowering's own table definitions, and refuses, as `Unsupported` before any step, an arm whose lowering reads a table it did not seed.

**A host is asked in the artifact value codec, with the marker.** A host may run on another machine, so its batches are written by the rewritten Schemas of §2.6, and no secret leaves the process. `prepare` answers `Unsupported` for an arm whose footprint reads a redacted place. A host's answers are decoded strictly (`onExcessProperty: 'error'`, an unescaped marker refused) before they are compared, and its `Crashed` answer maps to a typed `RunFailed`, never its text.

**Foreign operations under `verify` are declared, not found.** `verify` takes the implementations from its own service, `History.Foreign`, which the caller provides on purpose (a stub, or recorded results once stage 2 records them), each with an identity. The application's implementations are never picked up. Without the service, an arm with a foreign call is `Unsupported`.

**The result keeps two facts apart**: whether the definitions are the ones the history was made with, and whether running them gave what the history says.

```ts
// Sketch
interface Verification<M> {
  readonly identity:
    | { readonly _tag: 'Pinned' }
    | { readonly _tag: 'Drifted'; readonly state: Option<{ pinned; running: Option; unidentified: Option<string> }>; readonly arms: ReadonlyArray<{ tag; pinned; running }>; readonly foreign: ReadonlyArray<{ id; pinned; running }> }
    | { readonly _tag: 'Unknown'; readonly arms: ReadonlyArray<Tag>; readonly foreign: ReadonlyArray<Id> }  // no hash on either side
    | { readonly _tag: 'Unpinned' }                                    // an authored history
  readonly run:
    | { readonly _tag: 'Agreed'; readonly fidelity; readonly compared: number; readonly reached: Reached }
    | { readonly _tag: 'Partial'; readonly fidelity; readonly compared: number; readonly skipped: Skipped; readonly reached: Reached }
    | { readonly _tag: 'Differs'; readonly entry: 'start' | number; readonly fields: ReadonlyArray<Difference> }
    | { readonly _tag: 'Unsupported'; readonly refusal: { readonly kind; readonly id } }  // the refusal's tag and the arm or pass it names, no message
    | { readonly _tag: 'Missing'; readonly arm; readonly hash }
    | { readonly _tag: 'Exceeded'; readonly budget: 'steps' | 'evaluations'; readonly entry: number }
    | { readonly _tag: 'Failed'; readonly entry: number; readonly reason: RunFailed['_tag'] }
}
```

`Verification` is itself an Effect Schema, built with the redacted nodes replaced, so a CI report stores it with no secret in it. A log run on a new build is `Drifted` on the arm, state Schema or foreign operation that changed, and its run says whether that change mattered on that log. A mutant (item 65) is `Drifted` by construction and killed exactly when the run `Differs`. A runner that cannot lower a definition answers `Unsupported`, which is not a failure (row 209 D); it stores the `LowerUnsupportedError`'s kind and the id of what it refused, never the error whole, since its message may quote a literal (§2.3: no prose).

- **`Differs`** holds only the compared fields: a refusal's stored fields on both sides, each place whose two values differ, or the first record that differs.
- **`Exceeded`**: `verify` takes a budget of steps and evaluations, required and finite (there is no unlimited budget), and stops when it runs out.
- **`reached`** counts the outcomes the run met (row 210 C), so a suite shows which kinds of outcome it never reached.
- **`History.passed(verification)`** is the strict check a CI step uses: true only for `Pinned` or `Unpinned` with `Agreed` at `full` fidelity. `Drifted` with `Agreed` is worth printing and is not a pass.

**Evidence follows a pass.** An evidence key (`Artifact.evidenceKey`, whose `EvidenceKeyInput` gains a `history` field, `artifactEvidence.ts:17-49`) takes an `Authored` history made in the process or a `History.Verified<M>`, never an unverified `Recorded`, `Generated` or `Witness`, whose hash would then enter `metakit/evidence@2`. `History.Verified<M>` is branded and made only by a `verify` that `History.passed`; it holds the history as a `History.Decoded<M>` with its hash, never as a `History<M>`, and carries the runner's target identity and the identities of the `History.Foreign` implementations it ran with, which enter `metakit/evidence@2`'s `foreignIdentities`. A stub without an identity gives no evidence. `Partial` is never evidence.

| Origin | `Agreed` under `Pinned` means | Under `Drifted` |
|---|---|---|
| `Recorded` | the definition is deterministic on these inputs | the new definitions behave as the old did on this log |
| `Authored` | (always `Unpinned`) the definition meets the author's expectations | (not applicable) |
| `Generated` | the walk's findings stand for this build | the sequence behaves as it did; coverage is not re-established |
| `Witness` | the counterexample still breaks the claim | it still breaks it on the new build |

For a decoded history, `Pinned` means "the hashes written in the file match this build", not "this build produced this file".

## 6. Making one

**Authoring.** You name each arm by its typed reference, and the input and supplied values are inferred from it, with no cast:

```ts
// Sketch
const transfers = History.author(Bank, { a: 10, b: 0 })
  .send(Bank.transitions.Transfer, { amount: 5 }, Expect.admitted(({ next }) => Eq.is(next.a, 5)))
  .send(Bank.transitions.Transfer, { amount: 20 }, Expect.refused(Why.Wire.cases.Guard))
  .done()
// History.Authored<typeof Bank>

const results = yield* Effect.forEach(
  [History.runner, Compile.runner, Sql.runner],
  runner => History.verify(transfers, runner),
)
```

`send` with an arm of another machine, or an input of the wrong shape, is a type error on that line. An arm that declares supplied values takes them as a fourth argument, `{ supplied }`, required exactly when the arm declares them. `History.author(Bank, start, { mode: 'client' })` accepts only client arms. `sendRaw({ message, supplied }, expectation)` writes a `Raw` command.

**Recording.** `History.recording(machine, start)` builds the history Schema once (so §2.6's checks run there) and is an immutable value. `History.record(recording, message, supplied)` steps it through `Machine.stepObserved`, appends the entry, and gives the new recording with the step's result. A body refused at step 1 is appended as `Rejected`. The application's loop stays the application's. Where a value cannot be written by its Schema, recording answers `Unrecordable`, naming the place (stopped at its first redacted ancestor, §2.3), and the history so far stands.

**Where a recorded history goes.** It holds every field that is not redacted: names, addresses, message bodies. So in stage 1 it is written with `History.encode` only to storage the application controls (its journal, its test fixtures, its CI artifacts). Sending one outside the trust domain, such as a bug report to a third party, is `History.export` in §11.

**From the prover.** `History.witness(report, arm)` turns a refuted arm of a `Prove.machine` report into a `Witness`: the start is the arm's `before`, the one entry is the refuting step, and `reached` is false unless item 16's walk found a way to `before` (then the walk's path is prepended and `reached` is true, row 69). It runs the reference and refuses a witness whose claim does not stand. Two changes in `Prove` come first: its `Replay` and `WitnessReport` (`prove/witness.ts:305-319`, `prove/transition.ts:575-599`) carry `supplied` and which claim failed, and an arm refuted with no model (`prove/machine.ts:155`) gives a typed `NoWitness`. `History.witness` reads the report by a type-only import, so `/history` never loads the solver. A witness built from a recorded state takes a `History<M>`, since it then holds that history's data.

**A witness can be an attack recipe.** A witness of an authorization rule, or of a guard over state only the server holds, is a concrete state and message that defeats the rule. It stays on the server: it is not written to the corpus or into a page bundle.

**A witness that reads a secret cannot stand on `verify`.** If its refuting step reads a redacted place, `verify` finds the place tainted (a marker in `start`, §5), skips the step and reports `Partial`, never that the claim stands. Witnesses meant as regression tests are taken over state with no redacted place on the refuting step's footprint.

**From the walk.** Item 16's walk writes `Generated` histories, and its shortest path to a bad state is a `Witness` with `reached` true and a `Predicate` claim.

**`Temporal.walk` stays as it is, with no constructor into histories** (row 209 F). Its steps are functions such as "the server answers", events of the host around a machine, which no other runner can store or replay. Sequences of a machine's own commands are item 16's walk.

## 7. The laws that hold it to the reference

Each is a generated test that can fail (rule 24), and each gets a mutation.

1. **Record, then verify.** For generated machines (client, answer and internal arms), starts and message sequences, a recorded history verifies against the reference as `Pinned` and `Agreed`, every entry compared.
2. **Replay equals stepping.** At every prefix of a recorded history, `replay` gives the state the reference gave.
3. **Round trip.** Encoding then decoding gives an equal history, with a stable hash whether or not the bytes were formatted.
4. **Runners agree.** Every runner that supports the machine gives the reference's result on the fields its fidelity reports.
5. **A witness stands.** `History.witness` refuses a `Witness` whose claim does not stand, for each claim.
6. **A generated history is reproduced.** Rerunning the walk with the recorded seed, assumptions and bounds gives the same bytes.
7. **No implicit adoption, no install from bytes.** Type tests: `Recorded`, `Generated` and `Witness` are compile errors where `Authored` is asked. Each of these is a compile error at `replay`, `cut` and `adopt`: a `History.Decoded`, the result of a caller's own `Schema.decodeUnknownSync(Schema.toCodecJson(History.schema(M)))`, an object literal of a history's shape, and a `History.Verified`. An `Authored` history and a `Witness` are compile errors at `replay` and `cut`.
8. **No secret in any byte.** Over generated Schemas placing a `Redacted` at every node kind (struct, tuple, union member, `Option`, `ReadonlyMap` value, keyed row, `Record` inside a `Redacted`, recursive `Schema.suspend`, with labels and checks), and machines whose every input field is redacted: no byte of an encoded history (accepted inputs, refused inputs, `Rejected` entries, written values, records, and every place: `Invalid.at` and `Unreadable.at` from failures inside a redacted `Record`, `ReadonlyMap` or keyed list), of a `Verification`, of a `Witness` or of a host batch contains a secret's text. Nor does any in-memory value an application logs: `JSON.stringify` and `Cause.pretty` of a refusal `Why` from `Machine.dispatch` and `History.record`, of `Unrecordable`, of a `replay` failure and of `RunFailed`, over the same generated Schemas. A caller's own `Schema.toCodecJson(History.schema(M))` writes the marker and escapes real data; a real struct shaped like the marker round-trips as itself; `Some(marker)` decodes to none. Building the Schema refuses a declaration with its own codec, an unguarded `Unknown`, a redacted node with no absence around it, a redacted node inside a `ReadonlyMap` key or a `ReadonlySet` member, and an arm that copies a secret to a plain place by a write, an emit field, an emit's `when`, a replace field or a foreign digest.

`verify` itself claims no property; it says whether two runs agree. Its own errors (a comparison that ignores a field, a stop one entry late, a skip that does not taint) are held by mutations of a known history: change one written value, one refusal field or one record, and the result must name that entry.

## 8. What a history leaves out, on purpose

- **Code.** A history names definitions by hash and tag; a bundle carries a definition, and the two travel side by side when a host needs both.
- **The state after each entry.** It is a fold of the writes; a long log is cut into segments (§4).
- **Derived values, footprints and the reasons inside a guard.** Each has its own reader (items 1, 2 and 50(a)).
- **Effects, timing and order between roots.** These are stage 2's runner contract (row 150's laws), which reads a history as its state half beside a second part for effects. A view's observations in a UI test are such a second part too.
- **A foreign operation's results.** `verify` reruns the call with declared implementations (§5).
- **When, where and by whom it was recorded.** No date, commit, machine name or principal, as the corpus has none (row 103).
- **Prose**, in comparisons and in storage (§2.3).

## 9. How each producer moves

| Producer | Moves to | Stage |
|---|---|---|
| `Machine.stepObserved`, `applyObserved` | the recorder and `replay`; Schema-codable values; a typed failure in place of throws | 1 |
| `ObservedWrite`'s stored JSON | the artifact value codec through `ObservedPlan` (after row 249 point 4) | 1 |
| `Why`, `Refusal`, `Origin`, `Segment` | unchanged; wire Schemas and converters in `/history` | 1 |
| `BundleOutcome`'s step outcomes | unchanged; a helper projects a one-entry history's outcome into one | 1 |
| The corpus | a `histories` field with one history (row 103) and its golden hash (row 110) | 1, then W4 A7 |
| `Prove`'s `Replay` and `WitnessReport` | carry `supplied` and the failed claim's kind | 1 |
| Item 13's agreement harness | generated histories verified with `Compile.runner`, after item 16 | 1 |
| Item 14's resume law | `History.cut` (optional; item 14 is done) | 1 |
| Item 16's walk, `Prove.machine` | `Generated` and `Witness` | 1 |
| Item 46's journal | writes `Recorded` segments; restoring state from them waits for §11's store | 1, then 2 |
| Item 50's devtool | reads histories the application recorded; markers, never values | 1 |
| Item 64's contract, item 65's mutants | an authored history per contract; a mutant killed by `Differs` | 1 |
| Row 150's runner harness | the state half; the effects half is its own | 2 |
| `packages/successor`'s journal | `Recorded` entries once its machines are MetaKit machines | 2 |
| Remote's `Scenario` and `MessageScenario` | authored histories with the principal as a supplied value | 3 |
| Sync's journal and upcasts | segments, and item 46(f)'s migrations as expressions | 3 |

## 10. What is stage 1, and what waits

**Stage 1 (W12 item 63).** The `History` Schema with its four origins, header, three command kinds, outcomes and expectations; the wire Schemas of `Why`, `Origin` and `Segment` with places stopped at redacted ancestors; the redaction rewrite and its build-time checks; `History.decode` and `History.Decoded`; the history hash; `replay`, `cut` and `verify` with `History.Foreign`, `History.Verified` and `History.passed`; the reference runner and `History.fromHost`, with the compiled and SQL runners (and `Sql.VerifyClient`'s makers) in their own modules; authoring, recording and `History.witness`; the corpus case. Each is a reader or a record of a machine (`docs/direction.md`, Stage 1), and none names a root, an application or an effect. The public surface is one entry point, `@doeixd/metakit/history`, whose closure (`entry-closures.test.ts`) excludes SQL, Drizzle, the solver (`prove*`), `compile*`, `temporal*` and `storeCheck`.

**Before its code.** #769 (the least failing place) and #778 (the checker's place stops at its first redacted ancestor, §2.3), both prerequisites; #770 (a check's identity is a claim), row 249 point 4 (the codec with its escapes, plus `Arr.keyed`'s `toCodecJson` and the reserved `metakit/` prefix), and row 248's runner pieces (`LowerUnsupportedError`, `Target.identity`). **At its end**, a security review of the code.

**Stage 2, as room to grow (format version 2).** A journal's root name and revision (item 52(c)); an `Installed` entry (writes decided elsewhere, applied with no guard); a `Pending` entry; the cause of a command; retention policies; recorded results of foreign operations and the effects half of row 150's harness; a view's observations. Each is an added entry kind or field, which §4 lets version 2 add.

## 11. Stage 2 and later: crossing a trust boundary

Five features take a history from someone the application does not trust, or hand one to someone it does not trust. Three security reviews found Highs in each. None is in stage 1. Each may be built later only when it meets every condition below, and only after its own security review.

**Decoding a history from a posted body or any bytes from outside the trust domain.**

- Refuse duplicate object keys before parsing (stage 1 already checks byte length and nesting depth, §3).
- Check named work limits (`History.Limits`) before any Schema runs: entries, writes and records per entry, collection length (keyed lists, arrays, records, maps and sets, anywhere in the file), total values, predicates per entry, invariants, expression nodes, string length, segments per chain. `artifactLimits.ts` gains the ones it lacks.
- Give a type that cannot be installed (as `History.Decoded` is), and a finite `verify` budget (as stage 1's is) sized for a caller who chose the file.

**Marking item 22's policy machines** so `History.witness` says in its result that a witness may be an attack recipe (§6) needs a definition of a policy machine, which no item gives yet.

**A store that turns stored bytes back into an installable history (`History.Store`), for restoring state from a journal.**

- The application cannot write its own store: one over a table users fill would vouch for their bytes.
- No file-reading maker gives an installable history: `History.Store.files(dir)` over a writable folder would install forged writes. Files give `Decoded`.
- Domain-separated, canonically framed MACs: a segment's over `Hash.canonical(["metakit/store-segment@1", keyId, principal, root, stateSchemaFingerprint, position, hash])`, the head's over `["metakit/store-head@1", …, headPosition, headHash, retentionFloor]`, so no segment MAC is a valid head MAC and the floor cannot be raised.
- Rollback is stopped only by a head kept outside the byte store: `replayChain(store, expectedHead)` takes an authority-pinned head, or a monotonic or compare-and-swap head outside the backend. The note says plainly that MACs inside the backend cannot stop a whole-store rollback.
- A chain is replayed only by `replayChain`, which checks each link (`previous` and start equals the previous end) to the retention floor; no non-head segment, segment 0 included, is returned on its own as installable.
- A migration link (a segment whose `pins` name a new state Schema) is authenticated and checked, never skipped because the pins changed.
- Stores are keyed by principal as well as hash, and the principal is checked on read.

**`History.verifyFrom`: a server checking a client's sequence against its own state.** It must reveal no more than dispatching the same commands, as that caller, would:

- Start from the receiver's state and supplied values; ignore and never compare the file's start and supplied values; dispatch as a client and refuse a host-mode file.
- Never fold a file's claimed writes onto the server's state (`applyObserved` failing on a missing row is an existence oracle): compare the file's writes only against the caller's projection of the state before and after.
- Refuse `Witness` histories (an `Ensures` claim runs an `ensures` no dispatch runs; a `StateInvariant` names a hidden place), header invariants, and empty histories.
- A caller's view (`History.view`) is a value-level projection that can scope rows of keyed lists, records and maps by the caller; an expression's footprint must be contained in it, not merely overlap it, and runs on the projected state.
- Keep the file's evaluation budget apart from the server step's, and never report a server step's evaluation count (`Exceeded` with predicate padding measures hidden list lengths).
- Take `History.Stubs` only for foreign operations; charge every entry, before the first step, to the application's own `admit`; answer `Verification.ForCaller` with no value, place or hash.
- State plainly that a dry run lets a caller binary-search any threshold a guard compares with server-only state (a fraud limit, another balance, stock) without the irreversible change a real dispatch makes. An application with such a guard does not expose it.

**`History.export` and pseudonyms: a recorded history leaving the trust domain.**

- An allow-list, by typed reference, of state places and each arm's input, supplied and record fields; everything outside it is withheld as a redacted value is.
- Every dynamic key outside the policy (`Arr.keyed`, `Schema.Record` and `Schema.ReadonlyMap` keys) becomes a pseudonym in every place and inside every row that holds it (`start`, `keyed-insert`, `membership`, `path` values, every field of a structured `Key.by` key).
- A place (`at`, `target`) stops at any ancestor outside the policy.
- Each pseudonym is `HMAC-SHA-256(exportKey, Hash.canonical(["metakit/pseudonym@1", place, keyWire]))` under 32 random bytes drawn per export and discarded, so names are stable within one export and unlinkable across exports. `metakit/Pseudonym` decodes only in an exported history.
- `History.unmarked` lists every plain field, every dynamic-key container and every allowed field that flows into a pseudonymised list's key lookup, for a person to review before writing a policy.

**`History.forCaller` and any `verify` result crossing a boundary** answer `Verification.ForCaller`, never a full `Verification`.

## 12. Where this note departs from what was decided

- **The command names its arm by the message's tag, not by an index into a table** (row 209 A, item 46(a)). The tag is already unique in a machine (`machineMakeStates.ts:470-474`); an index would be a second name.
- **No checkpoint entry kind** (item 46(a), (c), (f)). A checkpoint is the start of the next segment.
- **A differing hash is reported, not refused** (item 63's done-when). Both answers are wanted: which rule changed, and whether the change mattered. `History.passed` is the refusal a CI step wants.
- **Stored values are written by their Schema through the artifact value codec** (item 46(g)'s wire). The revival heuristic stays for in-memory and page paths.
- **Authored histories are never pinned** (row 209 A). Item 64's histories exist before any hash.
- **The redaction marker is `{ "_id": "metakit/Redacted" }`, applied by the Schemas** (row 168 named `{ _tag: 'Redacted' }`, written by the journal's own walk). Row 168's shape is an ordinary union member's, and a walk is a second encoder a caller can bypass.
- **A recorded history stores no prose** (row 167's journal kept refusal text).
- **Item 46's journal restores state only once §11's store is built** (§10's table had it in stage 1).
- **`Temporal.walk` keeps its closure scenarios and gets no constructor** (row 209 F).

## 13. Cost and what it breaks

Nothing published is removed, and no call site of `Why`, `Refusal`, `Origin` or `Segment` changes. `ObservedWrite` and the page fold keep their shapes; `Machine.stepObserved` accepts more values when given a state Schema, and `applyObserved` answers a typed failure where it threw. `Prove`'s `Replay` and `WitnessReport` gain `supplied` and a claim kind. `EvidenceKeyInput` gains a `history` field. The corpus gains a `histories` field. A new hash domain. A rough size: Schemas, wire converters, the place rule and the redaction rewrite with its checks about 1,100 lines; `verify`, `replay`, `cut`, taint tracking and the three runners about 900; `Sql.VerifyClient`'s makers about 200; recording, authoring, decoding and the witness about 400; laws, type tests and mutations about 1,500. The codec additions are counted in row 249 point 4. Cutting §11 removes about 1,000 lines from the previous estimate.

## Proposed decision row

**Question.** What one history is: what a step record holds, how it is identified, versioned and read back, how it is replayed and checked against a runner, what holds it to the reference, what it may never carry, how each producer moves onto it, and which uses wait because they cross a trust boundary (W12 item 63; rows 209 and 210).

**Arises in.** W12 items 2, 13, 14, 16, 22, 46, 50, 52, 53, 63, 64, 65 and 66; W4 A5 and A7; rows 25, 69, 103, 110, 150, 153, 167, 168, 184, 192, 248, 249, 250 and 251; `semantics.md` §6; issues #769 and #770.

**Decision.**

1. **One Schema, four origins.** `History.schema(machine)` is an Effect tagged union of `Recorded` (with `previous`), `Authored`, `Generated` and `Witness`, each with `format: 'metakit-history@1'`, `mode`, a start state and entries, built lazily per named arm. Arms are named in code by `machine.transitions.<Tag>` and on the wire by tag. A command is `Sent`, `Raw` (`Authored` only) or `Rejected` (`Recorded` only, the tag alone, no place); a result is an exact outcome or, in `Authored`, an expectation (`Exact`, `Admitted` with predicates over `TransitionPostEnv`, or `Refused` with a pattern). Invariants are checked at the start and after every admitted entry. Every expression uses core operators only.
2. **Outcomes store compared fields, never prose, and no place passes through a secret.** `Admitted` holds `ObservedWrite`s and records; `Refused` holds the reason's compared fields. `Why`, `Refusal`, `Origin` and `Segment` stay unchanged; `/history` owns their wire Schemas. Every place stops at its first redacted ancestor, in the checker's own `Why` (#778), in every typed failure `/history` defines and in a host's or runner's answer (stopped again by the converter), not only on the wire. A witness's claim is `StateInvariant`, `Ensures` or `Predicate`.
3. **Pinned when run.** `Recorded`, `Generated` and `Witness` pin the state Schema's interface hash, each named arm's executable hash and the foreign identities those arms call; `Authored` pins nothing. `History.adopt` alone turns a run history into `Authored`, and refuses one holding a `Rejected` entry.
4. **One codec, redaction in the Schemas, failing closed when the Schema is built.** Values go through row 249 point 4's artifact value codec and `ObservedPlan`. Every node with representation id `effect/schema/Redacted`, found by a walk over every AST node kind, becomes a node writing `{ "_id": "metakit/Redacted" }`, rewritten together with an `Option`, `NullOr` or `optionalKey` around it. Building `History.schema` refuses a redacted node with no absence around it, a redacted node inside a `ReadonlyMap` key or a `ReadonlySet` member, a declaration outside an explicit list or carrying its own codec, an unguarded `Unknown`, `Any`, `ObjectKeyword` or `Json`, and an arm whose read of a secret flows into a plain place (writes, emit fields, emit `when`, replace fields; opaque terms and foreign calls read every redacted place). `metakit/` escaping is in the Schema's own codec, with exact envelopes. A written place must be a place of the state Schema.
5. **Stage 1 has no untrusted boundary.** A `History<M>` carries a private brand that only the in-process constructors set (author, record, walk, witness, adopt, cut). The Type side of `History.schema` is `History.Decoded<M>`, so `History.decode` and a caller's own decode both give one; `verify` takes it and `replay`, `cut` and `adopt` refuse it at compile time, as they refuse an object literal and a `History.Verified<M>`. The stage 1 API assumes storage only the application writes; a store another party can write is outside the trust domain. Decoding checks byte length and nesting depth before parsing, checks `format`, decodes with `onExcessProperty: 'error'`, and refuses non-core operators. An evidence key takes an `Authored` history or a `History.Verified<M>`, made only by a passing `verify`, which holds the `Decoded` and its hash and binds the runner's target and the foreign implementations' identities.
6. **Identity, versions and chains.** A history's hash is under `metakit/history@1`. A format version only adds. A long log is a chain of `Recorded` segments linked by `previous` and by start; `replay` takes only a segment with no `previous`. Stage 1 publishes no hash of a `Recorded` history.
7. **Two operations.** `replay` and `cut` take `Recorded` and `Generated` histories only; `replay` folds writes with no rule and answers a typed failure for a write that does not fit. `verify(history, runner)` reruns from the history's start, stops at the first differing entry, skips and taints per rows 184 and 192 with the taint starting at markers in `start`, and takes a required, finite budget. The result keeps identity (`Pinned`, `Drifted` by state Schema, arm and foreign operation, `Unhashable`, `Unpinned`) apart from the run (`Agreed`, `Partial`, `Differs` with compared fields, `Unsupported` with the refusal's kind and id, `Missing`, `Exceeded`, `Failed`); `History.passed` is the strict check. `verify` runs in tests, CI and tools.
8. **Runners compose with row 248.** A runner has a name, a fidelity, an optional target identity and `prepare` failing with `LowerUnsupportedError`. `History.runner` is the reference; `History.fromHost` takes a host inside the trust domain, writes batches with the marker and decodes answers strictly; `Compile.runner` runs through `Compile.jsTarget`; `Sql.runner` runs through `Sql.sqlTarget` at `state-only` fidelity in a database of its own (a private in-memory SQLite; a `template0` Postgres database and role with `PUBLIC` revoked, timeouts, forced drop and orphan cleanup, seeding by bound parameters only, and no redacted value seeded), refused by name on D1 and any backend without a maker. Foreign operations under `verify` come only from `History.Foreign`.
9. **`Temporal.walk` is unchanged.**
10. **Stage 1 is items 1 to 9 in `@doeixd/metakit/history`**, whose closure excludes SQL, Drizzle, the solver, `compile*`, `temporal*` and `storeCheck`. Its code follows #769 and #778 (prerequisites), #770, row 249 point 4 and row 248's runner pieces, and ends with a security review of the code.
11. **Crossing a trust boundary waits, with its conditions written down.** Decoding bytes from outside the trust domain, `History.Store` (MACs, heads, files), `History.verifyFrom`, `History.export` with pseudonyms and `History.unmarked`, and `Verification.ForCaller` are stage 2 or later, each built only when it meets the conditions in §11 and passes its own security review.

**What the reviews changed.**

- *The design review* (`6c0342fe7`, Amend): arms by `machine.transitions.<Tag>` over all arm kinds with `mode` in the header; `Why`, `Refusal`, `Origin` and `Segment` stay Schema-free with wire Schemas in `/history`; a witness's claim stands on `Invalid`; `previous` on `Recorded`; `Drifted` covers the state Schema and removed arms, `Unhashable` is its own tag, and `History.passed` is the strict check; values through row 249's codec and `ObservedPlan`; runners compose with row 248; `adopt` takes the three run origins; rows 184 and 192's taint tracking.
- *The first security review* (`d72ab1aa1`, 4 High, 8 Medium, 3 Low): nothing decoded is installed; a recorder writes `Rejected`, never `Raw`, and no prose; the marker is in the Schemas at every depth; the SQL runner is confined and foreign operations are declared; a secret copied to a plain place is refused; `Partial` and taint tracking; core operators only; the origin is a claim; hashes are names; policy witnesses stay on the server; a written place must be a place of the state Schema.
- *The second security review* (`18d902ab3`, 2 High, 7 Medium, 3 Low): `verifyFrom` reveals no more than dispatching; `export` covers inputs, supplied values, records and keys; store MACs bind principal, root and head; `Sql.VerifyClient` makers, D1 refused; host batches carry the marker; the rewrite is a walk that refuses what it cannot see; every step-1 refusal is `Rejected`; opaque terms read every redacted place; evidence only after a pass. The first four now stand as conditions in §11.

**What the third security review changed** (`5d6a1ddd7`, 4 High, 6 Medium, 3 Low). The coordinator's decision: **stage 1's history has no untrusted boundary.** A history is a value the application makes and reads: recorded by its own runs, authored in its own tests, generated by its own walks, or a prover's witness; stored where the application controls the storage; replayed and verified only inside its own trust domain. Three of the four Highs, and those of the two reviews before, were in the parts that cross that boundary. So:

- *H1* (`verifyFrom` still leaks through claimed writes, `Witness` claims, `Exceeded` counts and path-only views) and *H4* (store rollback through MAC domains and an untrusted head, `Store.files` promoting files): `verifyFrom`, `History.Store` and `Store.files` move to §11, with every fix the review proposed as a condition.
- *H3* (`export` leaks `Record` and `ReadonlyMap` keys and row key fields) and *L1* (pseudonym framing): `export`, pseudonyms and `unmarked` move to §11, with the fixes as conditions.
- *Claimed and Trusted collapse* into `History<M>`, made only in the process, and `History.Decoded<M>`, which only `verify` takes (§3).
- *H2* (places carry secret keys): applied in stage 1, since recorded histories still land in files and logs. A place stops at its first redacted ancestor, a map key is written by its rewritten key Schema, and a `Rejected` entry stores no place (§2.2, §2.3). The probe in the appendix confirms the leak in today's checker for a `Record` inside a `Redacted`.
- *M1* (Postgres scratch databases): applied (`template0`, `PUBLIC` revoked, timeouts, forced drop and orphan cleanup, no redacted value seeded, private SQLite); forbidding it under `verifyFrom` is moot.
- *M2* (`Option(Redacted)` decoding, `Unknown`, custom codecs), *M3* (escaping order, canonical envelopes) and *M4* (the copied-secret check's reach): applied in §2.6, with the checks moved to when `History.schema` is built.
- *M5*: the taint starts at markers in `start`; `Drifted` names foreign operations; evidence binds foreign identities through `History.Verified`.
- *M6*: host answers are decoded strictly in stage 1; the work limits move to §11, since stage 1 decodes only what the application wrote.
- *L2* (duplicate keys) moves to §11. *L3*: `adopt` refuses a `Rejected` entry; the migration link moves to §11 with the store.

**What the fourth security review changed** (`8319c95bf`, 1 High, 4 Medium, 4 Low, adopted in full). It checked the cut design and found one hole in the type the cut rests on.

- *H1* (`History.schema` decodes bytes straight into an installable `History<M>`, and an object literal is one too): `History<M>` carries a private brand set only by the in-process constructors; the Schema's Type side is `History.Decoded<M>`; law 7 tests a caller's own decode, an object literal and a `Verified` at `replay`, `cut` and `adopt` (items 5 and 10).
- *M1* (`replay` of an all-`Exact` `Authored` launders any data into a state): `replay` and `cut` take `Recorded` and `Generated` only (item 7).
- *M2* (§2.3 and §2.6 contradicted on redacted map keys): a redacted node in a map key or set member is refused when the Schema is built (item 4).
- *M3* (the place rule covered the wire, not what a log prints): places stop at the first redacted ancestor in the checker's own `Why` (#778), every typed failure and every host or runner answer; law 8 checks `JSON.stringify` and `Cause.pretty` of them (item 2).
- *M4* (the trust boundary was a convention): decoding checks byte length and depth, the `verify` budget is required and finite, `Sql.runner` seeds by bound parameters only, and §3 says a store another party can write is outside the trust domain (items 5, 7 and 8).
- *L1*: an evidence key takes an `Authored` history or a `History.Verified<M>`; stage 1 publishes no hash of a `Recorded` history, and §4's keyed hash is gone. §2.4's undefined "policy machines are marked" moves to §11. *L2*: `Unsupported` stores the refusal's kind and id, not the error. *L3*: the copied-secret rule reads "flows only into redacted places"; §2.3 documents the one bit a guard reveals; a witness whose refuting step reads a redacted place is `Partial` on `verify`. *L4*: a host given to `fromHost` is inside the trust domain.

**Rejected.**

- *A table index per command* (row 209 A): a second name for the arm.
- *Pinning authored histories:* a contract's histories precede any hash.
- *Refusing a history whose pins differ:* it hides whether the change mattered.
- *Checkpoint entries:* a segment starting at the checkpoint is the same thing.
- *A history codec of its own,* or *revival for stored values:* a third codec, or a guess from the prior state.
- *Turning `Why`, `Refusal`, `Origin` and `Segment` into Schemas in place:* every page would load Schema for a wire form only `/history` needs.
- *Redaction as a walk in the history's encoder* (row 168): any other route through Effect's codec writes the plain value.
- *Failing the encode on `disallowJsonEncode`:* the marker carries nothing of the value.
- *Storing or comparing prose:* Effect's parse messages print the value they got, and rewording would move every test.
- *A constructor from machine commands into `Temporal.walk`:* a second walk of the same sequences.
- *Patching `verifyFrom`, `export` and the store a fourth time for stage 1:* each review found new Highs at the same boundary, and nothing in stage 1 needs to cross it.
- *Keeping `Claimed` and `Trusted` with no store:* two names for "made here" and "read from bytes", where one type that cannot be installed says the same with less.

**Breaks.** No call site of `Why`, `Refusal`, `Origin` or `Segment`. `Machine.stepObserved` accepts more values with a state Schema; `applyObserved` answers a typed failure where it threw. `Prove`'s `Replay` and `WitnessReport` gain fields. `EvidenceKeyInput` gains `history`. The corpus gains `histories`. A new entry point and hash domain. Row 249 point 4's codec reserves the whole `metakit/` prefix. About 4,100 lines with tests, beside the codec.

**What would change it.** A journal entry a test must not carry, or one an added field cannot express (row 209's condition); a runner that reports writes but no next state; per-place encoding costing a recorded step more than the step; W7 finding that a UI test needs observations the state does not determine; an application that must restore state from a stored journal, or exchange histories across a trust boundary, in stage 1 (then the matching part of §11 is built under its conditions).

**Owed.** #769 and #778 fixed before item 63's code (prerequisites), with #770, row 249 point 4 and row 248's runner pieces. A security review of the code at its end. The appendix's other findings as issues.

**Done when** (item 63's, amended by this row). For a transfer between two accounts, an authored history of an admitted step and one refused for insufficient funds verifies `Agreed` on the reference and the compiled step, and on the SQL replay at `state-only` fidelity, with one call each; a recorded history of the same run verifies as `Pinned` and `Agreed`, and against the rule with its guard edited reports `Drifted` naming `Transfer`; a refuted arm of `Prove.machine`, including one with supplied values and one refuted by the state Schema, over state with no redacted place on the refuting step's footprint, becomes a `Witness` that `verify` reports as standing, and `History.witness` refuses a step that does not break its claim; a history round-trips JSON with a stable hash; `Recorded`, `Generated` and `Witness` are type errors where `Authored` is asked, and a `History.Decoded`, a caller's own decode through `History.schema`, an object literal and a `History.Verified` are type errors where `replay`, `cut` or `adopt` is called, as are an `Authored` history and a `Witness` at `replay` and `cut`; a `Machine.states` machine with an answer arm records and verifies; an arm a runner cannot lower reports `Unsupported`, and `Sql.runner` reports arms with supplied values or no writes as `Unsupported`; a `Raw` body that is not a valid input verifies as refused with `Input`, and a recorder given that body, or one that decodes but fails its check, writes a `Rejected` entry with no place; no secret appears in any byte of an encoded history, `Verification` or `Witness`, including a refusal inside a redacted `Record`, nor in `JSON.stringify` or `Cause.pretty` of a refusal `Why` or a typed failure (law 8); a history whose every input is redacted verifies as `Partial`, and an entry reading a place a skipped entry wrote, or a marker in `start`, is skipped too; `Sql.runner` on a D1 client is refused by name; building the Schema refuses a declaration with its own codec, a redacted node with no absence around it, a redacted node in a map key, and an arm copying a secret through an emit's `when`; decoding refuses bytes over its length or depth limit, and `verify` cannot be called without a finite budget; decoding refuses a write to `__proto__` and a predicate with a foreign call; a one-entry history's outcome projects to `BundleOutcome` and the corpus's existing cases are unchanged; the corpus holds one history under row 103 and its golden hash under row 110; laws 1 to 8 are generated tests; a mutation spec, including a `verify` that stops one entry late, one that skips a compared field and one that does not taint; the changelog entry.

## Appendix: where today's code writes a secret

**A refusal's place carries a record key from inside a `Redacted`.** Probed on 2026-12-14 at `5d6a1ddd7` (with other sessions' uncommitted edits to `wholeCheck.ts` in the tree) by `C:/Users/Patrick/agent-briefs/probe-history/zz-probe-redacted-at.test.ts`, run as a test in `packages/metakit/test` and deleted. A machine whose state holds `vault: Schema.Redacted(Schema.Record(Schema.String, PositiveBox))`, given a vault whose value under the key `sk_live_AAAA` fails in decoded form (an instance built with checks off), refuses `Machine.dispatch` with `Invalid { at: [vault, Key("sk_live_AAAA"), n] }`, and `JSON.stringify` of the reason writes the key. The same holds with a non-enumerable field in the row, and under `Schema.Option(Schema.Redacted(…))`. The decoded-form walk unwraps the `Redacted` (`wholeCheck.ts:348-352`) and the record's key becomes a plain `Segment.Key` (`:215-218`). It does not leak when Effect's parse itself refuses the inner value (the place stops at `vault`), nor for a `ReadonlyMap` whose key is a `Redacted`: the key stays a `Redacted` instance, written `"<redacted>"`. A JSON body decodes to values Effect constructs, so the path needs an in-process caller or a host state that already holds such a value. `Compile.machine` refuses these state Schemas at lowering. Remote does not carry a machine's `Why` over its wire today.

**Effect's codec writes a redacted value's plain text.** `Schema.ts:16869-16881` encodes `Schema.Redacted` with `SchemaGetter.transform(Redacted_.value)` unless `disallowJsonEncode`. Probed at `6c0342fe7` with Effect 4.2.0, `{ k: Redacted(String), o: Option(Redacted(String)) }` encodes through `Schema.toCodecJson(Schema.toType(S))` as `{"k":"s3cret-a","o":{"_tag":"Some","value":"s3cret-b"}}`; through `Schema.encodeSync` then `JSON.stringify` it writes `"<redacted>"` (the instance's `toJSON`, `Redacted.ts:209`), leaking nothing and losing the value.

| Where | How it writes | A `Schema.Redacted` field becomes |
|---|---|---|
| A machine's declared start in its contract payload (`definitionHash.ts:171-190`), in `Tooling.manifest` | `Schema.toCodecJson(Schema.toType(state))` | the plain text, and the plain text, hashed publicly; fixed by #776 (`5d111b826`) |
| `Policy.keyOf` (`packages/guard/src/policyMembers.ts:125-127, 193-197`) | `Schema.toCodecJson(principal)` into a key | the plain text, in a live-stream key held in memory |
| `evidenceStore.ts:39-48` (`keep`, `recall`) | `Schema.toCodecJson(schema)` | the plain text; its only caller stores compiled SQL |
| Observed writes (`transitionObserveDomain.ts:54-115`) | refused before writing | nothing: the step is `Unobservable` |
| Sync, durable and Remote stores (`sync.ts:548-586`, `codec.ts:42-47`, `remote.ts:877`, `outboxStore.ts:326`) | `Schema.encodeSync`, then `JSON.stringify` or structured clone | `"<redacted>"` or `{}`: no leak, the value is lost |
| The successor's journal (`eventSourced.ts:171-172`, `sqlite.ts:27-32`) | `Schema.encodeSync`, then decoding as `Schema.Json` | refused |
| The agent audit log (`packages/agent/src/audit.ts:101-160`) | its own snapshot and name-based redaction | own keys only: no leak |

The Sync, durable and Remote rows are a different defect: a redacted field in a stored value silently does not survive the round trip. Each is owed as an issue.
