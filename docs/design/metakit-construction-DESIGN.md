# MetaKit: meaning that cannot be built wrong (W12 item 75)

A design note for [W12 item 75](./metakit/workstreams/W12/item-75.md), decided in [row 293](./metakit/decisions/293.md) A and B and aligned with [row 296](./metakit/decisions/296.md) (equality as a congruence), [row 297](./metakit/decisions/297.md) (step plan) and [row 298](./metakit/decisions/298.md) / [W12 item 80 (a)](./metakit/workstreams/W12/item-80.md) (closed `Transition` obligation algebra). It specifies controlled construction for checked states, closed transition obligations, executable writes with immutable absence descriptors, and complete paths with deep read plans, together with Effect-free tables and pipeline-independent refusal provenance.

**Status (2026-12-21).** Round 3 revision addressing all 9 prerequisites and every finding (R2-H1–R2-H5, R2-M1–R2-M8, R2-L1–R2-L3) from the confirming Round 2 design review ([design-review-construction-2-codex-2026-12-21.md](./metakit/probes/design-review-construction-2-codex-2026-12-21.md), commit `50e7b9664`, verdict *Rework*), following Round 1 ([design-review-construction-codex-2026-12-21.md](./metakit/probes/design-review-construction-codex-2026-12-21.md), verdict *Rework*) and incorporating [row 293](./metakit/decisions/293.md) (amended 2026-12-21) and [row 298](./metakit/decisions/298.md). Docs only: no source files were changed. Every concrete TypeScript declaration in §§1–4 was verified in-memory against `tsrs 7.1.0-rc.1` (`strict: true`, `exactOptionalPropertyTypes: true`, `noUncheckedIndexedAccess: true`, 31 negative `@ts-expect-error` assertions all firing and 0 diagnostics; scratch probe outside the workspace, no repo files added). Claims marked *by reading* were verified directly in `packages/metakit/src` and `packages/entity/src` at HEAD.

Measures are the project's ("What a delegated judgement aims for", root `AGENTS.md`): the best design, not the smallest; correct by construction before checked; state the seams.

## 0. The problem, and the idea

Four structural failure classes drove the defects of 2026-12-19 through 2026-12-21:

- `#870`: a step was handed a state its own Schema refuses, and five doors returned it as success. Row 291 made the step refuse it at runtime (`Why.State`), yet whole-state consumers outside the step (`Graph`, `History`, `Journal`, `Temporal`) still either ran ad-hoc checks or trusted unvalidated values, and callers could pass literals to doors without a compile error.
- Wave 1 Codex H1–H4 (row 298): `Transition` held dual representations (optional live Schemas beside recorded `accepts`/`keeps`), and `{ ...t, ... }` reassembly through `Transition.assemble` silently dropped loaded obligations on `Machine.each`, `insideState`, `Transition.lift`, and `withStateSchema`, while allowing child-only carried owners with no root admission.
- `#880` and `#875`: executable writes carried optional `holds`/`optionHold` plans and structural descriptors; `PathNode` carried optional shallow `forms` and unbound `bound`/`root` fields; and expression constructors carried serialized hold metadata (`FieldHoldKey`) that row 296 deletes.
- `#887`, `#898`, `#906`: absence storage decisions, stage groups, and refusal reasons/blame were duplicated across reference, compiled, loaded, prover, Abstract, SQL, and History readers.

The design has two halves, each bounded honestly to what TypeScript and the runtime can actually guarantee:

1. **Controlled products with closed construction.**
   - *Checked state (`Checked<S>`):* **Ordinary construction of an unchecked object is rejected at a checked-state argument. Every reader that depends on admission validates the state against its own contract or consumes runtime evidence of that admission. Generic TypeScript operations can preserve the static indication of admission without preserving its runtime validity** (Decision 293, amended 2026-12-21).
   - *Closed `Transition` obligation algebra (row 298 / item 80 (a)):* Live-Schema checks and recorded checks unify behind one sealed `TransitionObligations` carrier with a mandatory `RootAdmission` at `at: []`; every executable `Transition`, `CompiledWrite`, `WritePlan`, `Absence`, `PathRead`, and `PathNode` is a sealed class with a `private constructor()` and an ECMAScript `#brand` field, so `new`, subclassing, literal construction, outer spreads, and plan/binder/root swapping fail to compile.
2. **One Effect-free definition per finite concept, and honest boundaries for non-finite ones.**
   - Finite maps (absence storage decision `Absence × Held → Stored`, stage order and exact derived `BeforeState` membership, parameterized refusal payload schemas `WhyFieldsFor<R>`) live in Effect-free leaves.
   - Non-finite questions — whether a stored absence satisfies residual field and enclosing Schema refinements (`SomeOnly`, struct filters), and how refusal provenance maps to claim-specific counterexamples — are owned by explicit Schema-derived analysis and pipeline-independent `RefusalOccurrence` records, never faked as boolean flags or flat tables.

## 1. (a) Checked states, runtime admission, and closed `Transition` obligations

### 1.1 Current source state (updated for HEAD progress; R2-L1)

Since the original probes of 2026-12-19, four concrete instances have already landed in `packages/metakit/src`:

| Recorded probe | Status at HEAD (verified by reading) | Remaining structural gap closed here |
| --- | --- | --- |
| P5 — empty assembly / load | `transitionAssemble.ts:121–125` rejects empty `stateSchema` + `carried`; `interpreterLoad.ts:334` returns `MissingAdmission`; `bundleLoadable.ts:74–83` rejects empty `keeps`. | Still accepts child-only carried owners (`at: ['child']`) with no root admission (`at: []`) (R2-M1). |
| P7 — stale plan on spread | `transitionAssemble.ts:147–162` reconstructs writes explicitly without spreading old `holds`/`optionHold`. | `TransitionWrite` and `WritePlan` remain structural and replaceable (R2-H3). |
| P9 — getter start as `Invalid(Selection)` | `writtenStage.ts:65–101,157–159` reports start failures as `Why.State` / `Why.Unreadable(State)`. | Keep P9 as regression evidence; no new filing needed. |
| Wave 1 H1–H4 — `assemble` & `preserveAdmission` | `transitionAssemble.ts:44–62,126–129,170–291` enforces `writeTargetsProblem` and adds interim `withGuard` / `preserveAdmission`. | Dual live/recorded representation still relies on `liveOwnerCount` slicing; `graph/resume.ts:239–246` still spreads `...transition` and casts `plan.schema` to `State`. |

P5, P7, and P9 stay in the regression suite; implementers do not re-file or independently repair those already-fixed instances.

### 1.2 Why the raw-state `#private` phantom stays (and its exact limits)

Round 1's probe (P1, P2) compared a TS-`private` mark, an ECMAScript `#private` mark, and an opaque handle `Admitted<S>`:

- Generic TypeScript operations (`<T extends Account>(a: T) => ({ ...a, … })`, `Object.assign({}, checked, …)`, `structuredClone(checked)`) preserve the static type of **all three** representations, including an opaque handle.
- A runtime opaque handle (`#payload` + `WeakMap` check) *can* detect a forged handle at runtime and produce a structured refusal (correcting Round 2's overstatement that a forged handle could only throw), but it breaks TEA ergonomics (`h.state.balance`, `Equal`/`Hash`/encoding wrappers on every model) while still requiring a runtime check at every trusting boundary.
- A raw state with an ECMAScript `#private` phantom adds zero runtime wrapper, preserves reference identity on no-ops, distributes cleanly over unions and nullish roots (`Checked<Account | null> = (Account & StateMark) | null`), and never collides with any string property name.

```ts
// stateChecked.ts (Effect-free leaf)
declare class StateMark {
  readonly #checked: true
  private constructor()
}

/**
 * Static admission mark for ordinary typed call sites.
 * Runtime admission at every trusting reader remains authoritative.
 */
export type Checked<S> = S extends object ? S & StateMark : S
```

**Explicit static limits (documented and pinned in type tests):**

1. *Generic transformers:* generic spreads, `Object.assign`, and `structuredClone` preserve `Checked<S>` statically; MetaKit itself publishes no such transformer (`applyObserved` is retyped in §1.6, enforced by census §6.3).
2. *Broad / erased state types:* `Checked<unknown>` resolves to `unknown` (accepting `{ n: 0.5 }` statically), as does `Checked<any>` and any sufficiently wide supertype. Two definitions with identical TypeScript types and different refinements are also statically compatible.
3. *Scalar and nullish roots:* `Checked<number>` is `number`. A literal `0.5` passes a `Schema.Int` root statically, and a literal `5` passes `Schema.Int.check(Schema.isGreaterThan(10))` statically (R2-L3). Arbitrary scalar refinements run in full at the runtime admission boundary; a scalar root carries no phantom wrapper.

Because of limits 1–3, **no consumer that depends on admitted state may omit runtime admission on the strength of `Checked<S>` alone.**

### 1.3 Root admission and machine admission (R2-M1, R2-M2)

**1. Every executable definition requires an actual root capability (`RootAdmission<State>`).**

A non-empty owner list is **not** root admission: an owner at `at: ['child']` checks only `state.child` and leaves the rest of the root state unchecked. Therefore:

- `RootAdmission<State>` is a sealed class (`private constructor()`, `#rootAdmissionBrand`) constructed exclusively from either:
  - a live root `Schema` bound at `at: []`, or
  - a verified portable root check at `at: []` (constructed by `Artifact.decodeLoadable` from `env.state`, or by `Interpreter.load` only after verifying an owner with `at.length === 0` is present in `definition.keeps`).
- `Interpreter.load` and `Artifact.encodeLoadable` refuse any definition lacking an `at: []` owner (`MissingAdmission`), even when `keeps` contains child owners such as `['child']`.
- Definitions without a root Schema (equations lifted onto a Schema-less path, or unplaced equations) are typed **`Transition.Part`**, never executable `Transition`. `Transition.Part` is accepted by `Machine.make`, `Transition.lift`, `Machine.each`, and `Transition.assemble` (when supplied a root Schema), and rejected by every executable door (`step`, `run`, `dispatch`, `Compile`, `encodeLoadable`).

**2. Machine admission is root-only (R2-M2).**

Round 2's rule ("root Schema plus owners shared by every arm") is **withdrawn**. Inferring machine admission from accidental overlap across arms is unsound: a single-arm machine restricting `a` to even numbers would reject odd starts admitted by the machine's root, adding an unrelated arm would silently weaken machine admission, and empty machines, client-visible arm subsets, equivalent Schemas with distinct identities, and row-keyed `Machine.each` children have no well-defined intersection.

**Decision:**

- **`Machine.check(machine, state)` is root-only:** it admits `state` against `machine.stateSchema` at `at: []`. If explicit machine-level invariants beyond `stateSchema` are ever introduced, they must be explicitly declared on `Machine.make` as machine obligations preserved by every arm — never inferred from arm metadata.
- **`Transition.check(transition, state)`** checks `transition.obligations.root` (`at: []`) followed by every `transition.obligations.additionalOwners` in placement order.
- **Arm-local obligations stay at dispatch:** `Machine.dispatch` / `dispatchClient` / `update` run the selected arm's full `State` stage (the machine's root Schema plus the arm's own root/carried owners). An arm with a stricter Schema than the machine's root may still decline a machine-admitted state with `Why.State`.
- **`Machine.update` stays total:** on any arm refusal (including arm-local `Why.State`), `update` returns its supplied `state` unchanged and emits nothing. Callers wanting structured refusals use `Machine.dispatch`.

### 1.4 Closed `Transition` obligation algebra (Row 298 / Item 80 (a))

To eliminate dual live-Schema / recorded-check representations and `{ ...t, ... }` obligation loss by construction, every executable transition and transform goes through one closed module (`transitionAlgebra.ts`):

```ts
// transitionAlgebra.ts (closed construction & transform module)
export interface OwnedObligation {
  readonly at: ReadonlyArray<string>
  readonly check: Check               // portable predicate (used by Compile / encodeLoadable)
  readonly stage: WrittenStage        // runtime copy + check stage (reference or loaded host)
  readonly liveSchema: Option.Option<Schema.Top> // optional metadata for codecs / SQL / provers
}

export class RootAdmission<State> {
  readonly #rootAdmissionBrand = true
  readonly obligation: OwnedObligation // invariant: obligation.at.length === 0
  readonly _state?: () => State
  private constructor(obligation: OwnedObligation) {
    this.obligation = obligation
    Object.freeze(this)
  }
}

export class TransitionObligations<State, Input, Supplied> {
  readonly #obligationsBrand = true
  readonly root: RootAdmission<State>
  readonly additionalOwners: ReadonlyArray<OwnedObligation>
  readonly input: {
    readonly accepts: Check
    readonly whole: WholeCheck
    readonly liveSchema: Option.Option<Schema.Codec<Input, unknown, unknown, unknown>>
  }
  readonly supplied: {
    readonly accepts: Check
    readonly whole: WholeCheck
    readonly liveSchema: Option.Option<Schema.Codec<Supplied, unknown, unknown, unknown>>
  }
  private constructor(/* ... */) { /* ... */ Object.freeze(this) }
}

export class ExecutableTransition<State, Input, Emit = never, Supplied = NoSupplied, InputServices = unknown> {
  readonly #transitionBrand = true
  readonly _tag = 'Transition' as const
  readonly obligations: TransitionObligations<State, Input, Supplied>
  readonly when: ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>
  readonly writes: ReadonlyArray<CompiledWrite<State, Input, unknown, Supplied>>
  readonly emits: ReadonlyArray<EmitSpec>
  readonly ensures: Option.Option<ExprType<TransitionPostEnv<State, Input, Supplied>, boolean | null>>
  private constructor(/* ... */) { /* ... */ Object.freeze(this) }
}

export interface TransitionPart<State, Input, Emit = never, Supplied = NoSupplied, InputServices = unknown> {
  readonly _tag: 'TransitionPart'
  readonly shiftedOwners: ReadonlyArray<OwnedObligation>
  readonly input: TransitionObligations<State, Input, Supplied>['input']
  readonly supplied: TransitionObligations<State, Input, Supplied>['supplied']
  readonly when: ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>
  readonly writes: ReadonlyArray<WriteEquation<State, Input, unknown, Supplied>>
  readonly emits: ReadonlyArray<EmitSpec>
  readonly ensures: Option.Option<ExprType<TransitionPostEnv<State, Input, Supplied>, boolean | null>>
}

/** A transition bound to a projected state subset (`Graph.holding`), distinct from full `State`. */
export class ProjectedTransition<Full, Proj, Input, Emit = never, Supplied = NoSupplied> {
  readonly #projectedBrand = true
  readonly _tag = 'ProjectedTransition' as const
  readonly inner: ExecutableTransition<Proj, Input, Emit, Supplied>
  readonly paths: ReadonlyArray<ReadonlyArray<string>>
  readonly _full?: () => Full
  private constructor(/* ... */) { /* ... */ Object.freeze(this) }
}
```

**How every constructor and transform preserves obligations by construction:**

| Operation | Behavior in `transitionAlgebra.ts` |
| --- | --- |
| `Transition.make`, `Transition.opaque` | Validates `writeTargetsProblem`; builds `RootAdmission` + `input`/`supplied` from live Schemas; compiles each `WriteEquation` via `bindWrite`; returns `ExecutableTransition`. |
| `Transition.assemble` | Validates `writeTargetsProblem`; requires an explicit root Schema (or `RootAdmission`) — rejects missing/child-only admission; binds equations via `bindWrite` (never spreads prior `CompiledWrite`s). |
| `Interpreter.load` | Verifies an owner at `at: []` in `keeps` (`MissingAdmission` otherwise); builds `RootAdmission`, `additionalOwners`, `input`, and `supplied` uniformly from portable checks; binds writes via `bindLoadedWrite`. |
| `withGuard(t, when)` (used by `insideState`) | Copies `t.obligations`, `t.writes`, `t.emits`, `t.ensures` verbatim inside `transitionAlgebra.ts`; no recompilation, no obligation loss. |
| `Transition.lift(path, child, options)` | Shifts `child.obligations.root` + `child.obligations.additionalOwners` under `path.segments`, preserves `child.obligations.input` and `.supplied` verbatim (including loaded-only checks!). If an outer root Schema exists (`options.state` or `path.root`), builds outer `RootAdmission` and re-binds all `WriteEquation`s cleanly via `bindWrite` → `ExecutableTransition<Outer, …>`. If no outer root Schema exists, returns `TransitionPart<Outer, …>` (cannot enter any executable door until placed under a root Schema). |
| `withStateSchema(arm, machineSchema)` | Accepts `ExecutableTransition` or `TransitionPart`. Binds `machineSchema` as `RootAdmission` (preserving any existing root + `additionalOwners` from `arm`, including loaded-only checks, with zero `liveOwnerCount` slicing), preserves `arm.obligations.input`/`.supplied`, and re-binds all `WriteEquation`s cleanly via `bindWrite`. |
| `Machine.each` (`placeEach`) | Wraps `child.obligations.input` with the row-key check (preserving loaded input checks), keeps `child.obligations.supplied` verbatim, enforces `child.obligations` per matched row, and binds outer list writes via `bindWrite`. Returns `ExecutableTransition` when `list` carries a root Schema, else `TransitionPart`. |
| `Graph.holding(t, plan)` (`project`) | Builds `ProjectedTransition<Full, Proj, …>` with `plan.schema` as `RootAdmission<Proj>`, projected `additionalOwners` (refusing projection by name if an opaque recorded-only owner falls under `plan.paths` and cannot be projected), and freshly bound `CompiledWrite`s against `plan.schema`. Never casts `plan.schema` to `Full`, and never returns `Checked<Full>`. |

Raw `{ ...t, ... }` reconstruction is banned statically (private `#transitionBrand`) and audited by `census:transition-algebra` in `pnpm rules` (row 298). The interim `preserveAdmission` helper in `transitionAssemble.ts` is deleted.

### 1.5 The admission API and `checkedSchema` (R2-M8)

```ts
export const check: <X extends ExecutableTransition.Top | Machine.Top>(
  definition: X,
  state: NoInfer<StateOf<X>>,
) => Result.Result<Checked<StateOf<X>>, Refused>
```

`Transition.check` and `Machine.check` are the same single runtime entry point over the definition's `State` stage (`writtenStage.copy` + owner checks): one copy, one order, per-owner weak marks, one refusal type (`Refused`). `checkedState` and `Machine.startsOf` are deleted.

**`checkedSchema` contract for synchronous and effectful Schemas (R2-M8):**

```ts
export const checkedSchema: <X extends ExecutableTransition.Top & HasStateCodec>(
  definition: X,
) => Schema.Codec<
  Checked<StateOf<X>>,
  EncodedOf<X>,
  DecodeServicesOf<X>,
  EncodeServicesOf<X>
>
```

- **Decode:** runs the underlying state codec's decode with the caller's `ParseOptions` (preserving `onExcessProperty: 'error'`, transformations such as `NumberFromString`, and async or service-dependent decodes requiring `DecodeServicesOf<X>`). Then runs synchronous admission `check(definition, decoded)`.
- **Asynchronous / service-dependent check returning `Unavailable`:** a Schema may decode successfully using services or async checks while its synchronous whole-check returns `Why.Unavailable`. Because synchronous step doors cannot admit such a value, `checkedSchema` **refuses** it with a structured `SchemaIssue` at the refusal's exact `at` path carrying the `Refused` (`Why.Unavailable`, `Why.State`, or `Why.Unreadable`) — never text and never handing out `Checked<S>` for a value that steps cannot admit.
- **Encode:** delegates directly to the underlying codec's encode (`EncodeServicesOf<X>`).
- **Machines without retained codec types:** `HasStateCodec` rejects erased-codec machines (`machineTypes.ts` today erases `Encoded` and services to `unknown`) at compile time until item 69 step 4 preserves codec types.
- **History runner codec:** retains its wire codec (`buildHistoryValueCodec`, which handles escaping and redaction markers beyond the state Schema) and explicitly pipes every decoded state through `Machine.check`, mapping refusal to `RunFailed({ reason: 'invalid-answer', … })`.

**Compiled forms:** `Compile.transition(t)` and `Compile.machine(m)` return a step object with a lowered `.check(heldState)` method running the lowered `State` stage over `Held<State>` with separate `PortableCheck` marks.

### 1.6 Complete runtime admission inventory (R2-H4, R2-M1)

Every whole-state consumer enforces runtime admission against its own contract before trusting `state`. Per-owner weak marks (`stateChecked.ts`) make re-checking an already-admitted frozen copy an O(1) lookup without trusting the static phantom.

| Consumer | Type signature | Admission contract | Exact runtime operation | Copy / projection consumed | Failure channel | Reuse of already-admitted value |
| --- | --- | --- | --- | --- | --- | --- |
| `Transition.step`, `run`, `stepObserved` | `NoInfer<Checked<S>>` → `Checked<S>` | `t.obligations.root` + `additionalOwners` | `State` stage (`t.obligations` copy + check) | Admitted frozen copy (no-op returns `given` if `standsAsGiven`) | `Result.fail(Refused)` (`Why.State` / `Unreadable` / `Unavailable`) | Yes: per-Schema-node weak mark hit if frozen & mutable-free |
| `Interpreter.step`, `run`, `Interpreter` service | `NoInfer<Checked<S>>` → `Checked<S>` | Same as `Transition.step` (or loaded `keeps` with `at: []`) | `State` stage (reference or `host.copied`) | Admitted copy | `Result.fail(Refused)` | Yes: per-Schema or per-`PortableCheck` mark (never shared across contracts) |
| `Machine.dispatch`, `dispatchClient`, `stepObserved` | `NoInfer<Checked<S>>` → `Checked<S>` | Selected arm's `obligations` (includes machine root via `withStateSchema` + arm-local owners) | Dispatches arm, then arm's `State` stage | Admitted copy | `Result.fail(Refused)` (arm-local `Why.State` possible on machine-admitted state) | Yes: root mark hits; arm-local owners checked (or hit own mark) |
| `Machine.update` | `NoInfer<Checked<S>>` → `Checked<S>` | Same as `Machine.dispatch` | Calls `dispatch` (arm `State` stage) | Admitted copy on success; unchanged `state` on refusal | Total: returns `[state, []]` on any refusal | Yes: same as `dispatch` |
| `Compile.transition`, `machine`, `machineClient`, `compile/stored` | `Checked<Held<S>>` → `Checked<Held<S>>` (plus `.check`) | Lowered `PortableCheck` owners (`at: []` required) | Lowered `State` stage (`loweredWritten.ts`) | Lowered admitted copy | `{ ok: false, why: LoweredWhy }` | Yes: per-`PortableCheck` weak mark (untrusted keyed indexes excluded) |
| `Interpreter.load` / `Artifact.decodeLoadable` | `Loadable<S, …>` → `ExecutableTransition<S, …>` | Must carry `RootAdmission` (`at: []` in `keeps`) | Validates root owner at load/decode; step runs lowered `State` stage | Loaded admitted copy at step | `MissingAdmission` at load; `BundleRefusedError` at encode/decode; `Refused` at step | Per-`PortableCheck` mark at step |
| `hostBatch` | Wire boundary (raw JSON) | Lowered `PortableCheck` owners | Lowered `State` stage on wire state | Lowered admitted copy | `Answer.Refused` (`stage: 'State'`) | Never (untrusted wire input) |
| `Machine.make({ start })` | `S` (maker) → `Option<Checked<S>>` | `machine.stateSchema` (root-only) | `Machine.check(machine, start)` | Admitted copy stored on `machine.start` | Throws `MachineStartRefused` carrying `Refused` (replaces `checkedState` text) | Re-check on fresh input; result enters root weak mark |
| `Graph.reachable` | `NoInfer<Checked<S>>` → `Result<Reach<A>, Refused>` | `machine.stateSchema` (root-only) | `Machine.check(machine, state)` at entry before `Path.readAt` | Admitted copy | `Result.fail(Refused)` (never silently trusts forged state) | Yes: O(1) root weak mark hit |
| `Graph.resume` | `NoInfer<Checked<S>>` → `Result<ResumePlan<S>, PrivateOperand \| Refused>` | `machine.stateSchema` (root-only) | `Machine.check(machine, state)` once at entry; passes admitted copy to `allow`, `storagePaths`, internal `reachableAdmitted`, `project`, `specialize` | Admitted copy → produces projected `plan.state` + `plan.schema` | `Result.fail(PrivateOperand \| Refused)` | Yes: O(1) root weak mark hit |
| `Graph.holding` (projected definition) | `ProjectedTransition<Full, Proj, …>` | `plan.schema` at root `[]` + projected `additionalOwners` | `State` stage over `ProjectedTransition.inner` | Admitted projected copy (`Checked<Proj>`, never `Checked<Full>`) | `Result.fail(Refused)` (or projection refusal at `holding` for opaque recorded owner) | Yes: per-projected-Schema mark; never reuses full-state marks |
| `History.generated` (incl. 0 commands!), `author(…).start`, `authorContract`, `witnessTrace`, `witness` | `NoInfer<Checked<S>>` | `machine.stateSchema` (root-only) | Explicit `Machine.check(machine, start)` BEFORE command loop (runs even when `commands.length === 0`) | Admitted copy stored in `history.start` and passed to steps | `HistoryEncodeError({ phase: 'schema', refusal })` (replaces `checkedState` catch) | Yes: O(1) root weak mark hit |
| `History.recording` | `NoInfer<Checked<S>>` | `machine.stateSchema` (root-only) | Explicit `Machine.check(machine, start)` at entry | Admitted copy stored in `Recording.start` and `Recording.state` | `Result.fail(HistorySchemaError \| Refused)` | Yes: O(1) root weak mark hit |
| `History.record` | `Recording<M>` | Selected arm's obligations | `stepObserved` (runs arm `State` stage on `rec.state`) | Admitted next state stored in `Recording.state` | `RecordStep.result: Result<…, Refused>` | Yes: root mark hits; arm-local owners checked |
| `History.runner` | Wire decode → `StepAnswer<M>` (`Checked<S>`) | History value codec + `machine.stateSchema` | `decodeState(unescaped)` THEN `Machine.check(machine, nextState)` | Admitted copy returned as `Admitted.next` | `RunFailed({ reason: 'invalid-answer', … })` | Never on wire decode (freshly decoded) |
| `Journal.open` | `NoInfer<Checked<S>>` | `machine.stateSchema` (root-only) | `Machine.check(machine, start)` before normalizing redacted markers & persisting | Admitted copy (with redacted markers normalized) | `Refused` (replaces `JournalInvalidStartError`; documented break in §6.1) | Yes: O(1) root weak mark hit |
| `Journal` recovery (`readHead`, used by `append`, `appendRaw`, `install`, `checkpoint`) | Internal recovery from `JournalStore` | `machine.stateSchema` (root-only) | `Machine.check(machine, recovered)` on BOTH `snap.headState` (removing raw `as StateOf<M>` cast) AND replayed segment head | Admitted copy | `JournalStoreError({ operation: 'read', stream, detail, cause: refused })` | Yes for in-memory frozen snapshot (weak mark hit); full check on deserialized/corrupt store data |
| `Journal.install` | External `ObservedWrite`s | `machine.stateSchema` (root-only) | `applyObserved` (returns plain `S`), THEN `Machine.check(machine, nextState)` (replaces ad-hoc `checkerOf`) | Admitted copy | `JournalInstallError({ stream, reason: 'invalid-state', at, refusal })` | Never (freshly mutated by external writes) |
| `Temporal.explore`, `generate`, `reach`, `Machine.reachability` | `from?: ReadonlyArray<Checked<S>>`; `assumptions.start` (drawn) | `machine.stateSchema` (root-only) | Explicit `Machine.check(machine, s)` on every `from` element and every drawn `assumptions.start` value (`machine.start` already checked at `Machine.make`) | Admitted copies | `TemporalInvalidStartError({ refusal })` / `Refused` (replaces `checkedState` throw) | Yes for `from` / `machine.start` (weak mark hit); never for freshly drawn starts |
| `Transition.can`, `Machine.affordances`, `intent.can` | `PartialEnv` | None (expressly partial/untrusted state) | Reads partial environment; claims answers over admitted states only (documented in `seams.md`) | Partial env as given | Guard/eval refusal or boolean | N/A |
| `Machine.applyObserved`, lowered observed replay | `(machine, state: Checked<S>, writes) => S` | None on output | Returns **plain `S`** (never `Checked<S>`); callers re-admit via `check` | Plain unverified state | Throws / `Result` on invalid write | Never on output |
| `Transition.evaluateStep`, `Transition.stepWith`, `Machine.startsOf` | Removed from public barrel | Internal only | — | — | — | — |

### 1.7 Mark machinery and contract isolation

`stateChecked.ts` holds one Effect-free weak-mark machinery (weak set per owner token, frozen values only, mutable descendants and untrusted keyed indexes excluded as in `loweredWrittenCheck.ts`). **Entries are never shared between reference Schema nodes and lowered `PortableCheck` tokens** (P3: plain `{ _tag: 'Some', value: 3 }` is valid for lowered `Option` and refused `State` by reference `Option`). Marks are written only by `State` and `Written` stages. Effect `Equal`/`Hash` is never used as admission evidence.

## 2. (b) Absence, residual obligations, and controlled executable writes

### 2.1 Separating storage decision from proof of admission (R2-H1)

Round 2's table mapped declared absence forms (`none`, `null`, `omitted`, `undefined`) unconditionally to `Verdict = 'fits'` and let provers treat `fits` as proof. That is **unsound** — already disproved by `test/abstract-policy-review-fixes.test.ts:225–252`:

```ts
const SomeOnly = Schema.Option(Schema.Finite).check(
  Schema.makeFilter(opt => Option.isSome(opt), { title: 'mustBeSome' }),
)
```

Writing logical `null` to `{ opt: SomeOnly }` produces `Option.none()`, which the filter rejects (`Transition.step` fails and `Abstract.checkTransition` must not prove `True`). The same defect occurs for:
- a nullable field (`NullOr(Int)`) with a refinement rejecting `null`;
- an optional field (`optionalKey(Int)`) whose enclosing struct has a cross-field filter requiring the key's presence;
- a union admitting multiple absence forms with different restrictions (e.g., `Union([SomeOnly, Schema.Null])`, where a fresh `null` write chooses rank-1 `Option.none()` while preserving an existing `null` keeps `null`);
- `Schema.OptionFromNullOr(Schema.Finite).check(isSome)` written from a nullable input (`test/abstract-policy-review-fixes.test.ts:238–252`);
- `Schema.Unknown` vs `Schema.Date` (both undeclared `'defer'`, storing `null`, accepted by `Unknown` and rejected by `Date`).

**Required separation:**

1. **Finite storage decision (Effect-free leaf `absenceTable.ts`):** Given an `Absence` descriptor and what the place holds (`Held`), decide ONLY:
   - what stored candidate writing logical `null` produces (`nullStores(absence, held): Stored`), and
   - the storage disposition (`nullStorageDisposition(absence): 'declared' | 'deferred' | 'refused'`): whether the place declares absence form(s), defers candidate `null` to its Schema, or refuses `null` at the storage step (`Invalid` at `WriteOrder` stage `'Hold'`, row 289).
   The descriptor NEVER returns `'fits'`.
2. **Residual Schema obligations (Schema-derived, checked by proof readers):** When `nullStorageDisposition(absence)` is `'declared'` or `'deferred'`, proving that writing `null` yields a valid state requires discharging ALL remaining obligations on every reachable stored candidate produced by `nullStores(absence, held)`:
   - *Field-level obligations:* every refinement/filter on the target AST (including wrapper filters on `Option` like `SomeOnly` and `OptionFromNullOr`, filters on `NullOr`, and opaque `Declaration` checks like `Date`), checked via `takesExactly(fieldAst, candidate)` (or solver encoding) and wrapper-unread detection (`wrapperUnread`).
   - *Enclosing obligations:* every filter/refinement on any ancestor struct, union, or carried owner covering the target (critical for `'omit'`, where the key is deleted and only enclosing struct/owner checks see its absence).
   - *Fresh vs preserved absence:* proof readers must account for both the fresh ranked candidate (`nullStores(absence, 'fresh')`) and any preserved absence (`'keep'`) reachable from admitted start states in multi-absence unions.
   - *Undecided default:* if any residual field or enclosing check cannot be represented (unread filter, opaque declaration, enclosing struct filter), the proof reader MUST answer **undecided (`Unknown`)**, never `True`. Proof-time caching may memoize `(ownerAst, target, candidateKind) → proved | refuted | undecided` derived from the full AST — never from the 4-form `Absence` descriptor alone.

### 2.2 Immutable, Effect-free, sealed `Absence` (R2-H2, R2-M3)

Round 2's `Absence` used a `ReadonlySet<AbsenceForm>` (mutable backing set, non-JSON-compatible) and a `declare class` with a public implicit constructor (`new Absence()` compiled). Round 3 fixes both:

```ts
// absenceTable.ts (Effect-free leaf: zero imports from `effect` or `src`)
export const AbsenceForms = ['none', 'null', 'omitted', 'undefined'] as const
export type AbsenceForm = (typeof AbsenceForms)[number]
export type Undeclared = 'refuse' | 'defer'

export const AbsenceBit = {
  none: 1,
  null: 2,
  omitted: 4,
  undefined: 8,
} as const

let makeAbsenceInternal!: (mask: number, undeclared: Undeclared) => Absence
let isAbsenceInternal!: (u: unknown) => u is Absence

/**
 * Immutable absence descriptor for one Schema place.
 * Sealed: `new Absence()` and `{ ...a }` fail to compile; `Object.freeze` enforces runtime immutability.
 */
export class Absence {
  readonly #absenceBrand = true
  readonly mask: number
  readonly undeclared: Undeclared

  private constructor(mask: number, undeclared: Undeclared) {
    this.mask = mask
    this.undeclared = undeclared
    Object.freeze(this)
  }

  has(form: AbsenceForm): boolean {
    return (this.mask & AbsenceBit[form]) !== 0
  }

  get isEmpty(): boolean {
    return this.mask === 0
  }

  /** Canonical wire form list in rank order (compatible with existing `PortableAbsence` JSON). */
  toForms(): ReadonlyArray<AbsenceForm> {
    const out: Array<AbsenceForm> = []
    for (const form of AbsenceForms) if (this.has(form)) out.push(form)
    return Object.freeze(out)
  }

  static {
    makeAbsenceInternal = (mask, undeclared) => new Absence(mask, undeclared)
    isAbsenceInternal = (u): u is Absence =>
      typeof u === 'object' && u !== null && #absenceBrand in u
  }
}
```

- **Zero `Set`, zero Effect runtime imports, frozen at construction.**
- **Private constructor + `#absenceBrand`:** `new Absence(...)`, `class Sub extends Absence {}`, `{ ...validAbsence, mask: 1 }`, and literal `{ mask: 1, undeclared: 'refuse' }` all fail to compile (`tsrs`-verified).
- **Wire compatibility:** `PortableAbsence` keeps its existing JSON array of `AbsenceForms` plus derived `write`; decoders (`bundleDecode.ts`, `Artifact.decodeLoadable`) derive `Absence` from the receiver Schema via `absenceAt(ast)` and compare against the wire descriptor; `interpreterLoad.ts` alone holds the module-private `believedAbsence(encoded)` maker for trusted build outputs.
- **Public barrel exports `export type { Absence }`** (never the constructor); internal construction flows through `makeAbsenceInternal` restricted to `absenceShape.ts`, the verified decoders, and `interpreterLoad.ts` (held by census §6.3).

### 2.3 Controlled executable writes: `WriteEquation`, sealed `WritePlan`, sealed `CompiledWrite` (R2-H3)

Round 2's structural `WritePlan` union and `TransitionWrite` interface allowed both `{ ...validWrite, plan: { _tag: 'Store' } }` and `{ ...optionWrite, plan: nullableWrite.plan }` (exchanging authentic plans across writes). Round 3 separates the inspectable equation from the sealed executable product:

```ts
// transitionShape.ts / transitionWrite.ts
/** Public, inspectable write equation: carries ZERO derived execution metadata. */
export interface WriteEquation<State, Input, V = unknown, Supplied = NoSupplied> {
  readonly _tag: 'WriteEquation'
  readonly target: ReadonlyArray<string>
  readonly value: ExprType<TransitionEnv<State, Input, Supplied>, V>
}

export type WriteImpossibility =
  | { readonly _tag: 'UnwritableVariant'; readonly detail: string }
  | { readonly _tag: 'UnsupportedDestination'; readonly detail: string }

export type WritePlanKind =
  | { readonly _tag: 'Store' }
  | { readonly _tag: 'Hold'; readonly plan: HoldPlan }
  | { readonly _tag: 'Impossible'; readonly reason: WriteImpossibility }

/** Sealed write plan: `new WritePlan()` and literal `{ kind: { _tag: 'Store' } }` fail to compile. */
export class WritePlan {
  readonly #writePlanBrand = true
  readonly kind: WritePlanKind
  private constructor(kind: WritePlanKind) {
    this.kind = kind
    Object.freeze(this)
  }
}

/**
 * Sealed executable write binding equation, variant checks, and storage plan together.
 * Neither `{ ...w, plan: literal }` nor `{ ...optionWrite, plan: nullableWrite.plan }` compiles.
 */
export class CompiledWrite<State, Input, V = unknown, Supplied = NoSupplied> {
  readonly #compiledWriteBrand = true
  readonly _tag = 'CompiledWrite' as const
  readonly equation: WriteEquation<State, Input, V, Supplied>
  readonly variant: Result.Result<VariantWrite, string>
  readonly plan: WritePlan
  private constructor(
    equation: WriteEquation<State, Input, V, Supplied>,
    variant: Result.Result<VariantWrite, string>,
    plan: WritePlan,
  ) {
    this.equation = equation
    this.variant = variant
    this.plan = plan
    Object.freeze(this)
  }
  get target(): ReadonlyArray<string> { return this.equation.target }
  get value(): ExprType<TransitionEnv<State, Input, Supplied>, V> { return this.equation.value }
}
```

- **Rebinding always discards old derived metadata:** `TransitionAlgebra` (`assemble`, `lift`, `withStateSchema`, `placeEach`, `project`) accepts `WriteEquation` or extracts `write.equation` from an existing `CompiledWrite` and calls `bindWrite(equation, destinationAst)` freshly. No derived `variant` or `plan` ever survives a rebind.
- **Exact semantics and failure timing of `Impossible` (R2-H3):**
  1. *Statically invalid write definitions* (duplicate or overlapping targets via `writeTargetsProblem`, raw `ReadonlySet`/`HashSet` destination, lifting through an `Option`): **thrown at definition time** (`Transition.make` / `assemble` / `lift`), never producing a `CompiledWrite`.
  2. *Unavailable in the currently held runtime variant* (e.g. writing field `b` when the state holds variant `A`, or changing a union tag field alone): represented by `variant: Result.succeed(VariantWrite)` with `WritePlan` = `Store` or `Hold`; refuses at runtime at `WriteOrder[0] = 'Variant'` with `Why.Unwritable`.
  3. *Impossible across every variant due to untagged/conflicting union structure* (`variantOf` returns `Result.fail(detail)`): `WritePlan` is `Impossible({ _tag: 'UnwritableVariant', detail })`; refuses at runtime at `WriteOrder[0] = 'Variant'` with `Why.Unwritable({ target, detail })`.
  4. *Missing storage capability / unsupported destination* (e.g. a loaded or projected destination whose write cannot be lowered under the requested profile or host capability): `WritePlan` is `Impossible({ _tag: 'UnsupportedDestination', detail })`; refused at `Compile` / `encodeLoadable` time for profile-unsupported writes, or at `WriteOrder[3] = 'Hold'` with `Why.Unwritable` at runtime.

### 2.4 Writer inventory after Row 296 (R2-H5)

Row 296 decision D **removes destination storage construction from all expression constructors** (`Rec.make`, `Rec.with`, `Arr.append`, `Arr.with`, patch folds, partial rows, compiled record/list builders) and deletes `FieldHoldKey` / `HoldPlanDescriptor` from term operands. Expression constructors build logical values only; only destination writes and explicit storage boundaries consume `WritePlan` and `Absence`:

| Destination writer / reader | Today | Post-Row-296 + Item 75 |
| --- | --- | --- |
| `transitionAlgebra.ts` (`bindWrite`, replacing `transitionAssemble.ts`) | optional `holds`/`optionHold` | returns sealed `CompiledWrite` with required sealed `WritePlan`; `holds`/`optionHold` deleted |
| `transitionStep.ts`, `writeHoldRun.ts`, `passes/held.ts` | reads `write.holds ?? write.optionHold` | matches `write.plan.kind` (`Store` / `Hold` / `Impossible`) |
| `loweredHold.ts`, `loweredRows.ts` | own copy `absenceHeld` (#887) + separate direct `Option` branch | interprets `absenceTable.nullStores` for both `Absence` and direct `Option` null handling; keeps `Plan` vs `UnkeyedPlan` split so unkeyed pages tree-shake keyed code |
| `Path.set` (explicit storage write API) | `writePlanOf` + `heldAbsence` | consumes `WritePlan` + `nullStores` |
| `machineEachFold.ts` (row-patch destination write), `transitionOpaque.ts` | reads `write.holds ?? write.optionHold` | consumes `write.plan` (destination writes only; expression-level `fieldHoldsOf` for `Rec.make` deleted by Row 296) |
| Bundle / Loadable (`bundleDecode.ts`, `interpreterLoad.ts`) | `PortableAbsence` hydrated into `WriteHolds` | derives `Absence` from receiver Schema and compares; `interpreterLoad` uses private `believedAbsence` |
| `sqlStatements.ts` | `absenceOf(each).nullWrite` | reads `nullStorageDisposition` + `nullStores(…, 'fresh')`; `'declared'` with unlowerable check or `'deferred'` without representable SQL `CHECK` declines lowering by name |
| `abstract/fits.ts`, `abstract/stepCheck.ts`, `prove/fits.ts`, `prove/transition.ts` | `nullWrite === 'fits'` (unsound on `SomeOnly` without extra check) | reads `nullStorageDisposition` + `nullStores`; `'refused'` refutes; `'declared'` and `'deferred'` MUST discharge field-level (`takesExactly` / wrapper checks) AND enclosing struct/owner obligations on reachable stored candidates, else answer `Unknown` |
| `Rec.make`, `Rec.with`, `Arr.append`, `Arr.with`, `writeHoldsCodec.ts` (`FieldHoldKey` / `HoldPlanDescriptor`) | built storage forms on operands | **Removed from writer inventory** (deleted by Row 296 D; expression operators produce logical values only) |
| `absenceOf` (`@doeixd/metakit/build`) | exposes `nullWrite`, `absentWrite` | exposes `absence: Absence`, `inner`, `present`, `Option` shape facts, `mayBeAbsent`; `nullStorageDisposition` and `nullStores` come from `absenceTable.ts` |

## 3. (c) Complete controlled paths and deep read-plan identity (Row 296)

### 3.1 Why Round 2's `PathRead` failed (R2-H2, R2-H5, R2-M7)

Round 2 had three structural flaws: (1) `PathRead` had a public implicit constructor (`new PathRead()` compiled); (2) `bound`, `root`, and `set` stayed on the structural outer `PathNode`, allowing `{ ...validPath, bound: anotherBinder }`, `{ ...validPath, root: anotherRoot }`, and `{ ...validPath, read: otherPath.read }`; (3) `PathRead` carried only shallow `forms` and accepted a caller-chosen string `'term' | 'loaded' | …` for storage-only paths, conflicting with Row 296's deep `ReadPlan` and allowing any caller to pick an approved string category.

### 3.2 Sealed `PathRead` and sealed `PathNode`

Both the inner descriptor (`PathRead`) and the complete outer executable node (`PathNode`) are sealed classes with `private constructor()` and `#brand`. All path metadata — segments, Row 296's deep `ReadPlan` (with its canonical `ReadPlanFingerprint`), terminal `ast`, `bound`, `root`, and typed `StorageOrigin` — is bound atomically inside `PathRead`, and `PathNode` wraps `PathRead` plus optional `label` as one indivisible product. (Under Row 296, set reads belong to the deep `ReadPlan`, so the separate `set?: HeldSetAccess` hook leaves `PathNode`.)

```ts
// pathRead.ts (Effect AST layer; deep ReadPlan imported from Row 296's heldRead.ts)
export type ReadPlanFingerprint = string & { readonly __readPlanFingerprint: unique symbol }

export interface DeepReadPlan {
  readonly fingerprint: ReadPlanFingerprint
  readonly shallowForms: ReadonlyArray<HeldRead> // length === segments.length + 1 (compat / printers)
  readonly isIdentity: boolean
  readonly read: (env: unknown) => Result.Result<unknown, Refusal>
}

/** Module-private capability tokens: cannot be forged outside their owning modules. */
export declare class OpaqueEnvToken { readonly #opaqueEnv: true; private constructor() }
export declare class LoadedPathToken { readonly #loadedPath: true; private constructor() }
export declare class EnvSliceToken { readonly #envSlice: true; private constructor() }

export type StorageOrigin =
  | { readonly _tag: 'BoundElement'; readonly binder: Binder }
  | { readonly _tag: 'EnvironmentRoot'; readonly root: 'state' | 'input' | 'supplied' | 'next' }
  | { readonly _tag: 'OpaqueEnv' }
  | { readonly _tag: 'Loaded' }

export class PathRead {
  readonly #pathReadBrand = true
  readonly segments: ReadonlyArray<string>
  readonly plan: DeepReadPlan
  readonly ast: Option.Option<SchemaAST.AST>
  readonly bound: Option.Option<Binder>
  readonly root: Option.Option<PathRoot>
  readonly storage: Option.Option<StorageOrigin>

  private constructor(/* frozen fields */) { /* ... */ Object.freeze(this) }
}

export class PathNode {
  readonly #pathNodeBrand = true
  readonly _tag = 'Path' as const
  readonly read: PathRead
  readonly label: string | undefined

  private constructor(read: PathRead, label: string | undefined) {
    this.read = read
    this.label = label
    Object.freeze(this)
  }

  get segments(): ReadonlyArray<string> { return this.read.segments }
  get ast(): Option.Option<SchemaAST.AST> { return this.read.ast }
  get bound(): Option.Option<Binder> { return this.read.bound }
  get root(): Option.Option<PathRoot> { return this.read.root }
  get plan(): DeepReadPlan { return this.read.plan }
}
```

- **Verified by `tsrs`:** `new PathRead()`, `new PathNode()`, subclassing either, `{ ...validPath, bound: otherBinder }`, `{ ...validPath, root: otherRoot }`, `{ ...validPath, read: otherPath.read }`, `{ ...validPath, segments: ['x'] }`, and literal `{ _tag: 'Path', read: validPath.read, … }` all fail to compile.
- **No string-selected storage escape hatch (R2-M7):** storage-only construction requires the actual typed witness:
  - `PathRead.forBoundElement(binder: Binder, segments, ast?)`: requires an actual `Binder` from `Node.binder()` (cannot be called for an unbound state path).
  - `PathRead.forEnvironmentRoot(token: EnvSliceToken, root, segments)`: private to environment builders (`transitionMake.ts`, `machineMakeStates.ts`, `machineEach.ts`).
  - `PathRead.forOpaqueEnv(token: OpaqueEnvToken, segments)`: private to `transitionOpaque.ts` / `transitionLift.ts`.
  - `PathRead.forLoaded(token: LoadedPathToken, segments, carriedPlan)`: private to `interpreterLoad.ts`; carries the decoded/trusted deep read plan rather than falling back to bare `'storage'`.
  - Passing a raw string like `'loaded'` or `'term'` is a compile error (`tsrs`-verified).

### 3.3 Makers, downstream `packages/entity`, and deep plan identity (R2-H5, §5.3)

| Maker | Where | Purpose |
| --- | --- | --- |
| `PathRead.walk(schemaPath)` | `pathSchema.ts` | Derives deep `DeepReadPlan`, `ast`, and `root` from a Schema walk (`Path.from(schema)`). |
| `PathRead.ending(segments, ast)` | `pathSchema.ts` | Derives deep `DeepReadPlan` for terminal `ast` with storage above (`Path.make(segments, ast)`). |
| `PathRead.insertPrefix`, `join`, `reroot`, `narrow`, `stripRoot`, `withLabel` | `pathRead.ts` | Rewrites an existing authentic `PathNode` while recomputing/preserving its deep `DeepReadPlan`, `bound`, and `root`. |
| `PathRead.derive(encoded, receiver)` | decoders (`artifactClaims.ts`, `bundleDecode.ts`) | Derives deep `DeepReadPlan` from `receiver` Schema; preserves compatibility where equivalent forms at an `exact` position yield the same identity fingerprint, and verifies `ReadPlanFingerprint` wherever deep reads can differ. |
| `Path.fromSchema(segments, schema)` & `Path.prefix(path, prefix)` (**published**, `@doeixd/metakit/build`) | `path.ts` | Published controlled makers for downstream builders such as `packages/entity/src/writeTransition.ts`, eliminating its raw `Node.Path({ segments, ast })` calls without exposing `Node.Path`. |

`Node.Path` is removed as a constructor from `/node`; `Node.PathNode` stays exported as a readable type (`export type { PathNode }`). `historyReplay.ts` (`snapshotNode`) deep-clones/validates authentic `PathNode`s through `PathRead`'s controlled rebuilder rather than `Node.Path({ ... })`.

**Shared deep plan identity across all readers (R2-H5):**

- `Node.key` includes `path.read.plan.fingerprint` (alongside `segments` and binder scope/depth) whenever `!path.read.plan.isIdentity` (so two paths with identical segments and identical shallow forms — e.g., whole-record `{ opt: Option(Int) }` vs `{ opt: Int }` — produce distinct keys!).
- `readsAlike` (`ops/kind.ts`, consumed by residualize/partial evaluation) compares `path.read.plan.fingerprint` (plus segments, binder, and root anchoring).
- Abstract and Z3 reflexivity checks (`abstract/opsDecide.ts`, `abstract/opsRows.ts`, `abstract/lists.ts`, `prove/text.ts` — the `#896` candidates) compare via `Node.key` / `readsAlike`, so they can never prove reflexivity across differing deep read plans.
- Definition hashing and `artifactClaims.ts` enforce the Row 296 plan-fingerprint compatibility law: serialized `read` + forms agree iff `ReadPlanFingerprint` agrees; any discrepancy includes the fingerprint in the hash and is rejected at decode.
- **Version-key coordination:** Row 296 lands first (`CODEC_VERSION` 4, `EVALUATION_VERSION` 8, `metakit/lowered@3`). Item 75 builds directly on Row 296's `DeepReadPlan` and `ReadPlanFingerprint`; if Item 75 alters any `Node.key` output beyond Row 296, it bumps the affected version keys per row 295 E.

### 3.4 `Path.get` refusal and deep logical-read contract (R2-M6)

`Option<A>` alone cannot distinguish an absent path (`None`), a present logical value (`Some(v)`), and a refused read (e.g., Effect `Option.some(1)` at `Schema.Unknown`, an ambiguous untagged union under Row 296, or a getter/cycle).

- **New refusal-aware API:**
  ```ts
  export const getResult: <Env, A>(
    path: Path<Env, A>,
    env: Env,
  ) => Result.Result<Option.Option<LogicalOf<A>>, Node.Refusal>
  ```
  Reads through `path.read.plan` (the same deep logical plan as `Expr.evalResult`), returning `Result.succeed(Option.none())` when a segment is missing, `Result.succeed(Option.some(logicalValue))` when present and valid, and `Result.fail(refusal)` on refusal (`unsupported`, `ambiguous`, `unreadable`, etc.).
- **Convenience `Path.get` contract:**
  - On a **Schema-typed path** (`Option.isSome(path.read.ast)`): delegates to `Path.getResult` (returning `Option.Option<LogicalOf<A>>`). Its admitted input domain is values admitted by the path's Schema within `covers` (where the deep read never refuses). Outside that domain (when `getResult` returns `Result.fail(refusal)`), `Path.get` **throws** a structured `PathReadRefused` error wrapping `refusal` — never silently unwrapping an illegal Effect `Option` or turning a refusal into `Option.none()`.
  - On a **Schema-free storage path** (Row 296 decision 3): `Path.getStorage` (and raw Schema-free `Path.get`) explicitly keeps storage semantics (reads stored slots without Schema-directed conversion), separating storage phase reads (such as `Graph.reachable` reading a raw phase discriminant on an already-admitted state) from logical term reads.
- **Tests:** nested `Option`s, `Sets.of`, missing keys, plain `{ _tag: 'Some', value: 1 }` records, ambiguous unions, and the `Schema.Unknown` + `Option.some(1)` counterexample (`Path.getResult` returns `Result.fail(unsupported)` matching `Expr.evalResult`; `Path.get` throws rather than returning `Option.some(1)`).

## 4. (d) Effect-free tables, provenance without cycles, and refusal projections

Each finite map lives in an Effect-free leaf with explicit import boundaries (§4.4). **No copy is removed before an independent oracle (Row 294 / Item 78 (a)–(b)) covers it.**

### 4.1 Absence storage table (`absenceTable.ts`, Effect-free; R2-H1, R2-M3)

`absenceTable.ts` absorbs `absenceKinds` and `absentWrites` from `absenceShape.ts` (re-exported there; no second list) and imports **zero** Effect runtime modules:

| `Absence` descriptor | `null` written over matching held form | Fresh / over present value: rank & `Stored` | `nullStorageDisposition` | `shownAsForm` (plain) |
| --- | --- | --- | --- | --- |
| has `none` | `'keep'` | rank 1: `'none'` | `'declared'` | `'none'` |
| has `null` | `'keep'` | rank 2: `'null'` | `'declared'` | `'null'` |
| has `omitted` | `'keep'` | rank 3: `'omit'` | `'declared'` | `'omitted'` |
| has `undefined` | `'keep'` | rank 4: `'undefined'` | `'declared'` | `'undefined'` |
| empty, `undeclared: 'defer'` | — (produces `'null'`) | `'null'` (for Schema to decide) | `'deferred'` | `undefined` |
| empty, `undeclared: 'refuse'` | — | `'refused'` (`Invalid` at write) | `'refused'` | `undefined` |

```ts
// absenceTable.ts (Effect-free: returns plain `AbsenceForm | undefined`, NEVER Effect `Option`)
export type Held = 'missing' | 'undefined' | 'null' | 'none' | 'value' | 'fresh'
export type Stored = 'none' | 'null' | 'omit' | 'undefined' | 'keep' | 'refused'
export type StorageDisposition = 'declared' | 'deferred' | 'refused'

export const nullStores: (absence: Absence, held: Held) => Stored
export const nullStorageDisposition: (absence: Absence) => StorageDisposition
export const shownAsForm: (absence: Absence) => AbsenceForm | undefined
```

The Effect-side adapter in `absence.ts` / witness code wraps `shownAsForm` as `shownAs = (a: Absence): Option.Option<AbsenceForm> => Option.fromUndefinedOr(shownAsForm(a))`, keeping Effect `Option` out of the compiled page bundle.

**Exact `Held` classification and `'keep'` preservation across reference and lowered (`loweredHold.ts`):**
- `'missing'`: key absent on an existing parent object (`!hasPrevious && !fresh`).
- `'undefined'`: own key present with `previous === undefined`.
- `'null'`: own key present with `previous === null`.
- `'none'`: own key present with an `Option.none()` (reference) or `plainOption(previous)?.read === 'none'` (lowered), OR an `Option.some(null)` where the place holds a nullable `Option` that reads as `null` (`absenceWrite.ts:91`, `loweredHold.ts:206–218`).
- `'value'`: own key present with a non-nullish value.
- `'fresh'`: no prior slot exists (newly constructed record or list position).

When `nullStores(absence, held)` returns `'keep'`, both reference and lowered return `previous` unchanged (preserving `Some(null)`, `None`, `null`, `undefined`, or omitted key). The direct `Option` branch in `loweredHold.ts:206–218` delegates its `null` / `raw === null` decision to `nullStores` as well, so deleting `absenceHeld` leaves no second null-storage copy anywhere in `loweredHold.ts`.

### 4.2 Step stages and exact derived membership (`writeStepOrder.ts`; R2-L2)

`StepOrder`, `WriteOrder`, and `CheckingStages` stay tuples in `writeStepOrder.ts`. To prevent silent drift (R2-L2: `satisfies ReadonlyArray<CheckingStage>` did not verify completeness or ordering relative to `'State'`), `BeforeState` is checked by exact bidirectional type equality against a type-level filter of `StepOrder` before `'State'`:

```ts
// writeStepOrder.ts (Effect-free)
type PrefixBefore<T extends ReadonlyArray<string>, Stop extends string> =
  T extends readonly [infer H extends string, ...infer Rest extends ReadonlyArray<string>]
    ? H extends Stop ? readonly [] : readonly [H, ...PrefixBefore<Rest, Stop>]
    : readonly []

type FilterTuple<T extends ReadonlyArray<string>, Allowed extends string> =
  T extends readonly [infer H extends string, ...infer Rest extends ReadonlyArray<string>]
    ? H extends Allowed
      ? readonly [H, ...FilterTuple<Rest, Allowed>]
      : FilterTuple<Rest, Allowed>
    : readonly []

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Assert<T extends true> = T

export type BeforeStateStages = FilterTuple<PrefixBefore<typeof StepOrder, 'State'>, CheckingStage>
export const BeforeState = ['Input', 'Supplied'] as const
export type BeforeStateExact = Assert<Same<typeof BeforeState, BeforeStateStages>>
```

Omitting `'Supplied'`, reordering stages, or adding a stage at/after `'State'` is a compile error (`tsrs`-verified). `historyWire.ts`'s `StepOneStages` becomes `BeforeState`. Execution-algorithm copies (`#906`) remain owned by Item 76.

### 4.3 Refusal: parameterized payloads, pipeline-independent provenance, and projections (R2-M4, R2-M5)

**1. Removing the Item 75 ↔ Item 76 dependency cycle (R2-M4):**

Item 75 owns the internal completion, occurrence record, and claim functions **independently of Item 76's step-0 probe**. The existing reference step (`transitionStep.ts`) produces `StepCompletion` carrying `RefusalOccurrence` directly in Item 75. When Item 76's generic step driver is later evaluated and built, Item 76 consumes Item 75's `RefusalOccurrence` and claim functions — never the reverse. If Item 76's probe fails or is deferred past stage 1's gate, Item 75's refusal design is still complete and independently testable.

```ts
// refusalOccurrence.ts (Effect-free plain data; zero Effect imports)
export type ExprSite = 'Guard' | 'WriteValue' | 'EmitWhen' | 'EmitField' | 'Hold' | 'Mutate'

export interface RefusalOccurrence {
  readonly reason: WhyTag
  readonly stage: StepStage
  readonly writeIndex: number | undefined
  readonly writeStep: WriteStep | undefined      // WriteOrder step when stage === 'Writes'
  readonly ownerIndex: number | undefined        // owner index when stage === 'State' | 'Written'
  readonly exprSite: ExprSite | undefined
  readonly at: ReadonlyArray<PlainSegment>
  readonly origin: PlainOrigin | undefined
  readonly nested: RefusalOccurrence | undefined // e.g. Invalid propagated from nested Machine.each / eval
  readonly detail: OccurrenceDetail              // structured reason-specific data
}
```

Successful steps allocate **no** `RefusalOccurrence` (zero fast-path overhead, §7).

**2. Parameterized payload definitions and exhaustive typed projections (R2-M5):**

Rather than checking tag names alone (`Exclude<keyof WhyFields, Unrecordable>`), `refusalShape.ts` (Effect-free, types + plain constants) parameterizes the shared reason map over representation-specific payload types and requires an exhaustive `ProjectWhy` mapper for every target representation:

```ts
// refusalShape.ts (Effect-free)
export interface WhyRep {
  readonly Segment: unknown
  readonly Origin: unknown
  readonly GuardRefused: Readonly<Record<string, unknown>>
  readonly Evaluation: Readonly<Record<string, unknown>>
  readonly UnknownMessage: Readonly<Record<string, unknown>>
  readonly Unwritable: Readonly<Record<string, unknown>>
  readonly Unreadable: Readonly<Record<string, unknown>>
}

export type WhyFieldsFor<R extends WhyRep> = {
  readonly Input: {}
  readonly Supplied: {}
  readonly State: { readonly at: ReadonlyArray<R['Segment']> }
  readonly UnknownMessage: R['UnknownMessage']
  readonly Guard: { readonly answer: false | null }
  readonly GuardRefused: R['GuardRefused']
  readonly Evaluation: R['Evaluation']
  readonly Unwritable: R['Unwritable']
  readonly Invalid: { readonly origin: R['Origin']; readonly at: ReadonlyArray<R['Segment']> }
  readonly Unreadable: R['Unreadable']
  readonly Unavailable: { readonly stage: CheckingStage; readonly at: ReadonlyArray<R['Segment']> }
  readonly Unobservable: { readonly at: ReadonlyArray<R['Segment']> }
}

export type WhyTag = keyof WhyFieldsFor<WhyRep>
export type UnrecordableTag = 'Unobservable'

export type ProjectWhy<
  From extends WhyRep,
  To extends WhyRep,
  ExcludeTags extends WhyTag = never,
  Ctx = void,
> = {
  readonly [K in Exclude<WhyTag, ExcludeTags>]: (
    payload: WhyFieldsFor<From>[K],
    ctx: Ctx,
  ) => WhyFieldsFor<To>[K]
}
```

Adding a reason or adding a field to any shared variant in `WhyFieldsFor` fails compilation in every projection table until mapped or explicitly dropped (`tsrs`-verified). Effect `Data.TaggedEnum` and `Refused` live only in `transitionStep.ts`, never in `refusalShape.ts` or `loweredBase.ts`.

**3. Explicit projection contract for every consumer (R2-M4, R2-M5):**

| Target projection | Representation (`WhyRep` / consumer) | Retained & transformed fields | Discarded / redacted fields |
| --- | --- | --- | --- |
| Reference public `Refused` | `RefWhyRep` (`Data.TaggedEnum<WhyFieldsFor<RefWhyRep>>`) | `why` tag, `at` (`Segment`), `origin` (`Origin`), `stage` (`Unreadable`/`Unavailable`), reference `Refusal` (`GuardRefused`/`Evaluation`), `target`/`detail` (`Unwritable`), `answer` (`Guard`), `tag` (`UnknownMessage`) | Discards `writeIndex`, `writeStep`, `ownerIndex`, `exprSite`, and `nested` wrapper |
| Lowered refusal (`loweredBase.ts`) | `LoweredWhyRep`, excludes `Unobservable` | Plain `Segment`/`Origin` and plain `LoweredRefusal` (with optional `cause?: LoweredWhy` for nested `Machine.each` refusals); zero Effect runtime imports | Excludes `Unobservable`; discards `writeIndex`/`ownerIndex`/`exprSite` |
| Host agreement (`hostBatch.ts`) | `Answer.Refused` from `RefusalOccurrence` | Preserves **true** `stage` (fixing `hostBatch.ts:339–343`, which previously mapped every `Invalid` to `'Written'` even when failing at `'Writes'`/`'Hold'`), `origin`, `place`, `reason`, `detail` | Projects segments to strings |
| History wire (`historyWire.ts`) | `WireWhyRep`, excludes `Unobservable`; `BeforeState` stages project to `RejectedWhyWire` | `Evaluation`/`GuardRefused` → `{ reason, at }` (no runtime `Refusal`); `Unwritable` → `{ target }`; `Segment` → `SegmentWire`; truncates `at` and `Origin.Selection.place` at first `Schema.Redacted` ancestor via `stopAtRedacted` | Strips all prose (`detail`, `kind`, `tag` on `UnknownMessage`), runtime `Refusal`, and segments below redacted ancestors |
| Abstract replay (`abstract/replay.ts`) | `AbstractCheckClaim(occurrence, ctx)` | Reads `stage`, `ownerIndex`, `nested`, checked candidate, and bound Schema to separate transition defects from outside-domain starts and nested evaluation refusals | — |
| Z3 provers (`prove/transition.ts`, `prove/migration.ts`) | `TransitionKeepsSchema`, `MigrationNeverRefuses` | `TransitionKeepsSchema`: `Invalid` at `Writes` or `Written` from an admitted start; `MigrationNeverRefuses`: any refusal from an admitted value (including `Evaluation`) | — |
| Temporal diagnosis (`temporalBfs.ts`, `temporalDiagnose.ts`) | `TransitionKeepsSchema` | Classifies a step refusal as a defect iff `TransitionKeepsSchema(occurrence, domainMet)` holds | Replaces raw `why._tag === 'Invalid'` checks |

### 4.4 Effect integration and tree-shaking import boundaries (R2-M3, §7)

| Module responsibility | Leaf / owner | Permitted runtime dependencies | Explicitly forbidden |
| --- | --- | --- | --- |
| Absence storage decision | `absenceTable.ts` | Plain JS data and pure functions only | Zero Effect imports (`Option`, `Schema`, `Data`) |
| Stage order & `BeforeState` | `writeStepOrder.ts` | `platform.ts` only | Zero Effect imports |
| Refusal shape & occurrence | `refusalShape.ts`, `refusalOccurrence.ts` | Type-only imports + plain data | Zero Effect runtime imports, zero reference `Refusal`/`Refused` |
| Admission mark machinery | `stateChecked.ts` | Weak collections + frozen/stable-value checks (`platform.ts`) | Zero Effect `Schema` / `Equal` / `Hash` |
| Reference Schema admission & `checkedSchema` | `transitionCheck.ts`, `transitionCodec.ts` | Effect `Schema`, `Result`, `Option`, `wholeCheck.ts`, `writtenStage.ts` | Must never be imported by `@doeixd/metakit/lowered` |
| Witness presentation (`shownAs`) | `absence.ts` / witness adapter | Effect `Option` wrapping `shownAsForm` | Must never be imported by `loweredHold.ts` |
| Lowered storage interpretation | `loweredHold.ts`, `loweredRows.ts` | `absenceTable.ts`, `loweredBase.ts`; keeps `Plan` vs `UnkeyedPlan` split | Zero Effect imports, zero keyed code in `UnkeyedPlan` pages |

## 5. Seams (rule 47)

Cells follow the exact 13 columns and four-state vocabulary (`*consumes*`, `*refuses*`, `*own copy*`, `*does not meet*`) of `packages/metakit/docs/seams.md` at HEAD. Remaining independent implementations (`#906`, `#898`, `#893`) are marked honestly.

### 5.1 New seam row: Admission of a start & transition obligations (Row 293 A + Row 298)

**Kernel:** `stateChecked.ts` (mark machinery), `transitionAlgebra.ts` (`RootAdmission`, `TransitionObligations`, closed transforms), `transitionCheck.ts` (`check`), `writtenStage.ts` (`writtenStage`).

**Agreement held by:** item 74's small-start admission slice across every definition kind (transition, machine with stricter arm, loaded, compiled, projected) and every whole-state consumer (including forged `Checked<S>` passed to `Graph`, 0-command `History`, `Journal` recovery, and `Temporal`); negative type tests (§6.2); `census:transition-algebra` and signature censuses (§6.3). Note on `covers ⇒ check`: `covers(schema)` implies `check` for `schema` at its root only, never for unrelated arm-local or extra carried owners unless those owners also cover the state.

| Column (`seams.md`) | Before | After |
| --- | --- | --- |
| Reference step and evaluation | `writtenStage.ts` (`State` stage); dual live/recorded fields + `preserveAdmission` (`transitionAssemble.ts`); `checkedState` (`machineStart.ts`) | *consumes* `check` (`transitionCheck.ts`), mark machinery (`stateChecked.ts`), and `TransitionObligations` (`transitionAlgebra.ts`); doors typed `Checked<S>`; `Machine.update` total |
| Compiled step (`Compile.transition`, `Compile.machine`) | `loweredWritten.ts`, `loweredWrittenCheck.ts` (separate `PortableCheck` marks) | *consumes* mark machinery (`stateChecked.ts`) with separate `PortableCheck` entries (untrusted-index exclusion kept); exposes `.check`; doors typed `Checked<Held<S>>` |
| Loaded bundle (`/loadables`) | `interpreterLoad.ts` (`MissingAdmission` on empty `keeps` only); `bundleLoadable.ts` | *consumes* `RootAdmission` (`transitionAlgebra.ts`, requires `at: []`); refuses child-only `keeps` as `MissingAdmission` |
| Residualize | *does not meet*: partial state over one term | unchanged |
| Judge | *does not meet*: partial state over one predicate | unchanged |
| Abstract checker | *consumes* `covers` (`abstract/replay.ts`) | unchanged; `covers(schema) ⇒ check` qualified to that schema's root (extra owners checked separately) |
| Z3 prover | *consumes* `covers`, `outside` (`abstract/replay.ts`) | unchanged; same qualification on `covers ⇒ check` |
| SQLite | *does not meet*: table rows constrained by column/table `CHECK`s | unchanged |
| Postgres | *does not meet*: table rows constrained by column/table `CHECK`s | unchanged |
| Drizzle | *does not meet*: renders SQL lowering | unchanged |
| Artifact decoder | `decodeLoadable` builds `keeps` from `env.state` | *consumes* `RootAdmission` (`transitionAlgebra.ts`) from `env.state` |
| History codec | `historyCodec.ts` / `historySchema.ts` (wire codec); `historyBuild.ts` used `checkedState`; `historyRunner.ts` decoded without `check` | codec unchanged for wire format; `historyBuild.ts`, `historyRecord.ts`, `historyRunner.ts` *consume* `check` (`transitionCheck.ts`) at runtime (including 0-command histories) |
| Printers | *does not meet*: prints values; admits no state | unchanged |

**Non-column consumers tracked in the admission row's *Other answers* / detector:**
- `Graph.reachable`, `Graph.resume`: *consume* `check` (`transitionCheck.ts`) at entry before reading/projecting.
- `Graph.holding`: *consumes* `TransitionAlgebra.project` (`transitionAlgebra.ts`), returning `ProjectedTransition<Full, Proj, …>` (removes `{ ...transition }` spread and `plan.schema as Schema.Codec<State>` cast).
- `Journal.open`, `Journal` recovery (`readHead`), `Journal.install`: *consume* `check` (`transitionCheck.ts`); removes raw `snap.headState.value as StateOf<M>` cast and ad-hoc `checkerOf`.
- `Temporal.explore`, `generate`, `reach`, `Machine.reachability`: *consume* `check` (`transitionCheck.ts`) for `from` and drawn `assumptions.start`.
- `Machine.make`: *consumes* `check` (`transitionCheck.ts`) root-only; deletes `checkedState` and `startsOf`.
- `can.ts` (`Transition.can`, `Machine.affordances`, `intent.can`): *does not meet* (partial state; answers over admitted states only).
- `Machine.applyObserved` / lowered observed replay: returns plain `S`, never `Checked<S>`.

### 5.2 Absence and the hold of a written null

**Agreement held by:** item 78 (a)–(b)'s independent hold law (including `SomeOnly`, nullable refinement, enclosing struct filter, multi-absence union, `Unknown`/`Date`, fresh vs kept absence, `Some(null)`, direct `Option` branch) before any copy goes; item 74's absence slice; `absence-boundary.test.ts`; `test/abstract-policy-review-fixes.test.ts:225–252`.

| Column (`seams.md`) | Before | After |
| --- | --- | --- |
| Reference step and evaluation | `writePlanOf`, `heldAbsence`, `absenceOf`; `Rec.make`/`Arr.with` built storage (deleted in Row 296) | *consumes* `nullStores` (`absenceTable.ts`) through sealed `CompiledWrite`/`WritePlan` (`bindWrite`); expression constructors removed per Row 296 D |
| Compiled step | *own copy* `loweredHold.ts` (`absenceHeld`), `#887` | *consumes* `nullStores` (`absenceTable.ts`) for both `Absence` and direct `Option` branches; `#887` closed |
| Loaded bundle | `absenceOf`, `absentWrites`, `heldAbsence` | *consumes* `Absence` (`believedAbsence` private to `interpreterLoad.ts`) and `nullStores` (`absenceTable.ts`) |
| Residualize | *consumes* `evalNode` | unchanged |
| Judge | *consumes* `evalNode` | unchanged |
| Abstract checker | *consumes* `absenceOf` (`nullWrite`) + `takesExactly` (`abstract/fits.ts:185–193`) | *consumes* `nullStorageDisposition`, `nullStores` (`absenceTable.ts`) AND discharges residual field + enclosing checks (never infers fit from `declared`) |
| Z3 prover | *consumes* `absenceOf` (`nullWrite`) | *consumes* `nullStorageDisposition`, `nullStores`, `shownAs` AND discharges residual field + enclosing checks (`Unknown` on unread refinements) |
| SQLite | *consumes* `absenceOf`, `holdPlanOf` (`sqlStatements.ts`) | *consumes* `nullStorageDisposition`, `nullStores(…, 'fresh')`; *refuses* unlowerable `'declared'` / `'deferred'` checks by name |
| Postgres | *consumes* `absenceOf`, `holdPlanOf` (`sqlStatements.ts`) | same as SQLite |
| Drizzle | *consumes* `lowerUpdate` (`sqlStatements.ts`) | unchanged |
| Artifact decoder | *consumes* `compileHoldPlan` | *consumes* `deriveAbsence` (`absenceShape.ts`); `HoldPlanDescriptor` on expressions deleted by Row 296 |
| History codec | *consumes* `absenceOf`, `plainOption` | unchanged (encodes/decodes stored values; writes none) |
| Printers | *does not meet* | *consumes* `Absence.toForms()` + derived `write` from `absenceTable.ts` for descriptor printing |

### 5.3 A value's read forms and deep read-plan identity (post-Row 296)

**Agreement held by:** sealed `PathNode`/`PathRead` construction; Row 296's independent logical-domain oracle and plan-fingerprint compatibility law; item 74's read slice (including `Path.getResult` / `Path.get`); `#875` decoder tests; `#896` reflexivity mutation tests; typed storage-origin constructors + census.

| Column (`seams.md`) | Before (post-Row 296 baseline) | After (Item 75) |
| --- | --- | --- |
| Reference step and evaluation | deep `ReadPlan` (Row 296); `PathNode` structural with optional `forms`; `Path.get` returns `Option` without refusal channel | *consumes* sealed `PathNode`/`PathRead` (`pathRead.ts`) carrying deep `DeepReadPlan`; `Path.getResult` / `Path.get` share `path.read.plan`; `Node.Path` constructor removed from `/node` |
| Compiled step | *consumes* deep `ReadPlan` (Row 296) | *consumes* `PathRead.plan` (always present) |
| Loaded bundle | *consumes* deep `ReadPlan` (Row 296); `Node.Path` built bare in `interpreterLoad.ts` | *consumes* `PathRead.forLoaded(loadedToken, …)` carrying decoded/trusted read plan |
| Residualize | *consumes* `readsAlike` by plan fingerprint (Row 296) | *consumes* `PathRead.plan.fingerprint` via `readsAlike` and `PathRead` rewriters |
| Judge | *consumes* `lookupPartial`, `keepsGivenOperand` | *consumes* sealed `PathNode` via `PathRead` |
| Abstract checker | bare `Node.Path` in terms; `#896` reflexivity candidates (`Node.key`) | *consumes* `PathRead` makers (`forBoundElement`, `insertPrefix`, …) and `Node.key` covering `ReadPlanFingerprint` |
| Z3 prover | bare `Node.Path` in terms; `#896` reflexivity candidate (`prove/text.ts`) | *consumes* `PathRead` makers and `Node.key` covering `ReadPlanFingerprint` |
| SQLite | `readForms`, `joinedReadForms`, `formsInserted` | *consumes* `PathRead` makers (`pathRead.ts`) |
| Postgres | `readForms`, `joinedReadForms`, `formsInserted` | same as SQLite |
| Drizzle | *consumes* `lowerUpdate` | unchanged |
| Artifact decoder | `artifactClaims.ts` (`formOf`, `formAt`, plan fingerprint) | *consumes* `PathRead.derive` verifying `ReadPlanFingerprint` (preserving `exact`-position equivalence) |
| History codec | *does not meet* (codec encodes stored values); `historyReplay.ts` builds paths (`snapshotNode`) | codec: *does not meet*; `historyReplay.ts` (tracked separately under *Other answers*) *consumes* `PathRead` rebuilder |
| Printers | `Node.key` ignored forms; printers print segments | `Node.key` *consumes* `PathRead.plan.fingerprint`; segment printing unchanged |

**Downstream consumer:** `packages/entity/src/writeTransition.ts` *consumes* published `Path.fromSchema` and `Path.prefix` (`@doeixd/metakit/build`), removing raw `Node.Path` calls. `Graph.reachable`/`resume` separate raw storage phase reads (`Path.getStorage` on admitted state) from logical reads and protect `path.read.root` via sealed `PathNode`.

### 5.4 A step's stages and their order

**Agreement held by:** `BeforeStateExact` compile-time proof; `satisfies never` in each reader; item 78 (b)'s spec step order; item 74's step slice. Execution-algorithm copies (`#906`) remain explicitly tracked as *own copy* until Item 76 lands.

| Column (`seams.md`) | Before | After (Item 75; before Item 76) |
| --- | --- | --- |
| Reference step and evaluation | *consumes* `StepOrder`, `WriteOrder`; *own copy* `machineEachFold.ts` (`#906`) | unchanged (`#906` stays tracked for Item 76) |
| Compiled step | *consumes* `StepOrder`, `WriteOrder`; *own copy* `loweredStep.ts` (`#906`) | unchanged (`#906` stays tracked for Item 76) |
| Loaded bundle | *consumes* `StepOrder`, `hostStages`; *own copy* `interpreterLoad.ts` (`#906`) | unchanged (`#906` stays tracked for Item 76) |
| Residualize | *does not meet* | unchanged |
| Judge | *does not meet* | unchanged |
| Abstract checker | *own copy* `abstract/stepCheck.ts`, `abstract/afterWrites.ts` (`#906`) | unchanged (`#906` stays tracked for Item 76) |
| Z3 prover | *own copy* `prove/transition.ts` (`#906`) | unchanged (`#906` stays tracked for Item 76) |
| SQLite / Postgres / Drizzle | *consumes* `StepOrder` (`sqlStatements.ts`) / `lowerUpdate` | unchanged |
| Artifact decoder | *does not meet* | unchanged |
| History codec | *consumes* `CheckingStages`; indexed `StepOrder[0]`, `[1]` | *consumes* `BeforeState` (`writeStepOrder.ts`, exact derived tuple) |
| Printers | *does not meet* | `semantics.md` §6 printed from `StepOrder`/`WriteOrder` |

### 5.5 Refusal and its order

**Agreement held by:** `ProjectWhy` exhaustive typed payload projections; `RefusalOccurrence` captured in reference step; claim functions (`TransitionKeepsSchema`, `MigrationNeverRefuses`, `AbstractCheckClaim`); `test/refusal-blame.test.ts`; item 78 (b)'s whole-refusal comparison. SQL's refusal ordering (`#898`) stays honestly tracked as *own copy* until Item 76.

| Column (`seams.md`) | Before | After (Item 75) |
| --- | --- | --- |
| Reference step and evaluation | `applying` (`nodeOps.ts`), `Why` (`transitionStep.ts`) | *consumes* `WhyFieldsFor<RefWhyRep>` (`refusalShape.ts`) and produces `RefusalOccurrence` (`refusalOccurrence.ts`) |
| Compiled step | *own copy* `loweredBase.ts` (`#898`) | *consumes* `WhyFieldsFor<LoweredWhyRep>` (`refusalShape.ts`, zero Effect imports); `#898` closed for lowered |
| Loaded bundle | *consumes* `Why` in `hostBatch.ts` (forced `Invalid` → `Written`) | *consumes* `RefusalOccurrence` projection preserving true stage/origin/place |
| Residualize | *consumes* `nullBesideUnrefused` (`ops/laws.ts`) | unchanged |
| Judge | *consumes* `nullBesideUnrefused` (`ops/laws.ts`) | unchanged |
| Abstract checker | *own copy* `abstract/replay.ts` (`#898`) | *consumes* `AbstractCheckClaim` over `RefusalOccurrence`; `#898` closed for Abstract |
| Z3 prover | *own copy* `prove/transition.ts`, `prove/migration.ts` (`#898`) | *consumes* `TransitionKeepsSchema`, `MigrationNeverRefuses`; `#898` closed for Z3 |
| SQLite | *own copy* `sqlRefusal.ts` (`#898`) | *own copy* `sqlRefusal.ts` (`#898`, honestly retained until Item 76's SQL lowering) |
| Postgres | *own copy* `sqlRefusal.ts` (`#898`) | same as SQLite |
| Drizzle | *consumes* `lowerUpdate` | unchanged |
| Artifact decoder | *does not meet* | unchanged |
| History codec | *consumes* `Why`, `RefusalReasons`; *own copy* `historyWire.ts`, `historyBuild.ts`, `historyWitness.ts` (`#898`) | *consumes* `ProjectWhy<RefWhyRep, WireWhyRep, UnrecordableTag>` (`refusalShape.ts`); `#898` closed for History |
| Printers | *does not meet* | unchanged |

Non-column consumers: `temporalBfs.ts` and `temporalDiagnose.ts` *consume* `TransitionKeepsSchema`; `Machine.update` remains total on every refusal.

## 6. What it breaks, verification, size, and order

### 6.1 Published breaks

- **Doors and whole-state consumers (§1.6):** all listed doors take and return `Checked<…>`; `Graph.reachable` returns `Result<Reach<A>, Refused>`; `Graph.resume` adds `Refused` to its failure union; `Graph.holding` returns `ProjectedTransition<Full, Proj, …>`; `Journal.open` fails with `Refused` (removing `JournalInvalidStartError`); `History.recording` adds `Refused` to its failure union; `Machine.make` and `Temporal` replace `checkedState`'s untyped `Error` with structured refusal errors carrying `Refused`. `Transition.evaluateStep`, `Transition.stepWith`, and `Machine.startsOf` leave the public barrel. `applyObserved` takes `machine` and returns plain `S`. New exports: `Transition.check`, `Machine.check`, `Transition.checkedSchema`, `Checked`, `Transition.Part`, `ProjectedTransition`, `Path.getResult`, `Path.getStorage`, `Path.fromSchema`, `Path.prefix`.
- **Call sites:** ~1,700 door calls across ~252 MetaKit tests, 47 examples, and 29 downstream files (mechanical codemod wrapping initial starts in `Result.getOrThrow(Transition.check(…))` or `machine.start`). Existing invalid-start tests keep passing literal bad starts directly to doors with `// @ts-expect-error` (no cast), verifying both static rejection and runtime refusal.
- **Writes and absence:** `CompiledWrite` replaces structural `TransitionWrite`; `holds`/`optionHold` removed; `absenceOf` returns sealed immutable `Absence` and removes `nullWrite`/`absentWrite` properties.
- **Paths:** `Node.Path` removed as a constructor from `/node`; `PathNode` and `PathRead` are sealed; `Path.get` throws on out-of-domain refusals (callers needing refusal results use `Path.getResult`); `Node.key` covers `ReadPlanFingerprint`.
- **Bundle / wire format:** `PortableAbsence` wire JSON stays compatible; `CODEC_VERSION` 4 / `EVALUATION_VERSION` 8 / `metakit/lowered@3` are owned by Row 296 ahead of Item 75.

### 6.2 Type composition tests and runtime regression matrix (rule 39)

All type tests run under `strict: true`, `exactOptionalPropertyTypes: true`, `noUncheckedIndexedAccess: true`, with inline literals and zero casts:

- **Outer products & inner descriptors (`type-composition-construction.test-d.ts`):**
  - Negative (`@ts-expect-error`): `new Absence(…)`, `new PathRead(…)`, `new PathNode(…)`, `new WritePlan(…)`, `new CompiledWrite(…)`, `new ExecutableTransition(…)`, `new RootAdmission(…)`, `new TransitionObligations(…)`; subclassing any sealed class; `{ ...validAbsence, mask: 1 }`; `{ ...validPath.read, segments: ['x'] }`; `{ ...validPath, bound: otherBinder }`; `{ ...validPath, root: otherRoot }`; `{ ...validPath, read: otherPath.read }`; literal `PathNode`; literal `WritePlan`; `{ ...optionWrite, plan: { kind: { _tag: 'Store' } } }`; `{ ...optionWrite, plan: nullableWrite.plan }` (exchanged plan); `{ ...optionWrite, target: ['b'] }`; `{ ...validTransition, when: false }`; `Transition.Part` into any executable door; `ProjectedTransition` into a full-state door; `PathRead.forLoaded('loaded', …)` (string token); `BeforeState` missing a stage or including a post-`State` stage.
  - Positive: valid `Absence`, `PathNode`, `CompiledWrite`, `WriteEquation` extraction, `PathNode.withLabel`, `PathRead.forBoundElement(binder, …)`.
- **Checked states & codecs (`type-composition-transition.test-d.ts`, `-machine.test-d.ts`):**
  - Negative: literal state, direct spread, Effect `Schema.brand`, `applyObserved` result into a door, `Checked<Held<S>>` into a reference door where `Held<S> !== S`, erased-codec machine into `checkedSchema`, projected state claiming `Checked<Full>`.
  - Positive: `check → step → step`, `machine.start`, nullable/nullish roots, field colliding with ordinary public names, readonly arrays/tuples/optional fields/discriminated unions, `checkedSchema` nested in an Effect Schema Model, unions of definitions with compatible states (and negative for incompatible states), invariant accessors preventing widening, `checkedSchema` with distinct `DecodeServices` and `EncodeServices`.
  - Documented-limit rows (positive, pinned explicitly): generic spread, `Object.assign`, `structuredClone`, `Checked<unknown>` accepting `{ n: 0.5 }`, scalar `0.5` into `Checked<number>` (for `Schema.Int`) and `5` into `Checked<number>` (for `Schema.Int.check(isGreaterThan(10))`), two Schemas with one TS type (runtime row refuses).
- **Runtime regression & feature-crossing matrix:**
  - *Forged checked states:* forged object (via generic spread or `Checked<unknown>`) passed to `Graph.reachable`, `Graph.resume`, `History.generated` (0 commands), `History.recording`, `Journal.open`, `Journal` recovery (`readHead` with corrupted `headState`), `Journal.install`, and `Temporal.explore` (`from`) → every one refuses through its documented channel!
  - *Closed transition algebra (Row 298 / Item 80 (a) matrix):* loaded × bound × lifted × `Machine.each` (flat + nested + substituted + fallback) × `Machine.states` (`insideState`) × stricter child state (`Int` inside `Number`) × `Graph.holding` projection × overlapping writes × flipping nested input/supplied.
  - *Absence oracle & `SomeOnly` regressions:* `test/abstract-policy-review-fixes.test.ts:225–252` (`Schema.Option(Finite).check(isSome)`, `OptionFromNullOr(Finite).check(isSome)`), nullable field with refinement rejecting `null`, optional field with enclosing struct filter requiring presence, multi-absence union (`Union([SomeOnly, Null])`), `Unknown` vs `Date`, fresh vs preserved absence (including `Some(null)`, missing keys, direct `Option` branch in `loweredHold.ts`).
  - *Codec service & `Unavailable` tests (R2-M8):* distinct decode/encode services, `NumberFromString`, service-dependent decode, synchronous admission returning `Unavailable` (refused with structured issue path), excess/missing fields under `onExcessProperty: 'error'`, History runner codec + admission.
  - *`Path.getResult` / `Path.get` agreement (R2-M6):* nested `Option`s, `Sets.of`, missing keys, plain `{ _tag: 'Some', value: 1 }` records, ambiguous unions, `Schema.Unknown` + `Option.some(1)`.
  - *Cross-representation & historical regressions:* P3 (plain-Option compiled vs reference marks), P4 (arm-local `Why.State`, total `Machine.update`), P5 (root-only `at: []` required, child-only `keeps` rejected), P7 (rebind discards old plan), P9 (getter start refused at `State`).
  - *Refusal payload & provenance tests:* `hostBatch` preserving true stage (`Writes`/`Hold` vs `Written`), `historyWire` redaction truncation and prose stripping, nested `Machine.each` provenance in Abstract, `refusal-blame.test.ts` (transition vs migration claims).

### 6.3 Censuses and mutations (`pnpm rules`; R2-M7)

Construction prevents the direct invalid shapes first (§1–§3); censuses guard only internal escape points and are paired with negative fixtures proving each census catches its prohibited shape:

- **`census:transition-algebra` (Row 298 / Item 80 (a)):** fails if any module outside `transitionAlgebra.ts` constructs an `ExecutableTransition` or `ProjectedTransition`, calls `recorded`, or spreads an existing transition into `assemble`.
- **Public signature & transformer census:** walks public parameters, callbacks, and returned callables for state accessors (`StateOf<X>`, `State` bound to one, and erased `unknown` state accessors where a definition is parameterized) not typed `Checked`, `PartialEnv`, or explicitly allowlisted (`applyObserved`); rejects identity-preserving generic transformers returning a state type parameter (including inside returned objects or intersections).
- **Internal escape-point census:** `markChecked`, `makeAbsenceInternal`, `believedAbsence`, and private capability tokens (`OpaqueEnvToken`, `LoadedPathToken`, `EnvSliceToken`) may appear only in their owning modules; no casts (`as Checked`, `as Absence`, `as PathRead`, `as PathNode`, `as WritePlan`, `as CompiledWrite`, `as ExecutableTransition`) outside blessed funnels.
- **Table & blame ratchets:** no module outside `absenceTable.ts` and `absenceShape.ts` orders absence forms or computes stored absence/disposition; rule-32 ratchet on raw `_tag === 'Invalid'` outside claim functions.
- **Mutations (all run in one spec):**
  1. `nullStorageDisposition === 'declared'` treated as `fits` without discharging residual field/enclosing checks → killed by `SomeOnly` and enclosing-struct-filter tests.
  2. `none` and `null` swapped in `absenceTable.ts` rank → killed by item 78 (a)'s independent hold law.
  3. `Graph.reachable` or 0-command `History.generated` skips `Machine.check` → killed by forged-`Checked` runtime tests.
  4. `Interpreter.load` accepts child-only `keeps: [{ at: ['child'], check }]` → killed by root-admission load test.
  5. `Node.key` omits `ReadPlanFingerprint` → killed by deep-read reflexivity test (`{ opt: Option(Int) }` vs `{ opt: Int }`).
  6. `hostBatch` maps `Invalid` at `Writes`/`Hold` to `Written` → killed by provenance projection test.
  7. `Path.get` unwraps `Option.some(1)` at `Schema.Unknown` → killed by `Path.getResult`/`Path.get` test.
  8. Shared mark table between reference and lowered runtime → killed by P3 test.
  9. `MigrationNeverRefuses` ignores `Evaluation` → killed by `refusal-blame.test.ts`.
  10. `state: NoInfer<State>` planted back in `Transition.step` → killed by signature census.
  11. Raw `{ ...t, when }` planted outside `transitionAlgebra.ts` → killed by `census:transition-algebra` and `#transitionBrand`.

### 6.4 Performance & tree-shaking verification

- Keep no-op reference identity, per-owner weak marks, untrusted keyed-index exclusion, deep-mutability checks (outer freeze alone never hides mutable descendants), and single definition-time derivation of `ReadPlan` and `WritePlan`.
- Successful steps allocate zero `RefusalOccurrence` objects.
- Verify bundle import closure: `checkedSchema`, Effect `Option`, and reference `Refused` are unreachable from `@doeixd/metakit/lowered`; unkeyed pages exclude keyed table code (`UnkeyedPlan` vs `Plan`).
- Run absolute step-time comparisons on representative steps alongside existing scaling budgets (`each-step-time`, `keyed-step-time`, `lowered-step-time`), addressing the scaling-only blind spot noted in `metakit-step-pipeline-DESIGN.md`.

### 6.5 Independent verification order (Prerequisite 9)

Strict repository order — **no copy is removed before the independent oracle covers the behavior for which that copy currently provides independent evidence**:

1. **Row 296 (`metakit-equality-congruence-DESIGN.md`)** and its independent logical-domain oracle: lands `DeepReadPlan`, `ReadPlanFingerprint`, and logical expression constructors (deleting `FieldHoldKey` / `HoldPlanDescriptor` on expressions) with wire/evaluation version bumps (`CODEC_VERSION` 4, `EVALUATION_VERSION` 8, `metakit/lowered@3`).
2. **Item 78 (a) & (b)** — independent laws and specification step written from `semantics.md` alone (covering absence including `SomeOnly`/enclosing filters/direct Options, step stage order, and whole refusals).
3. **Item 75 (Round 3)** — built in four clean slices once steps 1–2 cover each slice's seam:
   - *Slice 1 (Closed obligation algebra + root admission, Row 298 / Item 80 (a)):* `transitionAlgebra.ts`, `RootAdmission`, `TransitionObligations`, `ExecutableTransition`, `TransitionPart`, `ProjectedTransition`, `CompiledWrite`, `WritePlan`, `census:transition-algebra`.
   - *Slice 2 (Absence & tables):* sealed immutable `Absence`, Effect-free `absenceTable.ts`, proof-reader residual-obligation contract, deleting `loweredHold.ts`'s `absenceHeld` only after Item 78's hold law is green; `BeforeState` exact tuple; `refusalShape.ts`, `refusalOccurrence.ts`, and all 6 projections.
   - *Slice 3 (Complete controlled paths):* sealed `PathRead` & `PathNode` over Row 296's `DeepReadPlan`, typed storage tokens, `Path.getResult` / `Path.get`, `Path.fromSchema` / `Path.prefix` for `packages/entity`, `Node.key` covering `ReadPlanFingerprint`.
   - *Slice 4 (Checked states & whole-state admission, with Item 69 step 4):* `stateChecked.ts`, `check`, `checkedSchema`, every consumer in §1.6, codemod, type/runtime/mutation suites, absolute timings, and Jev per published file.
4. **Item 76** — step-0 representative probe and conditional generic driver, consuming Item 75's `RefusalOccurrence` and claim functions (no circular dependency).

**Estimate (revised for closed obligation algebra, sealed outer products, full admission inventory, and `Path.getResult`):** 27–35 days across Item 75 + Item 80 (a)'s algebra work (excluding Row 296, Item 78, and Item 76).

## 7. Decisions, and what is open

**Decided here (replacing Round 2's list):**

1. `Checked<S> = S extends object ? S & StateMark : S` (`#checked` + `private constructor()`). Honest narrower guarantee recorded in Decision 293: ordinary unchecked objects are rejected statically; runtime admission at every whole-state consumer is authoritative.
2. Every executable definition requires a sealed `RootAdmission` at `at: []`; child-only carried owners are `TransitionPart`, never executable. `Machine.check` is **root-only**; arm-local obligations run at dispatch; `Machine.update` stays total.
3. Live-Schema checks and recorded checks unify in one sealed `TransitionObligations` carrier managed exclusively by `transitionAlgebra.ts` (Row 298 / Item 80 (a)). `Graph.holding` returns `ProjectedTransition<Full, Proj, …>`.
4. Every whole-state consumer (`Graph`, `History` incl. 0-command, `Journal` incl. recovery & `install`, `Temporal`, `Machine.make`, compiled/loaded doors) explicitly enforces runtime admission against its own contract, reusing per-owner weak marks where valid.
5. `Absence` is a frozen sealed class (`private constructor()`, `#absenceBrand`, bitmask + `Undeclared`, zero Effect imports). `absenceTable.ts` decides storage only (`nullStores`, `nullStorageDisposition`, plain `shownAsForm`); proof readers discharge residual field and enclosing Schema obligations before proving fit.
6. Executable writes are sealed `CompiledWrite` instances wrapping a plain `WriteEquation`, `variant`, and sealed `WritePlan` (`Store` | `Hold` | `Impossible`). Rebinding always extracts `.equation` and discards old derived metadata. Expression constructors carry zero storage plans (Row 296 D).
7. Complete paths (`PathNode` + `PathRead`) are sealed classes binding segments, Row 296's `DeepReadPlan` + `ReadPlanFingerprint`, `ast`, `bound`, `root`, and typed `StorageOrigin` tokens. `Node.key`, `readsAlike`, optimization, provers, and `artifactClaims.ts` share `ReadPlanFingerprint`. `Path.getResult` exposes refusal; `Path.get` throws outside its admitted domain.
8. `BeforeState` is checked by exact bidirectional type equality against `StepOrder` before `'State'`.
9. `RefusalOccurrence` and parameterized `WhyFieldsFor<R>` / `ProjectWhy` live in Effect-free leaves owned by Item 75, produced by the reference step first and later consumed by Item 76.
10. Strict verification order: Row 296 → Item 78 (a)–(b) → Item 75 → Item 76.

**Open for the maintainer:**

1. **Optional throwing machine door:** `Machine.update` stays total. If a development-mode throwing door is desired for root-refused starts, it is a separate API decision.
2. **Explicit machine invariants:** `Machine.check` is root-only (`machine.stateSchema`). If a future feature needs machine-level invariants beyond `stateSchema`, add an explicit `invariants` field on `Machine.make` rather than inferring from arms.

## 8. Disposition of reviews

### Round 2 review (`design-review-construction-2-codex-2026-12-21.md`, commit `50e7b9664`, verdict *Rework*)

All 16 findings (R2-H1–R2-H5, R2-M1–R2-M8, R2-L1–R2-L3) and all 9 prerequisites in §9 are **accepted** and resolved below:

| Finding / §9 Prerequisite | Verdict | Resolution in Round 3 | Section(s) |
| --- | --- | --- | --- |
| **R2-H1** Declared absence ≠ proof of fit (`SomeOnly`) / **§9.1** | Accepted | Removed `Verdict = 'fits'` from `absenceTable.ts`; replaced with `nullStorageDisposition` (`declared`/`deferred`/`refused`) + explicit residual field & enclosing obligation discharge in Abstract/Z3/SQL; `SomeOnly` regression tests & mutation included. | §2.1, §2.4, §4.1, §5.2, §6.2, §6.3 |
| **R2-H2** `PathRead` / `Absence` public constructors & outer `PathNode` spread / **§9.2** | Accepted | Sealed classes with `private constructor()` + `#brand` for `Absence`, `PathRead`, and complete `PathNode` (binding `bound`, `root`, `ast`, deep `ReadPlan`, typed `StorageOrigin`); verified with `tsrs` (negative tests for outer & inner). | §2.2, §3.2, §6.2 |
| **R2-H3** Structural `WritePlan` replaceable / exchangeable / **§9.2** | Accepted | Split plain `WriteEquation` from sealed `CompiledWrite` + sealed `WritePlan` (`private constructor()`, `#brand`); rejects literal & exchanged plans; clarified 4 failure-timing cases for `Impossible`; rebinding extracts `.equation`. | §2.3, §6.2 |
| **R2-H4** Whole-state consumers trusting forgeable phantom / **§9.3** | Accepted | Complete runtime admission inventory naming contract, exact call, copy/projection, failure channel, and mark reuse for `Graph`, `History` (incl. 0-command), `Journal` (incl. `readHead` recovery & `install`), `Temporal`, `Machine`, `Compile`, loaded, and projected definitions; corrected opaque-handle note; folded in Row 298 closed `TransitionObligations` algebra. | §1.2, §1.4, §1.6, §5.1, §6.2 |
| **R2-H5** Conflicts with Row 296 (shallow forms & expression storage holds) / **§9.5** | Accepted | Rewrote §2.4 and §3 against post-Row-296 architecture: deep `DeepReadPlan` + shared `ReadPlanFingerprint` across `Node.key`, `readsAlike`, optimization, Abstract/Z3, and `artifactClaims.ts`; deleted `Rec.make`/`Rec.with`/`Arr.append`/`Arr.with` from writer inventory. | §2.4, §3.2, §3.3, §5.2, §5.3 |
| **R2-M1** Non-empty owner list ≠ root admission; `Graph.holding` cast / **§9.4** | Accepted | Mandatory sealed `RootAdmission` (`at: []`) for every `ExecutableTransition` and loaded step; child-only owners are `TransitionPart`; `Graph.holding` returns `ProjectedTransition<Full, Proj, …>` via `transitionAlgebra.ts`. | §1.3, §1.4, §1.6, §5.1 |
| **R2-M2** Machine admission shared-owner intersection undefined / **§9.4** | Accepted | Adopted **root-only** machine admission (`machine.stateSchema`); withdrew inferred arm-overlap rule; kept arm-local checks at dispatch and total `Machine.update`. | §1.3, §7.2 |
| **R2-M3** `Absence` mutable `ReadonlySet` & Effect `Option` in leaf / **§9.7** | Accepted | Replaced `ReadonlySet` with frozen bitmask `mask: number` + `toForms()`; `absenceTable.ts` imports zero Effect (`shownAsForm` returns `AbsenceForm \| undefined`); unified `Held`/`'keep'` across reference and `loweredHold.ts` (including direct `Option` & `Some(null)`). | §2.2, §4.1, §4.4 |
| **R2-M4** Item 75 ↔ Item 76 provenance cycle / **§9.6** | Accepted | Defined pipeline-independent `RefusalOccurrence` in Item 75, produced by reference step first and later consumed by Item 76; specified all 6 consumer projections explicitly (fixing `hostBatch` `Invalid` → `Written`). | §4.3, §5.5, §6.5 |
| **R2-M5** `WhyFields` tag-set only, missing payload mappings / **§9.7** | Accepted | Replaced with parameterized `WhyFieldsFor<R>` and exhaustive `ProjectWhy<From, To, Exclude, Ctx>` handlers in Effect-free `refusalShape.ts`, covering payload transforms, redaction, and exclusions. | §4.3, §5.5 |
| **R2-M6** `Path.get` refusal & deep logical-read contract / **§9.7** | Accepted | Added `Path.getResult` returning `Result<Option<LogicalOf<A>>, Refusal>`; `Path.get` on Schema paths delegates and throws outside its admitted domain; `Path.getStorage` separates Schema-free storage reads. | §3.4, §5.3, §6.2 |
| **R2-M7** Census weaker than claimed; string storage category / **§9.2, §9.3** | Accepted | Replaced string storage sources with typed capability constructors (`Binder`, private tokens); moved enforcement to sealed construction first and narrowed census to internal escape points + `census:transition-algebra` + erased/nested state signatures with negative fixtures. | §3.2, §6.3 |
| **R2-M8** `checkedSchema` effectful/service & `Unavailable` contract / **§9.7** | Accepted | Specified decode-then-synchronous-`check` contract, `Unavailable` → structured `SchemaIssue` at refusal path, distinct `DecodeServices`/`EncodeServices`, `HasStateCodec` gate, History codec composition, and full test matrix. | §1.5, §6.2 |
| **R2-L1** Defect list stale vs HEAD / **§9.9** | Accepted | Updated §1.1 to record landed fixes for P5 (empty assembly/load), P7 (`assemble` write rebuild), P9 (`writtenStage.ts`), and `writeTargetsProblem` while retaining them as regression evidence. | §1.1 |
| **R2-L2** `BeforeState` duplicated membership / **§9.7** | Accepted | Derived exact `BeforeStateStages` from `StepOrder` before `'State'` intersected with `CheckingStage` with bidirectional `Assert<Same<…>>` (`tsrs`-verified). | §4.2 |
| **R2-L3** Scalar example (`5` vs `Schema.Int`) inaccurate | Accepted | Corrected example to `0.5` for `Schema.Int` and `5` for `Schema.Int.check(isGreaterThan(10))`; dropped overbroad "one comparison" claim. | §1.2 |
| **§9.8** Seams table & Decision 293 update | Accepted | Filled all 13 `seams.md` columns for all 5 rows (including new admission/obligations row, non-column consumers, projected states, and honest `#906`/`#898` tracking); amended `docs/design/metakit/decisions/293.md` with the honest narrower `Checked<S>` guarantee. | §5, `decisions/293.md` |
| **§9.9** Retain independent verification order | Accepted | Preserved strict order: Row 296 → Item 78 (a)–(b) → Item 75 → Item 76; no copy deleted before independent oracle covers it. | §4 intro, §6.5, §7.10 |

*Round 1 review (`design-review-construction-codex-2026-12-21.md`):* 7 Closed in Round 2 (H2, H3, H9, M1, M3, M6, M7); the remaining 8 Partial (H1, H4, H5, H6, H7, M2, M4, M5), 1 Open (H8), and 2 Low (L1, L2) are resolved by the corresponding Round 2 items above.

## Appendix: probe output

### Round 3 declaration probe (2026-12-21, `tsrs 7.1.0-rc.1`)

Checked under `strict: true`, `exactOptionalPropertyTypes: true`, `noUncheckedIndexedAccess: true` (scratch file outside workspace, 0 diagnostics, all 31 `@ts-expect-error` assertions triggered):

```
Sealed constructors rejected (TS2673):
  new Absence, new PathRead, new PathNode, new WritePlan, new CompiledWrite,
  new ExecutableTransition, new RootAdmission, new TransitionObligations
Subclassing rejected (TS2675):
  extends Absence / PathRead / PathNode / WritePlan / CompiledWrite / ExecutableTransition
Spreads, literals & swaps rejected (TS2322):
  { ...validAbsence, mask: 1 }
  { ...validPath.read, segments: ['x'] }
  { ...validPath, bound: otherBinder } / { ...validPath, root: otherRoot }
  { ...validPath, read: otherPath.read } / literal PathNode
  literal WritePlan / { ...optionWrite, plan: literal }
  { ...optionWrite, plan: nullableWrite.plan } (exchanged authentic plan)
  { ...optionWrite, target: ['b'] }
  { ...validTransition, when: false }
  TransitionPart into step / ProjectedTransition into full-state step
  raw literal & direct spread into Checked<S> door
  PathRead.forLoaded('loaded', ...) (string rejected for typed token)
Exact tuple & payload projections verified:
  BeforeState exact match against FilterTuple<PrefixBefore<StepOrder, 'State'>, CheckingStage>
  badBefore1 (missing 'Supplied') & badBefore2 (includes 'Written') rejected
  ProjectWhy<RefRep, WireRep, UnrecordableTag> exhaustive compile check passed
Documented Checked<unknown> limit pinned:
  const p8: Checked<unknown> = { a: 0.5 } compiles (enforced at runtime)
```

### Earlier probes (Round 2 at `095d3eeae` and Round 1 at `cd9f6e4b1`)

Key empirical results retained from earlier rounds (full transcripts in git history at `791ef80ca` and `32acf33d6`):
- **P1/P2 (type):** generic spread / `Object.assign` / `structuredClone` preserve TS-`private`, `#private`, and opaque handle types alike; `#private` distributive `Checked<S>` handles `null`, `undefined`, and colliding field names cleanly.
- **P3 (runtime):** compiled step with plain `{ _tag: 'Some', value: 3 }` froze & marked result; reference refused it `State` → marks must stay per admission contract.
- **P4 (runtime):** machine arm `SetOne` yielded `{ a: 1 }`, `affordances` listed `Keep`, `dispatch(Keep)` refused `State`, `update(Keep)` stayed total.
- **P5/P7/P9 (runtime):** original empty-assembly, stale-plan spread, and getter-start `Invalid(Selection)` reproductions (instances fixed at HEAD; retained as regressions).
- **P6 (runtime):** `Unknown` and `Date` both have `absentWrite: 'null'`, `nullWrite: 'refused'`, `Schema.is(null)` true vs false; `test/abstract-policy-review-fixes.test.ts:225–252` confirms `SomeOnly` refuses `null` despite declared `none`.
- **P11 (type):** `StepTable.map(…)[0]` widened tuple position to union → `StepOrder` remains a const tuple.
