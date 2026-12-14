# How do you write down what a machine did, once, for every tool?

You have a rule that moves money between two accounts. You want four things from it, and each of them is a list of steps with what happened at each one:

- **A test you write by hand.** Start with `a = 10, b = 0`. Transfer 5: it is admitted and `a` is now 5. Transfer 20: it is refused, because `a` holds too little. You want this one file to run against the rule as written, against the same rule compiled into a page, and against the same rule run as SQL, with one call each.
- **A log of what really happened.** A running application records each step it took. Later you replay the log to rebuild the state, or run it against a new build to find out which rule changed.
- **A counterexample you can rerun.** The prover says "this rule can break your invariant" and shows a state. You want that as a file that fails when you replay it, so it becomes a regression test.
- **A sequence a generator found.** A walker sends seeded random messages to the machine and finds the shortest sequence that reaches a bad state.

MetaKit is about to build all four, and each one would invent its own format. This note proposes one value for all of them, called a **history**: a start state, then a list of steps, each with what was sent and what came of it. A test is a history someone wrote. A log is a history a run wrote. A counterexample is a history a prover wrote. One function checks any of them against any program that can run the rule.

**For maintainers building MetaKit, the first stage of the project** (`docs/direction.md`). This is the design note for [W12 item 63](./metakit/workstreams/W12/item-63.md), which [row 209](./metakit/decisions/209.md) and [row 210](./metakit/decisions/210.md) added from issue `#750` ([the review](./metakit/probes/fable-rfc-751-750-2026-12-11.md)). §7 of [the plan](./metakit-PLAN.md) puts it before the code of item 16 (generated scenarios) and item 46 (the journal), because each of those would otherwise freeze a format for a list of steps. Nothing here is built. Source locations are at `6debf0919`, relative to `packages/metakit/src/` unless stated. Code blocks are sketches, not compiled: they show proposed names, which do not exist yet.

## Terms used below

- A **transition** is one guarded change of a state: a guard (a condition that must be true), writes (each gives a field its next value) and emits (records the change reports). It is data, not a function, so tools can read it.
- A **machine** is a state Schema plus named transitions, its **arms** (`Machine.make({ state, transitions: { Transfer } })`). You step it by sending a **message**, `{ _tag: 'Transfer', input }`, whose tag names the arm.
- A **step** is one message applied to one state. It is **admitted** (it gives a next state and records) or **refused** (it gives a reason and changes nothing). `docs/semantics.md` §6 lists every reason, and §2.3 below repeats them.
- **Supplied values** are inputs the host provides rather than the caller, such as the current time. MetaKit has no clock and no randomness, so anything that varies between runs enters as a supplied value.
- The **reference** is `Transition.step` and `Machine.dispatch`: the evaluator every other reader must agree with or refuse (plan rule 1).
- A **runner** is anything that can perform a step: the reference, the compiled page step (`Compile.machine`), or the SQL replay of a transition over rows (W4 A5).
- A transition's **executable hash** is the content hash of everything its step runs and checks: its guard, writes and emits as node hashes, and the interfaces of every Schema the step checks (`metakit/transition@6`, rows 249 and 251). Two transitions with the same executable hash give the same outcome on the same values. The **contract hash** adds what provers read (`ensures`).
- A **Schema** here is always an Effect Schema. Its **JSON codec** (`Schema.toCodecJson`) turns a value into JSON and back.
- The **wire form** of a value is how it is stored or sent: JSON.

## 1. What records a list of steps today

Six things in the repository already hold "a start, then steps, then what happened", each in its own shape. None of them is the history; each is a producer or a reader that moves onto it.

| What | Where | What it holds | Stage |
|---|---|---|---|
| An observed step | `Machine.stepObserved` (`transitionObserve.ts:193`) | One step's writes, each with its place and the value the place now holds (`ObservedWrite`, an Effect Schema, `transitionObserveSchema.ts:117`). `Machine.applyObserved` folds them onto a state with no rule run. Built for item 46(g) | 1 |
| A test vector | `BundleVector`, `BundleOutcome` (`conformanceVectors.ts`) and the corpus file (row 103) | One call of a bundle: slot values and the outcome. A step's outcome is guard not met, refused with a reason, unwritable, or admitted with each write's value in order and each record. Plain TypeScript types, not Schemas | 1 |
| A closure scenario | `Temporal.walk` (`temporalWalk.ts`) | Named steps that are functions (`run: (state) => state`), with an `after` order between them, walked in seeded orders. A `Broken` result names the steps, not the values | 1 |
| A Remote scenario | `packages/remote/src/scenario.ts` | A write against Entity backends, with seeded rows, a principal and an expected `Accepted`, `Refused`, `Forbidden` or `Unauthenticated` | 3 |
| The successor's journal | `packages/successor/src/journal.ts` | Commits per stream: an input fact, a revision, a dispatch id, and either accepted events and commands or a rejected reason; snapshots | 2 |
| Sync's journal | `packages/sync/src/journal.ts`, `migrations.ts` | Operations over a `foldkit-durable` journal, with upcasting of old operations by plain functions | 3 |

Four more are designed and not built: item 16's traces and exported counterexamples, item 46's journal (whose entry shapes were probed in `packages/metakit/.rdesign2/shapes.ts`), the harness that holds the interpreted, prepared and compiled runners equal on message sequences (row 150), and item 13's agreement harness (`test/lower.test.ts`) generalised from one step to many.

Two facts from this inventory shape the design. First, a step's refusal reason (`Why`, `transitionStep.ts:43`) is an Effect `Data.TaggedEnum`, not a Schema, and its payload holds a `Refusal` (a `Data.TaggedError`) and places made of `Segment`s (another `Data.TaggedEnum`). Nothing can decode a refusal today, so no stored format can hold one. Second, `ObservedWrite` stores a value as loose JSON and revives it by looking at the state before it (`reviveAgainst`, `transitionObserveSchema.ts:374`), not by its Schema. Both are fixed below.

## 2. What a history holds

In one sentence: a history is a header (which definitions it is about and the state it starts from), a list of entries (each a command and what came of it), and a tag saying who wrote it.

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
  readonly pins: Pins<M>                  // §2.1: the hashes it was made with
  readonly start: StateOf<M>
  readonly entries: ReadonlyArray<{ readonly command: Command<M>; readonly outcome: Outcome<M> }>
}

interface Authored<M> {
  readonly _tag: 'Authored'
  readonly format: 'metakit-history@1'
  readonly start: StateOf<M>
  readonly invariants: ReadonlyArray<Predicate<M>>   // checked after every entry
  readonly entries: ReadonlyArray<{ readonly command: Command<M>; readonly expect: Expectation<M> }>
}
// Generated adds { seed, bounds, assumptions }; Witness adds { claim, reached } (§2.4).
```

The four variants are one Effect Schema built from the machine, `History.schema(machine)`, a tagged union over `_tag` made with `Schema.toTaggedUnion` (as `ObservedWrite` already is). `.cases.Authored` is the Schema of an authored history alone, and the types differ by their tag, so a function that asks for `History.Authored<M>` refuses a `History.Recorded<M>` at compile time.

### 2.1 The header: what it is about, and where it starts

- **`format`** is `'metakit-history@1'`. §3 says when it changes.
- **`pins`** (all but `Authored`) names the exact definitions the history was made with: the interface hash of the machine's state Schema (`Artifact.schemaFingerprint`), and, for each arm the history sends at least once, its tag and its executable hash. Only the arms used are pinned. A history then depends on exactly what it reads, so editing an arm it never sends does not make it stale. The arm's tag is its name on the wire. In memory you never write it: you refer to an arm by the value `Machine.messages(machine).cases.Transfer` (§6).
- **`start`** is a whole state, encoded by the state Schema. A machine's declared start is not referred to instead, because the start is in the machine's contract hash and not its executable hash (row 251), so a pin could not show that it changed.

### 2.2 An entry: what was sent, and what came of it

A **command** is the message as a host would receive it, plus its supplied values:

- `Sent`: a message that is a value of its arm's Schema, encoded by that Schema (the member of `Machine.messages(machine)` that item 53(a) built), and the supplied values encoded by the arm's supplied Schema.
- `Raw`: a message stored as the JSON it was, handed to the step undecoded. This is how a history says "a body that is not a valid `Transfer` is refused with `Input`", or "a tag no arm has is refused with `UnknownMessage`". It is a separate kind so that nothing guesses: a `Raw` message whose JSON happens to decode is still handed over raw.

An instant is a supplied value (row 25), so a recorded clock reading is in the command and replays the same.

### 2.3 An outcome: what happened, exactly

An **outcome** is one of two things:

- `Admitted`: the writes, each an `ObservedWrite` (its kind, place, key where a keyed row is written, and the value the place now holds), and the emitted records, each encoded by its own Schema (`Machine.records`, item 53(b)).
- `Refused`: the reason, as a value of `Why`.

`Why` becomes an Effect Schema, so the type and its codec are one thing, and so do `Refusal` and `Segment`. The reasons are those of `semantics.md` §6:

| Reason | When | Compared by `verify` |
|---|---|---|
| `Input`, `Supplied` | The input or supplied values are not values of their Schemas | the tag |
| `UnknownMessage` | The message names no arm | `tag` |
| `Guard` | The guard answered `false` or null | `answer` |
| `GuardRefused` | The guard itself refused | the refusal's `reason` and `at` (operator id) |
| `Evaluation` | A written value or an emit refused | the refusal's `reason` and `at` |
| `Unwritable` | A write cannot go where it points | `target` |
| `Invalid` | The next state is not a value of a Schema the step keeps (item 66) | `at`, `origin` |
| `Unreadable` | A value is not data (a function, a throwing getter) | `stage`, `at` |
| `Unavailable` | A check could not finish synchronously | `stage`, `at` |

Text written for people (a refusal's `detail`, `Unwritable`'s `detail`, `Unreadable`'s `kind`) is carried, so a log reads well, and never compared, so rewording a message moves no test. A place (`at`) can be compared across runners because row 249 point 2(b) fixes which failing place a refusal reports.

`Unobservable` (`transitionStep.ts:62`) is not an outcome of the definition: it is `Machine.stepObserved` saying it cannot carry a written value. It never appears in a history; §6 says what recording does instead.

### 2.4 Who wrote it, and what that makes it

The `_tag` is the evidence's strength (plan rule 4), and a few fields go with each:

| Origin | Who wrote it | Extra fields | Entries hold | Pinned |
|---|---|---|---|---|
| `Recorded` | a run | none | exact outcomes | yes |
| `Authored` | a person or agent, without running the rule | `invariants` | expectations (§2.5) | no |
| `Generated` | a seeded walk (item 16) | `seed`, `bounds` (depth, states), `assumptions` (the narrowed Schemas of the start and each arm's input, by fingerprint) | exact outcomes | yes |
| `Witness` | a reader's counterexample | `claim` (the contract hash and which clause), `reached` (whether a walk from the machine's start reached the first state; row 69) | exact outcomes | yes |

**The pinning rule, in one line: a history whose outcomes came from running a definition is pinned to it; one written without running it is not.** This is what lets a test be written before the rule exists (item 64: a contract carries its histories before it has writes, so it has no executable hash to pin), and what keeps a log from passing as a test. Nothing turns a `Recorded` into an `Authored` except `History.adopt(recorded)`, a named act that drops the pins and turns each exact outcome into an exact expectation: someone has read the log and vouches for it.

### 2.5 What an author may expect

An authored entry's **expectation** is one of:

- `Exact`: an outcome as in §2.3.
- `Admitted`: the step is admitted and each predicate holds. A **predicate** is a MetaKit expression over `{ state, input, supplied, next }`, the environment `ensures` already has (`TransitionPostEnv`, `transitionShape.ts:62`). So a predicate in a history and a transition's `ensures` are the same kind of thing: one checked on the inputs a test chose, the other proved for every input. Either can be moved to the other place.
- `Refused`: the step is refused, with a pattern: the reason's tag and any of its compared fields (§2.3), such as `Guard` alone or `Invalid` at a place.

There is no "anything" expectation: every entry says at least admitted or refused. A header **invariant** is a predicate over the state, checked at the start and after every entry.

A predicate travels as a portable expression (`Artifact.encodeExpr`), so every reader that reads an expression can check it. A predicate that cannot be encoded (one holding an opaque term) is refused when the history is encoded, naming the entry.

### 2.6 How a value is written down

**Every value is encoded by the Schema that types it.** The start by the state Schema, a `Sent` message by its arm's Schema, supplied values by the supplied Schema, a record by its record Schema, and a written value by the state Schema's member at the place written (the field of a keyed row, the list for a change of membership, the subtree for a path). Decoding uses the same Schema. This replaces, for stored histories, `ObservedWrite`'s loose JSON and its revival from the prior state, which guesses a value's shape from what the place held before and fails where it held nothing. The in-memory `ObservedWrite` and the Effect-free page fold (`@doeixd/metakit/lowered/observed`) do not change; a page reads no stored history in stage 1.

**A secret is never written.** A value at a place whose Schema is `Schema.Redacted` is replaced by the marker `{ _tag: 'Redacted' }` before encoding, as row 168 decided for the journal. `verify` skips an entry whose command holds a marker (and says so, §4); `replay` installs absence at a redacted written place, which is why a journaled state must allow it there (item 46(d)).

**A stored history is untrusted input.** Decoding checks size and nesting limits before parsing, as a bundle does (rule 13). A history holds no code: definitions are found in the receiver's own machine, and predicates are decoded under that machine's Schemas with the artifact codec's operator allowlist. A history cannot name an operator the receiver lacks.

## 3. Identity and versions

**A history has a content hash** of its own, under a new domain `metakit/history@1`: the hash of the canonical JSON of its wire form. The corpus names a history by it, W9's `context` command lists a definition's histories by it, and an evidence key (`Artifact.evidenceKey`) cites it as the test that produced a verdict.

**A format version names the set of entry kinds and fields.** A reader accepts the versions it names and refuses any other by name. A later version may only add (a new entry kind, a new origin), so a reader of version 2 reads version 1 unchanged. Changing the meaning of an existing field is a new format name, not a new version.

**A long log is a chain of histories, not one history with checkpoints in it.** The journal design (item 46(c) and (f)) has checkpoint entries and segments. Here a **segment** is simply a `Recorded` history whose start is the state after the previous segment, plus a link to that segment's hash. A checkpoint is the start of the next segment; a migration to a new state Schema starts a segment whose `pins` name the new Schema; retention drops whole old segments, which are never rewritten. So the journal needs no entry kind beyond those above, and every segment can be replayed, verified and cut like any history.

## 4. Replaying and checking

Two operations, as row 167 decided for the journal:

- **`History.replay(history)` rebuilds the state** by folding each admitted entry's writes onto the start with `Machine.applyObserved`. It runs no rule and loads no transition. It takes only histories whose entries are exact (all but `Authored`, and an authored history whose every expectation is `Exact`, checked when it is called). `History.cut(history, n)` gives the history of the entries after the *n*th, starting from the state replay reaches there, which is what item 14's resume law replays from.
- **`History.verify(history, runner)` reruns it.** It sends each command to the runner from the start, compares what the runner answers with the entry, and stops at the first entry that differs, naming it. An `Admitted` is compared by the next state (the runner's, against the state before plus the recorded writes, by the state Schema's equivalence) and the emitted records (by their Schemas' equivalence). A refusal is compared on the fields §2.3 marks. Invariants are checked after every entry. A `Witness` passes when the claim it names fails after its last entry.

**A runner** is a value with a name and two functions:

**Sketch, not compiled.**

```ts
interface Runner<R = never> {
  readonly name: string
  /** Get ready to run `machine`, or say which arm this runner cannot lower, and why. */
  readonly prepare: <M>(machine: M) => Effect.Effect<Prepared<M, R>, Unsupported>
}

interface Prepared<M, R> {
  /** The executable hash of each arm as this runner will run it. */
  readonly hashes: ReadonlyMap<TagOf<M>, Digest<'transition'>>
  readonly step: (state: StateOf<M>, command: Command<M>) =>
    Effect.Effect<Answer<M>, RunFailed, R>  // Admitted { next, emitted } | Refused { why }
}
```

`History.runner` is the reference. Each other runner lives with its reader (`Compile.runner`, `Sql.runner`), so the history module imports no compiler and no SQL. A runner's requirements are its Effect environment: the SQL runner needs a database client, and `verify` asks for it. A runner that reports less than every field a refusal can hold (the SQL replay knows that a row was refused, not always where) declares the fields it reports, and `verify` compares only those, saying so in its result.

**The result is two facts, kept apart**: whether the definitions are the ones the history was made with, and whether running them gave what the history says.

**Sketch, not compiled.**

```ts
interface Verification<M> {
  readonly identity:
    | { readonly _tag: 'Pinned' }                       // every pin matches
    | { readonly _tag: 'Drifted'; readonly arms: ReadonlyArray<{ tag; pinned; running }> }
    | { readonly _tag: 'Unpinned' }                     // an authored history
  readonly run:
    | { readonly _tag: 'Agreed'; readonly compared: number; readonly skipped: Skipped; readonly reached: Reached }
    | { readonly _tag: 'Differs'; readonly entry: number; readonly expected; readonly actual }
    | { readonly _tag: 'Unsupported'; readonly arm; readonly reason }   // the runner cannot lower it
    | { readonly _tag: 'Missing'; readonly arm; readonly hash }         // a runner that finds definitions by hash lacks one
    | { readonly _tag: 'Failed'; readonly entry: number; readonly cause }
}
```

`Verification` is itself an Effect Schema, so the CLI prints it and a report stores it. Keeping identity apart from the run answers three questions that one verdict would blur. A log loaded onto a new build is `Drifted` on the arm that changed, and its run says whether the change mattered on that log (`Agreed`: the edit kept this behaviour; `Differs` at entry 41: it did not). A mutant (item 65) is `Drifted` by construction, and it is killed exactly when the run `Differs`. A runner that cannot lower a definition answers `Unsupported`, which is not a failure (row 209 D).

`reached` counts the outcomes the run met: admitted, and each refusal reason. It is row 210 C's outcome count, so a suite shows which kinds of outcome it never reached.

**What a passing verification is evidence of**:

| Origin | `Agreed` under `Pinned` means | Under `Drifted` |
|---|---|---|
| `Recorded` | the run is reproduced: the definition is deterministic on these inputs | the new definitions behave as the old ones did on this log |
| `Authored` | (always `Unpinned`) the definition meets the author's expectations on these inputs: independent, tested evidence | (not applicable) |
| `Generated` | the walk's findings stand for this build | the walk's sequence behaves as it did; its coverage is not re-established |
| `Witness` | the counterexample still breaks the claim: the refutation stands | the counterexample still breaks it on the new build |

## 5. The laws that hold it to the reference

Each is a generated test that can fail (rule 24), and each gets a mutation.

1. **Record, then verify.** For generated machines, starts and message sequences, a history recorded from a run verifies against the reference as `Pinned` and `Agreed`, with every entry compared.
2. **Replay equals stepping.** At every prefix of a recorded history, `replay` gives the state the reference gave (the law `test/observed-values.test.ts` already holds for writes, lifted to histories).
3. **Round trip.** Encoding then decoding gives an equal history, and the encoded bytes are their own canonical JSON, so the history's hash is stable.
4. **Runners agree.** For every runner that supports the machine, `verify` gives the reference's result: the same first differing entry, the same reason. This is how a cross-reader fixture holds a runner to the reference.
5. **A witness fails.** `History.witness` runs the reference and refuses to build a `Witness` whose claim does not fail after its last entry. A counterexample that does not replay is not a witness.
6. **A generated history is reproduced.** Rerunning the walk with the recorded seed, bounds and assumptions gives the same bytes.
7. **No implicit adoption.** A type test: `Recorded`, `Generated` and `Witness` are each a compile error where `Authored` is asked.

`verify` itself is not an answering reader: it says whether two runs agree, it does not claim a property. Its own errors (a comparison that ignores a field, a stop one entry late) are held by mutations of a known history: change one written value, one refusal field, one emitted record, and the result must name that entry.

## 6. Making one

**Authoring.** You name each arm by its typed reference, the Schema item 53(a) built for it, and the input is inferred from it, with no cast:

**Sketch, not compiled.**

```ts
const msg = Machine.messages(Bank).cases

const transfers = History.author(Bank, { a: 10, b: 0 })
  .send(msg.Transfer, { amount: 5 }, Expect.admitted(({ next }) => Eq.is(next.a, 5)))
  .send(msg.Transfer, { amount: 20 }, Expect.refused(Why.cases.Guard))
  .done()
// History.Authored<typeof Bank>

const results = yield* Effect.forEach(
  [History.runner, Compile.runner, Sql.runner],
  runner => History.verify(transfers, runner),
)
```

`send` with an arm of another machine, or with an input of the wrong shape, is a type error on that line. `sendRaw(json, expectation)` writes a `Raw` command, for testing what a bad body does.

**Recording.** `History.recording(machine, start)` is an immutable value; `History.record(recording, message, supplied)` steps it through `Machine.stepObserved`, appends the entry, and gives the new recording with the step's result. The application's loop stays the application's. Where `stepObserved` cannot carry a written value (`Unobservable`), or a value cannot be encoded by its Schema, recording answers `Unrecordable` naming the place, and the history so far stands. With every value encoded by its Schema (§2.6), this is left for a place typed `Schema.Unknown` that holds something JSON cannot hold.

**From the prover.** `History.witness(report, arm)` turns a refuted arm of a `Prove.machine` report into a `Witness`: the start is the arm's `before`, the one entry is the refuting step, and `reached` is false unless item 16's walk found a way to `before`, in which case the walk's path is prepended and `reached` is true (row 69).

**From the walk.** Item 16's walk writes `Generated` histories, and its shortest path to a bad state is a `Witness` with `reached` true. It writes no format of its own (item 16's sharpening).

**`Temporal.walk` stays as it is, and gets no constructor into histories** (row 209 F's open question). Its steps are functions, such as "the server answers" or "the socket reconnects", walked in every order an `after` relation allows. Those are events of the host around a machine, not commands of the machine, and a function cannot be stored or replayed by another runner. Sequences of a machine's own commands are item 16's walk, which writes histories. A constructor from machine commands into `Temporal.walk` would be a second way to walk them.

## 7. What a history leaves out, on purpose

- **Code.** A history names definitions by hash and tag; it never carries a transition. A bundle carries a definition, and the two travel side by side when a host needs both.
- **The state after each entry.** It is a fold of the writes. A long log is cut into segments instead (§3).
- **Derived values, footprints and the reasons inside a guard.** Each is a function of the state and the definition, and has its own reader (item 1's kept values, item 2's footprints, item 50(a)'s explanation).
- **Effects, timing and order between roots.** A history is one machine's steps in one order. What work was running, when an answer arrived and how two runners schedule it are stage 2's runner contract (row 150's five laws), which reads a history as its state half beside a second part for the effects. A view's observations in a UI test are the same: a second part beside the history (row 209, "Would change it"), not a second history.
- **A foreign operation's results.** A step that calls a foreign operation reruns it; its implementation is the host's, and a nondeterministic one makes a `Recorded` history fail to verify, which is the right answer.
- **When and where it was recorded.** No date, no commit and no machine name, as the corpus has none (row 103). The pins say what it was made with.
- **Prose in comparisons** (§2.3).

## 8. How each producer moves

| Producer | Moves to | Stage | When |
|---|---|---|---|
| `Machine.stepObserved`, `applyObserved` | the recorder and `replay` | 1 | with item 63's code |
| `ObservedWrite`'s stored JSON | per-place Schema encoding inside a history (§2.6); in memory unchanged | 1 | with item 63's code |
| `Why`, `Refusal`, `Segment` | Effect Schemas, their constructors and `$match` kept as the Schema's `cases` and `match` | 1 | with item 63's code; every `Why.Guard(...)` call site changes spelling |
| `BundleOutcome`'s step outcomes | a projection of `Outcome` to the profile (each write's value in write order, records as tag and field values, refusals as their reason), computed by one function; the corpus builder records a one-entry history and projects it, so the two cannot drift. Expression calls are not steps and keep their shape | 1 | with item 63's code |
| The corpus | gains one history case under rows 103 and 110, read by the JavaScript runners; a host outside JavaScript reads history cases after row 249's version-3 bundles carry Schemas (W4 C8 and A7) | 1, then after the gate | item 63; then W4 A7 |
| Item 13's agreement harness | generated histories verified with `Compile.runner` | 1 | after item 16 |
| Item 14's resume law | `History.cut` | 1 | optional; item 14 is done |
| Item 16's walk, `Prove.machine` | `Generated` and `Witness` | 1 | item 16's code |
| Item 46's journal | a chain of `Recorded` segments (§3); its stage-2 fields below | 1 for the segments; 2 for the rest | item 46 |
| Item 50's devtool | reads a recorded history | 1 for the data | item 50 |
| Item 64's contract, item 65's mutants | an authored history per contract; a mutant killed by `Differs` | 1 | after item 63 |
| Row 150's runner harness | the state half; the effects half is its own | 2 | W7 |
| `packages/successor`'s journal | its commits become `Recorded` entries once its machines are MetaKit machines; `dispatchId` and `revision` are stage 2's journal fields | 2 | W7 |
| Remote's `Scenario` | an authored history whose start is the seeded rows and whose principal is a supplied value, once Entity's writes are transitions; `Forbidden` and `Unauthenticated` are policy outcomes (item 22) that a history then needs a place for | 3 | row 84's first slice |
| Sync's journal and upcasts | segments and item 46(f)'s migrations as expressions | 3 | stage 3 |

## 9. What is stage 1, and what waits

**Stage 1 (W12 item 63, after this note's design review).** The `History` Schema with its four origins; commands, outcomes and expectations; `Why`, `Refusal` and `Segment` as Schemas; per-place encoding and the redaction marker; the history hash domain; `replay`, `cut` and `verify` with the reference runner, and the compiled and SQL runners in their own modules; the authoring constructor; recording; `History.witness`; the corpus case. Each is a reader or a record of a machine, which is what stage 1 is (`docs/direction.md`, Stage 1), and none names a root, an application or an effect. The public surface is one new entry point, `@doeixd/metakit/history`, admitted under plan §4.3 by the five consumers above.

**Stage 2, designed here only as a place to grow (format version 2, not built).** A journal's root name and revision (the stream, item 52(c)); an `Installed` entry, writes decided elsewhere and applied with no guard; a `Pending` entry, a command its authority has not decided; the cause of a command (the user, an answer to named work, an authority); retention policies; the effects half of row 150's harness; a view's observations. Each is an added entry kind or field, which §3's rule lets version 2 add without changing a version-1 history.

## 10. Where this note departs from what was decided

- **The command names its arm by the message's tag, not by an index into a table** (row 209 A, item 46(a)). The tag is already the arm's name, is short, and is what the arm's own Schema decodes; an index would be a second name to keep in agreement. The hash is still written once per arm, in `pins`.
- **No checkpoint entry kind** (item 46(a), (c), (f)). A checkpoint is the start of the next segment, and a segment is a history.
- **A differing hash is reported, not refused** (item 63's done-when: "refused, naming the definition, where a hash differs"). The result names the drifted arm and still says whether the run agreed, because both answers are wanted: which rule changed, and whether that change mattered. A tool that wants a refusal reads `identity`.
- **Stored written values are encoded by their Schema** (item 46(g)'s wire). The revival heuristic stays for the in-memory and page paths only.
- **Authored histories are never pinned** (row 209 A put the hash table in every header). Item 64's contract-first histories exist before any hash does.
- **`Temporal.walk` keeps its closure scenarios and gets no constructor** (row 209 F asked which).

## 11. Cost and what it breaks

Nothing published is removed. `Why`, `Refusal` and `Segment` change from `Data.TaggedEnum` and `Data.TaggedError` to Schemas: every construction (`Why.Guard({ answer })`) and match changes spelling across `src` and the tests, mechanically, and `Refused` keeps its `why` and `reason`. `BundleOutcome` becomes a projection with the same JSON, so the corpus file does not change. A new hash domain. A rough size: the Schema and its codecs about 600 lines, `verify`, `replay`, `cut` and the runners about 700, recording and authoring about 400, the laws, type tests and mutations about 1,200.

## Proposed decision row

**Question.** What one history is: what a step record holds, how a history is identified and versioned, how it is replayed and checked against a runner, what holds it to the reference, what it leaves out, and how each producer moves onto it (W12 item 63; rows 209 and 210).

**Arises in.** W12 items 13, 14, 16, 46, 50, 53, 63, 64 and 65; W4 A4, A5 and A7; rows 25, 69, 103, 110, 150, 167, 168, 249, 250 and 251; `semantics.md` §6.

**Decision.**

1. **One Schema, four origins.** `History.schema(machine)` is an Effect tagged union of `Recorded`, `Authored`, `Generated` and `Witness`, each with `format: 'metakit-history@1'`, a start state encoded by the state Schema, and entries. An entry is a command (`Sent`, a message encoded by its arm's Schema from `Machine.messages`, or `Raw`, JSON handed to the step undecoded; plus supplied values) and either an exact outcome (all but `Authored`) or an expectation (`Authored`: `Exact`, `Admitted` with predicates over `TransitionPostEnv`, or `Refused` with a pattern). Header invariants are predicates over the state.
2. **Outcomes name every reason of §6.** `Admitted` holds `ObservedWrite`s and records encoded by `Machine.records`; `Refused` holds `Why`. `Why`, `Refusal` and `Segment` become Effect Schemas. Prose fields are carried and never compared; `Unobservable` is not an outcome.
3. **Pinned when run.** `Recorded`, `Generated` and `Witness` pin the state Schema's interface hash and the executable hash of each arm they send; `Authored` pins nothing. `History.adopt` is the only way from `Recorded` to `Authored`.
4. **Every value is encoded by the Schema that types it,** a `Schema.Redacted` place by the marker `{ _tag: 'Redacted' }`; decoding checks limits first and finds definitions only in the receiver's machine.
5. **Identity and versions.** A history's hash is under `metakit/history@1`. A format version only adds; a reader refuses versions it does not name. A long log is a chain of `Recorded` segments, each starting where the last ended; there is no checkpoint entry.
6. **Two operations.** `replay` folds writes with no rule run; `verify(history, runner)` reruns and stops at the first differing entry. Its result keeps identity (`Pinned`, `Drifted` naming each arm, `Unpinned`) apart from the run (`Agreed` with outcome counts, `Differs`, `Unsupported`, `Missing`, `Failed`). A runner is a value whose `prepare` and `step` return Effects; each reader's runner lives in its own module.
7. **`Temporal.walk` is unchanged and gets no constructor into histories.**
8. **Stage 1 is items 1 to 7 in a new entry `@doeixd/metakit/history`.** Roots, revisions, installations, pending commands, causes, retention and the effects and view halves are stage 2's, added as format version 2.

**Rejected.**
- *A table index per command* (row 209 A): a second name for the arm beside its tag.
- *Pinning authored histories:* a contract's histories precede any hash (item 64).
- *Refusing a history whose pins differ:* it hides whether the change mattered, which is what a log on a new build and a mutant are run to find out.
- *Checkpoint entries:* a segment that starts at the checkpoint is the same thing with no new kind.
- *Keeping `ObservedWrite`'s revival for stored values:* it guesses a shape from the prior state and fails where the place held nothing.
- *A constructor from machine commands into `Temporal.walk`:* a second walk of the same sequences.
- *Comparing prose:* rewording a message would move every test.

**Breaks.** Every construction and match of `Why`, `Refusal` and `Segment` changes spelling. `BundleOutcome` is computed from `Outcome` with unchanged JSON. A new entry point and a new hash domain. About 2,900 lines with tests.

**What would change it.** A journal entry that a test must not carry, or the reverse, that an added field cannot express (row 209's own condition); a runner that cannot report a next state, only writes (then comparison by writes is weighed); per-place encoding costing a recorded step more than the step itself (then a cached codec per place, or the revival kept for recording with Schema decoding on read); W7 finding that a UI test needs observations the state does not determine (then the second part beside the history, as §7 says).

**Owed.** A design review of this note by the other model family (§9.1 point 6), given the row and the source; a security review of what a history may carry (redacted places, decoding limits, a predicate's allowlist).

**Done when** (item 63's, amended by this row). For a transfer between two accounts, an authored history of an admitted step and one refused for insufficient funds verifies `Agreed` on the reference, the compiled step and the SQL replay with one call each; a recorded history of the same run verifies through the same function as `Pinned` and `Agreed`, and the same recorded history against the rule with its guard edited reports `Drifted` naming `Transfer`; a refuted arm of `Prove.machine` becomes a `Witness` that `verify` reports as still breaking its claim, and `History.witness` refuses a step that does not break it; a history round-trips JSON with stable bytes and hash; a `Recorded` history is a type error where `Authored` is asked, and so are `Generated` and `Witness`; an arm a runner cannot lower reports `Unsupported`, not a failure; a `Raw` body that is not a valid input verifies as refused with `Input`; a redacted input appears in no byte of the encoded history and its entry is reported skipped; `BundleOutcome` is computed from `Outcome` and the corpus file is unchanged; the corpus holds one history under rows 103 and 110; laws 1 to 7 of §5 are generated tests; a mutation spec, including a `verify` that stops one entry late and one that skips a compared field; the changelog entry.
