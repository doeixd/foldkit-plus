# Design review of the target contract (W6 step 3)

**Date:** 2026-12-14. **Plan:** W6 step 3's design review ("where the three readers disagreed and one shape was chosen"), and §9.1 item 6. **Under review:** [`packages/metakit/docs/targets.md`](../../../../packages/metakit/docs/targets.md) as committed in `4645d4a33` (read at `10dc81c87`), its five choices marked "a design choice for review" and its 17 findings against rule 23. **Source read at:** `10dc81c87` (the page's commit) and `8d052f728` (HEAD when this review began). The reviewer did not write the page.

## The problem

MetaKit translates one definition (a rule, a state change) into three other languages: plain JavaScript that runs on a page, SQL that runs in a database, and terms for Z3, a solver that searches for an input that breaks a rule. Each translation is called a **lowering**, each language a **target**, and each piece of code that interprets or translates a definition a **reader**. A fourth target is next: W6 step 2 builds a host for Reffect, a Rust runtime in another process.

The three readers were built one at a time, and each made its own choices about the same five things: how it says "I cannot translate this part", where text is produced, how it covers every operator, how a stored result knows which version made it, and (for the new host) how many calls cross the process boundary. The page under review describes what the three do and recommends one shape for each. This review checks the page against the source, decides the five choices, and sorts the 17 places where a reader reaches into another module's private parts.

The short answer: the page is accurate, and its five recommendations are right but stop short. They are five faces of one missing value. MetaKit already has a `Target` value (`passes/target.ts`) with a name, a pipeline per job, output steps and a list of runtime modules, but two of the three targets' public doors do not run it, and nothing about it says which version made an output. Make `Target` the one thing every door runs and every stored output is keyed by, and four of the five choices follow; the fifth (operator tables) is the shape of the rows the target's translation step assembles.

## Terms used below

- A **pass** is one named, versioned step of a translation, a value made by `Pass.sync` or `Pass.effect` (`passes/pass.ts:100-118`). A **pipeline** is a list of passes run in order (`passes/pipeline.ts`); `Pipeline.identity` writes each pass's `id@version` in order (`passes/pipeline.ts:141-143`).
- The **front** is the rewrites every target runs first (today one: a literal `-0` becomes `0`, `undefined` becomes `null`; `passes/normalize.ts:14-23`).
- A **capability** is one job a target can do (`lowerExpr`, `lowerStep`, `checkSchema`, `prove`), each a pipeline. An **ending** is a pass that turns the target's syntax tree into output, such as JavaScript source text (`passes/target.ts:22-46`).
- A **refusal** here is `LowerUnsupportedError` (`passes/error.ts`), the typed error a target returns for a part of a definition it cannot translate. It is not `Transition.Refused`, which is one call's step being refused at run time.
- The **runtime** is the helpers a translated program calls (`@doeixd/metakit/lowered`); a **prelude** is the same idea for a target that loads helpers before running.
- The **reference** is `evalNode` for expressions and `evaluateStep` for steps (rule 1): every other reader must give its answer or refuse.
- A **door** is a public function a caller uses (`Compile.expr`, `Sql.toWhere`, `Drizzle.toWhere`, `Prove.machine`).
- **Artifact identity** is the key under which MetaKit stores what it computed about a definition (`evidenceKey`, `artifactEvidence.ts`): stored SQL (`sqlStoredCompile.ts`) and kept proofs (`prove/evidence.ts`) use it today.

## 1. The page against the source

I checked every sentence that says what the code does, at `10dc81c87` and again at HEAD, and ran the page's example (copied into a scratch module in the package, run with `tsx --conditions=foldkit-plus:source`, then deleted). It prints exactly the two lines the page shows:

```
js metakit.js.lowerExpr [ 'expression' ] the custom operation shop.halve@1 has no lowering
[js/metakit.js.lowerExpr@1] expression: the custom operation shop.halve@1 has no lowering
```

The same probe printed the three targets' parts: `jsTarget` has `lowerExpr` and `lowerStep`, the ending `print` and both runtime entries; `sqlTarget` has `lowerExpr`, `lowerStep` and `checkSchema`, no ending and no runtime; `z3Target` has `prove`, no ending and no runtime. All as the page says.

A second probe (the TypeScript checker over every entry in `package.json`, resolving re-exports) confirmed that none of the names in findings 4 to 15 is exported by any public entry, and that `LowerUnsupportedError` is (from `/pass`). A third listed every import of a non-public name of a `value` module from the three readers' files; it found nothing outside the page's list. (It missed `sql.ts:14`, which the page lists and `sed` confirms, so treat it as a check, not a proof of completeness.)

### Sentences that are false, unsupported or misleading

None is false about what a function returns. Six need a change:

1. **The SQL target is not what every SQL door runs** (an omission that changes the meaning of lines 55, 70 and 111). `Sql.toWhere`, `toValue`, `toUpdate` and `toCheck` run `Sql.sqlTarget`'s pipelines (`sql.ts:108-111,193-199`, `sqlPipeline.ts:262-280`). `Drizzle.toWhere` runs the front and `lowerPredicate` and renders by itself (`drizzle.ts:320-337`); `Drizzle.toCheck` calls `lowerCheck` and renders (`drizzle.ts:309-317`); `queryReadiness` calls `lowerNode` with no front at all (`graph/readiness.ts:56-59`). The account demo the page links (line 5) uses only the Drizzle doors (`examples/metakit/src/demo.ts:151,176,180`). So "the SQL target" in the table is one of three SQL lowerings, and stored SQL's key (line 111) names only that one.
2. **The prover does not run `Prove.z3Target`** (line 57, line 71's table, line 75). Every `Prove.*` door asks the `Solver` service, whose default `z3Backend.solve` calls `z3Solve` directly (`prove/solve.ts:370-383`); `z3Target`'s pipeline (`prove/solve.ts:386-406`) is run only by `test/target-refusal.test.ts:69-82`. Its pipeline holds no front: the front runs in the door, outside it (`prove.ts:76`, `prove/transition.ts:317-320`, `prove/frontPipelines.ts`). Line 75 ("For a proof, the front runs on the definition before the solver gets its question") is true of the door and not of the target.
3. **Line 3 and line 5: "run a withdrawal rule in a browser" with a link to the account demo.** The demo runs the rule with the interpreter (`Machine.update`, `demo.ts:109-117`); it never uses the JavaScript target. Link an example that calls `Compile`, or say the demo interprets.
4. **Line 75: "Give each target the same initial rewrites."** SQL's `checkSchema` pipeline holds no front (`sqlPipeline.ts:264`), and neither does `z3Target`'s (point 2). Fine as advice; as a description it needs "except".
5. **Finding 4: "The runtime recreates it in `loweredBase.ts:81`."** Both are `Symbol.for('metakit/Absent')` (`absent.ts:7`, `loweredBase.ts:112` at HEAD), the same registered symbol, deliberately ("a step of one copy of the package writes what an opaque transition of another gives"). It is shared through the global symbol registry, not recreated; the finding stands, the wording does not.
6. **Line 111: "Stored SQL uses two version inputs in its lookup key."** True of versions, but the key also holds the custom operations' lowering identities and the Schema's fingerprint (`sqlStoredCompile.ts:142-162`), which a reader of "which version should run the output?" needs to know.

One false sentence is in the source the page cites, not in the page: `passes/error.ts:26` says "`parts` names every one", but every target throws or returns at its first refusal (`passes/error.ts:49-59` builds one part; `compileScope.ts:258-262` throws; SQL's `Result.flatMap` chains stop at the first failure). No target ever returns two parts.

### Drift between `10dc81c87` and HEAD

Every content claim still holds at HEAD. These citations moved: `compileLower.ts` from line 159 on moved by 9 to 12 lines (the new `State` stage of row 247); `loweredBase.ts:81` is now `:112`; finding 1's `nodeKey.ts:29` is now `nodeOps.ts:83` (re-exported at `nodeKey.ts:28`); finding 16's `loweredCopy.ts:222` is `:226`; finding 17's `keyedTree.ts:127` is `:137` and `loweredWrittenTable.ts:41` is `:53`; finding 15's `sqlStatements.ts:683` is `:685`.

## 2. The five choices

### The one idea

`passes/target.ts` already says what a target is: a name, a pipeline per capability, the endings, the runtime. What it lacks is everything that would make it *the* target rather than a description beside it:

- the doors do not all run it (point 1 and 2 above), so its pipelines are not what produced the outputs people store;
- nothing about it is an identity: stored SQL builds a key from `PACKAGE_VERSION` and `Pipeline.identity` (`sqlStoredCompile.ts:72-79`); kept proofs from `PACKAGE_VERSION+prove@1` and the solver's name, encoding and version, without the front (`prove/evidence.ts:19,39-55`), though `ProveOptions.front` changes the term proved (`prove.ts:60,76`); the lowered JavaScript has no key at all (W12 item 54 asks for one);
- its refusal names the target by an untyped `string` (`passes/error.ts:28`), not by the target's `Id`.

The decision, in one sentence: **a target is a value whose capabilities are typed pipelines from a request to the target's own tree, failing only with `LowerUnsupportedError<Id>` that names every part it cannot translate; whose endings are the only passes that produce output; and whose `Target.identity` (each pass's `id@version`, the facts those passes read, the runtime's contract and, for a solver, its backend) keys every stored output and every batch sent to a host.** Every door is `ending ∘ capability` of one target. Choices 1, 2, 4 and 5 are this sentence read from four sides; choice 3 is the shape of the rows a capability's lowering pass assembles.

It composes with what exists. Passes and pipelines are already values that name their parts (rule 26), so a new output form is a new ending value over an existing tree (Drizzle, an SMT-LIB printer, a Reffect wire program), not a new lowering. The solver is already a swappable Effect service with a name, an encoding and a version (`SolverBackend`, `prove/solve.ts:370-374,409`); a host for another process is the same pattern. Artifact identity already exists (`evidenceKey`); this gives it one input instead of three hand-built ones.

### Choice 1: typed pipeline failures — accepted, and sharpened

The page recommends a typed failure from each pipeline; that already holds at every pipeline's boundary (JavaScript and Z3 throw inside and convert at the pass, `compileJsPipeline.ts:44-51`, `prove/solve.ts:376-381`; SQL returns `Result` throughout). What disagrees is underneath. Decide:

1. **`LowerUnsupportedError<Id extends string>`**, with `target: Id`; `Target<Id, C, E>`'s capabilities fail with `LowerUnsupportedError<Id>`. A caller holding two targets' errors narrows by `target`; the name is written once, in `Target.make` (rule 22).
2. **A refusal names every part.** A lowering does not stop at its first refusal: `refuse` records the part in the pass's unit and returns a placeholder (the JavaScript `Unit` already accumulates imports and constants, `compileScope.ts:25-30`; Z3's `Term` can carry a placeholder the same way); SQL's chains collect failures from independent operands before failing. The pass fails once, with all parts. That makes `passes/error.ts:26` true and lets an author fix a definition in one round. A throw inside a pass stays an implementation detail of that pass.
3. **The error channel holds definition refusals only.** SQL's step pipeline is staged by the call: it specializes the step under one input (`sqlPipeline.ts:163-210`), so its error is `LowerUnsupportedError | Refused`. Keep the staging (folding branches under a known input refuses less), but split the input check into its own pass, `metakit.sql.admitInput`, so each failure belongs to a named pass and a cache of refusals can be keyed by the definition alone. `Refused` stays a failure of that pass (rule 11: data-dependent, typed).
4. **One pass id per capability.** SQL's three lowering passes share `metakit.sql.lower@1` (`sqlPieces.ts:21`; `sqlPipeline.ts:127,164,218`), so a version bump for the `CHECK` lowering re-keys every stored `WHERE`. Give each its own id and version.
5. **A machine is a capability.** `Compile.machine` and `machineClient` run pipelines outside `jsTarget` (`compileJsPipeline.ts:90-97,122-127`), so a host cannot ask the target for the one thing a page runs. Add `lowerMachine`, with client-only as a field of its request, not a second pipeline.

`Compile.*` keeps throwing at its door: it is called while a `*.loadable.ts` module is built, where a throw fails the build at the line, and every capability's `Result` form is one `Pipeline.runSync` away (rule 11 holds as long as that is true, which point 5 completes).

### Choice 2: where to print — accepted, generalized: output is made only by endings

The page recommends a separate ending for emitted source and no printer for Z3. Decide the general rule: **a capability ends at the target's tree; every output form is an ending from that tree, held by `Law.prints`.**

The evidence is SQL. Its lowering pass renders text inside itself (`sqlPipeline.ts:131-154`), so Drizzle, which needs the same pieces written as Drizzle `SQL`, cannot reuse the pipeline and lowers a second time (point 1 of section 1). Ending SQL's capabilities at its pieces (`SqlPiece`, `sqlPieces.ts:28-54`) gives two endings, `text` (placeholders and parameters per dialect, `sqlText.ts:97-130`) and `drizzle`, and one lowering whose identity keys both; `queryReadiness` asks the capability and gets the front with it. The render context (column naming, relations, foreign lowerings) becomes the ending's input; the dialect stays in the request, since core operators lower differently per dialect.

For Z3 the page is right that printing SMT-LIB and parsing it back adds a translation to check, and the terms cannot be built without a live solver context (`prove/lower.ts:34-38`). Z3's ending is the solve. What changes is the door: `Prove.*` runs `z3Target`'s pipeline with the front inside it, so the proof's key names the front (choice 4). An SMT-LIB ending is the right shape the day a second solver or a proof certificate is wanted, and it is then one ending, not a fork.

### Choice 3: operator coverage — accepted, with the rows moved beside the operators

The page recommends a checked table assembled from groups, as Z3 has. Decide three things:

1. **One combinator assembles a table: exhaustive and without overlap.** Z3 assembles by object spread typed `Record<CoreOpId, Lowerer>` (`prove/lower.ts:60-65`): a missing operator is a type error, but an operator two groups both write silently takes the last, which rule 9 forbids ("collisions are explicit errors, never last-wins"). `Table.assemble(...groups)` types the union of keys as exactly `CoreOpId` and refuses a key two groups share, at the type level (the kit's `NoCollisions`, `kit.ts`) and at definition time.
2. **A row translates or refuses, by name.** SQL already writes its refusals as rows (`sqlOperators.ts:416-432`). JavaScript's partial `calls` table and its special cases (`compileNode.ts:43-74,325-491`) become one complete table, each special case a row and each operator it does not lower a refusal row, so a new operator forces a decision in every target, as the page says.
3. **Groups live beside the operator family, not inside the reader** (rule 27: "its lowering and solver sort are fields of its descriptor or modules beside it"). Today all three tables sit in their readers (`sqlOperators.ts`, `prove/lowerOps*.ts`, `compileNode.ts`). Rows beside the family (the numeric operators' SQL, Z3 and JavaScript rows next to `ops/num.ts`, in modules no page imports) need each target's row-writing context to be a public type. That is also what a custom operation needs to give a target a lowering, which only SQL allows today (`operationSql.ts:115-142`), and which is why the page's own example refuses. So **a built-in's row and a custom operation's lowering are one shape**: `Target.row(target, op, lowerer)`, the operation and the target named by value (rule 22). SQL's `Operation/sql.lowering` becomes that shape for the SQL target.

Order: 1 and 2 now (small to medium, no surface outside the readers); 3 with the kit's item for typed languages (W12 item 59), since publishing a target's row context is public surface and needs its own design review.

### Choice 4: runtime compatibility — accepted, as `Target.identity`

The page recommends recording the required runtime version with the output and putting it in the cache key. Decide:

- `Target.runtime` becomes a list of `{ entry, contract }`, where `contract` is the version of what the helpers answer, bumped where any helper's answer can change, and including the evaluator's version (`EVALUATION_VERSION`, which proofs already key on, `proofKey.ts:9`). A version of what the helpers *answer*, not the package's version, is what a reimplementation such as Reffect can promise to.
- `Target.identity(target, capability, front)` is the one input to artifact identity: the target's id, `Pipeline.identity` of the front and the capability's passes, the `id@version` of each `Pass.Fact` they read (facts carry versions, `passes/pass.ts:49-59`, that no identity includes today), the runtime contracts, and the solver backend's name, encoding and version where there is one.
- Stored SQL, kept proofs and the lowered JavaScript (W12 item 54) are all keyed by it. This fixes a real gap: a proof kept under one front is reused under another today (`prove/machine.ts:137-142` and `prove/fn.ts:57-62` key on the contract and `timeoutMs` only).
- The check happens at the two places a mismatch can arrive: the store's key (a module printed by another version is never served) and a host's batch (choice 5). It is not printed into every module: a module that `loadables()` prints at build time imports the runtime of the same installed package.

### Choice 5: the batch to a host — accepted, as a Schema and a law

The page recommends one versioned request with the program, the runtime version and calls with distinct ids, and one tagged result per id. Decide its home and its types:

- **The wire is an Effect Schema**, in `@doeixd/metakit/pass/laws` beside `Law.runs` (rule 7). The request: `{ version, identity: Target.identity, program, calls: [{ id, call }] }`, where `call` is an expression's environment or a step's state, input and supplied values. Values are encoded with the artifact's value codec, which already keeps `-0`, `NaN` and absence apart from JSON's defaults (§1 point 3: a definition leaves the process as versioned data); no second encoding.
- **The response is one `Answer` per id**: `Value` (a value or null), `Stepped` (state, emitted records, writes), `Refused` (the reference's own refusal, with its reason and place), or `Crashed` (the host failed on that call). A response-level `Unloadable` says the program or its contract was refused before any call ran. `Refused` and `Crashed` are never confused: the first is an answer, the second fails the test (rule 2: four outcomes, never confused).
- **The comparison is `Law.runs` with a batched `execute`.** A host is an Effect service (`Host`, like `Solver`), and `Law.hosted(spec)` sends one batch per case set, decodes the response with limits (rule 13), fails on a missing, duplicate or unknown id, and compares each answer with the reference by the equality `Law.runs` already uses (`passes/laws.ts:148-163`). The in-process JavaScript target is the first host (its `executeModule`, `compileJs.ts:343-360`), so the law is tested before Reffect exists.

### What it breaks, moves and costs

- `LowerUnsupportedError` gains a type parameter; `target: string` becomes `Id`. Small.
- `Target.runtime` changes type; `Target` gains `identity`; `Capabilities` gains `lowerMachine`. Small.
- SQL's lowering pass splits into lowering, an input pass and two endings; Drizzle's three doors and `queryReadiness` run `sqlTarget`; `sqlLowerPass` becomes one id per capability. Medium (`sqlPipeline.ts`, `drizzle.ts`, `graph/readiness.ts`, `sqlStoredCompile.ts`, their tests). Every stored SQL statement is recompiled once.
- `Prove.*` runs `z3Target`'s pipeline with the front inside; proof keys gain the target identity. Every kept proof is proved again once. Medium (`prove/solve.ts`, `prove/evidence.ts`, `prove.ts`, `prove/transition.ts`).
- Refusals accumulate in all three lowerings. Medium.
- One table combinator, complete JavaScript and Z3 tables with refusal rows. Small to medium. Rows beside the operators and `Target.row`: large, scheduled with W12 item 59.
- The batch Schema, the `Host` service and `Law.hosted`: medium, built with W6 step 2.

In all, roughly two thousand lines across `passes/`, the three readers, Drizzle, stored SQL and the prover's store, in five steps that each stand alone: the error and identity first, then SQL's endings, then the prover's door, then the tables, then the host.

## 3. The 17 findings against rule 23

Rule 23 says a module imports from the kernel only names its public entries export, and from another entry only names that entry exports, with "no symbol-keyed side channel, no module-level installer, no cast that reaches a private field". `test/base-boundary.test.ts` enforces only the first half (an import into the kernel, `base-boundary.test.ts:284-301`) and the reader directories' doors; findings 4 to 15 break the second half, which no test holds, so they pass CI. The fix for that is part of the decision: extend the boundary test to the second half, with a debt list that may only shrink, as the namespace check does.

I sort each as **real** (a reader reaches a value's private part or works around the boundary) or **acceptable** (a name that should simply be public, or an import inside one family that rule 27 asks for), with the size of the fix.

| # | What | Verdict | Fix | Size |
|---|---|---|---|---|
| 1 | `compileNode.ts:259-279` finds `metakit/Rec.keyedHold` by the symbol's *description*, casts what it holds to `HoldPlan` | **Real, the worst.** It dodges the kernel check: `FieldHoldKey` is a kernel name (`nodeOps.ts:83`) that is not public, and a description match is a string match the type checker cannot see | The hold is part of what a `rec.make` field means (the artifact reads it too, `nodeOps.ts:83`'s comment): make it a declared field of the term, read by a public kernel accessor with a type test | Small to medium |
| 2 | `compileRows.ts:192,239` reads `metakit/eachGuard` off a fold | **Real.** A symbol side channel, re-created with `Symbol.for` rather than imported | A fact about the fold: a typed field of its descriptor (rule 27), read through the fold's public type | Small |
| 3 | `compileRows.ts:193,207` reads `metakit/eachPatch` | **Real**, as 2 | As 2, the same field | Small (with 2) |
| 4 | `Absent` from `absent.ts` | **Acceptable in kind**: a value every writer and the runtime share | Export it (or `isAbsent`) from `/transition`, where opaque writes that give it are | Tiny |
| 5 | `isClientArm` from `machineTypes.ts` | **Acceptable in kind**: the machine's own predicate | Export from `/machine`; with choice 1's `lowerMachine` it becomes the request's filter | Tiny |
| 6 | `HoldPlan`, `isPlainOptionPlan` from `writeHolds.ts` | **Real.** How a Schema's values are stored is a fact every target needs and only JavaScript reads privately | Publish the hold plan as a versioned `Pass.Fact` (it nearly is: `passes/held.ts`), so its version enters `Target.identity` | Medium (with 7) |
| 7 | `compileHoldPlan` from `writeHoldsOf.ts` into `passes/held.ts` | **Real**, as 6 | As 6 | (with 6) |
| 8 | `pinOf` from `keyedPin.ts` (JavaScript and SQL) | **Acceptable in kind**: rule 26 names the keyed pin a value, a shape walk | Export from `facts.ts`'s public face beside the other shape facts | Tiny |
| 9 | `fieldOf` from `fieldSelector.ts` (`sql.ts`, `sqlStoredCompile.ts`) | **Acceptable in kind**: resolving a typed selector a public API takes | Export as `Path.fieldOf` | Tiny |
| 10 | `bindingKey`, `identityTable`, `namedBy`, `Identified` from `operationImplementations.ts` | **Acceptable in `operationSql.ts`** (the module beside the operation that rule 27 asks for); **real in `sqlStoredCompile.ts`** | Publish an operation's identity as `Operation.identity`; it is an input to `Target.identity` | Small |
| 11 | `taggedUnion`, `variantChecks`, `takesExactly` from `variantWrite.ts` (SQL, Z3) | **Real.** What a write to a variant may do is the reference's meaning; two readers reach it privately | Publish it as data a write describes (`Transition` entry), held by a test against `evaluateStep` | Medium |
| 12 | `readsList`, `readsTargetOf` from `transitionPatch.ts` (Z3) | **Acceptable in kind**: a shape walk of a write, a value by rule 26 | Export from `/transition` | Tiny |
| 13 | `recorded` from `transitionRecorded.ts` (`prove/witness.ts:289-303`) | **Real.** The prover builds a copy of the transition with its Schemas removed to replay a write the `Written` stage refused, through the constructor that bypasses `assemble`'s checks | The reference gives what it needs: `evaluateStep` reports the candidate state a refused `Written` stage checked (row 247's stages already compute it) | Small to medium |
| 14 | `refusal`, `within`, `explain` from `passes/error.ts` (all three) | **Acceptable in kind**: the page itself tells authors to build the error by hand | Export from `/pass`, with the accumulating `refuse` of choice 1 | Tiny |
| 15 | `numberShape`, `lengthIn`, `End`, `NumberShape` from `passes/shapeSchema.ts` (SQL, Z3) | **Acceptable in kind**: bounds read off a Schema; the kernel's `facts.ts` already re-exports `maxAbsOfAst` from the same module | Export beside it in `facts.ts` | Tiny |
| 16 | `loweredRows.ts:325` installs a table builder in `loweredTable.ts:55-71` | **Real.** A module-level installer: `buildTable` answers `'none'` until another module has run (`loweredCopy.ts:226-231`) | The lowering knows whether a program holds a keyed list (its hold plan); the printed module imports the keyed copy helper by name when it does, so tree-shaking is done by the import list the printer already writes (`compileScope.ts:66-76`), not by a runtime hook | Medium |
| 17 | `keyedTree.ts:137` installs a node reader in `loweredTable.ts:78-89` | **Real**, as 16 | As 16, the same import | (with 16) |

**Real: 1, 2, 3, 6, 7, 11, 13, 16, 17. Acceptable in kind (a name to publish, or a sibling import rule 27 asks for): 4, 5, 8, 9, 10 in part, 12, 14, 15.** The acceptable ones are still debt under the rule's second half: each becomes public with a type test, which is about a day for all of them together. The real ones are three pieces of work: the hold fact (1, 6, 7), fold and variant facts beside their values (2, 3, 11), the reference's candidate state (13), and the runtime's imports (16, 17).

## Proposed decision row

**Question.** What a MetaKit target is: how its translations fail, where output is produced, how its operator tables are built, how its outputs are versioned and keyed, and how a host in another process is asked many calls; and which of `targets.md`'s 17 private dependencies are defects.

**Arises in.** W6 step 3 (the target contract, `packages/metakit/docs/targets.md`, `4645d4a33`), whose five recommendations were marked for review; [this review](../probes/w6-step3-design-review.md). Blocked on it: W6 step 2's Reffect host (its brief cites the contract, not a reader's source), W12 item 54 (the lowered output's key).

**Decision.**

1. **A target is the one value every door runs.** `Target<Id, C, E>`'s capabilities are pipelines from a typed request to the target's own tree; its endings are the only passes that make output; `Compile.*`, `Sql.*`, `Drizzle.*`, `queryReadiness` and `Prove.*` each run one capability and one ending of their target. `Capabilities` gains `lowerMachine` (client-only is a field of its request).
2. **Refusals.** `LowerUnsupportedError<Id>`, `target: Id`. A lowering records every part it cannot translate and fails once with all of them. A capability's error holds definition refusals only; a call-staged lowering (SQL's `UPDATE`) checks its input in a pass of its own, whose failure is `Refused`. Each capability's lowering pass has its own id. `refusal`, `within` and `explain` are exported from `/pass`.
3. **Output.** A capability ends at the target's tree; SQL's text and Drizzle `SQL` are two endings of one lowering; Z3's ending is the solve, with no text printer; `Law.prints` holds each printing ending.
4. **Operator tables.** One combinator assembles a reader's table, exhaustive over `CoreOpId` and refusing a key two groups share; every row translates or refuses by name, JavaScript's included. Later, with W12 item 59: rows live beside their operator family, and a built-in's row and a custom operation's lowering are one shape, `Target.row(target, op, lowerer)`.
5. **Identity.** `Target.runtime` lists `{ entry, contract }`. `Target.identity` (target id, the front's and the capability's pass versions, the versions of the facts they read, the runtime contracts, the solver backend) is the one input to artifact identity for stored SQL, kept proofs and lowered JavaScript.
6. **Hosts.** A batch is an Effect Schema in `/pass/laws`: a versioned request with the identity, the program and calls by id, values in the artifact's value codec; a response of one `Value`, `Stepped`, `Refused` or `Crashed` per id, or `Unloadable` for the whole. `Law.hosted` runs `Law.runs` through a `Host` service and fails on a missing, duplicate or unknown id. The in-process JavaScript target is its first host.
7. **Rule 23.** Findings 1, 2, 3, 6, 7, 11, 13, 16 and 17 are defects, fixed as the review's table says; 4, 5, 8, 9, 10 (in `sqlStoredCompile.ts`), 12, 14 and 15 become public names with type tests. `base-boundary.test.ts` gains rule 23's second half with a debt list that may only shrink.

*Rejected.*
- **Keep `Target` as a description beside the doors** (today): its pipelines are then not what produced stored outputs, and stored SQL, kept proofs and lowered JavaScript keep three keys, one of which omits the front.
- **An SMT-LIB printer for Z3 now:** a second translation to hold, for no second solver; it is an ending the day one is wanted.
- **A runtime version check printed into every module:** costs bytes on every page for a skew `loadables()` cannot produce; the key and the host boundary are where a mismatch arrives.
- **The package version as the runtime contract:** a reimplementation (Reffect) cannot promise a package version, only the helpers' answers.
- **JSON for the batch:** loses `-0`, `NaN` and absence; the artifact codec already keeps them.
- **Groups assembled by object spread** (Z3 today): last-wins on overlap, against rule 9.

*Breaks.* `LowerUnsupportedError` and `Target` types; SQL's pass ids and so every stored SQL key; every kept proof's key; Drizzle's doors' internals (not their signatures); `Target.runtime`'s type. No user code outside the repository.

*What would change it.* A target whose lowering cannot be separated from its output (as Z3's cannot from the solver) and that also needs two outputs; a host that cannot run calls independently, so per-call answers are not meaningful; a measurement that accumulating refusals costs a lowering measurably on large definitions.

*Owed.* A design review of points 4 (the public row context) and 6 (the batch Schema) before their code, by the other model family; a cold reader of `targets.md` once it is revised to this row; the page's six corrections (section 1).
