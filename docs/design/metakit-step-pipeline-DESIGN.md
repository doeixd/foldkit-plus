# MetaKit: one step plan, read by every reader (W12 item 76)

A design note for [W12 item 76](./metakit/workstreams/W12/item-76.md), decided in [row 293](./metakit/decisions/293.md) C and D and amended by [row 294](./metakit/decisions/294.md) E and I. It decides how a step's stages are written once and read by every reader, how the compiled step and the loaded step become that one step specialised to a machine, the argument that makes agreement on a whole step follow from agreement on each of its parts, and the order of the build.

**Status (2026-12-21).** Revised after the design review by the other model family ([Codex, 2026-12-21](./metakit/probes/design-review-step-codex-2026-12-21.md), verdict *Rework*: five Highs, seven Mediums, four Lows). All sixteen findings were checked against the source at `095d3eeae` and accepted; none was rejected (§12). The review's H1 and H2 showed the draft's central device, one skeleton function over a *value domain* that answers `Go` or `Stop`, cannot express the step and cannot carry the induction as written. This revision replaces it with a **step plan**: the step as data, built once, walked by one driver, with each reader supplying the meaning of each kind of instruction (§2). The item narrows: generic term evaluation and SQL's terms leave it (§7.3). Its first half no longer has the evidence to be built before stage 1's gate (§7.1). Four defects in today's source, found by the review and reproduced here, go to the soundness lane now and do not wait for this item (§6). Docs only: no source was changed. Two throwaway probes, `packages/metakit/test/zz-probe-76r-a.test.ts` and `zz-probe-76r-b.test.ts`, were run with `npx vitest run` from the repository root and deleted; their output is in appendix A3 and A4. The draft's probes (A1, A2) are kept, dated 2026-12-19. A claim marked *by reading* was read in the source and not probed.

Measures are the project's ("What a delegated judgement aims for", root `AGENTS.md`): the best design, not the smallest change; correct by construction before checked; state the seams.

## 0. The problem, and the idea

A step is a fixed sequence: check the input, check the supplied values, copy and check the state, ask the guard, compute every written and emitted value, make each write with its own checks, then check the state the writes left.

**What changed since the draft.** The *order* of that sequence is already written once. `StepOrder`, `WriteOrder` and `CheckingStages` (`writeStepOrder.ts`) are walked by `transitionStep.ts` and by `compileLower.ts` through switches that end in `satisfies never`. The lowered runtime takes its stage names from the same list (`loweredBase.ts`), and the refusal reasons are one list (`refusalReasons.ts`, `#898`). `#889`'s defect is gone. Row 290 made the loaded step carry each write's absence and the state's plain check (`codecVersion` 3), and `#887`'s duplicate absence marker is gone.

What is still written several times is the *meaning* of each stage, not its place in the order:

- the reference (`transitionStep.ts`: `stages`, `writeOne`, `admission`);
- the compiled step, which prints each stage as JavaScript (`compileLower.ts`, `lowerStep`; `compileLowerWriteChecks.ts`) over a second, Effect-free runtime (`lowered*.ts`, including the absence decision in `loweredHold.ts`);
- the loaded step, which runs the reference's loop over an interim adapter onto the lowered runtime's checks (`interpreterLoad.ts`), and does not snapshot its input (§6, H4);
- `Machine.each`'s row patch (`machineEachFold.ts`, `writeStepRefusal`) and its compiled counterparts (`compileRows.ts`, `loweredRows.ts`, `loweredWritten.ts`);
- the Abstract checker and the Z3 prover, which model the writes and the final check themselves (`abstract/stepCheck.ts`, `abstract/afterWrites.ts`, `prove/transition.ts`), and two more readers that do the same (`prove/implementsEmits.ts`, `mutantEquivalenceGoals.ts`).

The review reproduced the cost of the last group: a guard that rules out a write's parent, and a null written before that write, gives a `True` from both provers where every executing reader refuses `Invalid` (§6, H3). The order of the writes was right in both models. What they got wrong was *which executions reach each write*.

**The idea.**

1. **The step is a plan: data, built once per transition.** One function, `planStep`, reads `StepOrder` and `WriteOrder` and the transition, and lists the step's instructions: admit the input, admit the supplied values, take the state, judge the guard, evaluate each value, open each emit's scope, settle the collected refusals, then for each write its structural checks, its hold and its put, then check the result. No reader holds the order: `planStep` is the only code that reads the order tables.
2. **One driver walks every plan.** It runs the instructions in order and owns the control: a gate's refusals are recorded, with the instruction that gave them, *before* the step continues on what passed. A value's refusal is collected until the settle. An emit's fields run only inside its scope. The completion is typed: a next state with its emitted records, its changed targets and its notices, or a refusal with its stage and origin.
3. **A reader supplies an algebra: the meaning of each kind of instruction.** The reference's algebra computes on values and Effect's Schema. The plain algebra (the lowered runtime's functions) computes on a page's values. The code algebra prints the plain algebra's calls. Later, the interval and solver algebras compute on facts and terms. Terms stay each reader's own: an instruction that evaluates a term hands it to the reader's evaluator (`evalNode`, `compileNode`, the lowerers).
4. **Compiling is the driver run over a plan with the code algebra, at build time.** It is the plain interpreter specialised to one plan by unrolling its loop. That is the first Futamura projection, done by staging rather than by running `residualize` over an interpreter (an amendment of row 293 D, §4.1). **Loading is decoding a plan** and running the driver with the plain algebra.

The plan is the data the project's measures ask for: it is read as well as run. It is what a bundle carries, what `semantics.md` §6 can be printed from, what the version key hashes, and what SQL and the provers read instead of re-deriving each write's checks from the Schema.

## 1. The decisions

1. **The step is a plan of typed instructions, built once by `planStep`** (`stepPlan.ts`, new). It is the only reader of `StepOrder` and `WriteOrder` (§2.1).
2. **One driver** (`stepDriver.ts`, new) walks a plan with an algebra. It has three forms of control, gate, collect and scope, and a typed completion. Its protocol is *record, then narrow*: every refusal a gate reports is recorded against the instruction before the step continues on what passed (§2.2).
3. **An algebra is a record of functions, one per kind of instruction, over distinct carrier types** for a raw value, an admitted value, a checked state, an evaluated value and a stored value, so a raw value cannot stand where a checked state is required (§2.3). Terms stay per reader (§2.3).
4. **A stage asked alone is an instruction run alone, not a prefix of the plan.** Checking a state and judging a guard are callable on their own; `Transition.can` stays partial and reads no Schema; dispatch stays outside the plan (§2.6).
5. **The compiled step is the driver over the code algebra, in two passes** (resolve, then print), and its output is today's lowered module, byte for byte, before anything about it improves (§4.2).
6. **The loaded step is a decoded plan run by the plain algebra.** Row 290's format carries what the plan needs. The input's snapshot is a runtime fix, not a format change (§4.4).
7. **The argument is two theorems:** a simulation for the full outcome, over environments and reachable paths, and a transfer of weaker claims that holds only where row 273's demands and variances allow it. Item 74's bounded tests are evidence for the per-instruction premises, not proofs of them (§5).
8. **Four defects of today's source go to the soundness lane now** (§6).
9. **The item narrows to the step.** Generic term evaluation (`evalNode`, residualize, judge and `compileNode` as one evaluator) and SQL's term lowering become their own item (§7.3).
10. **The order:** the defects now; item 76's first half after item 78 (b) and item 75's tables, and before stage 1's gate only if a representative probe earns it (§7.1); the provers' algebras after the gate (§7.2).

## 2. The plan, the driver and the algebra

### 2.1 The plan

A plan is a list of instructions for one transition. `planStep(transition)` builds it once, when the transition is made. Machines and lifted children build theirs once per arm. Sketch:

```ts
type Instruction = Data.TaggedEnum<{
  Admit: { stage: 'Input' | 'Supplied'; check: Admission }        // gate
  TakeState: { owners: Owners }                                     // gate
  Guard: { node: Node.Node }                                        // gate
  Evaluate: { slot: Slot; node: Node.Node; for: Use }               // collect
  Emit: { tag: string; when: Option.Option<Node.Node>; fields: ReadonlyArray<readonly [string, Slot]> } // scope
  Settle: {}                                                        // gate over what was collected
  Variant: { write: WriteIndex; checks: VariantWrite }              // gate
  InsideOption: { write: WriteIndex; options: OptionPlaces }        // gate
  MissingParent: { write: WriteIndex; parents: ParentPlaces }       // gate
  Hold: { write: WriteIndex; slot: Slot; plan: HoldPlan }           // gate: three outcome classes
  Put: { write: WriteIndex; target: Target; slot: Slot }            // effect on the state
  Check: { owners: Owners }                                         // gate
}>
```

Each write's checks are data. A write already carries its variant checks as data (`VariantWrite`). The places that `InsideOption` and `MissingParent` read, and the hold plan with its absence descriptor (row 288, row 290 A), are derived from the Schema by `planStep`, once. SQL, `prove/implementsEmits.ts`, `mutantEquivalenceGoals.ts` and the prover each call `variantChecks(ast, target)` themselves today (*by reading*); they read the plan's `Variant` instruction instead.

A plan holds what is known when the transition is made, and nothing about a state or an input. The no-op path (row 291 B), the notices, and the `Written` stage's "check only what changed" are the driver's and the algebra's, not the plan's.

### 2.2 The driver: three forms of control and a typed completion

The review's H1 lists five things `Go`/`Stop` could not say. Each is one of three forms of control, plus what the completion carries:

| Form | Instructions | What the driver does |
| --- | --- | --- |
| **Gate** | `Admit`, `TakeState`, `Guard`, `Settle`, `Variant`, `InsideOption`, `MissingParent`, `Hold`, `Check` | The algebra returns `Gate<R, A>`: the refusals some execution it stands for gives here, and the continuing value for the executions that pass, if any. The driver records each refusal with the instruction's index, stage and origin, *then* continues with the passing value, or completes refused if none passes. |
| **Collect** | `Evaluate` | The algebra returns the evaluated value, which may carry a refusal (rule 2). The driver does not stop; `Settle` later gates on the first collected refusal in plan order. A child step's `Refused` keeps its own provenance (`isRefused(refusal.cause)` in `transitionStep.ts` today). |
| **Scope** | `Emit` | The algebra judges the condition and returns a scope: the environments where it is `true`, which run the fields; those where it is false or null, which skip them; and a refusal of the condition, which is collected. Fields outside the scope are never evaluated. |

```ts
interface Gate<R, A> {
  readonly refused: ReadonlyArray<R>   // empty where no execution refuses here
  readonly passes: Option.Option<A>    // none where no execution passes
}
```

A concrete algebra answers exactly one of the two. The code algebra prints the test and its early return, and always passes. An over-approximating algebra may answer both. One type serves all three, so the driver has one path.

*Record, then narrow* is what H3 found missing. A gate's refusal is recorded under the executions that reach it, before the passing executions narrow what later instructions see. A later instruction's success condition can never constrain an earlier refusal's witness, because the earlier refusal is already recorded. In the probe, the driver over a collecting algebra kept `Invalid a` for the H3 shape. A model that assumed every write's parent present first reported only `Guard`, which is the false proof's mechanism (appendix A4).

The completion is typed:

```ts
type Completion<S, E> =
  | { _tag: 'Done'; state: S; emitted: ReadonlyArray<E>; changed: ReadonlyArray<Target>; notices: ReadonlyArray<Notice<S>> }
  | { _tag: 'Refused'; why: Why; provenance: Provenance }   // stage, instruction, origin, and a child's own provenance
```

`changed` is what the compiled result's `writes` reports (`loweredBase.ts`). `notices` reach `onWrite` only on `Done` (rule kept from `transitionStep.ts`). `provenance` is what the Abstract replay needs, so that it stops re-evaluating values to guess where an `Invalid` came from (§6, M5).

### 2.3 What an algebra supplies

```ts
interface StepAlgebra<C extends Carriers, R> {
  readonly admit: (i: Admit, given: C['raw']) => Gate<R, C['admitted']>
  readonly takeState: (i: TakeState, given: C['raw']) => Gate<R, C['checked']>
  readonly guard: (i: Guard, env: Env<C>) => Gate<R, Env<C>>
  readonly evaluate: (i: Evaluate, env: Env<C>) => C['value']
  readonly emit: (i: Emit, env: Env<C>) => Scope<C, R>
  readonly settle: (values: Slots<C>) => Gate<R, Slots<C>>
  readonly variant: (i: Variant, before: C['checked'], value: C['value']) => Gate<R, void>
  readonly insideOption: (i: InsideOption, state: C['state']) => Gate<R, void>
  readonly missingParent: (i: MissingParent, state: C['state']) => Gate<R, void>
  readonly hold: (i: Hold, value: C['value'], state: C['state']) => Gate<R, C['stored']>
  readonly put: (i: Put, state: C['state'], stored: C['stored']) => C['state']
  readonly check: (i: Check, before: C['checked'], after: C['state'], given: C['raw']) => Gate<R, C['checked']>
}
```

The carriers are distinct types, as H1 asked. A checked state is only what `takeState` or `check` returned, which is item 75's branded checked state (row 293 A), and a stored value is only what `hold` returned. The driver cannot hand a raw input where an admitted one is due without a cast, and the driver module carries no cast. That is held by the type census of item 77's rules gate.

Terms are the reader's own in this item. `evaluate` and `guard` hand a node to the reader's evaluator. The induction over terms is the term-level item's (§7.3), and this item's argument takes each reader's term evaluation as a premise held by item 74 and item 78 (b) (§5.4).

The structural checks need an Effect-free form. `writeStepChecks.ts` imports Effect's `Option` and `Result`, and its predicates read concrete values. The reference and plain algebras call one Effect-free module that takes the instruction's data. The code algebra prints a call to the same module under the runtime contract's names. The interval and solver algebras read the same instruction data and encode the check, so no reader derives it from the Schema.

### 2.4 Four forms weighed

- **A value-domain skeleton with `Go`/`Stop` (the draft).** It cannot express a scope or a collect without growing callbacks for each, and its one carrier `V` lets a raw value stand where a checked state is due (H1). Its correctness rested on the skeleton being parametric in `V`, which TypeScript cannot enforce and a census can only approximate (M4). Superseded.
- **Continuations.** Probe B of the draft measured 12 to 19 times a hand-written toy, from a closure allocated per stage. The solver does not need them: its `ite` terms are built under scopes (answer to the draft's question 1, agreed by the review).
- **Throwing on refusal.** `Machine.affordances` and `Transition.can` ask every arm, so refusal is a common path.
- **A plan with one driver and per-instruction algebras (chosen).** Control lives in the driver, order lives in `planStep`, and each reader states only what an instruction means. The draft's skeleton put the stages in code that every domain ran. Here they are data every reader reads, which also serves the bundle, the printers and SQL.

Cost. Appendix A4 measured the driver over a concrete algebra on a seven-instruction toy at about 0.3 µs a step, 6.6 to 9.9 times the same step by hand. The reference step measured 53 µs chained and 133 µs from a caller-built state (appendix A2), so this is under 1%. That is a toy, and M1 is right that it does not count: §7.1 names the representative probe that does.

### 2.5 Observations

Each gate names the partition of outcomes it depends on (row 273 B) and the refusal each other block gives:

| Instruction | Continues on | Other blocks refuse as |
| --- | --- | --- |
| `Admit` | admitted, as a snapshot | `Input`/`Supplied`, `Unreadable`, `Unavailable` |
| `TakeState` | admitted, as a copy | `State({ at })`, `Unreadable`, `Unavailable`; **never `Invalid`** (§6, H5) |
| `Guard` | `true` | `Guard({ answer })` for false or null; `GuardRefused` |
| `Emit`'s condition | `true` runs the fields; false or null skips them | a refusal is collected |
| `Settle` | no collected refusal | `Evaluation`, or a child's `Refused` with its provenance |
| `Variant`, `InsideOption`, `MissingParent` | no problem | `Unwritable({ target, detail })` |
| `Hold` | stored | `Invalid({ origin: Write, at })` for a null its place holds no absence for; `Evaluation` otherwise |
| `Check` | admitted | `Invalid({ origin, at })`, `Unreadable`, `Unavailable` |

*Hold outcome* stays one instruction with three outcome classes: stored, invalid absence, other refusal. Splitting it into two instructions would invent an order the operation does not have (the review's answer to the draft's question 5, accepted). It joins row 273 B's list of named partitions.

An algebra that tells apart fewer blocks than a gate names must say so. An over-approximating algebra answers every block it cannot rule out. An exact algebra, the code algebra above all, **declines the plan at build time** instead: a lowering refusal, never a coarser answer (M4).

### 2.6 A stage asked alone

The draft said `Transition.check` is "the skeleton to the `State` row". It is not. A prefix through `State` admits an input and supplied values first, and `Transition.can` reads no Schema at all over a partial environment (`can.ts:42-67`). So the operations stand alone. `takeState` is callable on its own over any algebra: that is `Transition.check`, and the compiled `check`. `guard` over the partial algebra is `Transition.can`. The plan composes them; it does not define them by truncation. Whether `can` should first require a checked state is item 75's question, not this note's.

Dispatch stays outside the plan. Both doors already call one `dispatched` (`machineRun.ts:90`, `loweredStep.ts:254`), so the shared decision is not copied. Adding a `Dispatch` stage to `StepOrder` would reach `historyWire.ts`, `hostBatch.ts` and SQL's walk for nothing. The draft's proposal is withdrawn, and the door's *own copy* cell in the seam map is corrected (§10).

## 3. Each reader as an instance

What each reader gives up and what it must keep, against today's source. The "must keep" column is the review's (accepted; each entry checked by reading).

| Reader | Algebra | Gives up | Must keep | Half |
| --- | --- | --- | --- | --- |
| Reference | concrete, Effect | `stages`, `writeOne`, `admission`'s sequencing | snapshots, opaque terms, refusal provenance, owner order, no-op identity (row 291 B), deferred notices | first |
| Compiled | code, printing the plain algebra | `lowerStep`'s sequencing and `compileLowerWriteChecks.ts` | build-time diagnostics and their order, bindings (`v0`, `h0`), plain representation, plain checks, `changed` targets, keyed specialisations | first |
| Loaded | plain | the interim adapter (`keptStage`, `refusedOf`, `absenceHold`) | `Transition` identity and composition, operator selection by the caller, receiver-derived checks (`decodeLoadable`), read-once admission (§6, H4) | first |
| `Machine.each` row patch | concrete over one row, and the lowered rows | `writeStepRefusal` and the compiled rows' own write checks | the O(log n) keyed patch, `id: 'patch'`, simultaneous evaluation of the right-hand sides, child ownership, emit precedence, row-relative failure places | first |
| Abstract checker | interval and facts | `afterWrites` as a model of `Writes` and `Check`, `parentsPresent`, its variant reading | facts, reachability, `Unknown` ceilings (row 80), evidence | second |
| Z3 prover | solver terms | its step model (`variantChecks`, `parentsPresent`, `afterWrites`) | scoped constraints, occupancy (row 271 A), symbol identity, witness reconstruction, `ensures` | second |
| `implementsEmits`, mutant equivalence | solver terms | their write semantics (`prove/implementsEmits.ts:128-166`, `mutantEquivalenceGoals.ts:171-272`) | their own goals | second |
| SQL, Drizzle | none: a reader of the plan's data | `variantChecks` called itself (`sqlStatements.ts:342`) | set-based `UPDATE`, column values, engine behaviour, *tested* standing (row 295 F) | second |
| Residualize, judge | none in this item | | | term-level item |

**The reference and the plain algebra stay two.** The reference holds Effect's `Option` in a state, and a page holds the plain `{ _tag: 'None' }`. The reference checks with Effect's Schema, a page with the plain check. So the hold's representation step and the state check exist in two forms, held to each other by a law (§5.6). The absence *decision* (what a null stores at a place, item 75's `nullStores`) is one Effect-free function both call, which closes the remaining half of `#887` (`loweredHold.ts:161-188`, *by reading*). Collapsing the two representations into one would make one concrete algebra. That is item 75's and `#904`'s question (§13).

**SQL stays a separate reader.** An `UPDATE` states a step as one statement over many rows. Its observation includes the values written into admitted rows, and its `State` stage is empty (row 291 A), so the driver's per-execution control is the wrong shape for it. It reads the plan's write checks instead of deriving them, and its guarantee stays *tested* (row 295 F).

**Not readers of the plan:** the history codec and the artifact decoder decode definitions and refusals and run no step. The printers print. The observed-write fold on a page replays recorded writes. They read the order tables and `Why` (item 75 (b)).

## 4. Specialising: the compiled step and the loaded step

### 4.1 Three ways to specialise, weighed

- **Make the step a MetaKit term and `residualize` it.** It would need node kinds for sequencing, state and a refusal with a stage: a second language inside the kernel, which rule 8 refuses, and `residualize` knows nothing of stages. Rejected.
- **Generate the reference at run time** (`new Function` over the code algebra's output). A page's content security policy can forbid it, rule 10 makes interpretation the default, and the reference must run what the code algebra declines (an opaque term, a check with no plain form). Rejected.
- **Stage the plan's interpreter (chosen).** The driver runs at build time over the code algebra, whose instructions print calls to the plain runtime. The result is the plain interpreter with its loop unrolled for one plan. `residualize` keeps its place at the term level: folding known subterms before lowering is an output change made after the byte-identical gate (§4.2).

**This amends row 293 D**, which says the compiled step and the bundle are specialised "by MetaKit's own partial evaluator (residualize)". The review prefers staging (M7). The decision row that records this note's order also records the amendment: the specialiser is the staged driver, SQL is not an instance, and a loaded definition stays a `Transition`, executable data and not a printed module.

Shipping the plan with the interpreter everywhere, and never compiling, stays the worse page. The recorded ceilings (§4.5) put `counterLoaded` at about 73,000 bytes and `counterLowered` at about 34,000.

### 4.2 The output form, and the byte-identical gate

The output is today's `J.Module` (`compileJs.ts`), importing only `@doeixd/metakit/lowered` (and `/lowered/structured`), against the runtime contract **`metakit/lowered@2`**, with lowering pass version **3** (`compileJsPipeline.ts:48,186-187`).

**Two passes.** Today's compiler builds the writes' code before it allocates the state check's constant: a two-write transition hoists `w4`, `h5`, `w6`, `h7` and then `k8`, although `k8` runs first (`compileLower.ts:160-179`; the draft's own appendix A2 shows `copied(k8,…)` before `put(s,w4,hold(v0,h5,…))`). The ordering is deliberate: "so a write's own refusal names it first" at build time. It builds an emit's fields before its condition, though the condition runs first. A single forward walk would rename constants and could change which unsupported part a build reports first. So the code algebra runs in two passes:

1. **Resolve.** Walk the plan in the *resolution order* today's compiler uses (writes and emits before the kept checks), hoisting constants and collecting build refusals.
2. **Print.** Walk the plan in execution order, printing statements that name the hoisted constants, with temporaries declared before the first expression, and with the `try` regions today's module has: one around the guard, one from `WriteValues` to the end.

Resolution order is a property of the code algebra, written once and tested, not an accident of traversal.

**The gate is byte-identical output**, against the current `lowered@2` implementation, before the old `lowerStep` is deleted. It compares the printed module, the set of imported helpers, and each declined definition's diagnostic (its message and which part it names first), over every definition the test suite and the examples lower. Execution tests and runtime budgets are held separately. Improvements land after the old path is gone, each measured: `residualize` before lowering, and hoisting a machine's repeated state check (Checkout's `k8`, `k19`, `k28`).

### 4.3 How its hash is kept

A stored lowering is keyed by the definition's executable hash and the JavaScript target's identity (`compileStoredLower.ts:56-82`): each pass's version, the runtime contracts, the front, the capability and the client-only identity. The definition's hash does not change. The version-keys table (`test/version-keys.table.ts`, key `passes-js`) gains `stepPlan.ts`, `stepDriver.ts` and the code algebra's module as roots, so a change to any of them moves the key (row 295 E). With byte-identical output nothing stored is wrong when the key moves; it is only recomputed.

### 4.4 The loaded step

A `Loadable` already carries the plan's parts: the nodes, each write's target, value, requirements and `Absence` descriptor, the input and supplied checks (`accepts`), and the kept owners' plain checks (row 290, `codecVersion` 3). `planStep` over a decoded bundle gives the same plan as over the transition it came from, which a test holds. `Interpreter.load` returns a `Transition` whose plan is that one, and the driver runs it with the plain algebra. The interim adapter in `interpreterLoad.ts` (its header says "written to be deleted") goes.

The plain algebra's `admit` is the lowered runtime's `taken`, which returns a snapshot (`loweredWritten.ts:206-220`). That ends H4's double read by construction, for trusted and received definitions alike. No format change is needed.

`loadables()` keeps its two forms (the draft's question 4, answered *no* by the review and accepted). `vite.ts:1-15` promises that a transition export stays a `Transition` and a compiled export stays a function. A loaded `Transition` composes (lifting, `Machine.make`), and a printed step does not. A page that only executes uses an explicit compiled export.

### 4.5 The budgets the first half must keep

Recorded ceilings and their last measurements, Rolldown bytes (`scripts/test/metakitBudgets.test.ts`; `status-2026-12-20.md`; recorded, not re-measured here):

| Use | Draft figure (2026-12-19) | Last measured | Ceiling |
| --- | ---: | ---: | ---: |
| `stepAlone` | 44,143 | 44,735 | 44,960 |
| `load` | 54,667 | 77,222 | 77,610 |
| `counterLoaded` | 50,693 | 73,099 | 73,470 |
| `counterLowered` | 31,145 | 34,275 | 34,450 |
| `stepLowered` | 31,945 | 36,038 | 36,220 |
| `cartLowered` | 32,706 | 37,129 | 37,320 |
| `keyedCartLowered` | 45,829 | 51,966 | 52,230 |

The headroom is about half a percent. The lowered pages keep their printed modules, but a plain algebra that the loaded step shares with them must not pull a module into a lowered page's closure that it does not import today. The import-closure checks (`metakitBudgets.test.ts:2708-2722,2786-2814`) hold that. The loaded page swaps the interim adapter for the driver and the plain algebra. No ceiling is raised (rule 43). A use whose figure grows stops the build and is reported with the module that grew.

## 5. The argument for a whole step, and where it fails

Row 294 E: depth is answered by an argument. The draft's argument had three faults (H2): its branch law contradicted exactness, its per-value sets lost the correlation between operands, and its claim that "no monotonicity is needed" was stated for every relation when it holds only for the full outcome. This section states two separate results and what each rests on.

### 5.1 What an algebra's state stands for

An algebra's state at a point in the plan stands for a set of **executions**: a concrete environment (state, input, supplied values) together with every value the plan has computed so far on it, every refusal collected, and the path of gates it passed. The relation is over whole environments, not over values one at a time. A solver's state is a set of models of its constraints under its path condition, with its symbols' identities, scopes, occupancy and facts (row 271 A to D). An interval state is a set of environments described by ranges and facts. The code algebra's state is the program printed so far, and it stands for each environment's run of that program.

`x - x` with `x` in `{0, 1}` is then `{0}` for every algebra that keeps `x`'s identity, and a superset for one that does not. The superset is sound for an over-approximation. It is not exact, and an exact algebra must not claim it is.

### 5.2 The law of one instruction

For an instruction `i` with concrete meaning `i_C` and algebra meaning `i_A`, the law relates a state `a` to every concrete execution `c` that `a` stands for:

- **Gate:** if `i_C(c)` refuses with `r`, then `r`, at this instruction, is in `i_A(a).refused` (with its provenance); if `i_C(c)` passes with `c'`, then `i_A(a).passes` is some `a'` that stands for `c'`.
- **Collect:** `i_A(a)` stands for `i_C(c)`'s value, refusal included.
- **Scope:** `c` is in the block of the scope that `i_C` puts it in, and the fields run on exactly the `true` block.
- **Effect (`Put`):** `i_A(a, …)` stands for `i_C(c, …)`.

For an exact algebra each "stands for" is equality per environment, and `refused` is the one refusal or empty. A **branch inside a term** is the term evaluator's, not the plan's. Its law is conditional on reachability: for one environment the selected arm and the implicit outcomes that apply to it (a null condition gives null, a refusal gives the refusal, an unmatched `Match` refuses); for an abstract state, each arm reachable under its own narrowed state. `if true then 1 else 2` is `{1}`.

### 5.3 Theorem 1: simulation of the full outcome

*If every instruction's law holds for an algebra, the driver over that algebra stands for the concrete step's completion on every execution its start stands for: the same `Done` (state, emitted, changed, notices) or the same `Refused` (reason, stage, origin).*

By induction on the plan's length, which is finite and fixed per transition. The driver is the same for every algebra, and its protocol (record each gate's refusals, then continue on what passes) is what makes the inductive step go through. An execution that refuses at instruction `k` is recorded at `k` by the gate law, and it is not in the passing state, so no later instruction can drop or constrain it. An execution that passes is carried forward by the gate law. The completion's first refusal is the first in plan order, and that order is the same for every algebra because there is one driver and one plan.

The theorem concerns the full outcome, the collecting semantics, so it needs no monotonicity of any combinator: lifting a function to sets of executions preserves inclusion whatever the function. That is the draft's sentence, restricted to where it is true.

**What it rests on.** The instruction laws (premises), the driver's correctness (one small module, held by its own tests and mutations), and `planStep`'s correctness (held by item 78 (b)'s specification step, which states the stage order from `semantics.md` without reading `planStep`). It does not rest on parametricity. No generic function over every carrier is trusted to be uniform: each algebra is a total switch over the instruction kinds, and its law is tested per kind. The type census over the driver (no cast, no `typeof` or comparison on a carrier) is a ratchet against an obvious mistake, not a proof of parametricity (M4).

### 5.4 Theorem 2: transferring weaker claims

A reader that answers a coarser question (a prover: can a step leave the state invalid; SQL: is the row committed) does not need the full outcome everywhere. It needs, at each position, the observation that position *demands* (row 273 C1). *A relation between two algebras under an observation crosses an instruction or a combinator only where row 273's tables say it does*: the operand's observation refines the demand, and for a bound (Over or Under) the cell is ordered. Where the cell is unordered (`getOrElse`, a conditional's test, a fold's elements, `andThen`'s first operand), only Exact crosses.

The provers' root observation (the draft's question 5, as the review answered it): *does an admitted execution produce an `Invalid` attributable to the transition, or succeed with a state outside the claimed domain*. Postconditions are included where the proof claims them, and start, nested-step and output failures stay apart. That needs the guard under *holds*, every value's refusal as one block except a child's `Refused` with its provenance, *hold outcome* at `Hold`, and `Check` under *outcome*. A solver term with one refusal flag passes everything but `Hold`, where it carries the null-refusal condition beside the flag (as `prove/transition.ts` already computes from `nullWrite`).

### 5.5 What item 74 gives

Item 74 checks each instruction's law, and each term evaluator's agreement, on every input up to its scope. That is evidence for the premises of the two theorems, not a proof of them. A law is a claim about every value, and a bounded test can refute it but not establish it. What the theorems add is that no new kind of failure appears from composing parts that each hold: depth costs nothing beyond the parts. What stays bounded is each part, and the length of the data a fold reads (§5.6, 3). Item 74 (f)'s calibration states what the bound misses.

### 5.6 Where the argument does not pass

Each position here is one where agreement on the parts does not give agreement on the whole. It is named, so that an answer there is not taken as covered.

1. **A coarser observation than the position demands** (row 273 C1; §5.4). An over-approximating algebra answers every block there. An exact one declines at build time.
2. **A combinator that reads its operand's node, not only its outcome** (row 273 C5): `arr.with`, `arr.append`, `Opaque` terms, foreign calls, `evaluateCall`, `nodeListAst`; a fold over a path source, which reads it differently from an ordinary path, and `find`'s final held conversion, and a patch that examines its source's AST (`ops/eval.ts:267-283`, `ops/folds.ts:433-458`). Two operands with one outcome can give different results. Until a node carries its type (rule 37, item 69 phase 6) each algebra answers top or declines there. `#794` is the case on record.
3. **A fold's length.** A fold's law is a claim about every list length, checked up to the scope's length. The theorems cover depth, not length.
4. **A fold read as its unrolling** (row 273 C6). `any` over a refused and a true element is true, where `or` refuses.
5. **Operator-specific refusal rules.** The draft's call rule (arguments in order, the first refusal before any null) holds only for operators whose `nulls` is `strict` (`nodeOps.ts:443-464`). An operator with `nulls: 'own'` handles them itself: `null.coalesce` returns a present first operand whatever its fallback refuses (`ops/optOps.ts:17-38`). The law is per operator, from its descriptor, never one generic rule.
6. **The implicit branch outcomes.** A null `Match` subject with no fallback gives null; a non-null unmatched subject refuses, after text holding NUL is screened (`ops/eval.ts:133-162`). These belong to the term evaluator, and each algebra states them.
7. **Facts and partial information.** Branch-local facts, absent slices of a partial environment, and applied evidence need their own laws (`ops/residualize.ts:384-431`, `ops/judge.ts:231-254,437-449`). They belong to the term-level item.
8. **Storage identity.** Equality of logical values does not establish no-op identity, omitted keys, held representation, changed targets or observed writes. Those are parts of `Done` (§2.2) and are compared as such. Today's agreement test drops them (`test/small-agreement.test.ts:117-145`), and it gains them (§7.1).
9. **Build-time refusal.** A reader declining to lower is not an execution refusing an input. An exact algebra's claim is restricted to the plans it accepts (§2.5).
10. **Scoped solver constraints.** Position occupancy, symbol identity, recursive Schema edges and may/must facts stay explicit premises under row 271.
11. **The passes before the code algebra.** The code algebra receives terms after the front's passes (`Front.standard`). Its agreement needs each pass Exact under *outcome* (row 273 C); `#794` broke this too.
12. **The two state checks.** Effect's Schema in process, the plain check on a page: the law between them is a premise (§5.7).
13. **Values outside an answer's domain.** The concrete laws hold for values `covers` admits (row 291 C). Admission and `TakeState` must still give their refusals on everything else, including accessors, proxies and non-enumerable properties. Rule 35 is a boundary guarantee, and no theorem restricted to `covers` discharges it (H4, H5).

### 5.7 The laws item 74 checks per instruction

One row per instruction and algebra. "The same function" means both algebras call one module, so the law holds by construction.

| Instruction | Reference (Effect) | Plain (page) | Code | Interval, solver |
| --- | --- | --- | --- | --- |
| `Admit` | whole check, then snapshot | `taken`: snapshot and plain check | prints `taken` | allows the admission |
| `TakeState` | the copy and check (row 291 A) | `copied` | prints `copied` | allows the check |
| `Guard` | the reader's term evaluator | the same | prints the lowered term | narrows under *holds* |
| `Evaluate`, `Emit`, `Settle` | the reader's term evaluator; the driver's collect and scope | the same | prints them | records every refusal |
| `Variant`, `InsideOption`, `MissingParent` | the shared Effect-free checks | the same function | prints a call to it | encodes the instruction's data |
| `Hold` | the shared absence decision, then the Effect representation | the same decision, then the plain representation | prints `hold` | allows `nullStores` |
| `Put` | `putAt` | the plain `put` | prints `put` | substitution allows the put |
| `Check` | the reference's `Written` | `written` | prints `written` | allows the check |

**The two state checks** (`TakeState`, `Check`, and the representation step of `Hold`). The draft named `Schema.is` as the plain check's oracle. It is not one: a required field held as a non-enumerable own property passes `Schema.is`, and every executing reader refuses it, as `semantics.md`'s decoded-form rules require (H5, reproduced in appendix A3). The law is between the two MetaKit checks, and it covers the admission, the decoded representation, the copy's refusals, the failing place, the owner order and the representation conversion. Effect's Schema is the independent oracle for one component: on values in decoded form (own enumerable data properties, no accessor, no proxy), the reference's whole check admits exactly what `Schema.is` admits. A Schema with no plain form is declined at build time, so the law is never asked of a check it cannot state.

Every cell that is not "the same function" is a differential law against the reference on every small input, and a mutation of that algebra's instruction must turn it red.

## 6. Defects found by the review, for the soundness lane now

Each was reproduced on `095d3eeae` (appendix A3). Each is a defect of today's source under rule 42, independent of this item's build. The coordinating session files them (this note commits no issue). Each fix adds its shape to `test/small-agreement.test.ts`'s fixtures, so item 74 holds it from then on.

| | Defect | Reproduced | Fix, in the lane that owns the files |
| --- | --- | --- | --- |
| **H3** | A false proof. With the guard `Opt.isNone(state.r)`, writing a null to a required `a` and then `r.x := 1` refuses `Invalid` in the reference and the compiled step. `Abstract.checkTransition` and `Prove.transition` both answer `True` (vacuously): the checker assumes every write's parent present before reachability, which contradicts the guard. | yes: reference `Invalid`, compiled `Invalid`, Abstract `True`, Prove `True`; with the writes reversed, `Unwritable` against `True`, `True` | Record each write's failure under the path that reaches it, before adding its success condition (`abstract/stepCheck.ts:172-211`, `prove/transition.ts:639-661`). It is the protocol of §2.2 applied by hand to today's models. Row 295 D's product-side replay of a `True` is not built; the agreement test replays, but its fixtures lacked this shape. |
| **H4** | The loaded step reads its input more than once. With no whole check (`keepsOf` spreads `keepsNone`), `admission` checks the value as given and keeps no snapshot, so each later read of `input.v` reads the caller's object again. | yes: an input whose `v` changes on each read gives `{ a: 1, b: 1 }` with one read in the reference and the compiled step, `{ a: 2, b: 3 }` with three reads loaded; a getter refuses `Input` with no call in the reference, and is called and refuses `Evaluation` loaded | The loaded step's admission takes the plain runtime's snapshot (`taken`), for trusted and received definitions alike. The first half then holds it by construction (§4.4). |
| **H5** (blame) | A start state whose copy fails refuses `Invalid({ origin: Selection })`, not `State({ at })`. Row 291 A says a start the Schema refuses is the caller's fault, and the provers count `Invalid` against the transition. | yes: a required `a` held non-enumerable, no writes: `Schema.is` true; the reference and compiled step refuse `Invalid`, origin `Selection`, at `a` | `writtenStage.ts`'s `copy` (about `:85-93`) and the lowered `copied` refuse `State({ at })` for a start whose copy fails. |
| **M5** | The Abstract replay re-evaluates values to guess whether an `Invalid` came from a child step, including the fields of an emit whose condition is false. | yes: a null onto a required field gives `False`; adding a disabled emit with a division by zero gives `Unknown`; the reference refuses `Invalid` both times | Carry the refusal's provenance (stage, origin, child) in the step's outcome, and have the replay read it (`abstract/replay.ts:333-407`). The first half's typed completion (§2.2) carries it for every reader. M5 costs precision, not soundness: the answer becomes `Unknown`, never a wrong `True`. |

## 7. The order, and the size

### 7.1 The first half: the concrete readers on the plan

**It is not built before stage 1's gate on present evidence** (M1, accepted). Row 294 I allowed it "if the note shows the specialised step keeps today's lowered form within the page and bundle budgets", and only after item 78 (b). Neither holds today. `packages/metakit/test/spec/` does not exist, so item 78 (b) has not covered the step's stages. The evidence was a toy, and the headroom is half a percent. The step-time gates measure growth with collection size, so a uniform slowdown passes them (`test/each-step-time.test.ts:43-45`, `test/lowered-step-time.test.ts:49-51`). Much of what made the half urgent is also already done: `#889`'s defect and `#887`'s marker are gone, and `#880` is closed by row 290 except for H4, which §6 fixes directly.

What would earn pre-gate permission is a **representative probe** (step 0), accepted only if all of these hold:

- both bundlers within every ceiling of §4.5, and the import-closure checks unchanged;
- absolute timings no worse than today's for a warm step, a chained step and a refusing step, under the reference and the compiled step, beside the existing scaling gates;
- the byte-identical differential (§4.2) passing on every fixture that lowers;
- item 78 (b) covering the step's stages, with its stage mutations.

If it passes before the gate, steps 1 to 4 may follow before the gate. If it does not, they come after.

The steps, each landing on its own:

0. **Representative probe** (about 1 day): `planStep`, the driver and the reference algebra under `transitionStep.ts`, measured as above. Kept if it passes; it is step 1's first commit.
1. **The plan, the driver and the reference algebra** (`stepPlan.ts`, `stepDriver.ts`). `stages`, `writeOne` and `admission`'s sequencing go. The typed completion carries provenance and `changed`. Behaviour-preserving apart from H5's reason, if §6 has not fixed it yet. About 2.5 days.
2. **The shared Effect-free operations and the plain algebra.** The structural write checks and the absence decision move to Effect-free modules that both concrete algebras call. The loaded step runs its decoded plan with the plain algebra, and the interim adapter goes. About 2 days.
3. **The code algebra.** Two passes, behind the byte-identical differential, then the old `lowerStep` and `compileLowerWriteChecks.ts` are deleted. About 3 days.
4. **The row patch.** `Machine.each`'s `writeStepRefusal` and the lowered rows' write checks (`compileRows.ts:310-354`, `loweredRows.ts:112-166`, `loweredWritten.ts:126-153`) run the plan's write instructions. It is no longer optional: without it the half does not remove the row patch's copy, which the draft claimed. About 2.5 days, measured by `keyed-step-time`.

**About 11 days with step 0**, with mutations: an instruction dropped from `planStep` (item 78 (b)'s comparison and every algebra's test go red); one algebra's instruction broken (that algebra's law row goes red); the driver continuing before recording a gate's refusal (the H3 fixture goes red); a cast planted in the driver (the type census).

### 7.2 The second half: the provers on the plan (after the gate)

In this order, each measured by item 74 and item 78:

1. **The Abstract checker** (about 5 days): an interval-and-facts algebra driven by the plan. `afterWrites` as a step model, `parentsPresent` and its variant reading go. The record-then-narrow protocol replaces §6's hand fix.
2. **The Z3 prover** (about 8 days, with row 271): a solver algebra; its step model goes.
3. **`prove/implementsEmits.ts` and `mutantEquivalenceGoals.ts`** (about 2 days): onto the solver algebra or the plan's data.
4. **SQL reads the plan's write checks** (about 1 day); its `UPDATE` keeps its shape.

**About 16 days.** Answers change in steps 1 and 2 where the old models were looser or wrong. Each change is a finding under rule 42, and the provers' version keys move by row 295 E.

### 7.3 What leaves the item: the term level

The draft's second half began with "`evalNode` becomes the generic term evaluator; residualize and judge become partial domains; `compileNode` becomes the code domain's term operation", then SQL's terms as a domain. **That leaves item 76 and becomes its own item.** The reasons:

- **It is a different object.** The plan is the step, and its parts are instructions. A term is a tree whose parts are operators. Their arguments are different too: the step's is §5's induction over a plan, and the term's is an induction over node kinds with per-operator laws, which §5.6 shows is per descriptor (`nulls: 'own'`, the implicit arms, fold binders, facts), not one generic rule.
- **Its readers are not step readers.** Residualize and judge evaluate terms and run no step. The step meets them only at `Transition.can`, which is `guard` over the partial algebra (§2.6).
- **The descriptors do not yet hold the lowering knowledge** the draft assumed (the review's second Low): `compileNode.ts:43-74,325-490` holds its own dispatch table and specialised logic. Moving that onto rule 27's descriptors is the real work, and it is term-level.

This narrows item 76's claim to: *the step's stages are written once as a plan; every reader that runs or models a step reads that plan through one driver; the compiled and loaded steps are that plan's interpreter specialised or decoded*. The term-level item keeps the draft's estimate (6 to 8 days, then SQL's terms at about 4) and its place after the gate.

### 7.4 What each step breaks

- **§6's fixes:** some prover `True`s become `False` (H3), and some refusals become `State` instead of `Invalid` (H5), which changes `Why` on those paths. Each is a changelog line.
- **First half:** nothing published. Internal modules move, `metakit/lowered@2` keeps its names, the version key `passes-js` moves, and the bundle format is row 290's. `Transition` gains a plan; whether that is public (a reader of plans outside the package) is for later.
- **Second half:** `True`s that become `Unknown` or `False`. Row 80's `Unknown` ceilings are reported where they would rise, never raised.

## 8. The size of the rebuild, against the seam map

The draft's inventory is stale. Corrected against the source and the review's M3:

| Copy | Draft said | Now |
| --- | --- | --- |
| `#889`, the compiled step's stages | removed by the first half | **its defect is gone** (`loweredBase.ts` imports `CheckingStage`; `compileLower.ts` walks `StepOrder`). What the first half removes is the broader duplication of each stage's meaning |
| `#887`, absence in the compiled step | removed by the first half | the marker is gone; the absence *decision* in `loweredHold.ts:161-188` remains and goes in step 2 |
| `#880`, the loaded step | two cells | closed by row 290 except H4 (§6); the interim adapter goes in step 2 |
| `#906`, the machine door | a copy | **not a copy**: both doors call `dispatched`. The cell is corrected |
| `#906`, `Machine.each` | optional step 5 | a real copy, with compiled counterparts; step 4, not optional |
| `#906`, Abstract and Z3 | second half | the same, plus `prove/implementsEmits.ts` and `mutantEquivalenceGoals.ts`, which the draft missed |
| SQL's own `variantChecks` call | not listed | second half, step 4 |

| Half | Copies removed | Lines touched (by reading) | Days |
| --- | --- | --- | --- |
| First | the stage meanings in the compiled step and `compileLowerWriteChecks.ts`; the loaded adapter; `#887`'s decision; the row patch and its lowered counterparts | about 1,600: `transitionStep.ts` 474, `lowerStep` and the write checks about 440, `interpreterLoad.ts` 299, `writeStepChecks.ts` 96, the row patch's and lowered rows' write paths about 300 | about 11 |
| Second | the Abstract and Z3 step models, `implementsEmits`, mutant equivalence, SQL's derived checks | about 2,200: `abstract/stepCheck.ts` 696, `abstract/afterWrites.ts` 261, `prove/transition.ts` 693, `prove/implementsEmits.ts` 328, `mutantEquivalenceGoals.ts` 273 | about 16 |
| Term level (own item) | evaluation order and the implicit arms in four evaluators | about 2,000 | about 10 to 12 |

## 9. Where this is not worth it

- **SQL's `UPDATE`** (§3): a set-based statement is the right shape for a database.
- **A separately written fast concrete step.** The draft's fallback, if the driver cost a gate, was the concrete algebra inlined by hand. That reintroduces the copy this item removes (the review's third Low). The fallback now is to *generate* the inlined reference from the plan, by the same staging the compiled step uses, printed into a source module at build time and held by the same byte-identical and differential tests. The stage meanings stay written once.
- **Judge as a step algebra.** Only `guard` over the partial algebra (`Transition.can`).
- **The history codec, the artifact decoder, the printers, the observed-write fold.** They run no step; the order tables and `Why` are their seam.
- **A proof of §5.3 in Lean.** Row 294 F defers it until the interface is unchanged through a release. The plan form makes it smaller when it comes: the theorem is about a list and a driver, not a higher-order skeleton.

## 10. Seams (rule 47)

**Concepts touched** ([the seam map](../../packages/metakit/docs/seams.md)): a step's stages and their order; absence and the hold of a written null; refusal and its order, with provenance; the domain of an answer (second half only).

**A step's stages and their order.** One new *consumes* value: `stepPlan` (the plan from `planStep`, run through `stepDriver`).

| Reader | Today | After §6 | After the first half | After the second |
| --- | --- | --- | --- | --- |
| Reference step | *consumes* `StepOrder`, `WriteOrder` | the same | *consumes* `stepPlan` | the same |
| Compiled step | *consumes* `StepOrder`, `WriteOrder`; stage meanings its own | the same | *consumes* `stepPlan` at build | the same |
| Loaded step | *consumes* `hostStages`; *own copy* (the adapter), `#906` | the same, read-once fixed | *consumes* `stepPlan` | the same |
| `Machine.each` patch and lowered rows | *own copy*, `#906` | the same | *consumes* `stepPlan`'s write instructions | the same |
| Machine door | *own copy*, `#906` (wrong) | **corrected to *consumes* `dispatched`** | the same | the same |
| Abstract checker | *own copy*; *consumes* `stepWith` by replay | own copy with H3 fixed; replay reads provenance (M5) | the same | *consumes* `stepPlan` |
| Z3 prover | *own copy*; *consumes* `run` by replay | own copy with H3 fixed | the same | *consumes* `stepPlan` |
| `implementsEmits`, mutant equivalence | *own copy* (not in the map) | **added to the map as *own copy*** | the same | *consumes* `stepPlan` |
| SQL, Drizzle | *consumes* `StepOrder`; derives `variantChecks` itself | the same | the same | *consumes* `stepPlan`'s write data |
| History codec | *consumes* `Why`, `CheckingStages` | the same | the same | the same |
| Residualize, judge, artifact decoder, printers | *does not meet* | the same | the same | the same (term level: own item) |

**Absence and the hold of a written null.**

| Reader | Today | After the first half |
| --- | --- | --- |
| Reference step | *consumes* `heldAbsence`, `refusesNull` | *consumes* the shared absence decision through `Hold` |
| Compiled step and lowered runtime | *own copy* of the decision in `loweredHold.ts` (`#887`'s remainder) | *consumes* the same decision, printed as a call |
| Loaded step | *consumes* `heldAbsence` through the adapter | *consumes* the same decision through the plain algebra |
| Abstract, Z3, SQL | *consume* `absenceOf` | the plan's `Hold` data in the second half |

**Refusal and its order.** The first refusal is the first in plan order, decided once by the driver for every algebra. Provenance (stage, instruction, origin, child) is part of the completion: the Abstract replay consumes it instead of re-deriving it (M5).

**The domain of an answer.** Unchanged in the first half. In the second, the provers' replay reads the plan's admitted domain, and their own copies are gone.

**How agreement is held.** By construction where two algebras call one module (the structural checks, the absence decision, the driver and the plan themselves). By the byte-identical differential while the code algebra replaces `lowerStep`. By item 74's per-instruction laws (§5.7) and by item 78 (b)'s specification step, the reader that does not call `planStep`. By the H3, H4 and H5 shapes in the agreement fixtures. By the mutations of §7.1.

**What else gives this meaning.** `semantics.md` §6, which can be printed from a plan; the specification step in `test/spec/` (row 294 C), the one deliberate second copy; the front's passes, whose claims are part of the code algebra's argument (§5.6, 11).

## 11. Answers to the draft's seven questions

1. **Direct style for the solver:** enough for sequential gates, with scopes for emits and term branches. No continuations (§2.4).
2. **The step level without the term level:** worth having. The term level leaves the item (§7.3).
3. **Byte-identical output:** kept as the migration gate, extended to imported helpers and declined definitions' diagnostics, made reachable by two passes (§4.2).
4. **Lowered by default:** no (§4.4).
5. **Root observation:** a transition-attributable `Invalid`, or a success outside the domain; *hold outcome* stays one instruction with three classes (§5.4, §2.5).
6. **The four copies:** filed as `#906`. The door is not a copy, and two more readers are (§8).
7. **Plain forms for refinements:** their own item. The draft's count of nine of thirteen example machines that do not lower is re-measured before it is used to prioritise.

## 12. The review's findings and their disposition

Sixteen findings: sixteen accepted, none rejected. "Probed" means reproduced in appendix A3 or A4; "read" means checked in the source at `095d3eeae`.

| Finding | Verdict | Evidence | Section changed |
| --- | --- | --- | --- |
| **H1.** `Go`/`Stop` cannot express conditional emits, collected refusals, scoped branches, changed targets or provenance; one `V` is too permissive; the write checks import Effect | Accepted; redesigned | read: `transitionStep.ts:151-158,236-265`, `compileLower.ts:201-212,281-284`, `writeStepChecks.ts:6`; probed: A4's driver expresses gate, collect and scope over three algebras | §0, §1, §2 (rewritten) |
| **H2.** The induction: the join law contradicts exactness; per-value sets lose correlation; inclusion does not replace row 273's variances | Accepted | read: rows 271 A to D, 273 C | §5 (rewritten as two theorems) |
| **H3.** A false proof: a later write's parent assumption erases an earlier `Invalid` | Accepted; a defect now | probed (A3): reference and compiled `Invalid`, Abstract and Prove `True`; A4 shows record-then-narrow keeps it | §2.2, §6, §7.2 |
| **H4.** The loaded step does not read its input once | Accepted; a defect now | probed (A3): three reads and `{ a: 2, b: 3 }` loaded; read: `interpreterLoad.ts:163-170`, `transitionStep.ts:305-327` | §4.4, §6, §5.6 (13) |
| **H5.** `Schema.is` is not the oracle; a start-copy `Invalid` blames the transition | Accepted; the blame part is a defect now | probed (A3): `Schema.is` true, every reader `Invalid` with origin `Selection`; read: `writtenStage.ts:85-93` | §2.5, §5.7, §6 |
| **M1.** The first half has not earned pre-gate permission | Accepted | read: no `test/spec/`; budgets as in §4.5; scaling-only gates (`each-step-time.test.ts:43-45`) | §7.1 |
| **M2.** Byte identity needs two orders; contract and pass versions are stale | Accepted | read: `compileLower.ts:160-179` (the lazy `kept()`); the draft's A2 shows `k8` after `w4`, `h5`; `compileJsPipeline.ts:48,186` | §4.2, §4.3 |
| **M3.** The inventory is stale and incomplete | Accepted | read: `loweredBase.ts` imports `CheckingStage`; `machineRun.ts:90`, `loweredStep.ts:254`; `prove/implementsEmits.ts:136,151`, `mutantEquivalenceGoals.ts:187,270` | §0, §3, §8, §10 |
| **M4.** Failure positions missing; the census cannot establish parametricity | Accepted | read: `nodeOps.ts:443-464`, `ops/optOps.ts:17-38` | §5.3, §5.6 |
| **M5.** Replay reconstructs provenance by re-evaluating, reading disabled emits | Accepted; a defect now | probed (A3): `False` without the emit, `Unknown` with it | §2.2, §6 |
| **M6.** A stage alone is not a prefix; dispatch outside `StepOrder` | Accepted | read: `can.ts:42-67`, `machineRun.ts:90`, `historyWire.ts` | §2.6 |
| **M7.** Staging amends row 293 D | Accepted | read: row 293 D | §4.1, §13 |
| **L1.** The inventory is dated | Accepted | read: `status-2026-12-20.md` | §0, §8 |
| **L2.** Descriptors do not hold the lowering knowledge | Accepted | read: `compileNode.ts`'s own dispatch | §7.3 |
| **L3.** The fallback reintroduces the copy | Accepted | the fallback is now a generated inlined reference | §9 |
| **L4.** The differential drops origin, changed targets and identity | Accepted | read: `small-agreement.test.ts:117-145` | §5.6 (8), §7.1 |

## 13. Open for the maintainer

1. **The redesign.** The plan, the driver and per-instruction algebras replace the draft's value-domain skeleton. A decision row should record it, amending row 293 C (the generic object is the step plan, not a value domain) and D (the specialiser is the staged driver, not `residualize`; SQL is not an instance; a loaded definition stays a `Transition`).
2. **Narrowing item 76.** Generic term evaluation and SQL's term lowering become their own W12 item, after the gate. Item 76's claim is rewritten as §7.3 states it. The item's text and done-when change with the row.
3. **Pre-gate permission withdrawn on present evidence.** Row 294 I's permission stands only through step 0's probe and item 78 (b) (§7.1). The order this note proposes: §6's four defects now, in the soundness lane; item 78 (b); item 75's tables and its checked-state brand (which `TakeState` returns); then step 0.
4. **Two concrete algebras or one.** The reference and the plain algebra differ in how a state holds absence (Effect's `Option` against the plain tag) and in their Schema check. Collapsing them would make the reference *be* the page's interpreter. That is `#904`'s and item 75's question, and this note assumes two.
5. **Whether a `Transition`'s plan is public.** Internal in the first half. A plan reader outside the package (a visualiser, a host's own executor) would make it a published shape.
6. **Filing.** H3, H4, H5's blame and M5 need issues, and the seam map's door cell and the two missing reader cells need correcting (§10). This note files none.

## Appendix: probe output

### A1. Draft, 2026-12-19: one skeleton, three domains, and what control costs

`zz-probe-76-b.test.ts` (draft) wrote a four-stage skeleton once, typed over a domain with Effect's `HKT`, and ran it over concrete, code and interval domains. Kept for its cost figures (continuations against direct style). Its design is superseded by §2.

```
continuation style: direct 19ms, domain per step 364ms (x19.2), domain once 341ms (x17.9)   (2,000,000 steps)
continuation style, second run: direct 34ms, domain per step 449ms (x13.4), domain once 405ms (x12.1)
direct style (Go/Stop): direct 22ms, direct-style domain 143ms (x6.5)   (2,000,000 steps)
```

### A2. Draft, 2026-12-19: today's lowered output, and the reference's time

`zz-probe-76-a.test.ts` (draft) printed `Compile.source` for the `Add` transition of `test/interpreter-load.test.ts` and timed it. The printed module, abridged, shows the resolution order of §4.2 (`k8` allocated after `w4`, `h5`):

```
export default ((state,inputGiven,supplied)=>{const inputTaken=taken(c0,inputGiven,"Input");if(!inputTaken["ok"]){return inputTaken;}…const c=copied(k8,state);if(!c["ok"]){return c;}const given=state;(state=c["state"]);try{const g=is(read(at(state,"status")),"open");if((g!==true)){return unguarded(g);}}catch(error){return guardRefused(error);}try{const v0=add(…);const v1=read(at(input,"by"));const emitted=[];…(n=put(s,w4,hold(v0,h5,s,w4)));…const checked=written(k8,state,s,t9,given,c["copies"]);if(!checked["ok"]){return checked;}…return {"ok":true,"state":s,"emitted":emitted,"writes":writes};}catch(error){return refused(error);}})
ns per step: reference 133402, compiled 145502, reference chained 53293
```

Its example-machine counts (nine of thirteen do not lower, eight for a refinement with no plain form) predate `metakit/lowered@2` and are to be re-measured (§11, 7).

### A3. Revision, 2026-12-21: the review's findings on today's source

`zz-probe-76r-a.test.ts` at `095d3eeae`, run with `npx vitest run` from the repository root.

H3, with the guard `Opt.isNone(state.r)`, from `{ a: 1, r: null }`, input `{ v: null }`:

```
H3 NullFirst {"ref":"Invalid","comp":"Invalid","abs":"True","prove":"True"}
H3 ParentFirst {"ref":"Unwritable","comp":"Unwritable","abs":"True","prove":"True"}
```

H4, a transition writing `input.v` to `a` and to `b`, its input a proxy whose `v` gives 1, 2, 3 on successive reads, then a getter:

```
H4 reference {"ok":{"state":{"a":1,"b":1},"emitted":[]}} reads 1
H4 loaded {"ok":{"state":{"a":2,"b":3},"emitted":[]}} reads 3
H4 compiled {"ok":{"a":1,"b":1}} reads 1
H4 getter reference {"_tag":"Input"} calls 0
H4 getter loaded {"refusal":{"reason":"unsupported","at":"path","detail":"an accessor or a property no decoded value holds, which no reader runs","_tag":"Refusal"},"_tag":"Evaluation"} calls 1
```

H5, a state `Struct({ a: Int })` whose `a` is a non-enumerable own property, and a transition with no writes:

```
H5 Schema.is true
H5 ref {"origin":{"place":[],"_tag":"Selection"},"at":[{"name":"a","_tag":"Field"}],"_tag":"Invalid"}
H5 compiled {"_tag":"Invalid","origin":{"_tag":"Selection","place":[]},"at":[{"_tag":"Field","name":"a"}]}
```

M5, a null written to a required `Int`, without and with a disabled emit whose field divides by zero:

```
M5 false {"ref":"Invalid","abs":"False"}
M5 true {"ref":"Invalid","abs":"Unknown"}
```

### A4. Revision, 2026-12-21: a plan, one driver, three algebras

`zz-probe-76r-b.test.ts` wrote a toy plan (`Guard`, `Evaluate`, `EmitWhen`, `Settle`, `MissingParent`, `Hold`, `Put`), one driver with the record-then-narrow protocol, and three algebras: concrete, code (printed source), and collecting (an exact symbolic algebra over a finite set of environments, `v` in `{null, 1}`, `r` in `{null, {x: 0}}`). It also ran the H3 model, every write's parent assumed present first, over the same set. The control forms:

```
B nullFirst concrete {"why":"Invalid a"} {"why":"Guard"} {"why":"Unwritable r.x"} {"why":"Guard"} | collecting ["Guard","Invalid a","Unwritable r.x"] | global ["Guard"]
B parentFirst concrete {"why":"Unwritable r.x"} {"why":"Guard"} {"why":"Unwritable r.x"} {"why":"Guard"} | collecting ["Guard","Unwritable r.x"] | global ["Guard"]
B scope n=0 {"why":"Evaluation"} n=1 {"ok":{"a":1,"r":null,"v":1,"n":1},"emitted":[2]}
B code if(guard(e)!==true)return R("Guard");const v0=f0(e);const v1=f1(e);const r=first(v);if(r)return R("Evaluation");if(v0===null)return R("Invalid a");e=put(e,"a",v0);if(e.r===null)return R("Unwritable r.x");if(v1===null)return R("Invalid r.x");e=put(e,"r.x",v1);
```

The collecting algebra's refusals are exactly the union of the concrete runs'. The global-parent model reports only `Guard`, so a property "no step leaves the state invalid" would be judged true: H3's mechanism. A disabled emit's field is never evaluated, and a refused field elsewhere is collected and refuses at `Settle`.

Cost, 1,000,000 steps of the seven-instruction `nullFirst` plan, against the same step by hand:

```
B cost round 0: by hand 31ms, driven 303ms (x9.9), 303ns a step
B cost round 1: by hand 41ms, driven 274ms (x6.6), 274ns a step
```

A toy: §7.1's step 0 measures the real step.
