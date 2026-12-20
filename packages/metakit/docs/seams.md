# The seam map

Many parts of MetaKit read the same value. The reference step runs a transition in JavaScript; `Compile` writes the same step as plain code for a page; SQL writes it as an `UPDATE`; the Abstract checker and the Z3 prover reason about it without running it; a history records it and plays it back. Each of these parts gives meaning to the same ideas: what it means for a field to hold no value, in what order a step checks and writes, which values an answer is about. When two parts answer one of these questions with two pieces of code, the answers drift apart, and the defect shows only where the two meet: a state one part accepts and the other refuses. We call such a meeting point a *seam*.

Each idea must mean the same in every part that reads it. This page says, for each idea (a row) and each part (a column), how it is kept the same. A cell says one of four things:

- ***consumes*** `export` (`module`) in `reader`: the reader imports the one shared answer, the *kernel*, and keeps no answer of its own. The test below checks the import.
- ***refuses*** `name` in `reader`: the reader does not answer this question; it declines by the name given, so it cannot give a wrong answer.
- ***own copy*** in `module`, #issue: the reader answers with code of its own. This is debt: the issue says how it moves onto the kernel or is held to it.
- ***does not meet***: the reader never faces this question, and the cell says why in one line.

A cell can hold more than one of these, one per line. A cell marked *(rows 288/289/291 in flight)* is one the soundness work of 2026-12-19 is changing now; the map describes the code as committed before that work lands. A cell marked *(checked by review)* holds a claim the test cannot check from the code, and a reviewer reads it.

A part that answers what a value or a step is, and is not a column here, is a gap: add the column with every cell filled before it merges (rule 47 of [the MetaKit plan](../../../docs/design/metakit-PLAN.md)).

## The map

The modules are under `packages/metakit/src`. SQLite and Postgres share one lowering (`sqlStatements.ts`, which takes the dialect as a parameter), so their cells agree.

| Concept | Reference step and evaluation | Compiled step (`Compile.transition`, `Compile.machine`) | Loaded bundle (`/loadables`) | Residualize | Judge | Abstract checker | Z3 prover | SQLite | Postgres | Drizzle | Artifact decoder | History codec | Printers |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Absence and the hold of a written null | *consumes* `holdOptionAst` (`absenceShape.ts`) in `path.ts`<br>*consumes* `heldAt` (`heldRead.ts`) in `ops/eval.ts`<br>*consumes* `heldAbsence` (`absenceWrite.ts`) in `writeHolds.ts` | *consumes* `formAt` (`heldRead.ts`) in `compileNode.ts`<br>*own copy* in `loweredRows.ts` and `loweredBase.ts`, #887 | *consumes* `absenceOf` (`absence.ts`) in `bundleSlots.ts`<br>*consumes* `absentWrites` (`absenceWrite.ts`) in `bundleSchema.ts`<br>*consumes* `heldAbsence` (`absenceWrite.ts`) in `interpreterLoad.ts` | *consumes* `evalNode` (`ops/eval.ts`) in `ops/residualize.ts` | *consumes* `evalNode` (`ops/eval.ts`) in `ops/judge.ts` | *consumes* `absenceOf` (`absence.ts`) in `abstract/fits.ts`<br>*consumes* `absenceOf` (`absence.ts`) in `abstract/stepCheck.ts` | *consumes* `absenceOf` (`absence.ts`) in `prove/transition.ts`<br>*consumes* `absenceOf` (`absence.ts`) in `prove/shape.ts` | *consumes* `absenceOf` (`absence.ts`) in `sqlStatements.ts`<br>*consumes* `holdPlanOf` (`writeHoldsOf.ts`) in `sqlStatements.ts` | *consumes* `absenceOf` (`absence.ts`) in `sqlStatements.ts`<br>*consumes* `holdPlanOf` (`writeHoldsOf.ts`) in `sqlStatements.ts` | *consumes* `lowerUpdate` (`sqlStatements.ts`) in `drizzle.ts` | *consumes* `compileHoldPlan` (`writeHoldsOf.ts`) in `artifactDecode.ts` | *consumes* `absenceOf` (`absence.ts`) in `historyEscape.ts` | *does not meet*: prints a held value as it is held; decides no absence and writes nothing |
| A step's stages and their order | *consumes* `StepOrder` (`writeStepOrder.ts`) in `transitionStep.ts`<br>*own copy* in `machineEachFold.ts`, #906 (checked by review)<br>*consumes* `WriteOrder` (`writeStepOrder.ts`) in `transitionStep.ts` | *consumes* `StepOrder` (`writeStepOrder.ts`) in `compileLower.ts`<br>*consumes* `WriteOrder` (`writeStepOrder.ts`) in `compileLowerWriteChecks.ts`<br>*own copy* in `loweredBase.ts`, #889<br>*own copy* in `loweredStep.ts`, #906 (checked by review) | *consumes* `StepOrder` (`writeStepOrder.ts`) in `hostBatch.ts`<br>*consumes* `hostStages` (`loweredWritten.ts`) in `interpreterLoad.ts`<br>*own copy* in `interpreterLoad.ts`, #906 (checked by review) | *does not meet*: residualizes one term; runs no step | *does not meet*: judges one predicate; runs no step | *own copy* in `abstract/stepCheck.ts` and `abstract/afterWrites.ts`, #906 (checked by review)<br>*consumes* `stepWith` (`transitionStep.ts`) in `abstract/replay.ts` | *own copy* in `prove/transition.ts`, #906 (checked by review)<br>*consumes* `run` (`transitionRun.ts`) in `prove/transition.ts` | *consumes* `StepOrder` (`writeStepOrder.ts`) in `sqlStatements.ts` | *consumes* `StepOrder` (`writeStepOrder.ts`) in `sqlStatements.ts` | *consumes* `lowerUpdate` (`sqlStatements.ts`) in `drizzle.ts` | *does not meet*: decodes a definition; the transition it gives steps through `Transition.step` | *consumes* `Why` (`transitionStep.ts`) in `historyWire.ts`<br>*consumes* `CheckingStages` (`transitionStep.ts`) in `historyWire.ts` | *does not meet*: prints the stage a refusal carries; orders nothing |
| The domain of an answer (`covers`) | *consumes* `copyRead` (`readOnce.ts`) in `ops/eval.ts` | *consumes* `copyRead` (`readOnce.ts`) in `loweredCopy.ts` | *does not meet*: claims no answer over a domain; a host checks each slot value against the profile and refuses one outside it | *does not meet*: gives a term, not an answer about every value of a Schema | *consumes* `evalNode` (`ops/eval.ts`) in `ops/judge.ts` (checked by review) | *consumes* `transitionCounterexample` (`abstract/replay.ts`) in `abstract/check.ts` | *consumes* `covers` (`abstract/replay.ts`) in `prove/witness.ts`<br>*consumes* `outside` (`abstract/replay.ts`) in `prove/transition.ts`<br>*consumes* `outside` (`abstract/replay.ts`) in `prove/implementsEmits.ts`<br>*consumes* `outside` (`abstract/replay.ts`) in `prove/machineMigration.ts` | *does not meet*: reads the columns a table declares, which hold no accessor, cycle, hole, `Option` or undeclared key | *does not meet*: reads the columns a table declares, which hold no accessor, cycle, hole, `Option` or undeclared key | *does not meet*: renders SQL's lowering with the table's own columns | *does not meet*: decodes definitions and kept evidence; answers no goal about a state | *refuses* `HistoryDecodeError` in `historyCodec.ts` | *does not meet*: prints any value; answers no goal |
| Equality of two values | *consumes* `same` (`nodeText.ts`) in `ops/eq.ts`<br>*consumes* `same` (`nodeText.ts`) in `ops/traits.ts`<br>*consumes* `same` (`nodeText.ts`) in `ops/sameAnswer.ts`<br>*consumes* `sameAnswer` (`ops/sameAnswer.ts`) in `machineMake.ts`<br>*consumes* `sameAnswer` (`ops/sameAnswer.ts`) in `temporalDiagnoseFacts.ts`<br>*own copy* in `setHeld.ts`, `writeHolds.ts` and `writeHoldsOf.ts`, #893 | *consumes* `same` (`loweredBase.ts`) in `loweredOps.ts` | *consumes* `same` (`loweredBase.ts`) in `loweredOps.ts`<br>*consumes* `sameAnswer` (`ops/sameAnswer.ts`) in `hostBatch.ts` | *consumes* `evalNode` (`ops/eval.ts`) in `ops/residualize.ts` | *consumes* `evalNode` (`ops/eval.ts`) in `ops/judge.ts` | *consumes* `isOp` (`ops/eq.ts`) in `abstract/opsDecide.ts` | *own copy* in `prove/lowerOpsCore.ts`, #893 (checked by review) | *own copy* in `sqlOperators.ts`, #893 (checked by review) | *own copy* in `sqlOperators.ts`, #893 (checked by review) | *consumes* `lowerUpdate` (`sqlStatements.ts`) in `drizzle.ts` | *does not meet*: decodes definitions and kept evidence; compares no two values of the language | *does not meet*: encodes and decodes recorded values; compares none | *does not meet*: prints a value; compares none |
| A value's read forms | *consumes* `heldAt` (`heldRead.ts`) in `ops/eval.ts`<br>*consumes* `readOf` (`pathSchema.ts`) in `path.ts`<br>*own copy* in `changeRows.ts`, `conformanceSamples.ts`, `exprRules.ts`, `fnCombinators.ts`, `fnSubstitute.ts`, `graph/readiness.ts`, `guardExplainReadings.ts`, `keyedRegion.ts`, `keyedTerms.ts`, `machineEach.ts`, `machineEachInput.ts`, `machineEachRewrite.ts`, `machineEachSubstitute.ts`, `migrationAst.ts`, `policyMake.ts`, `relation.ts`, `relationScope.ts`, `transitionLift.ts`, `transitionWay.ts` and `transitionWrites.ts`, #896 | *consumes* `formAt` (`heldRead.ts`) in `compileNode.ts` | *consumes* `readSegments` (`ops/eval.ts`) in `interpreterPrepare.ts`<br>*own copy* in `interpreterLoad.ts` and `hostJs.ts`, #896 | *consumes* `formAt` (`heldRead.ts`) in `ops/partial.ts`<br>*consumes* `readsAlike` (`ops/kind.ts`) in `ops/residualize.ts`<br>*own copy* in `ops/residualize.ts`, #897 | *consumes* `lookupPartial` (`ops/partial.ts`) in `ops/judge.ts`<br>*own copy* in `ops/judge.ts`, #897 | *consumes* `stepWith` (`transitionStep.ts`) in `abstract/replay.ts`<br>*own copy* in `abstract/afterWrites.ts` and `abstract/rowOf.ts`, #896 | *consumes* `run` (`transitionRun.ts`) in `prove/transition.ts`<br>*own copy* in `prove/patchRows.ts`, #896 | *own copy* in `sqlStatements.ts`, `sqlKeyed.ts`, `sqlBuilders.ts` and `sqlCheckExact.ts`, #896 | *own copy* in `sqlStatements.ts`, `sqlKeyed.ts`, `sqlBuilders.ts` and `sqlCheckExact.ts`, #896 | *consumes* `lowerUpdate` (`sqlStatements.ts`) in `drizzle.ts` | *consumes* `formOf` (`pathSchema.ts`) in `artifactClaims.ts`<br>*consumes* `formAt` (`heldRead.ts`) in `artifactClaims.ts` | *own copy* in `historyReplay.ts`, #896 | *does not meet*: prints a path by its segments; reads no value through a form |
| Refusal and its order | *consumes* `applying` (`nodeOps.ts`) in `ops/eval.ts` | *own copy* in `loweredBase.ts`, #898 | *consumes* `Why` (`transitionStep.ts`) in `hostBatch.ts` | *consumes* `nullBesideUnrefused` (`ops/laws.ts`) in `ops/residualize.ts` | *consumes* `nullBesideUnrefused` (`ops/laws.ts`) in `ops/judge.ts` | *own copy* in `abstract/replay.ts`, #898 | *own copy* in `prove/transition.ts` and `prove/migration.ts`, #898 | *own copy* in `sqlRefusal.ts`, #898 (checked by review) | *own copy* in `sqlRefusal.ts`, #898 (checked by review) | *consumes* `lowerUpdate` (`sqlStatements.ts`) in `drizzle.ts` | *does not meet*: decodes a definition; the transition it gives refuses through `Transition.step` | *consumes* `Why` (`transitionStep.ts`) in `historyWire.ts`<br>*own copy* in `historyWire.ts`, `historyTypes.ts`, `historyBuild.ts` and `historyWitness.ts`, #898 | *does not meet*: prints the `reason` text a `Refused` writes; names no reason of its own |
| Numeric and text portability | *consumes* `refusedForEquality` (`nodeText.ts`) in `ops/eq.ts`<br>*consumes* `notFinite` (`ops/nonFinite.ts`) in `ops/arith.ts`<br>*own copy* in `keyedList.ts`, `ops/admitted.ts`, `ops/traits.ts`, `operationDerived.ts` and `exprMatch.ts`, #899 | *own copy* in `loweredBase.ts`, `loweredStructured.ts` and `loweredObservedTable.ts`, #899 | *own copy* in `interpreterPrepare.ts`, #899 | *consumes* `evalNode` (`ops/eval.ts`) in `ops/residualize.ts` | *consumes* `evalNode` (`ops/eval.ts`) in `ops/judge.ts` | *consumes* `wellFormed` (`nodeOps.ts`) in `abstract/factSource.ts`<br>*own copy* in `abstract/factSource.ts` and `abstract/support.ts`, #899 | *consumes* `wellFormed` (`nodeOps.ts`) in `prove/lowerContext.ts` | *own copy* in `sqlPieces.ts`, `sqlCheckExact.ts` and `sqlElementAt.ts`, #899 | *own copy* in `sqlPieces.ts`, `sqlCheckExact.ts` and `sqlElementAt.ts`, #899 | *consumes* `lowerUpdate` (`sqlStatements.ts`) in `drizzle.ts` | *does not meet*: decodes definitions; a literal's portability is decided by the reader that runs it | *does not meet*: writes the values a step gave as JSON, which holds no NaN or infinity and reads `-0` as `0`; a value a step refused never reaches it | *does not meet*: prints text and numbers as they are; refuses none |
| Key identity | *consumes* `rowKey` (`keyedList.ts`) in `ops/arrKeyed.ts`<br>*own copy* in `machineEachFold.ts`, #900 | *own copy* in `loweredRows.ts`, `loweredStep.ts` and `loweredObservedTable.ts`, #900<br>*own copy* in `loweredScreen.ts`, #900 (checked by review) | *consumes* `evalNode` (`ops/eval.ts`) in `interpreterPrepare.ts` | *consumes* `evalNode` (`ops/eval.ts`) in `ops/residualize.ts` | *consumes* `evalNode` (`ops/eval.ts`) in `ops/judge.ts` | *does not meet*: leaves a repeated key to the step it replays (`duplicate-key`); computes no key's text | *does not meet*: a repeated key is a refusal of the step it replays (`prove/patchRows.ts`); computes no key's text | *own copy* in `sqlKeyed.ts`, #900 (checked by review) | *own copy* in `sqlKeyed.ts`, #900 (checked by review) | *consumes* `lowerUpdate` (`sqlStatements.ts`) in `drizzle.ts` | *own copy* in `writeHoldsCodec.ts`, #900 (rows 288/289/291 in flight) | *does not meet*: writes a keyed list as the rows it holds; decoding checks them with the state's Schema, which holds the key rule | *does not meet*: prints a key as the value it is |
| Redaction and printing | *does not meet*: evaluates a secret as the value it holds and prints nothing; a guard's explanation is under *Other answers* | *does not meet*: holds a secret as the value it is and prints none | *does not meet*: holds a secret as the value it is and prints none | *does not meet*: gives a term or a value; prints none | *does not meet*: gives a verdict or a value; prints none | *does not meet*: gives counterexamples as values, which the printers print | *does not meet*: gives counterexamples as values, which the printers print | *does not meet*: stores a secret in its column as the value it is; prints none | *does not meet*: stores a secret in its column as the value it is; prints none | *does not meet*: renders SQL's lowering; prints no value | *does not meet*: decodes definitions, which hold no runtime secret | *consumes* `REDACTED_MARKER` (`redactedMarker.ts`) in `historyEscape.ts`<br>*own copy* in `historyEscape.ts`, `historyFlow.ts`, `historyRedactedMarkers.ts`, `historyWitness.ts`, `journalRedactNormalize.ts` and `journalVerify.ts`, #901 | *consumes* `safeJsonStringify` (`valueJson.ts`) in `provePretty.ts`<br>*consumes* `withheld` (`valueScrub.ts`) in `historyPretty.ts`<br>*own copy* in `toolingCli.ts`, #902 |

## The rows

Each row names its kernel: the modules that hold the one answer. Under it, *Other answers* lists each place outside the kernel that the row's search finds and that answers a different, narrower question, with that question; an entry leaves the list only by moving onto the kernel or by a decision row (rule 32). *Searches* quotes what was searched to fill the row.

### Absence and the hold of a written null

**Kernel:** `absence.ts`, `absenceShape.ts`, `absenceWrite.ts`, `absent.ts`, `heldRead.ts`.

A field holds no value in one of four ways (an `Option.none()`, a `null`, a key left out, a held `undefined`), and every one reads as `null` (`docs/semantics.md`, "No value"). `absenceOf` (`absence.ts`) says which of the four a field's Schema admits and what a write of `null` does there (`nullWrite`); `absentWriteOf` (`absenceShape.ts`) says what a written `null` stores at a place, and `heldAbsence` (`absenceWrite.ts`) what it stores given what the place holds, the one decision `holdOptionAst` (`absenceShape.ts`) and a hold plan's `Absence` step (`writeHolds.ts`) both take; `Absent` (`absent.ts`) is the value an opaque body gives to leave a key out; `heldAt` (`heldRead.ts`) reads a held value in its declared form. The Schema-side questions this kernel answers (`Option.isOption`, `SchemaAST.isOptional`, `isNull`, `isUndefined`) have a ratchet of their own, `test/absence-boundary.test.ts`; this row's search looks for a second answer to what a written `null` stores.

**Other answers:**

- `bundleSchema.ts`: the wire schema of a bundle write's `absence` (row 290 A), spelled from the kernel's `absentWrites`; it decides nothing, and a decoder derives the value again (`bundleDecode.ts`).
- `passes/shapeSchema.ts`: marks a key left out among the values it enumerates for a pass's shape, a local marker that is never stored.
- `temporalInputDraw.ts`: marks an optional key a drawn input leaves out, a local marker that is never stored.

**Searches:** `git grep -n -E "from '\.+/(absence|absenceShape)(\.js)?'" -- packages/metakit/src`; `git grep -n -E "\.(nullWrite|absentWrite|omitsNull)\b|absentWriteOf|'whereAbsent'"`; `git grep -n -i -E "Symbol(\.for)?\('[^']*(absent|leftout|omit)"`; `git grep -n -E "'omit'"`; `git grep -n -E "leftOut|absentWrite|holdOptionAst|'omit'|SchemaAST\.isOptional|isNull\(|isUndefined\(|readAbsent" -- writeHold*.ts lowered*.ts compile*.ts heldForms.ts heldRead.ts bundleSlots.ts hostBatch.ts`; `git grep -n nullable -- bundle*.ts host*.ts`.

### A step's stages and their order

**Kernel:** `writeStepOrder.ts`, `transitionStep.ts`.

A step checks its input and supplied values, copies the state, evaluates the guard, the write values and the emits, applies the writes and checks what they left, in that order (`docs/semantics.md`, "A step"). `StepOrder` and `WriteOrder` (`writeStepOrder.ts`) list the order once; `stepWith`, `Why` and `CheckingStages` (`transitionStep.ts`) are the reference step, its refusals and the stages that check a whole Schema. A reader that runs a step walks these lists, so its first refusal is the reference's.

**Other answers:**

- `historyMigrate.ts`: names why an upcast of a recorded command was refused (`UpcastRefused`), passing on the names of the step's refusals; it orders no stage. It is listed in the row for refusal and its order.
- `can.ts` (`Transition.can`, `Machine.affordances`, `Machine.intent`): runs no step. It judges the guard over a state known in part and reads no Schema, so it answers over states the Schema admits; from a start the Schema refuses it does not give the step's `State` refusal. This is stated, not a defect, and `state-start.test.ts` holds it.

**Searches:** `git grep -n -E "from '\.+/(writeStepOrder|writtenStage|transitionStep|writeStepChecks|stepCheck|wholeCheck)(\.js)?'" -- packages/metakit/src`; `git grep -n -E "'(WriteValues|EmitValues|Writes|Written|InsideOption|MissingParent|Mutate|Guard)'"`; `git grep -n -i -E "stage|StepOrder|Why\b" -- vitestMatchers.ts valueScrub.ts provePretty.ts historyPretty.ts`.

### The domain of an answer (`covers`)

**Kernel:** `abstract/replay.ts`, `wholeCheck.ts`, `readOnce.ts`.

An answer is claimed for every value the Schema admits that is plain data in its declared form (`docs/semantics.md`, "What a reader's answer covers"). `covers` (`abstract/replay.ts`, built on `checkOfType` and `holdsOnlyDeclared` in `wholeCheck.ts`) says whether a value is one; evaluation refuses the values outside it that it reads (an accessor, a cycle, a hole in a list) through `copyRead` (`readOnce.ts`). A replay asks it twice: whether a witness is in the domain (`covers`, which the Z3 prover's `refute` asks of every witness through `valid` in `prove/witness.ts`, and the pairs reader of every Message it draws), and whether a value the replay gave left it (`outside`, the same check refusing the value as `Invalid`: a step's state after, an emitted record, an upcast input).

A `Schema.is` of one place's Schema (`Schema.make(ast)`, in `prove/fits.ts`, `prove/shape.ts` or `abstract/unordered.ts`) asks whether a literal or `NaN` fits that place, a question about a Schema while a term is lowered, not whether a value is in an answer's domain; the row's detector leaves it out.

**Other answers:** none.

**Searches:** `git grep -n -E "\bcovers\b|domainCheck|holdsOnlyDeclared" -- packages/metakit/src`; `git grep -n -E "replayFalse|checkOfType|holdsOnlyDeclared|onExcessProperty"`; `git grep -n -E "Schema\.is\(|holdsOnlyDeclared\(|covers\(" -- abstract prove prove.ts ops/judge.ts residualJudge.ts pairs*.ts temporal*.ts transitionCommutes*.ts`; `git grep -n -E "reason: '|detail: '" -- readOnce.ts copyWalk.ts ops/eval.ts`.

### A value's read forms

**Kernel:** `nodeTree.ts`, `heldRead.ts`, `pathSchema.ts`, `path.ts`, `nodePaths.ts`.

A path carries how it reads each position, the environment first (`PathNode.forms`, `nodeTree.ts`): `'option'` where the Schema declares an `Option`, `'value'` where it declares none but admits one, `'exact'` where it admits none, `'storage'` where no Schema is carried (`nodeTree.ts`'s `HeldRead`; `docs/semantics.md`, "Reading what was written"). `formOf` and `readOf` (`pathSchema.ts`) derive the forms from a Schema; `formsInserted` and `formsJoined` (`nodeTree.ts`) carry them through a prefix or a join; `Path.make` (`path.ts`) and `prefix` (`nodePaths.ts`) build with them; `heldAt` and `formAt` (`heldRead.ts`) read by them. `forms` is optional and `formAt` reads a missing form as `'storage'`, so a path built without its forms compiles and reads by runtime shape: each *own copy* above is a module that builds or rebuilds such a path (#896), the class the fix-class audit calls "a path's read forms lost when a path is rebuilt". The guard is this row's detectors until W12 item 75 (a) makes the forms required and made only by a maker (`docs/design/metakit-construction-DESIGN.md` §3).

Which operand a partly known call keeps whole, so the Schema the operator writes through survives in what is left, belongs here rather than in a row of its own: it is the question of what a residual read still carries, and it has no answer of its own in the plan yet. Residualize (`keepReadOperand`) and the judge (`keptOperand`) each answer it, and their two predicates already differ (#897).

Not found by the detectors (candidates in #896): a path with no Schema built from another path's segments outside a rewriter arm (`abstract/stepCheck.ts`, `footprintWrites.ts`), and reflexivity concluded by `Node.key`, which ignores forms (`abstract/opsDecide.ts`, `abstract/opsRows.ts`, `abstract/lists.ts`, `prove/text.ts`).

**Other answers:** none.

**Searches:** `git grep -n -E "Node\.Path\(|\bPath\(\{" -- packages/metakit/src` (115 sites, each read for a `forms` field, a spread that carries one, a `Path` arm, and an `ast` other than `Option.none()`); `git grep -n -E "import .*\b(formAt|heldAt|formOf|readOf|formsJoined|formsInserted|schemaOf|HeldRead)\b"`; `git grep -n -E "\bforms\b|formAt|heldAt|HeldRead"`; `git grep -n -E "readsArgNodes\(|nodeListAst\("`; `git grep -n readsAlike`.

### Refusal and its order

**Kernel:** `nodeOps.ts`, `transitionStep.ts`, `ops/laws.ts`.

Evaluation declines to answer with a `Refusal` (`nodeOps.ts`), whose reason is one of `unsafe-integer`, `non-finite`, `ill-typed`, `unmatched`, `unportable`, `unsupported`, `failed`, `duplicate-key` and `ambiguous`. A refusal decides before null (`docs/semantics.md`, "Precedence & Evaluation Order"): `applying` (`nodeOps.ts`) gives a strict call's first refused operand, then the operator's own screen, then null, and `nullBesideUnrefused` (`ops/laws.ts`) is the same rule for a call partly known. A step refuses with `Refused` and its `Why` (`transitionStep.ts`), the reasons in the order of the step's stages; `Invalid` is the one that counts against the transition. Item 75 (d) puts the reasons, the stage each arises at and its blame into one table (`docs/design/metakit-construction-DESIGN.md` §4.3); until then each *own copy* above spells the reasons, or decides what `Invalid` means, by itself (#898).

**Other answers:**

- `historyMigrate.ts`: names why an upcast of a recorded command was refused (`UpcastRefused`), passing on the names of the step's refusals.
- `migrationTypes.ts`: a migration's own refusals (`MigrationWhy`), the reasons a migration's arm gives, which a migration's runner reports.
- `wholeCheck.ts`: the outcomes of a whole check (`Unreadable`, `Unavailable`), which a step's checking stage turns into its reason.
- `ops/arrIndex.ts`: an operator whose null rule is its own passes on its first refused operand itself, as `applying` does for a strict one.
- `ops/arrOps.ts`: the same, for the list operators whose null rule is their own.
- `ops/bool.ts`: the same, for `bool.and` and `bool.or`, which a decided operand settles before a refusal.
- `ops/eq.ts`: the same, for `eq.among` and the null-safe comparisons.
- `ops/foreignCall.ts`: the same, for a foreign call, before its implementation is looked up.
- `ops/rec.ts`: the same, for `rec.make`.
- `temporalBfs.ts`: stops an exploration on a defect (an `Invalid` step), as its option asks; it reads the blame #898 moves into the table.
- `temporalDiagnose.ts`: explains such a defect; the same.

**Searches:** `git grep -n -i -E "export (const|class|type|interface) \w*refus\w*" -- packages/metakit/src`; `git grep -n -E "\.find\((Node\.)?isRefusal\)"`; `git grep -n -E "'unsafe-integer'|'non-finite'|'duplicate-key'"`; `git grep -n -E "nulls === 'strict'"`; `git grep -n "'Invalid'"`; `git grep -n -E "'(UnknownMessage|GuardRefused|Evaluation|Unwritable|Unreadable|Unavailable|Unobservable)'"`.

### Numeric and text portability

**Kernel:** `nodeOps.ts`, `nodeText.ts`, `ops/nonFinite.ts`, `domain/text.ts`, `domain/wellFormed.ts`.

A value means the same in every reader only where every store can hold it (`docs/semantics.md`, "Precedence & Evaluation Order"): text holding a NUL is refused (`unportable`), because Postgres cannot store it; a lone surrogate is read as U+FFFD (`wellFormed`), as SQLite's and Postgres's drivers hold it; NaN is refused where an order or an equality is asked (`unordered`), and an infinity where a number is computed (`notFinite`, `ops/nonFinite.ts`); `-0` is `0`; an integer result outside the safe range is refused (`unsafe-integer`). `refusedForEquality` and `refusedForSet` (`nodeText.ts`) screen an operand for the first two; `domain/text.ts` and `domain/wellFormed.ts` are the Schema filters that declare text free of them. No NUL predicate is exported (`domain/text.ts`'s `holdsNul` is private), so each *own copy* above writes its own test (#899).

**Other answers:**

- `domain/id.ts`: an id type's Schema refuses a NUL in the ids it decodes, declaring what the type admits.
- `domain/orderedEnum.ts`: an ordered enum's Schema refuses a member holding a NUL, when the enum is defined.
- `domain/ordinal.ts`: an ordinal key's Schema refuses a NUL in the keys it decodes.
- `keyAdmission.ts`: whether a key Schema's literal can name a key at all, refusing one with a NUL or a lone surrogate when the key is defined.
- `languageReadiness.ts`: reports which targets can run a definition, naming a literal SQL would refuse.
- `passes/shape.ts`: whether a term may hold a NUL, read statically for a pass's shape.
- `propertyChecks.ts`: keeps text with a NUL out of the samples a law draws for an operation that refuses it.
- `graph/reachable.ts`: refuses a reference name holding a NUL or a lone surrogate, when a graph is defined.
- `temporalDiagnoseFacts.ts`: keeps text with a NUL out of the facts a diagnosis states.
- `keptSort.ts`: a kept sort refuses a NUL in a key it orders; kept views are not yet a column of this map, and their copy is listed in #899.
- `keptMap.ts`: a kept map refuses a lone surrogate in a key it holds; the same.

**Searches:** `git grep -n -F "\u0000" -- packages/metakit/src`; `git grep -n -E "uD800|uDC00|isWellFormed|LoneSurrogate"`; `git grep -n -E "includes\('\\\\0'\)"`; `git grep -c -E "isSafeInteger|MAX_SAFE_INTEGER|Number\.isNaN|Number\.isFinite|Object\.is\([^)]*-0"` (counted, not listed: too many shapes for a detector, see below); `git grep -n -E "unportable|isPortableRead|wellFormed" -- prove abstract`.

### Key identity

**Kernel:** `key.ts`, `keyCodec.ts`, `keyRow.ts`, `keyedList.ts`.

A key is a value of a key Schema (`Key.by`, `key.ts`; `docs/semantics.md`, "Keys and addresses"): two keys are one where `Key.equivalence` says so, their order is `Key.order`, and their text is one canonical JSON (`Key.encode`, over `keyCodec.ts`; `keyText` in `keyRow.ts` for a structured key, `-0` as `0` and a struct's fields by code unit). A keyed list reads a row's key with `rowKey` (`keyedList.ts`), as `eq.is` compares it (text well-formed, NaN and a NUL refused), and two rows that would hold one key are refused (`duplicate-key`). Each *own copy* above computes a key or makes that refusal by itself (#900).

**Other answers:**

- `nodeKey.ts`: a literal's text inside a term's key (`litKey`), which names a term, not a row.
- `conformanceValues.ts`: dedupes the values a conformance run draws (`valueKey`), by a text of its own that no reader stores.
- `temporalInputDraw.ts`: dedupes the inputs an exploration draws (`simpleKey`), keeping redacted values apart by id.

**Searches:** `git grep -n -E "export const (keyText|canonicalKey|keyOf|rowKey|keyString|encodeKey)\b|const (canonicalKey|keyText|litKey)\b" -- packages/metakit/src`; `git grep -n "duplicate-key"`; `git grep -n -E "import .*\b(rowKey|keyText|keyRowOf|keyFrom)\b"`; `git grep -n -E "keyText|rowKey|keyOf|duplicate-key|Key\.(equivalence|encode)" -- abstract prove`.

### Redaction and printing

**Kernel:** `redactedMarker.ts`, `valueScrub.ts`, `valueJson.ts`.

Where a secret was, MetaKit writes one marker, `REDACTED_MARKER` (`redactedMarker.ts`), in a stored history, a definition's JSON, a report and printed text. A printer reaches it through one funnel (`#882`): `valueScrub.ts` where a Schema is in scope, `safeJsonStringify` (`valueJson.ts`) where none is. `test/value-printers-census.test.ts` is the rule 32 ratchet for writing the marker; this row adds recognising it. Nothing in the kernel recognises the marker yet, so the history codec and the journal each test for it by hand, with two different rules (#901); the CLI prints a placeholder of its own, `'[Redacted]'`, which the census's pattern does not see (#902).

`isPlainSome` (`journalRedactNormalize.ts`) is not counted here: it recognises a plain `Some`, which is the absence kernel's question (an `Option`'s form, `loweredOption.plainOption`), not whether a place holds the marker. It belongs to the row for absence and the hold of a written null, and is #903.

**Other answers:**

- `guardExplainRedact.ts`: explains a guard that read a secret, withholding what it derived from it (the census's question for it).
- `historyEncode.ts`: writes a history's values to its wire form, replacing a runtime secret with the marker it imports.
- `historyRecord.ts`: records a step's writes into a history, the same.

**Searches:** `git grep -n -E "metakit/Redacted|REDACTED_ID|REDACTED_MARKER" -- packages/metakit/src`; `git grep -n -A2 "if (Redacted.isRedacted"`; `git grep -n -i -E "'\[redacted\]'|<redacted>"`; `git grep -n "_id === WIRE_REDACTED_ID"`.

### Equality of two values

**Kernel:** `nodeText.ts`, `loweredBase.ts`, `loweredScreen.ts`.

Two values are equal as `docs/semantics.md` ("Equality") says: text after its lone surrogates become U+FFFD, `-0` as `0`, an `Option` in either form by what it holds, a set as its canonical list, a held list as its rows, lists by element, plain records by their own keys, a `Date` by its time, a pattern by its text, an Effect data type by its own `Equal`; any other value is refused. `same` and `refusedForEquality` (`nodeText.ts`) are the answer evaluation reads; `same` (`loweredBase.ts`) and `equalityRefusal` (`loweredScreen.ts`) are its Effect-free mirror for compiled and loaded code, held to it by `test/equality-kernel.test.ts`. The referee every agreement test asks (`sameAnswer`, `ops/sameAnswer.ts`), the kernel's public door that a module outside it asks (a host batch's answers in `hostBatch.ts`, a child's reset to its start in `machineMake.ts`, a diagnosis's facts in `temporalDiagnoseFacts.ts`), and a key's Effect `Equivalence` (`ops/traits.ts`) read the same `same`; the referee's own laws are `test/same-answer-laws.test.ts`.

**Other answers:**

- `storedSame.ts`: whether two values are one stored value (`-0` apart from `0`, an Effect `Option` apart from its plain form, text by code unit), the second question rule 32 allows. It is asked where a missed change is lost: two orders of steps leaving one state (`pairsOutcome.ts`, `transitionWrites.ts`), and a kept view skipping a row's update (`keptDelta.ts`, `keptGroup.ts`, `keptOperators.ts`, `keptSort.ts`).
- `address.ts`: Effect's `Equal` for an address, by its node, for Effect code; no reader compares values by it.
- `kitRef.ts`: Effect's `Equal` for a kit reference, by what it names.
- `path.ts`: Effect's `Equal` for a path expression, by its node.
- `ops/core.ts`: Effect's `Equal` for an expression, by its node.
- `keyedList.ts`: Effect's `Equal` for a held list, for Effect code; readers compare a held list by its rows through the kernel.
- `migrationAst.ts`: whether two Schemas carry one annotation, a question about definitions, not values.
- `operationSchema.ts`: whether two operations declare one set of argument Schemas.
- `policyCompose.ts`: whether two policies carry one annotation or payload, a question about definitions.
- `mutantEquivalenceGoals.ts`: whether two literals make one term, so a mutant is syntactically its original.
- `ops/lawsForeign.ts`: whether a foreign operator's claim is unchanged since its snapshot, by what was stored.
- `passes/laws.ts`: whether two runs of a pass's law agree leaf for leaf (`-0` apart from `0`), a stored-exact question.
- `transitionObserve.ts`: whether an observed write changed a row's field, by what is stored.

**Searches:** `git grep -n -E "Equal\.(equals|equivalence|symbol)" -- packages/metakit/src`; `git grep -n -E "Object\.is\(\w+, \w+\)" -- packages/metakit/src`; `git grep -n -E "same[A-Z]\w* = \(" -- packages/metakit/src`.

## What the test checks, and what it cannot

`test/seams-map.test.ts` reads this page. It checks that:

- every row fills all thirteen columns, and every cell is made of the four kinds above;
- each *consumes* cell's reader imports the named export, as the import graph resolves it (through re-exports and namespace imports, never by searching text);
- each *refuses* cell's reader names the refusal;
- each *own copy* cell names an issue, and its modules still hold the copy, unless the cell is in flight or checked by review;
- each row's search finds no answer in `src` outside the row's kernel, its *own copy* cells and its *Other answers*.

The search is a short list of patterns per row, written out in the test: for absence, a null-write policy produced outside the kernel, a marker for a key left out, and a choice among the absence forms; for the step, three or more stage names listed together; for the domain, a `Schema.is` on a whole Schema, or the kernel's parts called, in the readers that answer about a domain; for equality, Effect's equality asked or given, or a two-parameter function comparing its own parameters by identity. A second answer that matches none of these is not found: a reviewer still asks "what else gives this meaning?" (rule 36). Whether an issue is still open, and whether a reader uses the export it imports for every case of the question, are checked by review.

For a value's read forms, the search is a hand-built path that drops its forms (in a rewriter's `Path` arm, or a copy of a path given new segments) or carries a Schema with none, and a rule for which operand a partly known call keeps whole; a path with no Schema built from another's segments outside a rewriter, and reflexivity by `Node.key`, are not found. For refusal, three or more of a step's or evaluation's reasons named together, a refusal class of its own, a refused operand passed on by hand (`args.find(isRefusal)`), and a test that a refusal is `Invalid`; a refusal order written as SQL is not found. For portability, a test of text for a NUL and a test for a lone surrogate; NaN, `-0` and the safe range are not searched, being tested in too many shapes. For key identity, a recursive function named for a key that writes JSON, and a `duplicate-key` refusal made by hand; a key read or compared without writing text is not found. For redaction, the marker or a placeholder written in code, a runtime secret replaced on the spot, and the marker recognised by its `_id`.

A model of a step's writes is not found by the step row's search: the Abstract checker's (`abstract/stepCheck.ts`, `abstract/afterWrites.ts`), the Z3 prover's (`prove/transition.ts`), `Machine.each`'s row patch (`machineEachFold.ts`) and the lowered machine door (`stepMachine`, `dispatched` in `loweredStep.ts`) each walk the writes in their own code, sharing no spelling with the stage list that a detector could look for, so those cells say *checked by review* (#906). The checker's and the prover's *consumes* of the reference step holds only for a False, which they replay; a True rests on their own model, which item 74's small-input agreement is to hold against the reference.
