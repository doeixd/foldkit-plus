# MetaKit: one step plan, read by every reader (W12 item 76)

A design note for [W12 item 76](./metakit/workstreams/W12/item-76.md), decided in [row 297](./metakit/decisions/297.md) (amending [row 293](./metakit/decisions/293.md) C and D and [row 294](./metakit/decisions/294.md) E and I), aligned with [row 296](./metakit/decisions/296.md) (equality congruence, `#904`), [row 298](./metakit/decisions/298.md) (closed obligation algebra and pre-code admission), and [W12 item 75](./metakit-construction-DESIGN.md) (Round 3 at `e653971e0` and its Round 3 confirming review). It specifies how a step's stages are represented once as a sealed phased plan, driven by one frame-threading driver, specialised into the compiled and loaded steps, and proved sound across exact, over-approximating, and staged readers.

**Status (2026-12-21).** Round 4 revision, decided in [row 297](./metakit/decisions/297.md) (`4ed5cb631`) and revised after three independent design reviews by the other model family: Round 1 ([design-review-step-codex-2026-12-21.md](./metakit/probes/design-review-step-codex-2026-12-21.md), verdict *Rework*, 16 findings accepted in `7c3126bdf`), Round 2 ([design-review-step-2-codex-2026-12-21.md](./metakit/probes/design-review-step-2-codex-2026-12-21.md), verdict *Rework*, 12 findings and 9 §10 corrections addressed in `d8610204b`), and Round 3 ([design-review-step-3-codex-2026-12-21.md](./metakit/probes/design-review-step-3-codex-2026-12-21.md), verdict *Rework*, 3 High, 3 Medium, 1 Low findings — all accepted and closed in this revision, aligned with Item 75's Round 3 review [design-review-construction-3-codex-2026-12-21.md](./metakit/probes/design-review-construction-3-codex-2026-12-21.md); complete Round 3 disposition in §11). **Current codebase state (`e653971e0`):** the initial Wave 1 Codex review (`3d481703d`) completed and its four step-pipeline soundness fixes (`#922`, `#923`, `#924`, `#919` blame) plus corrective repairs landed in source; the separate Wave 1 *confirming* soundness review remains outstanding per `docs/design/metakit/reviews.md` and `docs/design/metakit-PLAN.md:217`. **No item 76 production code or step 0 probe has started:** step 0 waits on Gate 0 (§7.2). Historical probe outputs from 2026-12-19 (`c9169d914`) and 2026-12-21 (`095d3eeae`) are preserved with their commit identifiers in the Appendix. Claims marked *by reading* were verified against committed source at `e653971e0` without executing tests.

Measures are the project's ("What a delegated judgement aims for", root `AGENTS.md`): the best design, not the smallest change; correct by construction before checked; state the seams.

## 0. The problem, and the idea

A step is a fixed sequence of eight stages (`StepOrder`: `Input`, `Supplied`, `State`, `Guard`, `WriteValues`, `EmitValues`, `Writes`, `Written`) and five per-write substages (`WriteOrder`: `Variant`, `InsideOption`, `MissingParent`, `Hold`, `Mutate`) in `writeStepOrder.ts`.

**What exists at `e653971e0`.** The *order* tables (`StepOrder`, `WriteOrder`, `CheckingStages`) and refusal-reason vocabulary (`refusalReasons.ts`, `#898`) already exist once, and Wave 1 patched four acute soundness bugs in place (`#922`, `#923`, `#924`, `#919` blame). What is still written independently several times is the *operational meaning and reachability control* of each stage (`#906`, `#887`):

- the reference (`transitionStep.ts`: `stages`, `writeOne`, `admission`, `putAt`);
- the compiled step (`compileLower.ts`: `lowerStep`, `compileLowerWriteChecks.ts`) printing JavaScript over an Effect-free runtime (`lowered*.ts`, including the remaining absence decision copy in `loweredHold.ts`, `#887`);
- the loaded step (`interpreterLoad.ts`), running an interim adapter (`keptStage`, `refusedOf`, `absenceHold`, `admittedStage`) written to be deleted;
- `Machine.each`'s row patch (`machineEachFold.ts`: `writeStepRefusal`, `patchElement`'s `emitsBeforeWrites` precedence) and its compiled counterparts (`compileRows.ts`, `loweredRows.ts`, `loweredWritten.ts`);
- the execution-modeling proof readers: Abstract (`abstract/stepCheck.ts`, `abstract/afterWrites.ts`), Z3 (`prove/transition.ts`), emit contracts (`prove/implementsEmits.ts`), and mutant equivalence (`mutantEquivalenceGoals.ts`), each encoding its own write preconditions, parent updates, and stage control.

Wave 1 proved why shared order tables alone do not prevent false proofs: `#922` occurred even though `abstract/stepCheck.ts` and `prove/transition.ts` had the writes in order, because their symbolic control hoisted later structural assumptions across earlier writes. Simply handing a reader plan *data* without the driver's execution control lets the same class of bug return.

**The idea.**

1. **A sealed, phased `StepPlan` consuming item 75's sealed products directly.** One function, `planStep`, is the only *step-execution* code that walks `StepOrder` and `WriteOrder` to sequence a step (metadata/wire/printer readers still read the stage vocabulary without executing steps). `planStep` accepts only item 75's sealed `ExecutableTransition` (which carries a sealed `TransitionObligations` with mandatory `RootAdmission` at `at: []`, never a child-only owner list or `TransitionPart`) or `planLoadable` (which requires a verified `at: []` root owner). Each scheduled write holds item 75's sealed `CompiledWrite` as an indivisible reference, dispatching `Impossible(UnwritableVariant)` at `Variant` and `Impossible(UnsupportedDestination)` at `Hold` (or build time).
2. **One frame-threading driver (`stepDriver`) owns every control transition.** The driver threads a phase-indexed execution frame (`Frame`) and an append-only store of guarded terminal outcomes (`Terminals`). Every gate — including structural checks and **refusing mutation** (`Mutate`) — returns self-contained guarded refusals (frozen under the path condition at that gate, carrying item 75's authoritative `RefusalOccurrence`) *and* a narrowed continuing `Frame`. Emit scopes explicitly split enabled, skipped, and condition-refusing executions and explicitly rejoin them so branch assumptions never leak.
3. **Clear mutation identity vs cross-reader stored equality.** Per-mutation change detection (`ChangeDecision`), changed targets (`writes`), deferred `onWrite` notices, and row 291 B `noop` identity follow the existing **reference-identity protocol (`!Object.is(working, working')`)** backed by an explicit `Hold` reference-preservation contract — preserving O(log n) keyed patches, byte-identical `n !== s`, signed-zero and omission sensitivity, and zero behavioral break. Structural **`sameStored`** governs cross-reader stored-value agreement, commutativity, and kept views.
4. **Clean cross-design boundaries.** Item 75 (and row 298) owns `RootAdmission`, closed `TransitionObligations` (across both executable transitions and sealed `TransitionPart`s), `CompiledWrite`, `WritePlan`, `Absence`/`nullStores`/`nullStorageDisposition`, `Checked<S>`, authoritative `StepCompletion`, `RefusalOccurrence`, and claim classifiers. Row 296 owns the logical evaluation domain, recursive read plans, destination-only storage reconstruction, `sameStored` vs logical `same`, and union-read ambiguity. Item 76 consumes both without duplicating or re-deriving any of them.

## 1. The decisions (row 297, refined through Round 4)

1. **Sealed phased `StepPlan` consuming item 75's sealed products (`stepPlan.ts`).** Every plan and slot class has a `private constructor()`, ECMAScript `#brand`, and frozen snapshotted internals. `StepPlan` consumes item 75's sealed `TransitionObligations` (mandatory `RootAdmission` at `at: []` + `additionalOwners` in placement order; rejecting child-only loadables with `MissingAdmission`), sealed `CompiledWrite` as one indivisible reference (dispatching `Impossible(UnwritableVariant)` at `Variant` and `Impossible(UnsupportedDestination)` at `Hold` or build time), producer-owned `ScheduledWrite` slot bindings, and scoped `EmitScopePlan` subprograms (§2.1, §2.2).
2. **One frame-threading driver (`stepDriver.ts`).** Threads a phase-indexed symbolic execution frame (`Frame`) and immutable accumulated terminals (`Terminals`) across four control primitives: **Gate** (returning guarded terminals + continuing frame), **Collect**, **Scoped Emit + Join**, and **Refusing Mutation (`Mutate`)** (§2.3).
3. **Explicit mutation-change and identity protocol.** `ChangeDecision` at `Mutate` is `!Object.is(working, working')` paired with a shared `Hold` reference-preservation contract (scalars by `Object.is`, `'keep'` absences return `previous`, null/delete on absent key returns `working`, matching sets return `previous`, keyed no-ops return `previous`, fresh records/lists allocate consistently across reference and lowered). `sameStored` governs cross-reader stored-value agreement, commutativity, and kept views — never whole-state comparison inside `Mutate` (§2.3, §2.6, §2.7).
4. **Nominally separated carriers (`StepAlgebra`) with honest static/runtime boundaries.** Clearly states what TypeScript enforces statically (`private constructor()`, `#brand`, cross-kind slot separation, `TransitionPart` rejection), what the private builder guarantees by construction (1-to-1 producer-owned write slots, scope-local emit field slots), and what runtime checks, censuses, and differential tests enforce (§2.1, §2.4, §2.9).
5. **Complete five-part admission (`Admit`) and root-only machine admission.** `Admit` owns read-once snapshotting (`taken`), stage/place preservation, `decoded`, all recorded `admits` predicates, and snapshot binding for both `Input` and `Supplied`, trusted and received. `TakeState` and `Check` both read the single `plan.obligations` carrier (`RootAdmission` at `[]`, then `additionalOwners`). Machine admission is root-only (`Machine.check`), with arm-local owners enforced at dispatch (§2.2).
6. **Explicit Row 296 boundary and `nullStorageDisposition` (no `nullVerdict`/`fits`).** Term evaluation produces recursive logical values; `Hold` + `Mutate` reconstruct destination storage from `CompiledWrite.plan` alone using `absenceTable.nullStores` and `nullStorageDisposition` (`'declared' | 'deferred' | 'refused'`, never `'fits'`); proof readers discharge residual field and enclosing Schema obligations (`SomeOnly`, struct filters) on every reachable stored candidate or answer `Unknown`; `TakeState` admission never implies whole-value union readability (§2.6).
7. **Reuse item 75's authoritative `StepCompletion`, `RefusalOccurrence`, and claim classifiers.** Item 76 defines no competing completion or occurrence schema; it produces item 75's `StepCompletion` carrying stage-discriminated `RefusalOccurrence` (including `writeIndex`/`writeStep`, `ownerIndex`, `emitIndex`/`fieldIndex`, `exprSite`, `at`, `origin`, `nested`, `detail`) and projects each reader's public API from it (§2.7).
8. **No data-only escape hatch for execution-modeling proof readers.** `Abstract`, `Prove.transition`, `prove/implementsEmits.ts`, and `mutantEquivalenceGoals.ts` all consume guarded outcomes and reachability from the symbolic `stepDriver`. `Machine.each` shares emit-vs-write precedence inside the row-step subprogram (§3).
9. **Staged compilation under a raw-call + admitted-call denotation law.** Two-pass code algebra (resolve in diagnostic order, then print in execution order), proved by Theorem 1C covering both raw-call admission boundaries and admitted execution, with six *sufficient* premises for early exit from delayed evaluation (§4.2, §5.4).
10. **Unambiguous three-gate schedule and vertical step 0 probe.** Strict separation between Gate 0 (prerequisites to start step 0, including settled Row 296, item 78 (b), item 75 Round 4, Wave 1 confirming review, and confirming pipeline review), Gate 1 (vertical probe over a named versioned probe corpus + both bundlers + explicit median pass / p95 diagnostic / IQR noise-inconclusive rules), and Gate 2 (full lowering corpus byte-identical + all 36 adversarial matrix cases) (§7).

## 2. The plan, the execution frame, the driver, and the algebra

### 2.1 Sealed phased `StepPlan` and honest construction invariants

A flat `ReadonlyArray<Instruction>` cannot rule out malformed sequences (a `Put` without a `Hold`, a `Hold` reading another write's slot, an emit field read outside its emit scope, or `Check` before `Settle`). Moreover, Round 3's sketch omitted `private constructor()`, left `WriteSlotRef` unlinked from its write producer, and re-split item 75's sealed `CompiledWrite` into parallel fields (R3-M1). Round 4 closes all three by sealing every plan product with a `private constructor()`, `#brand`, and frozen snapshotted internals, and by retaining item 75's sealed `TransitionObligations` and `CompiledWrite` as indivisible references.

```ts
// stepPlan.ts (new): sealed construction boundary; no constructor exported publicly
export class WriteSlotRef {
  readonly #writeSlotBrand = true
  readonly writeIndex: number
  private constructor(writeIndex: number) {
    this.writeIndex = writeIndex
    Object.freeze(this)
  }
}

export class EmitFieldSlotRef {
  readonly #emitFieldSlotBrand = true
  readonly emitIndex: number
  readonly fieldIndex: number
  private constructor(emitIndex: number, fieldIndex: number) {
    this.emitIndex = emitIndex
    this.fieldIndex = fieldIndex
    Object.freeze(this)
  }
}

export class EmitFieldBinding {
  readonly #emitFieldBindingBrand = true
  readonly fieldIndex: number
  readonly name: string
  readonly slot: EmitFieldSlotRef // invariant: slot.emitIndex === parent EmitScopePlan.emitIndex
  readonly node: Node.Node
  private constructor(/* frozen fields */) { /* ... */ Object.freeze(this) }
}

export class EmitScopePlan {
  readonly #emitScopeBrand = true
  readonly emitIndex: number
  readonly tag: string
  readonly when: Option.Option<Node.Node>
  readonly fields: ReadonlyArray<EmitFieldBinding> // producer-owned field slots scoped to this emit
  private constructor(/* frozen snapshotted fields */) { /* ... */ Object.freeze(this) }
}

/**
 * Producer-owned write schedule entry: binds one WriteSlotRef atomically to
 * item 75's sealed CompiledWrite — never splitting target, variant, and plan into parallel fields.
 */
export class ScheduledWrite {
  readonly #scheduledWriteBrand = true
  readonly writeIndex: number
  readonly slot: WriteSlotRef // invariant: slot.writeIndex === writeIndex
  /** Indivisible sealed product from item 75 (`equation`, `variant`, `plan: WritePlan`). */
  readonly write: CompiledWrite<unknown, unknown, unknown, unknown>
  /** Ancestor option and nullable positions derived once from the write's target and Schema. */
  readonly options: OptionPlaces
  readonly parents: ParentPlaces
  /** False for all non-opaque plans (eliminates `DeleteToken` where impossible). */
  readonly canDelete: boolean
  /** Preserves keyed vs unkeyed lowered runtime closure split. */
  readonly keyedFamily: 'keyed' | 'unkeyed'
  private constructor(/* frozen snapshotted fields */) { /* ... */ Object.freeze(this) }
}

export class StepPlan {
  readonly #stepPlanBrand = true
  /** Single sealed admission & owner carrier from item 75 (`root: RootAdmission` at `[]`, `additionalOwners`, `input`, `supplied`). */
  readonly obligations: TransitionObligations<unknown, unknown, unknown>
  readonly guard: {
    readonly node: Node.Node
    readonly triviallyTrue: boolean
  }
  /** Producer-owned writes: Region 3 evaluates each `w.write.value.node` into `w.slot`; Region 4 applies `w` in order. */
  readonly writes: ReadonlyArray<ScheduledWrite>
  readonly emits: ReadonlyArray<EmitScopePlan>
  private constructor(/* frozen snapshotted fields */) { /* ... */ Object.freeze(this) }
}
```

**Note on single representation:**
- **One obligation carrier, not two owner arrays (R3-H1):** `StepPlan` carries `obligations: TransitionObligations` once. Both `TakeState` and `Check` (`Written`) read `plan.obligations.root` (`at: []`) followed by `plan.obligations.additionalOwners` in placement order. No parallel `admission.owners` / `check.owners` arrays exist to drift apart.
- **One write list carrying sealed `CompiledWrite` (R3-M1):** `plan.writes` is a single ordered list of producer-owned `ScheduledWrite`s. Region 3 (`WriteValues`) evaluates `w.write.value.node` into `w.slot` for every `w` in `plan.writes`; Region 4 (`Writes`) runs `WriteOrder` over the exact same `w`, reading `w.slot` and `w.write`. Because `w.slot` is bound to `w.write` inside `ScheduledWrite`'s private constructor, there is no separate evaluation-slot table whose slot 0 could be paired with write 1.
- **Private lowering:** An internal private helper inside `stepPlan.ts` may optionally lower a validated `StepPlan` into a compact execution vector for hot-path concrete dispatch without ever exposing an unchecked instruction-array constructor.

**Eligibility and `Impossible` write scheduling (R3-H1, R3-H2):**
- **Root admission required:** `planStep` accepts only item 75's sealed `ExecutableTransition` (which guarantees `obligations.root: RootAdmission` at `at: []`). Passing a `TransitionPart` (sealed intermediate product lacking root admission) or an unbound `WriteEquation` is a compile-time error. `planLoadable(loadable)` validates that `definition.keeps` contains an owner at `at.length === 0` — rejecting **both** empty `keeps` and child-only `keeps` (e.g., `[{ at: ['child'], check }]`) with `MissingAdmission` before any expression executes.
- **Exact `WritePlanKind.Impossible` dispatch matching item 75 (R3-H2):** `planStep` never classifies an impossible write independently and never schedules all `Impossible` cases at one common stage. Instead, `stepDriver` interprets item 75's sealed `w.write.variant` and `w.write.plan.kind` exhaustively at their assigned `WriteOrder` stages:

| Item 75 write state | Where handled | Outcome |
| --- | --- | --- |
| Statically invalid definition (`writeTargetsProblem`, raw `Set` destination, lift through `Option`) | Definition construction (`Transition.make` / `assemble` / `lift`) | Rejected before any `CompiledWrite` or `StepPlan` exists |
| `variant: Ok(VariantWrite)` failing on held pre-step state | Runtime `WriteOrder[0] = 'Variant'` | `Why.Unwritable({ target, detail })` at `writeStep: 'Variant'` |
| `plan.kind: Impossible({ _tag: 'UnwritableVariant', detail })` (or `variant: Err(detail)`) | Runtime `WriteOrder[0] = 'Variant'` | `Why.Unwritable({ target, detail })` at `writeStep: 'Variant'` (earlier `Guard` or `Evaluation` refusals still win) |
| `plan.kind: Impossible({ _tag: 'UnsupportedDestination', detail })` | Build time (`Compile` / `encodeLoadable`) for profile-unsupported writes, OR runtime `WriteOrder[3] = 'Hold'` | Build-time `LowerUnsupportedError` / bundle refusal, OR runtime `Why.Unwritable({ target, detail })` at `writeStep: 'Hold'` — so `InsideOption` (`WriteOrder[1]`) and `MissingParent` (`WriteOrder[2]`) win before `Hold` is reached! |

**Honest boundary of static vs builder vs runtime guarantees (R3-M1):**
- *Enforced statically by TypeScript:* `new StepPlan()`, `new ScheduledWrite()`, `new EmitScopePlan()`, `new WriteSlotRef()`, `new EmitFieldSlotRef()`, subclassing, literal construction, outer object spreads (`{ ...plan }`, `{ ...scheduledWrite, write: otherWrite }`), cross-kind slot substitution (`EmitFieldSlotRef` for `WriteSlotRef`), passing `TransitionPart` to `planStep`, and passing raw values where checked/admitted carriers are due.
- *Enforced by the private builder (`stepPlan.ts`) and sealed ownership:* 1-to-1 binding between each `ScheduledWrite.slot` (`slot.writeIndex === writeIndex`) and its `CompiledWrite`; strict scope membership of `EmitFieldBinding.slot` (`slot.emitIndex === emit.emitIndex`); deep snapshotting and `Object.freeze` of internal arrays at plan construction so caller aliases cannot mutate targets or owners post-construction.
- *Enforced at runtime, by censuses, and by negative/differential tests:* runtime `#brand` authenticity checks at trusting boundaries against hostile JavaScript or generic spreads (`<T>(x: T) => ({ ...x })`, `Object.assign`), zero-cast census on `stepDriver.ts`, compile-time `@ts-expect-error` tests (`test/step-plan-types.test.ts` isolating the `#brand` with full public fields present so getter loss cannot mask brand removal), and the adversarial matrix (§7.5).

### 2.2 Single ownership with item 75 (and row 298) and complete admission

Item 76 never re-derives what item 75 and row 296 own. Each operation has exactly one authoritative owner:

| Operation | Single owner | How item 76 consumes it |
| --- | --- | --- |
| `RootAdmission<State>` (`at: []`), root-only `Machine.check`, closed `TransitionObligations` across executable transitions & sealed `TransitionPart`s | Item 75 / row 298 (`transitionAlgebra.ts`) | `planStep` takes sealed `ExecutableTransition`; `planLoadable` requires `at: []` in `keeps` (`MissingAdmission` on empty or child-only); both `TakeState` and `Written` read `plan.obligations` |
| Bind a write equation to a destination (`CompiledWrite` carrying `variant` and `WritePlan`: `Store \| Hold \| Impossible(UnwritableVariant \| UnsupportedDestination)`) | Item 75's `bindWrite` / `bindLoadedWrite` | `ScheduledWrite` retains sealed `CompiledWrite` atomically and dispatches `WritePlanKind` at its assigned `WriteOrder` stage |
| Absence storage decision (`nullStores`, `nullStorageDisposition`: `'declared' \| 'deferred' \| 'refused'`, `shownAsForm`) & residual Schema obligation analysis (`SomeOnly`, enclosing filters) | Item 75's `absenceTable.ts` & Schema proof analysis | `Hold` calls `nullStores`/`nullStorageDisposition`; symbolic algebras discharge residual field & enclosing obligations on every reachable stored candidate or return `Unknown` (never treating `'declared'` as fit) |
| Stage order & exact derived metadata (`StepOrder`, `WriteOrder`, `CheckingStages`, `BeforeState`) | Item 75's `writeStepOrder.ts` | `planStep` is the sole step-execution walker of `StepOrder` and `WriteOrder` |
| Checked-state phantom & per-contract runtime marks (`Checked<S>`, `stateChecked.ts`) | Item 75 | `TakeState` and `Check` return contract-scoped `Checked` states |
| Authoritative `StepCompletion`, `RefusalOccurrence`, `WhyFieldsFor<R>` projections, and claim classifiers (`TransitionKeepsSchema`, `MigrationNeverRefuses`, `AbstractCheckClaim`) | Item 75 (`refusalOccurrence.ts`, `refusalShape.ts`) | `stepDriver` produces item 75's `StepCompletion` & `RefusalOccurrence`; proof readers classify outcomes via item 75's claim classifiers |
| Recursive logical read plan (`DeepReadPlan`), logical domain, destination-only storage build, `sameStored` vs logical `same`, union-ambiguity exclusion | Row 296 (`heldRead.ts`, `writeHolds.ts`, `storedSame.ts`, `nodeText.ts`) | Term evaluation reads logical values; `Hold` rebuilds destination storage; `sameStored` compares stored outputs across readers (§2.6) |
| Scheduling instructions, phase-indexed frame evolution, gate record-then-narrow, emit scope split/join, refusal settlement, mutation change/notice protocol | **Item 76 (`stepPlan.ts`, `stepDriver.ts`)** | Every step executor and execution-modeling proof reader runs through `stepDriver` |

**Loaded plans without a live state Schema.** A loaded transition has `liveSchema: Option.none()` (`interpreterLoad.ts:355-371`). `planLoadable(loadable)` validates an `at: []` root owner in `keeps` (`MissingAdmission` on empty or child-only `keeps`), constructs sealed `TransitionObligations` and sealed `CompiledWrite`s via item 75's `bindLoadedWrite` (from `Artifact.decodeLoadable`'s receiver-verified records for untrusted bundles, or trusted build-time records from `Artifact.encodeLoadable`), and builds the same `StepPlan`. **Portable-plan equivalence law (item 74):** for every transition `t` in the loadable profile, `planLoadable(Artifact.encodeLoadable(t))` yields the same obligations, `CompiledWrite` decisions, structural places, and execution outcomes as `planStep(t)`.

**Machine admission vs arm obligations.** Preserving item 75 §1.3: `Machine.check(m, s)` checks `m.stateSchema` at `at: []` (root-only); `Machine.dispatch` / `update` runs the selected arm's `StepPlan` (whose `obligations` carry the machine root plus any arm-local owners). A machine-admitted state may still be declined with `Why.State` by a stricter arm.

**Complete five-part admission (`Admit`).** `taken` (`loweredWritten.ts:206-220`) snapshots a value and refuses unreadable/accessor inputs, but does not run `decoded` or recorded refinements (`admits`). `Admit` is one atomic gate guaranteeing all five properties for both `Input` and `Supplied`, on trusted and received definitions alike:
1. **Read-once snapshot:** snapshots the caller's value once before any predicate or expression executes (`whole` copy in reference; `copyGuideOf(check)` + `host.taken` in plain/loaded; `taken` in compiled), refusing getters, proxies, and non-data unrun.
2. **Stage and place preservation:** copy/unreadable failures produce `Unreadable({ stage, at, kind })` or `Unavailable({ stage, at })` with exact `stage: 'Input' | 'Supplied'` and `at`.
3. **Decoded representation check:** verifies decoded form (`decoded(guide, snapshot)` in plain/compiled/loaded; whole check in reference), refusing non-decoded values as `Why.Input` / `Why.Supplied`.
4. **All recorded admission predicates:** evaluates `admits(check, snapshot)` (scalar, structural, integer, and recorded refinement predicates), refusing failures as `Why.Input` / `Why.Supplied`.
5. **Snapshot binding:** binds the verified `Admitted` snapshot into `frame.env` so no later instruction reads the caller's original argument again.

### 2.3 Explicit symbolic execution frame, driver control, and the mutation-change protocol

The driver threads an explicit execution frame (`Frame`) and an append-only store of guarded terminal outcomes (`Terminals`). Concrete algebras erase symbolic fields (`path`) to zero-cost `undefined`; staged code algebras track generated bindings and control points.

**What a `Frame` represents semantically** (populated progressively by region as formalized in §5.1):

| Component | When populated | Meaning | Who reads / updates it |
| --- | --- | --- | --- |
| `raw` | Region 0 (`init`) | Immutable raw call arguments `{ givenState, rawInput, rawSupplied }` | Consumed by `Admit` (`Input`, `Supplied`), `TakeState`, and `Check` (`givenState` for row 291 B no-op identity) |
| `env` | Region 1 (`Admit`, `TakeState`) | Progressively populated `{ input?, supplied?, before? }`: `AdmittedInput`, `AdmittedSupplied`, immutable pre-step `before: CheckedState` | Read by `Guard`, `Evaluate`, `Emit`, `Variant` (`before`), and `Check` (`before`) |
| `working` | End of `TakeState` | Current working stored state (`WorkingState`), initially `before` | Read by `InsideOption`, `MissingParent`, `Hold`, `Mutate`, `Check`; **updated by every `Mutate`** so later parent checks observe prior writes (`abstract/afterWrites.ts:215-233`) |
| `slots` | Region 3 | Live `WriteSlotRef → ValueOrPending` map, plus local `EmitFieldSlotRef` bindings strictly scoped inside an active `EmitScopePlan` | Written by `evaluateWrite` and `evalEmitField`; read by `Variant`, `Hold`, `emitRecord`; emit field slots dropped on scope exit |
| `pending` | Region 3 | Ordered pending evaluation refusals, each carrying item 75's `RefusalOccurrence` (with exact write/emit/field site and nested child `Refused` provenance) | Appended by `evaluateWrite` and `Emit` (condition and enabled fields); settled by `Settle` |
| `emitted` | Region 3 (`EmitValues`) | Ordered emitted records (guarded by each emit's enabled path condition in symbolic algebras) | Appended by `emitRecord` inside `EmitScopePlan`; preserved in emit order across `joinEmitScope` |
| `changed` | Region 4 (`Mutate`) | Ordered changed write targets (`ReadonlyArray<Target>`, conditioned on `ChangeDecision` in symbolic algebras) | Appended by `Mutate` when `ChangeDecision` holds |
| `notices` | Region 4 (`Mutate`) | Pending write observations `{ write, before, after }` (conditioned on `ChangeDecision`), **never published eagerly** | Appended by `Mutate` when `ChangeDecision` holds; released to `onWrite` **only after `Check` succeeds** |
| `path` | All regions | Reader's reachability / path condition (`unit` for concrete; interval/facts state for Abstract; immutable constraint list/formula for Z3) | Narrowed by gates and emit scopes; disjoined by `joinEmitScope`; **frozen into each recorded terminal at the gate that produced it** |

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

   Every gating instruction (`Admit`, `TakeState`, `Guard`, `Settle`, `Variant`, `InsideOption`, `MissingParent`, `Hold`, `Mutate`, `Check`) takes `(instruction, frame)` and returns `GateResult<Frame, Terminal>`. The driver records `gate.refused` into append-only `terminals` (each carrying item 75's `RefusalOccurrence` frozen under `frame.path` *before* narrowing), stops if `Option.isNone(gate.continuing)`, and otherwise advances `frame := gate.continuing.value`. No later narrowing on `continuing` can ever erase or constrain an earlier recorded refusal (`#922` impossible by construction).

2. **Collect (`evaluateWrite`):**
   Evaluates `w.write.value.node` against `frame.env` (never `working`), binds `w.slot` in `frame.slots`, and records any `Refusal` in `frame.pending` with item 75's `RefusalOccurrence` (`stage: 'WriteValues'`, `writeIndex`, `exprSite: 'WriteValue'`, preserving `nested` child `Refused` provenance when `isRefused(refusal.cause)`).

3. **Scoped Emit Program and Explicit Join (`EmitScopePlan`):**

   ```ts
   export interface EmitBranch<Frame> {
     /** Executions where `when === true` (or `when` is `None`); runs field evaluations and pushes record. */
     readonly enabled: Option.Option<Frame>
     /** Executions where `when` succeeded with a non-`true` value (`false`, `null`, etc.); skips fields. */
     readonly skipped: Option.Option<Frame>
     /** Executions where `when` refused; refusal appended to `pending` at `(EmitValues, emitIndex, 'EmitWhen')`; skips fields. */
     readonly conditionRefused: Option.Option<Frame>
   }
   ```

   - **Step A (`openEmitScope(emit, frame) => EmitBranch<Frame>`):** Evaluates `emit.when` (if `Some`) against `frame.env`, partitioning executions into `enabled`, `skipped`, and `conditionRefused`. On `skipped` and `conditionRefused`, **no field of `emit` is ever evaluated** and no record is pushed (`#924` prevented by construction).
   - **Step B (Scoped field body, run ONLY if `Option.isSome(branch.enabled)`):** For each `field` in `emit.fields` in order, `evalEmitField(emit, field, enabledFrame)` evaluates `field.node` against `enabledFrame.env`, binds local `field.slot`, and appends any refusal to `enabledFrame.pending` at `(EmitValues, emitIndex, fieldIndex, 'EmitField')`. Then `emitRecord(emit, enabledFrame)` appends `{ _tag: emit.tag, ...fields }` to `enabledFrame.emitted` (guarded by `emit.when === true` in symbolic algebras) and drops all `EmitFieldSlotRef`s of this emit.
   - **Step C (`joinEmitScope(emit, { enabledAfter, skipped, conditionRefused }) => Frame`):** Rejoins all surviving branches: O(1) pass-through in concrete algebras; disjoins surviving path conditions (`path_enabled ∨ path_skipped ∨ path_refused`) in symbolic algebras without leaking branch-local assumptions (`x !== 0`), keeping `pending` and ordered `emitted` branch-conditioned.

4. **Refusing Mutation (`Mutate`) and the Explicit Change/Identity Protocol (resolves R3-H3):**
   Round 3 proposed recursive `sameStored(working, working')` as `Mutate`'s change predicate. Codex R3-H3 proved this conflicts with three existing invariants: (A) fresh structurally equal records/lists already count as changed in both `transitionStep.ts:261` and `compileLower.ts:281`; (B) recursive `sameStored` traverses `Keyed.toArray()` in O(n), breaking O(log n) keyed patches (`storedSame.ts:31-37`); (C) byte-identical `n = put(s, target, written); if (n !== s)` requires reference identity on `put`'s return value.

   **Explicit four-part decision on stored equality vs mutation change (R3-H3):**
   1. **Cross-reader stored value agreement:** Governed by **`sameStored`** (Row 296 F, rule 32) — compares final states, emitted records, observed write payloads, commutativity, and kept views across readers.
   2. **Whether a mutation counts as a change (`ChangeDecision` at `Mutate`):** Governed by **reference identity (`!Object.is(working, working')`)**, preserving `pathStore.ts:193` (`setAt`), `transitionStep.ts:261` (`!same(nextState, written.success)` where `platform.ts:20` sets `same = Object.is`), `loweredStep.ts:61-80` (`put`), and `compileLower.ts:280-284` (`n !== s`), paired with one shared **`Hold` + `Mutate` reference-preservation contract** across reference, plain, and compiled runtimes:
      - *Scalars (including `-0` vs `0` and `NaN`):* compared by `Object.is(held, stored)` (`Object.is(-0, 0) === false` → change detected; `Object.is(NaN, NaN) === true` → no change).
      - *Preserved absence (`nullStores === 'keep'`):* both reference and lowered `Hold` return `previous` by reference (zero allocation → `Object.is` true → unchanged).
      - *`null` or `DeleteToken` on an absent key:* both `putAt` and lowered `put` return `working` by reference → unchanged.
      - *Held sets (`makeSetHold`):* returns existing `Set` by reference when stored members match → unchanged.
      - *Keyed lists (`Keyed`):* O(log n) structural sharing returns existing `Keyed` reference on no-op and a distinct `Keyed` reference on modification (never running O(n) `sameStored(x.toArray(), y.toArray())`).
      - *Freshly constructed records/lists (`rec.make`, `arr.append`, etc.):* both reference and lowered allocate a fresh stored object (`!Object.is`), so both report a change consistently — zero behavioral break, zero O(n) regression, 100% compatible with byte-identical `n !== s`!
   3. **Whether final state identity may be reused (`noop`, row 291 B):** `Check` (`Written`) returns `given` (`Object.is(result.state, given)`) iff every write returned `working` unchanged (`Object.is(working, before)`) AND `standsAsGiven(given)` holds (`writtenStage.ts:106`, `loweredWritten.ts:76-79`).
   4. **Whether a `changed` target (`writes`) or `onWrite` notice is owed:** Owed for write `i` iff write `i`'s `Mutate` had `ChangeDecision = !Object.is(working, working')` (and for `onWrite`, released only after `Check` succeeds).

   All four `Mutate` outcomes in `GateResult<Frame, Terminal>`:

   | Case | Condition | Outcome in `GateResult` |
   | --- | --- | --- |
   | **Root deletion refusal** | `stored` is `DeleteToken` (`Absent`, only reachable when `w.canDelete === true`) and `target.length === 0` | **Refuses** `Why.Unwritable({ target: [], detail: 'cannot be deleted: write the whole value' })` at `writeStep: 'Mutate'`. |
   | **Held-collection / path-store refusal** | `setAt` / keyed rewrite propagates a `Refusal` (e.g., `duplicate-key`, `keyedList.ts:293-301`) | **Refuses** `Why.Evaluation({ refusal })` at `writeStep: 'Mutate'`, `exprSite: 'Mutate'`. |
   | **Unchanged write (`ChangeDecision = false`)** | `null` or `DeleteToken` onto an already-absent key, OR `Object.is(working, working')` holds under the `Hold` reference-preservation contract | **Continues** with `working` unchanged; appends **nothing** to `frame.changed` or `frame.notices`. |
   | **Changed write (`ChangeDecision = true`)** | `removeAt` deletes a present key, OR `setAt`/`put` returns `working'` with `!Object.is(working, working')` | **Continues** with `working := working'`; appends `target` to `frame.changed` and `{ write, before: working, after: working' }` to deferred `frame.notices`. |

   For symbolic algebras, `ChangeDecision` is a path-conditioned symbolic predicate (never a host boolean), and `working'` updates the symbolic state map (`afterWrites` / `parentValueAt`) so every subsequent write's `InsideOption`, `MissingParent`, `Hold`, `Mutate`, and final `Check` read the post-write working state.

**`Settle` and `Check` (`Written`):**
- `Settle` gates on `frame.pending`, terminating with the **first** refusal in `StepOrder` (`WriteValues` `0..n-1`, then `EmitValues` `0..m-1`, condition before fields), preserving `nested` child `Refused` provenance.
- `Check` (`Written`) gates on `plan.obligations` (`root` at `[]`, then `additionalOwners`) against `(frame.env.before, frame.working, plan.writes, frame.raw.givenState)`, returning `givenState` on no-op identity (`Object.is(working, before) && standsAsGiven(givenState)`), and releasing `frame.notices` to `onWrite` only on `Done`.

### 2.4 `StepAlgebra` with nominal carrier separation

Carrier tokens are nominally separated via private-branded carrier interfaces in `stepAlgebra.ts` (zero-cost at runtime; verified by negative compile-time tests and the driver's zero-cast census):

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

  // Region 1: Admission (single `plan.obligations` carrier)
  readonly admit: (
    stage: 'Input' | 'Supplied',
    obligations: StepPlan['obligations'],
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>
  readonly takeState: (
    obligations: StepPlan['obligations'],
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>

  // Region 2: Guard
  readonly guard: (
    guard: StepPlan['guard'],
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>

  // Region 3: Evaluation, Scoped Emits & Settle
  readonly evaluateWrite: (
    write: ScheduledWrite,
    frame: C['frame'],
  ) => C['frame']
  readonly openEmitScope: (
    emit: EmitScopePlan,
    frame: C['frame'],
  ) => EmitBranch<C['frame']>
  readonly evalEmitField: (
    emit: EmitScopePlan,
    field: EmitFieldBinding,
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

  // Region 4: Ordered Writes (sealed `ScheduledWrite` -> `CompiledWrite`) & Final Check
  readonly variant: (
    write: ScheduledWrite,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>
  readonly insideOption: (
    write: ScheduledWrite,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>
  readonly missingParent: (
    write: ScheduledWrite,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>
  readonly hold: (
    write: ScheduledWrite,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>
  readonly mutate: (
    write: ScheduledWrite,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>
  readonly check: (
    obligations: StepPlan['obligations'],
    writes: ReadonlyArray<ScheduledWrite>,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>

  // Finalization (returns item 75's `StepCompletion` for concrete/plain algebras)
  readonly complete: (
    surviving: Option.Option<C['frame']>,
    terminals: C['terminals'],
  ) => C['completion']
}
```

Terms remain per reader (row 297 C): `guard`, `evaluateWrite`, `openEmitScope`, and `evalEmitField` delegate expression evaluation to the reader's own term evaluator. Structural write checks (`variant`, `insideOption`, `missingParent`) live in one Effect-free leaf module reading `ScheduledWrite` (`w.write.variant`, `w.options`, `w.parents`): reference and plain call it directly, code prints calls to it, and symbolic algebras encode its data.

### 2.5 Observations per instruction

| Instruction | Continues on | Other blocks refuse / branch as |
| --- | --- | --- |
| `Admit` (`Input` / `Supplied`) | snapshot passes `taken`, `decoded`, and `admits` | `Input` / `Supplied`, `Unreadable({ stage, at, kind })`, `Unavailable({ stage, at })` |
| `TakeState` | copy passes `obligations.root` (`at: []`) then `additionalOwners` (`Checked`) | `State({ at })`, `Unreadable({ stage: 'State', at, kind })`, `Unavailable({ stage: 'State', at })`; **never `Invalid`** |
| `Guard` | strictly `true` | `Guard({ answer: false \| null })` for false/null/undefined; `GuardRefused({ refusal })` for refusal or non-boolean |
| `Emit` (`openEmitScope`) | `when === true` enters `enabled` (runs fields, pushes record) | non-refusing `when !== true` enters `skipped` (fields skipped); refusing `when` enters `conditionRefused` (collected at `exprSite: 'EmitWhen'`, fields skipped) |
| `Settle` | `pending` is empty | first pending refusal in `StepOrder`: child's own `Refused` (preserving `nested` occurrence) or `Evaluation({ refusal })` |
| `Variant` (`WriteOrder[0]`) | `w.write.variant` passes on `frame.env.before` AND `w.write.plan.kind` is not `Impossible(UnwritableVariant)` | `Unwritable({ target, detail })` at `writeStep: 'Variant'` (handles both runtime variant mismatch and `Impossible(UnwritableVariant)`) |
| `InsideOption` (`WriteOrder[1]`) | no ancestor of `target` in `frame.working` is an `Option` | `Unwritable({ target, detail })` at `writeStep: 'InsideOption'` |
| `MissingParent` (`WriteOrder[2]`) | every ancestor of `target` in `frame.working` is present and non-null | `Unwritable({ target, detail })` at `writeStep: 'MissingParent'` (wins before `Hold`, including before `Impossible(UnsupportedDestination)`) |
| `Hold` (`WriteOrder[3]`) | `DeleteToken` (when `canDelete`) passes through; `Store` passes through; `Hold(plan)` reconstructs destination storage via `absenceTable.nullStores` (preserving `previous` ref on `'keep'` / matching set) | `Unwritable({ target, detail })` at `writeStep: 'Hold'` for reached `Impossible(UnsupportedDestination)`; `Invalid({ origin: Write({ target }), at })` for `null` where `nullStorageDisposition` is `'refused'`; `Evaluation({ refusal })` for other hold refusals (e.g., `duplicate-key`, unportable text) |
| `Mutate` (`WriteOrder[4]`) | (a) unchanged (`null`/`DeleteToken` on absent key, or `Object.is(working, working')` → `ChangeDecision = false`), OR (b) changed (`!Object.is(working, working')` → `working'`, `ChangeDecision = true`, appends `changed` & deferred `notices`) | `Unwritable({ target: [], detail })` at `writeStep: 'Mutate'` on root deletion (`DeleteToken` at `[]`); `Evaluation({ refusal })` at `writeStep: 'Mutate'`, `exprSite: 'Mutate'` on held-collection/path-store refusal (`setAt` propagating `duplicate-key`, etc.) |
| `Check` (`Written`) | `working` passes `obligations.root` + `additionalOwners` (returning `givenState` iff `Object.is(working, before) && standsAsGiven(givenState)`); releases `notices` on `Done` | `Invalid({ origin, at })`, `Unreadable({ stage: 'Written', at, kind })`, `Unavailable({ stage: 'Written', at })`; discards `notices` |

*Hold outcome* remains one instruction with explicit outcome classes (stored/delete, unsupported destination, invalid absence, other evaluation refusal); splitting it would invent an order the operation does not have.

### 2.6 The Row 296 boundary and Item 75's absence-proof separation

Row 296 (`metakit-equality-congruence-DESIGN.md`, `#904`) and Item 75 §2.1 establish five non-negotiable boundaries across a step:

1. **Admission operates on stored values (`Admit`, `TakeState`, `Check`).** `TakeState` validates the stored state against `obligations.root` (`at: []`) and `additionalOwners`. Under row 296 decision 2 (`EQUALITY:50`), an untagged union whose two members read a value differently can still pass `TakeState`: admission certifies a valid stored state, *not* whole-value logical readability.
2. **Term evaluation produces recursive logical values (`Guard`, `Evaluate`, `Emit`).** Every path read from `frame.env` crosses row 296's recursive `DeepReadPlan` (`heldRead.ts`), producing a `LogicalValue` (canonical list for sets, `value | null` for `Option`, every declared struct field present with `null` for absence, well-formed text, lazy `Keyed` view allowed for speed). `rec.make`, `arr.append`, and patch folds build logical values with no `FieldHoldKey` metadata. Reading an ambiguous union whole refuses at evaluation time (`GuardRefused` or `Evaluation`).
3. **Destination storage is reconstructed solely at `Hold` + `Mutate`.** `Hold` takes `(w.write.plan, LogicalValue | DeleteToken, currentStoredAtTarget, frame.working)` and rebuilds destination storage to every depth (`Set`, `Option`, field absence via `absenceTable.nullStores`, `Keyed` tables with `duplicate-key` checking, `Keyed` downgraded to plain array for unkeyed lists), honoring §2.3's reference-preservation contract.
4. **Absence storage disposition vs proof of admission (Item 75 §2.1 & R3-H3):** `absenceTable.nullStorageDisposition(absence)` returns `'declared' | 'deferred' | 'refused'` — **never `'fits'`**. A `'declared'` absence (`Option.none()`, `null`, omitted key, `undefined`) decides only what stored candidate `nullStores(absence, held)` produces; it does **not** prove the candidate passes `Check` (e.g., `SomeOnly = Schema.Option(Schema.Finite).check(Option.isSome)`, nullable filters, or enclosing struct/carried-owner filters). Symbolic and proof algebras MUST discharge all residual field-level (`takesExactly`, wrapper checks) and enclosing/carried-owner obligations on every reachable candidate (both fresh and preserved `'keep'` candidates), answering `Unknown` whenever a residual obligation cannot be represented.
5. **Mutation identity (`!Object.is`) vs cross-reader stored agreement (`sameStored`) vs proof coverage (`covers`):**
   - `Mutate` decides `ChangeDecision` by `!Object.is(working, working')` under §2.3's `Hold` reference-preservation contract (never logical `same`, never O(n) whole-state `sameStored`).
   - Differential agreement of final stored states, emitted records, and observed write payloads uses `sameStored` (Row 296 F).
   - `covers` and proof readers exclude ambiguous union values via row 296's shared union-ambiguity function and NEVER infer whole-value readability from `TakeState`.

### 2.7 Consuming Item 75's authoritative `StepCompletion`, `RefusalOccurrence`, and projections

Item 75 owns `StepCompletion`, `RefusalOccurrence`, `WhyFieldsFor<R>` projections, and the claim classifiers (`TransitionKeepsSchema`, `MigrationNeverRefuses`, `AbstractCheckClaim`) independently of Item 76 (CONSTRUCTION §4.3, lines 604–624). Item 76 **consumes them directly** — zero parallel occurrence or completion definition exists in `stepDriver.ts`.

To prevent invalid cross-stage field combinations (aligned with Item 75 R3-H3 and R3-L3), Item 75's authoritative `RefusalOccurrence` uses a stage-discriminated occurrence site carrying the exact positions Item 76 records:
- `reason: WhyTag`, `stage: StepStage`, `at: ReadonlyArray<PlainSegment>`, `origin: PlainOrigin | undefined`, `nested: RefusalOccurrence | undefined` (nested child provenance, e.g., `Machine.each` child `Invalid`), `detail: OccurrenceDetail`;
- stage-specific site fields: `ownerIndex` (on `State` | `Written`), `writeIndex` & `exprSite: 'WriteValue'` (on `WriteValues`), `emitIndex`, `fieldIndex?`, & `exprSite: 'EmitWhen' | 'EmitField'` (on `EmitValues`), `exprSite: 'Guard'` (on `Guard`), and `writeIndex`, `writeStep: WriteStep`, & `exprSite?: 'Hold' | 'Mutate'` (on `Writes`).

Successful steps allocate **no** `RefusalOccurrence`. `notices` are released to `onWrite` only on `Done` after `Check` passes.

**Reader observation projections and required differential comparisons:**

| Observation | Reference public API | Compiled public API | Loaded public API | Required differential comparison (item 74 & `small-agreement`) |
| --- | --- | --- | --- | --- |
| **Step success (`state`, `emitted`)** | `Result.succeed({ state, emitted })` | `{ ok: true, state, emitted, writes }` | `Result.succeed({ state, emitted })` | `sameStored` under explicit Effect-Option ↔ plain-Option representation correspondence |
| **No-op identity** | `Object.is(res.state, given)` | `Object.is(res.state, given)` | `Object.is(res.state, given)` | Exact boolean agreement on `Object.is(result.state, given)` (row 291 B) |
| **Changed targets** | Item 75 `StepCompletion.changed` | `res.writes` | Item 75 `StepCompletion.changed` | Exact ordered target list agreement under `!Object.is(working, working')` + `Hold` reference-preservation contract (incl. fresh equal records/lists, signed zero, omission, repeated writes) |
| **Observed writes (`notices`)** | `onWrite(write, before, after)` on `Done` only | Checked via instrumented internal algebra / `stepObserved` | `onWrite` on `Done` only | Ordered `(writeIndex, before, after)` payloads compared via `sameStored`; verified empty on every refusal |
| **Internal refusal** | Item 75 `RefusalOccurrence` | Instrumented internal / staged trace | Item 75 `RefusalOccurrence` | Exact `RefusalOccurrence` equality (stage, owner/write/writeStep/emit/field site, `nested` provenance) |
| **Public refusal** | `Result.fail(Refused({ why }))` | `{ ok: false, why }` | `Result.fail(Refused({ why }))` | Exact `ProjectWhy` projection equality (reason, stage, origin, stored place) |
| **Proof answer** | — | — | — | Item 75 claim classifier applied to `RefusalOccurrence` + post-state domain/postcondition check |

Upgrading `test/small-agreement.test.ts:117-145` (which currently normalizes away origin, changed targets, identity, and notices) to compare this table is part of Gate 2 (§7.2).

### 2.8 Four forms weighed, and standalone stages / dispatch

**Forms weighed:**
- *Value-domain skeleton with `Go`/`Stop` (Round 1 draft):* could not express scoped emits, collected refusals, refusing mutation, or nominal carriers; relied on unenforceable TypeScript parametricity. Superseded.
- *Continuations:* measured 12×–19× slower in Appendix A1; unnecessary for Z3. Rejected.
- *Throwing on refusal:* `Machine.affordances` and `Transition.can` probe every arm, so refusal is a hot path. Rejected.
- *Sealed phased `StepPlan` + frame-threading `stepDriver` + `StepAlgebra` (chosen):* control and reachability invariants live once in `stepDriver`; stage sequencing lives once in `planStep`; each reader supplies only per-instruction semantics.

**A stage asked alone.** `Transition.check`, `Machine.check`, and compiled `check` run `takeState` alone over their respective algebras — not a prefix of the plan (which would run `Input` and `Supplied` first). `Transition.can` runs `guard` alone over the partial algebra without reading a Schema (`can.ts:42-67`).

**Dispatch stays outside the plan.** Reference and compiled doors already share `dispatched` (`machineRun.ts:90`, `loweredStep.ts:254`). Adding a `Dispatch` stage to `StepOrder` would touch `historyWire.ts`, `hostBatch.ts`, and SQL for no gain.

### 2.9 Row 298 pre-code adversarial checks

Per [row 298](./metakit/decisions/298.md), this design explicitly answers all four mandatory pre-code adversarial checks:

1. **Forgery and JS hostility:**
   - *Caller values (`state`, `input`, `supplied`):* TypeScript `Checked<S>` is ergonomics only (never trusted at runtime). `Admit` runs complete 5-part read-once admission (`taken` + `decoded` + `admits`) before any expression executes, refusing getters, proxies, changing descriptors, and non-plain objects unrun. `TakeState` copies and validates `obligations.root` (`at: []`) + `additionalOwners` via contract-specific weak marks (`stateChecked.ts`), never sharing marks between reference and lowered contracts.
   - *Plan & write products (`StepPlan`, `ScheduledWrite`, `EmitScopePlan`, `WriteSlotRef`, `EmitFieldSlotRef`):* All carry `private constructor()`, ECMAScript `#brand`, and deep-snapshotted `Object.freeze` internals so caller aliases cannot mutate targets or owners post-construction, and trusting entry points check `#brand` authenticity against hostile JS / generic spreads.
2. **Transform composition:**
   - `StepPlan` is built **only** from sealed `ExecutableTransition` (or root-verified `Loadable`), never from unplaced `TransitionPart`, and consumes item 75's single closed `TransitionObligations` carrier (preserving loaded-only, lifted, `each`, `insideState`, and `withStateSchema` obligations without ad-hoc `{ ...def }` reassembly). Machine root admission (`Machine.check`) stays cleanly separated from selected-arm obligations at dispatch.
3. **Seam duplication (zero new *own copy* cells):**
   - Introduces zero new *own copy* cells. Eliminates all `#906` step-stage copies across compiled, loaded, `Machine.each` (including emit-vs-write precedence), Abstract, Z3, `prove/implementsEmits.ts`, and `mutantEquivalenceGoals.ts`, plus `#887`'s absence decision in `loweredHold.ts`. SQL retains its existing Row 295 F set-based *tested* standing with an explicit stage correspondence law and deletes its direct `variantChecks` call.
4. **Wire surface and zero executable metadata:**
   - Adds no new wire format and carries zero executable hold/transform plans on wire or term payloads (Row 296 D, Row 298). `Loadable` carries pure data claims (`bundle`, `accepts`, `keeps` with mandatory `at: []` root owner, `PortableAbsence`, `WriteRequirement`) verified against receiver Schemas by `Artifact.decodeLoadable` before `planLoadable` builds a `StepPlan`.

## 3. Each reader as an instance — consumer classes and removal of the data-only escape hatch

Consumers are partitioned into four explicit classes by the claim they make:

1. **Step executors** (Reference, Compiled, Loaded, `Machine.each` row patch): MUST execute via `stepDriver` (or, for Compiled, its staged specialization proven by Theorem 1C).
   - **`Machine.each` row patch (`machineEachFold.ts`, `compileRows.ts`, `loweredRows.ts`, `loweredWritten.ts`):** Runs a shared row-step subprogram through `stepDriver` (evaluating row RHSs, scoped row emits, `Settle`, and row writes in `WriteOrder` with `emitsBeforeWrites` settled by `stepDriver` itself) — or a verified specialization derived from that subprogram that preserves the O(log n) keyed patch (`keyed-step-time` gate).
2. **Execution-modeling proof readers** (`Abstract`, `Prove.transition`, `prove/implementsEmits.ts`, `mutantEquivalenceGoals.ts`): **NO data-only escape hatch.** Reading plan data and re-encoding stage control locally would allow a reader to conjoin parent checks across earlier writes, reintroducing `#922` while passing an import check. Therefore:
   - `Abstract` runs `stepDriver` over the interval-and-facts algebra and classifies resulting `Terminals` + surviving `Frame` via item 75's `AbstractCheckClaim`, discharging residual field/enclosing obligations on `'declared'`/`'deferred'` absences.
   - `Prove.transition` runs `stepDriver` over the solver algebra, receiving self-contained guarded `Terminals` at each gate (replacing hand-coded `earlyStages` in `prove/transition.ts:887-914`) and the surviving post-write `Frame` for `Check` and `ensures`.
   - `prove/implementsEmits.ts` runs `stepDriver` over the solver algebra and consumes the driver's **successful-step reachability condition** and each emit's **scoped enabled condition + emitted record terms** directly (deleting `buildStepGiven` at `prove/implementsEmits.ts:139-181`).
   - `mutantEquivalenceGoals.ts` runs `stepDriver` over the solver algebra and consumes the driver's **guarded per-write safety and post-state obligations** directly (deleting `writeSafetyGoals`'s hand-coded loop at `mutantEquivalenceGoals.ts:176-270`).
   - *Rule for any future exception:* an execution-modeling proof reader may bypass `stepDriver` only via a dedicated decision row supplying a formal equivalence proof against `stepDriver` *and* a differential conformance law in item 74.
3. **Set-based database target (SQL, Drizzle):** Retains its set-based `UPDATE` semantics (`State` stage empty, row 291 A; *tested* standing, row 295 F), consumes `ScheduledWrite`'s sealed `CompiledWrite` structural checks and `Absence` data (deleting its direct `variantChecks` call at `sqlStatements.ts:342`), declines unlowerable `'declared'`/`'deferred'` checks by name, and maintains an explicit documented correspondence to `StepOrder`/`WriteOrder` held by SQL agreement rows.
4. **Metadata and non-executing readers** (`historyWire.ts`, `hostBatch.ts`, `semantics.md` printer, artifact/bundle decoders, observed-write fold): Do not execute steps; they legitimately consume `StepOrder`, `WriteOrder`, `CheckingStages`, `BeforeState`, `WhyFieldsFor`, and `RefusalOccurrence` projections.

| Reader | Class | Algebra | Gives up | Must keep | Half |
| --- | --- | --- | --- | --- | --- |
| Reference | Executor | concrete (Effect) | `stages`, `writeOne`, `admission`, `putAt` sequencing | snapshots, opaque terms & `DeleteToken`, item 75 `RefusalOccurrence`, root + owner order, `!Object.is` change + row 291 B no-op identity, deferred `onWrite` notices | first |
| Compiled | Executor (staged) | two-pass code algebra | `lowerStep`, `compileLowerWriteChecks.ts` | build-time diagnostics & resolution order, bindings (`v0`, `h0`), plain checks, keyed/unkeyed bundle split, `n !== s` `writes`, keyed specialisations | first |
| Loaded | Executor | plain (Effect-free) | interim adapter (`keptStage`, `refusedOf`, `absenceHold`, `admittedStage`) | `Transition` identity & composition, caller-supplied operators, receiver-derived checks (`decodeLoadable`), root `at: []` requirement, complete 5-part admission | first |
| `Machine.each` row patch | Executor | row concrete & lowered row | `writeStepRefusal`, `firstEmitRefusal` precedence copy, compiled row write checks | O(log n) keyed patch, `id: 'patch'`, simultaneous RHS eval, child ownership, emit precedence, row-relative failure places | first |
| Abstract checker | Proof reader | interval & facts | `afterWrites` step model, `perWriteParents`, own variant reading | facts, reachability, residual absence obligations (`SomeOnly`), `Unknown` ceilings (row 80), typed evidence, concrete replay | second |
| Z3 prover | Proof reader | solver terms | `writePreconditions`, `earlyStages`, own step model | scoped constraints, self-contained terminal reachability, occupancy (row 271 A), symbol identity, witness replay, `ensures` | second |
| `implementsEmits`, `mutantEquivalenceGoals` | Proof readers | solver terms (via `stepDriver`) | `buildStepGiven`, `writeSafetyGoals` | their own contract & equivalence goals | second |
| SQL, Drizzle | Set-based DB | plan data consumer (with correspondence) | direct `variantChecks` call (`sqlStatements.ts:342`) | set-based `UPDATE`, column values, engine behaviour, *tested* standing (row 295 F) | second |
| Residualize, judge | Term readers | none (term-level item) | — | `Transition.can` uses `guard` over partial algebra | term item |

**Two concrete algebras stay separate for now.** The reference holds Effect's `Option` and checks with Effect's Schema; a page holds plain `{ _tag: 'None' }` and checks with `PortableCheck`. Both call one Effect-free absence decision (`absenceTable.nullStores`), one Effect-free structural check module, and honor §2.3's `Hold` reference-preservation contract. Collapsing them into one concrete runtime remains an open question after row 296 and item 75 (§12).

## 4. Specialising: the compiled step and the loaded step

### 4.1 Staging replaces `residualize` (amends row 293 D)

- *Step as a MetaKit term + `residualize`:* would add sequencing, state, and staged refusal node kinds to the kernel (violating rule 8). Rejected.
- *Runtime `new Function` generation:* violates CSP and rule 10, and cannot run opaque terms or checks the code algebra declines. Rejected.
- **Staging `stepDriver` over the code algebra (chosen, row 297 B):** the driver runs at build time over the code algebra, unrolling its loop for one `StepPlan` into a `J.Module` calling `@doeixd/metakit/lowered`. `residualize` remains at the term level.

Shipping the interpreter everywhere remains worse on page budgets: `counterLoaded` sits at 73,470 bytes (Rolldown) / 85,420 bytes (esbuild) vs `counterLowered` at 34,450 / 35,050 bytes (§4.5).

### 4.2 Two-pass code algebra, byte-identical gate, and keyed/unkeyed closure separation

The output is today's `J.Module` (`compileJs.ts`), importing only `@doeixd/metakit/lowered` (and `/lowered/structured` when keyed/structured operations appear), against the active runtime contract (`metakit/lowered@2` today; `@3` once row 296 lands) and lowering pass version 3 (`compileJsPipeline.ts:48,186-187`).

**Two passes:** Today's `compileLower.ts:160-179` lowers writes and emits before hoisting `kept()` (`k8` after `w4`, `h5`) so a write's own unsupported construct is diagnosed before a state-check failure, and lowers emit fields before emit conditions. Therefore the code algebra executes in two explicit passes over `StepPlan`:

1. **Resolve pass (compiler diagnostic order):** Walks `StepPlan` in `compileLower.ts`'s resolution order (`Input` → `Supplied` → `Guard` → `WriteValues` → `EmitValues` (fields then condition) → `Writes` (declining `Impossible(UnsupportedDestination)` for profile-unsupported writes at build time) → `kept()` owners from `plan.obligations`), hoisting constants, selecting keyed vs unkeyed helpers (`w.keyedFamily`), and throwing `LowerUnsupportedError` on the first declined construct.
2. **Print pass (execution order):** Walks `StepPlan` via `stepDriver` in execution order, emitting statements referencing hoisted constants, declaring shared temporaries before the first expression, emitting `try { … } catch` around `Guard` and from `WriteValues` through `Written`, emitting `n = put(s, target, written); if (n !== s) { writes.push(target); s = n; }` under §2.3's reference-identity protocol, and preserving the early-exit structure justified by §5.4.

**Byte-identical migration gate:** Gate 1 verifies byte-identical output (module source, imported helpers, declined-definition diagnostics and ordering) on the named representative probe corpus; Gate 2 requires byte-identical output across the **full lowering test suite and all examples** before deleting `lowerStep` and `compileLowerWriteChecks.ts` (§7.2).

### 4.3 Hash and version keys

Definition hashes are unchanged. Stored lowerings (`compileStoredLower.ts:56-82`) are keyed by definition hash and target identity. `test/version-keys.table.ts` (`passes-js`) adds `stepPlan.ts`, `stepDriver.ts`, and the code algebra module as roots (row 295 E).

### 4.4 The loaded step

A `Loadable` carries `bundle` (nodes, write targets, values, `requires`, `PortableAbsence`), `accepts`, and `keeps` (row 290, `codecVersion` 3; bumped to 4 with row 296). `Interpreter.load` calls `planLoadable(definition)` — which verifies an owner with `at.length === 0` in `keeps`, refusing both empty `keeps` and child-only `keeps` with `MissingAdmission` — binds caller-supplied operators, and returns a sealed `ExecutableTransition` whose step runs `stepDriver` over the plain algebra.

- Complete five-part admission (§2.2) replaces `interpreterLoad.ts`'s interim `admittedStage`, `keptStage`, `refusedOf`, and `absenceHold`.
- `loadables()` keeps its two forms (`vite.ts:1-15`): a loaded `ExecutableTransition` composes (lifting, `Machine.make`), whereas a compiled export is a standalone function for pages that only execute.

### 4.5 Authoritative bundle ceilings and budget policy

Authoritative ceilings from `scripts/test/metakitBudgets.test.ts` (Rolldown and esbuild both enforced; read from committed source at `e653971e0`, not re-measured here):

| Use | Rolldown ceiling (bytes) | esbuild ceiling (bytes) |
| --- | ---: | ---: |
| `stepAlone` | 44,960 | 53,920 |
| `load` | 77,610 | 89,600 |
| `counterLoaded` | 73,470 | 85,420 |
| `counterLowered` | 34,450 | 35,050 |
| `stepLowered` | 36,220 | 36,870 |
| `cartLowered` | 37,320 | 37,990 |
| `keyedCartLowered` | 52,230 | 53,040 |

**Budget policy:**
- **Hard gate:** Every entry above MUST pass BOTH Rolldown and esbuild ceilings with **zero ceiling raises** (rule 43), and every import-closure assertion (`metakitBudgets.test.ts:2708-2722, 2786-2814`) MUST pass unchanged.
- **Diagnostic signal:** Any net byte increase over the immutable baseline commit SHA (even while under ceiling) is reported per module in the probe/PR report for review before merging.

## 5. The soundness argument

Row 294 E requires an explicit mathematical argument showing how agreement on instructions lifts to agreement on a whole step, and where that lifting fails. Four separate theorems govern exact simulation (Theorem 1A), sound over-approximation (Theorem 1B), staged compilation including raw admission boundaries (Theorem 1C), and weaker-claim transfer (Theorem 2).

### 5.1 Phase-indexed concrete configuration and concretization (R3-M2)

Because admission builds `env` and `working` progressively — and a failed admission never constructs them — the concrete execution configuration `c ∈ Config_r` is **phase-indexed** by the current prefix `p`:

- **Before `Input` (`p = 0`):** `Config_0 = (initEnv)` where `initEnv = (givenState, rawInput, rawSupplied)`.
- **After `Input` (`p = 1`):** `Config_1 = (initEnv, admittedInput)`.
- **After `Supplied` (`p = 2`):** `Config_2 = (initEnv, admittedInput, admittedSupplied)`.
- **After `TakeState` (`p ≥ 3`, Regions 2–4):** `Config_p = (initEnv, env, working, slots, pending, emitted, changed, notices)` where `env = (admittedInput, admittedSupplied, before, givenState)`, `working` is the current stored state (initially `before`), `slots` maps defined `WriteSlotRef`s (and active `EmitFieldSlotRef`s) to logical values / `DeleteToken` / `Refusal`, `pending` is the ordered list of `(Refusal, RefusalOccurrence)`, `emitted` is ordered emitted records, `changed` is ordered changed targets, and `notices` is ordered deferred `(write, before, after)` records.

A **concrete terminal outcome** `t ∈ Terminal` is item 75's `StepCompletion`: either `Done(state, emitted, changed, notices, noop)` or `Refused(why, occurrence)`.

At any prefix `p` of a `StepPlan`, the **concrete collecting state** over a set of raw initial calls `I ⊆ InitEnv` is a pair `(Live_C(p), Term_C(p))` with `Live_C(p) ⊆ Config_p` and `Term_C(p) ⊆ InitEnv × Terminal`. For any algebra `A`, its state `(frame_p, terminals_p)` is equipped with two concretization functions over **whole environments** (preserving operand correlations such as `x - x = 0`):
- `γ_live(frame_p) ⊆ Config_p` (with `γ_live(None) = ∅`);
- `γ_term(terminals_p) ⊆ InitEnv × Terminal`.

### 5.2 Local per-instruction obligations

For each instruction `i` at prefix `p → p+1` with concrete semantics `i_C` and algebra semantics `i_A`, let `Live' = { i_C(c).next | c ∈ γ_live(f), i_C(c) continues }` and `Ref' = { (c.initEnv, i_C(c).refusal) | c ∈ γ_live(f), i_C(c) refuses }`.

| Control form | Exact obligation (Theorem 1A) | Over-approximate obligation (Theorem 1B) |
| --- | --- | --- |
| **Init (`p = 0`)** | `γ_live(f₀) = { (e) | e ∈ I }` and `γ_term(T₀) = ∅` | `{ (e) | e ∈ I } ⊆ γ_live(f₀)` and `∅ ⊆ γ_term(T₀)` |
| **Record (Monotone Terminal Preservation)** | `γ_term(record(T, R)) = γ_term(T) ∪ γ_term(R)` | `γ_term(record(T, R)) ⊇ γ_term(T) ∪ γ_term(R)`, **and no later operation on `continuing` (narrowing, solver assertion, scope join, mutation) shrinks `γ_term(T)`** |
| **Gate** (`Admit`, `TakeState`, `Guard`, `Settle`, `Variant`, `InsideOption`, `MissingParent`, `Hold`, `Check`) | `γ_term(g.refused) = Ref'`, `γ_live(g.continuing) = Live'`, and `initEnvs(Ref') ∩ initEnvs(Live') = ∅` | `Ref' ⊆ γ_term(g.refused)` and `Live' ⊆ γ_live(g.continuing)` (**overlap and spurious paths in `continuing` explicitly permitted**) |
| **Collect** (`evaluateWrite`, `evalEmitField`) | `γ_live(f') = { i_C(c) | c ∈ γ_live(f) }`, preserving slot binding and `pending` occurrence order | `{ i_C(c) | c ∈ γ_live(f) } ⊆ γ_live(f')`, preserving slot binding and `pending` occurrence order |
| **Emit Scope & Join** (`openEmitScope`, body, `emitRecord`, `joinEmitScope`) | `enabled`, `skipped`, `conditionRefused` partition `γ_live(f)` exactly; fields run only on `enabled`; `joinEmitScope` yields exact union of surviving executions with emit field slots closed and emit order preserved | Every concrete enabled/skipped/refused execution lies in its branch; fields run only on `enabled`; `joinEmitScope` covers the union of surviving branches without leaking branch-local assumptions and preserves emit order |
| **Mutate** (Gate) | Exact partition of root-delete/collection refusals (`Ref'`) vs continuing updates (`Live'`), updating `working`, `!Object.is` `ChangeDecision` (under `Hold` reference-preservation), `changed`, and deferred `notices` | `Ref' ⊆ γ_term(g.refused)` and `Live' ⊆ γ_live(g.continuing)`; `continuing` updates `working` so later `InsideOption`/`MissingParent`/`Hold`/`Check` read post-write values (`parentValueAt`), and tracks `ChangeDecision`, `changed`, and deferred `notices` soundly |
| **Complete** | `γ_out(complete(f, T)) = γ_term(T) ∪ { (c.initEnv, Done(c)) | c ∈ γ_live(f) }` under reader projection (§2.7) | `γ_term(T) ∪ { (c.initEnv, Done(c)) | c ∈ γ_live(f) } ⊆ γ_out(complete(f, T))` under claim observation |

**Explicit working-state update law (`Mutate` → later checks):** Because `InsideOption` and `MissingParent` read `frame.working` while `Variant` reads `frame.env.before` (`transitionStep.ts:385-406`, `writeStepOrder.ts:46-54`), a symbolic `Mutate` MUST update `frame.working` rather than retaining only the initial environment or deferring substitution until `Check`.

### 5.3 Theorem 1A (Exact Simulation) and Theorem 1B (Sound Over-Approximation)

**Theorem 1A (Exact Simulation — Reference, Plain/Loaded, Row Patch).** *If an algebra `A` satisfies every exact local obligation of §5.2 over a `StepPlan` `P`, then for every initial raw call set `I ⊆ InitEnv` (including both invalid and valid raw calls), `stepDriver(P, A)` produces the exact concrete completion of `P` under the reader's observation projection (§2.7).*

*Proof sketch.* Structural induction over the finite phased structure of `StepPlan` `P` starting from `Config_0 = (initEnv)` (so failed admission at `p = 0, 1, 2` terminates cleanly without constructing later fields). Invariant at every prefix `p`: `γ_live(frame_p) = Live_C(p)` and `γ_term(terminals_p) = Term_C(p)`, with `initEnvs(Live_C(p)) ∩ initEnvs(Term_C(p)) = ∅`. Each gate splits `Live_C(p)` into exact disjoint `Ref'` and `Live'`; `record` sets `Term_C(p+1) = Term_C(p) ∪ Ref'` and advances `frame` to `Live'`. Each emit scope partitions `Live_C(p)` into exact `enabled`, `skipped`, `conditionRefused`, runs the finite field sequence on `enabled` alone, and `joinEmitScope` restores the exact union. At `Complete`, every execution has terminated either at an earlier gate or as `Done`. ∎

**Theorem 1B (Sound Over-Approximation — Abstract, Z3, `implementsEmits`, `mutantEquivalenceGoals`).** *If an algebra `A` satisfies every over-approximate local obligation of §5.2 — including Monotone Terminal Preservation — over a `StepPlan` `P`, then after executing `stepDriver(P, A)` from `I`:*
1. `Term_C(end) ⊆ γ_term(terminals_end)`;
2. `Live_C(end) ⊆ γ_live(frame_end)`;
3. *No recorded terminal outcome was erased or made unreachable by any subsequent narrowing, solver assertion, mutation, or scope join.*

*Proof sketch.* Structural induction over `P` preserving `Live_C(p) ⊆ γ_live(frame_p)` and `Term_C(p) ⊆ γ_term(terminals_p)`. At gate `k`, any `c ∈ Live_C(p)` lies in `γ_live(frame_p)` by IH; if `i_C(c)` refuses with `r`, then `(c.initEnv, r) ∈ Ref' ⊆ γ_term(g.refused)`, and by Monotone Terminal Preservation `Term_C(p) ∪ Ref' ⊆ γ_term(record(T_p, g.refused))`. If `i_C(c)` passes with `c'`, then `c' ∈ Live' ⊆ γ_live(g.continuing)`. Overlap and spurious executions in `continuing` are explicitly permitted. For Z3, Monotone Terminal Preservation means each recorded terminal is evaluated in its own independent solver query or scoped frame carrying ONLY its recorded path condition — never interpreted under global assertions added for later writes (tested directly by §7.5 case 35). ∎

**Answer obligations derived from Theorem 1B:**
- **Safety (`True`):** Valid ONLY if no outcome in `γ_term(terminals_end)` is classified as a counterexample by the claim's item 75 classifier (`TransitionKeepsSchema`, `MigrationNeverRefuses`, `AbstractCheckClaim`) AND no state in `γ_live(frame_end)` violates the claimed post-state Schema or `ensures` (including all residual field/enclosing obligations on `'declared'`/`'deferred'` absences).
- **Refutation (`False`):** Because overlap and spurious paths are permitted, a witness MAY be spurious; therefore `False` ALWAYS requires concrete replay of `initEnv` under the reference step (and `covers` verification).
- **Imprecision (`Unknown`):** Any candidate witness failing concrete replay, any unrepresented residual obligation (`SomeOnly`), or any unsupported construct yields `Unknown`, never `True`.
- **Equivalence claims (`mutantEquivalenceGoals`):** Require BOTH directions of inclusion (or exact equality) under the claim's stated observation.

### 5.4 Theorem 1C: Staged Compilation Denotation Law and Sufficient Early-Exit Premises (R3-M2)

Staged compilation is separated into three explicit domains — **compilation admissibility**, **raw-call boundary agreement**, and **admitted execution agreement**:

**Theorem 1C (Staged Denotation Law).** *For every `StepPlan` `P`:*
1. *Compilation admissibility:* `resolve(P)` either returns `Err(LowerUnsupportedError)` (build-time refusal, separate from runtime refusal and held by the compiler diagnostic differential) or returns `Ok(R)`, yielding `M = print(P, R)`.
2. *Raw-call boundary agreement:* For every accepted `P` and **every** raw JavaScript call `(rawState, rawInput, rawSupplied)` — including invalid inputs, invalid supplied values, invalid initial states, non-enumerable properties, getters, and proxies — `⟦M⟧(rawState, rawInput, rawSupplied)` agrees with `proj_compiled(stepDriver(P, Plain)(rawState, rawInput, rawSupplied))` on every Region 1 admission refusal (`Input`, `Supplied`, `State`, `Unreadable`, `Unavailable`, exact stage and `at`) and on the admitted snapshot passed to Region 2.
3. *Admitted execution agreement:* For every admitted environment reaching Region 2 (`Guard` through `Written`), `⟦M⟧` agrees with `proj_compiled(stepDriver(P, Plain))` on final stored state, emitted records, ordered `writes` (under §2.3's `!Object.is` + `Hold` reference-preservation contract), `noop` identity, and `why`.

**Five structural correspondences holding the staged proof:**
1. *Generated code prefix ↔ `StepOrder`/`WriteOrder` point:* each printed block corresponds to one `stepDriver` step in exact plan order.
2. *Generated bindings ↔ frame components:* `input`, `sp`, `state` (after `copied`), `given`, `v0..vk`, `h0..hk`, `s`, `n`, `emitted`, `writes` correspond 1-to-1 to live `Frame` components and producer-owned `ScheduledWrite.slot`s; emit field expressions live inside their `if (cond === true)` block.
3. *Early `return` statements ↔ gate terminals:* `taken`/`admits`/`decoded`/`copied`/guard/variant/parent/written early returns correspond to `GateResult.refused` at that exact gate.
4. *`try { … } catch` regions ↔ refusal classification:* the `Guard` `try/catch` maps thrown runtime refusals to `GuardRefused`; the `WriteValues..Written` `try/catch` maps thrown runtime refusals to `refused(error)` (preserving `Unwritable`, `Invalid`, `Evaluation`, and nested `Refused`).
5. *Lowered mutation helper (`put` + `n !== s`):* `put` honors §2.3's reference-preservation contract so `n !== s` agrees identically with `Plain`'s `!Object.is(working, working')` `ChangeDecision`.

**Sufficient Premises for Early Exit from Delayed Evaluation (`WriteValues` + `EmitValues`):**
In the reference and plain interpreters, `WriteValues` and `EmitValues` evaluate all write RHSs and all enabled emit conditions/fields into `pending`, and `Settle` returns `pending[0]`. In the compiled `J.Module`, lowered expressions inside `try` throw immediately on the first runtime refusal. **Satisfying all six conservative premises below is sufficient to license early exit under `proj_compiled`** (if any premise is not established for a future feature, explicit `Collect` + `Settle` or a separately proved optimization is required):
1. **Purity of admitted lowered terms:** Every expression accepted by `resolve(P)` is pure (no side effects, shared-state mutation, or host callbacks; `Opaque` and impure foreign calls are declined at build time).
2. **Termination with modeled outcomes:** Every lowered expression in the admitted fragment terminates with either a logical value or a modeled runtime `Refusal` (no non-termination or unmodeled host throw).
3. **Read-once snapshots completed prior to `try`:** `input`, `sp`, and `state` were already snapshotted by `taken` and `copied` before `WriteValues`, so skipping later evaluations cannot skip a getter/proxy throw or alter observable read counts.
4. **Exact `StepOrder` evaluation order:** The generated code evaluates `v0..vk` in write order, then emits `0..m-1` in emit order, evaluating each emit's `when` before its fields (skipping fields whenever `when !== true`), so the first thrown refusal equals `pending[0]`.
5. **First-refusal-only public observation:** `proj_compiled` observes only the first refusal (`why`), never the tail of `pending`.
6. **Nested refusal preservation:** Any thrown child `Refused` (e.g., from a row patch) preserves its exact `Why` through `refused(error)`, matching `Settle`'s `isRefused(refusal.cause)` rule.

### 5.5 Theorem 2: transferring weaker claims

A reader answering a coarser question requires at each position only the observation that position *demands* (row 273 C1). *A relation between two algebras crosses an instruction or combinator only where row 273's variance tables allow it* (unordered cells require Exact). Every weaker-claim reader states six items explicitly: (1) source & destination observations; (2) required demand per position (including `Hold`'s outcome classes and `Mutate`'s refusals vs `working` updates); (3) permitted variance (Over for safety `True`; both directions for equivalence); (4) domain carried (`covers`, excluding ambiguous union reads per §2.6); (5) standing of each premise (item 74 bounded differential, item 78 (b) independent spec, row 295 F *tested* standing for SQL); and (6) fallback when refinement fails (`Unknown` for over-approximating algebras; build-time decline for exact algebras).

### 5.6 Keeping independent evidence independent

- **Item 74 (bounded exhaustive differential)** supplies evidence for every local per-instruction law (§5.8) and term-evaluator agreement up to its scope bound. Theorems 1A–1C guarantee that no new failure class arises from composing valid instructions to arbitrary plan depth.
- **Item 78 (b) (independent specification step in `packages/metakit/test/spec/`)** derives stage order, write order, refusal precedence, and whole-step behavior directly from `docs/semantics.md` **without calling `planStep` or `stepDriver`**, preventing shared planning defects from hiding behind reader agreement.

### 5.7 Where the argument does not pass

1. **Coarser observation than demanded** (row 273 C1; §5.5).
2. **Combinators reading operand AST nodes** (row 273 C5: `arr.with`, `arr.append`, `Opaque`, foreign calls, path-source folds, `find`'s held conversion, patch AST reads; `#794`).
3. **Fold list length:** theorems cover plan depth, not unbounded collection length.
4. **Folds read as unrolling** (row 273 C6: `any` vs `or`).
5. **Operator-specific refusal rules:** `nulls: 'strict'` vs `nulls: 'own'` (`null.coalesce`, `bool.and`, `bool.or`) are per-operator descriptor laws.
6. **Implicit branch outcomes:** null/unmatched `Match` after NUL screening belongs to term evaluators.
7. **Branch-local facts and partial environments:** belong to the term-level item.
8. **Mutation identity vs logical equality vs stored equality** (§2.3, §2.6): logical `same` never determines `ChangeDecision`, `noop` identity, `changed` targets, or stored agreement (`sameStored`).
9. **Ambiguous union reads** (row 296, §2.6): `TakeState` admission never implies whole-value readability or `covers` membership.
10. **Residual Schema obligations on declared absences** (item 75 §2.1): `nullStorageDisposition === 'declared'` never proves fit without discharging field (`SomeOnly`) and enclosing/owner refinements.
11. **Build-time refusal vs runtime refusal:** Theorem 1C part 1 separates declined plans from accepted execution.
12. **Scoped solver constraints & front passes:** row 271 occupancy/symbol identity and `Front.standard` Exactness remain explicit premises.
13. **Two state checks & values outside `covers`:** Effect Schema vs `PortableCheck` is an explicit premise (§5.8); rule 35 boundary guarantees hold on all hostile JS inputs outside `covers` (§7.5).

### 5.8 Per-instruction laws checked by item 74

"Same module" means both algebras import one Effect-free kernel, holding agreement by construction. Every other cell is a bounded differential law against the reference with mutations that must turn it red.

| Instruction | Reference (Effect) | Plain (loaded) | Code (staged, via Theorem 1C) | Interval & Solver (via Theorem 1B) |
| --- | --- | --- | --- | --- |
| `Admit` | whole check copy + `admits` (5-part) | `copyGuideOf` + `taken` + `decoded` + `admits` (5-part) | prints `taken` + `admits` + `decoded` (raw-call agreement) | assumes admitted input/supplied domain |
| `TakeState` | `obligations.root` (`at: []`) + `additionalOwners` copies & Schema checks (`State` blame) | `host.copied` over root `at: []` + additional owners (`State` blame) | prints `copied` over root + additional owners (raw-call agreement) | assumes initial stored domain (`covers` distinct from readability) |
| `Guard` | reader's term evaluator (`evalNode`) | same evaluator over plain env | prints lowered guard in `try/catch` | narrows `frame.path` under *holds*; records `Guard`/`GuardRefused` |
| `Evaluate` (`WriteValues`) | reader's term evaluator; records `pending` occurrence | same | prints `v_i` in `try` (sufficient early-exit §5.4) | binds logical slot; records `pending` refusal with occurrence |
| `Emit` (`EmitValues`) | `openEmitScope` + scoped fields + `emitRecord` + `joinEmitScope` | same | prints `if (cond === true)` scoped block | three-way symbolic split + non-leaking `joinEmitScope` preserving order |
| `Settle` | first refusal in `pending` (preserves `nested` child `Refused`) | same | early-exit `try/catch` (`refused(error)`) | records guarded first pending refusal; narrows surviving frame to no-refusal |
| `Variant` (`WriteOrder[0]`) | shared Effect-free `variantProblem` on `before` + `Impossible(UnwritableVariant)` | **same module** | prints call to **same module** on `before` | encodes `w.write.variant` / `Impossible(UnwritableVariant)` on `before`; records `Unwritable`, then narrows |
| `InsideOption`, `MissingParent` (`WriteOrder[1..2]`) | shared Effect-free checks on `working` | **same module** | prints call to **same module** on `s` | encodes `options`/`parents` on `frame.working`; records `Unwritable`, then narrows |
| `Hold` (`WriteOrder[3]`) | `absenceTable.nullStores` + `nullStorageDisposition` + `Impossible(UnsupportedDestination)` + destination `WritePlan` (Effect form, ref-preserving) | `absenceTable.nullStores` + `nullStorageDisposition` + `Impossible(UnsupportedDestination)` + plain `WritePlan` (ref-preserving) | prints `hold` (`absenceTable.nullStores` + plain form, ref-preserving; profile-unsupported declined in Resolve) | encodes `nullStorageDisposition` (`'refused'` refutes; `'declared'`/`'deferred'` MUST discharge residual field/enclosing obligations or answer `Unknown`) + `Impossible(UnsupportedDestination)` at `Hold` |
| `Mutate` (`WriteOrder[4]`) | `DeleteToken` check + `setAt`/`removeAt` + `!Object.is(working, working')` `ChangeDecision` + deferred `notices`/`changed` | plain `put` + `!Object.is(working, working')` `ChangeDecision` + deferred `notices`/`changed` | prints `put` + `n !== s` (`writes.push`) | models root-delete/keyed refusal + updates `frame.working` + symbolic `ChangeDecision` |
| `Check` (`Written`) | `obligations.root` + `additionalOwners` + `Object.is(working, before) && standsAsGiven(given)` no-op + release `notices` | `host.written` over same owners + no-op + release `notices` | prints `written` over same owners + no-op | checks owners, residual absence obligations, & `ensures` on `frame.working`; classifies via item 75 claim |

**The two state checks.** `Schema.is` is *not* the oracle for `TakeState` or `Check`: a required field stored as a non-enumerable own property passes `Schema.is` while every executing reader refuses it per `semantics.md`'s decoded-form rules (Appendix A3, H5). The differential law relates MetaKit's two whole checks directly across admission, decoded form, copy refusals, failing place, owner order, and representation conversion; `Schema.is` serves as an independent oracle only on values already in decoded form.

## 6. Wave 1 defects — status update

Round 1 exposed four defects in `095d3eeae` (reproductions preserved in Appendix A3). The initial Wave 1 Codex review (`3d481703d`) completed, and all four fixes plus corrective repairs have landed in committed source (`e653971e0`). The separate **Wave 1 confirming soundness review** remains outstanding (`docs/design/metakit/reviews.md`, `docs/design/metakit-PLAN.md:217`) and is a Gate 0 prerequisite (§7.2):

| Defect | Historical bug (`095d3eeae`) | Current source status (`e653971e0`) | What item 76 still adds |
| --- | --- | --- | --- |
| **#922 (Round 1 H3)** | `Abstract` and `Prove.transition` hoisted all writes' parent assumptions before earlier writes, yielding false `True` on `Invalid` | **Landed in source:** `abstract/stepCheck.ts:176-212,668-715` develops `perWriteParents` per write; `prove/transition.ts:887-914,974-1011` checks `earlyStages` separately; regression in `test/soundness-922-924.test.ts` | Eliminates the class by construction across *all* four execution-modeling proof readers (`Abstract`, `Prove.transition`, `implementsEmits`, `mutantEquivalenceGoals`) via `stepDriver`'s record-then-narrow `GateResult` |
| **#923 (Round 1 H4)** | Loaded step did not snapshot `input` or `supplied`, allowing TOCTOU multi-reads and executing getters | **Landed in source:** `interpreterLoad.ts:191-217,239-243` snapshots via `copyGuideOf` + `host.taken` + `decoded` before `admits` | Deletes the interim adapter and unifies complete 5-part admission (`Admit`) + `at: []` root requirement across plain, compiled, and loaded paths |
| **#919 blame (Round 1 H5)** | Start-copy failure reported `Invalid({ origin: Selection })` instead of `State({ at })` | **Landed in source:** `writtenStage.ts:85-101,157-159` and `loweredWritten.ts:100-109,286-322` distinguish start `State` rejection from output `Invalid` | Consumes item 75's authoritative `RefusalOccurrence` and claim-specific classifiers across every reader |
| **#924 (Round 1 M5)** | `abstract/replay.ts` re-evaluated values including disabled emit fields to guess child `Invalid` provenance | **Landed in source:** `abstract/replay.ts:427-457` observes evaluations actually performed during replay | Replaces indirect `valueRefused` inference with item 75's explicit `RefusalOccurrence.nested` on `StepCompletion` |

## 7. Step 0 experiment, three-gate order, and adversarial acceptance matrix

### 7.1 Step 0: disposable vertical implementation probe

**Step 0** is a **disposable vertical implementation probe** (~2.5–3 days) exercising all four concrete replacement paths against a named, versioned **representative probe corpus**:

1. **Reference execution** through `planStep` + `stepDriver` + concrete Effect algebra;
2. **Loaded execution** through `planLoadable` (rejecting empty and child-only `keeps` with `MissingAdmission`) + `stepDriver` + plain algebra with complete 5-part admission (`Input` and `Supplied`, trusted and received);
3. **Compiled execution** through `planStep` + `stepDriver` + two-pass code algebra generating `J.Module` (including resolution-order diagnostics on declined definitions and raw-call admission parity);
4. **Representative `Machine.each` row patch** sharing write checks and emit-vs-write precedence.

The named probe corpus MUST include: successful steps, refusals at every stage (including raw invalid inputs/supplied/states and getters), unchanged write + changed write + fresh structurally equal record/list writes, conditional emits (enabled, disabled with `1 / 0`, refusing condition), multi-write with earlier invalid write + later missing parent (`#922`), missing parent before `Impossible(UnsupportedDestination)`, nested owner checks (root + additional owner, child-only `MissingAdmission`), keyed list writes (including `duplicate-key` mutation refusal and O(log n) row patch), deferred `onWrite` notices dropped on `Written` failure, and at least one declined definition with two competing unsupported features.

### 7.2 Three cleanly separated gates (resolving R3-M3)

**Gate 0 — Prerequisites to START step 0 (all required before writing probe code):**
- [ ] Confirming Codex design review approves this Round 4 revision with zero unresolved High findings.
- [ ] The outstanding **Wave 1 confirming soundness review** (`docs/design/metakit/reviews.md`, `metakit-PLAN.md:217`) is complete, with `#922`/`#923`/`#924`/`#919` regressions retained.
- [ ] Row 296's logical-domain, deep read-plan, and list-protocol contract is settled and verified (no pre-Row-296 escape hatch for production permission).
- [ ] W12 item 78 (b)'s independent specification step (`packages/metakit/test/spec/`) and its stage mutations are landed.
- [ ] W12 item 75's confirming Codex `Adopt` and prerequisite contracts are complete (`RootAdmission`, closed `TransitionObligations` across executable transitions and sealed `TransitionPart`s, sealed `CompiledWrite` / `WritePlan`, `absenceTable.ts` `nullStores` + `nullStorageDisposition`, `writeStepOrder.ts` `BeforeState`, and authoritative `StepCompletion` / `RefusalOccurrence` / claim classifiers).

**Gate 1 — Evidence PRODUCED BY step 0 to earn pre-gate production permission (row 297 D):**
- [ ] **Both bundlers within every ceiling:** Rolldown AND esbuild pass all seven ceilings of §4.5 with zero ceiling raises, all import-closure checks (`metakitBudgets.test.ts`) pass unchanged, and any net byte growth over the immutable baseline commit SHA is reported per module.
- [ ] **Statistical absolute timing pass/fail/inconclusive protocol:**
  - *Baseline:* recorded as an immutable commit SHA (`HEAD` immediately prior to step 0) in the probe report.
  - *Sampling:* 10,000 warmup steps + **15 interleaved samples** of 100,000 steps per scenario (warm step, chained step, refusing step; both reference and compiled) on a quiet machine.
  - *Binding pass rule (median):* Compiled sample median ratio ≤ `1.01` (≤ 1% slower than baseline); Reference sample median ratio ≤ `1.05` (≤ 5% slower than baseline); zero regression on existing scaling gates (`each-step-time`, `lowered-step-time`, `keyed-step-time`).
  - *Diagnostic metric (p95):* p95 ratio is reported for tail-latency review (non-binding unless > `1.15`, which requires investigation and a clean rerun before approval).
  - *Noise / inconclusive rule:* if either baseline or probe sample IQR exceeds 3% of its median, the run is classified **inconclusive** (never a pass) and must be rerun on a quiet host before Gate 1 can pass.
- [ ] **Gate 1 compiled differential (named representative probe corpus):** generated `J.Module` source, imported helper set, raw-call admission behavior, runtime execution results (including fresh equal records/lists, signed zero, omission, and `writes`), and declined-definition diagnostics (message and first named part) are byte-identical and behaviorally identical to `lowerStep` across the entire named versioned probe corpus (§7.1).
- [ ] **Behavioral checklist demonstrated end-to-end:** conditional emits, failed mutation (root delete / keyed duplicate), `MissingParent` winning over `UnsupportedDestination`, deferred `onWrite` observations dropped on `Written` failure, and loaded transitions enforcing `at: []` root admission + complete 5-part admission.

If Gate 1 passes before stage 1's gate, steps 1–4 below may proceed before the gate; otherwise they wait until after stage 1's gate.

**Gate 2 — Migration completion (first half, steps 1–4, ~12–13 days including step 0):**
1. **Plan, driver, and reference algebra (`stepPlan.ts`, `stepDriver.ts`, ~2.5 days):** replaces `stages`, `writeOne`, `admission`, `putAt` sequencing in `transitionStep.ts`; emits item 75's `StepCompletion` with `RefusalOccurrence`, `changed`, and deferred `notices`.
2. **Effect-free shared write checks, plain algebra, and loaded step (~2 days):** extracts Effect-free structural checks (`variant`, `insideOption`, `missingParent`), wires `absenceTable.nullStores` + `nullStorageDisposition` (closing `#887`), switches `Interpreter.load` onto `planLoadable` (requiring `at: []` root) + `stepDriver` + plain algebra, deletes the interim adapter in `interpreterLoad.ts`.
3. **Two-pass code algebra (~3 days):** lands behind the **full-corpus byte-identical differential** (every lowering test and every example in the repository: printed module source, imported helper set, declined-definition diagnostics, and runtime execution parity including fresh equal records/lists), updates `passes-js` version-key roots, then deletes `lowerStep` and `compileLowerWriteChecks.ts`.
4. **`Machine.each` row patch and lowered rows (~2.5 days):** moves `writeStepRefusal`, `emitsBeforeWrites` precedence, and compiled row write checks (`compileRows.ts:310-354`, `loweredRows.ts:112-166`, `loweredWritten.ts:126-153`) onto the shared row-step subprogram, verified by `keyed-step-time`.
- **Closing checks for Gate 2:** `test/small-agreement.test.ts` upgraded to §2.7's full observation projections; all 36 rows of §7.5's adversarial acceptance matrix green with all mutations killed; compile-time negative tests (`test/step-plan-types.test.ts`) and driver zero-cast census green.

### 7.3 The second half: proof readers on `stepDriver` and SQL on bound write data (after stage 1 gate, ~16 days)

1. **Abstract checker (~5 days):** interval-and-facts algebra over `stepDriver`; deletes `afterWrites` step model, `perWriteParents`, and hand-coded variant checks; discharges residual field/enclosing obligations on `'declared'`/`'deferred'` absences; classifies outcomes via item 75's `AbstractCheckClaim`.
2. **Z3 prover (~8 days, with row 271):** solver algebra over `stepDriver` with independent self-contained reachability per recorded terminal (verified by §7.5 case 35); deletes `writePreconditions`, `earlyStages`, and hand-coded step model.
3. **`prove/implementsEmits.ts` and `mutantEquivalenceGoals.ts` (~2 days):** consume guarded successful-step, enabled-emit, and per-write safety obligations from `stepDriver` over the solver algebra (deleting `buildStepGiven` and `writeSafetyGoals`; no data-only escape hatch).
4. **SQL and Drizzle (~1 day):** consume sealed `CompiledWrite` structural checks and `Absence` data (deleting direct `variantChecks` call in `sqlStatements.ts:342`); keep set-based `UPDATE` and documented stage correspondence.

Version keys for Abstract and Z3 move per row 295 E; any answer change is triaged under rule 42; row 80 `Unknown` ceilings are never raised.

### 7.4 What leaves the item: the term level (row 297 C)

Generic term evaluation (`evalNode`, `residualize`, `judge`, `compileNode` unified via rule 27's descriptors) and SQL's term lowering remain their own W12 item after stage 1's gate (~10–12 days). Item 76's claim stays strictly focused on the step plan, its frame-threading driver, and its interpreters.

### 7.5 Minimum adversarial acceptance matrix (36 cases: 22 Round 2 + 14 Round 3 additions)

All 36 cases below enter the shared, reader-independent agreement fixtures, type-test files, and mutation specs (item 74 + item 78 (b)) across reference, compiled, loaded, row patch, and (in half 2) Abstract and Z3:

| # | Case | Expected observation | Mutation that must be detected |
| --- | --- | --- | --- |
| 1 | `null` to required field before absent parent (`#922`) | Transition-attributable `Invalid` | Hoist every write's parent assumption before the first write |
| 2 | Same writes reversed | `Unwritable` | Run hold checks before structural checks |
| 3 | Missing key of an admitted record | Same precedence as corresponding logical absence | Treat missing key as a present stored value |
| 4 | Disabled emit containing `1 / 0` (`#924`) | No field evaluation; no `Evaluation` refusal | Evaluate emit fields unconditionally |
| 5 | Refusing emit `when` followed by successful emit | First delayed refusal (`EmitValues`, `EmitWhen`), fields skipped | Drop condition refusal or continue into fields |
| 6 | Earlier write-value refusal and later emit refusal | Earlier `WriteValues` occurrence wins | Overwrite first pending refusal with later refusal |
| 7 | Symbolic emit enabled on only part of domain (`x !== 0` with `1 / x`) followed by unconditional emit | Both `x === 0` and `x !== 0` branches preserved; second emit runs on both | Leak enabled-branch assumption after `joinEmitScope` |
| 8 | Keyed write mutation producing a duplicate key | `Evaluation({ refusal: duplicate-key })` at `Mutate` | Treat `Mutate` as infallible |
| 9 | Root deletion (`DeleteToken` at `[]`, opaque plan) | `Unwritable` at `Mutate` | Treat root deletion as ordinary replacement |
| 10 | Unchanged write (`a := 1`) followed by changed write (`b := 2`) | Only `b` in `changed` and `notices` | Append every target unconditionally |
| 11 | Changed write followed by failed `Written` check | Zero `onWrite` callbacks delivered | Publish `notices` eagerly during `Mutate` |
| 12 | Nested child `Invalid` vs parent `Invalid` with matching `Why` | Distinct `RefusalOccurrence.nested` and claim blame | Collapse child provenance into parent |
| 13 | Changing `input` descriptor (`#923`) | Read once; identical snapshot in all reads | Read caller's `input` more than once |
| 14 | Changing `supplied` descriptor | Read once; identical snapshot in all reads | Snapshot only `input`, not `supplied` |
| 15 | Getter-backed `input` or `supplied` | Refused `Input`/`Supplied`/`Unreadable` with 0 getter invocations | Read property before `taken`/copy |
| 16 | Copyable `input` failing integer or refinement predicate | Admission refusal (`Input`), guard never runs | Implement `Admit` as `taken` without `decoded`/`admits` |
| 17 | Non-enumerable required start field (`#919`) | `State({ at })`, never `Invalid` | Map start-copy failure to `Invalid` |
| 18 | Same non-enumerable shape introduced by output | `Invalid` / `Unreadable({ stage: 'Written' })` | Classify every copy failure as `State` |
| 19 | Nested logical record (set + `Option` + optional field) written into held storage (row 296) | Destination storage representation rebuilt at `Hold` | Reuse source storage or bypass destination `WritePlan` |
| 20 | Equal logical values with unequal storage (`-0` vs `0`, omitted vs present `undefined`) | Change detected by `!Object.is`; stored outputs compared via `sameStored`; no-op identity only when `Object.is(working, before)` | Use logical `same` for mutation change detection |
| 21 | Ambiguous untagged union in admitted state (row 296) | Passes `TakeState`; whole read refuses at evaluation; provers claim no fact outside `covers` | Infer whole-value logical readability from `TakeState` |
| 22 | Declined definition with two competing unsupported features | Identical first `LowerUnsupportedError` message and target path | Resolve in execution order instead of compiler resolution order |
| 23 | Child-only admission (`keeps: [{ at: ['child'], check }]`, no `at: []` root) | Refused `MissingAdmission` before any expression executes | Accept any non-empty owner list (`keeps.length > 0`) |
| 24 | Root owner (`at: []`) followed by additional owner (`at: ['child']`) | Root checked first, then additional owner | Check only the additional owner or swap owner order |
| 25 | Machine root accepts a state rejected by one stricter arm | `Machine.check` succeeds; selected arm refuses `State`; `Machine.update` stays total | Infer machine admission from arm constraints |
| 26 | Missing parent AND `Impossible(UnsupportedDestination)` on same write | `MissingParent` (`WriteOrder[2]`) wins before `Hold` (`WriteOrder[3]`) | Schedule every `Impossible` write at `Variant` (`WriteOrder[0]`) |
| 27 | Reached `Impossible(UnsupportedDestination)` (parents present) | Refuses `Unwritable` at `writeStep: 'Hold'` (or build-time decline on lowered profile) | Collapse `UnsupportedDestination` into `Variant` failure |
| 28 | Fresh structurally equal stored record (`{ n: 1 }` written to `profile`) | Consistent `!Object.is` changed target, notice, and non-reused identity across reference, plain, and compiled | Substitute recursive `sameStored` for `!Object.is` in `Mutate` (or diverge between reference and lowered) |
| 29 | Equal freshly constructed list | Consistent changed-target and identity agreement across reference, plain, and compiled | Suppress or invent a stored change in one reader |
| 30 | Keyed row replacement under `keyed-step-time` | `!Object.is` change policy with O(log n) complexity preserved | Traverse entire keyed collection (`sameStored`) on every patch |
| 31 | Two writes' slots exchanged (compile-time & builder test) | Rejected by producer-owned `ScheduledWrite` / negative test | Permit same-kind slot substitution across writes |
| 32 | Two emit scopes' fields exchanged (compile-time & builder test) | Rejected by producer-owned `EmitScopePlan` / negative test | Permit cross-scope `EmitFieldSlotRef` access |
| 33 | Direct plan / slot construction (`new StepPlan()`, `{ ...plan }` with all public fields) | Compile-time rejection (`@ts-expect-error`) | Remove `private constructor()` or `#brand` |
| 34 | Invalid raw compiled argument (bad input, bad supplied, bad state, getter) | Identical admission refusal, stage, and `at` as plain/reference execution | Restrict Theorem 1C agreement to already-admitted calls |
| 35 | Earlier failure followed by stronger later solver constraint (`#922` symbolic) | Earlier recorded terminal remains reachable and reported | Interpret recorded terminals under later global solver assertions |
| 36 | Nested refusal projected through public API (`Refused` / `LoweredWhy`) | Internal `RefusalOccurrence.nested` retained separately from projected `Why` | Reconstruct provenance from public `Why` |

Plus `SomeOnly` (`Schema.Option(Schema.Finite).check(Option.isSome)`) and enclosing struct-filter regressions verifying that `nullStorageDisposition === 'declared'` never yields a false `True` in Abstract or Z3.

### 7.6 What each step breaks

- **First half (Gate 2):** Zero published breaking API changes and zero observable mutation-change break (retaining `!Object.is` + `Hold` reference preservation; `passes-js` version key moves; lowered runtime contract stays at active version).
- **Second half:** Prover `True`s that were unsound or overly optimistic become `False` or `Unknown`, triaged under rule 42 with prover version keys bumped per row 295 E.

## 8. The size of the rebuild, against the seam map

| Copy | Status at `e653971e0` | Closed in |
| --- | --- | --- |
| `#889`, compiled stage list | Order list shared; stage meanings duplicated in `lowerStep` and `compileLowerWriteChecks.ts` | First half, step 3 |
| `#887`, absence decision in `loweredHold.ts` | Marker gone; decision branch remains | First half, step 2 (via item 75's `absenceTable.nullStores`) |
| `#880`, loaded step adapter | `#923` snapshot fixed; interim adapter (`interpreterLoad.ts`) remains | First half, step 2 |
| `#906`, machine door | **Not a copy** (`machineRun.ts:90`, `loweredStep.ts:254` share `dispatched`) | Seam map cell corrected (tracked in §12) |
| `#906`, `Machine.each` row patch & lowered rows | Real copy (`writeStepRefusal`, `emitsBeforeWrites`, compiled row write checks) | First half, step 4 |
| `#906`, Abstract, Z3, `implementsEmits`, `mutantEquivalenceGoals` | `#922`/`#924` patched in place; four independent step models remain | Second half, steps 1–3 |
| SQL's direct `variantChecks` call (`sqlStatements.ts:342`) | Present | Second half, step 4 |

| Half | Copies removed | Lines touched (by reading) | Days |
| --- | --- | --- | --- |
| First (incl. vertical step 0) | `lowerStep`, `compileLowerWriteChecks.ts`, loaded adapter, `#887` decision, row patch + emit precedence + lowered row checks | ~1,800 | ~12–13 |
| Second | Abstract & Z3 step models, `buildStepGiven`, `writeSafetyGoals`, SQL's `variantChecks` | ~2,200 | ~16 |
| Term level (own W12 item) | evaluation order & implicit arms across 4 term evaluators | ~2,000 | ~10–12 |

## 9. Where this is not worth it — and the three execution/generation modes

- **SQL's `UPDATE`** (§3): set-based database execution stays a `CompiledWrite` data consumer with explicit correspondence and *tested* standing.
- **Judge as a step algebra:** only `guard` over the partial algebra (`Transition.can`).
- **History codec, artifact decoder, printers, observed-write fold:** non-executing consumers of stage vocabulary and occurrence projections.
- **Lean proof of §5.3:** deferred per row 294 F until the interface stabilizes across a release.
- **Three distinct execution/generation modes:**
  1. **Package-build-time generated fixed interpreter:** generating one unrolled concrete `stepDriver` implementation from the fixed `StepOrder`/`WriteOrder` specification at package build time (eliminates handwritten stage copies while supporting *all* dynamically constructed transitions, opaque terms, and non-lowerable checks).
  2. **Application-build-time plan specialization (`Compile.transition` / `Compile.machine`):** staging `stepDriver` over the code algebra for statically known lowerable plans.
  3. **Runtime dynamic interpretation (`Transition.step` / `Interpreter.load`):** walking dynamically constructed plans with `stepDriver` + reference or plain algebra, preserving opaque terms and checks the application compiler declines.

## 10. Seams (rule 47)

**Concepts touched** ([packages/metakit/docs/seams.md](../../packages/metakit/docs/seams.md)): (1) a step's stages and execution control; (2) admission of a start and transition obligations (item 75 / row 298); (3) absence, `WritePlan`, and destination storage; (4) refusal, occurrence, and attribution; (5) read forms, equality, and the domain of an answer (row 296 boundary); (6) observed writes, mutation identity, and changed-target production.

### 10.1 A step's stages and execution control

| Reader | Today (`e653971e0`) | After first half | After second half |
| --- | --- | --- | --- |
| Reference step | *consumes* `StepOrder`, `WriteOrder`; own sequencing | *consumes* `stepPlan` + `stepDriver` | same |
| Compiled step | *consumes* `StepOrder`, `WriteOrder`; own `lowerStep` | *consumes* `stepPlan` + `stepDriver` (two-pass staged, Theorem 1C) | same |
| Loaded step | *consumes* `hostStages`; *own copy* interim adapter (`#906`, `#923` fixed) | *consumes* `planLoadable` (root `at: []`) + `stepDriver` (plain algebra, 5-part `Admit`) | same |
| Machine door | *own copy* (`#906`, stale entry) | **corrected to *consumes* `dispatched`** | same |
| `Machine.each` row patch & lowered rows | *own copy* (`#906`: `writeStepRefusal`, `emitsBeforeWrites`, compiled rows) | *consumes* `stepDriver` row-step subprogram (incl. emit precedence) | same |
| Abstract checker | *own copy* (`#906`, `#922`/`#924` patched); *consumes* `stepWith` replay | same (held by Wave 1 confirming review + `test/spec/`) | *consumes* `stepPlan` + `stepDriver` (interval/facts algebra) |
| Z3 prover | *own copy* (`#906`, `#922` patched); *consumes* `run` replay | same | *consumes* `stepPlan` + `stepDriver` (solver algebra) |
| `prove/implementsEmits.ts`, `mutantEquivalenceGoals.ts` | *own copy* (missing from map; added as `#906`) | same | *consumes* `stepDriver` guarded outcomes (no data-only escape hatch) |
| SQL, Drizzle | *consumes* `StepOrder`; own `variantChecks` call (`sqlStatements.ts:342`) | same | *consumes* `CompiledWrite` data + explicit stage correspondence (*tested*) |
| History codec, `hostBatch`, printers | *consumes* `StepOrder`/`CheckingStages`/`Why` metadata | same (plus `BeforeState`, `RefusalOccurrence` projections) | same |
| Residualize, judge, artifact decoder | *does not meet* (term/decode only) | same | same |

*Warning preserved from `seams.md:195`:* an import assertion showing a reader imports `stepPlan` does **not** prove single-driver execution. Proof readers must import and run `stepDriver`, held by seam-map import assertions, the differential laws, and §7.5 cases 1, 7, and 35.

### 10.2 Admission of a start and transition obligations (item 75 / row 298)

`StepPlan` holds item 75's single sealed `TransitionObligations` carrier (`RootAdmission` at `at: []` + `additionalOwners`, `input`, `supplied`), read identically by `Admit`, `TakeState`, and `Check`. `planLoadable` enforces `at: []` root presence (`MissingAdmission` on empty or child-only `keeps`). Machine root admission (`Machine.check`) stays root-only, with arm-local obligations checked at dispatch. Held by §7.5 cases 13–18, 23–25, and 34.

### 10.3 Absence, `WritePlan`, and destination storage

| Reader | Today (`e653971e0`) | After item 75 + item 76 |
| --- | --- | --- |
| Reference step | *consumes* `heldAbsence`, `refusesNull`, `holdWrite`, `putAt` | *consumes* sealed `CompiledWrite`/`WritePlan` + `absenceTable.nullStores`/`nullStorageDisposition` in `Hold`, explicit `DeleteToken` + `!Object.is` in `Mutate` |
| Compiled step & lowered runtime | *own copy* absence decision (`loweredHold.ts`, `#887`) | *consumes* `absenceTable.nullStores` + plain destination `WritePlan` + `put` (`n !== s`) |
| Loaded step | *consumes* `heldAbsence` via interim `absenceHold` | *consumes* decoded `PortableAbsence` → `absenceTable.nullStores` + plain `Hold`/`Mutate` |
| Abstract, Z3 | *consume* `absenceOf` | *consume* `CompiledWrite.plan` (`nullStorageDisposition`, `nullStores`) + residual field/enclosing Schema obligations (`SomeOnly`) |
| SQL, Drizzle | *consume* `absenceOf` | *consume* `CompiledWrite.plan` (`nullStorageDisposition`, `nullStores(…, 'fresh')`), declining unlowerable checks by name |

### 10.4 Refusal, occurrence, and attribution

`stepDriver` produces item 75's authoritative `StepCompletion` and stage-discriminated `RefusalOccurrence` (zero competing schema). Public readers project via `ProjectWhy`; Abstract, Z3, migration proofs, and temporal diagnostics classify via item 75's claim classifiers (`TransitionKeepsSchema`, `MigrationNeverRefuses`, `AbstractCheckClaim`). Held by §7.5 cases 12, 26, 27, and 36.

### 10.5 Read forms, equality, and the domain of an answer (row 296 boundary)

- **Logical evaluation:** `Guard`, `Evaluate`, and `Emit` consume row 296's recursive `DeepReadPlan` (`heldRead.ts`), populating slots exclusively with `LogicalValue` (or `DeleteToken` / `Refusal`).
- **Stored equality (`sameStored`):** Differential agreement of final stored states, emitted records, and observed write payloads consumes `sameStored`, never logical `same`.
- **Ambiguous union readability:** `TakeState` checks stored admission; term evaluation refuses ambiguous whole-union reads by name; `covers` and proof readers exclude ambiguous union values via row 296's shared ambiguity function and never infer readability from `TakeState`. Held by §7.5 cases 19–21.

### 10.6 Observed writes, mutation identity, and changed-target production

The **producer** of `changed` targets (`writes`) and deferred `notices` (`{ write, before, after }`) is owned by `stepDriver`'s `Mutate` gate under the `!Object.is(working, working')` + `Hold` reference-preservation contract (§2.3), with `notices` released solely by `Complete` on `Done` and `noop` identity (`Object.is(result.state, given)`) preserved when `Object.is(working, before) && standsAsGiven(given)`. Held by §7.5 cases 10, 11, 20, 28, 29, and 30.

**How agreement is held across all seams.** By construction where readers share one module (`planStep`, `stepDriver`, Effect-free structural checks, `absenceTable.ts`, item 75's sealed `TransitionObligations`/`CompiledWrite`/`RefusalOccurrence`); by the byte-identical compiler differential (Gate 1 probe corpus, Gate 2 full corpus); by item 74's per-instruction laws (§5.8) and §7.5's 36-case adversarial matrix with mutations; by item 78 (b)'s independent `test/spec/` specification step; and by compile-time negative tests plus the driver zero-cast census.

## 11. Round 3 Disposition Table

All 7 findings from Codex Round 3 ([design-review-step-3-codex-2026-12-21.md](./metakit/probes/design-review-step-3-codex-2026-12-21.md)) and the cross-design alignment items from Item 75's Round 3 review ([design-review-construction-3-codex-2026-12-21.md](./metakit/probes/design-review-construction-3-codex-2026-12-21.md) R3-H3, R3-L3) are accepted and closed in Round 4. (Round 1 and Round 2 disposition tables are preserved in git at `7c3126bdf` and `d8610204b`.)

| Round 3 Finding | Verdict | Resolution in Round 4 |
| --- | --- | --- |
| **R3-H1.** Non-empty owner list does not establish root admission (`at: []`) | **Accepted & closed** | Replaced `owners: NonEmptyReadonlyArray` and `keeps.length === 0` with item 75's single sealed `TransitionObligations` carrier requiring `RootAdmission` at `at: []` + `additionalOwners` in placement order; `planLoadable` rejects both empty and child-only `keeps` with `MissingAdmission`; machine root-only admission vs arm dispatch preserved (§1, §2.1, §2.2, §4.4, §7.5 #23–#25, §10.2). |
| **R3-H2 (+ Item 75 R3-H3).** All `Impossible` writes scheduled at `Variant`; obsolete `nullVerdict`/`fits` retained | **Accepted & closed** | `ScheduledWrite` retains sealed `CompiledWrite` atomically and interprets `WritePlanKind` at its assigned `WriteOrder` stage (`Impossible(UnwritableVariant)` at `Variant`; `Impossible(UnsupportedDestination)` at build time or runtime `Hold`, so `MissingParent` wins first); replaced every `nullVerdict`/`fits` reference with `absenceTable.nullStorageDisposition` (`'declared' \| 'deferred' \| 'refused'`) + explicit residual field/enclosing Schema obligations (`SomeOnly`) (§2.1, §2.2, §2.5, §2.6, §5.8, §7.5 #26–#27). |
| **R3-H3.** `sameStored` on `Mutate` conflicts with `!Object.is`, O(log n) keyed patches, and byte-identical `n !== s` | **Accepted & closed** | Recorded explicit 4-part decision: `!Object.is(working, working')` paired with a shared `Hold` reference-preservation contract governs `ChangeDecision`, `changed` targets, deferred `notices`, and row 291 B `noop` identity (zero behavioral break, O(log n) keyed patches preserved, byte-identical `n !== s` exact); `sameStored` governs cross-reader stored-value agreement, commutativity, and kept views (§0, §1, §2.3, §2.5–§2.7, §5.4, §5.8, §7.5 #20, #28–#30, §10.6; Decision 297). |
| **R3-M1 (+ Item 75 R3-H3/L3).** Missing private constructors, unlinked same-kind slots, split `CompiledWrite` fields, competing `StepCompletion`/`RefusalOccurrence` | **Accepted & closed** | Added `private constructor()`, `#brand`, and frozen snapshotted internals to `StepPlan`, `ScheduledWrite`, `EmitScopePlan`, `EmitFieldBinding`, `WriteSlotRef`, `EmitFieldSlotRef`; bound producer-owned slots directly to sealed `CompiledWrite` inside `ScheduledWrite` and scoped `EmitFieldBinding` inside `EmitScopePlan`; stated honest static/builder/runtime guarantee boundaries; adopted item 75's authoritative `StepCompletion` and stage-discriminated `RefusalOccurrence` directly (§2.1, §2.4, §2.7, §2.9, §7.5 #31–#33, #36). |
| **R3-M2.** Theorem 1C omitted raw-call admission; `Config` assumed pre-admission env; early-exit conditions overstated as iff | **Accepted & closed** | Phase-indexed `Config_0..p` before/after `Input`, `Supplied`, and `TakeState` (§5.1); split Theorem 1C into compilation admissibility, raw-call boundary agreement (all invalid/hostile raw inputs), and admitted execution agreement (§5.4); restated early-exit premises as six *sufficient* conditions (adding termination with modeled outcomes) (§5.4, §7.5 #34–#35). |
| **R3-M3.** Gate 1 differential corpus and p95/noise timing rules unsettled; pre-Row-296 escape hatch | **Accepted & closed** | Fixed Gate 1 differential to the named versioned representative probe corpus and Gate 2 to the full lowering suite + examples; defined immutable baseline SHA, binding median thresholds (≤ 1.01 compiled, ≤ 1.05 reference), diagnostic p95 (> 1.15 triggers investigation/rerun), and IQR > 3% inconclusive-rerun rule; removed pre-Row-296 escape hatch from Gate 0 (§7.1–§7.2; Decision 297 D). |
| **R3-L1.** Wave 1 initial vs confirming review status; tracked workstream & seam-map refresh | **Accepted & closed** | Distinguished completed initial Wave 1 review (`3d481703d`) and landed fixes (`e653971e0`) from the outstanding Wave 1 confirming review (`reviews.md`, `metakit-PLAN.md:217`); kept `workstreams/W12/item-76.md` and `seams.md` refreshes explicitly tracked for the approval commit (Header, §6, §8, §12; Decision 297 F). |

## 12. Remaining open questions

Only genuinely undecided questions remain here (decisions settled in row 297 A–F are recorded in §1 and [decisions/297.md](./metakit/decisions/297.md)):

1. **Two concrete algebras or one (after row 296 and item 75).** The reference and plain algebras still differ in how stored `Option`s and whole-state checks are represented. Collapsing them into one concrete runtime remains a separate decision once row 296 and item 75 land; this note assumes two, held by §5.8's laws.
2. **Public visibility of `StepPlan`.** Internal throughout the first and second halves; exposing a read-only plan inspector to external hosts/visualizers is a separate published-API decision.
3. **Companion workstream and seam-map status refresh (tracked for approval commit).** Upon Codex Round 4 `Adopt`, refresh `docs/design/metakit/workstreams/W12/item-76.md` (dropping its stale `residualize` paragraph) and `packages/metakit/docs/seams.md` (correcting the machine door cell to *consumes* `dispatched` and adding `prove/implementsEmits.ts` and `mutantEquivalenceGoals.ts` as `#906` entries until half 2 closes them).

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
