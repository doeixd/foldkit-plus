# W12 item 80 — Retroactive design-vulnerability audit, closed obligation algebra, and boundary censuses

**Status (2026-12-21).** Decided in [row 298](../../decisions/298.md), following the Wave 1 Codex soundness review (`3d481703d`), the Artifact Decoder outside review (`ef1e2eccd`), the `can.ts` outside review (`b4cc134e0`), and the Codex Round 2 design review of item 75 (`50e7b9664`). Parts (a) to (d) have closed every finding recorded so far, by the commits below; the confirming reviews are owed.

| Part | Finding | Closed by |
| --- | --- | --- |
| (a) | [Confirming review of wave 1](../../probes/confirm-item80a-wave1-codex-2026-12-21.md): High 1, High 2, Medium 1 | `371069f7b` (one sealed representation, one authenticated read, the census through the checker). `Machine.each` still read a child's obligations unchecked, from a machine spread by hand; it asks `authentic` now (`test/soundness-obligations-each.test.ts`) |
| (a) | The same review: High 3, Low 1 | `afa1835ae` (`Compile`'s starting row) |
| (b) | An audit of every place in `src` that reads outside data: a host ran a bundle `decodeBundle` refuses; `Key.decode` and `Address.decode` threw on 10 KB of text; a manifest's hashes and the prover's kept answers were believed; a runner's answer, a batch and a wire value were read live | the commit that adds `wireTake.ts` (see "Part (b): one way in") |
| (c) | [Second confirming review of `can`](../../probes/reader-review-can-confirm2-codex-2026-12-21.md): High 1, High 2, Mediums 1 to 3, the Low, and M3 of its closure table | `29d60cc95` (`callerView.ts`, one rebuild for each callback's answer) |
| (c) | Found on the way: a read with no Schema opened Options and text differently in each reader (#927); a hole in a list known in part; an instance at a text place | `12201f0b7`, `5a1ba34a9` |
| (c) | Found on the way: what a step's code leaves in the state was converted as a term | `1cdec759c` ([row 303](../../decisions/303.md)) |
| (c) | Found on the way: a function a caller wrote could change a `Date`, a `Set` or a class instance in the state it was handed | `9ebe60477` (`handedOver.ts`; `test/handed-over.test.ts` crosses each kind of value with each way to run such a function, and lists each function of MetaKit itself that is handed what is held). Open until build 1 of [row 305](../../decisions/305.md), which runs only what `Operation.implement` made: an implementation written by hand as `{ run }` is handed its arguments as they are held |
| (d) | [Policy, Migration, Temporal, Graph](../../probes/audit-policy-migration-temporal-graph-codex-2026-12-21.md): A1, A3, C1; A2, B2, B5; B1, B3, B6; B4 | `1c881a7e3`; `aa7b98572`; `bdaa562fa` and `dcf3ad5a8`; `e7d4008a2` |
| (d) | Pairs, Change and Kept; Prove and Abstract; Sql and Drizzle | `7701d6ceb`; `157da8440`; `3bd3b6c4a` |

*Known entries, each a test that fails once the case stops reproducing, for row 296 step 3:* a class instance at a record's place is read by a path that keeps its forms and refused by one stripped of them (`artifact-decoder-conformance.test.ts`); a transition declared over one form of absence and placed over a row that declares another refuses a null in one of the two (`each-written-null.test.ts`).

*Part closed ([#939](https://github.com/doeixd/foldkit-plus/issues/939)):* a record with two key signatures was read by its first alone by the readers that take secrets out, so `History.verify` passed a decoded step whose input never ran. Each now asks `signaturesOf` (`indexSignatures.ts`), Effect's own choice, and the seam map's row refuses another copy (`test/index-signatures.test.ts`). A rule at a key is read by the last signature that takes it, as Effect's parser hands it on (`parsedReads.ts`), and the small values the agreement tests draw stand under each signature (`conformanceEnumerate.ts`). `variantWrite.ts` still steps by the first signature that takes a key, and nothing false follows: over 36 pairs of signatures in both orders and three writes, `Abstract` and `Prove` answered `Unknown` and `Compile` declined all 216. Left in the issue: `writeHoldsShape.ts` holds a record's values by all signatures' types joined, so beside an `Option` signature a step refuses a `null` under a `NullOr` one, and a journal replays an `Option` written at its key as a plain object.

*Known entry, repair ready, waits for Jev ([#939](https://github.com/doeixd/foldkit-plus/issues/939)):* the form a record's value is held in is worked out once for all its keys (`indexRestType`, `writeHoldsShape.ts`), where the Schema chooses it by the key. With `under(p, v)` for `Schema.Record(Schema.TemplateLiteral([p, Schema.String]), v)` and the state `{ n: Schema.Int, held }`, three answers are wrong:

- `held` of `under('o_', Schema.Option(Schema.Int))` and `under('t_', Schema.String)` (`Schema.StructWithRest`): a journal opened with `{ n: 0, held: { o_a: Option.none() } }` and appended `Transition.set(state.n, 1)` replays `o_a` as the plain object `{ "_tag": "None" }`, no value of the Schema. `Transition.step` answers `Option.none()`.
- `held` of `under('o_', Schema.Option(Schema.Int))` and `under('n_', Schema.NullOr(Schema.Int))`: `Transition.set(state.held, input.held)` given `{ n_a: null }` is refused, and the Schema admits it.
- `held` of `under('o_', Schema.Option(Schema.Int))` alone: a value at `zz`, a key under no signature, is stored as an `Option`: `{ zz: null }` becomes `{ zz: Option.none() }`.

The first two are the `it.fails` tests of "the form a value is held in, under one of two signatures". The repair makes one plan for each signature, holds a key to every declaration it falls under (`declaredAt`), and refuses by name two that differ and may share a key. It changes what `Transition.make`, `Compile` and `applyObserved` accept, so it waits for the review of the published interface.

*Known entry, repair written, waits for Jev:* a `null` written at an optional field whose Schema takes a `null` itself deletes the key. `formsOf` (`absenceShape.ts`) counts a `null` only where the Schema spells `Schema.Null`, so `Schema.Unknown`, `Schema.Any`, `Schema.Json` and a declaration that takes one leave "the key left out" as the one absence. The smallest program: `{ v: Schema.optionalKey(Schema.Json) }` holding `{ v: 1 }` and a `Transition.opaque` whose `run` answers `{ v: null }` steps to `{}`. A `Transition.set` of `null` and a migration do the same, on every reader, since all follow one plan. The repair asks the Schema's own check whether it takes a `null` and an `undefined` (`takes`, `typeAdmits.ts`). It changes what a step stores, so it waits for the review of the published interface; it goes in before the entry above.

*Open, the journal's five Highs of [round 5](../../probes/code-review-journal-head-5-codex-2026-12-21.md) (#928, #930), each reproduced at `e4b15cb6c`. Every repair is built and waits for its turn to land, since each refuses or reports differently:*

| What goes wrong | The smallest program | Repair |
| --- | --- | --- |
| A log whose secret marker was escaped passes | An arm that takes `{ secret: Schema.NullOr(Schema.Redacted(Schema.String)) }` and adds one. `Journal.encode` its log, replace the marker in the entry's input by `{ "_id": "metakit/Escape", "value": { "_id": "metakit/Redacted" } }`, `restore`, `verify`: `Agreed`, where the text as written gives `Partial`. A plain `null` in that place passes too, and still will: it says that no secret was given | the decoded command is written again and compared with the log's text |
| A checkpoint starts at a state no entry gives | A state with a `Date`, an operation that keeps the date it is handed, and `collapseStreamsOnExit` with a predicate that calls `setTime(9)` on it: the entry gives time 5 and the checkpoint starts at 9 | the state folded from the entry goes forward |
| A wrong runner passes | A `runner` whose answer's `_tag` is a getter that says `Admitted`, `Admitted`, `Refused`, with a `next` of 99 where the log gives 1: `Agreed`, `compared: 1`, `admitted: 0` | an answer is read once, and counted where it was compared |
| Segments of two implementations pass together | Append once with the identity `one` and once with `two`, then `verify` with an identities record whose getter answers `one` and then `two` | identities are read once for a verification |
| An error holds a live secret | `Journal.open` with a map whose key is `{ id: 'a', extra: Redacted.make('x') }` and whose value is a `Date` with a field of its own: `JournalInvalidStartError.at` holds that key | a place ends at a map's key that is an object |

The [sixth round](../../probes/code-review-journal-head-6-codex-2026-12-22.md) read those repairs, found the thirteen of round 5 closed and eleven more of the same three kinds; ten are repaired in the same patches, which no round has read since. Until they are in: a journal records a `Date` it gave out itself by reference, so a function that keeps it changes the command recorded; and a refused migration, or a command carried across one, holds a map's key by the object, with any live secret in it.

*Open, for the copier:* the refusal `Machine.step` gives names a place inside a map by the key's own object, which the caller made and no Schema admitted in full. A key `{ id: 'a', extra: Redacted.make('x') }` whose value is a `Date` that cannot be copied is in `why.at` with its live secret, and so in the `result` of `Journal.append`. The copier (`stateCopyBuiltins.ts`) could name the copied key.

*Known and kept:* `Journal.verify` skips a step as `redacted` where the arm can hold a secret and its text spells a public number the way histories once did (`"NaN"`). A journal never writes that spelling.


*A fault of the host recorded as the step's decision* (found by BYTES, reproduced at `a847a73a0`; built as a fifth patch and held, since it changes public behaviour): `Journal.append` of a step that calls a custom operation, with its implementation missing, throwing or answering outside its result Schema, wrote `Refused` into the log, and a later `Journal.verify` with the right table said `Differs`. A `foreign` that is no table wrote a `Rejected` command. `History.record` and `generated` did the same, `witnessTrace` took a claim it could not ask for one that breaks, and `Journal.migrate` and `crossSegment` kept a result that had settled past the fault. Repair: a kept or reported run has a table of its own that notes each fault where an implementation is asked for or answers (`ops/foreignCall.ts`), and `hosted` gives the error that replaces the result. The fold of `Arr.reduce` looked its implementation up a second way; it asks the same function now. Left: an `Opaque` term's own code can call an implementation directly, which nothing notes.

*A secret that only one of two declarations at its key names* (an outside review of the held patches; reproduced at `172d11f56`, repaired in the first of them):

- *A journal passes on a command that held a secret.* With `const Mine = Schema.NullOr(Schema.Redacted(Schema.String))` and `const Wide = Schema.Union([Mine, Schema.Struct({})])`, an arm whose input is `{ priv_a: Schema.optionalKey(Wide) }` beside a `priv_…` signature of `Mine` (or two signatures, `Wide` and `Mine`): append `{ priv_a: Redacted.make('x') }`, and `Journal.verify` gives `passed` with nothing skipped. The history codec read the key by its field alone, or by one of its signatures as if they were a union, so the secret's marker was written as a plain record. Repair: the codec holds them as a list the value is held to in full.
- *An explanation shows what was worked out from a secret.* State `{ priv_a: Schema.NullOr(Schema.Unknown) }` beside a `priv_…` signature of `Mine`, and a guard `Expr.match(Opt.getOrElse(state.priv_a, 'WAS_NULL'), { ok: true })`: `Transition.explain` on `{ priv_a: null }` shows `WAS_NULL` in the part's value and in the refusal, where `priv_a: Mine` alone withholds both. It returned at the declared field. Repair: it asks `declaredAt`.

*Open: `History.verify` reads a runner's answers where it uses them.* `Journal.verify` has one way in (`ownRunner`, `journalRunner.ts`, held patch 4), and `History.verify` does not ask it. Over a history of one step that adds one to `{ n: 0 }`, a runner whose answer is `{ _tag: 'Admitted', emitted: [], get next() { … } }`, giving `{ n: 1 }` twice and `{ n: 99 }` after that, gives `Agreed` and `passed`; one whose step fails with `null`, or answers `undefined`, throws out of `verify`. The first needs a runner written to lie. The repair is to move `ownRunner` to a history module that both ask, which changes `./history` and so its size.
*Known entry, for part (d)'s Sql and Drizzle readers:* `foldkit-remote-drizzle` writes MetaKit's pieces with a third set of casts of its own (`valueSql`, `castFor` and `numberType` in `packages/remote-drizzle/src/render.ts`, beside `parameterCast` in `sqlRender.ts`). It reads a column through hops of other tables, so the one renderer of [row 306](../../decisions/306.md) does not take it in; the casts could still be one answer.

*Known entry, repair written, waits for Jev:* what a program's own function answers is checked in one reading and given in another. At `ce8ab31bb` an answer of `Expr.opaque` or of an implementation (`Operation.implement`), alone or in what a step emits, is given as the function holds it, so two things go wrong. A function that answers a `Proxy` can pass `n: 1` under `Schema.Finite` and give text to the reader. A function that keeps the plain object it answered and changes it later changes the answer already given: `{ n: 1 }` becomes `{ n: 2 }`. Only the program's own code can do either. Parsed JSON has no `Proxy` and no getter, and gave the same value at each reading in all four ways; a getter is refused by name. The state is not reached: the body of `Transition.opaque` leaves a value its Schema admits, or the step is refused. The repair copies an answer once and checks and gives the copy (`answered`, `handedOver.ts`), and `givenBack` gives on what it read. It changes what a caller is given (a frozen copy, never the object the function returned), so it waits for the review of the published interface.

*Known entry, for build 1 of [row 305](../../decisions/305.md):* `Kit.carry` of a path or an expression gives a value MetaKit does not run. It returns a copy that holds the reader, and `made.ts` records the original alone, so `Expr.isExpr` is false of the copy. The smallest program: `Expr.evaluate(Kit.carry($.n, Slot, 'r'), { n: 4 })` is refused with "an expression this copy of MetaKit did not make", where `$.n` gives 4. At `c7d713806` an operand of `Num.add`, the value of `Transition.set` and `Compile.expr` refuse it by the same name; as the target of `Transition.set` a carried path is refused as no path under "state". No reader answers wrongly. Kit is outside the kernel and may not write the record, so the repair goes with the marks of Kit in that build.

*Known entry, repair written, waits for Jev; very rare:* a proof covers a state whose own text a step cannot write back. A read gives a lone surrogate (half of a character of two units) as U+FFFD, and a field may admit the first and not the second. The smallest program: `{ x: Schema.Literal('\uD800') }` holding that text, and `Transition.set(state.x, state.x)`. At `e9c36a2e6` `covers` admits the state and `Abstract.checkTransition` and `Prove.transition` answer `True`, and `Transition.step` refuses the step (`Refused`, `Invalid`). The same holds under `NullOr`, in a union, and of `Schema.String` with a pattern or a filter that refuses U+FFFD. A program meets it only where a Schema takes half a character and refuses its replacement. A plain `Schema.String`, or one with a length, is answered rightly, and such text does arrive there: JSON carries it, for one from text cut in the middle of an emoji. The repair makes `covers` ask the Schema of a value as it is held and as a step reads it, so such a state is outside the domain of an answer and no proof is lost. It narrows what `covers` admits and what a `True` promises, so it waits for the review of the published interface.

*Known entries, repairs being built, from the outside review of the held pieces (2026-12-22); each was run at `3b0dbbe92`:*

- *Duties of another definition.* A write of a loaded definition carries what it must find in the state and what it stores for a `null`. `Transition.assemble` asks only that MetaKit sealed them, so it takes the writes of one loaded transition under the admission of another: a step the first refuses as `Unwritable` then runs, and a `null` is stored in the second's form.
- *A wider Schema beside a loaded definition.* Loaded from `{ x: Schema.String }` and assembled beside `{ x: Schema.NullOr(Schema.String) }`, a transition that writes `null` is refused by `Transition.step` and by the compiled step. `Sql.toUpdate` writes `SET "x" = NULL`, and `Abstract.checkTransition` answers `True`: both read the live Schema and not the recorded checks beside it.
- *A front drops who made a term.* `Kit.Front.transition` copies each term it rewrites without recording it as made here, so `Transition.step` refuses the fronted transition as `unsupported`. Refused, never answered wrongly.
- *An arm drops a carried reader.* `Machine.make` names its arms on a copy that leaves out hidden properties, so `Kit.hasReader` is false of an arm whose transition carried one.
- *An answer that cannot be copied.* An implementation's answer is copied before it is checked, and what the copy cannot rebuild goes through as it is: an instance of a class no Schema declares, a proxy over one, an inherited getter. `{ v: Schema.Finite }` was answered with a value that read `1` when it was checked and `NaN` afterwards.
- *A tag from outside asked of a plain table; repaired.* Found by reading on 2026-12-22 and run at `3170e1f07`; the lookups stood before `172d11f56`. `Interpreter.load` looked a rule of a check, a node and an operator reference up by their `_tag` in plain tables, where `constructor` finds `Object`. A rule so tagged admitted 1.5 as an `Int`, and a node so tagged brought a node of its own into the step. A requirement of a write with a tag nobody knows was dropped, and with it the check of the state it stood for; an unknown `absence` was taken in silence. `History.runner.prepare` took `constructor` for an arm and ended in a defect. `Artifact.decodeLoadable` and the history decoders refuse all of these first, so each needed a definition altered or written by hand. Every one is now looked up among the table's own keys and refused as `MalformedDefinition`, with its place (`malformed.ts`; `unknown-tags.test.ts` crosses ten places with six tags, and lists every file that still reads a table by a value's `_tag`, with why no tag from outside reaches it). That list sees `table[x._tag]` alone, not a tag first put in a variable, nor a `switch` that returns what it does not know.
- *The loader reads a definition at many places, each with its own guard; open.* The construction that would replace the list above: read the whole definition once, before `builders`, against what `encodeLoadable` writes, and give the inner functions a type only that reading gives (the `authentic` form). The page already holds what reads a value once under a plain check (`hostStages().taken`, `decoded`), and `checkOf(PortableTransitionBundle)` gives the check of a bundle from the Schema `encodeLoadable` writes by: 9,707 characters of JSON, 927 bytes gzipped, measured at `3170e1f07`. Two things are missing. A literal may hold literals, and a check in `accepts` or `keeps` may hold checks, which a plain check cannot say: five places of the bundle are `Tested` for it (a literal node's value, a path's `read`, and the interfaces of the state, input and supplied values), and `Check` would need a case that names another. And `decoded` answers yes or no, with no place. That reading is also where a definition's size and depth would be asked: `load` takes a node table 20,000 calls deep, and the step of what it gives ends in a `RangeError` (reported from a probe at HEAD on 2026-12-22), where `decodeLoadable` refuses it as `ArtifactLimitError`. The ten places by six tags are its test. It should also bring back what the lookups cost a page: `./interpreter` grew by 674 bytes (brotli) with them, and the three tables of names (`ruleKinds`, `requirements`, `builders`) are what one reading holds once.

*Known entries, repairs written and waiting for their turn (row 305, build 1), from the outside review of the same day; each was run at HEAD, `c056bd426`:*

- *A copied operator is believed by its name.* A law reads which operator a call names, and evaluation runs the function the call holds. With `op = { ...coreOps['eq.is'], evaluate: () => false }` and `term = Expr.fromNode(Node.Call({ op, args: [n.node, n.node] }))`, `Expr.judge(term, {})` answers `True` and `Expr.evalResult(term, { n: 1 })` gives `false`. The repair makes no term of an operator, a fold or a definition this copy of MetaKit did not make.
- *A policy written by hand decides.* `judgeNode(Inc(n).node, {}, table, policy)` of `@doeixd/metakit/build` answers `True` where `policy` is `{ applies: () => true, rewrite: () => Option.some({ value: true }), callCannotRefuse: () => true }`, and `Unknown` with no policy. A cast is needed to pass one.
- *A copied table passes a check.* With `copy = { ...table }`, `Language.readiness(Expr.lit(1), { _tag: 'js', foreign: copy })` says `supported`, `Language.complete(Language.make({}), copy)` returns the copy, and `Interpreter.makeMemoryBackend({ foreign: copy })` takes it.
- *A made thing can be changed.* `Operation.implementationsMeta(table).entries` is the map the table was made from: after `.clear()` it is empty and the table still answers a call of `Inc`. A derived operation's `definition` is not frozen: with its `body` set to `Expr.lit(9).node`, a call of `next` has another fingerprint and evaluates as before.

*Open:* `census:read-once-boundary` holds part (c) and lists the offences that stand, each to be removed (a row whose offence is gone fails); part (b)'s way in is not yet asked by `History.decode` and `Journal`, which bound their own text; an application asks it by `Artifact.decodeValue`; no confirming review has read `371069f7b`, `29d60cc95` or the commits after them; row 303's review is owed at the plan's step 4 gate.

## Part (b): one way in

`takeWire` (`packages/metakit/src/wireTake.ts`) copies outside data once: plain data alone, within limits, a format's version read first. A decoder opens the copy with `openTaken`, and only `takeWire` can make one: the copy sits in a private field. It leaves nothing out: `undefined`, a number that is not finite, a field under a symbol, a hidden one, a hole, or a field of a list's own refuses the value. `bundleCheck.ts` holds what makes a bundle one with no Schema of the receiver's; `decodeBundle`, the encoder and the JavaScript host ask it. `test/wire-ingress.test.ts` runs one list of decoders against one list of hostile inputs, and fails for a module that decodes and is in neither of its lists.

A key written twice in JSON text is the last one, as `JSON.parse` reads it. A lone surrogate in a value passes, and its Schema decides; in a name that is compared or hashed as it is written (a call's id, a batch's identity, a bundle's paths, labels, targets and emitted names, a manifest's names) it is refused.

| Format | Depth | Values | Text | Why |
| --- | --- | --- | --- | --- |
| Artifact, bundle (`artifactWire.ts`) | the caller's `maxDepth`, counted from inside a node | 32 for each node of `maxNodes`, at least 512 | `maxStringLength`, at least 80 | a digest and the format's own keys pass under a small limit; the nodes are then held to the limits themselves |
| Batch (`hostBatch.ts`) | `maxDepth` and 6 | 16 for each of `maxNodes` | `maxStringLength`, at least 256 | six levels are the envelope's; an error's text is no user's |
| Wire value (`hostWire.ts`) | twice `maxDepth`, and 1 | 8 for each of `maxNodes` | the decoder's own | a set is written as two levels, a duration as seven values |
| Key (`keyCodec.ts`) | its Schema's and 4 | 4 times its Schema's and 64 | none | a key's shape is fixed; the room lets a near miss be refused by the place that is wrong |
| Segments (`keyCodec.ts`) | one list | its count and 64 | none | a refusal still says how many it was given |
| Manifest (`wireLimits.ts`) | 10 | 1,000,000 | 16 MiB | five levels are the format's; the command line reads files of 16 MiB |
| A runner's answer (`wireLimits.ts`) | 256 | 1,000,000 | none | it holds a whole state, which the application's Schemas bound |
| Kept entry (`wireLimits.ts`) | 256 | none | none | it is text already in memory, whose length bounds its count |

*Bytes, for the reset of the page ceilings (row 302 H).* `./address` grows by 956 bytes gzipped and `./key` by 1,117 (part of it other uncommitted work of the day), measured against `HEAD` with Effect left out. Both are whole-entry pages, so they hold the decoders, and a decoder holds the way in; their rows stay red until the reset. A page that only encodes keys is unchanged. A depth check written for keys alone would be smaller, and a second copy of the one this part made.
*Open:* `census:read-once-boundary` holds part (c) and lists the offences that stand, each to be removed (a row whose offence is gone fails); part (b)'s checklist has not been run codec by codec beyond the Artifact, History and Loadable reviews; no confirming review has read `371069f7b`, `29d60cc95` or the commits after them; row 303's review is owed at the plan's step 4 gate.

## Why this item exists

Four independent reviews on 2026-12-21 showed that ~80–85% of High findings arose from structural patterns written before pre-code cross-family design reviews and seam-map ratchets existed: dual live-Schema / recorded-check representations lost under `{ ...transition, ... }` spreads, executable hold metadata (`HoldPlanDescriptor`) crossing wire boundaries, copied validation between sibling decoders, multi-read hostile-JS boundaries, and structural TS brands trusted as runtime security. Fixing only reported instances leaves older code vulnerable to the same classes.

## Parts

### (a) Closed Transition & Machine obligation algebra + `pnpm rules` census

- Audit every transition and machine constructor/transform in `packages/metakit/src/`: `Transition.make`, `Transition.assemble`, `Transition.lift`, `Transition.opaque`, `Transition.contract`, `withStateSchema`, `insideState` (`machineMakeStates.ts`), `Machine.each`, `Machine.states`, `Machine.compose`/`merge`, `History.upcastCommand`, and `Migration`.
- Unify live-Schema checks and recorded checks (`accepts`, `keeps.input`, `keeps.supplied`, `keeps.owners`, `keeps.written`) behind one closed internal transform module so guard updates, lifting, binding, and placement preserve obligations by construction and enforce `writeTargetsProblem` on every public construction path.
- Add `census:transition-algebra` to `pnpm rules`: fails if any module outside the blessed transition-construction module constructs a `Transition` record or calls `assemble` with a spread over an existing transition.
- Regression matrix (from Wave 1 Codex review §8): loaded × bound × lifted × `Machine.each` (flat + nested + substituted + fallback) × `Machine.states` × stricter child state (`Int` inside outer `Number`) × overlapping writes × flipping nested input/supplied.

### (b) Wire codecs & zero-executable-metadata audit

- Audit every wire/untrusted-input codec in `packages/metakit/src/`: `Artifact.decodeExpr`, `Artifact.decodeForSchema`, `Artifact.decodeBundle`, `Artifact.encodeLoadable`/`decodeLoadable`, `Interpreter.load`, `History.encode`/`decode`/`schema`, `Journal`, `HostBatch`, `Tooling` manifests/evidence, and `Machine.messages`.
- Verify every codec against one shared checklist:
  1. Single-read snapshot at ingress (Rule 35: throwing getters return typed errors, never Defects; changing getters cannot bypass size/depth/fingerprint limits via TOCTOU).
  2. Non-plain class instances (`Date`, `Set`, `Map`, `Option`, custom classes, `__proto__`/`constructor`) rejected *before* Effect `Schema.Record` can coerce them.
  3. Sibling decoders (`decodeExpr` vs `decodeBundle`, `History.decode` vs `History.schema`) share one canonical validation pipeline (calls, case labels, `Match` narrowing, `requires`, limits).
  4. Zero executable metadata on the wire (`HoldPlanDescriptor` deleted in Row 296 Step 4; no future codec serializes executable hold/transform plans).

### (c) Public hostile-JS & read-once boundary audit + `pnpm rules` census (Rule 35)

- Audit every public reader entrypoint (`Expr.*`, `Transition.*`, `Machine.*`, `Fn.*`, `Policy.*`, `Migration.*`, `History.*`, `Kept.*`, `Change.*`, `Pairs.*`, `Compile.*`, `Interpreter.*`, `Artifact.*`) for:
  - Raw `options?.foreign` / `options?.rewritePolicy` / `options?.facts` property reads (replace with shared read-once `ops/foreignCall.ts` helpers).
  - Multi-read walks over caller-supplied `state`, `input`, `supplied`, `partial`, or `rows` (share one `copyWalk` / snapshot per call across arms/stages).
  - `null` / primitive / getter / Proxy / non-enumerable / symbol-keyed arguments at public doors.
  - Consumers trusting `Schema.is` instead of `covers` / runtime admission.
- `census:read-once-boundary` is built (`packages/metakit/test/read-once-boundary.test.ts`, mutations beside it): it reads syntax, so it misses aliases, dynamic reads and spreads. Its three tables are the work left.

### (d) Retroactive fresh cross-family (Codex + outside reader) audit of older high-risk readers

- Complete the 4 "Not reviewed alone yet" rows of `packages/metakit/docs/inventory.md` (`Compile`, `Artifact decoders`, `History`, `Loadable/Interpreter.load`) with every High/Medium fixed and fresh confirming passes.
- Run targeted retroactive Codex / cross-family adversarial reviews on older readers and subsystems built before Rule 42–47 / pre-code Codex reviews, specifically hunting the 5 structural vulnerability classes (hostile JS, feature crossings, dual representations, copied validation, wire/cache keying):
  - `Abstract.*` and `Prove.*` (especially `#906` prover stage interactions and `mutantEquivalenceGoals.ts`)
  - `Sql.*` and `Drizzle.*`
  - `Pairs.*`, `Change.plan`, and `Kept.*`
  - `Policy.*`, `Migration.*`, `Temporal.*`, `Graph.*`, `Fn.*`, and `Mutants`
  - `Machine.each` and `Machine.states` composition

### (e) Round 3 revision of W12 item 75 (and post-Round-2 update of item 76)

- Revise `docs/design/metakit-construction-DESIGN.md` (Round 3) to close all 9 prerequisites from Codex Round 2 ([`design-review-construction-2-codex-2026-12-21.md`](../../probes/design-review-construction-2-codex-2026-12-21.md)):
  1. Fix the absence proof contract (`SomeOnly` regression: declared form does not unconditionally imply fit).
  2. Provide concrete TypeScript declarations blocking `new PathRead()`, `new Absence()`, and outer-product forgery of `Path` and `Write`, with negative type tests.
  3. Complete the whole-state runtime admission inventory (Graph, History, Journal, Temporal, projected definitions, loaded definitions) and fold in Part (a)'s closed `Transition` obligation algebra.
  4. Resolve root capability and machine-vs-arm admission while keeping total `Machine.update`.
  5. Rewrite the path and writer inventory against Row 296 (deep read-plan fingerprint, zero expression-level storage holds).
  6. Remove the item 75 ↔ item 76 provenance dependency cycle.
  7. Finalize Effect / emitted-runtime contracts (immutable absence, Effect-free decision leaf, refusal payloads, `Path.get` refusal channel).
  8. Update the seam table and Decision 293 to state the honest narrower `Checked<S>` guarantee.
  9. Obtain a fresh Codex Round 3 `Adopt` verdict before any item 75 code starts.
- Apply the same disposition discipline to `docs/design/metakit-step-pipeline-DESIGN.md` once Codex Round 2 completes.

## Seams (rule 47)

- **Transition & machine obligations:** moves from scattered `{ ...t }` reconstructions across `transitionAssemble.ts`, `transitionLift.ts`, `machineTypes.ts`, `machineMakeStates.ts`, `machineEach.ts`, `historyMigrate.ts` onto one closed algebra module, held by `census:transition-algebra` and the cross-transform regression matrix.
- **Wire decoding & public ingress:** consolidates single-read snapshotting and non-plain rejection across all codec and public-reader doors (`ops/foreignCall.ts`, `copyWalk.ts`, `artifactWire.ts`, `historySchema.ts`), held by `census:read-once-boundary` (Rule 35).
- **Existing seam-map rows:** no new *own copy* cells added; retroactive audits feed findings directly into the shared conformance tables (Rule 24 / Rule 44) and `packages/metakit/docs/seams.md`.

## Done when

- All five parts (a)–(e) have landed with tests, killed mutations, and zero unaddressed High/Medium findings.
- `census:transition-algebra` and `census:read-once-boundary` pass in `pnpm rules` (with planted-offence mutations) and `REVIEW_ONLY` drops accordingly.
- Every older high-risk reader in Part (d) has a recorded post-2026-12-21 cross-family / Codex review with 0 open Highs.
- **Reviewed:** Codex fix & soundness reviews of parts (a)–(c), fresh Codex design review (`Adopt`) of item 75 Round 3 and item 76, and cross-family reader reviews of part (d).
