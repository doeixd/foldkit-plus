# MetaKit: one step plan, read by every reader (W12 item 76)

A design note for [W12 item 76](./metakit/workstreams/W12/item-76.md), decided in [row 297](./metakit/decisions/297.md) (amending [row 293](./metakit/decisions/293.md) C and D and [row 294](./metakit/decisions/294.md) E and I), aligned with [row 296](./metakit/decisions/296.md) (equality congruence, `#904`), [row 298](./metakit/decisions/298.md) (closed obligation algebra and pre-code admission), and [W12 item 75](./metakit-construction-DESIGN.md) (Round 6 unified revision, §4.4 authoritative shared executable contract). It specifies how a step's stages are represented once as a sealed phased plan, driven by one frame-threading driver, specialised into the compiled and loaded steps, and proved sound across exact, over-approximating, and staged readers.

**Status (2026-12-21).** Round 6 revision, decided in [row 297](./metakit/decisions/297.md) and revised in one unified lockstep pass with Item 75 Round 6 ([metakit-construction-DESIGN.md](./metakit-construction-DESIGN.md) §4.4) and Decisions [293](./metakit/decisions/293.md) and [297](./metakit/decisions/297.md), closing the sole remaining Medium finding (R5-M2; 0 Highs) and keeping R5-L1 accurately tracked from Codex's joint Round 5 confirming review ([design-review-items75-76-5-codex-2026-12-21.md](./metakit/probes/design-review-items75-76-5-codex-2026-12-21.md), commit `868c826c5`, verdict *Adopt with changes*, confirming 12/12 shared-contract agreement; complete disposition in §11), following Round 1 ([design-review-step-codex-2026-12-21.md](./metakit/probes/design-review-step-codex-2026-12-21.md), `7c3126bdf`), Round 2 ([design-review-step-2-codex-2026-12-21.md](./metakit/probes/design-review-step-2-codex-2026-12-21.md), `d8610204b`), Round 3 ([design-review-step-3-codex-2026-12-21.md](./metakit/probes/design-review-step-3-codex-2026-12-21.md), `b2f8f82e3`), and Round 4 ([design-review-step-4-codex-2026-12-21.md](./metakit/probes/design-review-step-4-codex-2026-12-21.md), `868c826c5`). **Current codebase state (HEAD `260c00785` / `868c826c5`):** the initial Wave 1 Codex review (`3d481703d`) completed and `#922`, `#923`, `#924`, `#919` (start-copy blame), and `87f2a7372` (`transitionAssemble.ts` + `transitionPreserve.ts`) landed in committed source; `87a6ee2af` recorded the Wave 1 confirming review ([fix-soundness-review-wave1-confirm-codex-2026-12-21.md](./metakit/probes/fix-soundness-review-wave1-confirm-codex-2026-12-21.md)) finding 3 remaining Highs whose follow-up fixes and clean confirming review remain a Gate 0 prerequisite (§7.2). **No item 76 production code or step 0 probe has started:** step 0 waits on Gate 0 (§7.2). The realizable cross-class lexical `planIdOf*` ownership protocol (including positive same-plan consumption and negative same-emit swapped-field / cross-plan / constructor-recovery / frozen-prototype tamper checks) and scalar-root `-0 → 0` / `NaN` predicate divergence were verified by a standalone Node JS probe (21/21 assertions). Historical probe outputs from 2026-12-19 (`c9169d914`) and 2026-12-21 (`095d3eeae`) are preserved with their commit identifiers in the Appendix. Claims marked *by reading* were verified against committed source at HEAD `260c00785` / `868c826c5` without executing tests.

Measures are the project's ("What a delegated judgement aims for", root `AGENTS.md`): the best design, not the smallest change; correct by construction before checked; state the seams.

## 0. The problem, and the idea

A step is a fixed sequence of eight stages (`StepOrder`: `Input`, `Supplied`, `State`, `Guard`, `WriteValues`, `EmitValues`, `Writes`, `Written`) and five per-write substages (`WriteOrder`: `Variant`, `InsideOption`, `MissingParent`, `Hold`, `Mutate`) in `writeStepOrder.ts`.

**What exists at `260c00785`.** The *order* tables (`StepOrder`, `WriteOrder`, `CheckingStages`) and refusal-reason vocabulary (`refusalReasons.ts`, `#898`) already exist once, and Wave 1 patched four acute soundness bugs in place (`#922`, `#923`, `#924`, `#919` blame) plus `87f2a7372` (`transitionAssemble.ts` + `transitionPreserve.ts`; 3 remaining Highs from `87a6ee2af` in flight). What is still written independently several times is the *operational meaning and reachability control* of each stage (`#906`, `#887`):

- the reference (`transitionStep.ts`: `stages`, `writeOne`, `admission`, `putAt`);
- the compiled step (`compileLower.ts`: `lowerStep`, `compileLowerWriteChecks.ts`) printing JavaScript over an Effect-free runtime (`lowered*.ts`, including the remaining absence decision copy in `loweredHold.ts`, `#887`);
- the loaded step (`interpreterLoad.ts`), running an interim adapter (`keptStage`, `refusedOf`, `absenceHold`, `admittedStage`) written to be deleted;
- `Machine.each`'s row patch (`machineEachFold.ts`: `writeStepRefusal`, `patchElement`'s `emitsBeforeWrites` precedence) and its compiled counterparts (`compileRows.ts`, `loweredRows.ts`, `loweredWritten.ts`);
- the execution-modeling proof readers: Abstract (`abstract/stepCheck.ts`, `abstract/afterWrites.ts`), Z3 (`prove/transition.ts`), emit contracts (`prove/implementsEmits.ts`), and mutant equivalence (`mutantEquivalenceGoals.ts`), each encoding its own write preconditions, parent updates, and stage control.

Wave 1 proved why shared order tables alone do not prevent false proofs: `#922` occurred even though `abstract/stepCheck.ts` and `prove/transition.ts` had the writes in order, because their symbolic control hoisted later structural assumptions across earlier writes. Simply handing a reader plan *data* without the driver's execution control lets the same class of bug return.

**The idea.**

1. **A sealed, phased `StepPlan` (`SEAL` + `#planId` runtime authority) consuming Item 75 §4.4 verbatim.** One function, `planStep`, is the only *step-execution* code that walks `StepOrder` and `WriteOrder` to sequence a step (metadata/wire/printer readers still read the stage vocabulary without executing steps). `planStep` accepts only Item 75's sealed `ExecutableTransition` (which carries sealed `TransitionObligations` with mandatory `RootAdmission` at `at: []`, distinct from intermediate `PartialObligations` on sealed `TransitionPart`) or `planLoadable` (which requires a verified `at: []` root owner). Each `BoundWriteStep` holds Item 75's sealed `BoundWrite` (`equation`, `variant`, `plan`) as an indivisible reference. Build/profile-unsupported destinations are refused at build/`Compile`/`encodeLoadable` time before execution; the sole executable `WritePlan.Impossible` is `UnwritableVariant`, which refuses at `WriteOrder[0] = 'Variant'` (matching `writeStepChecks.ts:31`; zero `Impossible` refusals occur at `Hold`).
2. **One frame-threading driver (`stepDriver`) owns every control transition.** The driver threads a phase-indexed execution frame (`Frame`) and an append-only store of guarded terminal outcomes (`Terminals`). Every gate — including structural checks and **refusing mutation** (`Mutate`) — returns self-contained guarded refusals (frozen under the path condition at that gate, carrying Item 75 §4.3–4.4's authoritative `RefusalOccurrence` with `OccurrenceSite` and `nestedProvenance`) *and* a narrowed continuing `Frame`. Emit scopes explicitly split enabled, skipped, and condition-refusing executions and explicitly rejoin them so branch assumptions never leak.
3. **Clear mutation identity vs cross-reader stored equality (including scalar-root `-0 → 0` and `NaN`).** Per-mutation change detection (`ChangeDecision`), changed targets (`writes`), deferred `onWrite` notices (`WriteNotice<S>`), and row 291 B `noop` identity follow **reference identity (`!Object.is(working, working')`)** backed by an explicit `Hold` reference-preservation contract — preserving O(log n) keyed patches, signed-zero and omission sensitivity, and zero behavioral break. For whole-state writes (`target.length === 0`, which admit scalar roots such as `-0 → 0` and `NaN`) or whenever `obligations.root` can admit a non-object value, the compiler emits `!Object.is(n, s)` (`!Object["is"](n, s)`, zero new runtime imports; landed as a targeted pre-Gate-1 fix in `compileLower.ts:281`); for `target.length > 0` on provably object-only roots, `n !== s` is provably identical to `!Object.is(n, s)`. Structural **`sameStored`** governs cross-reader stored-value agreement, commutativity, and kept views.
4. **Clean cross-design boundaries (zero parallel definitions).** Item 75 §4.4 (and row 298) is the **sole authoritative owner** of `RootAdmission`, `TransitionObligations`, `PartialObligations`, `BoundWrite`, `WritePlan`, `Absence`/`nullStores`/`nullStorageDisposition`, `Checked<S>`, `StepCompletion<S, E>`, `WriteNotice<S>`, `RefusalOccurrence` (`OccurrenceSite` + `nestedProvenance`), and claim classifiers. Row 296 owns the logical evaluation domain, recursive read plans, destination-only storage reconstruction, `sameStored` vs logical `same`, and union-read ambiguity. Item 76 consumes both verbatim without duplicating or re-deriving any of them.

## 1. The decisions (row 297, refined through Round 6)

1. **Sealed phased `StepPlan` (`SEAL` + frozen prototypes + lexical `planIdOf*` runtime authority) consuming Item 75 §4.4 verbatim (`stepPlan.ts`).** Every plan and slot class (`StepPlan`, `BoundWriteStep`, `EmitScopePlan`, `EmitFieldBinding`, `WriteSlotRef`, `EmitFieldSlotRef`) has compile-time `private constructor()` + ECMAScript `#brand` AND runtime module-private `SEAL: unique symbol`, `Object.freeze(Cls.prototype)` at module load, and per-class lexical `planIdOf*` checking closures (blocking JS `new (instance.constructor)(...)` constructor recovery, prototype-descriptor replacement, cross-plan slot substitution, and same-emit swapped-field substitution across `(planId, writeIndex)` and `(planId, emitIndex, fieldIndex)`) plus frozen snapshotted internals. `StepPlan` consumes Item 75's sealed `TransitionObligations` (mandatory `RootAdmission` at `at: []` + `additionalOwners` in placement order, distinct from intermediate `PartialObligations` on `TransitionPart`; rejecting empty and child-only loadables with `MissingAdmission`), sealed `BoundWrite` (`equation`, `variant`, `plan`) atomically inside producer-owned `BoundWriteStep`s (build/profile-unsupported destinations refused before execution; sole executable `Impossible(UnwritableVariant)` refusing at `WriteOrder[0] = 'Variant'`), and scoped `EmitScopePlan` subprograms (§2.1, §2.2).
2. **One frame-threading driver (`stepDriver.ts`).** Threads a phase-indexed symbolic execution frame (`Frame`) and immutable accumulated terminals (`Terminals`) across four control primitives: **Gate** (returning guarded terminals + continuing frame), **Collect**, **Scoped Emit + Join**, and **Refusing Mutation (`Mutate`)** (§2.3).
3. **Explicit mutation-change and identity protocol (including scalar-root `-0 → 0` and `NaN`).** `ChangeDecision` at `Mutate` is `!Object.is(working, working')` paired with a shared `Hold` reference-preservation contract (scalars by `Object.is`, `'keep'` absences return `previous`, null/delete on absent key returns `working`, matching sets return `previous`, keyed no-ops return `previous`, fresh records/lists allocate consistently across reference and lowered). The compiler emits `!Object.is(n, s)` (`!Object["is"](n, s)`, zero new imports; pre-Gate-1 fix in `compileLower.ts:281`) for `target.length === 0` or non-object-admitting roots, and provably identical `n !== s` for `target.length > 0` on provably object-only roots. `sameStored` governs cross-reader stored-value agreement, commutativity, and kept views — never whole-state comparison inside `Mutate` (§2.3, §2.6, §2.7, §4.2).
4. **Nominally separated carriers (`StepAlgebra`) with honest static/builder/runtime boundaries.** Clearly states what TypeScript enforces statically (`private constructor()`, `#brand`, cross-kind slot separation, `TransitionPart` rejection), what the private builder guarantees by construction (1-to-1 producer-owned write slots, scope-local emit field slots), and what runtime `SEAL` + `#planId` + `#brand in` checks, censuses, and hostile-JS runtime tests enforce (§2.1, §2.4, §2.9).
5. **Complete five-part admission (`Admit`) and root-only machine admission.** `Admit` owns read-once snapshotting (`taken`), stage/place preservation, `decoded`, all recorded `admits` predicates, and snapshot binding for both `Input` and `Supplied`, trusted and received. `TakeState` and `Check` both read the single `plan.obligations` carrier (`RootAdmission` at `[]`, then `additionalOwners`). Machine admission is root-only (`Machine.check`), with arm-local owners enforced at dispatch (§2.2).
6. **Explicit Row 296 boundary and `nullStorageDisposition` (no `nullVerdict`/`fits`).** Term evaluation produces recursive logical values; `Hold` + `Mutate` reconstruct destination storage from `BoundWrite.plan` alone using `absenceTable.nullStores` and `nullStorageDisposition` (`'declared' | 'deferred' | 'refused'`, never `'fits'`); proof readers discharge residual field and enclosing Schema obligations (`SomeOnly`, struct filters) on every reachable stored candidate or answer `Unknown`; `TakeState` admission never implies whole-value union readability (§2.6).
7. **Verbatim consumption of Item 75 §4.4's `StepCompletion<S, E>`, `WriteNotice<S>`, `RefusalOccurrence`, `OccurrenceSite`, and claim classifiers.** Item 76 defines zero competing completion or occurrence types or fields (`no exprSite`, `no nested`, `no optional fieldIndex`); it produces Item 75 §4.4's exact `StepCompletion<S, E>` carrying `RefusalOccurrence` (`site: OccurrenceSite` constructed via `Site.*`, `nestedProvenance`) and projects each reader's public API from it (§2.7).
8. **No data-only escape hatch for execution-modeling proof readers.** `Abstract`, `Prove.transition`, `prove/implementsEmits.ts`, and `mutantEquivalenceGoals.ts` all consume guarded outcomes and reachability from the symbolic `stepDriver`. `Machine.each` shares emit-vs-write precedence inside the row-step subprogram (§3).
9. **Staged compilation under a raw-call + admitted-call denotation law.** Two-pass code algebra (resolve in diagnostic order, then print in execution order) gated byte-identically against the pre-Gate-1 repaired `compileLower.ts`, proved by Theorem 1C covering both raw-call admission boundaries and admitted execution (including scalar-root `-0 → 0` and `NaN` via `!Object.is(n, s)`), with six *sufficient* premises for early exit from delayed evaluation (§4.2, §5.4).
10. **Unambiguous three-gate schedule and vertical step 0 probe.** Strict separation between Gate 0 (prerequisites to start step 0: confirming Codex Round 6 `Adopt`, Wave 1 follow-up + clean confirming review, pre-Gate-1 `compileLower.ts:281` `!Object.is(n, s)` fix, settled Row 296, item 78 (b), and item 75 Round 6 `Adopt` + contracts), Gate 1 (vertical probe over a named versioned probe corpus + both bundlers + explicit median pass / p95 diagnostic / IQR noise-inconclusive rules), and Gate 2 (full lowering corpus byte-identical + all 39 adversarial matrix cases) (§7).

## 2. The plan, the execution frame, the driver, and the algebra

### 2.1 Sealed phased `StepPlan` (`SEAL`, frozen prototypes, and lexical `planIdOf*` runtime authority) and honest construction invariants

A flat `ReadonlyArray<Instruction>` cannot rule out malformed sequences (a `Put` without a `Hold`, a `Hold` reading another write's slot, an emit field read outside its emit scope, or `Check` before `Settle`). Moreover, TypeScript erases `private constructor()`, and JavaScript private field names (`#planId`) are lexically scoped per declaring class (so checking `slot.#planId === plan.#planId` across two different classes throws `TypeError`; Codex R5-M2). Round 6 closes this with a **realizable JS lexical ownership protocol** verified in Node: each declaring class installs a module-private `planIdOf*` closure from its own `static { ... }` lexical scope (and freezes `Cls.prototype`), while every constructor checks a module-private, non-exported `SEAL: unique symbol` and all required identity coordinates:

| Product | Required runtime identity checks |
| --- | --- |
| **Write slot (`WriteSlotRef`)** | Plan identity (`planIdOfWriteSlot(slot) === expectedPlanId`) AND `slot.writeIndex === expectedWriteIndex` |
| **Emit-field slot (`EmitFieldSlotRef`)** | Plan identity (`planIdOfEmitFieldSlot(slot) === expectedPlanId`), `slot.emitIndex === expectedEmitIndex`, AND `slot.fieldIndex === expectedFieldIndex` |
| **Scheduled product (`BoundWriteStep`, `EmitFieldBinding`, `EmitScopePlan`, `StepPlan`)** | Authentic sealed bound product (`isBoundWrite` / `isObligations`) AND matching producer-owned slots verified by `planIdOf*` and exact position indices |

```ts
// stepPlan.ts (new): sealed construction boundary; no constructor exported publicly
const SEAL: unique symbol = Symbol('metakit/stepPlan/seal') // module-private, never exported, never stored on `this`

// Module-private identity extractors installed by each declaring class's own lexical `static {}` scope (R5-M2)
let planIdOfStepPlan!: (u: unknown) => symbol | undefined
let planIdOfWriteSlot!: (u: unknown) => symbol | undefined
let planIdOfEmitFieldSlot!: (u: unknown) => symbol | undefined
let planIdOfEmitFieldBinding!: (u: unknown) => symbol | undefined
let planIdOfEmitScope!: (u: unknown) => symbol | undefined
let planIdOfBoundWriteStep!: (u: unknown) => symbol | undefined

export class WriteSlotRef {
  readonly #writeSlotBrand = true
  readonly #planId: symbol
  readonly writeIndex: number
  private constructor(seal: symbol, planId: symbol, writeIndex: number) {
    if (seal !== SEAL) throw new InvalidDefinitionError('WriteSlotRef: unauthorized direct construction')
    this.#planId = planId
    this.writeIndex = writeIndex
    Object.freeze(this)
  }
  static {
    Object.freeze(WriteSlotRef.prototype)
    planIdOfWriteSlot = u =>
      typeof u === 'object' && u !== null && #writeSlotBrand in u ? u.#planId : undefined
  }
}

export class EmitFieldSlotRef {
  readonly #emitFieldSlotBrand = true
  readonly #planId: symbol
  readonly emitIndex: number
  readonly fieldIndex: number
  private constructor(seal: symbol, planId: symbol, emitIndex: number, fieldIndex: number) {
    if (seal !== SEAL) throw new InvalidDefinitionError('EmitFieldSlotRef: unauthorized direct construction')
    this.#planId = planId
    this.emitIndex = emitIndex
    this.fieldIndex = fieldIndex
    Object.freeze(this)
  }
  static {
    Object.freeze(EmitFieldSlotRef.prototype)
    planIdOfEmitFieldSlot = u =>
      typeof u === 'object' && u !== null && #emitFieldSlotBrand in u ? u.#planId : undefined
  }
}

export class EmitFieldBinding {
  readonly #emitFieldBindingBrand = true
  readonly #planId: symbol
  readonly fieldIndex: number
  readonly name: string
  readonly slot: EmitFieldSlotRef // invariant enforced in constructor: (planId, emitIndex, fieldIndex) all match
  readonly node: Node.Node
  private constructor(
    seal: symbol,
    planId: symbol,
    emitIndex: number,
    fieldIndex: number,
    name: string,
    slot: EmitFieldSlotRef,
    node: Node.Node,
  ) {
    if (seal !== SEAL) throw new InvalidDefinitionError('EmitFieldBinding: unauthorized direct construction')
    if (
      planIdOfEmitFieldSlot(slot) !== planId ||
      slot.emitIndex !== emitIndex ||
      slot.fieldIndex !== fieldIndex
    ) {
      throw new InvalidDefinitionError('EmitFieldBinding: slot (planId, emitIndex, fieldIndex) mismatch')
    }
    this.#planId = planId
    this.fieldIndex = fieldIndex
    this.name = name
    this.slot = slot
    this.node = node
    Object.freeze(this)
  }
  static {
    Object.freeze(EmitFieldBinding.prototype)
    planIdOfEmitFieldBinding = u =>
      typeof u === 'object' && u !== null && #emitFieldBindingBrand in u ? u.#planId : undefined
  }
}

export class EmitScopePlan {
  readonly #emitScopeBrand = true
  readonly #planId: symbol
  readonly emitIndex: number
  readonly tag: string
  readonly when: Option.Option<Node.Node>
  readonly fields: ReadonlyArray<EmitFieldBinding> // producer-owned field slots scoped to this emit
  private constructor(seal: symbol, planId: symbol, emitIndex: number, /* frozen snapshotted fields */) {
    if (seal !== SEAL) throw new InvalidDefinitionError('EmitScopePlan: unauthorized direct construction')
    /* verify every fields[i] has planIdOfEmitFieldBinding === planId, fieldIndex === i,
       planIdOfEmitFieldSlot(fields[i].slot) === planId, slot.emitIndex === emitIndex, slot.fieldIndex === i;
       snapshot & freeze */
    this.#planId = planId
    this.emitIndex = emitIndex
    Object.freeze(this)
  }
  static {
    Object.freeze(EmitScopePlan.prototype)
    planIdOfEmitScope = u =>
      typeof u === 'object' && u !== null && #emitScopeBrand in u ? u.#planId : undefined
  }
}

/**
 * Producer-owned write schedule entry (`BoundWriteStep`, aligned verbatim with Item 75 §4.4):
 * binds one WriteSlotRef atomically to Item 75's sealed `BoundWrite` (`equation`, `variant`, `plan`)
 * — never splitting target, variant, and plan into parallel fields.
 */
export class BoundWriteStep {
  readonly #boundWriteStepBrand = true
  readonly #planId: symbol
  readonly writeIndex: number
  readonly slot: WriteSlotRef // invariant enforced in constructor: (planId, writeIndex) match
  /** Indivisible sealed product from Item 75 §4.4 (`equation`, `variant`, `plan: WritePlan`; zero prototype getters). */
  readonly write: BoundWrite<unknown, unknown, unknown, unknown>
  /** Ancestor option and nullable positions derived once from the write's target and Schema. */
  readonly options: OptionPlaces
  readonly parents: ParentPlaces
  /** False for all non-opaque plans (eliminates `DeleteToken` where impossible). */
  readonly canDelete: boolean
  /** Preserves keyed vs unkeyed lowered runtime closure split. */
  readonly keyedFamily: 'keyed' | 'unkeyed'
  private constructor(seal: symbol, planId: symbol, writeIndex: number, slot: WriteSlotRef, write: BoundWrite<unknown, unknown, unknown, unknown>, /* ... */) {
    if (seal !== SEAL) throw new InvalidDefinitionError('BoundWriteStep: unauthorized direct construction')
    if (!isBoundWrite(write)) throw new InvalidDefinitionError('BoundWriteStep: invalid BoundWrite')
    if (planIdOfWriteSlot(slot) !== planId || slot.writeIndex !== writeIndex) {
      throw new InvalidDefinitionError('BoundWriteStep: slot (planId, writeIndex) mismatch')
    }
    this.#planId = planId
    this.writeIndex = writeIndex
    this.slot = slot
    this.write = write
    /* snapshot & freeze remaining fields */
    Object.freeze(this)
  }
  static {
    Object.freeze(BoundWriteStep.prototype)
    planIdOfBoundWriteStep = u =>
      typeof u === 'object' && u !== null && #boundWriteStepBrand in u ? u.#planId : undefined
  }
}

export class StepPlan {
  readonly #stepPlanBrand = true
  readonly #planId: symbol
  /** Single sealed admission & owner carrier from Item 75 §4.4 (`root: RootAdmission` at `[]`, `additionalOwners`, `input`, `supplied`). */
  readonly obligations: TransitionObligations<unknown, unknown, unknown>
  readonly guard: {
    readonly node: Node.Node
    readonly triviallyTrue: boolean
  }
  /** Producer-owned writes: Region 3 evaluates each `w.write.equation.value.node` into `w.slot`; Region 4 applies `w` in order. */
  readonly writes: ReadonlyArray<BoundWriteStep>
  readonly emits: ReadonlyArray<EmitScopePlan>
  private constructor(seal: symbol, planId: symbol, /* frozen snapshotted fields */) {
    if (seal !== SEAL) throw new InvalidDefinitionError('StepPlan: unauthorized direct construction')
    /* verify isObligations(obligations), every writes[i] has planIdOfBoundWriteStep === planId && writeIndex === i,
       every emits[j] has planIdOfEmitScope === planId && emitIndex === j; snapshot & freeze */
    this.#planId = planId
    Object.freeze(this)
  }
  static {
    Object.freeze(StepPlan.prototype)
    planIdOfStepPlan = u =>
      typeof u === 'object' && u !== null && #stepPlanBrand in u ? u.#planId : undefined
  }
}

// Consumer-side cross-class assertions inside stepPlan.ts (never expose #planId publicly):
export const assertWriteSlotForPlan = (plan: StepPlan, slot: WriteSlotRef, expectedWriteIndex: number): void => {
  const pid = planIdOfStepPlan(plan)
  if (pid === undefined || planIdOfWriteSlot(slot) !== pid || slot.writeIndex !== expectedWriteIndex) {
    throw new InvalidDefinitionError('WriteSlotRef: forged, foreign-plan, or wrong-index slot')
  }
}
export const assertEmitFieldSlotForPlan = (
  plan: StepPlan,
  slot: EmitFieldSlotRef,
  expectedEmitIndex: number,
  expectedFieldIndex: number,
): void => {
  const pid = planIdOfStepPlan(plan)
  if (
    pid === undefined ||
    planIdOfEmitFieldSlot(slot) !== pid ||
    slot.emitIndex !== expectedEmitIndex ||
    slot.fieldIndex !== expectedFieldIndex
  ) {
    throw new InvalidDefinitionError('EmitFieldSlotRef: forged, foreign-plan, or wrong-emit/field-index slot')
  }
}
```

**Note on single representation:**
- **One obligation carrier, not two owner arrays (R3-H1):** `StepPlan` carries `obligations: TransitionObligations` once (distinct from intermediate `PartialObligations` on sealed `TransitionPart`). Both `TakeState` and `Check` (`Written`) read `plan.obligations.root` (`at: []`) followed by `plan.obligations.additionalOwners` in placement order. No parallel `admission.owners` / `check.owners` arrays exist to drift apart.
- **One write list carrying sealed `BoundWrite` (R3-M1, R4-H1):** `plan.writes` is a single ordered list of producer-owned `BoundWriteStep`s. Region 3 (`WriteValues`) evaluates `w.write.equation.value.node` into `w.slot` for every `w` in `plan.writes`; Region 4 (`Writes`) runs `WriteOrder` over the exact same `w`, reading `w.slot` and `w.write`. Because `w.slot` is bound to `w.write` and `#planId` inside `BoundWriteStep`'s `SEAL`-guarded constructor, there is no separate evaluation-slot table whose slot 0 could be paired with write 1 or substituted from another plan.
- **Private lowering:** An internal private helper inside `stepPlan.ts` may optionally lower a validated `StepPlan` into a compact execution vector for hot-path concrete dispatch without ever exposing an unchecked instruction-array constructor.

**Eligibility and `Impossible` write scheduling (verbatim with Item 75 §4.4; R4-H1):**
- **Root admission required:** `planStep` accepts only Item 75's sealed `ExecutableTransition` (which guarantees `obligations.root: RootAdmission` at `at: []`, enforced inside `RootAdmission`'s constructor). Passing a sealed intermediate `TransitionPart` (carrying `PartialObligations`, lacking root admission) or an unbound `WriteEquation` is a compile-time error and throws `InvalidDefinitionError` at runtime. `planLoadable(loadable)` validates that `definition.keeps` contains an owner at `at.length === 0` — rejecting **both** empty `keeps` and child-only `keeps` (e.g., `[{ at: ['child'], check }]`) with `MissingAdmission` before any expression executes.
- **Exact `WritePlanKind.Impossible` dispatch (sole executable `Impossible` = `UnwritableVariant` at `Variant`):** `planStep` never classifies an impossible write independently and never introduces an executable `UnsupportedDestination` write plan. Build/profile-unsupported destinations are refused at build/`Compile`/`encodeLoadable` time before execution; the sole executable `WritePlan.Impossible` is `UnwritableVariant`, which refuses at `WriteOrder[0] = 'Variant'` (matching `writeStepChecks.ts:31`; zero `Impossible` refusals occur at `Hold`):

| Item 75 write state | Where handled | Outcome |
| --- | --- | --- |
| Statically invalid definition (`writeTargetsProblem`, raw `Set` destination, lift through `Option`) | Definition construction (`Transition.make` / `assemble` / `lift`) | Rejected before any `BoundWrite` or `StepPlan` exists |
| Build/profile-unsupported destination (e.g., set or nested keyed write in a profile that cannot lower/bundle it) | Build time (`Compile` / `encodeLoadable` / `resolve`) | Refused before execution (`LowerUnsupportedError` / `BundleRefusedError`); **never** emitted as an executable `WritePlan.Impossible` |
| `variant: Ok(VariantWrite)` failing on held pre-step state | Runtime `WriteOrder[0] = 'Variant'` | `Why.Unwritable({ target, detail })` at `site: Site.Writes(writeIndex, 'Variant')` |
| `plan.kind: Impossible({ _tag: 'UnwritableVariant', detail })` (and `variant: Err(detail)`) | Runtime `WriteOrder[0] = 'Variant'` | `Why.Unwritable({ target, detail })` at `site: Site.Writes(writeIndex, 'Variant')` (matching `writeStepChecks.ts:31`; earlier `Guard` or `Evaluation` refusals still win; **zero** `Impossible` refusals occur at `Hold`) |

**Honest boundary of static vs builder vs runtime guarantees (R3-M1, R4-M2):**
- *Enforced statically by TypeScript:* `new StepPlan()`, `new BoundWriteStep()`, `new EmitScopePlan()`, `new EmitFieldBinding()`, `new WriteSlotRef()`, `new EmitFieldSlotRef()`, subclassing, literal construction, outer object spreads (`{ ...plan }`, `{ ...step, write: otherWrite }`), cross-kind slot substitution (`EmitFieldSlotRef` for `WriteSlotRef`), passing `TransitionPart` to `planStep`, and passing raw values where checked/admitted carriers are due.
- *Enforced by the private builder (`stepPlan.ts`) and `SEAL` + `#planId` sealed ownership:* 1-to-1 binding between each `BoundWriteStep.slot` (`slot.writeIndex === writeIndex`) and its `BoundWrite` under one `#planId`; strict scope membership of `EmitFieldBinding.slot` (`slot.emitIndex === emit.emitIndex`) under one `#planId`; deep snapshotting and `Object.freeze` of internal arrays at plan construction so caller aliases cannot mutate targets or owners post-construction.
- *Enforced at runtime, by censuses, and by negative/differential tests:* because TypeScript erases `private constructor()`, runtime authenticity rests on the **module-private `SEAL` token** (blocking `new (instance.constructor)(...)` constructor recovery), **`Object.freeze(Cls.prototype)` at module load** (blocking `Object.defineProperty(Object.getPrototypeOf(instance), ...)` prototype tampering), **per-class lexical `planIdOf*` checking closures** (`assertWriteSlotForPlan` / `assertEmitFieldSlotForPlan`, blocking cross-plan slot substitution AND same-emit swapped-field substitution across `(planId, writeIndex)` and `(planId, emitIndex, fieldIndex)`), and **`#brand in` checks** (blocking `Object.create(proto)`, generic spreads `<T>(x: T) => ({ ...x })`, `Object.assign`, and `structuredClone`), all exercised by positive + negative hostile-JS runtime tests (§7.5 Case 39) alongside compile-time `@ts-expect-error` tests (§7.5 Case 33) and the zero-cast census on `stepDriver.ts`.

### 2.2 Single ownership with Item 75 §4.4 (and row 298) and complete admission

Item 76 never re-derives what Item 75 and Row 296 own. Each operation has exactly one authoritative owner:

| Operation | Single owner | How Item 76 consumes it |
| --- | --- | --- |
| `RootAdmission<State>` (`at: []` enforced in constructor), root-only `Machine.check`, closed `TransitionObligations` (executable) vs `PartialObligations` (intermediate on sealed `TransitionPart`) | Item 75 / row 298 (`transitionAlgebra.ts`) | `planStep` takes sealed `ExecutableTransition`; `planLoadable` requires `at: []` in `keeps` (`MissingAdmission` on empty or child-only); both `TakeState` and `Written` read `plan.obligations` |
| Bind a write equation to a destination (`BoundWrite` carrying `equation`, `variant`, and `WritePlan`: `Store \| Hold \| Impossible(UnwritableVariant)`) | Item 75's `bindWrite` / `bindLoadedWrite` (§2.3, §4.4) | `BoundWriteStep` retains sealed `BoundWrite` atomically; build/profile-unsupported writes fail before execution; sole executable `Impossible(UnwritableVariant)` refuses at `Variant` |
| Absence storage decision (`nullStores`, `nullStorageDisposition`: `'declared' \| 'deferred' \| 'refused'`, `shownAsForm`) & residual Schema obligation analysis (`SomeOnly`, enclosing filters) | Item 75's `absenceTable.ts` & Schema proof analysis | `Hold` calls `nullStores`/`nullStorageDisposition`; symbolic algebras discharge residual field & enclosing obligations on every reachable stored candidate or return `Unknown` (never treating `'declared'` as fit) |
| Stage order & exact derived metadata (`StepOrder`, `WriteOrder`, `CheckingStages`, `BeforeState`) | Item 75's `writeStepOrder.ts` | `planStep` is the sole step-execution walker of `StepOrder` and `WriteOrder` |
| Checked-state phantom & per-contract runtime marks (`Checked<S>`, `stateChecked.ts`) | Item 75 | `TakeState` and `Check` return contract-scoped `Checked` states |
| Authoritative `StepCompletion<S, E>`, `WriteNotice<S>`, `RefusalOccurrence` (`OccurrenceSite` via `Site.*` + `nestedProvenance`), `WhyFieldsFor<R>` / `VerifyAllPolicies` projections, and claim classifiers (`TransitionKeepsSchema`, `MigrationNeverRefuses`, `AbstractCheckClaim`) | Item 75 §4.3–4.4 (`refusalOccurrence.ts`, `refusalShape.ts`) | `stepDriver` produces Item 75 §4.4's exact `StepCompletion<S, E>` & `RefusalOccurrence`; proof readers classify outcomes via Item 75's claim classifiers |
| Recursive logical read plan (`DeepReadPlan`), logical domain, destination-only storage build, `sameStored` vs logical `same`, union-ambiguity exclusion | Row 296 (`heldRead.ts`, `writeHolds.ts`, `storedSame.ts`, `nodeText.ts`) | Term evaluation reads logical values; `Hold` rebuilds destination storage; `sameStored` compares stored outputs across readers (§2.6) |
| Scheduling instructions (`BoundWriteStep`, `EmitScopePlan`), phase-indexed frame evolution, gate record-then-narrow, emit scope split/join, refusal settlement, mutation change/notice protocol | **Item 76 (`stepPlan.ts`, `stepDriver.ts`)** | Every step executor and execution-modeling proof reader runs through `stepDriver` |

**Loaded plans without a live state Schema.** A loaded transition has `liveSchema: Option.none()` (`interpreterLoad.ts:355-371`). `planLoadable(loadable)` validates an `at: []` root owner in `keeps` (`MissingAdmission` on empty or child-only `keeps`), constructs sealed `TransitionObligations` and sealed `BoundWrite`s via Item 75's `bindLoadedWrite` (from `Artifact.decodeLoadable`'s receiver-verified records for untrusted bundles, or trusted build-time records from `Artifact.encodeLoadable`), and builds the same `StepPlan`. **Portable-plan equivalence law (item 74):** for every transition `t` in the loadable profile, `planLoadable(Artifact.encodeLoadable(t))` yields the same obligations, `BoundWrite` decisions, structural places, and execution outcomes as `planStep(t)`.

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
| `notices` | Region 4 (`Mutate`) | Pending write observations matching Item 75 §4.4's `WriteNotice<S>` (`{ writeIndex, target, before, after }`, conditioned on `ChangeDecision`), **never published eagerly** | Appended by `Mutate` when `ChangeDecision` holds; released to `onWrite` **only after `Check` succeeds** |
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
   Evaluates `w.write.equation.value.node` against `frame.env` (never `working`), binds `w.slot` in `frame.slots`, and records any `Refusal` in `frame.pending` with Item 75 §4.3's `RefusalOccurrence` (`site: Site.WriteValues(w.writeIndex)`, preserving `nestedProvenance` when `isRefused(refusal.cause)`).

3. **Scoped Emit Program and Explicit Join (`EmitScopePlan`):**

   ```ts
   export interface EmitBranch<Frame> {
     /** Executions where `when === true` (or `when` is `None`); runs field evaluations and pushes record. */
     readonly enabled: Option.Option<Frame>
     /** Executions where `when` succeeded with a non-`true` value (`false`, `null`, etc.); skips fields. */
     readonly skipped: Option.Option<Frame>
     /** Executions where `when` refused; refusal appended to `pending` with `site: Site.EmitWhen(emitIndex)`; skips fields. */
     readonly conditionRefused: Option.Option<Frame>
   }
   ```

   - **Step A (`openEmitScope(emit, frame) => EmitBranch<Frame>`):** Evaluates `emit.when` (if `Some`) against `frame.env`, partitioning executions into `enabled`, `skipped`, and `conditionRefused`. On `skipped` and `conditionRefused`, **no field of `emit` is ever evaluated** and no record is pushed (`#924` prevented by construction).
   - **Step B (Scoped field body, run ONLY if `Option.isSome(branch.enabled)`):** For each `field` in `emit.fields` in order, `evalEmitField(emit, field, enabledFrame)` evaluates `field.node` against `enabledFrame.env`, binds local `field.slot`, and appends any refusal to `enabledFrame.pending` with `site: Site.EmitField(emit.emitIndex, field.fieldIndex)`. Then `emitRecord(emit, enabledFrame)` appends `{ _tag: emit.tag, ...fields }` to `enabledFrame.emitted` (guarded by `emit.when === true` in symbolic algebras) and drops all `EmitFieldSlotRef`s of this emit.
   - **Step C (`joinEmitScope(emit, { enabledAfter, skipped, conditionRefused }) => Frame`):** Rejoins all surviving branches: O(1) pass-through in concrete algebras; disjoins surviving path conditions (`path_enabled ∨ path_skipped ∨ path_refused`) in symbolic algebras without leaking branch-local assumptions (`x !== 0`), keeping `pending` and ordered `emitted` branch-conditioned.

4. **Refusing Mutation (`Mutate`) and the Explicit Change/Identity Protocol (resolves R3-H3 & R4-H2):**
   Round 3 proposed recursive `sameStored(working, working')` as `Mutate`'s change predicate; Codex R3-H3 proved that conflicts with O(log n) keyed patches and fresh-record change observations. Round 4 then claimed lowered `n !== s` agreed universally with `!Object.is`; Codex R4-H2 proved a scalar-root counterexample: `!Object.is(-0, 0)` is `true` while `0 !== -0` is `false` (and symmetrically `!Object.is(NaN, NaN)` is `false` while `NaN !== NaN` is `true` for `Schema.Number`/`Schema.Unknown` roots), whereas `loweredStep.ts:61-64` handles whole-state writes with `Object.is` and `compileLower.ts:281-283` guards `writes.push` and `s = n` with `n !== s`.

   **Explicit four-part decision on stored equality vs mutation change (R3-H3, R4-H2):**
   1. **Cross-reader stored value agreement:** Governed by **`sameStored`** (Row 296 F, rule 32) — compares final states, emitted records, observed write payloads, commutativity, and kept views across readers.
   2. **Whether a mutation counts as a change (`ChangeDecision` at `Mutate`):** Governed by **reference identity (`!Object.is(working, working')`)**, preserving `pathStore.ts:193` (`setAt`), `transitionStep.ts:261` (`!same(nextState, written.success)` where `platform.ts:20` sets `same = Object.is`), and `loweredStep.ts:61-80` (`put`), paired with one shared **`Hold` + `Mutate` reference-preservation contract** across reference, plain, and compiled runtimes:
      - *Scalars (including `-0` vs `0` and `NaN`):* compared by `Object.is(held, stored)` (`Object.is(-0, 0) === false` → change detected; `Object.is(NaN, NaN) === true` → no change). In the compiled step (`compileLower.ts:281`, landed as a pre-Gate-1 soundness fix, §4.2), whenever `write.target.length === 0` (whole-state writes admitting scalar roots) OR `obligations.root` can admit a non-object value (e.g., `Schema.Number`, `Schema.Unknown`, or a union with a scalar member), the compiler emits `!Object.is(n, s)` (`!Object["is"](n, s)`, zero new runtime imports); when `write.target.length > 0` on provably object-only roots, `n` and `s` are non-null objects/arrays/tables where `n !== s` is provably identical to `!Object.is(n, s)` with zero byte overhead on object-rooted bundles.
      - *Preserved absence (`nullStores === 'keep'`):* both reference and lowered `Hold` return `previous` by reference (zero allocation → `Object.is` true → unchanged).
      - *`null` or `DeleteToken` on an absent key:* both `putAt` and lowered `put` return `working` by reference → unchanged.
      - *Held sets (`makeSetHold`):* returns existing `Set` by reference when stored members match → unchanged.
      - *Keyed lists (`Keyed`):* O(log n) structural sharing returns existing `Keyed` reference on no-op and a distinct `Keyed` reference on modification (never running O(n) `sameStored(x.toArray(), y.toArray())`).
      - *Freshly constructed records/lists (`rec.make`, `arr.append`, etc.):* both reference and lowered allocate a fresh stored object (`!Object.is`), so both report a change consistently — zero behavioral break, zero O(n) regression, 100% compatible with the pre-Gate-1 repaired `compileLower.ts`!
   3. **Whether final state identity may be reused (`noop`, row 291 B):** `Check` (`Written`) returns `given` (`Object.is(result.state, given)`) iff every write returned `working` unchanged (`Object.is(working, before)`) AND `standsAsGiven(given)` holds (`writtenStage.ts:106`, `loweredWritten.ts:76-79`).
   4. **Whether a `changed` target (`writes`) or `onWrite` notice is owed:** Owed for write `i` iff write `i`'s `Mutate` had `ChangeDecision = !Object.is(working, working')` (and for `onWrite`, released only after `Check` succeeds).

   All four `Mutate` outcomes in `GateResult<Frame, Terminal>`:

   | Case | Condition | Outcome in `GateResult` |
   | --- | --- | --- |
   | **Root deletion refusal** | `stored` is `DeleteToken` (`Absent`, only reachable when `w.canDelete === true`) and `target.length === 0` | **Refuses** `Why.Unwritable({ target: [], detail: 'cannot be deleted: write the whole value' })` at `site: Site.Writes(writeIndex, 'Mutate')`. |
   | **Held-collection / path-store refusal** | `setAt` / keyed rewrite propagates a `Refusal` (e.g., `duplicate-key`, `keyedList.ts:293-301`) | **Refuses** `Why.Evaluation({ refusal })` at `site: Site.Writes(writeIndex, 'Mutate')`. |
   | **Unchanged write (`ChangeDecision = false`)** | `null` or `DeleteToken` onto an already-absent key, OR `Object.is(working, working')` holds under the `Hold` reference-preservation contract | **Continues** with `working` unchanged; appends **nothing** to `frame.changed` or `frame.notices`. |
   | **Changed write (`ChangeDecision = true`)** | `removeAt` deletes a present key, OR `setAt`/`put` returns `working'` with `!Object.is(working, working')` | **Continues** with `working := working'`; appends `target` to `frame.changed` and `{ writeIndex, target, before: working, after: working' }` (`WriteNotice<S>`) to deferred `frame.notices`. |

   For symbolic algebras, `ChangeDecision` is a path-conditioned symbolic predicate (never a host boolean), and `working'` updates the symbolic state map (`afterWrites` / `parentValueAt`) so every subsequent write's `InsideOption`, `MissingParent`, `Hold`, `Mutate`, and final `Check` read the post-write working state.

**`Settle` and `Check` (`Written`):**
- `Settle` gates on `frame.pending`, terminating with the **first** refusal in `StepOrder` (`WriteValues` `0..n-1`, then `EmitValues` `0..m-1`, condition before fields), preserving `nestedProvenance` for child `Refused`.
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
    write: BoundWriteStep,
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

  // Region 4: Ordered Writes (sealed `BoundWriteStep` -> `BoundWrite`) & Final Check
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
    obligations: StepPlan['obligations'],
    writes: ReadonlyArray<BoundWriteStep>,
    frame: C['frame'],
  ) => GateResult<C['frame'], C['terminal']>

  // Finalization (returns Item 75 §4.4's `StepCompletion<S, E>` for concrete/plain algebras)
  readonly complete: (
    surviving: Option.Option<C['frame']>,
    terminals: C['terminals'],
  ) => C['completion']
}
```

Terms remain per reader (row 297 C): `guard`, `evaluateWrite`, `openEmitScope`, and `evalEmitField` delegate expression evaluation to the reader's own term evaluator. Structural write checks (`variant`, `insideOption`, `missingParent`) live in one Effect-free leaf module reading `BoundWriteStep` (`w.write.variant`, `w.options`, `w.parents`): reference and plain call it directly, code prints calls to it, and symbolic algebras encode its data.

### 2.5 Observations per instruction

| Instruction | Continues on | Other blocks refuse / branch as |
| --- | --- | --- |
| `Admit` (`Input` / `Supplied`) | snapshot passes `taken`, `decoded`, and `admits` | `Input` / `Supplied`, `Unreadable({ stage, at, kind })`, `Unavailable({ stage, at })` |
| `TakeState` | copy passes `obligations.root` (`at: []`) then `additionalOwners` (`Checked`) | `State({ at })`, `Unreadable({ stage: 'State', at, kind })`, `Unavailable({ stage: 'State', at })`; **never `Invalid`** |
| `Guard` | strictly `true` | `Guard({ answer: false \| null })` for false/null/undefined; `GuardRefused({ refusal })` for refusal or non-boolean (`site: Site.Guard()`) |
| `Emit` (`openEmitScope`) | `when === true` enters `enabled` (runs fields, pushes record) | non-refusing `when !== true` enters `skipped` (fields skipped); refusing `when` enters `conditionRefused` (collected with `site: Site.EmitWhen(emitIndex)`, fields skipped) |
| `Settle` | `pending` is empty | first pending refusal in `StepOrder`: child's own `Refused` (preserving `nestedProvenance`) or `Evaluation({ refusal })` |
| `Variant` (`WriteOrder[0]`) | `w.write.variant` passes on `frame.env.before` AND `w.write.plan.kind` is not `Impossible(UnwritableVariant)` | `Unwritable({ target, detail })` at `site: Site.Writes(writeIndex, 'Variant')` (handles both runtime variant mismatch and sole executable `Impossible(UnwritableVariant)`, matching `writeStepChecks.ts:31`) |
| `InsideOption` (`WriteOrder[1]`) | no ancestor of `target` in `frame.working` is an `Option` | `Unwritable({ target, detail })` at `site: Site.Writes(writeIndex, 'InsideOption')` |
| `MissingParent` (`WriteOrder[2]`) | every ancestor of `target` in `frame.working` is present and non-null | `Unwritable({ target, detail })` at `site: Site.Writes(writeIndex, 'MissingParent')` (wins before genuinely reachable `Hold` refusals such as `null` to a required field or `duplicate-key`) |
| `Hold` (`WriteOrder[3]`) | `DeleteToken` (when `canDelete`) passes through; `Store` passes through; `Hold(plan)` reconstructs destination storage via `absenceTable.nullStores` (preserving `previous` ref on `'keep'` / matching set) | `Invalid({ origin: Write({ target }), at })` at `site: Site.Writes(writeIndex, 'Hold')` for `null` where `nullStorageDisposition` is `'refused'`; `Evaluation({ refusal })` at `site: Site.Writes(writeIndex, 'Hold')` for other hold refusals (e.g., `duplicate-key`, unportable text). **Zero `Impossible` refusals occur at `Hold`** (profile-unsupported destinations fail at build/`Compile`/`encodeLoadable` time) |
| `Mutate` (`WriteOrder[4]`) | (a) unchanged (`null`/`DeleteToken` on absent key, or `Object.is(working, working')` → `ChangeDecision = false`), OR (b) changed (`!Object.is(working, working')` → `working'`, `ChangeDecision = true`, appends `changed` & deferred `notices`) | `Unwritable({ target: [], detail })` at `site: Site.Writes(writeIndex, 'Mutate')` on root deletion (`DeleteToken` at `[]`); `Evaluation({ refusal })` at `site: Site.Writes(writeIndex, 'Mutate')` on held-collection/path-store refusal (`setAt` propagating `duplicate-key`, etc.) |
| `Check` (`Written`) | `working` passes `obligations.root` + `additionalOwners` (returning `givenState` iff `Object.is(working, before) && standsAsGiven(givenState)`); releases `notices` on `Done` | `Invalid({ origin, at })`, `Unreadable({ stage: 'Written', at, kind })`, `Unavailable({ stage: 'Written', at })` at `site: Site.Written(ownerIndex)`; discards `notices` |

*Hold outcome* remains one instruction with explicit outcome classes (stored/delete, invalid absence, other evaluation refusal); splitting it would invent an order the operation does not have.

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

### 2.7 Consuming Item 75 §4.4 verbatim (`StepCompletion<S, E>`, `WriteNotice<S>`, `RefusalOccurrence`, `OccurrenceSite`)

**Single authoritative definition (R4-M1):** [Item 75 §§4.3–4.4](./metakit-construction-DESIGN.md) is the **sole authoritative owner** of `StepCompletion<S, E>`, `WriteNotice<S>`, `RefusalOccurrence`, `OccurrenceSite` (constructed via the closed exact-shape `Site.*` constructors), `nestedProvenance`, `WhyFieldsFor<R>` / `VerifyAllPolicies` projections, and the claim classifiers (`TransitionKeepsSchema`, `MigrationNeverRefuses`, `AbstractCheckClaim`). Item 76 defines **no** parallel field list, no `exprSite` discriminant, no top-level `nested` field, and no optional emit `fieldIndex` — `stepDriver` produces and consumes Item 75 §4.3–4.4's exact types verbatim.

Successful steps allocate **no** `RefusalOccurrence`. `notices` (`ReadonlyArray<WriteNotice<S>>`) are released to `onWrite` only on `Done` after `Check` passes.

**Reader observation projections and required differential comparisons:**

| Observation | Reference public API | Compiled public API | Loaded public API | Required differential comparison (item 74 & `small-agreement`) |
| --- | --- | --- | --- | --- |
| **Step success (`state`, `emitted`)** | `Result.succeed({ state, emitted })` | `{ ok: true, state, emitted, writes }` | `Result.succeed({ state, emitted })` | `sameStored` under explicit Effect-Option ↔ plain-Option representation correspondence |
| **No-op identity** | `Object.is(res.state, given)` | `Object.is(res.state, given)` | `Object.is(res.state, given)` | Exact boolean agreement on `Object.is(result.state, given)` (row 291 B) |
| **Changed targets** | Item 75 §4.4 `StepCompletion.changed` | `res.writes` | Item 75 §4.4 `StepCompletion.changed` | Exact ordered target list agreement under `!Object.is(working, working')` + `Hold` reference-preservation contract (incl. scalar-root `-0 → 0` & `NaN`, nested signed zero, fresh equal records/lists, keyed replacements, nested options, omission, repeated writes) |
| **Observed writes (`notices`)** | `onWrite(write, before, after)` on `Done` only | Checked via instrumented internal algebra / `stepObserved` | `onWrite` on `Done` only | Ordered `WriteNotice<S>` (`writeIndex`, `target`, `before`, `after`) payloads compared via `sameStored`; verified empty on every refusal |
| **Internal refusal** | Item 75 §4.4 `RefusalOccurrence` | Instrumented internal / staged trace | Item 75 §4.4 `RefusalOccurrence` | Exact `RefusalOccurrence` equality (`reason`, exact `OccurrenceSite` via `Site.*`, `at`, `origin`, `nestedProvenance`, `detail`) |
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
   - *Plan & write products (`StepPlan`, `BoundWriteStep`, `EmitScopePlan`, `EmitFieldBinding`, `WriteSlotRef`, `EmitFieldSlotRef`):* All carry compile-time `private constructor()` + ECMAScript `#brand` AND runtime module-private `SEAL: unique symbol` (blocking `new (instance.constructor)(...)` constructor recovery), `Object.freeze(Cls.prototype)` at module load (blocking prototype-descriptor tampering), per-class lexical `planIdOf*` checking closures verifying `(planId, writeIndex)` and `(planId, emitIndex, fieldIndex)` (blocking cross-plan and same-emit swapped-field substitution), and deep-snapshotted `Object.freeze` internals so caller aliases cannot mutate targets or owners post-construction (§7.5 Case 39).
2. **Transform composition:**
   - `StepPlan` is built **only** from sealed `ExecutableTransition` (or root-verified `Loadable`), never from unplaced sealed `TransitionPart` (which carries intermediate `PartialObligations`), and consumes Item 75's single closed `TransitionObligations` carrier (preserving loaded-only, lifted, `each`, `insideState`, and `withStateSchema` obligations without ad-hoc `{ ...def }` reassembly). Machine root admission (`Machine.check`) stays cleanly separated from selected-arm obligations at dispatch.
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
3. **Set-based database target (SQL, Drizzle):** Retains its set-based `UPDATE` semantics (`State` stage empty, row 291 A; *tested* standing, row 295 F), consumes `BoundWriteStep`'s sealed `BoundWrite` structural checks and `Absence` data (deleting its direct `variantChecks` call at `sqlStatements.ts:342`), declines unlowerable `'declared'`/`'deferred'` checks by name, and maintains an explicit documented correspondence to `StepOrder`/`WriteOrder` held by SQL agreement rows.
4. **Metadata and non-executing readers** (`historyWire.ts`, `hostBatch.ts`, `semantics.md` printer, artifact/bundle decoders, observed-write fold): Do not execute steps; they legitimately consume `StepOrder`, `WriteOrder`, `CheckingStages`, `BeforeState`, `WhyFieldsFor`, and `RefusalOccurrence` projections.

| Reader | Class | Algebra | Gives up | Must keep | Half |
| --- | --- | --- | --- | --- | --- |
| Reference | Executor | concrete (Effect) | `stages`, `writeOne`, `admission`, `putAt` sequencing | snapshots, opaque terms & `DeleteToken`, Item 75 §4.4 `RefusalOccurrence`, root + owner order, `!Object.is` change + row 291 B no-op identity, deferred `WriteNotice<S>` notices | first |
| Compiled | Executor (staged) | two-pass code algebra | `lowerStep`, `compileLowerWriteChecks.ts` | build-time diagnostics & resolution order, bindings (`v0`, `h0`), plain checks, keyed/unkeyed bundle split, `!Object.is(n, s)` (whole-state/non-object roots) / `n !== s` (object-only field writes) `writes`, keyed specialisations | first |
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

1. **Resolve pass (compiler diagnostic order):** Walks `StepPlan` in `compileLower.ts`'s resolution order (`Input` → `Supplied` → `Guard` → `WriteValues` → `EmitValues` (fields then condition) → `Writes` (refusing profile-unsupported destinations at build time via `LowerUnsupportedError` — never emitting an executable `WritePlan.Impossible`) → `kept()` owners from `plan.obligations`), hoisting constants, selecting keyed vs unkeyed helpers (`w.keyedFamily`), and throwing `LowerUnsupportedError` on the first declined construct.
2. **Print pass (execution order):** Walks `StepPlan` via `stepDriver` in execution order, emitting statements referencing hoisted constants, declaring shared temporaries before the first expression, emitting `try { … } catch` around `Guard` and from `WriteValues` through `Written`, emitting `n = put(s, target, written);` followed by `if (!Object["is"](n, s)) { writes.push(target); s = n; }` (`J.not(J.invoke(J.member(J.name('Object'), 'is'), [J.name('n'), J.name('s')]))`, zero new `@doeixd/metakit/lowered` imports) whenever `write.target.length === 0` or `obligations.root` can admit a non-object value — and `if (n !== s)` when `write.target.length > 0` on provably object-only roots (provably identical to `!Object.is(n, s)`, zero byte overhead on object-rooted bundles) — and preserving the early-exit structure justified by §5.4.

**Byte-identical migration gate (reconciled with pre-Gate-1 `compileLower.ts:281` fix; R4-H2):** Current `compileLower.ts:281` emits `n !== s` unconditionally, which disagrees with `loweredStep.ts:64` and `transitionStep.ts:261` (`Object.is`) on scalar-root `-0 → 0` (`0 !== -0` is `false` while `!Object.is(-0, 0)` is `true`) and `NaN → NaN` (`NaN !== NaN` is `true` while `!Object.is(NaN, NaN)` is `false`). To preserve a clean byte-identical migration gate without enshrining that bug, the targeted 1-line `!Object.is(n, s)` fix (for `write.target.length === 0` or non-object-admitting roots, bumping `passes-js` version key) lands in `compileLower.ts:281` **as a Gate 0 prerequisite before step 0 starts**. Gate 1 then verifies byte-identical output (module source, imported helpers, declined-definition diagnostics and ordering) against the repaired `compileLower.ts` on the named representative probe corpus; Gate 2 requires byte-identical output across the **full lowering test suite and all examples** before deleting `lowerStep` and `compileLowerWriteChecks.ts` (§7.2).

### 4.3 Hash and version keys

Definition hashes are unchanged. Stored lowerings (`compileStoredLower.ts:56-82`) are keyed by definition hash and target identity. `test/version-keys.table.ts` (`passes-js`) adds `stepPlan.ts`, `stepDriver.ts`, and the code algebra module as roots (row 295 E).

### 4.4 The loaded step

A `Loadable` carries `bundle` (nodes, write targets, values, `requires`, `PortableAbsence`), `accepts`, and `keeps` (row 290, `codecVersion` 3; bumped to 4 with row 296). `Interpreter.load` calls `planLoadable(definition)` — which verifies an owner with `at.length === 0` in `keeps`, refusing both empty `keeps` and child-only `keeps` with `MissingAdmission` — binds caller-supplied operators, and returns a sealed `ExecutableTransition` whose step runs `stepDriver` over the plain algebra.

- Complete five-part admission (§2.2) replaces `interpreterLoad.ts`'s interim `admittedStage`, `keptStage`, `refusedOf`, and `absenceHold`.
- `loadables()` keeps its two forms (`vite.ts:1-15`): a loaded `ExecutableTransition` composes (lifting, `Machine.make`), whereas a compiled export is a standalone function for pages that only execute.

### 4.5 Authoritative bundle ceilings and budget policy

Authoritative ceilings from `scripts/test/metakitBudgets.test.ts` (Rolldown and esbuild both enforced; read from committed source at `260c00785`, not re-measured here):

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

A **concrete terminal outcome** `t ∈ Terminal` is Item 75 §4.4's `StepCompletion<S, E>`: either `{ _tag: 'Done', state, emitted, changed, notices, noop }` or `{ _tag: 'Refused', why, occurrence }`.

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
2. *Generated bindings ↔ frame components:* `input`, `sp`, `state` (after `copied`), `given`, `v0..vk`, `h0..hk`, `s`, `n`, `emitted`, `writes` correspond 1-to-1 to live `Frame` components and producer-owned `BoundWriteStep.slot`s; emit field expressions live inside their `if (cond === true)` block.
3. *Early `return` statements ↔ gate terminals:* `taken`/`admits`/`decoded`/`copied`/guard/variant/parent/written early returns correspond to `GateResult.refused` at that exact gate.
4. *`try { … } catch` regions ↔ refusal classification:* the `Guard` `try/catch` maps thrown runtime refusals to `GuardRefused`; the `WriteValues..Written` `try/catch` maps thrown runtime refusals to `refused(error)` (preserving `Unwritable`, `Invalid`, `Evaluation`, and nested `Refused`).
5. *Lowered mutation helper (`put` + `!Object.is(n, s)` / `n !== s`):* `put` honors §2.3's reference-preservation contract. For `write.target.length === 0` or any non-object-admitting root, the emitted guard is `!Object["is"](n, s)` — matching `Plain`'s `!Object.is(working, working')` identically across every scalar (including `-0 → 0` and `NaN → NaN`) and object root. For `write.target.length > 0` on provably object-only roots, `TakeState` guarantees `typeof s === 'object' && s !== null` and `put` returns either `s` or a newly allocated object/array from `store()`, for which `n !== s` is provably identical to `!Object.is(n, s)`.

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
| `Settle` | first refusal in `pending` (preserves `nestedProvenance`) | same | early-exit `try/catch` (`refused(error)`) | records guarded first pending refusal; narrows surviving frame to no-refusal |
| `Variant` (`WriteOrder[0]`) | shared Effect-free `variantProblem` on `before` + sole executable `Impossible(UnwritableVariant)` | **same module** | prints call to **same module** on `before` | encodes `w.write.variant` / `Impossible(UnwritableVariant)` on `before`; records `Unwritable`, then narrows |
| `InsideOption`, `MissingParent` (`WriteOrder[1..2]`) | shared Effect-free checks on `working` | **same module** | prints call to **same module** on `s` | encodes `options`/`parents` on `frame.working`; records `Unwritable`, then narrows |
| `Hold` (`WriteOrder[3]`) | `absenceTable.nullStores` + `nullStorageDisposition` + destination `WritePlan` (Effect form, ref-preserving; zero `Impossible` at `Hold`) | `absenceTable.nullStores` + `nullStorageDisposition` + plain `WritePlan` (ref-preserving; zero `Impossible` at `Hold`) | prints `hold` (`absenceTable.nullStores` + plain form, ref-preserving; profile-unsupported declined in Resolve) | encodes `nullStorageDisposition` (`'refused'` refutes; `'declared'`/`'deferred'` MUST discharge residual field/enclosing obligations or answer `Unknown`) |
| `Mutate` (`WriteOrder[4]`) | `DeleteToken` check + `setAt`/`removeAt` + `!Object.is(working, working')` `ChangeDecision` + deferred `WriteNotice<S>` / `changed` | plain `put` + `!Object.is(working, working')` `ChangeDecision` + deferred `WriteNotice<S>` / `changed` | prints `put` + `!Object["is"](n, s)` (`target.length === 0` or non-object root) / `n !== s` (`target.length > 0`, object-only root) (`writes.push`) | models root-delete/keyed refusal + updates `frame.working` + symbolic `ChangeDecision` |
| `Check` (`Written`) | `obligations.root` + `additionalOwners` + `Object.is(working, before) && standsAsGiven(given)` no-op + release `notices` | `host.written` over same owners + no-op + release `notices` | prints `written` over same owners + no-op | checks owners, residual absence obligations, & `ensures` on `frame.working`; classifies via item 75 claim |

**The two state checks.** `Schema.is` is *not* the oracle for `TakeState` or `Check`: a required field stored as a non-enumerable own property passes `Schema.is` while every executing reader refuses it per `semantics.md`'s decoded-form rules (Appendix A3, H5). The differential law relates MetaKit's two whole checks directly across admission, decoded form, copy refusals, failing place, owner order, and representation conversion; `Schema.is` serves as an independent oracle only on values already in decoded form.

## 6. Wave 1 defects — status update

Round 1 exposed four defects in `095d3eeae` (reproductions preserved in Appendix A3). The initial Wave 1 Codex review (`3d481703d`) completed, and `#922`, `#923`, `#924`, `#919` (start-copy blame), and `87f2a7372` (`transitionAssemble.ts` + `transitionPreserve.ts`) landed in committed source (`260c00785`). Commit `87a6ee2af` recorded the **Wave 1 confirming soundness review** ([fix-soundness-review-wave1-confirm-codex-2026-12-21.md](./metakit/probes/fix-soundness-review-wave1-confirm-codex-2026-12-21.md)), finding 3 remaining Highs (unsnapshotted `parts.writes` getter TOCTOU, public assembly without admission, and `Machine.each` row ownership depending on a changed write); closing those follow-ups and passing a clean confirming review remains a Gate 0 prerequisite (§7.2):

| Defect | Historical bug (`095d3eeae`) | Current source status (`260c00785`) | What item 76 still adds |
| --- | --- | --- | --- |
| **#922 (Round 1 H3)** | `Abstract` and `Prove.transition` hoisted all writes' parent assumptions before earlier writes, yielding false `True` on `Invalid` | **Landed in source:** `abstract/stepCheck.ts:176-212,668-715` develops `perWriteParents` per write; `prove/transition.ts:887-914,974-1011` checks `earlyStages` separately; regression in `test/soundness-922-924.test.ts` | Eliminates the class by construction across *all* four execution-modeling proof readers (`Abstract`, `Prove.transition`, `implementsEmits`, `mutantEquivalenceGoals`) via `stepDriver`'s record-then-narrow `GateResult` |
| **#923 (Round 1 H4)** | Loaded step did not snapshot `input` or `supplied`, allowing TOCTOU multi-reads and executing getters | **Landed in source:** `interpreterLoad.ts:191-217,239-243` snapshots via `copyGuideOf` + `host.taken` + `decoded` before `admits` | Deletes the interim adapter and unifies complete 5-part admission (`Admit`) + `at: []` root requirement across plain, compiled, and loaded paths |
| **#919 blame (Round 1 H5)** | Start-copy failure reported `Invalid({ origin: Selection })` instead of `State({ at })` | **Landed in source:** `writtenStage.ts:85-101,157-159` and `loweredWritten.ts:100-109,286-322` distinguish start `State` rejection from output `Invalid` | Consumes Item 75 §4.4's authoritative `RefusalOccurrence` and claim-specific classifiers across every reader |
| **#924 (Round 1 M5)** | `abstract/replay.ts` re-evaluated values including disabled emit fields to guess child `Invalid` provenance | **Landed in source:** `abstract/replay.ts:427-457` observes evaluations actually performed during replay | Replaces indirect `valueRefused` inference with Item 75 §4.4's explicit `RefusalOccurrence.nestedProvenance` on `StepCompletion<S, E>` |

## 7. Step 0 experiment, three-gate order, and adversarial acceptance matrix

### 7.1 Step 0: disposable vertical implementation probe

**Step 0** is a **disposable vertical implementation probe** (~2.5–3 days) exercising all four concrete replacement paths against a named, versioned **representative probe corpus**:

1. **Reference execution** through `planStep` + `stepDriver` + concrete Effect algebra;
2. **Loaded execution** through `planLoadable` (rejecting empty and child-only `keeps` with `MissingAdmission`) + `stepDriver` + plain algebra with complete 5-part admission (`Input` and `Supplied`, trusted and received);
3. **Compiled execution** through `planStep` + `stepDriver` + two-pass code algebra generating `J.Module` (including resolution-order diagnostics on declined definitions and raw-call admission parity);
4. **Representative `Machine.each` row patch** sharing write checks and emit-vs-write precedence.

The named probe corpus MUST include: successful steps, refusals at every stage (including raw invalid inputs/supplied/states and getters), scalar-root `-0 → 0` (and `NaN`) whole-state writes, nested signed-zero, unchanged write + changed write + fresh structurally equal record/list writes, nested options and omission, conditional emits (enabled, disabled with `1 / 0`, refusing condition), multi-write with earlier invalid write + later missing parent (`#922`), `Impossible(UnwritableVariant)` winning at `Variant` over missing parent, `MissingParent` winning over a genuinely reachable `Hold` refusal (`null` to required field / `duplicate-key`), profile-unsupported destination refused before execution, nested owner checks (root + additional owner, child-only `MissingAdmission`), keyed list writes (including `duplicate-key` mutation refusal and O(log n) row patch), deferred `WriteNotice<S>` notices dropped on `Written` failure, and at least one declined definition with two competing unsupported features.

### 7.2 Three cleanly separated gates (resolving R3-M3, R4-H2)

**Gate 0 — Prerequisites to START step 0 (all required before writing probe code):**
- [ ] Confirming Codex design review approves this **Round 6** revision (and Item 75 Round 6) with zero unresolved High findings.
- [ ] The Wave 1 follow-up fixes for the 3 remaining Highs from `fix-soundness-review-wave1-confirm-codex-2026-12-21.md` (`87a6ee2af`) and a clean confirming soundness review are complete, with `#922`/`#923`/`#924`/`#919` regressions retained.
- [ ] The targeted pre-Gate-1 soundness fix in `compileLower.ts:281` lands (emitting `!Object["is"](n, s)` for `write.target.length === 0` or non-object-admitting roots, bumping `passes-js` version key), reconciling scalar-root `-0 → 0` and `NaN` parity before Gate 1's byte-identical differential runs.
- [ ] Row 296's logical-domain, deep read-plan, and list-protocol contract is settled and verified (no pre-Row-296 escape hatch for production permission).
- [ ] W12 item 78 (b)'s independent specification step (`packages/metakit/test/spec/`) and its stage mutations are landed.
- [ ] W12 item 75 Round 6's confirming Codex `Adopt` and prerequisite contracts are complete (`SEAL`-guarded & frozen-prototype `RootAdmission`, closed `TransitionObligations` vs intermediate `PartialObligations` on sealed `TransitionPart`, sealed `BoundWrite` / `WritePlan` with canonical frozen `equation` and zero prototype getters, `absenceTable.ts` `nullStores` + `nullStorageDisposition`, `writeStepOrder.ts` `BeforeState`, and authoritative §4.4 `StepCompletion<S, E>` / `WriteNotice<S>` / `RefusalOccurrence` / `OccurrenceSite` / `nestedProvenance` / claim classifiers).

**Gate 1 — Evidence PRODUCED BY step 0 to earn pre-gate production permission (row 297 D):**
- [ ] **Both bundlers within every ceiling:** Rolldown AND esbuild pass all seven ceilings of §4.5 with zero ceiling raises, all import-closure checks (`metakitBudgets.test.ts`) pass unchanged, and any net byte growth over the immutable baseline commit SHA is reported per module.
- [ ] **Statistical absolute timing pass/fail/inconclusive protocol:**
  - *Baseline:* recorded as an immutable commit SHA (`HEAD` immediately prior to step 0) in the probe report.
  - *Sampling:* 10,000 warmup steps + **15 interleaved samples** of 100,000 steps per scenario (warm step, chained step, refusing step; both reference and compiled) on a quiet machine.
  - *Binding pass rule (median):* Compiled sample median ratio ≤ `1.01` (≤ 1% slower than baseline); Reference sample median ratio ≤ `1.05` (≤ 5% slower than baseline); zero regression on existing scaling gates (`each-step-time`, `lowered-step-time`, `keyed-step-time`).
  - *Diagnostic metric (p95):* p95 ratio is reported for tail-latency review (non-binding unless > `1.15`, which requires investigation and a clean rerun before approval).
  - *Noise / inconclusive rule:* if either baseline or probe sample IQR exceeds 3% of its median, the run is classified **inconclusive** (never a pass) and must be rerun on a quiet host before Gate 1 can pass.
- [ ] **Gate 1 compiled differential (named representative probe corpus):** generated `J.Module` source, imported helper set, raw-call admission behavior, runtime execution results (including scalar-root `-0 → 0` & `NaN`, nested signed zero, fresh equal records/lists, keyed replacements, nested options, omission, and `writes`), and declined-definition diagnostics (message and first named part) are byte-identical and behaviorally identical to the pre-Gate-1 repaired `lowerStep` across the entire named versioned probe corpus (§7.1).
- [ ] **Behavioral checklist demonstrated end-to-end:** conditional emits, failed mutation (root delete / keyed duplicate), `Impossible(UnwritableVariant)` at `Variant`, `MissingParent` winning over a genuinely reachable `Hold` refusal, profile-unsupported refusal before execution, deferred `WriteNotice<S>` observations dropped on `Written` failure, loaded transitions enforcing `at: []` root admission + complete 5-part admission, and runtime `SEAL` + `#planId` hostile-JS tests.

If Gate 1 passes before stage 1's gate, steps 1–4 below may proceed before the gate; otherwise they wait until after stage 1's gate.

**Gate 2 — Migration completion (first half, steps 1–4, ~12–13 days including step 0):**
1. **Plan, driver, and reference algebra (`stepPlan.ts`, `stepDriver.ts`, ~2.5 days):** replaces `stages`, `writeOne`, `admission`, `putAt` sequencing in `transitionStep.ts`; emits Item 75 §4.4's `StepCompletion<S, E>` with `RefusalOccurrence` (`OccurrenceSite` + `nestedProvenance`), `changed`, and deferred `WriteNotice<S>`.
2. **Effect-free shared write checks, plain algebra, and loaded step (~2 days):** extracts Effect-free structural checks (`variant`, `insideOption`, `missingParent`), wires `absenceTable.nullStores` + `nullStorageDisposition` (closing `#887`), switches `Interpreter.load` onto `planLoadable` (requiring `at: []` root) + `stepDriver` + plain algebra, deletes the interim adapter in `interpreterLoad.ts`.
3. **Two-pass code algebra (~3 days):** lands behind the **full-corpus byte-identical differential** against the pre-Gate-1 repaired `compileLower.ts` (every lowering test and every example in the repository: printed module source, imported helper set, declined-definition diagnostics, and runtime execution parity including scalar-root `-0 → 0` & `NaN` and fresh equal records/lists), updates `passes-js` version-key roots, then deletes `lowerStep` and `compileLowerWriteChecks.ts`.
4. **`Machine.each` row patch and lowered rows (~2.5 days):** moves `writeStepRefusal`, `emitsBeforeWrites` precedence, and compiled row write checks (`compileRows.ts:310-354`, `loweredRows.ts:112-166`, `loweredWritten.ts:126-153`) onto the shared row-step subprogram, verified by `keyed-step-time`.
- **Closing checks for Gate 2:** `test/small-agreement.test.ts` upgraded to §2.7's full observation projections; all 39 rows of §7.5's adversarial acceptance matrix green with all mutations killed; compile-time negative tests (`test/step-plan-types.test.ts`), runtime `SEAL` + `#planId` hostile-JS tests, and driver zero-cast census green.

### 7.3 The second half: proof readers on `stepDriver` and SQL on bound write data (after stage 1 gate, ~16 days)

1. **Abstract checker (~5 days):** interval-and-facts algebra over `stepDriver`; deletes `afterWrites` step model, `perWriteParents`, and hand-coded variant checks; discharges residual field/enclosing obligations on `'declared'`/`'deferred'` absences; classifies outcomes via Item 75's `AbstractCheckClaim`.
2. **Z3 prover (~8 days, with row 271):** solver algebra over `stepDriver` with independent self-contained reachability per recorded terminal (verified by §7.5 case 35); deletes `writePreconditions`, `earlyStages`, and hand-coded step model.
3. **`prove/implementsEmits.ts` and `mutantEquivalenceGoals.ts` (~2 days):** consume guarded successful-step, enabled-emit, and per-write safety obligations from `stepDriver` over the solver algebra (deleting `buildStepGiven` and `writeSafetyGoals`; no data-only escape hatch).
4. **SQL and Drizzle (~1 day):** consume sealed `BoundWrite` structural checks and `Absence` data (deleting direct `variantChecks` call in `sqlStatements.ts:342`); keep set-based `UPDATE` and documented stage correspondence.

Version keys for Abstract and Z3 move per row 295 E; any answer change is triaged under rule 42; row 80 `Unknown` ceilings are never raised.

### 7.4 What leaves the item: the term level (row 297 C)

Generic term evaluation (`evalNode`, `residualize`, `judge`, `compileNode` unified via rule 27's descriptors) and SQL's term lowering remain their own W12 item after stage 1's gate (~10–12 days). Item 76's claim stays strictly focused on the step plan, its frame-threading driver, and its interpreters.

### 7.5 Minimum adversarial acceptance matrix (39 cases: 22 Round 2 + 14 Round 3 + 3 Round 5 additions)

All 39 cases below enter the shared, reader-independent agreement fixtures, type-test files, hostile-JS runtime tests, and mutation specs (item 74 + item 78 (b)) across reference, compiled, loaded, row patch, and (in half 2) Abstract and Z3:

| # | Case | Expected observation | Mutation that must be detected |
| --- | --- | --- | --- |
| 1 | `null` to required field before absent parent (`#922`) | Transition-attributable `Invalid` | Hoist every write's parent assumption before the first write |
| 2 | Same writes reversed | `Unwritable` | Run hold checks before structural checks |
| 3 | Missing key of an admitted record | Same precedence as corresponding logical absence | Treat missing key as a present stored value |
| 4 | Disabled emit containing `1 / 0` (`#924`) | No field evaluation; no `Evaluation` refusal | Evaluate emit fields unconditionally |
| 5 | Refusing emit `when` followed by successful emit | First delayed refusal (`site: Site.EmitWhen(emitIndex)`), fields skipped | Drop condition refusal or continue into fields |
| 6 | Earlier write-value refusal and later emit refusal | Earlier `WriteValues` occurrence wins | Overwrite first pending refusal with later refusal |
| 7 | Symbolic emit enabled on only part of domain (`x !== 0` with `1 / x`) followed by unconditional emit | Both `x === 0` and `x !== 0` branches preserved; second emit runs on both | Leak enabled-branch assumption after `joinEmitScope` |
| 8 | Keyed write mutation producing a duplicate key | `Evaluation({ refusal: duplicate-key })` at `site: Site.Writes(writeIndex, 'Mutate')` | Treat `Mutate` as infallible |
| 9 | Root deletion (`DeleteToken` at `[]`, opaque plan) | `Unwritable` at `site: Site.Writes(writeIndex, 'Mutate')` | Treat root deletion as ordinary replacement |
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
| 20 | Nested equal logical values with unequal storage (nested field `-0` vs `0`, nested `Option`, omitted vs present `undefined`) | Change detected by `!Object.is`; stored outputs compared via `sameStored`; no-op identity only when `Object.is(working, before)` (see Case 38 for scalar root) | Use logical `same` for mutation change detection |
| 21 | Ambiguous untagged union in admitted state (row 296) | Passes `TakeState`; whole read refuses at evaluation; provers claim no fact outside `covers` | Infer whole-value logical readability from `TakeState` |
| 22 | Declined definition with two competing unsupported features | Identical first `LowerUnsupportedError` message and target path | Resolve in execution order instead of compiler resolution order |
| 23 | Child-only admission (`keeps: [{ at: ['child'], check }]`, no `at: []` root) | Refused `MissingAdmission` before any expression executes | Accept any non-empty owner list (`keeps.length > 0`) |
| 24 | Root owner (`at: []`) followed by additional owner (`at: ['child']`) | Root checked first, then additional owner | Check only the additional owner or swap owner order |
| 25 | Machine root accepts a state rejected by one stricter arm | `Machine.check` succeeds; selected arm refuses `State`; `Machine.update` stays total | Infer machine admission from arm constraints |
| 26 | Executable `Impossible(UnwritableVariant)` AND missing parent on same write (reconciled with Item 75 §4.4; R4-H1) | `Variant` (`WriteOrder[0]`) wins with `Why.Unwritable` at `site: Site.Writes(writeIndex, 'Variant')` (matching `writeStepChecks.ts:31`) | Defer `UnwritableVariant` to `Hold` or run `MissingParent` before `Variant` |
| 27 | Build/profile-unsupported destination (e.g., set or nested keyed write on a lowered/loadable profile; R4-H1) | Refused at build/`Compile`/`encodeLoadable` (`LowerUnsupportedError` / `BundleRefusedError`) before any `StepPlan` executes | Emit an executable `WritePlan.Impossible` at runtime `Hold` |
| 28 | Fresh structurally equal stored record (`{ n: 1 }` written to `profile`) | Consistent `!Object.is` changed target, `WriteNotice<S>`, and non-reused identity across reference, plain, and compiled | Substitute recursive `sameStored` for `!Object.is` in `Mutate` (or diverge between reference and lowered) |
| 29 | Equal freshly constructed list | Consistent changed-target and identity agreement across reference, plain, and compiled | Suppress or invent a stored change in one reader |
| 30 | Keyed row replacement under `keyed-step-time` | `!Object.is` change policy with O(log n) complexity preserved | Traverse entire keyed collection (`sameStored`) on every patch |
| 31 | Two writes' slots exchanged (compile-time & builder test) | Rejected by producer-owned `BoundWriteStep` / negative test | Permit same-kind slot substitution across writes |
| 32 | Two emit scopes' fields exchanged (compile-time & builder test) | Rejected by producer-owned `EmitScopePlan` / negative test | Permit cross-scope `EmitFieldSlotRef` access |
| 33 | Direct plan / slot construction (`new StepPlan()`, `{ ...plan }` with all public fields) | Compile-time rejection (`@ts-expect-error`) | Remove `private constructor()` or `#brand` |
| 34 | Invalid raw compiled argument (bad input, bad supplied, bad state, getter) | Identical admission refusal, stage, and `at` as plain/reference execution | Restrict Theorem 1C agreement to already-admitted calls |
| 35 | Earlier failure followed by stronger later solver constraint (`#922` symbolic) | Earlier recorded terminal remains reachable and reported | Interpret recorded terminals under later global solver assertions |
| 36 | Nested refusal projected through public API (`Refused` / `LoweredWhy`) | Internal `RefusalOccurrence.nestedProvenance` & exact `OccurrenceSite` (mandatory `fieldIndex` on emit-field sites) retained separately from projected `Why` | Reconstruct provenance from public `Why` or omit `fieldIndex` |
| 37 | Missing parent AND genuinely reachable `Hold` refusal on the same write (e.g., `null` to required field or `duplicate-key` under absent parent; R4-H1) | `MissingParent` (`WriteOrder[2]`) wins with `Why.Unwritable` at `site: Site.Writes(writeIndex, 'MissingParent')` before `Hold` (`WriteOrder[3]`) runs | Run `Hold` before `MissingParent` |
| 38 | Scalar-root whole-state write (`target: []`) replacing `-0` with `0` (and `NaN` with `NaN` on `Schema.Number`; R4-H2) | `!Object.is(-0, 0) === true` records `[]` in `changed`/`writes`, emits `WriteNotice`, and installs `0` across reference, plain/loaded, and compiled (via `!Object["is"](n, s)`); `NaN → NaN` reports unchanged | Emit `n !== s` for `target.length === 0` or non-object-admitting roots |
| 39 | Runtime authority & lexical ownership on sealed plan/slot classes (R4-M2, R5-M2): (a) **positive** same-plan `WriteSlotRef` `(planId, writeIndex)` and `EmitFieldSlotRef` `(planId, emitIndex, fieldIndex)` consumption; (b) **negative** swapping two authentic `EmitFieldSlotRef`s within the **same** `EmitScopePlan` (`fieldIndex: 0` vs `1`), substituting an authentic slot from an unrelated `StepPlan`, constructor recovery `new (Object.getPrototypeOf(x).constructor)(...)`, `Object.create(proto)`, generic `{ ...x }`, and prototype-descriptor replacement `Object.defineProperty(Object.getPrototypeOf(x), ...)` | (a) Positive same-plan consumption succeeds cleanly without throwing; (b) every negative attack throws (`InvalidDefinitionError` via `SEAL` / lexical `planIdOf*` / 3-coordinate checks, or `TypeError` on frozen prototype) | Omit `SEAL` check, omit `Object.freeze(Cls.prototype)`, use broken cross-class `#planId` access, omit `fieldIndex` check, or throw unconditionally |

Plus `SomeOnly` (`Schema.Option(Schema.Finite).check(Option.isSome)`) and enclosing struct-filter regressions verifying that `nullStorageDisposition === 'declared'` never yields a false `True` in Abstract or Z3.

### 7.6 What each step breaks

- **First half (Gate 2):** Zero published breaking API changes and zero observable mutation-change break (the pre-Gate-1 `compileLower.ts:281` `!Object.is(n, s)` fix corrects scalar-root `-0 → 0` and `NaN` parity with `transitionStep.ts` and `loweredStep.ts`; `passes-js` version key moves; lowered runtime contract stays at active version).
- **Second half:** Prover `True`s that were unsound or overly optimistic become `False` or `Unknown`, triaged under rule 42 with prover version keys bumped per row 295 E.

## 8. The size of the rebuild, against the seam map

| Copy | Status at `260c00785` | Closed in |
| --- | --- | --- |
| `#889`, compiled stage list | Order list shared; stage meanings duplicated in `lowerStep` and `compileLowerWriteChecks.ts` | First half, step 3 |
| `#887`, absence decision in `loweredHold.ts` | Marker gone; decision branch remains | First half, step 2 (via Item 75's `absenceTable.nullStores`) |
| `#880`, loaded step adapter | `#923` snapshot fixed; interim adapter (`interpreterLoad.ts`) remains | First half, step 2 |
| `#906`, machine door | **Not a copy** (`machineRun.ts:90`, `loweredStep.ts:254` share `dispatched`) | Seam map cell correction *tracked for the approval commit* (§12) |
| `#906`, `Machine.each` row patch & lowered rows | Real copy (`writeStepRefusal`, `emitsBeforeWrites`, compiled row write checks) | First half, step 4 |
| `#906`, Abstract, Z3, `implementsEmits`, `mutantEquivalenceGoals` | `#922`/`#924` patched in place; four independent step models remain | Second half, steps 1–3 |
| SQL's direct `variantChecks` call (`sqlStatements.ts:342`) | Present | Second half, step 4 |

| Half | Copies removed | Lines touched (by reading) | Days |
| --- | --- | --- | --- |
| First (incl. vertical step 0) | `lowerStep`, `compileLowerWriteChecks.ts`, loaded adapter, `#887` decision, row patch + emit precedence + lowered row checks | ~1,800 | ~12–13 |
| Second | Abstract & Z3 step models, `buildStepGiven`, `writeSafetyGoals`, SQL's `variantChecks` | ~2,200 | ~16 |
| Term level (own W12 item) | evaluation order & implicit arms across 4 term evaluators | ~2,000 | ~10–12 |

## 9. Where this is not worth it — and the three execution/generation modes

- **SQL's `UPDATE`** (§3): set-based database execution stays a `BoundWrite` data consumer with explicit correspondence and *tested* standing.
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

| Reader | Today (`260c00785`) | After first half | After second half |
| --- | --- | --- | --- |
| Reference step | *consumes* `StepOrder`, `WriteOrder`; own sequencing | *consumes* `stepPlan` + `stepDriver` | same |
| Compiled step | *consumes* `StepOrder`, `WriteOrder`; own `lowerStep` | *consumes* `stepPlan` + `stepDriver` (two-pass staged, Theorem 1C) | same |
| Loaded step | *consumes* `hostStages`; *own copy* interim adapter (`#906`, `#923` fixed) | *consumes* `planLoadable` (root `at: []`) + `stepDriver` (plain algebra, 5-part `Admit`) | same |
| Machine door | *own copy* (`#906`, stale entry — update tracked for approval commit) | **corrected to *consumes* `dispatched`** (on approval commit) | same |
| `Machine.each` row patch & lowered rows | *own copy* (`#906`: `writeStepRefusal`, `emitsBeforeWrites`, compiled rows) | *consumes* `stepDriver` row-step subprogram (incl. emit precedence) | same |
| Abstract checker | *own copy* (`#906`, `#922`/`#924` patched); *consumes* `stepWith` replay | same (held by Wave 1 confirming review + `test/spec/`) | *consumes* `stepPlan` + `stepDriver` (interval/facts algebra) |
| Z3 prover | *own copy* (`#906`, `#922` patched); *consumes* `run` replay | same | *consumes* `stepPlan` + `stepDriver` (solver algebra) |
| `prove/implementsEmits.ts`, `mutantEquivalenceGoals.ts` | *own copy* (addition as `#906` tracked for approval commit) | same | *consumes* `stepDriver` guarded outcomes (no data-only escape hatch) |
| SQL, Drizzle | *consumes* `StepOrder`; own `variantChecks` call (`sqlStatements.ts:342`) | same | *consumes* `BoundWrite` data + explicit stage correspondence (*tested*) |
| History codec, `hostBatch`, printers | *consumes* `StepOrder`/`CheckingStages`/`Why` metadata | same (plus `BeforeState`, `RefusalOccurrence` projections) | same |
| Residualize, judge, artifact decoder | *does not meet* (term/decode only) | same | same |

*Warning preserved from `seams.md:195`:* an import assertion showing a reader imports `stepPlan` does **not** prove single-driver execution. Proof readers must import and run `stepDriver`, held by seam-map import assertions, the differential laws, and §7.5 cases 1, 7, and 35.

### 10.2 Admission of a start and transition obligations (Item 75 / row 298)

`StepPlan` holds Item 75's single sealed `TransitionObligations` carrier (`RootAdmission` at `at: []` enforced inside its constructor + `additionalOwners`, `input`, `supplied`; distinct from intermediate `PartialObligations` on sealed `TransitionPart`), read identically by `Admit`, `TakeState`, and `Check`. `planLoadable` enforces `at: []` root presence (`MissingAdmission` on empty or child-only `keeps`). Machine root admission (`Machine.check`) stays root-only, with arm-local obligations checked at dispatch. Held by §7.5 cases 13–18, 23–25, and 34.

### 10.3 Absence, `WritePlan`, and destination storage

| Reader | Today (`260c00785`) | After Item 75 + Item 76 |
| --- | --- | --- |
| Reference step | *consumes* `heldAbsence`, `refusesNull`, `holdWrite`, `putAt` | *consumes* sealed `BoundWrite`/`WritePlan` (sole executable `Impossible(UnwritableVariant)` at `Variant`) + `absenceTable.nullStores`/`nullStorageDisposition` in `Hold`, explicit `DeleteToken` + `!Object.is` in `Mutate` |
| Compiled step & lowered runtime | *own copy* absence decision (`loweredHold.ts`, `#887`) | *consumes* `absenceTable.nullStores` + plain destination `WritePlan` + `put` (`!Object["is"](n, s)` on `target.length === 0` or non-object roots; `n !== s` on object-only field writes) |
| Loaded step | *consumes* `heldAbsence` via interim `absenceHold` | *consumes* decoded `PortableAbsence` → `absenceTable.nullStores` + plain `Hold`/`Mutate` |
| Abstract, Z3 | *consume* `absenceOf` | *consume* `BoundWrite.plan` (`nullStorageDisposition`, `nullStores`) + residual field/enclosing Schema obligations (`SomeOnly`) |
| SQL, Drizzle | *consume* `absenceOf` | *consume* `BoundWrite.plan` (`nullStorageDisposition`, `nullStores(…, 'fresh')`), declining unlowerable checks by name |

### 10.4 Refusal, occurrence, and attribution

`stepDriver` produces Item 75 §4.4's authoritative `StepCompletion<S, E>`, `WriteNotice<S>`, and `RefusalOccurrence` (`OccurrenceSite` via closed `Site.*` constructors + `nestedProvenance`; zero competing schema). Public readers project via `ProjectWhy`; Abstract, Z3, migration proofs, and temporal diagnostics classify via Item 75's claim classifiers (`TransitionKeepsSchema`, `MigrationNeverRefuses`, `AbstractCheckClaim`). Held by §7.5 cases 12, 26, 27, 36, and 37.

### 10.5 Read forms, equality, and the domain of an answer (row 296 boundary)

- **Logical evaluation:** `Guard`, `Evaluate`, and `Emit` consume row 296's recursive `DeepReadPlan` (`heldRead.ts`), populating slots exclusively with `LogicalValue` (or `DeleteToken` / `Refusal`).
- **Stored equality (`sameStored`):** Differential agreement of final stored states, emitted records, and observed write payloads consumes `sameStored`, never logical `same`.
- **Ambiguous union readability:** `TakeState` checks stored admission; term evaluation refuses ambiguous whole-union reads by name; `covers` and proof readers exclude ambiguous union values via row 296's shared ambiguity function and never infer readability from `TakeState`. Held by §7.5 cases 19–21.

### 10.6 Observed writes, mutation identity, and changed-target production

The **producer** of `changed` targets (`writes`) and deferred `WriteNotice<S>` (`{ writeIndex, target, before, after }`) is owned by `stepDriver`'s `Mutate` gate under the `!Object.is(working, working')` + `Hold` reference-preservation contract (§2.3, emitting `!Object["is"](n, s)` for `target.length === 0` or non-object-admitting roots), with `notices` released solely by `Complete` on `Done` and `noop` identity (`Object.is(result.state, given)`) preserved when `Object.is(working, before) && standsAsGiven(given)`. Held by §7.5 cases 10, 11, 20, 28, 29, 30, and 38.

**How agreement is held across all seams.** By construction where readers share one module (`planStep`, `stepDriver`, Effect-free structural checks, `absenceTable.ts`, Item 75 §4.4's sealed `TransitionObligations`/`BoundWrite`/`StepCompletion`/`RefusalOccurrence`); by the byte-identical compiler differential against the pre-Gate-1 repaired `compileLower.ts` (Gate 1 probe corpus, Gate 2 full corpus); by item 74's per-instruction laws (§5.8) and §7.5's 39-case adversarial matrix with mutations; by item 78 (b)'s independent `test/spec/` specification step; and by compile-time negative tests, runtime `SEAL` + `#planId` hostile-JS tests, and the driver zero-cast census.

## 11. Disposition of Reviews

### Round 5 joint confirming review (`design-review-items75-76-5-codex-2026-12-21.md`, commit `868c826c5`, verdict *Adopt with changes* — 0 Highs on Item 76)

Confirmed 12/12 shared-contract agreement, refusal ordering (Cases 26/27/37), and scalar-root signed-zero/`NaN` design. The sole remaining Medium finding (R5-M2) is closed in Round 6 and R5-L1 remains accurately tracked:

| Round 5 Finding | Status | Resolution in Round 6 |
| --- | --- | --- |
| **R5-M2.** Cross-class `slot.#planId === plan.#planId` throws `TypeError` in JS; missing `slot.fieldIndex === binding.fieldIndex` check; Case 39 needed positive same-plan + negative same-emit swapped-field tests | **Accepted & closed** | Replaced cross-class `#planId` access with module-private lexical `planIdOf*` closures installed inside each declaring class's own `static { Object.freeze(Cls.prototype); ... }` block plus `assertWriteSlotForPlan` / `assertEmitFieldSlotForPlan` enforcing all 3 identity coordinates `(planId, writeIndex)` and `(planId, emitIndex, fieldIndex)` (including explicit `slot.fieldIndex === fieldIndex` in `EmitFieldBinding` and `EmitScopePlan`); updated Case 39 with positive same-plan consumption + negative same-emit swapped-field and frozen-prototype tamper tests; verified in Node JS (21/21 assertions) (§1, §2.1, §2.9, §7.5 #39; Decision 297). |
| **R5-L1.** Companion records (`item-76.md`, `seams.md`) remain pending until approval commit | **Tracked for the approval commit** | Retained explicitly as *tracked for the approval commit* (not closed) here and in §8, §10.1, §12, and Decision 297. |

### Round 4 review (`design-review-step-4-codex-2026-12-21.md`, verdict *Rework*)

All 5 findings from Codex Round 4 (and the cross-design alignment items from Item 75's Round 4 review [design-review-construction-4-codex-2026-12-21.md](./metakit/probes/design-review-construction-4-codex-2026-12-21.md)) are addressed in this unified Round 5 lockstep revision with Item 75, Decision 293, and Decision 297:

| Round 4 Finding | Status | Resolution in Round 5 |
| --- | --- | --- |
| **R4-H1.** Two incompatible executable write algebras (`CompiledWrite`/`ScheduledWrite` vs `BoundWrite`/`BoundWriteStep`; executable `UnsupportedDestination` at `Hold`) | **Accepted & closed** | Adopted Item 75 §4.4 verbatim: `BoundWrite` (`equation`, `variant`, `plan`) and `BoundWriteStep` throughout; removed executable `UnsupportedDestination` from driver, theorem, reader tables, Decision 297, and acceptance corpus (profile-unsupported destinations fail at build/`Compile`/`encodeLoadable` before execution; sole executable `Impossible(UnwritableVariant)` refuses at `Variant` matching `writeStepChecks.ts:31`); updated cases 26–27 and added Case 37 for `MissingParent` vs genuinely reachable `Hold` refusal (§0, §1, §2.1–2.5, §3, §4.2, §5.8, §7.5 #26–#27, #37, §10; Decision 297). |
| **R4-H2.** Compiled `n !== s` disagrees with `!Object.is` on scalar-root `-0 → 0` (and `NaN → NaN`) | **Accepted & closed** | Specified targeted pre-Gate-1 soundness fix in `compileLower.ts:281` emitting `!Object["is"](n, s)` (zero new imports) whenever `write.target.length === 0` or `obligations.root` can admit non-objects, while proving `n !== s` identical to `!Object.is(n, s)` for `target.length > 0` on provably object-only roots; explicitly reconciled Gate 1/Gate 2 byte-identical differential against the repaired `compileLower.ts`; added scalar-root `-0 → 0` & `NaN` to probe corpus and Case 38 (§0, §1, §2.3, §2.7, §4.2, §5.4, §5.8, §7.1–7.2, §7.5 #38; Decision 297). |
| **R4-M1.** Competing occurrence vocabulary (`exprSite`, `nested`, optional `fieldIndex`) and missing concrete `StepCompletion` owner | **Accepted & closed** | Published authoritative `StepCompletion<S, E>` and `WriteNotice<S>` declarations once in Item 75 §4.4; removed Item 76's competing field list, `exprSite`, `nested`, and optional `fieldIndex`; consumed Item 75 §4.3–4.4's `OccurrenceSite` (`Site.*`) and `nestedProvenance` verbatim throughout; distinguished `TransitionObligations` vs intermediate `PartialObligations` (§1, §2.1–2.7, §5.1, §5.8, §7.5 #5, #8–#9, #12, #36, §10.4; Decision 297). |
| **R4-M2.** Erased `private constructor()` + `#brand` does not block JS `new (instance.constructor)(...)` | **Accepted & closed** | Added module-private, non-exported `SEAL: unique symbol` checked synchronously in every sealed constructor (throwing `InvalidDefinitionError`) plus private per-plan `#planId: symbol` verified on every slot/plan boundary; verified with standalone Node JS probe (13/13 assertions); added runtime hostile-JS Case 39 covering constructor recovery, `Object.create`, spread, and cross-plan slot substitution alongside static Case 33 (§1, §2.1, §2.9, §7.2, §7.5 #39; Decision 297). |
| **R4-L1.** Companion records (`item-76.md`, `seams.md`) still stale | **Tracked for the approval commit** | Explicitly marked `docs/design/metakit/workstreams/W12/item-76.md` (`residualize` removal) and `packages/metakit/docs/seams.md` (machine door cell → *consumes* `dispatched`, plus `prove/implementsEmits.ts` & `mutantEquivalenceGoals.ts` `#906` entries) as *tracked for the approval commit* (not closed) here and in §8, §10.1, and §12; updated Wave 1 status to reflect `87f2a7372` and `87a6ee2af` confirming review (§0, §6, §8, §10.1, §11, §12). |

### Round 3 review (`design-review-step-3-codex-2026-12-21.md`, verdict *Rework*)

(Round 1 and Round 2 disposition tables are preserved in git at `7c3126bdf` and `d8610204b`.)

| Round 3 Finding | Status | Resolution across Rounds 4–5 |
| --- | --- | --- |
| **R3-H1.** Non-empty owner list does not establish root admission (`at: []`) | **Closed** | Replaced `owners: NonEmptyReadonlyArray` and `keeps.length === 0` with Item 75's single sealed `TransitionObligations` carrier requiring `RootAdmission` at `at: []` (enforced inside its constructor) + `additionalOwners` in placement order, distinct from intermediate `PartialObligations`; `planLoadable` rejects both empty and child-only `keeps` with `MissingAdmission`; machine root-only admission vs arm dispatch preserved (§1, §2.1, §2.2, §4.4, §7.5 #23–#25, §10.2). |
| **R3-H2 (+ Item 75 R3-H3).** All `Impossible` writes scheduled at `Variant`; obsolete `nullVerdict`/`fits` retained | **Closed in Round 5** | Replaced every `nullVerdict`/`fits` reference with `absenceTable.nullStorageDisposition` (`'declared' \| 'deferred' \| 'refused'`) + explicit residual field/enclosing Schema obligations (`SomeOnly`); finalized write-algebra alignment in Round 5 onto `BoundWrite`/`BoundWriteStep`, build/profile refusal before execution, sole executable `Impossible(UnwritableVariant)` at `Variant`, and separate Case 37 (`MissingParent` vs reachable `Hold` refusal) (§2.1–2.6, §5.8, §7.5 #26–#27, #37). |
| **R3-H3.** `sameStored` on `Mutate` conflicts with `!Object.is`, O(log n) keyed patches, and byte-identical `n !== s` | **Closed in Round 5** | Recorded explicit 4-part decision: `!Object.is(working, working')` paired with a shared `Hold` reference-preservation contract governs `ChangeDecision`, `changed` targets, deferred `WriteNotice<S>`, and row 291 B `noop` identity; Round 5 closed the scalar-root `-0 → 0` / `NaN` gap via pre-Gate-1 `!Object["is"](n, s)` in `compileLower.ts:281`; `sameStored` governs cross-reader stored-value agreement, commutativity, and kept views (§0, §1, §2.3, §2.5–§2.7, §4.2, §5.4, §5.8, §7.5 #20, #28–#30, #38, §10.6; Decision 297). |
| **R3-M1 (+ Item 75 R3-H3/L3).** Missing private constructors, unlinked same-kind slots, split write fields, competing `StepCompletion`/`RefusalOccurrence` | **Closed in Round 5** | Sealed `StepPlan`, `BoundWriteStep`, `EmitScopePlan`, `EmitFieldBinding`, `WriteSlotRef`, `EmitFieldSlotRef` with `private constructor()`, `#brand`, module-private `SEAL`, private `#planId`, and frozen snapshotted internals; bound producer-owned slots directly to sealed `BoundWrite`; adopted Item 75 §4.4's authoritative `StepCompletion<S, E>`, `WriteNotice<S>`, `RefusalOccurrence`, `OccurrenceSite` (`Site.*`), and `nestedProvenance` verbatim (§2.1, §2.4, §2.7, §2.9, §7.5 #31–#33, #36, #39). |
| **R3-M2.** Theorem 1C omitted raw-call admission; `Config` assumed pre-admission env; early-exit conditions overstated as iff | **Closed** | Phase-indexed `Config_0..p` before/after `Input`, `Supplied`, and `TakeState` (§5.1); split Theorem 1C into compilation admissibility, raw-call boundary agreement (all invalid/hostile raw inputs), and admitted execution agreement (§5.4); restated early-exit premises as six *sufficient* conditions (adding termination with modeled outcomes) (§5.4, §7.5 #34–#35). |
| **R3-M3.** Gate 1 differential corpus and p95/noise timing rules unsettled; pre-Row-296 escape hatch | **Closed** | Fixed Gate 1 differential to the named versioned representative probe corpus and Gate 2 to the full lowering suite + examples (against the pre-Gate-1 repaired `compileLower.ts`); defined immutable baseline SHA, binding median thresholds (≤ 1.01 compiled, ≤ 1.05 reference), diagnostic p95 (> 1.15 triggers investigation/rerun), and IQR > 3% inconclusive-rerun rule; removed pre-Row-296 escape hatch from Gate 0 (§7.1–§7.2; Decision 297 D). |
| **R3-L1.** Wave 1 initial vs confirming review status; companion workstream & seam-map refresh | **Wave 1 status closed; companion records tracked for the approval commit** | Distinguished completed initial Wave 1 review (`3d481703d`), landed fixes (`87f2a7372`), and Wave 1 confirming review (`87a6ee2af`, 3 remaining Highs blocking Gate 0); `workstreams/W12/item-76.md` and `seams.md` updates remain explicitly *tracked for the approval commit* (Header, §6, §8, §10.1, §12; Decision 297 F). |

## 12. Remaining open questions

Only genuinely undecided questions remain here (decisions settled in row 297 A–F are recorded in §1 and [decisions/297.md](./metakit/decisions/297.md)):

1. **Two concrete algebras or one (after row 296 and item 75).** The reference and plain algebras still differ in how stored `Option`s and whole-state checks are represented. Collapsing them into one concrete runtime remains a separate decision once row 296 and item 75 land; this note assumes two, held by §5.8's laws.
2. **Public visibility of `StepPlan`.** Internal throughout the first and second halves; exposing a read-only plan inspector to external hosts/visualizers is a separate published-API decision.
3. **Companion workstream and seam-map status refresh (tracked for the approval commit).** Upon Codex Round 6 `Adopt`, refresh `docs/design/metakit/workstreams/W12/item-76.md` (dropping its stale `residualize` paragraph) and `packages/metakit/docs/seams.md` (correcting the machine door cell to *consumes* `dispatched` and adding `prove/implementsEmits.ts` and `mutantEquivalenceGoals.ts` as `#906` entries until half 2 closes them).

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
