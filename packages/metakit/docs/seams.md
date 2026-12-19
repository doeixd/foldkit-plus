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
| Absence and the hold of a written null | *consumes* `holdOptionAst` (`absenceShape.ts`) in `path.ts`<br>*consumes* `heldAt` (`heldRead.ts`) in `ops/eval.ts`<br>*consumes* `heldAbsence` (`absenceWrite.ts`) in `writeHolds.ts` | *consumes* `formAt` (`heldRead.ts`) in `compileNode.ts`<br>*own copy* in `loweredRows.ts` and `loweredBase.ts`, #887 | *consumes* `absenceOf` (`absence.ts`) in `bundleSlots.ts`<br>*own copy* in `bundleSlots.ts`, #880 (checked by review) | *consumes* `evalNode` (`ops/eval.ts`) in `ops/residualize.ts` | *consumes* `evalNode` (`ops/eval.ts`) in `ops/judge.ts` | *consumes* `absenceOf` (`absence.ts`) in `abstract/fits.ts`<br>*consumes* `absenceOf` (`absence.ts`) in `abstract/stepCheck.ts` | *consumes* `absenceOf` (`absence.ts`) in `prove/transition.ts`<br>*consumes* `absenceOf` (`absence.ts`) in `prove/shape.ts` | *consumes* `absenceOf` (`absence.ts`) in `sqlStatements.ts` | *consumes* `absenceOf` (`absence.ts`) in `sqlStatements.ts` | *consumes* `lowerUpdate` (`sqlStatements.ts`) in `drizzle.ts` | *consumes* `compileHoldPlan` (`writeHoldsOf.ts`) in `artifactDecode.ts` | *consumes* `absenceOf` (`absence.ts`) in `historyEscape.ts` | *does not meet*: prints a held value as it is held; decides no absence and writes nothing |
| A step's stages and their order | *consumes* `StepOrder` (`writeStepOrder.ts`) in `transitionStep.ts`<br>*consumes* `WriteOrder` (`writeStepOrder.ts`) in `transitionStep.ts` | *consumes* `StepOrder` (`writeStepOrder.ts`) in `compileLower.ts`<br>*consumes* `WriteOrder` (`writeStepOrder.ts`) in `compileLowerWriteChecks.ts`<br>*own copy* in `loweredBase.ts`, #889 | *consumes* `StepOrder` (`writeStepOrder.ts`) in `hostBatch.ts`<br>*own copy* in `hostBatch.ts`, #880 (checked by review) | *does not meet*: residualizes one term; runs no step | *does not meet*: judges one predicate; runs no step | *consumes* `stepWith` (`transitionStep.ts`) in `abstract/replay.ts` | *consumes* `run` (`transitionRun.ts`) in `prove/transition.ts` | *consumes* `StepOrder` (`writeStepOrder.ts`) in `sqlStatements.ts` | *consumes* `StepOrder` (`writeStepOrder.ts`) in `sqlStatements.ts` | *consumes* `lowerUpdate` (`sqlStatements.ts`) in `drizzle.ts` | *does not meet*: decodes a definition; the transition it gives steps through `Transition.step` | *consumes* `Why` (`transitionStep.ts`) in `historyWire.ts`<br>*consumes* `CheckingStages` (`transitionStep.ts`) in `historyWire.ts` | *does not meet*: prints the stage a refusal carries; orders nothing |
| The domain of an answer (`covers`) | *consumes* `copyRead` (`readOnce.ts`) in `ops/eval.ts` | *consumes* `copyRead` (`readOnce.ts`) in `loweredCopy.ts` | *does not meet*: claims no answer over a domain; a host checks each slot value against the profile and refuses one outside it | *does not meet*: gives a term, not an answer about every value of a Schema | *consumes* `evalNode` (`ops/eval.ts`) in `ops/judge.ts` (checked by review) | *consumes* `transitionCounterexample` (`abstract/replay.ts`) in `abstract/check.ts` | *own copy* in `prove/witness.ts`, `prove/transition.ts`, `prove/fn.ts`, `prove/implementsEmits.ts` and `prove/machineMigration.ts`, #891 | *does not meet*: reads the columns a table declares, which hold no accessor, cycle, hole, `Option` or undeclared key | *does not meet*: reads the columns a table declares, which hold no accessor, cycle, hole, `Option` or undeclared key | *does not meet*: renders SQL's lowering with the table's own columns | *does not meet*: decodes definitions and kept evidence; answers no goal about a state | *refuses* `HistoryDecodeError` in `historyCodec.ts` | *does not meet*: prints any value; answers no goal |

## The rows

Each row names its kernel: the modules that hold the one answer. Under it, *Other answers* lists each place outside the kernel that the row's search finds and that answers a different, narrower question, with that question; an entry leaves the list only by moving onto the kernel or by a decision row (rule 32). *Searches* quotes what was searched to fill the row.

### Absence and the hold of a written null

**Kernel:** `absence.ts`, `absenceShape.ts`, `absenceWrite.ts`, `absent.ts`, `heldRead.ts`.

A field holds no value in one of four ways (an `Option.none()`, a `null`, a key left out, a held `undefined`), and every one reads as `null` (`docs/semantics.md`, "No value"). `absenceOf` (`absence.ts`) says which of the four a field's Schema admits and what a write of `null` does there (`nullWrite`); `absentWriteOf` (`absenceShape.ts`) says what a written `null` stores at a place, and `heldAbsence` (`absenceWrite.ts`) what it stores given what the place holds, the one decision `holdOptionAst` (`absenceShape.ts`) and a hold plan's `Absence` step (`writeHolds.ts`) both take; `Absent` (`absent.ts`) is the value an opaque body gives to leave a key out; `heldAt` (`heldRead.ts`) reads a held value in its declared form. The Schema-side questions this kernel answers (`Option.isOption`, `SchemaAST.isOptional`, `isNull`, `isUndefined`) have a ratchet of their own, `test/absence-boundary.test.ts`; this row's search looks for a second answer to what a written `null` stores.

**Other answers:**

- `passes/shapeSchema.ts`: marks a key left out among the values it enumerates for a pass's shape, a local marker that is never stored.
- `temporalInputDraw.ts`: marks an optional key a drawn input leaves out, a local marker that is never stored.

**Searches:** `git grep -n -E "from '\.+/(absence|absenceShape)(\.js)?'" -- packages/metakit/src`; `git grep -n -E "\.(nullWrite|absentWrite|omitsNull)\b|absentWriteOf|'whereAbsent'"`; `git grep -n -i -E "Symbol(\.for)?\('[^']*(absent|leftout|omit)"`; `git grep -n -E "'omit'"`; `git grep -n -E "leftOut|absentWrite|holdOptionAst|'omit'|SchemaAST\.isOptional|isNull\(|isUndefined\(|readAbsent" -- writeHold*.ts lowered*.ts compile*.ts heldForms.ts heldRead.ts bundleSlots.ts hostBatch.ts`; `git grep -n nullable -- bundle*.ts host*.ts`.

### A step's stages and their order

**Kernel:** `writeStepOrder.ts`, `transitionStep.ts`.

A step checks its input and supplied values, copies the state, evaluates the guard, the write values and the emits, applies the writes and checks what they left, in that order (`docs/semantics.md`, "A step"). `StepOrder` and `WriteOrder` (`writeStepOrder.ts`) list the order once; `stepWith`, `Why` and `CheckingStages` (`transitionStep.ts`) are the reference step, its refusals and the stages that check a whole Schema. A reader that runs a step walks these lists, so its first refusal is the reference's.

**Other answers:**

- `historyMigrate.ts`: names why an upcast of a recorded command was refused (`UpcastRefused`), passing on the names of the step's refusals; it orders no stage. It belongs to the row for refusal and its order, which the map has not reached yet.

**Searches:** `git grep -n -E "from '\.+/(writeStepOrder|writtenStage|transitionStep|writeStepChecks|stepCheck|wholeCheck)(\.js)?'" -- packages/metakit/src`; `git grep -n -E "'(WriteValues|EmitValues|Writes|Written|InsideOption|MissingParent|Mutate|Guard)'"`; `git grep -n -i -E "stage|StepOrder|Why\b" -- vitestMatchers.ts valueScrub.ts provePretty.ts historyPretty.ts`.

### The domain of an answer (`covers`)

**Kernel:** `abstract/replay.ts`, `wholeCheck.ts`, `readOnce.ts`.

An answer is claimed for every value the Schema admits that is plain data in its declared form (`docs/semantics.md`, "What a reader's answer covers"). `covers` (`abstract/replay.ts`, built on `checkOfType` and `holdsOnlyDeclared` in `wholeCheck.ts`) says whether a value is one; evaluation refuses the values outside it that it reads (an accessor, a cycle, a hole in a list) through `copyRead` (`readOnce.ts`).

**Other answers:** none.

**Searches:** `git grep -n -E "\bcovers\b|domainCheck|holdsOnlyDeclared" -- packages/metakit/src`; `git grep -n -E "replayFalse|checkOfType|holdsOnlyDeclared|onExcessProperty"`; `git grep -n -E "Schema\.is\(|holdsOnlyDeclared\(|covers\(" -- abstract prove prove.ts ops/judge.ts residualJudge.ts pairs*.ts temporal*.ts transitionCommutes*.ts`; `git grep -n -E "reason: '|detail: '" -- readOnce.ts copyWalk.ts ops/eval.ts`.

## What the test checks, and what it cannot

`test/seams-map.test.ts` reads this page. It checks that:

- every row fills all thirteen columns, and every cell is made of the four kinds above;
- each *consumes* cell's reader imports the named export, as the import graph resolves it (through re-exports and namespace imports, never by searching text);
- each *refuses* cell's reader names the refusal;
- each *own copy* cell names an issue, and its modules still hold the copy, unless the cell is in flight or checked by review;
- each row's search finds no answer in `src` outside the row's kernel, its *own copy* cells and its *Other answers*.

The search is a short list of patterns per row, written out in the test: for absence, a null-write policy produced outside the kernel, a marker for a key left out, and a choice among the absence forms; for the step, three or more stage names listed together; for the domain, a `Schema.is` on a whole Schema, or the kernel's parts called, in the readers that answer about a domain. A second answer that matches none of these is not found: a reviewer still asks "what else gives this meaning?" (rule 36). Whether an issue is still open, and whether a reader uses the export it imports for every case of the question, are checked by review.
