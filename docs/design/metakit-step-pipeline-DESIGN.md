# MetaKit: one step, many value domains (W12 item 76)

A design note for [W12 item 76](./metakit/workstreams/W12/item-76.md), decided in [row 293](./metakit/decisions/293.md) C and D and amended by [row 294](./metakit/decisions/294.md) E and I. It decides how a step's stages are written once and read by every reader, how the compiled step and the loaded bundle become that one step specialised to a machine, the argument that makes agreement on every term follow from agreement on every operation, and the order of the two halves of the build.

**Status (2026-12-19).** Draft for the design review by the other model family. Docs only: no source was changed. Two throwaway probes, `packages/metakit/test/zz-probe-76-a.test.ts` and `zz-probe-76-b.test.ts`, were run with `npx vitest run` from the repository root and checked with `pnpm typecheck:fast packages/metakit` (tsrs, "ok"), then deleted. The tree was at `5cef76fbd` with the soundness lane's uncommitted work for rows 288, 289 and 291 in it. Their output is in the appendix. A claim marked *by reading* was read in the source and not probed.

Measures are the project's ("What a delegated judgement aims for", root `AGENTS.md`): the best design, not the smallest change; correct by construction before checked; state the seams.

## 0. The problem, and the idea

A step is a fixed sequence: check the input, check the supplied values, copy and check the state, ask the guard, compute every written and emitted value, make each write with its own checks, then check the state the writes left. Today seven parts of MetaKit each hold that sequence in code of their own:

- the reference step (`transitionStep.ts`, `stages`);
- the compiled step, which writes the sequence out as JavaScript (`compileLower.ts`, `lowerStep`) and calls a second, Effect-free runtime (`lowered*.ts`);
- the loaded bundle, which runs the reference's sequence on a transition rebuilt from records and so loses what the records did not carry (`interpreterLoad.ts`, `#880`);
- `Machine.each`'s row patch, which runs a child's write stage itself (`machineEachFold.ts`);
- the Abstract checker and the Z3 prover, which model the writes and the final check by substituting written values into reads (`abstract/afterWrites.ts`, `abstract/stepCheck.ts`, `prove/transition.ts`);
- SQL's `UPDATE`, which states the stages as one statement (`sqlStatements.ts`).

Each copy is a place for the defects of 2026-12-19 to live. `#880`, `#887` and `#889` are three of them; the seam map lists them (`packages/metakit/docs/seams.md`).

The idea, in two halves:

1. **The step is written once, generic over a value domain.** A *value domain* is what a reader computes with: concrete values for evaluation, JavaScript source for the compiler, intervals for the Abstract checker, solver terms for the prover. The generic step holds the stages, their order, which refusal each stage gives, the no-op path and the hold. A domain supplies only how its values combine. No reader holds the stages, so no reader can skip or reorder one.
2. **Compiling is running the generic step over the code domain.** The compiled step is the generic step specialised to one machine: every part known at build time (the transition, its Schemas, its write plans) is folded in, and what depends on the state and the input is left as code. This is the first Futamura projection, done by staging the interpreter rather than by running a separate partial evaluator over it. MetaKit's own partial evaluator, `residualize`, keeps its place at the term level: it is how a domain folds the parts of a term known before the step runs.

SQL already works this way at the term level: `specializingFront` (`sqlStatements.ts`) residualizes the step's terms with the input known, then lowers what is left. The compiled step's front today only normalizes terms (`Front.standard` is the normalize pass); folding known subterms with `residualize` there is an output change, made after the first half (§4.2).

## 1. The decisions

1. **The generic step is a direct-style skeleton over a domain object** (`stepPipeline.ts`, new). Each stage asks the domain to *require* a value under a named observation; the domain answers `Control.Go` or `Control.Stop`. Concrete domains decide at once; the code domain leaves the test in its output and goes on; an over-approximating domain records that a refusal is possible and goes on. No continuations, no throws (§2.3, probe B).
2. **The domain interface is small:** values, terms, the stage operations (admit, copy and check, hold, put, written check), and `require`. Everything else stays in the pipeline (§2.1, §2.2).
3. **Observations are row 273's partitions.** `require` names the partition of outcomes the stage depends on. A domain declares the observations it decides exactly; elsewhere it must answer every block as possible. A domain's loss is then a named, visible position, not a silent wrong answer (§2.4, §5.4).
4. **The compiled step is the skeleton over the code domain**, and its output is today's lowered module, byte for byte on every fixture, before anything about it is improved (§4).
5. **The loaded bundle is the step plan, encoded**; a loaded step runs the same skeleton over the plain concrete domain. Row 290's format (`codecVersion` 3) is that encoding; this note adds no second format change (§4.4).
6. **The concrete domain and the code domain call the same Effect-free functions** for hold, put and the write checks. The one operation left in two forms is the state check: Effect's Schema in process, the plain check on a page. Its law has an outside oracle, `Schema.is` (§5.5).
7. **The term level stays per reader in the first half.** The compiled step keeps `compileNode.ts` for terms; the reference keeps `evalNode`. Making term evaluation generic is the first step of the second half (§6).
8. **SQL's `UPDATE` stays a separate reader of the tables**, not an instance of the skeleton. Its terms become a domain in the second half (§3, SQL).
9. **The order:** the specialising half after item 78 (b) covers the step's stages, gated on byte-identical output and on no page ceiling raised; the other readers as domains after stage 1's gate (§6).

## 2. The value-domain interface

### 2.1 What the pipeline keeps

The skeleton owns everything that is about the step and not about values:

- **The stages and their order:** `StepTable` (item 75 §4.2), walked once. A machine door adds one row before `Input` (§2.5).
- **Which refusal each stage gives, and the first refusal's rank:** the refusal table (item 75 §4.3).
- **The write order within a write:** `WriteOrder` (`Variant`, `InsideOption`, `MissingParent`, `Hold`, `Mutate`).
- **Evaluation of every write and emit value before any write**, the collection of their refusals, and the first refusal refusing the step.
- **The emit condition:** an emit's fields are evaluated only where its condition is `true`.
- **The no-op path:** the state the step was given comes back where no write changed its copy, and only once that state has passed (row 291 B).
- **The notices:** `onWrite` hears of a write only after the whole step passed `Written`.
- **Read-once:** the state, input and supplied values are read once, by the copy their stage makes; every later stage reads the copy (rule 35).

### 2.2 What a domain supplies

A domain is a record of functions, as Effect's `Order<A>` or `Equivalence<A>` instances are. Sketch, in the first half's form:

```ts
interface StepDomain<V, Out> {
  // terms: in the first half, the reader's own term evaluator
  readonly term: (node: Node.Node, env: Env<V>) => V
  // the stages' operations
  readonly admit: (stage: Stage.Input | Stage.Supplied, check: Admission, given: V) => V
  readonly copyState: (owners: Owners, given: V) => V
  readonly hold: (plan: WritePlan, value: V, current: V, target: Target) => V
  readonly put: (state: V, target: Target, value: V) => V
  readonly written: (owners: Owners, before: V, after: V, targets: Targets, given: V) => V
  readonly changed: (before: V, after: V) => V
  // control
  readonly require: (value: V, observation: Observation, refusal: RefusalOf) => Control
  readonly finish: (state: V, emitted: ReadonlyArray<Emitted<V>>) => Out
}
```

A value `V` carries every outcome the domain can represent: a value, null, a refusal (rule 2). This is how `evalNode` already works (a refusal is a value), so an operation that may refuse returns `V`, and the skeleton calls `require` on it. The write's structural checks (`Variant`, `InsideOption`, `MissingParent`) are not domain operations: in the first half they stay the Effect-free functions of `writeStepChecks.ts`, called by the concrete domains and emitted as calls by the code domain. In the second half they become terms the step plan holds, so a domain evaluates them with its term operations and needs no law of its own for them.

In the second half, `term` is replaced by the parts item 76's text lists, and the term evaluator becomes generic too:

| A domain supplies | Concrete | Code | Interval | Solver |
| --- | --- | --- | --- | --- |
| A constant | the value | a literal | a point | a constant term |
| A read under its forms (`Along`, item 75) | `heldAt` | a read call | the field's range | the place's symbol |
| Each operator | its `impl` | its lowering | its transfer | its encoding |
| A join at a branch | one arm | a conditional | the hull | an `ite` |
| Null, a refusal | values | values | flags | conditions |
| A fold, per fold kind | the fold | its lowering | its summary | its encoding or decline |

Each operator's entry is a field of its descriptor, as rule 27 already puts `impl`, the lowering and the solver sort there. So a domain's operator table is assembled from the descriptors where it runs, and the per-operation laws of §5 are one cell per operator and domain: row 273 C's table and row 271's "each lowerer held to its own cell".

### 2.3 How the skeleton stops: three forms weighed

The concrete step must stop at its first refusal: a later stage may run an opaque term or read a value that only exists if the earlier check passed. An over-approximating domain must not stop: it continues on the outcomes where the check passed and keeps the others as possible refusals.

- **Continuations** (`require(ok, why, then)`): every domain gets the rest of the step as a function and decides whether to call it. Clean for the solver, which builds an `ite` bottom-up. Probe B: on a toy step of six operations, a continuation-passing concrete run was 12 to 19 times the hand-written step, from a closure allocated per stage.
- **Throwing on refusal:** free while nothing refuses. But `Machine.affordances` and `Transition.can` ask every arm's guard, and in any one state many arms refuse, so the throw is a common path.
- **Direct style with a control token (chosen):** `if (d.require(v, obs, why) === Control.Stop) return d.finish(...)`. A concrete domain answers `Stop` on a refusal; the code domain emits `if (…) return r` and answers `Go`; the interval domain records the possible refusal, narrows its facts to the passing block, and answers `Stop` only where no outcome passes. Probe B: 6.5 times the hand-written toy, about 60 nanoseconds a step. Probe A measured the reference step itself at 53 microseconds from a state a step gave and 133 microseconds from a caller-built one (under Vitest, from source, unminified), so the skeleton's own cost is under 0.2% of a step. The step-time gates (`each-step-time`, `keyed-step-time`, `lowered-step-time`) are what decides it at build.

Direct style is how a symbolic executor keeps a path condition, so it serves the solver too: `require` adds the refusal's condition under the current path condition and conjoins the passing block to it.

The carrier needs no higher-kinded type. A domain is a session made per run, and `finish` gives its answer (`Out`), so Effect's `HKT.TypeLambda` is not needed. Probe B typed a skeleton over three domains with Effect's `HKT` and compiled with no cast in the skeleton; the direct form is simpler and infers the same.

### 2.4 `require` and the observation

`require(value, observation, refusal)` names the partition of outcomes the stage depends on (row 273 B), the block the step continues on, and the refusal each other block gives. The observations the skeleton asks for:

| Stage | Continues on | Observation | Other blocks refuse as |
| --- | --- | --- | --- |
| `Input`, `Supplied` | admitted | *outcome* | `Input`/`Supplied`, `Unreadable`, `Unavailable` |
| `State` | admitted | *outcome*, with the place | `State({ at })`, `Unreadable`, `Unavailable` |
| `Guard` | `true` | *outcome* | `Guard({ answer })` for false or null; `GuardRefused` |
| an emit's condition | `true` | *holds*, refusals apart | a refusal is collected |
| `WriteValues`, `EmitValues` | any value or null | refused or not, reason kept | `Evaluation`, or a child's `Refused` passed on |
| `Hold` | stored | *hold outcome* (new) | `Invalid` for a null with no absence; `Evaluation` |
| `Written` | admitted | *outcome*, with the place | `Invalid({ origin, at })`, `Unreadable`, `Unavailable` |

*Hold outcome* is a partition row 273 B does not name: stored, refused because a null has no absence at the place (`refusesNull`), refused otherwise. The step needs it because the null's refusal becomes `Invalid`, which counts against the transition, and any other refusal becomes `Evaluation`, which does not (item 75 §4.3). It joins row 273 B's list.

A domain declares the observations it decides exactly. Where the skeleton asks for one it does not, the domain answers every block as possible. That is sound and loses precision at a position everyone can name.

### 2.5 A prefix of the table answers four more questions

Because the stages are a table walked once, running the skeleton to a row answers questions that today have code of their own:

- **`Transition.check` (item 75 §1.5)** is the skeleton to the `State` row. Item 75 already says it "is the `State` stage, run alone"; here that is literally a prefix.
- **The compiled step's `check`** is the same prefix over the code domain.
- **A guard asked alone** (`Machine.affordances`, and `Transition.can` over the partial domain, `#869`) is the skeleton to the `Guard` row.
- **A machine door:** `Machine.dispatch` and the lowered `stepMachine` and `dispatched` (`loweredStep.ts`) each read the message and choose an arm (*by reading*). A `Dispatch` row before `Input` (refusal `UnknownMessage`, already listed in item 75's refusal table as "before `Input`") makes the door one stage of the same table.

## 3. Each reader as an instance

For each reader: what it keeps, what it gives up, where its answer differs today, and its cost. "Today" is from the seam map, item 73's rows, the issues they cite, and §7's reading.

**The reference step (concrete domain, Effect).** Keeps every answer; it is the domain the others are held to. Gives up its own `stages` loop, which becomes the skeleton plus about 150 lines of domain. Differs today: its own defects are item 78's subject (`#852`, `#859`, `#867`, `#870`), not this note's. Cost: one indirect call per operation, measured as negligible above; held by the step-time gates.

**The compiled step (code domain).** Keeps today's output (§4). Gives up `lowerStep` (about 330 lines) and `compileLowerWriteChecks.ts`, which become the code domain. Its runtime keeps only what turns a stored token into a page's value (a plain `{ _tag: 'None' }` against Effect's `Option.none()`, as item 75 §2.4 says); `put`, the hold's absence mirror and the write checks become the shared Effect-free modules the reference calls. Differs today: `#887` (absence), `#889` (stages); 9 of 13 example machines refuse to lower (appendix A2). Cost: about 2.5 days with the byte-identical differential.

**The loaded bundle (plain concrete domain).** Keeps the bundle profile and `Interpreter.load`'s rule that a build's own definition is believed. Gives up the transition rebuilt with `keepsNone` (no Schema, no checks) for a decoded step plan that carries each write's `Absence` and the state's plain check (row 290 A and B). Differs today: `#880`, committing a null the reference refuses, and checking no start or result. Cost: about a day beyond row 290, mostly deleting row 290's interim.

**`Machine.each`'s row patch.** Keeps its O(log n) keyed patch and its `id: 'patch'` (readers recognise it). Gives up its own walk of `WriteOrder` (`writeStepRefusal`), which becomes the skeleton's `Writes` stage run over one row. Differs today: no open issue; row 291 D's keyed-row owner is the known gap. Cost: about a day, measured by `keyed-step-time`. It is not needed for the four copies of row 294 I and may come later.

**Residualize and judge (partial domains).** They evaluate terms, not steps; the seam map says *does not meet* for the stages. They become instances of the generic term evaluator in the second half, which is where their copies of evaluation order live (`ifArm`, `matchArm`, `applyCallOp` are shared with `evalNode` today, but each walks the node kinds itself). The step meets them in one place: `Transition.can` is the `Guard` prefix over the partial domain (`#869`). Cost: part of the term-level step (§6).

**The Abstract checker (interval domain).** Keeps its intervals, its facts and its `Unknown` ceilings (row 80). Gives up `afterWrites` as a model of the `Writes` and `Written` stages, and its own `parentsPresent` and variant reading (`abstract/stepCheck.ts:175`). Differs today: `#838` to `#841`; and its model of the stages is a copy the seam map does not show (§7). Cost: about 5 days after the gate; some `True`s become `Unknown` where its model was looser than the stages, each counted against row 80's ceiling and reported, never raised (rule 43).

**The Z3 prover (solver domain).** Keeps its encoding per operator (row 271). Gives up its own step model (`prove/transition.ts`: `variantChecks` at `:547`, `parentsPresent` at `:638`, `afterWrites`). Differs today: nine false proofs open, and `#891`'s own copy of `covers`. Cost: about 8 days, with row 271's build. Its single refusal flag (row 271 A) cannot split *hold outcome*, so it carries the null-refusal condition beside it, as `prove/transition.ts` already computes it from `nullWrite`.

**SQL (SQLite, Postgres, Drizzle): stays a separate reader of the tables.** An `UPDATE` states a step as one statement over many rows. The skeleton's control is sequential with a reason per refusal; SQL can say only whether a row changed (row 291 A: its `State` stage is empty), and the per-write checks against the state earlier writes left would become a `CASE` ladder per write per stage, larger and slower than today's statement for an answer the statement cannot report. What SQL gains from this note: it reads `StepTable` and the refusal table, its root observation (*committed or not*) is stated, and a test checks that its lowering has a cell for each position that observation demands (§5.4). Its terms become a domain in the second half, since operator lowerings already travel with the descriptors (rule 27). Its guarantee stays *tested*, on its matrix (row 295 F).

**Not domains:** the history codec and the artifact decoder decode definitions and refusals and run no step; the printers print. They read the tables (item 75 (b)); `#890` is item 75's. The observed-write fold on a page (`loweredObserved*.ts`) replays recorded writes and runs no step.

## 4. Specialising: the compiled step and the loaded bundle

### 4.1 Three ways to specialise, weighed

- **Make the step a MetaKit term and `residualize` it.** It would need node kinds for sequencing, state and a refusal with a stage, which rule 8 and §4.3's admission refuse for a second language inside the kernel; and `residualize` knows nothing of stages. Rejected.
- **Generate the reference at run time** (`new Function` over the code domain's output, in process). The reference would then be the compiled step. But a page's content security policy can forbid it, rule 10 makes interpretation the default, and the reference must run what the code domain refuses (an opaque term, a check with no plain form). Rejected.
- **Stage the skeleton (chosen).** The code domain's values are code; its operations emit calls to the same Effect-free functions the concrete domain calls; its term operation is today's front (`Front.standard`, the normalize pass) followed by `compileNode`'s lowering. Running the skeleton over it at build time gives the module. Where a part of the environment is known at build time, `residualize` folds it first, as SQL's `specializingFront` does with the input.

A fourth option is to stop compiling and ship the plan with the interpreter everywhere. The budget test measures the cost: the counter as a loaded definition is 50,693 bytes minified in Rolldown (`counterLoaded`), and as a lowered module 31,145 (`counterLowered`; both CI 2026-12-19). Compiling stays the better page.

### 4.2 The output form

Today's `J.Module` (`compileJs.ts`), printed by `printModulePass`, importing only `@doeixd/metakit/lowered` (and `/lowered/structured`), against the runtime contract `metakit/lowered@1`. The skeleton over the code domain produces the same statements in the same order: probe A's printed modules are, stage by stage, a run of helper calls (`taken`, `decoded`, `copied`, the guard, the values, `hold` and `put` per write, `written`) between early returns, which is exactly what a direct-style skeleton emits through `require`.

**The gate is byte-identical output.** Before the old `lowerStep` is deleted, a test lowers every definition the test suite and the examples lower (24 test files call `Compile.source`; probe A found four example machines and the budget fixtures that lower) through both, and compares the printed text. Only after the old path is gone does any change to the output land, each as its own measured change: folding known subterms with `residualize` before lowering is one. Another worth making: a machine's arms each hoist the same state check (Checkout's `k8`, `k19` and `k28` are identical, about 465 characters each), and hoisting it once per machine would take about 930 characters off Checkout's 6,463. Brotli already folds most of that repetition, so the saving on the wire is small.

The code domain needs one operation the concrete domain does not: binding a value to a name (let-insertion). Probe B's code domain printed `(env.count+env.by)` twice where the concrete step computed it once. Today's `lowerStep` binds each write value to `v0`, `v1`; the code domain keeps that.

### 4.3 How its hash is kept

A stored lowering is keyed by the definition's executable hash and the JavaScript target's identity (`compileStoredLower.ts`), and the target's identity names each pass's version and the runtime contracts. The definition's hash does not change: the definition is the same. The pass versions are held by the version-keys table (`test/version-keys.table.ts`, key `passes-js`, roots `compileJsPipeline.ts` and `compileMigration.ts`). The roots gain `stepPipeline.ts` and the code domain's module, so a change to the skeleton moves the key, as row 295 E asks of every version an answer is filtered by. With byte-identical output, nothing stored is wrong when the key moves; it is only recomputed.

### 4.4 The loaded bundle

A bundle is the step plan encoded: the nodes, each write's target, value, requirements and `Absence`, and the state's plain check. That is row 290's format (`codecVersion` 3, A and B), so this note adds no further format change. `Interpreter.load` decodes the plan and the page runs the skeleton over the **plain concrete domain**: the concrete domain whose state check is the plain check (`PortableCheck`, read by the lowered runtime's `copied` and `written`), since a page holds no Effect Schema. Row 290's interim fix, written to be deleted (row 294 I), is deleted here: its carried descriptor and check stay, and its separate loaded hold and check code goes.

The loaded page grows by the plain check, which row 290 B already brings; this note adds the skeleton in place of `transitionStep.ts`'s loop, about the same size. An estimate, from the budget test's module lists: the plain-check modules (`loweredChecking`) are most of `counterLowered`'s 31,145 bytes less its printed step and step runtime, so the `load` use (54,667 today) would be about 70,000 to 75,000. That is row 290's cost, measured and attributed when row 290 lands; this half must then raise no ceiling. For a definition the build wrote, the lowered module is the smaller page (§4.1), and `loadables()` should prefer it wherever the definition lowers. A bundle stays the form for a definition received from elsewhere (`Artifact.decodeLoadable`).

### 4.5 The budgets the first half must keep

| Use (budget test) | Measured 2026-12-19, Rolldown | Kept by |
| --- | --- | --- |
| `counterLowered` | 31,145 | identical printed module, same runtime closure |
| `stepLowered` | 31,945 | the same |
| `cartLowered` | 32,706 | the same |
| `keyedCartLowered` | 45,829 | the same |
| `stepAlone` | 44,143 | the skeleton replaces `stages`; no new module |
| `load`, `counterLoaded` | 54,667, 50,693 | row 290 sets the new figure; this half adds nothing |

No ceiling is raised to land the first half (rule 43). A use whose figure grows stops the build and is reported with the module that grew.

## 5. The argument for every term, and where it fails

Row 294 E: depth is answered by an argument. Item 74 checks agreement on every input up to a small size. A term or a step larger than the scope is covered only if agreement on every operation implies agreement on everything built from operations. This section writes that implication down, says where it does not hold, and names the laws item 74 checks per operation.

### 5.1 What a domain's value stands for

For each domain, a value `a` stands for a set of concrete outcomes, written `γ(a)` ("the outcomes `a` allows"). An outcome is a value, null, or a refusal with its reason (rule 2).

- Concrete and plain concrete: `γ(a)` is the one outcome `a`.
- Code: `a` is code; `γ(a)` is the outcome of running it in the environment the step was given.
- Interval: every value in the range, plus null and the refusals its flags allow.
- Solver term: every outcome of a model of the term's constraints (row 271: "a case for every outcome").
- Partial (residualize): a known value, or a residual term whose outcomes are the residual's.

A domain is **sound** when its answer allows the concrete answer: `concrete(c) ∈ γ(domain(a))` for every concrete input `c` in `γ(a)`. It is **exact** when `γ` of its answer is that one outcome.

### 5.2 The law of one operation

For an operation `f` with concrete form `f_C` and domain form `f_D`, the law is: for every `a`, and every `c` allowed by `a`, `f_C(c)` is allowed by `f_D(a)`. In symbols, `f_C(γ(a)) ⊆ γ(f_D(a))`. The outcomes include null and every refusal, so the law says where the operation refuses as well as what it returns. For an exact domain the law is equality.

### 5.3 The induction

**On terms.** Assume the law for each operation. A term is built from constants, reads, operator calls, branches (`If`, `Match`) and folds. By induction on the term's structure:

- a constant or a read is an operation, so its law is the base case;
- a call evaluates its arguments in order, refuses at the first refusal before any null (rule 3), then applies the operator. The order and the refusal rule are the evaluator's, the same for every domain, so they are proved once. If each argument's domain value allows its concrete outcome, the operator's law gives the call's;
- a branch evaluates its condition and then one arm. The condition's implicit arms (a null condition gives null, a refusal gives the refusal, a `Match` with no fallback refuses `unmatched`; row 271 C) are the evaluator's. The domain's join must allow both arms: `γ(a) ∪ γ(b) ⊆ γ(join(a, b))`. That join is a law of its own, per domain;
- a fold is one operation with its own law (below).

So the domain's term allows the term's concrete outcome, at every depth. No monotonicity is needed. The set of outcomes a composition can give grows when its input set grows, whatever the domain's own order does, so soundness composes for every combinator. This is why row 273's variance table, where most positions are neither monotone nor antitone, does not stop this induction (§5.4 says where row 273 does).

**On the step.** The step is a fixed, finite list of stages for one transition, so the same induction runs over the list. Each stage is operations on values the earlier stages made, followed by `require`. The law of `require`: where the domain answers `Go`, every concrete input it allows that refuses here is recorded with that refusal, and the domain continues only with inputs that passed; where it answers `Stop`, every input it allows refuses here. With that, the domain's final answer allows the concrete step's answer: the state, the emitted records, or the first refusal.

**What it rests on beyond the laws.** The skeleton must be *parametric* in the value type: it may combine values only through the domain's operations. Then a relation between two domains that every operation keeps is kept by the whole step; that is Reynolds' abstraction theorem, and it is what "written once" buys. TypeScript does not enforce parametricity: the skeleton could test `typeof v`, compare two values with `===`, or cast. So the skeleton module carries a census (item 77's rules gate): it imports no domain, casts no value of the domain's type, and applies no `typeof`, `instanceof`, `===` or `!==` to one. A mutation that plants a `typeof` in the skeleton turns the census red.

### 5.4 Where the induction fails

These are the positions where agreement on every operation does not give agreement on the term or the step. Each is named so its answer is not taken as covered by the argument.

1. **A coarser observation than the position demands** (row 273 C1). A domain that tells apart fewer outcomes than a position depends on cannot carry the law through it. The step's own positions and their observations are §2.4's table; the root observation each reader answers under fixes which of them it must decide:
   - the reference, the compiled step and the loaded step answer under *outcome*, every position;
   - the provers ask whether a step can leave the state invalid. That needs the guard under *holds*, any refusal of a value, and *hold outcome* at the hold, since `Invalid` and `Evaluation` must stay apart. A solver term with one refusal flag passes everything but the hold; at the hold it needs the null-refusal condition beside the flag;
   - SQL answers *committed or not*. It needs every refusal as one block and the guard under *holds*. Inside terms its `WHERE` is Exact under *holds* only (row 104), so a term under `not` or `or` needs the operand's outcome kept to the root (row 273 C2): `not` demands *fails*, `or` *passing*.
2. **A combinator that reads its operand's node, not only its outcome** (row 273 C5). `arr.with` and `arr.append` build the element's hold plan from the list operand's node; `Opaque` terms, foreign calls, `evaluateCall` and `nodeListAst` read more than outcomes. The induction does not pass there at all: two operands with the same outcome can give different results. Until a node carries its type (rule 37, item 69 phase 6) each domain answers top or refuses at those positions. `#794` is the case on record.
3. **A fold's length.** A fold is one operation, and its law is a claim about every list length. Item 74 checks it up to its scope's length. The induction covers the depth of a term; it does not cover the length of the data a fold reads. That is the bounded part that remains, and item 74 (f)'s calibration lists the defects whose witness was a long list.
4. **A fold read as its unrolling** (row 273 C6). `any` over a refused and a true element is true, where `or` refuses. A domain that unrolls a fold into `or` or `and` is not exact, and the law must be stated for the fold, never derived from the binary operator's.
5. **The passes before the code domain.** The code domain receives the definition after the front's passes (`Front.standard`). Agreement of the compiled step is the induction over the code domain *and* each pass being Exact under *outcome* (row 273 C: bounds compose pass by pass). `#794` broke this too: a residual literal lost the type of the path it replaced. The front's passes are part of the argument, held by their own claims (row 273 F's census).
6. **The two forms of the state check.** In process the check is Effect's Schema; on a page it is the plain check. They are two implementations, and the law between them is a premise, not a consequence. It has an outside oracle: the plain check admits a value exactly where `Schema.is` does, over every small Schema with a plain form (item 78 (a)'s kind of law). A Schema with no plain form refuses to lower (appendix A2), so the law is never asked of a check it cannot state.
7. **Values outside the domain of an answer.** The concrete law holds for values `covers` admits (row 291 C). The skeleton's copies (rule 35) mean a domain never meets an accessor or a cycle after the `State` stage; before it, the copy refuses them by name.
8. **The skeleton's parametricity** (§5.3), held by a census and not by the type checker.

### 5.5 The laws item 74 checks per operation

One row per operation and domain. Item 74 runs each over its enumerators at the CI scope, and at the nightly scope with the calibration of item 74 (f).

| Operation | Concrete in process | Plain concrete | Code | Interval, solver |
| --- | --- | --- | --- | --- |
| each operator | the reference | the same `impl` | lowering equals `impl` | transfer allows `impl` |
| a read under forms | `heldAt` | the same function | read call equals `heldAt` | range allows the read |
| a branch join | one arm | one arm | the emitted conditional | hull allows both arms |
| each fold kind | the fold | the same | lowering equals the fold | summary allows the fold |
| admit (input) | Schema check | plain check equals `Schema.is` | emitted call, same | allows the admission |
| copy and check state | `State` stage | plain check equals `Schema.is` | emitted call, same | allows the check |
| hold | `holdWrite` | the same function | emitted call, same | allows `nullStores` |
| put | `putAt` | the same function | emitted call, same | substitution allows `putAt` |
| `require` | decides | decides | emits the test | records every refusal |

A cell marked "the same function" is a law that holds by construction: both domains call one module. That is what the first half buys for hold and put, and it removes `#887`'s mirror. A cell with an outside oracle (`Schema.is`) is item 78 (a)'s kind of law. Every other cell is a differential law against the concrete domain, on every small input, and a mutation of the domain's operation must turn it red.

## 6. The two halves and their order

### 6.1 The first half: compiling and loading as specialising (may be built before stage 1's gate)

Row 294 I allows it before the gate on this note's evidence. The evidence, and the conditions:

- **It publishes nothing.** The lowered module is byte-identical; the bundle format is row 290's.
- **It keeps the budgets** (§4.5): the printed modules do not change, the runtime closure keeps the same modules, and the skeleton replaces a loop of the same size.
- **Its run-time cost is measured as negligible** (§2.3), and the step-time gates decide it.
- **It waits for item 78 (b)** to cover the step's stages (row 294 A): this half removes the last independent copies of the stages, so an independent specification must hold them first.
- **It follows** item 75 (b) and (d)'s tables (`StepTable`, the refusal table, the absence table), which the skeleton reads, and row 290, whose interim it deletes.

The steps, each landing on its own:

1. **The skeleton and the concrete domain** (`stepPipeline.ts`). `transitionStep.ts`'s `stages` becomes the skeleton over the concrete domain. Behaviour-preserving; the step-time gates and every step test hold. About 1.5 days.
2. **Shared Effect-free operations.** `put`, the hold's absence step (reading `nullStores`), and the write checks move to modules the reference and the lowered runtime both import, under the runtime contract's names. Removes `#887`'s mirror. About 1.5 days, overlapping item 75 (b) and (d).
3. **The code domain.** `lowerStep` and `compileLowerWriteChecks.ts` become the skeleton over the code domain, behind the byte-identical differential; then the old path is deleted. Removes `#889`. About 2.5 days.
4. **The loaded step.** `Interpreter.load` decodes the plan; the plain concrete domain runs it; row 290's interim goes. Removes `#880`'s two cells. About a day.
5. **Optional, later:** `Machine.each`'s row patch onto the `Writes` stage, and the machine door as a `Dispatch` row. About two days.

About 8 days for steps 1 to 4, with mutations: plant a stage skipped in the skeleton (item 78's spec comparison and every domain's test go red); plant an operation's law broken in one domain only (that domain's per-operation row goes red); plant a `typeof` in the skeleton (the parametricity census).

### 6.2 The second half: the other readers as domains (after the gate)

In this order, each measured by item 74 and item 78:

1. **The term level** (about 6 to 8 days): `evalNode` becomes the generic term evaluator over the concrete domain; residualize and judge become partial domains; `compileNode` becomes the code domain's term operation. This is where evaluation order and the implicit arms stop having several implementations. It touches the reference's hot path, so it is not done while the soundness lane holds `ops/eval.ts`.
2. **The Abstract checker** (about 5 days): its interval domain over the skeleton; `afterWrites` and its write-check copies go.
3. **The Z3 prover** (about 8 days, with row 271): its solver domain; its step model goes; `#891` first, so its replay is against the one `covers` (row 295 D).
4. **SQL's terms** (about 4 days): operator lowerings as a domain; the `UPDATE` keeps its shape (§3).

About 25 days. Answers change in steps 2 and 3 where the old models were looser or wrong; each change is a finding under rule 42, and the provers' version keys move by the hash rule of row 295 E.

### 6.3 What each step breaks

- First half: nothing published. Internal modules move; `metakit/lowered@1` keeps its names; the version key `passes-js` moves; the bundle format is row 290's.
- Second half, step 1: `residualize`'s and `judge`'s receipts are built by the generic evaluator; a receipt that differs is a finding. Steps 2 and 3: `True`s that become `Unknown` or `False`; the `Unknown` ceilings of row 80 are reported where they would rise, never raised. Step 4: none published.

## 7. The size of the rebuild, against the seam map

The seam map lists five *own copy* cells, in three rows: absence (the compiled step `#887`; the loaded bundle `#880`), the stages (the compiled step `#889`; the loaded bundle `#880`), and the domain (the Z3 prover `#891`). Row 294 I adds the history codec's stage literals (`#890`), which item 75 (b) removes, not this note.

Reading for this note found four more copies of the stages that the map's pattern search does not catch, because each walks the stages through the kernel's lists while implementing them itself:

| Copy | Where | What it re-implements |
| --- | --- | --- |
| The Abstract checker's step | `abstract/stepCheck.ts`, `abstract/afterWrites.ts` | `Writes` and `Written` by substitution; `MissingParent` |
| The prover's step | `prove/transition.ts:547`, `:638` | the same, and `Variant` |
| `Machine.each`'s row patch | `machineEachFold.ts`, `writeStepRefusal` | the write stage per row |
| The machine door | `loweredStep.ts` (`stepMachine`, `dispatched`) | the message read and arm choice |

The map records the Abstract checker and the prover as *consuming* the step through replay. That is true of a `False`, which is replayed through the reference. For a `True` their own model of the stages decides. These should be added to the map's step row as *own copy*, each with an issue (rule 42); this note does not file them.

The rebuild by half:

| Half | Copies removed | Lines touched (by reading) | Days |
| --- | --- | --- | --- |
| First | `#880` (two cells), `#887`, `#889` | about 1,250; about 300 fewer after | about 8 |
| Second | `#891`, the four above | about 3,650, plus SQL's term lowering | about 25 |

The lines are counted from the modules each step rewrites: the reference step's 485 lines, `lowerStep` and the write checks (about 430), the lowered runtime's twins (about 200), `interpreterLoad.ts` (153) in the first; `abstract/stepCheck.ts` and `afterWrites.ts` (about 1,000), `prove/transition.ts` (690), the evaluators (1,956) and SQL's term lowering in the second.

## 8. Where this is not worth it

- **SQL's `UPDATE`** (§3). A set-based statement is the right shape for a database, and the skeleton would make it worse to gain reasons SQL cannot report.
- **The reference's run time, if the gates disagree with the probe.** If the skeleton costs a step-time gate its ratio, the concrete domain is inlined into the skeleton by hand (one function, the domain's operations as local functions), and parametricity is then held by the census over the code domain's instance alone. That keeps the stages written once for every other reader and gives up the reference's share of the argument. It is the fallback, not the plan.
- **Judge as a step domain.** Only the `Guard` prefix (`Transition.can`); a judge of a whole step has no consumer.
- **The history codec, the artifact decoder, the printers, the observed-write fold.** They run no step; the tables are their seam.
- **A proof of §5.3 in Lean.** Row 294 F defers it until the interface is unchanged through a release. The argument here is its paper form.

## 9. Seams (rule 47)

**Concepts touched** ([the seam map](../../packages/metakit/docs/seams.md)): a step's stages and their order; absence and the hold of a written null; refusal and its order (through item 75's table); the domain of an answer (second half only).

**A step's stages and their order.**

| Reader | Before | After the first half | After the second |
| --- | --- | --- | --- |
| Reference step | consumes `StepOrder`, `WriteOrder` | consumes `stepPipeline` | the same |
| Compiled step | consumes the orders; own copy `#889` | consumes `stepPipeline` at build | the same |
| Loaded bundle | consumes the orders; own copy `#880` | consumes `stepPipeline` | the same |
| `Machine.each` patch | own copy (§7) | the same, or consumes (step 5) | consumes |
| Abstract checker | consumes `stepWith` by replay; own model (§7) | unchanged | consumes `stepPipeline` |
| Z3 prover | consumes `run` by replay; own model (§7) | unchanged | consumes `stepPipeline` |
| SQL, Drizzle | consumes `StepOrder` | consumes `StepTable` | the same |
| History codec | consumes `Why`; `#890` | item 75 (b) | the same |
| Residualize, judge, artifact decoder, printers | does not meet | does not meet | the same |

**Absence and the hold of a written null.**

| Reader | Before | After the first half |
| --- | --- | --- |
| Reference step | consumes `heldAbsence` | consumes the shared hold over `nullStores` |
| Compiled step | own copy `#887` | consumes the same module, emitted as a call |
| Loaded bundle | own copy `#880` | consumes the carried `Absence` through the same hold |
| Abstract, Z3, SQL | consume `absenceOf` | item 75's `nullStores`; second half through the hold law |

**The domain of an answer.** Unchanged in the first half. In the second, the Z3 prover's own copy (`#891`) goes before its domain is built.

**How agreement is held.** By construction where two domains call one module (hold, put, the write checks, and the skeleton itself). By the byte-identical differential while the code domain replaces `lowerStep`. By item 74's per-operation laws (§5.5), with item 78's specification step as the reader that does not call the kernel. By the parametricity census on the skeleton. And by the mutations of §6.1.

**What else gives this meaning.** `semantics.md` §6, printed from `StepTable` (item 75 §4.2); the specification step in `test/spec/`, the one deliberate second copy (row 294 C); the front's passes, whose claims are part of the code domain's argument (§5.4, 5).

## 10. Questions for the other-family review

1. **Direct style for the solver.** Is `require` with a path condition enough for the Z3 domain, or does building `ite` terms bottom-up need the continuation form? Probe B ran the interval domain only.
2. **The term level in the first half.** `compileNode.ts` is a second implementation of evaluation order and the implicit arms. Leaving it to the second half keeps the first half small; is the step-level saving worth having without it?
3. **Byte-identical output as the gate.** Too strict, or right? It forbids the hoisting improvement until the old path is gone.
4. **Lowered by default.** Should `loadables()` write the lowered module whenever a definition lowers (31,145 against 50,693 bytes for the counter), keeping bundles for definitions received from elsewhere?
5. **Root observations.** Is "can the step leave the state invalid" the provers' root observation, given item 75's refusal table counts only `Invalid` against a transition? Is *hold outcome* the right new partition, or should the hold's two refusals be two stages?
6. **The four copies found by reading** (§7). File them now under rule 42, before item 74's step slice confirms them?
7. **Nine of thirteen example machines do not lower** (appendix A2), eight because a state Schema with a refinement has no plain check. The specialised step inherits that. Is a plain form for refinements (item 75's R3 met the same refusal) part of this work, or its own item?

## Appendix: probe output

### A1. Probe B: one skeleton, three domains, and what control costs

`zz-probe-76-b.test.ts` wrote a skeleton of four stages (an input check, a guard, a write value, a written check) once, typed over a domain with Effect's `HKT`, and ran it over a concrete domain, a code domain (JavaScript source, run with `new Function`) and an interval domain. Typecheck: `pnpm typecheck:fast packages/metakit` printed `ok packages/metakit (7.1s)`.

```
code: if((env.by>=0)!==true)return {ok:false,why:{"_tag":"Input"}};if((100>=env.count)!==true)return {ok:false,why:{"_tag":"Guard"}};if((100>=(env.count+env.by))!==true)return {ok:false,why:{"_tag":"Invalid"}};return {ok:true,value:(env.count+env.by)};
(asserted, not printed: the compiled code equals the concrete run on all 30 environments, count × by)
interval answer for count in [0,100], by in [0,1]: {"values":[{"lo":0,"hi":101}],"refusals":["Invalid"]}
continuation style: direct 19ms, domain per step 364ms (x19.2), domain once 341ms (x17.9)   (2,000,000 steps)
continuation style, second run: direct 34ms, domain per step 449ms (x13.4), domain once 405ms (x12.1)
direct style (Go/Stop): direct 22ms, direct-style domain 143ms (x6.5)   (2,000,000 steps)
```

### A2. Probe A: today's lowered output and the bundle

`zz-probe-76-a.test.ts` printed `Compile.source` for the `Add` transition of `test/interpreter-load.test.ts` and for every machine exported by eight example modules, and encoded each arm with `Artifact.encodeLoadable` under `Language.safeIntK3`. Sizes are characters of the printed module, then gzip and brotli bytes from Node's `zlib`.

```
Add (transition): {"chars":2271,"gzip":881,"brotli":796} helpers add at copied decoded guardRefused hold is put read refused taken unguarded written
Add loadable JSON: {"chars":2084,"gzip":630,"brotli":550}
Checkout.CheckoutMachine (3 arms): {"chars":6463,"gzip":1334,"brotli":1129} 4.1ms helpers 16;  loadable arms 3/3, JSON chars 6396
Workflow.ReviewMachine (1 arm):   {"chars":1923,"gzip":799,"brotli":710} 1.4ms helpers 14;  loadable arms 0/1
Workflow.BillingMachine (1 arm):  {"chars":1834,"gzip":804,"brotli":715} 1.4ms helpers 13;  loadable arms 0/1
DogCart.ClientCartMachine (3 arms): {"chars":11498,"gzip":1788,"brotli":1540} 3.9ms helpers 20;  loadable arms 0/3
Refused by Compile.machine, "a state Schema whose whole check has no plain form":
  Demo.AccountMachine, Demo.BuggyMachine, Dialog.DialogMachine, Workflow.DocumentMachine,
  Stock.StockMachine, Treasury.TreasuryMachine, Treasury.BuggyTreasuryMachine, DogCart.CartMachine
Refused by Compile.machine, "the operator arr.at has no lowering": Ttt.TicTacToe2x2Machine
```

The printed `Add` module, as the code domain must reproduce it:

```
export default ((state,inputGiven,supplied)=>{const inputTaken=taken(c0,inputGiven,"Input");if(!inputTaken["ok"]){return inputTaken;}…const c=copied(k8,state);if(!c["ok"]){return c;}const given=state;(state=c["state"]);try{const g=is(read(at(state,"status")),"open");if((g!==true)){return unguarded(g);}}catch(error){return guardRefused(error);}try{const v0=add(…);const v1=read(at(input,"by"));const emitted=[];…(n=put(s,w4,hold(v0,h5,s,w4)));…const checked=written(k8,state,s,t9,given,c["copies"]);if(!checked["ok"]){return checked;}…return {"ok":true,"state":s,"emitted":emitted,"writes":writes};}catch(error){return refused(error);}})
```

Time per step of `Add`, 200,000 steps after two warm-up rounds, under Vitest from source:

```
ns per step: reference 133402, compiled 145502, reference chained 53293
```

"Reference" steps from a caller-built state each time, so the `State` stage checks it whole; "chained" steps from the state the last step gave, which its marks already hold. The test then timed out at Vitest's 5-second limit, after printing; the figure is from the completed loops.
