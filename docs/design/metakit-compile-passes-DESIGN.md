# Compile as a pipeline of typed lowering passes

**Status: designed, 2026-12-07. Nothing here is built yet except what is marked built.** A design note for [the MetaKit plan](./metakit-PLAN.md), stage 1. It answers the maintainer's question of 2026-12-07, "compile could be a pre-constructed flow of lowerings?", and ends with proposed decision rows and W12 items. Each claim carries one mark: *built* (in the source at `65ee6d43d`), *measured* (a probe or test gave the number, named beside it), *designed* (this note proposes it) or *idea* (worth recording, not proposed for building).

## The problem: every path works out the same facts again

MetaKit turns one definition (an expression, a transition, a machine) into several other things: an answer from the evaluator, a plain JavaScript step for a page (`Compile`), SQL text (`@doeixd/metakit/sql`), a Z3 query (`/prove`), a smaller expression under known values (`Expr.specialize`), and a change plan (`/change`). Each of these readers must know the same facts about the definition before it can write anything. Where does a keyed list or an `Option` live in the state, and how is it rebuilt after a write? Can this node refuse? Is this number an integer? In what order does a step check its input, its guard, its values and its writes?

Today each reader works those facts out for itself, from the Schema, while it writes its output. `Compile` asks the Schema where `Option`s and keyed lists are in the middle of writing a JavaScript call (`compileNode.ts`, `compileRows.ts`, `compileScope.ts`). The SQL lowering asks whether a node may hold NUL or be NaN in the middle of writing SQL (`sqlShapes.ts`). Change plans ask whether a path is an integer in their own walk (`changeLinear.ts`).

Two readers that work out one fact two ways disagree at the edges, and that is what the soundness passes of 2026-12-06 and 07 found again and again (*measured*, by reading the 170 headings of the 19 `probes/soundness-*.md` reports):

- 75 headings name a held form (an `Option`, a declared set, a keyed list, a hold plan) that one path rebuilt and another dropped: `Transition.step` against `Compile`, against `Machine.applyObserved`, against `Machine.each`, against `Rec.make`.
- 27 name `Compile` or the lowered runtime disagreeing with `Transition.step`.
- 21 name a shape fact (may refuse, may be NaN, may hold NUL, the operand's kind) that one reader read differently from evaluation.
- 8 name `-0` normalized by one reader and not another.
- Two name the refusal order of a step (`Machine.each` against `semantics.md` §6).
- The item 3 review's one High was the same pattern: `exact` decided "integer" its own way, wrongly ([`review-item3-2026-12-07.md`](./metakit/probes/review-item3-2026-12-07.md)).

Each was fixed where it was found, and the fixes that held were the ones that made two paths share one thing. The fifth footprint pass found the in-process `Compile` step and the printed one disagreeing (H3 to H5); commit `7c28d1e2b` made both run the same lowered tree (`executeModule` and `printModule` over one `J.Module`, *built*), and that class of finding stopped. Row 175's "one hold plan" did the same for writes, and `observedPlanOf` is now derived from it (`transitionObservePlan.ts:131`, *built*).

So the problem is not that MetaKit lacks a compiler. It is that the facts a definition's readers need are computed in many places, tangled with the code that writes each reader's output, and nothing holds each place to the reference on its own.

## The idea: lowering is a list of small typed steps, and facts are one of them

Lowering a definition becomes a fixed list of small steps, each a value that takes one representation and gives the next. A step is called a **pass**. Each pass states the law that relates its input to its output, so one generated test per kind of law checks every pass of that kind. The facts every target needs are computed by one pass, early, and handed to every later pass as data; a target's own passes read those facts and never walk a Schema.

A **pipeline** is a value too: the passes in order. `Compile.transition` becomes "run the JavaScript pipeline on this transition"; the SQL lowering becomes "run the SQL pipeline". The two share every pass up to the point where JavaScript and SQL differ.

This follows rule 8 (no second tree or evaluator for expressions), as item 20 reads it: the authored term, its residual and a target's plan are stages of one program, not three trees. A pass between two stages of the term rewrites the term, and the target's tree appears only at the end.

## What a pass is

A pass is a typed value with five parts (*designed*):

- **Its name and version**, written once where the pass is defined (rule 22). Elsewhere the pass is referred to by the value.
- **Its input and output representation**, as types. A pipeline whose passes do not chain fails to compile on the line that adds the wrong pass.
- **Its run.** A pure function returning `Result<Out, Refused>` (rule 11). A pass that asks a service (a decider, an `EvidenceStore`) returns `Effect<Out, Refused, R>`, and a pipeline holding one is an `Effect` whose requirements are the union of its passes'.
- **Its law**, one of four kinds (below), as a value the harness reads.
- **What it costs a page:** nothing, at build. Passes run where the definition is built (in the process, or in the `loadables()` plugin); a page receives only the output and the runtime it calls (`@doeixd/metakit/lowered`). Each pass is a module of its own (rule 29), so a pipeline imports only its passes: the JavaScript pipeline never imports SQL.

A sketch, not compiled:

```ts
interface Pass<In, Out, E = never, R = never> {
  readonly name: string
  readonly version: number
  readonly law: Law<In, Out>
  readonly run: (input: In) => Result.Result<Out, Refused> | Effect.Effect<Out, Refused, R>
}
const pipeline = Pipeline.make(Specialize.under(facts), Normalize.pass, Annotate.pass, Js.lower, Js.print)
```

### The four laws

Each law is a way to compare a pass's input with its output on the same generated environment. The harness for each is written once.

| Law | Passes it holds | What the generated test compares |
|---|---|---|
| **Same** | A term rewritten into a term | `evalNode` of both: the value, null, or the refusal and its reason |
| **Sound** | A fact attached to a term | The fact holds on every generated run; it may be weaker, never wrong |
| **Runs** | A term lowered to a target's tree | The tree run by the target's executor, against `evalNode` or `evaluateStep` |
| **Prints** | A tree written as text | The text loaded as a page or database loads it, against running the tree |

*Same* is checked only on environments the input's receipt admits: a pass that specializes under a Schema fact (item 20) equals the reference only where that Schema holds, and the receipt says so. *Sound* is rule 1's "an analysis may only weaken toward `Unknown`": a fact that says "cannot refuse" is checked by finding no refusal; a fact that says "may refuse" is never wrong. *Runs* and *Prints* are what `test/lower.test.ts` already does end to end for `Compile` (*built*): the printed module imported from a file, the in-process step, and `evaluateStep` agree over 12 seeds of 250 steps.

Laws compose by chaining: if each pass keeps its law, the pipeline keeps the reference's answer. That holds only if each pass was tested on inputs like the ones the pass before it gives. So the per-pass tests find *where* a disagreement is, and one end-to-end test per pipeline stays the verdict (rule 24).

## The representations, and what stays stable between passes

There are four, and only the last two are new to any one target (*designed*):

1. **The term** (`Node.Node`, with a transition's or machine's parts around it). The authored definition, and every rewrite of it. No new node kind (rule 8).
2. **The term with its facts.** The same term, plus a table of facts about it. It has no tree of its own: a fact is looked up by the node it is about. It is a branded type (`Annotated<D>`), so a pass that rewrites terms cannot be placed after it, and the facts can never be stale.
3. **A target's tree.** `J.Module` for JavaScript (`compileJs.ts`), `ReadonlyArray<SqlPiece>` for SQL (`sqlPieces.ts`), Z3 terms for the prover (`prove/lowerTypes.ts`). Each target owns its tree, as each owns it today.
4. **The output:** source text, SQL text with its parameters, a Drizzle `SQL` value, or a function in the process.

What stays stable is the term and the fact table's keys. A fact is keyed by the definition root it was asked under (a transition, or one arm of a machine, since two arms can share a node and read different input Schemas) and the node's identity. Node identity is enough within one root: a node is immutable, and a read bound inside a fold carries its binder (`Node.Binder`), which carries the fold's source. Where facts must be shared across roots (two values holding one part, as row 198 shares proofs), the node's structural key (`nodeKey.ts`, *built*) keys them.

The table is filled lazily and remembered. A target asks for a fact; the first ask computes it, and later asks read it back. So a fact nobody asks for costs nothing, which matters for build time.

**Rejected: a MetaKit-level intermediate language between the term and the targets** (a "middle IR" of loads, stores and loops, or a normalized step language). The soundness findings came from facts worked out twice, not from the lack of a second tree. A second tree would be one more representation every reader must agree on, which is the problem again. If two physical targets (WebAssembly and typed-array JavaScript, say) later share a lowering, that is a tree owned by those targets, admitted with its two consumers (§4.3), not a MetaKit term.

## The passes

The pipeline has five phases in a fixed order, and the types hold the order (*designed*).

### Phase 1: rewrite the term (law *Same*)

- **Specialize under facts.** `Expr.specialize(expr, partial, { facts })` (item 20, *built*) as a pass: values that are known and Schema facts shrink the term, and the receipt goes forward as the domain later passes are tested on. The SQL lowering already does a pass of this kind without naming it: `lowerUpdate` and `lowerWhere` call `residualizeNode(node, { input, supplied: {} })` before writing SQL (`sqlStatements.ts:132`, `:150`, `:572`, *built*).
- **Normalize.** Canonical literals: `-0` to `0`, `undefined` to `null`, as evaluation reads them. Today `Compile` (`compileNode.ts:544`), the residualizer (soundness H4 of 2026-12-06) and SQL each do this themselves. A literal canonicalized once cannot be missed by the next reader. Normalize is idempotent, and its harness checks that too.
- **An author's rewrite** (from the kit, below).

The brief that asked for this note put the hold plan, keyed sources and refusal order under "normalize". They are facts, not rewrites: a fact cannot be checked by comparing two terms' answers, so they go to phase 2, where their law is *Sound*.

### Phase 2: annotate (law *Sound*)

One pass, `Annotate`, turns the term into the term with its facts. Each kind of fact is a module, imported by the targets that ask for it (rule 27's shape). Only facts about the term's *meaning* are shared. How a target represents a value (a Postgres parameter cast, a SQLite collation, a plain `Option` on a page) stays in that target.

| Fact | What it answers | Today, worked out in |
|---|---|---|
| **Held** | Where `Option`s, sets and keyed lists are; how a write rebuilds them | `compileScope.ts`, `compileRows.ts`, `writeHoldsOf.ts`, `sqlPresence.ts` |
| **Shape** | May it refuse, be NaN, hold NUL; its kind; is it an integer | `sqlShapes.ts`, `sqlOperandKinds.ts`, `changeLinear.ts` |
| **Footprint** | What a step writes and what a value reads | `footprint.ts`, `footprintWalk.ts` |
| **Schedule** | The order a step evaluates and refuses in (`semantics.md` §6) | `compileLower.ts`, `transitionStep.ts`, `sqlStatements.ts`, `machineEach*.ts` |
| **Plans** | What a step does to each derived value: `Keep`, `KeepWhile`, `Update`, `Evaluate` | `change*.ts` |

**Held** is row 174's one boundary and row 175's one hold plan, given one place every reader asks. `compileHoldPlan` (`writeHoldsOf.ts:382`) already is the plan; what moves are the walks around it that each reader wrote: `walkAstOptions`, `astHoldsSet`, `listElementAsts`, `fieldAstsOf`, `keyedByOptionField`, `keyedSourceOf`, `sourceAsts`, `refuseInsideKeyed`, `nodeHasOptionKey`, `rowNodeHasOptionField`, and SQL's `presence` and `fieldsOf`. Its law: the value a step's write holds, run through the plan (`applyHoldPlan`), equals what `Transition.step` stores, on generated states.

**Shape** gathers what the SQL soundness passes found screened wrongly (sql2 H2 and H3, sql3 H9, sql4 H5 and H6, sql5 H1 and H2) and what `exact` got wrong. `exact` and `integral` already are one predicate by Schema evidence since row 199 (*built*); the pass gives SQL's `isBoundedSafe` and `integerArithmetic` the same answer. Its law: a node said not to refuse never refuses; a node said to be a number gives a number or null; a node said to be an integer gives an integer or null.

**Schedule** is `semantics.md` §6 as a value: for one transition, the input check, the supplied check, the guard, each write's value in order, each emit with its `when` and fields, then each write's checks and its application. `Compile`'s `lowerStep` writes that order by hand (`compileLower.ts:319-359`); so do `Transition.step` and SQL's `lowerUpdate`; and `Machine.each` got it wrong twice (machine H5, machine2 H4). With a schedule, a target walks the list. Its law: the first refusal a target's tree gives is the one `evaluateStep` gives, on generated steps where two parts refuse.

**Plans** is `Change.plans` (rows 197 to 199, *built*) as a fact. It is the one fact whose pass is an `Effect`, since a decider can be handed in. Its law is the one `item3-soundness.test.ts` already holds (*built*): following a plan with `Change.next` gives what evaluating does, on every generated step where a plan claimed something (147,019 steps, *measured*). An `Update(Term)` carries a term (`by`), and that term goes through phase 1 and phase 3 like any other: lowered to JavaScript, `next` for a plan is a plain addition, a comparison or nothing. Lowering a plan's `next` is for when MetaKit UI places derived members (row 199, F), so this note records it and does not schedule it (*idea*).

### Phase 3: lower to the target's tree (law *Runs*)

The target's own code, now reading facts instead of Schemas:

- **JavaScript.** `lower` in `compileNode.ts`, `lowerRows` in `compileRows.ts`, `lowerStep` in `compileLower.ts` and `admits` in `compileCheck.ts` keep their emission. `Unit` and `Scope` (`compileScope.ts`) keep the module being written (imports, constants, helpers, temporaries). `plainLiteral` (`compileHeld.ts`) stays: an `Option` as a plain tagged object is JavaScript's representation. The `calls` table of runtime functions (`compileNode.ts:39`) stays in the target, as rule 27 lets a reader hold the table it needs.
- **SQL.** `lowerNode`, `sqlOperators.ts`, `sqlBuilders.ts`, `sqlRefusal.ts`, `sqlRelatedRows.ts`, `sqlIntegerDivision.ts`, `sqlMulScaled.ts` and `sqlHas.ts` keep their emission. `knownRefusal` keeps writing the refusal screens, and reads *may refuse* from Shape.
- **Z3** (`prove/lower*.ts`) is the third target. Its *Runs* law is one-sided: a proof must never be contradicted by evaluation, as rule 24 already says.
- **The prepared interpreter** (`interpreterPrepare.ts`, closures in the process) is a fourth, with an executor and no printer.

A target collects every part it cannot lower before failing, so one refusal names them all, rather than the first one thrown.

### Phase 4: rewrite the target's tree (law *Runs*, against the tree before)

Target-local clean-up that `Compile` does inline today: hoisting constants and writing each helper once (`hoist`, `helper` in `compileScope.ts`). Optional; a target may have none.

### Phase 5: print or run (law *Prints*)

One tree, more than one ending, as both targets already have (*built*): `J.Module` is printed (`printModule`) and run in the process (`executeModule`); SQL pieces are rendered as text (`sqlText.ts`) and as Drizzle `SQL` (`drizzle.ts`). The *Prints* law is what made `7c28d1e2b` hold: the two endings of one tree agree.

## Today's code, pass by pass

| Today | Becomes |
|---|---|
| `compileStep.ts` (`transition`, `machine`, `expr`) | Each runs the JavaScript pipeline; public signatures unchanged |
| `compileLower.ts` order of the step | Reads Schedule |
| `compileLower.ts`, `compileNode.ts`, `compileRows.ts` Schema walks | Held and Shape facts |
| `compileScope.ts` `Unit`, `Scope`, `use`, `hoist` | Stays: JavaScript lowering state |
| `compileScope.ts` `walkAstOptions` and the AST walkers | Move to the Held fact module |
| `compileScope.ts` `Unlowerable` | One `Refused` shape for every target |
| `compileJs.ts` `printModule`, `executeModule` | Phase 5, unchanged |
| `sqlStatements.ts` `residualizeNode` calls | Phase 1, specialize |
| `sqlShapes.ts`, `sqlOperandKinds.ts` general parts | Shape fact |
| `sqlShapes.ts` dialect parts (`postgresType`, casts) | Stay in SQL |
| `sqlPresence.ts` | Held fact |
| `sqlPieces.ts` `SqlUnsupportedError` | One `Refused` shape |
| `sqlText.ts`, `sqlRender.ts`, `drizzle.ts` | Phase 5, unchanged |
| `sqlStoredCompile.ts` compiler identity | The pipeline's identity |
| `change*.ts` | The Plans fact; `Change.plan` and `Change.next` unchanged |
| `footprint*.ts` | The Footprint fact; `Transition.footprint` unchanged |

`sqlStoredCompile.ts` keys stored SQL by the definition's executable hash and the compiler's identity (*built*). A pipeline's identity is the list of its passes' names and versions, so any pipeline's output can be stored and found the same way: a changed pass recompiles exactly what it lowered (C6).

## How agreement tests are written once and generated

The harness has one function per law (*designed*): `Law.same`, `Law.sound`, `Law.runs`, `Law.prints`. Each takes the pass and draws its inputs from the tables the tests already share: the row 78 shapes (`shapes` in `conformanceSamples.ts`, counted by `test/support/shapes.ts`), the conformance values, and the corpus definitions. Each counts what it drew, and fails when a shape was drawn zero times, as rule 24 asks. A fact kind supplies one check function (does this fact hold of this outcome); a target supplies its executor and its loader. Nothing else is written per pass.

Two things come from this that are hard to get today:

- **A disagreement names its pass.** `Pipeline.trace(pipeline, input)` runs every stage on one failing input and checks each stage's law in order; the first law that fails is the pass at fault. A soundness report's triage ("is this the hold plan, the lowering or the printer?") becomes one call.
- **The inventory gains a row per pass.** Each pass that answers is an answering reader under rule 24, with the generated test that holds it.

The end-to-end tests stay as they are: `lower.test.ts`, `lower-option.test.ts`, the SQL conformance tests and the change soundness property. Their mutation specs follow the code where it moves; no assertion is weakened.

## Order and composition: a pipeline is a value

`Pipeline.make(...passes)` checks at compile time that each pass's output is the next one's input. The phases come from the types: a term-rewriting pass takes a term, `Annotate` takes a term and gives `Annotated`, a target's lowering takes `Annotated`. So a rewrite cannot run after the facts were computed, and no fact is ever stale (*designed*).

Within phase 1, any order is sound, since every pass keeps *Same*; order changes only how small the term gets. The standard order is specialize, then normalize, then the author's rewrites. There is no fixpoint loop and no automatic ordering by declared dependencies: either would make build time hard to predict, and four phases do not need one.

Targets share the front. The JavaScript and SQL pipelines are the same value up to `Annotate`, written once (`Pipeline.front`), with each target's passes after it. A new target (WebAssembly, Nix, a Reffect host) is a lowering pass and an ending, and inherits the rest with its tests.

A pipeline can also be chosen by a Layer: a `Compiler` service holding the pipeline lets a test, a server and a build pick differently, as row 150 put it ("or provide it as a layer or a service"). On a page nothing is looked up: the emitted page imports its modules directly (row 150, point 2).

**Build time.** Lowering a machine today takes 0.45 ms for `Checkout`, 0.71 ms for `HandCart` and 1.25 ms for the states `Cart`, and printing the `Cart`'s module 7.3 ms in all (*measured*: median of 200 runs, `packages/metakit/.rcompilepasses/p1-build-profile.ts`, Node 26.5, Windows). A pass boundary adds a function call and a lazily filled table; computing a fact once where three readers computed it can only remove walks. The first item holds the ratio of `Compile.machine(Cart)`'s time after the change to before at 1.2 or less.

## Extending it through the kit

An author of a language on MetaKit (W12 item 59, `@doeixd/metakit/kit`) can add two things (*designed*):

- **A rewrite pass.** `Pass.rewrite({ name, run })` over terms, placed in phase 1 by reference to another pass (`Pipeline.after(Normalize.pass, myPass)`, rule 22). Its law is *Same*, so the author gets `Law.same` for free: their rewrite is held to evaluation on generated environments with no test written by hand. The Billing example (`examples/metakit/src/billing/`) is its first consumer.
- **A target lowering for a custom operation**, carried on the operation as its SQL lowering already is (`lowering(op, { postgres, sqlite })` in `@doeixd/metakit/operation/sql`, *built*). For JavaScript, today `Compile` refuses every custom operation (`compileNode.ts:329`). A lowering that names the module and export of the operation's function lets the printed step import it, as `loadables()` already learns where a handler came from (*idea*; it needs the plugin's module map).

An author never builds `J.Module` or `SqlPiece` by hand: those are each target's own tree and stay internal.

## What it breaks, and how large it is

What stays: every answer, every hash, the corpus, the `Node` type, the signatures of `Compile.transition`, `Compile.machine`, `Compile.expr`, `Sql.toWhere`, `Sql.toUpdate`, `Change.plan` and `Change.next`, and the lowered runtime a page loads.

What breaks:

- **One refusal type.** `Compile.Unlowerable`, `SqlUnsupportedError` and the prover's `Unsupported` become one `Refused` with the target, the pass, the part, the reason and the fix (rule 6). Callers that catch one by class change.
- **A new build-side entry**, `@doeixd/metakit/pass` (`Pass`, `Pipeline`, `Law`), its own module and entry (rule 29), never on a page.
- **Code moves** (sizes estimated by reading). About 1,000 lines of Schema walks leave `compileScope.ts`, `compileNode.ts`, `compileRows.ts` and `compileLower.ts` (2,309 lines together today), and about 700 general lines leave `sqlShapes.ts`, `sqlOperandKinds.ts` and `sqlPresence.ts` (1,106 lines), into the fact modules. Mutation specs whose anchors move are rewritten with them (`lower.mutations.ts`, `lower-option.mutations.ts`, the SQL specs).
- **Stored SQL is compiled once more**, since its key becomes the pipeline's identity; the store is keyed, so nothing stale is served.

The work is seven W12 items below, in order; the first two carry most of the risk, the rest are each about the size of one soundness pass's fixes.

## How it relates to W6 step 3 and to RFC #751

**W6 step 3** asks for the target contract, written once from the three readers that lower today (SQL, JavaScript, Z3): what a target supplies (its tree, its printer, a refusal naming the part, its runtime and version, a lowering per operator beside the operator) and the test that holds it. This note is that contract given types. A target is a phase 3 pass, optional phase 4 passes, one or more phase 5 endings, a runtime entry with its version, and an executor for its *Runs* law. W6 step 3's page should be written as the documentation of that type, and its findings (the three refusal types; SQL and JavaScript each walking Schemas privately) are the work of items B to F below.

**RFC #751** (schema-derived sizes and resources, physical layouts, WebAssembly) draws the same arrow: a logical term, then analysis, then a specialized plan, then a physical tree, then a binary with its manifest. It asks not to create three public tree hierarchies and to extend `Compile` instead. In this design its analyses (cardinality, sizes, layouts, bounded work) are new fact kinds in phase 2, read only by the targets that need them; its specialized plan is phase 1 and the Plans fact; its physical tree is a WebAssembly target's own. Nothing in #751 is scheduled by this note: it is research for stage 3's order, and the pipeline only means that a WebAssembly target, when built, changes no front pass.

## Recommended decisions

Proposed rows; the coordinator numbers them (the register ends at 199).

**Row A. Is there a MetaKit representation between the term and a target's tree?**
- *Decision:* no. The term, then the term with a table of facts, then each target's own tree.
- *Options:* a shared middle language (loads, stores, loops); a normalized step language; the term plus facts.
- *Why:* the defects found came from facts worked out twice, which facts computed once fix; a second tree is one more thing every reader must agree with (rule 8).
- *Would change it:* two targets that must share a lowering below the term; then they own a shared tree, admitted with its two consumers.

**Row B. What is a pass, and what is a pipeline?**
- *Decision:* a pass is a typed value (name, version, input and output types, a run returning `Result` or `Effect`, one of four laws). A pipeline is a value listing passes, typed so each output feeds the next.
- *Options:* plain function composition; a pass manager that orders passes by declared needs; Layers only.
- *Why:* a value can be inspected, versioned (the store's key), traced stage by stage and tested by law; plain composition gives none of these, and a pass manager makes build time hard to predict.
- *Would change it:* a measured build where the pass boundaries cost more than 20% of lowering.

**Row C. Where do facts live, and when are they computed?**
- *Decision:* one `Annotate` phase after every term rewrite. Facts are filled lazily, remembered per definition root and node, one module per fact kind. Only facts about meaning are shared; representation stays in the target.
- *Options:* eager annotation of everything; facts recomputed by each target (today); facts stored on nodes.
- *Why:* facts after all rewrites are never stale; lazy filling keeps a fact nobody asks for free; facts on nodes would change `Node` and its hash.
- *Would change it:* a fact that must be asked before a rewrite (then that rewrite moves after `Annotate` with a law of its own).

**Row D. One refusal for every pass and target.**
- *Decision:* `Refused { target, pass, at, detail, fix }` replaces `Compile.Unlowerable`, `SqlUnsupportedError` and the prover's `Unsupported`; a target reports every part it cannot lower at once.
- *Options:* keep three types; a shared interface they each implement.
- *Why:* rule 5 asks "supported?" as one question with one answer shape, and rule 6 asks a refusal to name the target and the fix; three types are three ways to say one thing.
- *Would change it:* a caller that needs the target-specific detail typed (then `detail` becomes the target's tagged union inside the one shape).

**Row E. Agreement is written once per law, and a pipeline is checked stage by stage.**
- *Decision:* one harness per law (*Same*, *Sound*, *Runs*, *Prints*) drawing from the shared shapes table; `Pipeline.trace` names the first stage whose law fails; the end-to-end tests stay the verdict.
- *Options:* end-to-end tests only (today); hand-written tests per pass.
- *Why:* most soundness findings were two paths disagreeing, and a per-stage law says which path; transitivity alone is not a proof, so the end-to-end test stays.
- *Would change it:* a law that cannot be stated for a pass (then that pass is not admitted until it can).

**Row F. Normalize is term rewriting only; the hold plan, keyed sources and refusal order are facts.**
- *Decision:* phase 1's normalize canonicalizes literals; Held, Shape, Schedule are phase 2 facts with *Sound* laws.
- *Options:* the brief's grouping (all under normalize).
- *Why:* a fact cannot be checked by comparing two terms' answers; putting it in a rewrite pass would leave it with no law.
- *Would change it:* a canonical form that is itself a rewrite (`Eq.in` and its kin, row 174 point 4, are merged at the constructor and need neither).

**Row G. W6 step 3's target contract is the `Target` type of this note.**
- *Decision:* the page documents the type (a lowering pass, optional tree passes, endings, a runtime and version, an executor), and the three readers become its instances.
- *Options:* a prose contract first, types later.
- *Why:* a contract the compiler checks cannot drift from the three readers; the Reffect host is then written against a type.
- *Would change it:* a target whose output is not a tree with an executor (a remote host answering in batches may need a batched executor, which W6 step 3 decides).

## Proposed W12 items

The coordinator numbers them (W12 ends at 60). Each is ordinary builder work after its row is accepted; A and D are judgement where the source disagrees with this note.

**Item A. Passes and pipelines, with the JavaScript pipeline first.**
- *What:* `Pass`, `Pipeline`, `Law` and `Refused` (row D) in a build-side entry; `Compile.transition`, `machine`, `machineClient` and `expr` run as a pipeline; no fact moves yet, so `Annotate` is empty and phase 3 still walks Schemas.
- *Files:* new `src/pass.ts`, `src/pipeline.ts`, `src/passLaws.ts`, `test/support/passLaws.ts`; `compileStep.ts`, `compileScope.ts`; `package.json` exports; `metakitBudgets.test.ts`.
- *Done when:* `lower.test.ts` and `lower-option.test.ts` pass unchanged; `Law.runs` and `Law.prints` are generated for the JavaScript pipeline; `Pipeline.trace` names the stage of a planted fault in a test; `Compile.machine(Cart)` takes at most 1.2 times its old time; the lowered page bytes are unchanged.

**Item B. The Held fact.**
- *What:* the Schema walks of `compile*.ts` and `sqlPresence.ts` move into one fact module over `compileHoldPlan`; `Compile`, SQL presence and `observedPlanOf` ask it.
- *Files:* new `src/factsHeld.ts`; `compileScope.ts`, `compileNode.ts`, `compileRows.ts`, `compileLower.ts`, `sqlPresence.ts`, `transitionObservePlan.ts`.
- *Done when:* no `compileNode.ts`, `compileRows.ts` or `compileLower.ts` imports `SchemaAST`; `Law.sound` for Held holds against `Transition.step` on generated states and draws every held-form shape; the soundness reports' held-form findings are each a drawn shape that passes; mutation specs follow.

**Item C. The Shape fact.**
- *What:* may refuse, NaN, NUL, kind and integer, read by SQL, `Compile` and change plans from one module; SQL's dialect parts stay.
- *Files:* new `src/factsShape.ts`; `sqlShapes.ts`, `sqlOperandKinds.ts`, `changeLinear.ts`, `sqlLowering.ts`.
- *Done when:* `Law.sound` for each answer is generated; the sql2 to sql5 shape findings are drawn shapes that pass; `exact` and SQL's integer test give one answer by construction.

**Item D. The Schedule fact.**
- *What:* `semantics.md` §6 as a value; `Compile`'s `lowerStep`, SQL's `lowerUpdate` and `Machine.each` walk it.
- *Files:* new `src/factsSchedule.ts`; `compileLower.ts`, `sqlStatements.ts`, `machineEachFold.ts`, `machineEachSubstitute.ts`.
- *Done when:* a generated test of steps where two parts refuse shows each target's first refusal equals `evaluateStep`'s; machine H5 and machine2 H4 are drawn cases.

**Item E. Specialize and normalize as the shared front.**
- *What:* `Pipeline.front` (specialize under facts, normalize); SQL's `residualizeNode` calls become the front; literal canonicalization leaves `compileNode.ts` and the SQL builders' literal paths.
- *Files:* new `src/passNormalize.ts`; `sqlStatements.ts`, `compileNode.ts`, `ops/residualize.ts`.
- *Done when:* the JavaScript and SQL pipelines are one value up to `Annotate`; `Law.same` holds for each front pass under its receipt; `-0` findings (eight) are drawn shapes that pass.

**Item F. The target contract page (W6 step 3) from the `Target` type.**
- *What:* the page of `packages/metakit/docs/` documenting `Target`, with JavaScript, SQL and Z3 as instances; the prover's `Unsupported` becomes `Refused`.
- *Files:* new `packages/metakit/docs/targets.md`; `prove/lowerTypes.ts`; the inventory.
- *Done when:* W6 step 3's own done-when, with every sentence checked against the source; a cold reader read the page.

**Item G. Rewrite passes in the kit.**
- *What:* `Pass.rewrite` and `Pipeline.after` re-exported from `@doeixd/metakit/kit`; the Billing example adds one rewrite and its generated agreement test.
- *Files:* `kit.ts`; `examples/metakit/src/billing/`; `examples/metakit/test/billing.test.ts`; `docs/guides/write-a-language.md`; the skill reference.
- *Done when:* the example's rewrite is held by `Law.same` with no hand-written case; a deliberately wrong rewrite fails it; no cast and no annotation at the call sites; Jev on the kit's change.

*Later, not proposed now:* lowering a change plan's `next` to JavaScript, when MetaKit UI places derived members (row 199, F); a JavaScript lowering for custom operations through the plugin's module map; a WebAssembly target (#751).
