# MetaKit: one step plan, read by every reader (W12 item 76)

A design note for [W12 item 76](./metakit/workstreams/W12/item-76.md), decided in [row 297](./metakit/decisions/297.md) (amending [row 293](./metakit/decisions/293.md) C and D and [row 294](./metakit/decisions/294.md) E and I), aligned with [row 296](./metakit/decisions/296.md) (equality congruence, `#904`) and [row 298](./metakit/decisions/298.md) (closed obligation algebra and pre-code admission). It specifies how a step's stages are represented once as a phased plan, driven by one frame-threading driver, specialised into the compiled and loaded steps, and proved sound across exact and over-approximating readers.

**Status (2026-12-21).** Round 3 revision, decided in [row 297](./metakit/decisions/297.md) (`4ed5cb631`) and revised after two independent design reviews by the other model family: Round 1 ([design-review-step-codex-2026-12-21.md](./metakit/probes/design-review-step-codex-2026-12-21.md), verdict *Rework*, 16 findings all accepted in `7c3126bdf`) and Round 2 ([design-review-step-2-codex-2026-12-21.md](./metakit/probes/design-review-step-2-codex-2026-12-21.md), verdict *Rework*, 5 High, 5 Medium, 2 Low findings and 9 required design corrections in §10 — all accepted and closed in this revision; full disposition in §11). **Current codebase state (`ca1c8d9ff`):** the four Wave 1 soundness defects exposed by Round 1 (`#922` parent-assumption hoisting in `abstract/stepCheck.ts` and `prove/transition.ts`, `#923` loaded input/supplied snapshotting in `interpreterLoad.ts`, `#924` observed replay in `abstract/replay.ts`, `#919` start-copy `State` blame in `writtenStage.ts` and `loweredWritten.ts`) have landed in source; their separate independent Wave 1 soundness review remains owed per `docs/design/metakit/reviews.md`. **No item 76 production code or step 0 probe has started:** step 0 waits on Gate 0 (§7.2), including a confirming Codex review of this Round 3 revision, item 78 (b)'s independent specification step, and item 75's Round 3 contracts. Historical probe outputs from 2026-12-19 (`c9169d914`) and 2026-12-21 (`095d3eeae`) are preserved with their commit identifiers in the Appendix. Claims marked *by reading* were verified against `ca1c8d9ff` without executing tests.

Measures are the project's ("What a delegated judgement aims for", root `AGENTS.md`): the best design, not the smallest change; correct by construction before checked; state the seams.

## 0. The problem, and the idea

A step is a fixed sequence of eight stages (`StepOrder`: `Input`, `Supplied`, `State`, `Guard`, `WriteValues`, `EmitValues`, `Writes`, `Written`) and five per-write substages (`WriteOrder`: `Variant`, `InsideOption`, `MissingParent`, `Hold`, `Mutate`) in `writeStepOrder.ts`.

**What exists at `ca1c8d9ff`.** The *order* tables (`StepOrder`, `WriteOrder`, `CheckingStages`) and refusal-reason vocabulary (`refusalReasons.ts`, `#898`) already exist once, and Wave 1 patched four acute soundness bugs in place (`#922`, `#923`, `#924`, `#919` blame). What is still written independently several times is the *operational meaning and reachability control* of each stage (`#906`, `#887`):

- the reference (`transitionStep.ts`: `stages`, `writeOne`, `admission`, `putAt`);
- the compiled step (`compileLower.ts`: `lowerStep`, `compileLowerWriteChecks.ts`) printing JavaScript over an Effect-free runtime (`lowered*.ts`, including the remaining absence decision copy in `loweredHold.ts`, `#887`);
- the loaded step (`interpreterLoad.ts`), running an interim adapter (`keptStage`, `refusedOf`, `absenceHold`, `admittedStage`) written to be deleted;
- `Machine.each`'s row patch (`machineEachFold.ts`: `writeStepRefusal`, `patchElement`'s `emitsBeforeWrites` precedence) and its compiled counterparts (`compileRows.ts`, `loweredRows.ts`, `loweredWritten.ts`);
- the execution-modeling proof readers: Abstract (`abstract/stepCheck.ts`, `abstract/afterWrites.ts`), Z3 (`prove/transition.ts`), emit contracts (`prove/implementsEmits.ts`), and mutant equivalence (`mutantEquivalenceGoals.ts`), each encoding its own write preconditions, parent updates, and stage control.

Wave 1 proved why shared order tables alone do not prevent false proofs: `#922` occurred even though `abstract/stepCheck.ts` and `prove/transition.ts` had the writes in order, because their symbolic control hoisted later structural assumptions across earlier writes. Simply handing a reader plan *data* without the driver's execution control lets the same class of bug return.

**The idea.**

1. **A phased, privately constructed `StepPlan` (consuming item 75's bound writes and closed obligations).** One function, `planStep`, is the only *step-execution* code that walks `StepOrder` and `WriteOrder` to sequence a step (metadata/wire/printer readers still read the stage vocabulary without executing steps). `planStep` takes only an executable definition carrying non-empty admission (`Transition.Top` or a verified `Loadable`) and builds a `#private`-branded, four-region plan whose writes already carry item 75's `BoundWrite` (`WritePlan`: `Store | Hold | Impossible`) and whose emits are explicit scoped subprograms.
2. **One frame-threading driver (`stepDriver`) owns every control transition.** The driver threads an explicit execution frame (`Frame`) and an append-only store of guarded terminal outcomes (`Terminals`). Every gate — including structural checks and **refusing mutation** (`Mutate`) — returns self-contained guarded refusals (frozen under the path condition at that gate, carrying item 75's `RefusalOccurrence`) *and* a narrowed continuing `Frame`. Emit scopes explicitly split enabled, skipped, and condition-refusing executions and explicitly rejoin them so branch assumptions never leak.
3. **Each reader supplies a `StepAlgebra` over nominally separated carriers.** Concrete readers (reference, plain/loaded) erase symbolic path components to zero cost; symbolic proof readers (Abstract, Z3, `implementsEmits`, `mutantEquivalenceGoals`) run the same driver over interval or solver frames; the two-pass code algebra stages the plain algebra at build time under a denotational soundness law. Generic term evaluation stays per reader (row 297 C).
4. **Clean cross-design boundaries.** Item 75 (and row 298) owns closed admission/obligation transforms, `bindWrite`, `WritePlan`, `Absence`/`nullStores`, `Checked<S>`, and `RefusalOccurrence`/claim classifiers. Row 296 owns the logical evaluation domain, destination-only storage reconstruction, `sameStored` vs logical `same`, and union-read ambiguity. Item 76 consumes both without duplicating or re-deriving either.

## 1. The decisions (row 297, refined in Round 3)

1. **Phased `StepPlan` with private construction (`stepPlan.ts`).** Built once per executable definition (`Transition.Top` or verified `Loadable` with non-empty admission). Consumes item 75's `BoundWrite` (`Store | Hold | Impossible`), typed slot references (`WriteSlotRef`, scoped `EmitFieldSlotRef`), and closed owners (§2.1, §2.2).
2. **One frame-threading driver (`stepDriver.ts`).** Threads an explicit symbolic execution frame (`Frame`) and immutable accumulated terminals (`Terminals`) across four control primitives: **Gate** (returning guarded terminals + continuing frame), **Collect**, **Scoped Emit + Join**, and **Refusing Mutation** (`Mutate`, returning updated working state + `ChangeDecision` + deferred observation info or mutation refusal) (§2.3).
3. **Nominally separated carriers (`StepAlgebra`).** Raw, admitted, checked-state, working-state, logical-value, stored-value (including explicit `DeleteToken`), and frame carriers are nominally distinct, enforced by private brands and negative compile-time tests (§2.4).
4. **Complete five-part admission (`Admit`).** Snapshotting (`taken`) is one part of admission; `Admit` owns snapshot, stage/place preservation, `decoded`, all recorded `admits` predicates, and binding the snapshot into `env` for both `Input` and `Supplied`, trusted and received (§2.2).
5. **Explicit Row 296 boundary.** Term evaluation produces recursive logical values; `Hold` + `Mutate` reconstruct destination storage from `WritePlan` alone; change detection, no-op identity, and state/write comparisons use `sameStored`; `TakeState` admission never implies whole-value union readability (§2.6).
6. **Complete internal completion and reader projections.** `StepCompletion` carries stored state, emitted records, ordered changed targets, deferred `onWrite` notices (released only after `Written` passes), no-op identity, and item 75's full `RefusalOccurrence`; each reader defines its observation projection (§2.7).
7. **No data-only escape hatch for execution-modeling proof readers.** `Abstract`, `Prove.transition`, `prove/implementsEmits.ts`, and `mutantEquivalenceGoals.ts` all consume guarded outcomes and reachability from the symbolic `stepDriver`. `Machine.each` shares emit-vs-write precedence inside the row-step subprogram (§3).
8. **Staged compilation under a denotation law.** Two-pass code algebra (resolve in diagnostic order, then print in execution order), byte-identical migration gate against `lowered@2` (or `@3` post-row-296), proved by a staged denotation theorem (Theorem 1C) with explicit five-condition early-exit soundness (§4.2, §5.4).
9. **Repaired soundness argument.** Separate theorems for exact simulation (Theorem 1A), sound over-approximation permitting overlap with monotone terminal preservation and concrete replay obligations (Theorem 1B), staged denotation (Theorem 1C), and weaker-claim transfer under row 273 (Theorem 2) (§5).
10. **Three-gate schedule and vertical step 0 probe.** Strict separation between Gate 0 (prerequisites to start step 0), Gate 1 (evidence produced by a real vertical step 0 probe covering reference, loaded, compiled, and row patch to earn pre-gate production permission), and Gate 2 (full first-half migration completion), followed by the second half after stage 1's gate (§7).

## 2. The plan, the execution frame, the driver, and the algebra

### 2.1 Phased `StepPlan` and private construction invariants

A flat `ReadonlyArray<Instruction>` cannot rule out malformed sequences (a `Put` without a `Hold`, a `Hold` reading another write's slot, an emit field read outside its emit scope, or `Check` before `Settle`). Instead, `StepPlan` has a **private `#brand` construction boundary** and four phase-typed regions matching the four operational regions of a step. Only `planStep` constructs a `StepPlan`; an internal private lowering inside `stepPlan.ts` may compile a validated `StepPlan` into a compact instruction vector for concrete dispatch speed without ever exposing an unchecked instruction array constructor.

```ts
// stepPlan.ts (new): private construction boundary
export declare class WriteSlotRef {
  readonly #writeSlot: true
  readonly writeIndex: number
}

export declare class EmitFieldSlotRef {
  readonly #emitFieldSlot: true
  readonly emitIndex: number
  readonly fieldIndex: number
}

export interface EmitScopePlan {
  readonly emitIndex: number
  readonly tag: string
  readonly when: Option.Option<Node.Node>
  readonly fields: ReadonlyArray<{
    readonly fieldIndex: number
    readonly name: string
    readonly slot: EmitFieldSlotRef
    readonly node: Node.Node
  }>
}

export interface BoundWriteStep {
  readonly writeIndex: number
  readonly slot: WriteSlotRef
  readonly target: ReadonlyArray<string>
  /** Consumed directly from item 75's `bindWrite` or verified portable reconstruction. */
  readonly variant: VariantDecision             // `Checks(VariantWrite)` | `Impossible(UnwritableDetail)`
  readonly options: OptionPlaces                // ancestor option positions derived once
  readonly parents: ParentPlaces                // ancestor nullable/optional positions derived once
  readonly plan: WritePlan                      // item 75: `Store` | `Hold(HoldPlan)` | `Impossible(Unwritable)`
  /** False for all non-opaque plans (typed invariant eliminating `DeleteToken` where impossible). */
  readonly canDelete: boolean
  readonly keyedFamily: 'keyed' | 'unkeyed'     // preserves keyed/unkeyed bundle closure split
}

export declare class StepPlan {
  readonly #plan: true
  readonly admission: {
    readonly input: AdmissionSpec               // whole check (when present) + recorded `Check` + `CopyGuide`
    readonly supplied: AdmissionSpec
    readonly owners: NonEmptyReadonlyArray<OwnerSpec> // non-empty: closed obligation carrier (row 298)
  }
  readonly guard: {
    readonly node: Node.Node
    readonly triviallyTrue: boolean
  }
  readonly evaluation: {
    readonly writes: ReadonlyArray<{
      readonly writeIndex: number
      readonly slot: WriteSlotRef
      readonly target: ReadonlyArray<string>
      readonly node: Node.Node
    }>
    readonly emits: ReadonlyArray<EmitScopePlan>
  }
  readonly writes: ReadonlyArray<BoundWriteStep>
  readonly check: {
    readonly owners: NonEmptyReadonlyArray<OwnerSpec>
  }
}
```

**Eligibility and construction invariants:**

- **No unplaced `Transition.Part`:** `planStep` accepts only `Transition.Top` (whose writes are already `BoundWrite`s from item 75's `bindWrite` and whose `owners` are guaranteed non-empty by row 298's closed obligation algebra) or `planLoadable(loadable)` (which refuses `keeps.length === 0` with `MissingAdmission`). Passing a `Transition.Part` or an unbound `WriteEquation` is a compile-time type error.
- **No structural misordering:** Because the four regions are separate fields of `StepPlan`, `Check` can never precede `Settle`, `Mutate` can never occur without its paired `BoundWriteStep` (`Variant` → `InsideOption` → `MissingParent` → `Hold` → `Mutate`), a `WriteSlotRef` belongs to one `writeIndex`, and an `EmitFieldSlotRef` is visible only inside its `EmitScopePlan`.
- **`Impossible` writes scheduled at `Variant`, never hoisted to build time:** If `bindWrite` produced `WritePlan.Impossible` (or a failed `VariantDecision`), `planStep` does *not* reject the transition at planning time. It places the `Impossible` decision in that write's `Variant` substage so that an earlier `Guard` refusal or `WriteValues`/`EmitValues` refusal still takes precedence over an unreached impossible write, matching `writeStepChecks.ts:34-37` (`variantProblem` accepting `Result`).
- **Compile-time negative tests (`test/step-plan-types.test.ts`):** `@ts-expect-error` assertions verify that callers cannot pass `Transition.Part` to `planStep`, cannot construct or spread-clone a `StepPlan`, cannot pass an `EmitFieldSlotRef` where a `WriteSlotRef` is due, cannot pass a raw value where `Admitted` or `Checked` is required, and cannot pass a `LogicalValue` directly to `Mutate` without `Hold`.

### 2.2 Single ownership with item 75 (and row 298) and complete admission

Item 76 never re-derives what item 75 and row 296 own. Each semantic operation has exactly one owner:

| Operation | Single owner | How item 76 consumes it |
| --- | --- | --- |
| Closed admission & carried-owner preservation across transforms (`assemble`, `lift`, `each`, `insideState`, `withStateSchema`) | Item 75 / row 298 closed obligation algebra | `planStep` reads `Transition.Top`'s non-empty `owners` without re-deriving checks from optional Schemas |
| Bind a write equation to a destination (`Store \| Hold \| Impossible`, `VariantDecision`) | Item 75's `bindWrite`, or its verified portable reconstruction (`Artifact.decodeLoadable` / trusted `Loadable`) | `planStep` schedules each `BoundWrite` in `WriteOrder` |
| Absence descriptor & null storage/verdict (`nullStores`, `nullVerdict`, `shownAs`) | Item 75's `absenceTable.ts` & `absenceShape.ts` | Consumed by `Hold` in every algebra; never re-decided in `stepPlan` or `loweredHold.ts` |
| Stage order & checking metadata (`StepOrder`, `WriteOrder`, `CheckingStages`, `BeforeState`) | Item 75's `writeStepOrder.ts` | `planStep` is the sole step-execution walker of `StepOrder` and `WriteOrder` |
| Checked-state witness & per-contract marks (`Checked<S>`, `stateChecked.ts`) | Item 75 | `TakeState` and `Check` return contract-scoped `Checked` states |
| Refusal reasons (`WhyFields`), full `RefusalOccurrence`, and claim classifiers (`TransitionKeepsSchema`, `MigrationNeverRefuses`, Abstract's classifier) | Item 75 | `stepDriver` stamps every terminal with `RefusalOccurrence`; proof readers classify outcomes via item 75's claim classifiers |
| Recursive logical read plan, logical domain, destination-only storage build, `sameStored` vs `same`, union-ambiguity exclusion | Row 296 (`heldRead.ts`, `writeHolds.ts`, `storedSame.ts`, `nodeText.ts`) | Term evaluation reads logical values; `Hold` rebuilds destination storage; `Mutate` detects change via `sameStored` (§2.6) |
| Scheduling instructions, frame evolution, gate record-then-narrow, emit scope split/join, refusal settlement, deferred notice release | **Item 76 (`stepPlan.ts`, `stepDriver.ts`)** | Every step executor and execution-modeling proof reader runs through `stepDriver` |

**Loaded plans without a live state Schema.** A loaded transition has `stateSchema: Option.none()` (`interpreterLoad.ts:355-371`). Therefore `planStep` has two entry points sharing one internal `StepPlan` builder:

- `planStep(transition: Transition.Top)` reads source `BoundWrite`s and source/carried owners.
- `planLoadable(loadable: Loadable)` refuses empty `keeps` (`MissingAdmission`), builds portable `BoundWrite`s from the bundle's `requires` (`VariantWrite`) and `absence` (`PortableAbsence`), and uses `accepts` and `keeps` directly. For untrusted bundles, `Artifact.decodeLoadable` has already derived and verified those records against the receiver's Schema (row 290 C); for trusted bundles written by `Artifact.encodeLoadable`, `load` believes them.
- **Portable-plan equivalence law (tested differentially in item 74):** for every transition `t` in the loadable profile, `planLoadable(Artifact.encodeLoadable(t))` produces the same `BoundWriteStep` decisions, structural places, and owner checks as `planStep(t)`.

**Complete five-part admission (`Admit`).** `taken` (`loweredWritten.ts:206-220`) only snapshots a value and refuses unreadable/accessor inputs; it does *not* perform decoded-form checks (`decoded`) or recorded refinement predicates (`admits`). Passing `taken` alone as `Admit` would allow copyable values failing an integer or refinement check to reach the guard (Round 2 R2-M1). Therefore `Admit` is defined as one atomic gate guaranteeing all five properties for both `Input` and `Supplied`, on trusted and received definitions alike:

1. **Read-once snapshot:** reads the caller's value once before any predicate or expression executes (`whole` copy in reference; `copyGuideOf(check)` + `host.taken` in plain/loaded; `taken` in compiled), refusing getters, proxies, and non-data unrun.
2. **Stage and place preservation:** copy/unreadable failures produce `Unreadable({ stage, at, kind })` or `Unavailable({ stage, at })` with exact `stage: 'Input' | 'Supplied'` and `at`.
3. **Decoded representation check:** verifies decoded form (`decoded(guide, snapshot)` in plain/compiled/loaded; whole check in reference), refusing non-decoded values as `Why.Input` / `Why.Supplied`.
4. **All recorded admission predicates:** evaluates `admits(check, snapshot)` (all scalar, structural, integer, and recorded refinement predicates), refusing failures as `Why.Input` / `Why.Supplied`.
5. **Snapshot binding:** binds the verified `Admitted` snapshot into `frame.env` so no later instruction ever reads the caller's original argument again.

### 2.3 Explicit symbolic execution frame and driver control

The Round 2 interface gave structural gates `Gate<R, void>`, which forced symbolic algebras to hide path narrowing inside mutable solver state and left emit scopes without explicit branch/join semantics. Round 3 makes the **execution frame (`Frame`)** and **accumulated terminal outcomes (`Terminals`)** explicit in the driver's interface so the driver owns the evolution of reachable executions by construction.

**What a `Frame` represents semantically** (concrete algebras erase symbolic fields such as `path` to zero-cost `undefined`; staged code algebras track generated bindings and control points):

| Component | Meaning | Who reads / updates it |
| --- | --- | --- |
| `env` | Admitted `{ input, supplied, before, given }`: `input`/`supplied` snapshots, immutable pre-step `before: CheckedState`, raw caller `given` (for row 291 B no-op identity) | Set by `Admit` and `TakeState`; read by `Guard`, `Evaluate`, `Emit`, `Variant` (`before`), and `Check` (`before`, `given`) |
| `working` | Current working state (`WorkingState`), initially `before` | Read by `InsideOption`, `MissingParent`, `Hold`, `Mutate`, `Check`; **updated by every `Mutate`** so later parent checks observe prior writes (`abstract/afterWrites.ts:215-233`) |
| `slots` | Live `WriteSlotRef → ValueOrPending` map, plus local `EmitFieldSlotRef` bindings strictly scoped inside an active `EmitScopePlan` | Written by `Evaluate` and emit field evaluation; read by `Variant`, `Hold`, `emitRecord`; emit field slots dropped on scope exit |
| `pending` | Ordered pending evaluation refusals, each stamped with its exact item 75 `RefusalOccurrence` (stage `WriteValues`/`EmitValues`, write/emit/field index, expression origin, child `Refused` provenance) | Appended by `Evaluate` and `Emit` (condition and enabled fields); settled by `Settle` |
| `emitted` | Ordered emitted records (guarded by each emit's enabled path condition in symbolic algebras) | Appended by `emitRecord` inside `EmitScopePlan`; preserved in emit order across `joinEmitScope` |
| `changed` | Ordered changed write targets (`ReadonlyArray<Target>`, conditioned on `ChangeDecision` in symbolic algebras) | Appended by `Mutate` when `ChangeDecision` holds |
| `notices` | Pending write observations `{ write, before, after }` (conditioned on `ChangeDecision`), **never published eagerly** | Appended by `Mutate` when `ChangeDecision` holds; released to `onWrite` **only after `Check` succeeds** |
| `path` | Reader's reachability / path condition (`unit` for concrete; interval/facts state for Abstract; immutable constraint list/formula for Z3) | Narrowed by gates and emit scopes; disjoined by `joinEmitScope`; **copied/frozen into each recorded terminal at the gate that produced it** |

**The four driver control forms:**

1. **Gate (record-then-narrow with explicit continuing frame):**

   ```ts
   export interface GateResult<Frame, Terminal> {
     /** Terminal outcomes produced AT this gate, each self-contained under this gate's reachability condition. */
     readonly refused: ReadonlyArray<Terminal>
     /** Narrowed frame for executions that pass this gate; `Option.none()` if no execution continues. */
     readonly continuing: Option.Option<Frame>
   }
   ```

   Every gating instruction (`Admit`, `TakeState`, `Guard`, `Settle`, `Variant`, `InsideOption`, `MissingParent`, `Hold`, `Mutate`, `Check`) takes `(instruction, frame)` and returns `GateResult<Frame, Terminal>`. The driver executes:
   1. Record `gate.refused` into the append-only `terminals` accumulator (each stamped with its gate index and item 75 `RefusalOccurrence`, frozen under `frame.path` *before* narrowing).
   2. If `Option.isNone(gate.continuing)`, stop and finalize `(Option.none(), terminals)`.
   3. Otherwise advance `frame := gate.continuing.value` to the next instruction.

   Because `terminals` is append-only and each recorded terminal carries its own self-contained reachability condition at gate `k`, **no later narrowing on `continuing` can ever erase or constrain an earlier recorded refusal** (`#922` is ruled out by construction). And because `Variant` reads `frame.env.before` while `InsideOption`, `MissingParent`, `Hold`, and `Mutate` read and update `frame.working`, parent checks after prior writes see the post-write working state automatically.

2. **Collect (`Evaluate`):**
   Evaluates `write.node` against `frame.env` (never `working`), binds `write.slot` in `frame.slots`, and — if the result is or may be a `Refusal` — records it in `frame.pending` with its exact `RefusalOccurrence` (`stage: 'WriteValues'`, `writeIndex`, nested child `Refused` provenance if `isRefused(refusal.cause)`). Returns the updated `Frame` without terminating.

3. **Scoped Emit Program and Explicit Join (`EmitScopePlan`):**
   For each `emit` in `plan.evaluation.emits`, the driver runs a three-step scoped subprogram:

   ```ts
   export interface EmitBranch<Frame> {
     /** Executions where `when === true` (or `when` is `None`); runs field evaluations and pushes record. */
     readonly enabled: Option.Option<Frame>
     /** Executions where `when` succeeded with a non-`true` value (`false`, `null`, etc.); skips fields. */
     readonly skipped: Option.Option<Frame>
     /** Executions where `when` refused; refusal appended to `pending` at `(EmitValues, emitIndex, 'when')`; skips fields. */
     readonly conditionRefused: Option.Option<Frame>
   }
   ```

   - **Step A (`openEmitScope(emit, frame) => EmitBranch<Frame>`):** Evaluates `emit.when` (if `Some`) against `frame.env`. Partitions executions into `enabled`, `skipped`, and `conditionRefused`. On `skipped` and `conditionRefused`, **no field of `emit` is ever evaluated** and no record is pushed (`#924` prevented by construction). On `conditionRefused`, the condition's refusal is appended to `pending` at occurrence `(EmitValues, emitIndex, 'when')`.
   - **Step B (Scoped field body, run ONLY if `Option.isSome(branch.enabled)`):** For each field `0..fields.length-1` in order, `evalEmitField(emit, field, enabledFrame)` evaluates `field.node` against `enabledFrame.env`, binds the local `field.slot`, and appends any refusal to `enabledFrame.pending` at occurrence `(EmitValues, emitIndex, fieldIndex)` (matching `transitionStep.ts:241-244`: all fields of an enabled emit are evaluated in order and collected before `Settle`). Then `emitRecord(emit, enabledFrame)` appends `{ _tag: emit.tag, ...fields }` to `enabledFrame.emitted` (guarded by `emit.when === true` in symbolic algebras) and **closes/drops all `EmitFieldSlotRef`s of this emit**.
   - **Step C (`joinEmitScope(emit, { enabledAfter, skipped, conditionRefused }) => Frame`):** Rejoins all surviving branches into one continuing `Frame` for the next emit or `Settle`:
     - In a concrete algebra, exactly one branch is `Some`; `joinEmitScope` returns it in O(1).
     - In a symbolic algebra, `joinEmitScope` disjoins the surviving path conditions (`path_enabled ∨ path_skipped ∨ path_refused`), keeps `pending` and `emitted` branch-conditioned while preserving exact emit order, and **drops all branch-local assumptions** (so an emit guarded by `x !== 0` with field `1 / x` never leaks `x !== 0` to a subsequent unconditional emit or write, and never drops the `x === 0` path!).

4. **Refusing Mutation (`Mutate`) with Change Decision and Deferred Observation:**
   In `transitionStep.ts:400-417, 443-473`, `pathStore.ts:169-173`, `keyedList.ts:293-301`, and `loweredStep.ts:61-80`, mutation is *not* an infallible state transform: it can refuse, it can leave the state unchanged, and it determines which targets and notices are observed. Therefore `Mutate` is a **Gate** returning `GateResult<Frame, Terminal>` handling all four cases explicitly:

   | Case | Condition | Outcome in `GateResult` |
   | --- | --- | --- |
   | **Root deletion refusal** | `stored` is `DeleteToken` (`Absent`, only reachable when `write.canDelete === true`) and `target.length === 0` | **Refuses** `Why.Unwritable({ target: [], detail: 'cannot be deleted: write the whole value' })` with occurrence `(Writes, writeIndex, Mutate)`. |
   | **Held-collection / path-store refusal** | `setAt` / keyed rewrite propagates a `Refusal` (e.g., `duplicate-key` when replacing a row changes its key to an existing row's key, `keyedList.ts:293-301`) | **Refuses** `Why.Evaluation({ refusal })` with occurrence `(Writes, writeIndex, Mutate, source: 'mutation')`. |
   | **Unchanged write (`ChangeDecision = false`)** | `null` or `DeleteToken` written onto an already-absent key, OR `sameStored(working, working')` holds (Row 296 F: stored equality, never logical `same`) | **Continues** with `working` unchanged; appends **nothing** to `frame.changed` or `frame.notices`. |
   | **Changed write (`ChangeDecision = true`)** | `removeAt` deletes a present key, OR `setAt` produces `working'` with `!sameStored(working, working')` | **Continues** with `working := working'`; appends `write.target` to `frame.changed` and `{ write, before: working, after: working' }` to deferred `frame.notices`. |

   For symbolic algebras, `ChangeDecision` is a path-conditioned symbolic predicate (never a host boolean), and `working'` updates the symbolic state map (`afterWrites` / `parentValueAt`) so every subsequent write's `InsideOption`, `MissingParent`, `Hold`, `Mutate`, and final `Check` read the post-write working state. For non-opaque plans (`canDelete: false`), the algebra relies on the typed invariant that `DeleteToken` cannot appear in `stored`.

**`Settle` and `Check` (`Written`):**
- `Settle` gates on `frame.pending`: for each execution with one or more pending refusals, it terminates with the **first** refusal in `StepOrder` (`WriteValues` `0..n-1`, then `EmitValues` `0..m-1`, condition before fields), preserving nested child `Refused` provenance (`isRefused(refusal.cause)`). Executions with empty `pending` continue into `Writes`.
- `Check` (`Written`) gates on `plan.check.owners` against `(frame.env.before, frame.working, plan.writes, frame.env.given)`. If no write changed the state copy (and no mutable part requires re-checking), row 291 B's no-op identity returns `frame.env.given`. Only on `Check` passing does `complete(frame, terminals)` produce `Done` and release `frame.notices` to `onWrite`; if `Check` or any earlier gate refuses, `frame.notices` are discarded and `onWrite` is never called.

### 2.4 `StepAlgebra` with nominal carrier separation

To prevent a concrete or symbolic algebra from instantiating distinct carriers with identical `unknown` types (Round 2 R2-M5), carrier tokens are nominally separated via private-branded carrier interfaces in `stepAlgebra.ts` (zero-cost type-level brands at runtime; only the trusted algebra adapter module crosses the brand boundary, verified by negative compile-time tests and the driver's zero-cast census):

```ts
export interface StepCarriers {
  readonly frame: unknown
  readonly terminal: unknown
  readonly terminals: unknown
  readonly completion: unknown
}

export interface StepAlgebra<C extends StepCarriers> {
  readonly init: (
    plan: StepPlan,
    raw: { readonly state: RawState; readonly input: RawInput; readonly supplied: RawSupplied },
  ) => { readonly frame: C['frame']; readonly terminals: C['terminals'] }

  readonly record: (
    terminals: C['terminals'],
    refused: ReadonlyArray<C['terminal']>,
  ) => C['terminals']

  // Region 1: Admission
  readonly admit: (
    stage: 'Input' | 'Supplied',
    spec: AdmissionSpec,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>
  readonly takeState: (
    owners: NonEmptyReadonlyArray<OwnerSpec>,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>

  // Region 2: Guard
  readonly guard: (
    guard: StepPlan['guard'],
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>

  // Region 3: Evaluation, Scoped Emits & Settle
  readonly evaluateWrite: (
    write: StepPlan['evaluation']['writes'][number],
    frame: C['frame'],
  ) => C['frame']
  readonly openEmitScope: (
    emit: EmitScopePlan,
    frame: C['frame'],
  ) => EmitBranch<C['frame']>
  readonly evalEmitField: (
    emit: EmitScopePlan,
    field: EmitScopePlan['fields'][number],
    frame: C['frame'],
  ) => C['frame']
  readonly emitRecord: (
    emit: EmitScopePlan,
    frame: C['frame'],
  ) => C['frame']
  readonly joinEmitScope: (
    emit: EmitScopePlan,
    branches: {
      readonly enabledAfter: Option.Option<C['frame']>
      readonly skipped: Option.Option<C['frame']>
      readonly conditionRefused: Option.Option<C['frame']>
    },
  ) => C['frame']
  readonly settle: (frame: C['frame']) => GateResult<C['frame'], C['terminal']>

  // Region 4: Ordered Writes & Final Check
  readonly variant: (
    write: BoundWriteStep,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>
  readonly insideOption: (
    write: BoundWriteStep,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>
  readonly missingParent: (
    write: BoundWriteStep,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>
  readonly hold: (
    write: BoundWriteStep,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>
  readonly mutate: (
    write: BoundWriteStep,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>
  readonly check: (
    owners: NonEmptyReadonlyArray<OwnerSpec>,
    writes: ReadonlyArray<BoundWriteStep>,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>

  // Finalization
  readonly complete: (
    surviving: Option.Option<C['frame']>,
    terminals: C['terminals'],
  ) => C['completion']
}
```

Inside each concrete or plain algebra implementation, the internal frame fields themselves carry distinct nominal types (`AdmittedInput`, `AdmittedSupplied`, `CheckedState`, `WorkingState`, `LogicalValue`, `StoredOrDelete`, `ChangeDecision`), so an internal helper cannot pass a `LogicalValue` to `putAt` without passing through `hold`, nor pass a `RawState` where `CheckedState` is due.

Terms remain per reader (row 297 C): `guard`, `evaluateWrite`, `openEmitScope`, and `evalEmitField` delegate expression evaluation to the reader's own term evaluator (`evalNode`, `compileNode`, interval/Z3 lowerers).

The structural write checks (`variant`, `insideOption`, `missingParent`) move into one Effect-free leaf module consuming `BoundWriteStep`'s data: the reference and plain algebras call it directly; the code algebra prints calls to the same module under the lowered runtime contract; interval and solver algebras encode the same `BoundWriteStep` data into path constraints without re-deriving checks from the Schema.

### 2.5 Observations per instruction

Each gating instruction names the outcome partition (row 273 B) it depends on and the exact refusal class of every non-continuing block:

| Instruction | Continues on | Other blocks refuse / branch as |
| --- | --- | --- |
| `Admit` (`Input` / `Supplied`) | snapshot passes `taken`, `decoded`, and `admits` | `Input` / `Supplied`, `Unreadable({ stage, at, kind })`, `Unavailable({ stage, at })` |
| `TakeState` | copy passes all owners (`Checked`) | `State({ at })`, `Unreadable({ stage: 'State', at, kind })`, `Unavailable({ stage: 'State', at })`; **never `Invalid`** |
| `Guard` | strictly `true` | `Guard({ answer: false \| null })` for false/null/undefined; `GuardRefused({ refusal })` for refusal or non-boolean |
| `Emit` (`openEmitScope`) | `when === true` enters `enabled` (runs fields, pushes record) | non-refusing `when !== true` enters `skipped` (fields skipped); refusing `when` enters `conditionRefused` (collected in `pending`, fields skipped) |
| `Settle` | `pending` is empty | first pending refusal in `StepOrder`: child's own `Refused` (preserving nested provenance) or `Evaluation({ refusal })` |
| `Variant` | all `VariantWrite` checks pass against `frame.env.before` | `Unwritable({ target, detail })` — including scheduled `WritePlan.Impossible` / failed variant derivation |
| `InsideOption` | no ancestor of `target` in `frame.working` is an `Option` | `Unwritable({ target, detail })` |
| `MissingParent` | every ancestor of `target` in `frame.working` is present and non-null | `Unwritable({ target, detail })` |
| `Hold` | `DeleteToken` (when `canDelete`) passes through; `Store` passes through; `HoldPlan` reconstructs destination storage | `Invalid({ origin: Write({ target }), at })` for `null` where `nullVerdict` is `'refused'`; `Evaluation({ refusal })` for other hold refusals (e.g., `duplicate-key`, unportable text) |
| `Mutate` | (a) unchanged (`null`/`DeleteToken` on absent key, or `sameStored(working, working')` → `ChangeDecision = false`), OR (b) changed (`working'`, `ChangeDecision = true`, appends `changed` & deferred `notices`) | `Unwritable({ target: [], detail })` on root deletion (`DeleteToken` at `[]`); `Evaluation({ refusal })` on held-collection/path-store refusal (`setAt` propagating `duplicate-key`, etc.) |
| `Check` (`Written`) | `working` passes all owners (returning `given` on no-op identity, row 291 B); releases `notices` on `Done` | `Invalid({ origin, at })`, `Unreadable({ stage: 'Written', at, kind })`, `Unavailable({ stage: 'Written', at })`; discards `notices` |

*Hold outcome* remains one instruction with three outcome classes (stored/delete, invalid absence, other evaluation refusal); splitting it would invent an order the operation does not have.

An over-approximating algebra answers every block it cannot rule out. An exact algebra — the code algebra above all — **declines the plan at build time** (`LowerUnsupportedError`) rather than returning a coarser answer.

### 2.6 The Row 296 boundary: logical evaluation, destination storage, stored equality, and proof readability

Row 296 (`metakit-equality-congruence-DESIGN.md`, `#904`) separates logical term values from stored state representations. The step pipeline makes that boundary explicit across every stage so no algebra blurs stored equality with logical equality or infers logical readability from state admission:

1. **Admission operates on stored values (`Admit`, `TakeState`, `Check`).** A state passes `TakeState` if its stored representation satisfies every owner's Schema and decoded-form rules. Under row 296 decision 2 (`EQUALITY:50`), an untagged union whose two members read a value differently can still pass `TakeState`: admission certifies a valid stored state, *not* whole-value logical readability.
2. **Term evaluation produces recursive logical values (`Guard`, `Evaluate`, `Emit`).** Every path read from `frame.env` crosses row 296's recursive read plan (`heldRead.ts`), producing a `LogicalValue` (canonical list for sets, `value | null` for `Option`, every declared struct field present with `null` for absence, well-formed text, lazy `Keyed` view allowed for speed). `rec.make`, `arr.append`, and patch folds build logical values with no `FieldHoldKey` metadata. If a term reads an ambiguous union value whole, the read plan refuses by name at evaluation time (`GuardRefused` or `Evaluation`).
3. **Destination storage is reconstructed solely at `Hold` + `Mutate`.** `Hold` receives a `LogicalValue` (or `DeleteToken`) and the destination's `BoundWriteStep.plan` (`WritePlan`), plus the current stored value at `target` in `frame.working`. It reconstructs the destination's storage representation to every depth (`Set`, `Option`, field absence via `absenceTable.nullStores`, `Keyed` table construction with `duplicate-key` checking, `Keyed` downgraded to plain array when written to an unkeyed list) — never reusing source storage forms.
4. **Stored equality governs mutation change detection, no-op identity, and state/write comparisons.** `Mutate` decides `ChangeDecision` using `sameStored` (and reference identity where `put` returns `working` untouched), *never* logical `same` (`EQUALITY:57`, rule 32). A write changing `-0` to `0`, an omitted key to present `undefined`, or a stored representation whose logical read is unchanged is observed as a stored change; a write whose stored result is `sameStored` with `working` is a no-op that preserves caller reference identity (row 291 B) and emits no notice.
5. **Proof readability and `covers` stay distinct from `TakeState`.**
   - `TakeState` establishes a checked stored state under owners.
   - Term evaluation establishes logical answers or refusals (including ambiguous-union read refusals).
   - `covers` and proof readers establish the domain of the proof claim (excluding ambiguous union values via row 296's shared union-ambiguity function). A symbolic algebra MUST NOT assume from `TakeState` alone that every expression read succeeds or lies in `covers`; where an ambiguous union is reachable, the proof reader models the read refusal or answers `Unknown`.

### 2.7 Complete internal outcome, occurrence records, and reader observation projections

Every execution produces one rich internal `StepCompletion` (used directly by the reference driver and by instrumented differential tests), from which each reader's public API is a documented projection:

```ts
export type StepCompletion<S, E> =
  | {
      readonly _tag: 'Done'
      readonly state: Checked<S>
      readonly emitted: ReadonlyArray<E>
      readonly changed: ReadonlyArray<ReadonlyArray<string>>
      readonly notices: ReadonlyArray<WriteNotice<S>>
      readonly noop: boolean // true iff `Object.is(state, given)`
    }
  | {
      readonly _tag: 'Refused'
      readonly why: Why
      /** Full internal attribution from item 75: stage, ownerIndex, writeIndex, writeOrder, emitIndex, fieldIndex, place, origin, expressionOrigin, nestedProvenance. */
      readonly occurrence: RefusalOccurrence
    }
```

Reusing item 75's `RefusalOccurrence` solves Round 2 R2-M4 Counterexample A: when a nested child transition writes `null` to a required field and propagates `Invalid`, its `occurrence.nestedProvenance` distinguishes it from the parent transition's own invalid write even when both project to matching public `Why` fields. `notices` are released to `onWrite` only in `Done` (solving Counterexample B: a changed first write followed by a failing second write or `Written` check delivers zero callbacks).

**Observation projections and required differential comparisons:**

| Observation | Reference public API | Compiled public API | Loaded public API | Required differential comparison (item 74 & `small-agreement`) |
| --- | --- | --- | --- | --- |
| **Step success (`state`, `emitted`)** | `Result.succeed({ state, emitted })` | `{ ok: true, state, emitted, writes }` | `Result.succeed({ state, emitted })` | `sameStored` under explicit Effect-Option ↔ plain-Option representation correspondence (never logical `same` alone) |
| **No-op identity** | `Object.is(res.state, given)` | `Object.is(res.state, given)` | `Object.is(res.state, given)` | Exact boolean agreement on `Object.is(result.state, given)` |
| **Changed targets** | Internal completion (`changed`) | `res.writes` | Internal completion (`changed`) | Ordered target sequence agreement, including repeated writes to one target that each change stored state |
| **Observed writes (`notices`)** | `onWrite(write, before, after)` called only on `Done` | Not exposed in public API; checked via instrumented internal algebra / `stepObserved` | `onWrite` on `Done` | Ordered `(writeIndex, before, after)` via `sameStored`, verified empty on every refusal |
| **Internal refusal** | `completion.occurrence` | Instrumented internal / staged trace | `completion.occurrence` | Exact `RefusalOccurrence` equality (stage, write/emit/field index, nested provenance) |
| **Public refusal** | `Result.fail(Refused({ why }))` | `{ ok: false, why }` | `Result.fail(Refused({ why }))` | Exact projected `Why` equality (reason, stage, origin, stored place) |
| **Proof answer** | — | — | — | Claim's item 75 classifier applied to `RefusalOccurrence` + post-state domain/postcondition check |

Today's `test/small-agreement.test.ts:117-145` normalizes away origin, changed targets, identity, and notices. Upgrading it to compare the table above is part of Gate 2 (§7.2).

### 2.8 Four forms weighed, and standalone stages / dispatch

**Forms weighed:**
- *Value-domain skeleton with `Go`/`Stop` (Round 1 draft).* Could not express scoped emits, collected refusals, refusing mutation, or distinct carriers; relied on unenforceable TypeScript parametricity. Superseded.
- *Continuations.* Measured 12×–19× slower in Appendix A1 due to per-stage closure allocation; unnecessary for Z3. Rejected.
- *Throwing on refusal.* `Machine.affordances` and `Transition.can` probe every arm, so refusal is a hot path. Rejected.
- *Phased `StepPlan` + frame-threading `stepDriver` + `StepAlgebra` (chosen).* Control and reachability invariants live once in `stepDriver`; stage sequencing lives once in `planStep`; each reader supplies only per-instruction semantics.

**A stage asked alone.** `Transition.check` and compiled `check` run `takeState` alone over their respective algebras — not a prefix of the plan (which would run `Input` and `Supplied` first). `Transition.can` runs `guard` alone over the partial algebra without reading a Schema (`can.ts:42-67`). Whether `can` should require a checked state remains item 75's decision.

**Dispatch stays outside the plan.** Reference and compiled doors already share `dispatched` (`machineRun.ts:90`, `loweredStep.ts:254`). Adding a `Dispatch` stage to `StepOrder` would touch `historyWire.ts`, `hostBatch.ts`, and SQL for no gain. The seam map's erroneous *own copy* cell for the machine door is corrected (§10).

## 3. Each reader as an instance — consumer classes and removal of the data-only escape hatch

To enforce row 297 A's central guarantee — that one driver owns reachability and stage sequencing — consumers are partitioned into four explicit classes based on the claim they make:

1. **Step executors** (Reference, Compiled, Loaded, `Machine.each` row patch): MUST execute via `stepDriver` (or, for Compiled, its staged specialization proven by Theorem 1C).
   - **`Machine.each` row patch (`machineEachFold.ts`, `compileRows.ts`, `loweredRows.ts`, `loweredWritten.ts`):** Round 2 left emit-vs-write refusal precedence (`emitsBeforeWrites`, `firstEmitRefusal` at `machineEachFold.ts:432,539-541`) outside the shared plan. In Round 3, the row patch runs a **shared row-step subprogram** through `stepDriver` (evaluating row RHSs, scoped row emits, `Settle`, and row writes in `WriteOrder` with `emitsBeforeWrites` settled by `stepDriver` itself) — or a verified specialization derived from that subprogram that preserves the O(log n) keyed row patch (`keyed-step-time` gate).
2. **Execution-modeling proof readers** (`Abstract`, `Prove.transition`, `prove/implementsEmits.ts`, `mutantEquivalenceGoals.ts`): **NO data-only escape hatch.** Reading plan data and re-encoding stage control locally would allow a reader to conjoin all parent checks before evaluating earlier holds, reintroducing `#922` while passing a `stepPlan` import check (Round 2 R2-M3). Therefore:
   - `Abstract` runs `stepDriver` over the interval-and-facts algebra and classifies resulting `Terminals` + surviving `Frame` via item 75's Abstract classifier.
   - `Prove.transition` runs `stepDriver` over the solver algebra, receiving self-contained guarded `Terminals` at each gate (replacing hand-coded `earlyStages` in `prove/transition.ts:887-914`) and the surviving post-write `Frame` for `Check` and `ensures`.
   - `prove/implementsEmits.ts` runs `stepDriver` over the solver algebra and consumes the driver's **successful-step reachability condition** and each emit's **scoped enabled condition + emitted record terms** directly (deleting `buildStepGiven` at `prove/implementsEmits.ts:139-181`).
   - `mutantEquivalenceGoals.ts` runs `stepDriver` over the solver algebra and consumes the driver's **guarded per-write safety and post-state obligations** directly (deleting `writeSafetyGoals`'s hand-coded loop at `mutantEquivalenceGoals.ts:176-270`).
   - *Rule for any future exception:* an execution-modeling proof reader may bypass `stepDriver` only via a dedicated decision row supplying a formal equivalence proof against `stepDriver` *and* a differential conformance law in item 74.
3. **Set-based database target (SQL, Drizzle):** An `UPDATE` applies a step across many rows as one set-based statement whose `State` stage is empty (row 291 A). SQL retains its set-based semantics and *tested* standing (row 295 F), consumes `BoundWriteStep`'s structural checks and `Absence` data (deleting its direct `variantChecks` call at `sqlStatements.ts:342`), and documents its explicit stage correspondence to `StepOrder`/`WriteOrder` held by SQL agreement rows.
4. **Metadata and non-executing readers** (`historyWire.ts`, `hostBatch.ts`, `semantics.md` printer, artifact/bundle decoders, observed-write fold): Do not execute steps; they legitimately consume `StepOrder`, `WriteOrder`, `CheckingStages`, `BeforeState`, `WhyFields`, and `RefusalOccurrence` projections.

| Reader | Class | Algebra | Gives up | Must keep | Half |
| --- | --- | --- | --- | --- | --- |
| Reference | Executor | concrete (Effect) | `stages`, `writeOne`, `admission`, `putAt` sequencing | snapshots, opaque terms & `DeleteToken`, `RefusalOccurrence`, owner order, no-op identity (row 291 B), deferred `onWrite` notices | first |
| Compiled | Executor (staged) | two-pass code algebra | `lowerStep`, `compileLowerWriteChecks.ts` | build-time diagnostics & resolution order, bindings (`v0`, `h0`), plain checks, keyed/unkeyed bundle split, `changed` targets, keyed specialisations | first |
| Loaded | Executor | plain (Effect-free) | interim adapter (`keptStage`, `refusedOf`, `absenceHold`, `admittedStage`) | `Transition` identity & composition, caller-supplied operators, receiver-derived checks (`decodeLoadable`), complete 5-part read-once admission | first |
| `Machine.each` row patch | Executor | row concrete & lowered row | `writeStepRefusal`, `firstEmitRefusal` precedence copy, compiled row write checks | O(log n) keyed patch, `id: 'patch'`, simultaneous RHS eval, child ownership, emit precedence, row-relative failure places | first |
| Abstract checker | Proof reader | interval & facts | `afterWrites` step model, `perWriteParents`, own variant reading | facts, reachability, `Unknown` ceilings (row 80), typed evidence, concrete replay | second |
| Z3 prover | Proof reader | solver terms | `writePreconditions`, `earlyStages`, own step model | scoped constraints, occupancy (row 271 A), symbol identity, witness reconstruction & replay, `ensures` | second |
| `implementsEmits`, `mutantEquivalenceGoals` | Proof readers | solver terms (via `stepDriver`) | `buildStepGiven`, `writeSafetyGoals` | their own contract & equivalence goals | second |
| SQL, Drizzle | Set-based DB | plan data consumer (with correspondence) | direct `variantChecks` call (`sqlStatements.ts:342`) | set-based `UPDATE`, column values, engine behaviour, *tested* standing (row 295 F) | second |
| Residualize, judge | Term readers | none (term-level item) | — | `Transition.can` uses `guard` over partial algebra | term item |

**Two concrete algebras stay separate for now.** The reference holds Effect's `Option` and checks with Effect's Schema; a page holds plain `{ _tag: 'None' }` and checks with `PortableCheck`. Both call one Effect-free absence decision (`absenceTable.nullStores`) and one Effect-free structural check module; their representation conversions and state checks are held to each other by §5.8's laws. Collapsing them into one concrete runtime remains an open question contingent on row 296 and item 75 (§12).

## 4. Specialising: the compiled step and the loaded step

### 4.1 Staging replaces `residualize` (amends row 293 D)

- *Step as a MetaKit term + `residualize`:* would add sequencing, state, and staged refusal node kinds to the kernel (violating rule 8). Rejected.
- *Runtime `new Function` generation:* violates CSP and rule 10, and cannot run opaque terms or checks the code algebra declines. Rejected.
- **Staging `stepDriver` over the code algebra (chosen, row 297 B):** the driver runs at build time over the code algebra, unrolling its loop for one `StepPlan` into a `J.Module` calling `@doeixd/metakit/lowered`. `residualize` remains at the term level (folding known subterms before lowering is a measured post-gate optimization).

Shipping the interpreter everywhere remains worse on page budgets: `counterLoaded` sits at 73,470 bytes (Rolldown) / 85,420 bytes (esbuild) vs `counterLowered` at 34,450 / 35,050 bytes (§4.5).

### 4.2 Two-pass code algebra, byte-identical gate, and keyed/unkeyed closure separation

The output is today's `J.Module` (`compileJs.ts`), importing only `@doeixd/metakit/lowered` (and `/lowered/structured` when keyed/structured operations appear), against the active runtime contract (`metakit/lowered@2` today; `@3` once row 296 lands) and lowering pass version 3 (`compileJsPipeline.ts:48,186-187`).

**Two passes:** Today's `compileLower.ts:160-179` lowers writes and emits before hoisting `kept()` (`k8` after `w4`, `h5`) so that a write's own unsupported construct is diagnosed before a state-check failure, and lowers emit fields before emit conditions. A single execution-order pass would reorder constants and change which diagnostic wins on a definition with two unsupported features. Therefore the code algebra executes in two explicit passes over `StepPlan`:

1. **Resolve pass (compiler diagnostic order):** Walks `StepPlan` in `compileLower.ts`'s resolution order (`Input` → `Supplied` → `Guard` → `WriteValues` → `EmitValues` (fields then condition) → `Writes` → `kept()` owners), hoisting constants, selecting keyed vs unkeyed runtime helpers (`BoundWriteStep.keyedFamily` so unkeyed pages never import keyed runtime helpers), and throwing `LowerUnsupportedError` on the first declined construct.
2. **Print pass (execution order):** Walks `StepPlan` via `stepDriver` in execution order, emitting statements referencing the hoisted constants, declaring shared temporaries before the first expression, emitting `try { … } catch` around `Guard` and from `WriteValues` through `Written`, and preserving the exact early-exit structure justified by §5.4.

**Byte-identical migration gate:** Before deleting `lowerStep` and `compileLowerWriteChecks.ts`, the new two-pass code algebra must match the existing compiler byte-for-byte on printed module source, imported helper set, and declined-definition diagnostics (message and first named part) across the test suite and examples. Improvements (`residualize` pre-pass, hoisting repeated machine state checks) land only after the old path is deleted, each measured separately.

### 4.3 Hash and version keys

Definition hashes are unchanged. Stored lowerings (`compileStoredLower.ts:56-82`) are keyed by definition hash and target identity. `test/version-keys.table.ts` (`passes-js`) adds `stepPlan.ts`, `stepDriver.ts`, and the code algebra module as roots (row 295 E); with byte-identical output, recomputation yields identical artifacts.

### 4.4 The loaded step

A `Loadable` carries `bundle` (nodes, write targets, values, `requires`, `PortableAbsence`), `accepts`, and `keeps` (row 290, `codecVersion` 3; bumped to 4 with row 296). `Interpreter.load` calls `planLoadable(definition)` (refusing empty `keeps` with `MissingAdmission`), binds caller-supplied operators, and returns a `Transition` whose step runs `stepDriver` over the plain algebra.

- Complete five-part admission (§2.2) replaces `interpreterLoad.ts`'s interim `admittedStage`, `keptStage`, `refusedOf`, and `absenceHold`. Both `Input` and `Supplied` are snapshotted once via `copyGuideOf` + `taken`, checked by `decoded`, and checked by `admits`, for trusted and received bundles alike.
- `loadables()` keeps its two forms (`vite.ts:1-15`): a loaded `Transition` composes (lifting, `Machine.make`), whereas a compiled export is a standalone function for pages that only execute.

### 4.5 Authoritative bundle ceilings and budget policy

Authoritative ceilings from `scripts/test/metakitBudgets.test.ts` (Rolldown and esbuild both enforced; ceilings read from source at `ca1c8d9ff`, not re-measured here):

| Use | Rolldown ceiling (bytes) | esbuild ceiling (bytes) |
| --- | ---: | ---: |
| `stepAlone` | 44,960 | 53,920 |
| `load` | 77,610 | 89,600 |
| `counterLoaded` | 73,470 | 85,420 |
| `counterLowered` | 34,450 | 35,050 |
| `stepLowered` | 36,220 | 36,870 |
| `cartLowered` | 37,320 | 37,990 |
| `keyedCartLowered` | 52,230 | 53,040 |

**Clear budget policy (resolving Round 2 R2-M2):**
- **Hard gate:** Every entry above MUST pass BOTH Rolldown and esbuild ceilings with **zero ceiling raises** (rule 43), and every import-closure assertion (`metakitBudgets.test.ts:2708-2722, 2786-2814`) MUST pass unchanged (no keyed runtime pulled into unkeyed lowered pages; no driver/Effect pulled into lowered pages).
- **Diagnostic signal:** Any net byte increase over the pre-change baseline commit (even while still under ceiling) is reported in the PR/probe report with the exact module(s) that grew, for explicit review before merging — it is a review trigger, not a separate contradictory ceiling.

## 5. The soundness argument

Row 294 E requires an explicit mathematical argument showing how agreement on instructions lifts to agreement on a whole step, and where that lifting fails. Round 2 identified two critical gaps in the previous proof: (1) claiming disjointness between refused and continuing executions from inclusion-only premises (R2-H3), and (2) asking a build-time code generator to satisfy a runtime gate law directly (R2-H4). Both are fixed below by separating exact simulation (Theorem 1A), sound over-approximation (Theorem 1B), staged denotation (Theorem 1C), and weaker-claim transfer (Theorem 2).

### 5.1 Concrete execution configuration and concretization

A **concrete execution configuration** `c ∈ Config` is a tuple:

```
c = (initEnv, env, working, slots, pending, emitted, changed, notices)
```

where `initEnv = (givenState, rawInput, rawSupplied)` is the immutable initial call arguments, `env = (admittedInput, admittedSupplied, before, givenState)` is the admitted environment, `working` is the current stored state, `slots` maps defined `WriteSlotRef`s (and active `EmitFieldSlotRef`s) to logical values / `DeleteToken` / `Refusal`, `pending` is the ordered list of `(Refusal, RefusalOccurrence)` collected so far, `emitted` is the ordered emitted records, `changed` is the ordered changed targets, and `notices` is the ordered deferred `(write, before, after)` records.

A **concrete terminal outcome** `t ∈ Terminal` is either `Done(state, emitted, changed, notices, noop)` or `Refused(why, occurrence)`.

At any instruction prefix `p` of a `StepPlan`, the **concrete collecting state** over a set of initial inputs `I` is a pair `(Live_C(p), Term_C(p))`:
- `Live_C(p) ⊆ Config`: all configurations still running after prefix `p`;
- `Term_C(p) ⊆ InitEnv × Terminal`: all `(initEnv, terminal)` pairs that terminated at or before prefix `p`.

For any algebra `A`, its state at prefix `p` is `(frame_p, terminals_p)` (where `frame_p: Option<A.Frame>`), equipped with two concretization functions over **whole environments** (never independent per-value sets, preserving correlation such as `x - x = 0`):
- `γ_live(frame) ⊆ Config` (with `γ_live(None) = ∅`);
- `γ_term(terminals) ⊆ InitEnv × Terminal`.

### 5.2 Local per-instruction obligations

For each instruction `i` with concrete semantics `i_C` and algebra semantics `i_A`, let `Live' = { i_C(c).next | c ∈ γ_live(f), i_C(c) continues }` and `Ref' = { (c.initEnv, i_C(c).refusal) | c ∈ γ_live(f), i_C(c) refuses }`.

| Control form | Exact obligation (Theorem 1A) | Over-approximate obligation (Theorem 1B) |
| --- | --- | --- |
| **Init** | `γ_live(f₀) = Live_C(0)` and `γ_term(T₀) = ∅` | `Live_C(0) ⊆ γ_live(f₀)` and `∅ ⊆ γ_term(T₀)` |
| **Record (Monotone Terminal Preservation)** | `γ_term(record(T, R)) = γ_term(T) ∪ γ_term(R)` | `γ_term(record(T, R)) ⊇ γ_term(T) ∪ γ_term(R)`, **and no later operation on `continuing` shrinks `γ_term(T)`** |
| **Gate** (`Admit`, `TakeState`, `Guard`, `Settle`, `Variant`, `InsideOption`, `MissingParent`, `Hold`, `Check`) | `γ_term(g.refused) = Ref'`, `γ_live(g.continuing) = Live'`, and `initEnvs(Ref') ∩ initEnvs(Live') = ∅` | `Ref' ⊆ γ_term(g.refused)` and `Live' ⊆ γ_live(g.continuing)` (**overlap and spurious paths in `continuing` explicitly permitted**) |
| **Collect** (`evaluateWrite`, `evalEmitField`) | `γ_live(f') = { i_C(c) | c ∈ γ_live(f) }`, preserving exact slot binding and `pending` occurrence order | `{ i_C(c) | c ∈ γ_live(f) } ⊆ γ_live(f')`, preserving slot binding and `pending` occurrence order |
| **Emit Scope & Join** (`openEmitScope`, body, `emitRecord`, `joinEmitScope`) | `enabled`, `skipped`, `conditionRefused` partition `γ_live(f)` exactly; fields run only on `enabled`; `joinEmitScope` yields exact union of surviving executions with emit field slots closed and emit order preserved | Every concrete enabled/skipped/refused execution lies in its corresponding branch; fields run only on `enabled`; `joinEmitScope` covers the union of all surviving branches without leaking branch-local assumptions and preserves emit order |
| **Mutate** (Gate) | Exact partition of root-deletion/collection refusals (`Ref'`) vs continuing updates (`Live'`), updating `working`, `ChangeDecision` (`sameStored`), `changed`, and deferred `notices` | `Ref' ⊆ γ_term(g.refused)` and `Live' ⊆ γ_live(g.continuing)`; `continuing` updates `working` so later `InsideOption`/`MissingParent`/`Hold`/`Check` read post-write values, and tracks `ChangeDecision`, `changed`, and deferred `notices` soundly |
| **Complete** | `γ_out(complete(f, T)) = γ_term(T) ∪ { (c.initEnv, Done(c)) | c ∈ γ_live(f) }` under reader projection (§2.7) | `γ_term(T) ∪ { (c.initEnv, Done(c)) | c ∈ γ_live(f) } ⊆ γ_out(complete(f, T))` under claim observation |

**Explicit working-state update law (`Mutate` → later checks):** Because `InsideOption` and `MissingParent` read `frame.working` while `Variant` reads `frame.env.before` (`transitionStep.ts:385-406`, `writeStepOrder.ts:46-54`), a symbolic `Mutate` MUST update `frame.working` (e.g., recording write substitutions as `abstract/afterWrites.ts:215-233` does for `parentValueAt`) rather than retaining only the initial environment or deferring substitution until `Check`.

### 5.3 Theorem 1A (Exact Simulation) and Theorem 1B (Sound Over-Approximation)

**Theorem 1A (Exact Simulation — Reference, Plain/Loaded, Row Patch).** *If an algebra `A` satisfies every exact local obligation of §5.2 over a `StepPlan` `P`, then for every initial input set `I` (and in particular every singleton `initEnv`), `stepDriver(P, A)` produces the exact concrete completion of `P` under the reader's observation projection (§2.7).*

*Proof sketch.* Structural induction over the finite, fixed structure of `StepPlan` `P` (four sequential regions, finite write/emit lists, and each emit's nested finite field body). Invariant at every prefix `p`: `γ_live(frame_p) = Live_C(p)` and `γ_term(terminals_p) = Term_C(p)`, with `initEnvs(Live_C(p)) ∩ initEnvs(Term_C(p)) = ∅`. Each gate splits `Live_C(p)` into exact disjoint `Ref'` and `Live'`; `record` sets `Term_C(p+1) = Term_C(p) ∪ Ref'` and advances `frame` to `Live'`. Each emit scope partitions `Live_C(p)` into exact `enabled`, `skipped`, `conditionRefused`, runs the finite field sequence on `enabled` alone, and `joinEmitScope` restores the exact union. At `Complete`, every execution has terminated either at an earlier gate or as `Done`. ∎

**Theorem 1B (Sound Over-Approximation — Abstract, Z3, `implementsEmits`, `mutantEquivalenceGoals`).** *If an algebra `A` satisfies every over-approximate local obligation of §5.2 — including Monotone Terminal Preservation — over a `StepPlan` `P`, then after executing `stepDriver(P, A)` from `I`:*
1. *Every concrete execution that terminated early is represented:* `Term_C(end) ⊆ γ_term(terminals_end)`.
2. *Every concrete execution that completed `Done` is represented:* `Live_C(end) ⊆ γ_live(frame_end)`.
3. *No recorded terminal outcome was erased by any subsequent narrowing, mutation, or scope join.*

*Proof sketch.* Structural induction over `P` preserving the two-part invariant `Live_C(p) ⊆ γ_live(frame_p)` and `Term_C(p) ⊆ γ_term(terminals_p)`. At a gate `k`, any `c ∈ Live_C(p)` lies in `γ_live(frame_p)` by IH; if `i_C(c)` refuses with `r`, then `(c.initEnv, r) ∈ Ref' ⊆ γ_term(g.refused)`, and by Monotone Terminal Preservation `Term_C(p) ∪ Ref' ⊆ γ_term(record(T_p, g.refused))`. If `i_C(c)` passes with `c'`, then `c' ∈ Live' ⊆ γ_live(g.continuing)`. Crucially, **we do NOT assume `c` disappears from `γ_live(g.continuing)`** when `i_C(c)` refused: an imprecise over-approximation may keep `c` in `g.continuing` and later produce a spurious refusal or spurious post-state for `c`. That preserves both inclusions. For an emit scope, every concrete branch is included in its corresponding abstract branch, skipped paths never enter the field body, and `joinEmitScope` includes the union of all surviving concrete branches. ∎

**Answer obligations derived from Theorem 1B (never conflate inclusion with exactness):**
- **Safety (`True`):** Valid ONLY if no outcome in `γ_term(terminals_end)` is classified as a counterexample by the claim's item 75 classifier (e.g. `TransitionKeepsSchema`, `MigrationNeverRefuses`) AND no state in `γ_live(frame_end)` violates the claimed post-state Schema or `ensures`. Since `Term_C ⊆ γ_term` and `Live_C ⊆ γ_live`, impossibility in `A` implies impossibility in concrete execution.
- **Refutation (`False`):** Because overlap and spurious paths are permitted in `γ_term` and `γ_live`, a candidate witness found by `A` MAY be spurious (e.g., an execution that already refused `Unwritable` at an earlier gate). Therefore `False` ALWAYS requires concrete replay of `initEnv` under the reference step (and `covers` verification).
- **Imprecision (`Unknown`):** Any candidate witness that fails concrete replay, or any unsupported construct, yields `Unknown`, never `True`.
- **Equivalence claims (e.g., `mutantEquivalenceGoals`):** Require BOTH directions of inclusion (or exact equality) under the claim's stated observation; one-sided over-approximation never proves equivalence on its own.

**What Theorems 1A and 1B rest on.** The local per-instruction laws (§5.8), `stepDriver`'s correctness (one small module held by unit tests, mutations, and zero-cast census), and `planStep`'s correctness (held independently by item 78 (b)'s specification step, which derives stage order from `semantics.md` without calling `planStep`). Neither theorem relies on TypeScript parametricity: each algebra is a total record over the finite instruction set, tested per instruction.

### 5.4 Theorem 1C: Staged Compilation Denotation Law and Early-Exit Optimization

A code generator executes at *build time*; a concrete gate refuses at *run time*. Therefore the code algebra does **not** satisfy §5.2's gate law at generation time (Round 2 R2-H4). Instead, staged compilation is governed by a denotational theorem relating the generated `J.Module` `M` under JavaScript runtime semantics `⟦M⟧` to the plain algebra `Plain`:

**Theorem 1C (Staged Denotation Law).** *For every `StepPlan` `P` accepted by the code algebra's Resolve pass (`resolve(P) = Ok(R)`), let `M = print(P, R)` be the `J.Module` emitted by running `stepDriver` over the Print pass. Then for every admitted runtime call `(state, inputGiven, supplied)`:*
```
⟦M⟧(state, inputGiven, supplied)  =  proj_compiled(stepDriver(P, Plain)(state, inputGiven, supplied))
```
*where `proj_compiled` is the compiled public completion projection of §2.7 (`{ ok: true, state, emitted, writes }` or `{ ok: false, why }`).*

**Five structural correspondences holding the staged proof:**
1. *Generated code prefix ↔ `StepOrder`/`WriteOrder` point:* each printed statement block corresponds to one `stepDriver` step in exact plan order.
2. *Generated bindings ↔ frame components:* `input`, `sp`, `state` (after `copied`), `given`, `v0..vk`, `h0..hk`, `s`, `n`, `emitted`, `writes` correspond 1-to-1 to live `Frame` components and `WriteSlotRef`s; emit field expressions are scoped inside their `if (cond === true)` block.
3. *Early `return` statements ↔ gate terminals:* `if (!read.ok) return read`, `if (g !== true) return unguarded(g)`, variant/parent/written early returns correspond to `GateResult.refused` at that exact gate.
4. *`try { … } catch` regions ↔ refusal classification:* the `Guard` `try/catch` maps thrown runtime refusals to `GuardRefused`; the `WriteValues..Written` `try/catch` maps thrown runtime refusals to `refused(error)` (preserving `Unwritable`, `Invalid`, `Evaluation`, and nested `Refused`).
5. *Build-time diagnostics ↔ compiler admissibility boundary:* `resolve(P) = Err(LowerUnsupportedError)` is strictly separate from runtime refusal; Theorem 1C quantifies over accepted plans, while the byte-identical compiler differential separately holds diagnostic text and resolution order on declined plans.

**Early-Exit Law for Delayed Evaluation (`WriteValues` + `EmitValues`):**
In the reference and plain interpreters, `WriteValues` and `EmitValues` evaluate all write RHSs and all enabled emit conditions/fields into `pending`, and `Settle` returns `pending[0]`. In the compiled `J.Module`, lowered expressions inside the `WriteValues..Written` `try` block throw immediately on the first runtime refusal, skipping subsequent expressions. Early exit is proven equivalent to `Collect` + `Settle` under `proj_compiled` **if and only if all five conditions hold**:
1. **Purity of admitted lowered terms:** Every expression accepted by `resolve(P)` is pure (no side effects, no mutation, no host callbacks; `Opaque` terms and impure foreign calls are declined at build time).
2. **Read-once snapshots completed prior to `try`:** `input`, `sp`, and `state` were already snapshotted by `taken` and `copied` before `WriteValues`, so skipping later evaluations cannot skip a getter/proxy throw or alter any observable read count.
3. **Exact `StepOrder` evaluation order:** The generated code evaluates `v0..vk` in write order, then emits `0..m-1` in emit order, evaluating each emit's `when` before its fields (and skipping fields whenever `when !== true`), so the first thrown refusal is identical to `pending[0]`.
4. **First-refusal-only public observation:** `proj_compiled` observes only the first refusal (`why`), never the tail of `pending`.
5. **Nested refusal preservation:** Any thrown child `Refused` (e.g., from a row patch) preserves its exact `Why` through `refused(error)`, matching `Settle`'s `isRefused(refusal.cause)` rule.

If a future compiled feature ever violates any of conditions 1–5 (e.g., an effectful compiled term or multi-refusal observation), early exit is forbidden and the code algebra must collect and settle explicitly.

### 5.5 Theorem 2: transferring weaker claims

A reader answering a coarser question (provers, emit contracts, SQL) requires at each position only the observation that position *demands* (row 273 C1). *A relation between two algebras under a source observation and destination observation crosses an instruction or combinator only where row 273's variance tables allow it:* the source observation refines the demand, and for an Over or Under bound the cell is ordered; where the cell is unordered (`getOrElse`, conditional test, fold elements, `andThen`'s first operand), only Exact crosses.

Every weaker-claim reader must state six items explicitly:
1. **Source and destination observations** (e.g., concrete `StepCompletion` → `TransitionKeepsSchema` boolean).
2. **Required demand per position:** for `Prove.transition`, `Guard` under *holds*, value refusals grouped except child `Refused` provenance, `Hold` under *hold outcome* (three classes: stored, invalid absence, other refusal), `Mutate` classifying `Unwritable`/`Evaluation` vs updated `working`, and `Check` under *outcome*.
3. **Permitted variance** (Over for safety `True`; both directions for equivalence).
4. **Domain carried by the claim** (`covers`, explicitly excluding ambiguous union reads per §2.6).
5. **Standing of each premise** (bounded differential evidence from item 74; independent order check from item 78 (b); *tested* standing for SQL under row 295 F).
6. **Fallback when refinement fails:** an over-approximating algebra returns `Unknown` (or top on that subterm); an exact algebra declines at build time.

### 5.6 Keeping independent evidence independent

- **Item 74 (bounded exhaustive differential)** supplies evidence for every local per-instruction law (§5.8) and term-evaluator agreement up to its scope bound. Bounded testing can refute a law, never prove it for unbounded inputs; Theorems 1A–1C guarantee that no new failure class arises from composing valid instructions to arbitrary plan depth (while fold length remains bounded by item 74 (f)'s calibration).
- **Item 78 (b) (independent specification step in `packages/metakit/test/spec/`)** supplies independent evidence for stage order, write order, refusal precedence, and whole-step composition, written directly from `docs/semantics.md` **without calling `planStep` or `stepDriver`**. This ensures a shared bug in `planStep` or `stepDriver` cannot make every reader agree on the wrong answer.

### 5.7 Where the argument does not pass

Each position where part-wise agreement does not imply whole-step agreement is listed explicitly so no claim overstates its coverage:

1. **Coarser observation than demanded** (row 273 C1; §5.5): over-approximating algebras answer top/`Unknown`; exact algebras decline at build time.
2. **Combinators reading operand AST nodes** (row 273 C5): `arr.with`, `arr.append`, `Opaque`, foreign calls, `evaluateCall`, `nodeListAst`, path-source folds, `find`'s held conversion, patch AST reads (`#794`).
3. **Fold list length:** theorems cover plan depth, not unbounded collection length.
4. **Folds read as unrolling** (row 273 C6): `any` over refused + `true` is `true`, whereas `or` refuses.
5. **Operator-specific refusal rules:** `nulls: 'strict'` vs `nulls: 'own'` (`null.coalesce`, `bool.and`, `bool.or`) are per-operator descriptor laws, not one generic call rule.
6. **Implicit branch outcomes:** null/unmatched `Match` after NUL screening belongs to term evaluators.
7. **Branch-local facts and partial environments:** belong to the term-level item.
8. **Storage identity vs logical equality** (row 296, §2.6): logical equality never establishes no-op identity, omitted keys, stored representation, changed targets, or observed writes; these are checked via `sameStored` and §2.7's projections.
9. **Ambiguous union reads** (row 296, §2.6): `TakeState` admission does not imply whole-value readability; `covers` excludes ambiguous union values by the shared ambiguity function.
10. **Build-time refusal vs runtime refusal:** Theorem 1C covers accepted plans; declined plans are held by the compiler diagnostic differential.
11. **Scoped solver constraints:** occupancy, symbol identity, recursive Schema edges, and may/must facts stay explicit premises under row 271.
12. **Front passes before the code algebra:** `Front.standard` passes must each be Exact under *outcome* (row 273 C).
13. **Two state checks & values outside `covers`:** Effect Schema vs `PortableCheck` is an explicit premise (§5.8); rule 35 boundary guarantees (accessors, proxies, non-enumerable properties, getters) hold on *all* hostile JS inputs outside `covers`, tested directly by the adversarial matrix (§7.5).

### 5.8 Per-instruction laws checked by item 74

"Same module" means both algebras import one Effect-free kernel, holding agreement by construction. Every other cell is a bounded differential law against the reference with mutations that must turn it red.

| Instruction | Reference (Effect) | Plain (loaded) | Code (staged, via Theorem 1C) | Interval & Solver (via Theorem 1B) |
| --- | --- | --- | --- | --- |
| `Admit` | whole check copy + `admits` (5-part) | `copyGuideOf` + `taken` + `decoded` + `admits` (5-part) | prints `taken` + `admits` + `decoded` | assumes admitted input/supplied domain |
| `TakeState` | owner copies + Effect Schema checks (`State` blame) | `host.copied` (plain owner checks, `State` blame) | prints `copied` | assumes initial stored domain (`covers` distinct from readability) |
| `Guard` | reader's term evaluator (`evalNode`) | same evaluator over plain env | prints lowered guard in `try/catch` | narrows `frame.path` under *holds*; records `Guard`/`GuardRefused` |
| `Evaluate` (`WriteValues`) | reader's term evaluator; records `pending` occurrence | same | prints `v_i` in `try` (early-exit law §5.4) | binds logical slot; records `pending` refusal with occurrence |
| `Emit` (`EmitValues`) | `openEmitScope` + scoped fields + `emitRecord` + `joinEmitScope` | same | prints `if (cond === true)` scoped block | three-way symbolic split + non-leaking `joinEmitScope` preserving order |
| `Settle` | first refusal in `pending` (preserves child `Refused`) | same | early-exit `try/catch` (`refused(error)`) | records guarded first pending refusal; narrows surviving frame to no-refusal |
| `Variant` (incl. `Impossible`) | shared Effect-free `variantProblem` on `before` | **same module** | prints call to **same module** on `before` | encodes `BoundWriteStep.variant` on `before`; records `Unwritable`, then narrows |
| `InsideOption`, `MissingParent` | shared Effect-free checks on `working` | **same module** | prints call to **same module** on `s` | encodes `options`/`parents` on `frame.working`; records `Unwritable`, then narrows |
| `Hold` | `absenceTable.nullStores` + destination `WritePlan` (Effect form) | `absenceTable.nullStores` + destination `WritePlan` (plain form) | prints `hold` (`absenceTable.nullStores` + plain form) | encodes `nullVerdict` / destination `WritePlan` (`fits`/`deferred`/`refused`); records `Invalid`/`Evaluation` |
| `Mutate` | `DeleteToken` check + `setAt`/`removeAt` + `sameStored` `ChangeDecision` + deferred `notices`/`changed` | plain `put` + `sameStored` `ChangeDecision` + `notices`/`changed` | prints `put` + `n !== s` (`writes.push`) | models root-delete/keyed refusal + updates `frame.working` + symbolic `ChangeDecision` |
| `Check` (`Written`) | reference `Written` + no-op identity + release `notices` | `host.written` + no-op identity + release `notices` | prints `written` + no-op identity | checks owners & `ensures` on `frame.working`; classifies via item 75 claim |

**The two state checks.** `Schema.is` is *not* the oracle for `TakeState` or `Check`: a required field stored as a non-enumerable own property passes `Schema.is` while every executing reader refuses it per `semantics.md`'s decoded-form rules (Appendix A3, H5). The differential law relates MetaKit's two whole checks directly across admission, decoded form, copy refusals, failing place, owner order, and representation conversion; `Schema.is` serves as an independent oracle only on values already in decoded form. Schemas with no plain form are declined at build time.

## 6. Wave 1 defects — status update

Round 1 exposed four defects in `095d3eeae` (reproductions preserved in Appendix A3). All four have since landed in the soundness lane, while their independent Wave 1 soundness review remains separately owed (`docs/design/metakit/reviews.md`):

| Defect | Historical bug (`095d3eeae`) | Current source status (`ca1c8d9ff`) | What item 76 still adds |
| --- | --- | --- | --- |
| **#922 (Round 1 H3)** | `Abstract` and `Prove.transition` hoisted all writes' parent assumptions before earlier writes, yielding false `True` on `Invalid` | **Landed in source:** `abstract/stepCheck.ts:176-212,668-715` develops `perWriteParents` per write; `prove/transition.ts:887-914,974-1011` checks `earlyStages` separately; regression in `test/soundness-922-924.test.ts` | Eliminates the class by construction across *all* four execution-modeling proof readers (`Abstract`, `Prove.transition`, `implementsEmits`, `mutantEquivalenceGoals`) via `stepDriver`'s record-then-narrow `GateResult` |
| **#923 (Round 1 H4)** | Loaded step did not snapshot `input` or `supplied`, allowing TOCTOU multi-reads and executing getters | **Landed in source:** `interpreterLoad.ts:191-217,239-243` snapshots via `copyGuideOf` + `host.taken` + `decoded` before `admits` | Deletes the interim adapter and unifies complete 5-part admission (`Admit`) across plain, compiled, and loaded paths |
| **#919 blame (Round 1 H5)** | Start-copy failure reported `Invalid({ origin: Selection })` instead of `State({ at })` | **Landed in source:** `writtenStage.ts:85-101,157-159` and `loweredWritten.ts:100-109,286-322` distinguish start `State` rejection from output `Invalid` | Consumes item 75's `RefusalOccurrence` and claim-specific classifiers across every reader |
| **#924 (Round 1 M5)** | `abstract/replay.ts` re-evaluated values including disabled emit fields to guess child `Invalid` provenance | **Landed in source:** `abstract/replay.ts:427-457` observes evaluations actually performed during replay | Replaces indirect `valueRefused` inference with explicit `RefusalOccurrence` (nested provenance) on `StepCompletion` |

## 7. Step 0 experiment, three-gate order, and adversarial acceptance matrix

### 7.1 Step 0: disposable vertical implementation probe

Round 2 showed that a reference-only probe cannot measure compiled code-generation parity, lowered-page closures, or loaded-page budgets (R2-M2). Therefore **step 0** is a **disposable vertical implementation probe** (about **2.5–3 days**) exercising all four concrete replacement paths on a representative slice:

1. **Reference execution** through `planStep` + `stepDriver` + concrete Effect algebra;
2. **Loaded execution** through `planLoadable` + `stepDriver` + plain algebra with complete 5-part admission (`Input` and `Supplied`, trusted and received, non-empty `keeps`);
3. **Compiled execution** through `planStep` + `stepDriver` + two-pass code algebra generating `J.Module` (including resolution-order diagnostics on declined definitions);
4. **Representative `Machine.each` row patch** sharing write checks and emit-vs-write precedence.

The probe fixture set MUST include: successful steps, refusals at every stage, unchanged write + changed write, conditional emits (enabled, disabled with `1 / 0`, refusing condition), multi-write with earlier invalid write + later missing parent (`#922`), nested owner checks, keyed list writes (including `duplicate-key` mutation refusal), deferred `onWrite` notices dropped on `Written` failure, and at least one declined definition with two competing unsupported features.

### 7.2 Three cleanly separated gates (eliminating circular prerequisites)

**Gate 0 — Prerequisites to START step 0 (all required before writing probe code):**
- [ ] Confirming Codex design review approves this Round 3 revision (zero unresolved Highs).
- [ ] W12 item 78 (b)'s independent specification step (`packages/metakit/test/spec/`) and its stage mutations are landed.
- [ ] W12 item 75's Round 3 contracts are settled (`Checked<S>`, `Transition.Top` vs `Part`, row 298 closed obligations, `bindWrite`/`WritePlan`, `RefusalOccurrence` & claim classifiers, `writeStepOrder.ts` metadata).
- [ ] Row 296's logical-domain and list-protocol boundary is settled (or step 0 is explicitly pinned to the pre-row-296 contract and re-verified after row 296).
- [ ] The separately owed independent Wave 1 soundness review (`docs/design/metakit/reviews.md`) is complete, with `#922`/`#923`/`#924`/`#919` regressions retained.

**Gate 1 — Evidence PRODUCED BY step 0 to earn pre-gate production permission (row 297 D):**
- [ ] **Both bundlers within every ceiling:** Rolldown AND esbuild pass all seven ceilings of §4.5 with zero ceiling raises, all import-closure checks (`metakitBudgets.test.ts`) pass unchanged, and any net byte growth over baseline is reported per module.
- [ ] **Absolute timing benchmark protocol passes:** measured against the immediately preceding baseline commit (`HEAD` before step 0), with 10,000 warmup steps and 15 interleaved samples of 100,000 steps per scenario (warm step, chained step, refusing step) under both reference and compiled paths, compared by sample median and p95 (noise tolerance: compiled median regression ≤ 1% / within measurement noise; reference median regression ≤ 5%; zero regression on existing scaling gates `each-step-time`, `lowered-step-time`, `keyed-step-time`).
- [ ] **Compiled differential passes:** generated `J.Module` source, imported helper set, and declined-definition diagnostics (message and first named part) are byte-identical to `lowerStep` across the probe corpus (and across the full lowering corpus if row 297 D requires full-corpus parity before production merge, which step 0's two-pass code algebra supports directly).
- [ ] **Behavioral demonstration:** probe tests pass end-to-end for conditional emits, failed mutation (root delete / keyed duplicate), deferred `onWrite` observations on `Written` failure, and loaded transitions with complete 5-part admission.

If Gate 1 passes before stage 1's gate, steps 1–4 below may proceed before the gate; if Gate 1 fails or is deferred, steps 1–4 wait until after stage 1's gate.

**Gate 2 — Migration completion (first half, steps 1–4, ~12–13 days including step 0):**
1. **Plan, driver, and reference algebra (`stepPlan.ts`, `stepDriver.ts`, ~2.5 days):** replaces `stages`, `writeOne`, `admission`, `putAt` sequencing in `transitionStep.ts`; emits full `StepCompletion` with `RefusalOccurrence`, `changed`, and deferred `notices`.
2. **Effect-free shared write checks, plain algebra, and loaded step (~2 days):** extracts Effect-free structural checks (`variant`, `insideOption`, `missingParent`), wires `absenceTable.nullStores` (closing `#887`), switches `Interpreter.load` onto `planLoadable` + `stepDriver` + plain algebra, deletes the interim adapter in `interpreterLoad.ts`.
3. **Two-pass code algebra (~3 days):** lands behind the full-corpus byte-identical differential (source, imports, declined diagnostics), updates `passes-js` version-key roots, then deletes `lowerStep` and `compileLowerWriteChecks.ts`.
4. **`Machine.each` row patch and lowered rows (~2.5 days):** moves `writeStepRefusal`, `emitsBeforeWrites` precedence, and compiled row write checks (`compileRows.ts:310-354`, `loweredRows.ts:112-166`, `loweredWritten.ts:126-153`) onto the shared row-step subprogram, verified by `keyed-step-time`.
- **Closing checks for Gate 2:** `test/small-agreement.test.ts` upgraded to §2.7's full observation projections; all 22 rows of §7.5's adversarial acceptance matrix green with all mutations killed; compile-time negative tests (`step-plan-types.test.ts`) and driver zero-cast census green.

### 7.3 The second half: proof readers on `stepDriver` and SQL on bound write data (after stage 1 gate, ~16 days)

1. **Abstract checker (~5 days):** interval-and-facts algebra over `stepDriver`; deletes `afterWrites` step model, `perWriteParents`, and hand-coded variant checks; uses `RefusalOccurrence` + Abstract claim classifier.
2. **Z3 prover (~8 days, with row 271):** solver algebra over `stepDriver` with immutable self-contained path conditions per recorded terminal; deletes `writePreconditions`, `earlyStages`, and hand-coded step model.
3. **`prove/implementsEmits.ts` and `mutantEquivalenceGoals.ts` (~2 days):** consume guarded successful-step, enabled-emit, and per-write safety obligations from `stepDriver` over the solver algebra (deleting `buildStepGiven` and `writeSafetyGoals`; no data-only escape hatch).
4. **SQL and Drizzle (~1 day):** consume `BoundWriteStep` structural checks and `Absence` data (deleting direct `variantChecks` call in `sqlStatements.ts:342`); keep set-based `UPDATE` and documented stage correspondence.

Version keys for Abstract and Z3 move per row 295 E; any answer change is triaged under rule 42; row 80 `Unknown` ceilings are never raised.

### 7.4 What leaves the item: the term level (row 297 C)

Generic term evaluation (`evalNode`, `residualize`, `judge`, `compileNode` unified via rule 27's descriptors) and SQL's term lowering remain their own W12 item after stage 1's gate (~10–12 days). Item 76's claim stays strictly focused on the step plan, its frame-threading driver, and its interpreters.

### 7.5 Minimum adversarial acceptance matrix

All 22 cases below enter the shared, reader-independent agreement fixtures and mutation specs (item 74 + item 78 (b)) across reference, compiled, loaded, row patch, and (in half 2) Abstract and Z3:

| # | Case | Expected observation | Mutation that must be detected |
| --- | --- | --- | --- |
| 1 | `null` to required field before absent parent (`#922`) | Transition-attributable `Invalid` | Hoist every write's parent assumption before the first write |
| 2 | Same writes reversed | `Unwritable` | Run hold checks before structural checks |
| 3 | Missing key of an admitted record | Same precedence as corresponding logical absence | Treat missing key as a present stored value |
| 4 | Disabled emit containing `1 / 0` (`#924`) | No field evaluation; no `Evaluation` refusal | Evaluate emit fields unconditionally |
| 5 | Refusing emit `when` followed by successful emit | First delayed refusal (`EmitValues`, `when`), fields skipped | Drop condition refusal or continue into fields |
| 6 | Earlier write-value refusal and later emit refusal | Earlier `WriteValues` occurrence wins | Overwrite first pending refusal with later refusal |
| 7 | Symbolic emit enabled on only part of domain (`x !== 0` with `1 / x`) followed by unconditional emit | Both `x === 0` and `x !== 0` branches preserved; second emit runs on both | Leak enabled-branch assumption after `joinEmitScope` |
| 8 | Keyed write mutation producing a duplicate key | `Evaluation({ refusal: duplicate-key })` at `Mutate` | Treat `Mutate` as infallible |
| 9 | Root deletion (`DeleteToken` at `[]`, opaque plan) | `Unwritable` at `Mutate` | Treat root deletion as ordinary replacement |
| 10 | Unchanged write (`a := 1`) followed by changed write (`b := 2`) | Only `b` in `changed` and `notices` | Append every target unconditionally |
| 11 | Changed write followed by failed `Written` check | Zero `onWrite` callbacks delivered | Publish `notices` eagerly during `Mutate` |
| 12 | Nested child `Invalid` vs parent `Invalid` with matching `Why` | Distinct `RefusalOccurrence.nestedProvenance` and claim blame | Collapse child provenance into parent |
| 13 | Changing `input` descriptor (`#923`) | Read once; identical snapshot in all reads | Read caller's `input` more than once |
| 14 | Changing `supplied` descriptor | Read once; identical snapshot in all reads | Snapshot only `input`, not `supplied` |
| 15 | Getter-backed `input` or `supplied` | Refused `Input`/`Supplied`/`Unreadable` with 0 getter invocations | Read property before `taken`/copy |
| 16 | Copyable `input` failing integer or refinement predicate | Admission refusal (`Input`), guard never runs | Implement `Admit` as `taken` without `decoded`/`admits` |
| 17 | Non-enumerable required start field (`#919`) | `State({ at })`, never `Invalid` | Map start-copy failure to `Invalid` |
| 18 | Same non-enumerable shape introduced by output | `Invalid` / `Unreadable({ stage: 'Written' })` | Classify every copy failure as `State` |
| 19 | Nested logical record (set + `Option` + optional field) written into held storage (row 296) | Destination storage representation rebuilt at `Hold` | Reuse source storage or bypass destination `WritePlan` |
| 20 | Equal logical values with unequal storage (`-0` vs `0`, omitted vs present) | Stored change detected by `sameStored`; no-op identity preserved only when `sameStored` | Use logical `same` for mutation change detection |
| 21 | Ambiguous untagged union in admitted state (row 296) | Passes `TakeState`; whole read refuses at evaluation; provers claim no fact outside `covers` | Infer whole-value logical readability from `TakeState` |
| 22 | Declined definition with two competing unsupported features | Identical first `LowerUnsupportedError` message and target path | Resolve in execution order instead of compiler resolution order |

### 7.6 What each step breaks

- **First half (Gate 2):** No published breaking API changes (internal module refactoring; `passes-js` version key moves; lowered runtime contract stays at active version).
- **Second half:** Prover `True`s that were unsound or overly optimistic become `False` or `Unknown`, triaged under rule 42 with prover version keys bumped per row 295 E.

## 8. The size of the rebuild, against the seam map

| Copy | Status at `ca1c8d9ff` | Closed in |
| --- | --- | --- |
| `#889`, compiled stage list | Order list shared; stage meanings duplicated in `lowerStep` and `compileLowerWriteChecks.ts` | First half, step 3 |
| `#887`, absence decision in `loweredHold.ts` | Marker gone; decision branch remains | First half, step 2 (via item 75's `absenceTable.nullStores`) |
| `#880`, loaded step adapter | `#923` snapshot fixed; interim adapter (`interpreterLoad.ts`) remains | First half, step 2 |
| `#906`, machine door | **Not a copy** (`machineRun.ts:90`, `loweredStep.ts:254` share `dispatched`) | Seam map cell corrected |
| `#906`, `Machine.each` row patch & lowered rows | Real copy (`writeStepRefusal`, `emitsBeforeWrites`, compiled row write checks) | First half, step 4 |
| `#906`, Abstract, Z3, `implementsEmits`, `mutantEquivalenceGoals` | `#922`/`#924` patched in place; four independent step models remain | Second half, steps 1–3 |
| SQL's direct `variantChecks` call (`sqlStatements.ts:342`) | Present | Second half, step 4 |

| Half | Copies removed | Lines touched (by reading) | Days |
| --- | --- | --- | --- |
| First (incl. vertical step 0) | `lowerStep`, `compileLowerWriteChecks.ts`, loaded adapter, `#887` decision, row patch + emit precedence + lowered row checks | ~1,800 | ~12–13 |
| Second | Abstract & Z3 step models, `buildStepGiven`, `writeSafetyGoals`, SQL's `variantChecks` | ~2,200 | ~16 |
| Term level (own W12 item) | evaluation order & implicit arms across 4 term evaluators | ~2,000 | ~10–12 |

## 9. Where this is not worth it — and the three execution/generation modes

- **SQL's `UPDATE`** (§3): set-based database execution stays a `BoundWriteStep` data consumer with explicit correspondence and *tested* standing.
- **Judge as a step algebra:** only `guard` over the partial algebra (`Transition.can`).
- **History codec, artifact decoder, printers, observed-write fold:** non-executing consumers of stage vocabulary and occurrence projections.
- **Lean proof of §5.3:** deferred per row 294 F until the interface stabilizes across a release.
- **Clarifying generated fallbacks vs dynamic execution (Round 2 R2-L2):** A library built before user code exists cannot statically generate a separate module per dynamically constructed transition. If interpreter dispatch overhead ever threatens a hot-path budget, three distinct modes stay cleanly separated:
  1. **Package-build-time generated fixed interpreter:** generating one unrolled concrete `stepDriver` implementation from the fixed `StepOrder`/`WriteOrder` specification at package build time (eliminates handwritten stage copies while supporting *all* dynamically constructed transitions, opaque terms, and non-lowerable checks).
  2. **Application-build-time plan specialization (`Compile.transition` / `Compile.machine`):** staging `stepDriver` over the code algebra for statically known lowerable plans.
  3. **Runtime dynamic interpretation (`Transition.step` / `Interpreter.load`):** walking dynamically constructed plans with `stepDriver` + reference or plain algebra, preserving opaque terms and checks the application compiler declines.

## 10. Seams (rule 47)

**Concepts touched** ([packages/metakit/docs/seams.md](../../packages/metakit/docs/seams.md)): (1) a step's stages and their execution control; (2) absence, `WritePlan`, and destination storage; (3) refusal, occurrence, and claim attribution; (4) read forms, equality, and the domain of an answer (row 296 boundary); (5) observed writes and changed-target production.

### 10.1 A step's stages and execution control

| Reader | Today (`ca1c8d9ff`) | After first half | After second half |
| --- | --- | --- | --- |
| Reference step | *consumes* `StepOrder`, `WriteOrder`; own sequencing | *consumes* `stepPlan` + `stepDriver` | same |
| Compiled step | *consumes* `StepOrder`, `WriteOrder`; own `lowerStep` | *consumes* `stepPlan` + `stepDriver` (two-pass staged, Theorem 1C) | same |
| Loaded step | *consumes* `hostStages`; *own copy* interim adapter (`#906`, `#923` fixed) | *consumes* `planLoadable` + `stepDriver` (plain algebra, 5-part `Admit`) | same |
| Machine door | *own copy* (`#906`, stale entry) | **corrected to *consumes* `dispatched`** | same |
| `Machine.each` row patch & lowered rows | *own copy* (`#906`: `writeStepRefusal`, `emitsBeforeWrites`, compiled rows) | *consumes* `stepDriver` row-step subprogram (incl. emit precedence) | same |
| Abstract checker | *own copy* (`#906`, `#922`/`#924` patched); *consumes* `stepWith` replay | same (held by Wave 1 review + `test/spec/`) | *consumes* `stepPlan` + `stepDriver` (interval/facts algebra) |
| Z3 prover | *own copy* (`#906`, `#922` patched); *consumes* `run` replay | same | *consumes* `stepPlan` + `stepDriver` (solver algebra) |
| `prove/implementsEmits.ts`, `mutantEquivalenceGoals.ts` | *own copy* (missing from map; added as `#906`) | same | *consumes* `stepDriver` guarded outcomes (no data-only escape hatch) |
| SQL, Drizzle | *consumes* `StepOrder`; own `variantChecks` call (`sqlStatements.ts:342`) | same | *consumes* `BoundWriteStep` data + explicit stage correspondence (*tested*) |
| History codec, `hostBatch`, printers | *consumes* `StepOrder`/`CheckingStages`/`Why` metadata | same (plus `BeforeState`, `RefusalOccurrence` projections) | same |
| Residualize, judge, artifact decoder | *does not meet* (term/decode only) | same | same |

*Warning preserved from `seams.md:195`:* an import check showing a reader imports `stepPlan` does **not** by itself prove single-driver execution. Proof readers must import and run `stepDriver` (checked by seam-map import assertions *and* by the differential laws and `#922` mutations in §7.5).

### 10.2 Absence, `WritePlan`, and destination storage

| Reader | Today (`ca1c8d9ff`) | After item 75 + item 76 |
| --- | --- | --- |
| Reference step | *consumes* `heldAbsence`, `refusesNull`, `holdWrite`, `putAt` | *consumes* item 75 `BoundWrite`/`WritePlan` + `absenceTable.nullStores` in `Hold`, explicit `DeleteToken` + `sameStored` in `Mutate` |
| Compiled step & lowered runtime | *own copy* absence decision (`loweredHold.ts`, `#887`) | *consumes* `absenceTable.nullStores` + plain destination `WritePlan` + `put` |
| Loaded step | *consumes* `heldAbsence` via interim `absenceHold` | *consumes* decoded `PortableAbsence` → `absenceTable.nullStores` + plain `Hold`/`Mutate` |
| Abstract, Z3, SQL | *consume* `absenceOf` | *consume* `BoundWriteStep.plan` (`nullVerdict` / `nullStores` / destination `WritePlan`) |

### 10.3 Refusal, occurrence, and attribution

`stepDriver` stamps every terminal refusal with item 75's `RefusalOccurrence` (stage, owner/write/emit/field index, expression origin, nested child provenance). Public readers project `Why` (§2.7); Abstract, Z3, migration proofs, and temporal diagnostics classify occurrences through item 75's claim-specific functions (`TransitionKeepsSchema`, `MigrationNeverRefuses`, Abstract's classifier), replacing indirect `valueRefused` inference (`abstract/replay.ts`) and ad-hoc `_tag === 'Invalid'` checks.

### 10.4 Read forms, equality, and the domain of an answer (row 296 boundary)

- **Logical evaluation:** `Guard`, `Evaluate`, and `Emit` consume row 296's recursive read plan (`heldRead.ts`), populating slots exclusively with `LogicalValue` (or `DeleteToken` / `Refusal`).
- **Stored equality (`sameStored`):** `Mutate` change detection, no-op identity, and differential comparison of states, emits, and observed writes consume `sameStored`, never logical `same`.
- **Ambiguous union readability:** `TakeState` checks stored admission; term evaluation refuses ambiguous whole-union reads by name; `covers` and proof readers exclude ambiguous union values via row 296's shared ambiguity function and never infer logical readability from `TakeState`.

### 10.5 Observed writes and changed-target production

While the downstream observed-write fold stays outside `stepDriver`, the **producer** of `changed` targets and deferred `notices` (`{ write, before, after }`) is owned by `stepDriver`'s `Mutate` gate and released solely by `Complete` on `Done` (§2.3, §2.7). Agreement between Reference `onWrite`, Compiled `writes`, and Loaded observations is held by §2.7's projection table and §7.5 cases 10, 11, and 20.

**How agreement is held across all seams.** By construction where readers share one module (`planStep`, `stepDriver`, Effect-free structural checks, `absenceTable.nullStores`); by the byte-identical compiler differential (source, imports, diagnostics); by item 74's per-instruction laws (§5.8) and §7.5's 22-case adversarial matrix with mutations; by item 78 (b)'s independent `test/spec/` specification step; and by compile-time negative tests plus the driver zero-cast census.

## 11. Round 2 Disposition Table

All 12 findings from Codex Round 2 ([design-review-step-2-codex-2026-12-21.md](./metakit/probes/design-review-step-2-codex-2026-12-21.md)) and all 9 §10 design corrections are accepted and resolved in Round 3. (Round 1's 16-finding disposition table is preserved in git at `7c3126bdf` and summarized in Round 2 §1; all 8 Round 1 *Partial* items are closed via the Round 2 entries below.)

| Round 2 Finding | §10 Correction | Verdict | Resolution in Round 3 |
| --- | --- | --- | --- |
| **R2-H1.** `Put` can refuse (root delete, keyed duplicate) and must carry `ChangeDecision` & observation info | #1 Refusing mutation | **Accepted & closed** | Replaced infallible `Put` with refusing gate `Mutate` returning `GateResult<Frame, Terminal>` handling `DeleteToken` root deletion, `setAt`/keyed refusals, `sameStored` `ChangeDecision`, working-state updates, `changed`, and deferred `notices` (§2.3, §2.5, §5.2, §5.8, §7.5 #8–#11, #20). |
| **R2-H2.** `Gate<R, void>` cannot carry symbolic execution state or scoped emit joins | #2 Explicit symbolic frame & #3 Scoped emit programs/joins | **Accepted & closed** | Defined explicit `Frame` + append-only `Terminals`; every gate returns `GateResult<Frame, Terminal>` with self-contained path conditions; defined `EmitScopePlan` with `openEmitScope` (`enabled`/`skipped`/`conditionRefused`), scoped `EmitFieldSlotRef`s, `emitRecord`, and non-leaking `joinEmitScope` (§2.1, §2.3, §2.4, §5.2, §7.5 #4–#7). |
| **R2-H3.** Simulation theorem assumes disjointness from inclusion premises and omits terminal preservation | #4 Repair simulation theorem | **Accepted & closed** | Split into Theorem 1A (Exact Simulation with equality and disjoint partition) and Theorem 1B (Sound Over-Approximation with inclusion, explicit permitted overlap, Monotone Terminal Preservation invariant, and explicit `True`/`False` replay/`Unknown`/equivalence obligations) (§5.1–§5.3). |
| **R2-H4.** Code algebra cannot satisfy runtime gate law at generation time; early-exit vs delayed collection unproved | #5 Staged-code denotation law & early-exit conditions | **Accepted & closed** | Added Theorem 1C (Staged Denotation Law relating `⟦print(resolve(P))⟧` to `stepDriver(P, Plain)`), 5 structural correspondences, and the 5-condition Early-Exit Law for `WriteValues`/`EmitValues` (§4.2, §5.4). |
| **R2-H5.** Conflicts with item 75 `bindWrite`/`WritePlan`, loaded plans lack source Schema, Row 296 boundary unspecified | #6 Reconcile with item 75 & #7 Specify Row 296 boundary | **Accepted & closed** | Assigned single ownership table consuming item 75's `BoundWrite`/`WritePlan` (`Store\|Hold\|Impossible` scheduled at `Variant`), closed row 298 owners, and `planLoadable` portable reconstruction (§2.1, §2.2); added dedicated §2.6 specifying the Row 296 boundary (logical eval, destination storage, `sameStored`, union read ambiguity vs `TakeState`/`covers`). |
| **R2-M1.** `taken` is only part of admission | #6 Typed complete admission | **Accepted & closed** | Defined `Admit` as the atomic 5-part operation (snapshot, stage/place preservation, `decoded`, `admits` predicates, snapshot binding) for `Input` and `Supplied`, trusted and received (§2.2, §4.4, §5.8, §7.5 #13–#16). |
| **R2-M2.** Step 0 reference-only probe cannot satisfy its own acceptance criteria; missing esbuild ceilings & timing stats | #9 Step 0 experiment & acceptance criteria | **Accepted & closed** | Redefined step 0 as a disposable vertical probe (reference + loaded + 2-pass compiled + row patch, ~2.5–3 days); strictly separated Gate 0 (start prerequisites), Gate 1 (probe evidence with Rolldown + esbuild ceilings, statistical timing protocol, differential, behavioral checklist), and Gate 2 (migration completion) (§4.5, §7.1–§7.2). |
| **R2-M3.** Data-only escape hatch for proof readers & row patch emit precedence | #8 Remove data-only escape hatch | **Accepted & closed** | Removed the "or plan data" option for `prove/implementsEmits.ts` and `mutantEquivalenceGoals.ts` (all 4 execution-modeling proof readers consume `stepDriver`'s guarded outcomes); folded row-patch emit precedence into the shared row-step subprogram; qualified metadata readers (§3, §7.3, §10.1). |
| **R2-M4.** Completion, provenance, and agreement observation projections underspecified | #6 Occurrence records & #7 Stored comparison | **Accepted & closed** | Adopted item 75's `RefusalOccurrence` (nested provenance) on `StepCompletion`, deferred `notices` release on `Done`, and specified the complete per-reader observation projection & `sameStored` comparison table plus `small-agreement.test.ts` upgrade (§2.7, §10.3, §10.5). |
| **R2-M5.** Flat instruction array and unbranded carriers weaker than claimed type guarantees | #2 & #6 Construction invariants | **Accepted & closed** | Replaced exposed flat array with `#private`-branded four-region `StepPlan`, typed `WriteSlotRef` & scoped `EmitFieldSlotRef`, nominal carrier separation, and compile-time negative tests (`step-plan-types.test.ts`) (§2.1, §2.4). |
| **R2-L1.** Status disagreement across decision, note, and workstream | Status alignment | **Accepted & closed** | Distinguished historical probes, recorded decisions (row 297), landed Wave 1 source fixes (`#922`–`#924`, `#919`), separately owed Wave 1 soundness review, and genuinely remaining open questions (Header, §6, §8, §12; companion `decisions/297.md` updated in lockstep). |
| **R2-L2.** Generated fallback applicability too broad for dynamic transitions | Narrower fallback scope | **Accepted & closed** | Distinguished package-build-time fixed interpreter generation, application-build-time static plan specialization, and runtime dynamic interpretation preserving opaque terms and declined checks (§9). |

## 12. Remaining open questions

Only genuinely undecided questions remain here (decisions already settled in row 297 A–F are recorded in §1 and [decisions/297.md](./metakit/decisions/297.md)):

1. **Two concrete algebras or one (after row 296 and item 75).** The reference and plain algebras still differ in how stored `Option`s and whole-state checks are represented. Collapsing them into one concrete runtime remains a separate decision once row 296 and item 75 land; this note assumes two, held by §5.8's laws.
2. **Public visibility of `StepPlan`.** Internal throughout the first and second halves; exposing a read-only plan inspector to external hosts/visualizers is a separate published-API decision.
3. **Companion workstream and seam-map status refresh.** After confirming review approves Round 3, refresh `docs/design/metakit/workstreams/W12/item-76.md` (dropping its stale `residualize` paragraph) and update `packages/metakit/docs/seams.md` (correcting the machine door cell and adding `implementsEmits` and `mutantEquivalenceGoals` as `#906` entries until half 2 closes them).

## Appendix: historical probe output

### A1. Draft, 2026-12-19 (`c9169d914`): one skeleton, three domains, and what control costs

`zz-probe-76-b.test.ts` (draft) wrote a four-stage skeleton once, typed over a domain with Effect's `HKT`, and ran it over concrete, code and interval domains. Kept for its cost figures (continuations against direct style). Its design is superseded by §2.

```
continuation style: direct 19ms, domain per step 364ms (x19.2), domain once 341ms (x17.9)   (2,000,000 steps)
continuation style, second run: direct 34ms, domain per step 449ms (x13.4), domain once 405ms (x12.1)
direct style (Go/Stop): direct 22ms, direct-style domain 143ms (x6.5)   (2,000,000 steps)
```

### A2. Draft, 2026-12-19 (`c9169d914`): lowered output and reference timing

`zz-probe-76-a.test.ts` (draft) printed `Compile.source` for the `Add` transition of `test/interpreter-load.test.ts` and timed it. The printed module, abridged, shows the resolution order of §4.2 (`k8` allocated after `w4`, `h5`):

```
export default ((state,inputGiven,supplied)=>{const inputTaken=taken(c0,inputGiven,"Input");if(!inputTaken["ok"]){return inputTaken;}…const c=copied(k8,state);if(!c["ok"]){return c;}const given=state;(state=c["state"]);try{const g=is(read(at(state,"status")),"open");if((g!==true)){return unguarded(g);}}catch(error){return guardRefused(error);}try{const v0=add(…);const v1=read(at(input,"by"));const emitted=[];…(n=put(s,w4,hold(v0,h5,s,w4)));…const checked=written(k8,state,s,t9,given,c["copies"]);if(!checked["ok"]){return checked;}…return {"ok":true,"state":s,"emitted":emitted,"writes":writes};}catch(error){return refused(error);}})
ns per step: reference 133402, compiled 145502, reference chained 53293
```

Its example-machine counts (nine of thirteen do not lower, eight for a refinement with no plain form) predate `metakit/lowered@2` and are to be re-measured before being used to prioritise.

### A3. Round 2, 2026-12-21 (`095d3eeae`): historical reproduction of the four Wave 1 defects

`zz-probe-76r-a.test.ts` at `095d3eeae`, run with `npx vitest run` from the repository root (all four defects were subsequently patched in Wave 1; see §6).

H3 (`#922`), with the guard `Opt.isNone(state.r)`, from `{ a: 1, r: null }`, input `{ v: null }`:

```
H3 NullFirst {"ref":"Invalid","comp":"Invalid","abs":"True","prove":"True"}
H3 ParentFirst {"ref":"Unwritable","comp":"Unwritable","abs":"True","prove":"True"}
```

H4 (`#923`), a transition writing `input.v` to `a` and to `b`, its input a proxy whose `v` gives 1, 2, 3 on successive reads, then a getter:

```
H4 reference {"ok":{"state":{"a":1,"b":1},"emitted":[]}} reads 1
H4 loaded {"ok":{"state":{"a":2,"b":3},"emitted":[]}} reads 3
H4 compiled {"ok":{"a":1,"b":1}} reads 1
H4 getter reference {"_tag":"Input"} calls 0
H4 getter loaded {"refusal":{"reason":"unsupported","at":"path","detail":"an accessor or a property no decoded value holds, which no reader runs","_tag":"Refusal"},"_tag":"Evaluation"} calls 1
```

H5 (`#919` blame), a state `Struct({ a: Int })` whose `a` is a non-enumerable own property, and a transition with no writes:

```
H5 Schema.is true
H5 ref {"origin":{"place":[],"_tag":"Selection"},"at":[{"name":"a","_tag":"Field"}],"_tag":"Invalid"}
H5 compiled {"_tag":"Invalid","origin":{"_tag":"Selection","place":[]},"at":[{"_tag":"Field","name":"a"}]}
```

M5 (`#924`), a null written to a required `Int`, without and with a disabled emit whose field divides by zero:

```
M5 false {"ref":"Invalid","abs":"False"}
M5 true {"ref":"Invalid","abs":"Unknown"}
```

### A4. Round 2, 2026-12-21 (`095d3eeae`): toy plan, one driver, three algebras

`zz-probe-76r-b.test.ts` wrote a toy plan (`Guard`, `Evaluate`, `EmitWhen`, `Settle`, `MissingParent`, `Hold`, `Put`), one driver with the record-then-narrow protocol, and three algebras: concrete, code (printed source), and collecting (an exact symbolic algebra over a finite set of environments, `v` in `{null, 1}`, `r` in `{null, {x: 0}}`). It also ran the H3 model, every write's parent assumed present first, over the same set.

```
B nullFirst concrete {"why":"Invalid a"} {"why":"Guard"} {"why":"Unwritable r.x"} {"why":"Guard"} | collecting ["Guard","Invalid a","Unwritable r.x"] | global ["Guard"]
B parentFirst concrete {"why":"Unwritable r.x"} {"why":"Guard"} {"why":"Unwritable r.x"} {"why":"Guard"} | collecting ["Guard","Unwritable r.x"] | global ["Guard"]
B scope n=0 {"why":"Evaluation"} n=1 {"ok":{"a":1,"r":null,"v":1,"n":1},"emitted":[2]}
B code if(guard(e)!==true)return R("Guard");const v0=f0(e);const v1=f1(e);const r=first(v);if(r)return R("Evaluation");if(v0===null)return R("Invalid a");e=put(e,"a",v0);if(e.r===null)return R("Unwritable r.x");if(v1===null)return R("Invalid r.x");e=put(e,"r.x",v1);
```

Cost, 1,000,000 steps of the seven-instruction `nullFirst` plan, against the same step by hand:

```
B cost round 0: by hand 31ms, driven 303ms (x9.9), 303ns a step
B cost round 1: by hand 41ms, driven 274ms (x6.6), 274ns a step
```

This was a toy benchmark; §7.1's vertical step 0 probe measures the real replacement paths.
