# MetaKit: evaluation runs only what MetaKit made

**Status (2026-12-21).** Proposed as [row 305](./metakit/decisions/305.md). It is reviewed, and accepted as two builds. *2026-12-23:* build 1 is built (`8db2a2cb8`, `cccc9ac0b`); ["What is left of build 1"](#what-is-left-of-build-1) lists the rest. Build 2 is not built.

- [Gemini's review](./metakit/probes/design-review-made-descriptors-gemini-2026-12-21.md) of the first version said *rework*. Its nine findings are answered below, and a prototype was measured.
- [Codex's review](./metakit/probes/design-review-made-descriptors-codex-2026-12-21.md) of the second version said *revise*. Its findings are answered below. It declined to look for ways past the checks, so it says nothing about safety.
- Gemini reviewed the safety of the second version and said *adopt with changes*. Its eleven findings are answered below, and the three that belong to other work go there.

The design answers W12 item [75](./metakit/workstreams/W12/item-75.md) (a), a path's read forms required.

## Two builds

The second review showed that the design holds two changes that do not need each other. They are built one after the other.

| | Build 1: made parts | Build 2: how a path is read |
| --- | --- | --- |
| Sections | 1 to 4, 7 and 8 | 5 and 6 |
| Changes | operators, operations, folds, opaque nodes, policies and tables are made values that bring their own readers | places and paths part; `forms` becomes `read`; undeclared reads are refused |
| A path with no Schema | is read as today, by MetaKit's own reader, which evaluation still imports | is read only through `Path.untyped` |
| The wire | untouched | the same bytes, but for one form (section 6) |
| Waits for | the savings now being built in the same files | build 1, and the one resolver of section 5 |

Build 1 is safe without build 2: the reader of a path with no Schema is MetaKit's own function, called directly, and nothing a caller supplies is run by it.

Bytes over the ceiling on the prototype, Rolldown / esbuild (negative is under):

| Page | Before | Build 1 | Both |
| --- | --- | --- | --- |
| `judge` | 21,372 / 20,050 | 2,156 / 778 | −2,423 / −3,898 |
| `compare` | 14,502 / 14,659 | 3,682 / 3,459 | −956 / −1,252 |
| `load` | 13,075 / 13,483 | 8,167 / 8,457 | 4,345 / 4,581 |
| `counterLoaded` | 13,474 / 13,885 | 8,554 / 8,849 | 4,732 / 4,973 |
| `machine` | 12,265 / 10,871 | 7,542 / 5,960 | 3,701 / 1,992 |
| `step` | 9,059 / 8,065 | 4,326 / 3,154 | 486 / −814 |
| cold step, and its share (Brotli) | 2,924, 3,081 | 1,499, 1,656 | 560, 717 |

Build 1 gives a little over half of what `load` and `counterLoaded` gain. **Neither build, nor both, brings those two pages under.** They also need the savings found in how a loaded page checks its rows. The resolver is not on either page, so it takes nothing back from them.

## The problem

**A page pays for terms it does not have.** `evalNode` (`ops/eval.ts`) imports three readers whatever terms the page holds:

- *the foreign call* (`ops/foreignCall.ts`, `readerOptions.ts`): runs an operation defined with `Operation.define`;
- *the Schema-free read* (`logicalDomain.ts`): reads a value no Schema describes;
- *the caller's view* (`callerView.ts`, `ops/opaqueView.ts`): shows an `Expr.opaque` body its environment.

`judge` and `Expr.evaluate` also import the reader of a rewrite policy (`readerPolicy.ts`), needed only where a policy is given.

**Evaluation runs functions nobody checked.** A term carries functions. `Node.apply` calls `op.evaluate` off whatever descriptor the node holds, so a copy of a core operator with another `evaluate` answers for the real one. SQL and the prover translate an operator by its id, so they disagree with evaluation about one term. The same holds for a fold, a policy and an entry of an implementation table.

If each part of a term brought its own reader and nothing were checked, the second fault would spread to the new readers. So the two problems have one answer.

## The decision

**A term is made of parts MetaKit made. A part that needs a reader brings it. Evaluation runs a part's functions only if MetaKit made that part, and refuses any other by name.**

A caller's own code runs in two declared places: an opaque body, and an implementation given to `Operation.implement`. A check in a caller's Schema runs too, inside the guard compiled from it. A rewrite policy and a fact source are a caller's statements, and are taken only from the constructors that say so.

**What this does not promise.** It is about the parts of a term and the options of a reader.

- *A value in the environment is not a part.* Comparing or printing an object of a class the page wrote can run that class's methods, and awaiting an answer with a `then` method runs it. Only code already in the page can put such a value there: decoded data holds no function. Row 246 leaves that code out.
- *An instance inside a literal can change.* A `Date` that `Expr.specialize` takes from a state, or that a caller gives `Node.Lit`, is held as it is. Its key names it by identity and it has no fingerprint, so no remembered answer goes stale, but evaluation answers with that object.
- *A copy can lose the mark that says it was a term.* `structuredClone(Expr.lit(1))` is a plain record, and is read as a literal record. A cloned part is refused.

### 1. The parts

| Part | Made by | Functions it carries |
| --- | --- | --- |
| a core operator | its definition in `ops/` | `evaluate`, `refuses`, its rewrite rule |
| a custom operation's descriptor | `Operation.define`, `Operation.derived` | the compiled guards of its arguments and result |
| an implementation | `Operation.implement`, `Operation.derived` | `run`, `mismatch`, and **new** `call`, the foreign call |
| a table of implementations | `Operation.implementations`, `override`, `restrict` | none; it holds implementations |
| a fold | its definition | `evaluate`, `judge` |
| what an opaque node gives | the constants behind `Expr.opaque` and `Transition.opaque` | for a term, **new** `view`; for a stored state, none |
| the end of an untyped path (build 2) | the constant behind `Path.untyped` | **new** `read`, the Schema-free read |
| a rewrite policy | `RewritePolicy.trusted`, `RewritePolicy.verified` | its members, `diagnose` among them; its evidence is made too |
| a fact source | `Abstract.facts`, and **new** `Expr.factSource` for one a caller wrote | `decide`, `matchCase`, `constant`, `narrow`, `withSlice` |
| a source of `For` | `For.range`, `For.table`, `For.fields` | none; it says which limit was checked |
| a held field's rule | `Rec.make`, the write plan, the decoders | `hold` |

**The foreign call sits on the implementation, not on the operation.** The first version put it on the operation. The prototype showed that a page which only defines an operation then goes 9.3k over its ceiling. It is also the better boundary: an operation stays data and guards, and the only thing that can run is an entry of a table MetaKit made.

### 2. How a part is known to be made

One leaf module, `made.ts`, writes the kind of a thing on the thing itself, in a private class field. `made(kind, value)` writes it and freezes the thing, and `madeAs(value)` gives the kind or nothing. No entry of the package exports either, and the class stays in the module. Only code inside the class can read or write the field: no reflection shows it, and a copy, an heir, a structured clone and a proxy have none.

The first version kept a private map from an object to its kind. The proof is as strong, and it costs far more: making and recording a small node took 937 ns with the map and 157 to 207 ns with the field, and with the map the prover's checks ran 30 to 40% longer than before nodes were recorded. The field is written before the thing is frozen, since V8 has a flag, off today, by which a frozen object takes no new private field.

Rules for a constructor that calls `made`:

- It records an object it built itself from own data properties, never one the caller passed. A getter survives `Object.freeze`, so a caller's object could still run code.
- It freezes every level MetaKit owns: an operator's `properties`, a descriptor's `args`, `checkArgs`, each guard and `definition`, an implementation and its entry. `verified` copies its evidence.
- A `Map` cannot be frozen, so the table's list of entries leaves the table (`IMPLEMENTATIONS_META`) for a private map.

**Who asks.** The constructors of a node are its only makers (`nodeTree.ts`), and that is where the nodes below it, its operator, its fold and what an opaque node gives are asked about, so no node holds one made elsewhere. That reaches the readers which believe a name and run nothing: a law, a lowering, a proof, a printed form. The readers of `./build` take a node that may be a copy; each asks once, at its door, through the same function (`askNode`). Tables and policies are not part of a term, so a reader asks about them where it reads its options.

The first form of this walked a term when `wrap` took it, to freeze and to ask. It put about 2,100 bytes on every page, since each operator's page carried the walk. Nodes made of made nodes need none: each constructor freezes its own node, and what it holds was frozen before.

The question gives a type, `Authentic<T>`, and what runs a part's functions takes only that: `Node.applying`, `foreignEntry`, an entry's `call`, a policy's functions. So a new reader that forgets to ask does not compile. A node's own type carries the mark too, so a spread of a node is a type error. One limit: a law (`ops/laws.ts`) takes an operator as the node holds it, since the type of `Call.op` does not say that it was asked about.

The better form for the parts puts the type on them: `Call.op`, `Rows.fold` and `Rows.op` as `Authentic<…>`. A node written by hand around a spread operator is then an error on that line, and a law takes `Authentic<Op>`. A probe over the package gave 183 errors, and 65 once the constants of `ops/` said that they are made; most of those that are left pass an operator through a variable typed `Op`. It adds nothing to a page. It is a commit of its own, after this build.

Until then `test/made-parts.test.ts` holds that side: it hands each kind of unmade part to every function of `./build` that reads a node, and fails when a new one is not listed.

**Who may make.** Until build 1, `made.ts` was on the list of kernel modules, and `test/base-boundary.test.ts` lets a module outside that list use only what a published entry exports. So no module outside the kernel could take `made`. That could not say which kernel module makes which kind, and it left no place for the makers the kernel does not hold: `Operation.define`, `Operation.implement` and `Machine.each`. A second record outside the kernel would have been a second place for one idea.

`made.ts` is now a leaf below every module, as `platform.ts` is. Any module may ask (`madeAs`). `test/made-makers.test.ts` holds the rest:

- For each kind it names the modules that make it, read from the source by the import's binding, whatever name it is given. A module that takes `made` in a way the test cannot follow fails it: `import * as`, a re-export, an import when the code runs, a call whose kind is not written there, or passing `made` on.
- It names every function that makes a thing and that a caller can reach from a published entry, through an export or through an object one holds. The functions that record a part as it is handed to them (`coreOp`, `kernelFold`, `ownFold`, `implementationOf`) are not among them, since a caller who has one can forge. It finds them by walking from `made` to each function that uses it, in whatever module, and on to that one's users, up to the first a caller can reach.

What follows:

- A copy of a part, a cast, a value from `JSON.parse` and a proxy over a part are not in the map, and are refused.
- A part in the wrong place has the wrong kind, and is refused.
- A part from a second copy of the package is refused. The message says what to do: "… is not one this copy of MetaKit built; install one version of @doeixd/metakit and load every entry from one build". MetaKit becomes a peer dependency of our packages first, so that our own installs hold one copy.

### 3. Which marks may stay registered symbols

A mark is a symbol key on a value. `Symbol.for(name)` gives every copy of the package the same symbol, which is why several marks use it. It also gives it to data: Effect's JSON codec turns the text `Symbol(name)` back into `Symbol.for(name)`, as a key and as a value. The rule, agreed with row 304's lane:

1. A mark is registered only if code that does not import this copy must read it.
2. A registered mark that stays may only name a value in a refusal or a tool's output. It never decides how a value is read, which checks run or which function runs.
3. Where a function on the value is run, or a check is skipped because of it, `made.ts` must hold the value.

In short: **a mark is a claim, and what this copy made is proof.** It holds of every label a value can carry, not of registered symbols alone: Effect's own text keys (`~effect/Option`), which `effectValue.ts` answers for, and a `_tag`. `test/global-marks.test.ts` keeps the table of the registered marks. A new one fails it until it has a row that says why it decides nothing. A decoded value that carries each mark is given to every reader, and must read as it does with a symbol nobody knows, or be refused.

**Who can bring a wrong value.** *Data*: decoded from outside, it can carry a registered symbol but no function and no unregistered symbol. *Code in the page*: it can build any object. Rule 2 stops data. Rule 3 stops code, by accident or on purpose, at the cost of a lookup.

Five places run a function off a value that only a registered mark or nothing vouches for. Each needs a function on the value, so data reaches none of them.

| Place | Read at | Answer |
| --- | --- | --- |
| a held field's rule (`Rec.keyedHold`) | `writeHoldRun.ts:141`, called at `ops/rec.ts:98` | a made part |
| a held list's methods | `pathStore.ts:80`, `rowsOf` and the list operators | a made part (row 304's lane) |
| a fold (`Fold.built`), and `ownFold`, which `./build` exports | `nodeTree.ts:290`, `build.ts:85` | a made part; `ownFold` leaves `./build`, since `machineEachFold.ts` is its one caller outside tests |
| an implementation written by hand | `operationImplementations.ts:241` | `implementations` takes only made implementations, `requires` included |
| a set's `read` and `write` on a path node | `ops/partial.ts:512`, `path.ts:346` and `:401` | row 304's commit F deletes the field; until then it is copied only from a path MetaKit made |

The safety review found more registered marks that decide something. Each stops. The answers were settled later, and ["What is left of build 1"](#what-is-left-of-build-1) has them; two differ from the first ones below, for `Kit.readerSlot` and `Kit.isRef`:

| Mark | Decides today | Answer |
| --- | --- | --- |
| `For.range`, `For.table`, `For.fields` | which kind of source it is, and so which checks were made already | made values |
| `Kit.readerSlot` | which reader is run | a private map for each slot |
| `Kit.isRef` | whether a value is a reference | the private token references already carry |
| `Machine.states`, placed children | which function builds the machine | symbols of this copy |
| `Machine.lift` | which function `foldkit-bundle` calls | the same, if `foldkit-bundle` can read it within its page budget; the build measures it |

`Absent`, the mark that deletes a key, was a registered symbol that data could spell. It is fixed on its own.

### 4. A forged part has no key and no fingerprint

`Node.key` and the artifact codec see an operator's id and not its functions. A copy of an operator would share the real one's key, equality and hash, and would come back from an artifact as the real one. A fold already has the rule for this (#746), and it now covers every part: `Node.Call`, `Node.Path`, `Node.Opaque` and `Node.Rows` (its fold and its operation) refuse a part MetaKit did not make where the node is built, `Node.key` throws on one, a held field's rule included, and the artifact and history codecs refuse it as an unsupported node. Readers check again, since a cast can go round a constructor.

`Conformance.checkOpSoundness` is given an operator with another's `evaluate` by one test (`conformance.test.ts:26`). Once every reader refuses it in the same words, the check would find agreement and pass. So it refuses an operator MetaKit did not make, by name, and the test keeps its purpose by checking a candidate through an argument of its own, as `propertyChecks.ts` does for claims.

### 5. A path names a place, or reads one

Today `Path.of<State>()` and `Path.make(segments)` take no Schema, and can still be read. The read then guesses: it opens anything shaped like an `Option`. That guess has cost us #927 and row 303. The prototype showed its price too: put on `Path.of`, the Schema-free read takes the `path` page 8.3k over; on `Path.make`, it costs the `machine` page 3.9k. Most uses only name a place.

So there are two types:

| | Built with | Can be read |
| --- | --- | --- |
| `Path.Path<Env, A>`, a term | `Path.forSchema` (`Path.from`), `Path.forEnv`, `Path.make(segments, ast)`, `Path.untyped<Env>()` | yes |
| `Path.Place<Env, A>`, a name | `Path.of<Env>()`, `Path.place(segments)` | no |

A path is accepted wherever a place is: `Transition.lift`, `Machine.lift`, `rowPrefix`, the graph's `modelPath` and `rowPath`, `Path.format`. A place is not accepted where a term is read. The error is on that argument and names the fix (probed with the package's own operators):

```
Num.add(Path.of<State>().n, 1)
        ~~~~~~~~~~~~~~~~~~ Type 'Place<State, number>' is not assignable to type 'Path<State, number>'.
          … Type '{ readonly 'only names a place: to read it, build it with Path.forSchema(schema),
          or with Path.untyped() where no Schema describes it': never }' is missing …
```

`Opt.isSome` and `Opt.isNone` take any value, so a place slips through them as a literal. Their parameter is narrowed so that it does not; probed, with a union of paths still inferred. A place that gets past the types is refused by name where the term is built.

**The common cases stay as short:**

| Case | Before | After |
| --- | --- | --- |
| a machine's transition | `apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))]` | the same: these paths come from Schemas |
| a rule over a Struct | `Ord.gt(Path.from(Account).balance, 0)` | the same |
| a quick term over a plain type | `Num.add(Path.of<State>().n, 1)` | `Num.add(Path.untyped<State>().n, 1)` |
| lifting a transition | `Transition.lift(Path.of<App>().account, Withdraw)` | the same: `lift` needs the place, and reads through the child's own Schema |
| placing a machine (designed, not built) | `Machine.place(Counter)` | the same: `state` is built from `Counter`'s Schema |

**What the callers become.** `Path.of` is on 59 lines of MetaKit's tests, 5 of its source and 1 of `foldkit-remote-drizzle`. No example, README, guide or skill page uses it. Of the 59:

| Lines | What they do | Become |
| --- | --- | --- |
| 17 | name a place: 15 lift, 2 give `rowPrefix` | unchanged |
| 2 | annotate the result in a type test | the type becomes `Path.Place` |
| 7 | comments and test titles | reworded where they are no longer true |
| 33 | build a term with no Schema, each to test that case | `Path.untyped` |

Of the six source lines, five name SQL's row and are unchanged; the sixth is a comment. `Path.make` with no Schema is used by the graph, `foldkit-surface`, `foldkit-remote` and `packages/successor` to name places (`Path.place`), and by about 20 test lines to read (`Path.untyped`).

**A property the Schema does not declare** is refused where it is read, and still names a place. No Schema below a described place is a case a caller asks for by composing: `Path.compose($.meta, Path.untyped<Meta>().colour)`. The words: `"row.colour" is not declared by the Schema this path was made from; declare it, or read it with Path.untyped`.

**First, one answer to what a Schema declares at a place.** Today each reader works it out for itself: given a Schema and a name, which Schema is there? About 40 modules of `src` look a field up by name on a Schema. The accessor (`pathSchema.ts`), the artifact decoder (`artifactKinds.ts`), `parsedReads.ts`, `fnSubstitute.ts`, `footprint.ts`, `sqlLowering.ts`, the redaction walkers and the prover's row readers are among them, and they disagree. For a key of a record the decoder finds nothing where the accessor of this design finds the value's Schema, so a path built here would not decode against its own Schema. For a list with elements after its variable part, `parsedReads.ts` takes every type a position can hold and the decoder takes the first.

So there is one resolver, and each of them reads it. Given a Schema and a segment it answers one of three things:

- **Described:** the type stored there, how the position is read (its form), and whether the place can be missing. *Can be missing* is carried down: below a list's position, a record's key or a variant's field, every place can be missing, however required its own Schema makes it. It is kept apart from the place's own type, which is what a write takes.
- **Undeclared:** the Schema declares no such place.
- **Not described, by name:** a layout the resolver does not model. A list with elements after its variable part and a record whose keys are a template or a checked string are these. A read of one is refused and says which layout it is. It is never guessed.

The cost is visible already: several readers take only a record's first key signature, so a journal refuses a state its Schema admits when a redacted signature is written second ([#939](https://github.com/doeixd/foldkit-plus/issues/939)).

The modules a search for these look-ups finds. The list is where the resolver's work starts: each was found by its text and has not been read for the question it asks.

- *Paths and terms:* `pathSchema.ts`, `fnSubstitute.ts`, `parsedReads.ts`, `footprint.ts`, `footprintRoot.ts`, `ops/recSchema.ts`, `schemaAdmits.ts`, `unionDiscriminant.ts`, `keyedRegion.ts`
- *Decoders:* `artifactKinds.ts`, `artifactDecode.ts`
- *Writes and checks:* `variantWrite.ts` (first signature only), `writeHoldsShape.ts`, `transitionWrites.ts`, `transitionCommutesSchema.ts`, `transitionCommutesReasons.ts`, `wholeCheckPath.ts`
- *Machines:* `machineMake.ts`, `machineEachInput.ts`, `machineEachSubstitute.ts`
- *Redaction and history:* `redactedFlow.ts`, `guardExplainRedact.ts`, and, first signature only, `historyEscape.ts`, `historyFlow.ts`, `historyWitness.ts`, `journalRedactNormalize.ts`
- *SQL:* `sqlLowering.ts`, `sqlStatements.ts`, `sqlCheckExact.ts`, `sqlKeyed.ts`, `sqlTemplateSlots.ts`
- *Checker and prover:* `abstract/fitsTypes.ts`, `abstract/unordered.ts`, `prove/shape.ts`, `prove/lowerRows.ts`, `prove/patchRows.ts`
- *Others:* `graph/projection.ts`, `migrationAst.ts`, `conformanceEnumerate.ts` (first signature only)

This is a new row of the seam map, "what a Schema declares at a place", with the resolver as its kernel. It lands before build 2 as a change of its own, and each module found by the search moves onto it or is listed with the narrower question it asks. A generated test holds the agreement: for each layout, a path is built by the accessor, encoded, decoded against the same Schema and read, at the root and inside a fold, in an artifact and in a history.

**Then the declared places that look undeclared are described.** A probe of HEAD: these reads are allowed by the types and declared by the Schema, and still carry no Schema, so the refusal would take them too.

| Read | On HEAD | Must become |
| --- | --- | --- |
| a record's key, `$.prices.apple` | no Schema | the record's value Schema, optional |
| a list's position, `$.rows[0].id` | no Schema | the element's Schema, optional |
| a key of a struct with a rest | no Schema | the rest's value Schema, optional |
| a field only some variants declare | no Schema | that field's Schema, or the union of the variants' Schemas for it, optional |
| below `Schema.Unknown` or `Schema.Any`; an undeclared name; a list's `length` | no Schema | refused by name |

**The rule for the first four.** Each is read as an optional field of the type it declares, so it reads as null when it is not there: no such key, a position past the end, or a value that is another variant. Only the read is optional. A write takes the place's own type, so writing null there is refused and never deletes the key, and a field of one variant is still refused where the value holds another (`variantWrite.ts`). An `Option` in one variant reads null both when it is none and when the value is another variant, as every form of absence does (`docs/semantics.md`, "No value").

`PathSchema.field` answers all four from the resolver, in place of the two functions that read a struct's fields and a union's shared ones. It stays with `Path.forSchema`: a page whose paths come from `Path.make` holds none of it. A field every variant declares with a different Schema, which has none today unless each is a literal, becomes the union of them; a write there is still checked against the variant held. A field name of the path's own (`pipe`, `toString`) and the check for an index by an expression (#727) ask for a field declared by name, or a record would answer to any.

Tried on a copy of the source with a record of integers, a record of `Option`s, a list, a union and a struct with a rest, each with the place there and not there:

| Reader | Before and after |
| --- | --- |
| evaluation | the same |
| the judge | the same, but for one better answer: whether `$.rows[0]` is null was unknown for a list that has it, and is now decided |
| a step's write | the same, refusals and their words included |
| the prover | the same: it does not prove such a place is there |
| SQL | more is translated. A comparison with a record's key, a variant's field or a list's position was refused for want of a Schema, and now lowers with the declared type, null where it is absent |

**The SQL was run** in SQLite and in Postgres (PGlite) against evaluation: 13 comparisons and presence tests over six places, on rows with the place there, not there, null and in another variant, and under `not`, `and` and `or`. Of 156 cases, 156 were translated and compared, none was refused, and all agreed. A key holding `Int | String` was tried first and is refused for 11 of the 13 terms, as such a column is today. The build brings that test, in which a refusal fails, puts the four kinds in the fixtures the agreement check draws from, and holds the judge's new answer to evaluation.

**Below a missing place** the prototype marks only the place itself. Four readers were still right for a field of a list's row, of a record's entry and of a variant, there and missing: evaluation, the judge (which answers that it does not know, for an empty list), `Rec.with` on a path and on a composed one, and the prover, which found the missing case as its counterexample. They are right because each walks again from the root. The resolver carries the fact so that a reader handed only the end is right too.

**What "optional" does not decide.** It is what a read of a *complete* value gives. It says nothing about these, and each keeps its own answer:

- *A value known in part:* a place not known yet is unknown, and not null (`ops/partial.ts`).
- *Writing:* a write takes the place's own type and its own write plan. Deleting a record's key is allowed, and writing null there is another act (`historyFlow.ts`).
- *Which variant is held:* a null from a variant's field does not say the value is another variant.
- *Where SQL keeps it:* a declared place need not have a column. A layout the lowering does not support is still refused by name.

### 6. How a path says it is read

`PathNode.forms` is optional today, and leaving it out means "read with no Schema". One required field replaces it:

```ts
type DeclaredRead = 'option' | 'value' | 'exact'
type HeldRead = DeclaredRead | 'storage'
type ReadEnd =
  | { _tag: 'Form'; form: DeclaredRead }     // F of row 304 replaces this by the Schema's read plan
  | { _tag: 'Untyped'; read: SchemaFreeRead } // a made part
  | { _tag: 'Place' }                         // named, never read
interface PathNode { …; readonly read: { readonly way: ReadonlyArray<HeldRead>; readonly end: ReadEnd } }
```

- `way` has one form for each position before the end. `'storage'` there needs no reader: a step through it opens an `Option` or a set by its shape, as now.
- `Place` is a variant and not a missing reader, because checkers use such nodes. Evaluation refuses one by name. The prover, the abstract interpreter and SQL build about 60 paths with no Schema (`ast: Option.none()`) as names in goals and keys. Those that are evaluated (`aggregatesRun.ts:61`, `foldChecks.ts:72`, `keptFolds.ts:81` and others) must say `Untyped` or carry a Schema. The build sorts all of them, and `Node.Path` does not compile without the field.
- `Schema.Unknown` stays a declared form. It refuses an Effect `Option`, where an untyped read opens one, so the two cannot be one plan. A plan that needs a deep walk brings it as a made part, as `Untyped` does.
- 109 calls build a `Node.Path` in `src`, and 23 lines in `foldkit-entity`, `foldkit-guard`, `foldkit-remote` and `foldkit-remote-drizzle` build a path or an opaque node.

**On the wire** a path is written as:

| `read` | `forms` on the wire |
| --- | --- |
| a `Form` end | `[...way, form]` |
| an `Untyped` end, every step `'storage'` | left out |
| an `Untyped` end below a described place | `[...way, 'storage']` |
| a `Place` end | not encodable: refused by name |

The wire carries two facts that must agree: the Schema interface the reader claims (`read`), and the forms. Reading them back:

| `read` | `forms` | Today | After |
| --- | --- | --- | --- |
| an interface | ending in a declared form | checked against the receiver's Schema | the same |
| null | left out | needs `allowUntypedReads` where the receiver has a Schema | `Untyped`, and always needs it |
| null | `'storage'` for every position | kept as written | the same read; **encoded again, `forms` is left out** |
| null | declared forms, then `'storage'` | refused, even with `allowUntypedReads` | `Untyped` below a described place: needs the option, and every form before the end must be the receiver's |
| null | ending in a declared form | refused where the receiver has no Schema there | refused |

The third line is the one input whose bytes are not kept. `Path` never writes it. So a hash is always checked on the bytes received and never on a second encoding, and the build tests that on artifacts, bundles and histories written by HEAD.

**`Interpreter.load` refuses an untyped path by name** and holds no Schema-free read. It has no option for it: a page that must read what no Schema describes decodes an artifact instead, and the refusal says so with the path.

**One answer changes.** A read that goes on past what the Schema declares keeps the declared forms of its way today, and its end is then treated as declared too. A class instance comes through as stored, where a path with no Schema refuses it. After this, such a read is refused by name or, through `Path.untyped`, reads as every untyped path does.

The compiled reader (`compileNode.ts:700`) lowers `'storage'` by opening an `Option` and does not check the rest of the value. It refuses an `Untyped` end by name, as SQL does.

### 7. A table of implementations is a made value

Today the evaluator copies `foreign` before it starts, so that nothing can change it during an evaluation. The copy moves to where the table is made, which reads each entry once and freezes the result. Evaluation then copies nothing.

Three ordinary operations make a table, and each takes and gives made ones:

```ts
Operation.implementations('shop', Operation.implement(Price, sku => prices.get(sku) ?? 0), taxTable)
Operation.override(base, changes)      // an entry of `changes` wins
Operation.restrict(table, [Price])     // only these operations
```

`implementations` accepts tables beside implementations. An implementation in the list itself wins over one that a table or a derived operation brings with it. Two in the list for one operation are refused, and so are two different ones brought for it; the same one brought twice is one. That is today's rule for derived operations, now said of tables too. `restrict` and `override` work on the entries a table ends up with, so an entry taken out does not come back, and a derived operation that needs it is refused by name where it is called.

These are enough for every place in the source that builds a table by hand today, with no exception for any of them:

| Caller | Today | Becomes |
| --- | --- | --- |
| `Interpreter.withAllowlist` and `rebind` (`interpreterBackend.ts`, `interpreterLayers.ts`) | copy the allowed entries | `restrict`, by the names every layer allows |
| a step's own `foreign` over an interpreter's | spreads both, then filters | `override`, then `restrict` |
| `attestClaims` | copies the table so that a sample cannot change it | the table as given |
| `abstract/replay.ts:430`, `abstract/state.ts:113`, `interpreterBackend.ts:170`, `ops/folds.ts:98` and `:112`, `ops/partialRows.ts:218` | `{}` where none is given | the one empty table |
| `foldkit-entity`'s `foreignOf` | a record of `run` functions | keeps the operation `Operation.define` gave it, and calls `implement` and `implementations`; the refusal of a NUL, the null truth value and the checked output stay in its `run` |

Making a table costs 0.9 µs for one operation and 3.4 µs for ten on HEAD, before the freezing moves there. `foldkit-entity` makes one for each evaluation, and some of its callers make the reading in the same call, so keeping a table by its reading does not help them. The build measures it, and keeps a table by its reading and its operators where both last.

A table is a frozen object with no prototype, whose entries MetaKit built. `restrict` takes made operations and keeps an entry only where it implements that very operation, so another one under the same name and version is dropped. `implement` takes only a made operation. **A table or a policy MetaKit did not make is refused by name wherever an option is read.** Today some readers take it for an empty table and go on.

**An implementation can no longer be replaced between two evaluations** by assigning to the table. Make another table. A rewrite policy follows the same rule, and the readers stop copying it.

### 8. Who reads these parts

| Reader | What changes |
| --- | --- |
| `evalNode`, `evaluateWith`, `Expr.evaluate` | ask `madeAs`, then call the part's own reader; import none of the readers above |
| `judge`, `residualize`, `residualJudge`, `leftover`, `partialRows` | the same, through one small module that reads the two options as own properties and checks their kinds |
| the prepared interpreter, the `reduce` fold, kept folds, the checker's replay, claim attestation | run an implementation's `call` |
| the decoders (artifact, history, bundle, `load`) | resolve every name to a made part. No outside value reaches a function: a decoder that finds one refuses |
| the compiled reader, SQL, the prover | never run an operator's functions; ask `madeAs` once, where they take the term |
| printing, `Node.key`, hashes, equality | see the tag; refuse an unmade part (section 4) |

`ops/opaqueView.ts` becomes a `value` in `valuesAndReaders.ts`: it is handed the reader that walks a body, once it stops importing `ops/eval.ts`. `callerView.ts` becomes `shared`: it interprets no term, and `guardExplain.ts` uses it too.

**What a transform does to a part.** Lifting, composing, substituting, residualizing, specialising, rerooting, narrowing by a `Match` and the history's snapshot all build new nodes. The nodes are new and the parts are not: an operator, a fold, an opaque node's `gives` and a path's untyped end are carried by identity, never copied, spread or rebuilt, so the record still holds them. A node is built only through the `Node` constructors, which ask `madeAs`, so a transform that did copy a part fails on the line that did it. A path's `read` is a new object at each join. Only the helpers beside `formsJoined` build one.

**The join is of positions, not of paths.** Two paths joined share one position: the outer's end is the inner's start. The outer says how that position is read, unless it has no Schema for it. The inner's own end counts only when the inner has a segment. With an empty inner path the shared position is the end, and it keeps the outer's form: a rule on what an `Option` holds would otherwise be handed the `Option`. The test joins every pair of ends, with each side empty and both.

The helpers gain one for dropping the first position, which three places do by hand today (`machineEachRewrite.ts`, `relationScope.ts`, `prove/patchRows.ts`). A table changes only through the three operations of section 7. The composition table's test runs each transform over a term with every kind of part.

**Code that builds a path by hand** moves onto those helpers, or it loses a part. In build 2:

- `fnSubstitute.ts` finds a field only in one struct and drops the path's root, which SQL reads. It uses the resolver and keeps the root.
- `transitionLift.ts` inserts the outer place and drops the root. Its opaque part reads the child's state through a path with no Schema, which will only name a place; it gets a projection of its own.
- `exprMatch.ts` appends the tag's form by hand, and `Path.reroot` narrows a path. Each becomes one helper. `sqlCheckExact.ts` builds a path again from its last Schema, and may only add evidence.
- `policyMake.ts` keeps the root when it renames a path, and must go on doing so.

In build 1, `historyBudget.ts` takes an opaque node's `gives` only as one of two words, and must carry the made part.

The compiled reader (`compileNode.ts:684`) works out for itself which positions are `Option`s and prefers that to the form the path carries. In build 2 it reads the form, and refuses a path whose Schema says otherwise.

*Seams* (rule 47). **What a Schema declares at a place:** the resolver of section 5, a new row. **How a value is read:** the kernel stays `heldRead.ts` and `logicalDomain.ts`, and a reader reaches the second through the path. **What a call answers:** `applyForeign`, reached through the implementation. **Refusal of an unmade part:** one function, `unmadePart`, beside `madeAs`. A generated test holds them: a wrong part of each kind, put to every reader in `reader-agreement.test.ts`, is refused by each in one form.

## What is left of build 1

Accepted 2026-12-23, not built. Some registered marks still decide something ([#958](https://github.com/doeixd/foldkit-plus/issues/958)), and one hidden symbol holds a fact whose loss takes a refusal away ([#957](https://github.com/doeixd/foldkit-plus/issues/957)). Each forgery below was run at `5ce9dc081`, but for the ones marked *read*. "By data" is JSON decoded with a Schema; "by hand" is an object written in code.

| Mark | Who reads it | What a forged one does today | What replaces it |
| --- | --- | --- | --- |
| `For.range` | `resolveSource` (`ops/forSource.ts`), for every function of `For` | by data: `0.5..3` is taken; `1..200000` calls the body 200,000 times before it is refused; an `end` of `Infinity` (`1e999` in JSON) never ends (*read*) | kind `source` |
| `For.fields` | the same | by data: the body is given the data's names and values | `source` |
| `For.table` | the same | by data: accepted. One `For.table` made reads its list late, so a value pushed afterwards is counted | `source`, and the list is copied when it is made |
| `Kit.isRef` | `Equal`, `has`, `resolve`, `lookup`, `toolingDefinitions.ts`, `toolingCliFs.ts`, `valueJson.ts` | by data: `true`. By hand: an heir of a ref with another `def` equals it both ways, and a table written by hand answers `lookup` | kinds `ref` and `ref-table` |
| a carried reader | `hasReader`, `findReader`, `readerOf` | by data: `hasReader` is `true` for a string. By hand: `readerOf` returns the caller's function | kind `carried`: the slot's symbol holds a recorded holder |
| `Machine.states` | `Machine.make` | by hand: its function is called and its answer returned | kind `states` |
| `Machine.places` | `compose`, `attach`, `each`, `mutantsOfMachine` | a spread of a lifted machine loses it, and `compose` then accepts two writers of one part | kind `machine`; the placements stand in the record or beside it |
| `Machine.lift` | `foldkit-bundle` (`placed.ts`) | its function is called (*read*) | a public `Machine.isMachine`, asked first |
| `eachGuard`, `eachPatch`, `eachRow` | the evaluator, `compileRows.ts`, `transitionWrites.ts` | nothing: they are read off a fold, which is recorded (*read*) | only their row in `global-marks.test.ts`, with a test |

Three commits, in this order, after `foldkit-ssr` and `foldkit-surface` ask about their options once:

1. **`source`, `ref`, `ref-table`.** The command line reads refs from the user's own module, so a test runs it over the packed package.
2. **`carried`, with `Kit.carry`.** A carried term, path, transition or source is recorded again as what it was. What is known by its identity (`ref`, `op`, `binder`, `relation`) is refused by name. One function of `made.ts` gives a copy the kind of its original, and only `carry` may call it, which `made-makers.test.ts` holds.
3. **`states`, `machine`.** Recording is the last step of each maker, since `made` freezes and `compose` and `attach` add to a machine after it is built.

*Why a slot keeps its id.* Whoever knows a slot's id can call `Kit.carry` with it, so the record of the holder does not say who carried the reader. It says that `carry` did, and data cannot say that.

*Why the other readers of a machine ask nothing.* They read its arms, and each arm is recorded and carries its own Schema. `dispatch` of a machine written by hand with `Schema.Unknown` still refuses a state the arm's Schema refuses (run); the other readers are *read*.

*Pages,* estimated and not measured: `./kit` 200 to 350 bytes more, `./for` 60 to 150, `./machine` 100 to 200. Each commit gives its measured figures.

## What it saves

Both builds together, measured on a prototype for bytes only; no test was run on it. "Two builds" above has the first alone. Bytes over the ceiling, Rolldown / esbuild; negative is under.

| Page | Before | Prototype |
| --- | --- | --- |
| `compare` | 14,502 / 14,659 | −956 / −1,252 |
| `judge` | 21,372 / 20,050 | −2,362 / −4,019 |
| `stepAlone` | 7,866 / 7,772 | −1,145 / −1,454 |
| `step` | 9,059 / 8,065 | 335 / −933 |
| `counter` | 9,079 / 8,078 | 346 / −929 |
| `cart` | 9,002 / 10,594 | 245 / 1,537 |
| `keyedStep` | 10,461 / 11,750 | 1,695 / 2,701 |
| `machine` | 12,265 / 10,871 | 3,548 / 1,873 |
| `load` | 13,075 / 13,483 | 4,345 / 4,581 |
| cold step | 2,924 | 588 |
| `path` | −273 / −310 | −199 / −235 |
| `operation` | −4,992 / −3,689 | −4,894 / −3,583 |

These count a small unrelated helper in `ops/eval.ts`, about 100 a page. They count the described places of section 5, which made `step`, `counter` and `cart` about 150 smaller. They do not count the freezing of section 2 or the checks of section 4 where a node is built. So the design does not bring `step` and `counter` fully under by itself, and the build measures again.

**What it costs at run time.** One lookup for each call, fold, opaque node and untyped read that evaluation meets. It is held to item 66's step-time gates. If it shows, a term is checked once where it is first taken, and remembered.

## Not chosen

- **An option passed at the call** (`evaluate(term, env, { foreignCalls })`). A caller can forget it, each reader needs its own, and two calls can disagree about one term.
- **Marking the reader function and not the part.** A copied part holding a real reader would pass, with false guards and a false null rule.
- **A brand in the type only.** A cast removes it, and row 298 forbids relying on one.
- **Copying the table at the first call that needs it.** The caller's code may run before that.
- **Leaving core operators as they are.** The check would guard the new door and leave the old one open.
- **The Schema-free read on every path with no Schema.** It is what the first version said. Pages that only name places pay for it, and a guess is made where nobody asked for one.

## Breaks

Build 1:

- `foreign`, `rewritePolicy` and `facts` take only values MetaKit made, and refuse any other by name. `Expr.factSource` is new. `Operation.override` and `Operation.restrict` are new.
- `Node.Opaque`'s `gives` is a value and not a string.
- `ownFold` leaves `@doeixd/metakit/build`.
- A term from another copy of the package is refused.

Build 2:

- `Path.of` and a path from bare segments name places and are not terms. `Path.untyped` and `Path.place` are new; `Path.make` requires a Schema.
- A property the Schema does not declare is refused when read, and so is a layout the resolver does not describe.
- `Interpreter.load` refuses a path with no Schema.
- `Node.Path` requires `read`.
- `structuredClone` of an untyped path throws. A path with a Schema already does, since a Schema holds functions.

Each build is large and mostly mechanical, and is one commit for every reader (row 302).

### What build 1 takes off the pages

The budget test finds these modules on uses that have no custom operation and no opaque body, and no list names them. Build 1 deletes two of them:

- `readerOptions`: from every use that evaluates (`compare`, `step`, `counter`, `cart`, `stepAlone`, `load`, `counterLoaded`, `machine`, `keyedStep`, `judge`).
- `readerPolicy`: from `judge`.

`optionReads.ts` and `implementationTable.ts` take their place; which uses keep those is not measured.

The other five are not shown to go. In build 1's prototype of 21 December, bundled with Rolldown, `callerView`, `ops/opaqueView` and `stateCopyBuiltins` stay on `compare` and `judge`, and `ops/arity` on `judge`. `rebuiltAround` came to these pages after the prototype: only `callerView` imports it there, so it stays while `callerView` does. "Done when" below asks that no such page holds these readers, so build 1 needs another cut for them.

`logicalDomain` stays until build 2.

## Done when

- A wrong part of each kind, a right part in the wrong place, a part from a second copy and a part changed after it was made are each refused in one form by every reader, or cannot be made.
- One test for each decoder: no decoded value carries a function to evaluation, and a registered symbol in it decides nothing.
- Type tests: a place is refused by each operator family, `Opt.isSome` included, on its argument; the message names `Path.untyped` and `Path.forSchema`.
- Tests written on HEAD first: each read of section 5's second table; a table changed by an opaque body and by an implementation during an evaluation; a class instance read past a declared place.
- No page of the budget test that lacks a custom operation, an opaque body or an untyped path holds their readers, and the module lists say so.
- The wire, `Node.key` and every hash of a term MetaKit made are unchanged, held by their golden files.
- Build 2: every pair of joined ends, each side empty; a record's key and a field below a list's position through encode and decode; the unsupported layouts refused by name; hashes of artifacts, bundles and histories frozen from HEAD.
- Build 1: each row of the safety review's table that says *accepted* has a test that fails without it.
- Build 1: a range `For.range` did not make is refused before the body runs. Today the count of nodes refuses a long one only afterwards: 2.6 seconds for 800,000 positions, on the machine this was written on.
- Mutations: `madeAs` always gives the kind asked for; the kind not compared; a part not frozen; a table not frozen; a `Place` end read; `load` accepting an untyped path; `Node.key` of an unmade operator.

## The first review's findings

Each was checked by reading the code at `51338fe5d`. The review's own probes were not run again.

| | Finding | Checked | Answer |
| --- | --- | --- | --- |
| 1 | Five places still run a function nobody checked | true, all five | section 3 |
| 2 | The savings do not hold | true: the first estimates were sums of module sizes | sections 1 and 5, measured above |
| 3 | Freezing is shallow; the map's methods are not captured | the shallow freezing is true; `made.ts` now takes captured methods | section 2 |
| 4 | A copied operator keeps the real one's key and hash | true for `Node.key` and the artifact codec | section 4 |
| 5 | Made tables break five callers in the source | true | section 7 |
| 6 | Readers and builders of `forms` were missed; the compiled reader would differ | true; 109 builders in `src` | section 6 |
| 7 | `checkOpSoundness` would pass a swapped operator | true by reading | section 4 |
| 8 | `callerView.ts` is `shared`, and `ops/opaqueView.ts` is the `value` | true | section 8 |
| 9 | The sentence about `structuredClone` was wrong | taken from the review's probe | "Breaks" |

Its answers to the open questions are taken: an untyped read and `Schema.Unknown` stay apart (section 6), and a wrong part is refused both where a term is built and where it is read (section 4).

## The second review's findings

Codex read the code at `1f5c1d753` and ran nothing. Each finding was then checked against the code, and the fourth by a probe.

| | Finding | Checked | Answer |
| --- | --- | --- | --- |
| 1 | The decoder resolves a path by its own rules, and would refuse a declared record key | true | one resolver, section 5 |
| 2 | Keeping the inner path's end is wrong when the inner path is empty | true of this note; today's join is right | the join, section 8 |
| 3 | `read` and `forms` are two facts, and one input's bytes are not kept | true | the table in section 6 |
| 4 | That a place may be missing stops one step too early | true of the prototype; the four readers probed still answered right | carried down, section 5 |
| 5 | Lists with elements after the variable part, and records with template keys, are misdescribed | true | not described, refused by name, section 5 |
| 6 | Code that builds paths by hand loses the root or a part | true | the list in section 8 |
| 7 | "Optional" is only what is read of a complete value | true | the four limits in section 5 |
| 8 | More places start from an empty table, and nested tables need a rule | true | section 7 |

It would keep `Place` as a public type and `Interpreter.load` strict.

**It did not review safety.** Asked whether a function MetaKit did not make can still run, or a registered symbol in data can decide something, it declined to look. The question was not put to it again in other words.

## The safety review's findings

Gemini reviewed the second version for ways to run a function MetaKit did not make, and for marks in data that decide something. It said which findings it ran and which it read. "Checked" is my own check against the code at `11a45c9c4`.

| | Finding | Checked | Answer |
| --- | --- | --- | --- |
| 1 | Effect's string type marks are plain keys that data can hold | not by this lane | row 304 |
| 2 | An artifact can claim a looser form than the receiver's Schema gives | not by this lane | the decoders' lane, now |
| 3 | More registered marks decide something | true; `For.range` run, the rest read | the table in section 3; the marks of held lists are row 304's |
| 4 | A value's own equality function is run | not by this lane | row 304 |
| 5 | `facts` takes any object with functions | true | a made part. A caller's own source stays possible, through a constructor that names it |
| 6 | Methods of a caller's own classes, and `then`, are run | true by reading | refused: only page code can bring them. The claim now says so ("What this does not promise") |
| 7 | Prototypes are not frozen | true | accepted: frozen where they are made |
| | `wrap` takes a node that can be changed | true, and a literal keeps the caller's own list (run) | accepted: both are fixed when a term is made, as a fix of its own before build 1 |
| | `Path.compose`, `reroot`, `get` and `set` take a term or any object for a path | true | accepted: each asks for a path, and `Transition.lift` and `Machine.lift` too |
| | `Rows.op`, the table a derived operation is given, and a policy's evidence are not checked | true | accepted, sections 1, 4 and 7 |
| 8 | `override` alone would pass over an allowlist | true, and section 7 already restricts after it | kept, with a test |
| | `restrict` by name keeps another operation of that name; an unmade table is taken for an empty one | true | accepted, section 7 |
| | A table's entries should sit in a private map | | refused: the table is made and frozen, so its own entries are as safe |
| 9 | Lifting over a place builds a guard that cannot be read | true of build 2 | build 2: the guard reads through the child's Schema. The history's checks of parts are build 1 |
| 10 | A second copy and a cloned value are half accepted | read | build 1: paths, operations, `Machine.states` and `For` sources are refused by name, and `judge`, `residualize` and `specialize` refuse as evaluation does. Nodes that are only data are accepted, as said above |
| | The Vite plugin may load a second copy of MetaKit | not checked | build 1 tests that it loads one |
| 11 | `Node.key` reads a held field's rule off any object | true | accepted, section 4 |

## Open questions

1. Should a node that only names a place be a variant of a read, as proposed, or a type of its own that evaluation cannot be given? Codex prefers the second inside the package. Build 2 decides it.
