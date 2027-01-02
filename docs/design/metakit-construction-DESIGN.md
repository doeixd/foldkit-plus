# MetaKit: meaning that cannot be built wrong (W12 item 75)

A design note for [W12 item 75](./metakit/workstreams/W12/item-75.md), decided in [row 293](./metakit/decisions/293.md) A and B (amended 2026-12-21) and aligned with [row 296](./metakit/decisions/296.md) (equality as a congruence), [row 297](./metakit/decisions/297.md) (step plan) and [row 298](./metakit/decisions/298.md) / [W12 item 80 (a)](./metakit/workstreams/W12/item-80.md) (closed `Transition` obligation algebra). It specifies controlled construction and runtime authenticity for checked states, closed executable and intermediate transition obligations, bound writes with immutable absence descriptors, and complete paths with deep read plans, together with Effect-free tables and pipeline-independent refusal provenance.

**Status (2026-12-21).** Round 6 revision closing the remaining 2 findings (R5-H1, R5-M1) from Codex's joint Round 5 confirming review ([design-review-items75-76-5-codex-2026-12-21.md](./metakit/probes/design-review-items75-76-5-codex-2026-12-21.md), commit `868c826c5`, verdict *Adopt with changes*, confirming 12/12 shared-contract agreement) in one unified lockstep pass with Item 76 Round 6 ([metakit-step-pipeline-DESIGN.md](./metakit-step-pipeline-DESIGN.md)) and Decisions [293](./metakit/decisions/293.md) and [297](./metakit/decisions/297.md), following Round 1 ([design-review-construction-codex-2026-12-21.md](./metakit/probes/design-review-construction-codex-2026-12-21.md)), Round 2 ([design-review-construction-2-codex-2026-12-21.md](./metakit/probes/design-review-construction-2-codex-2026-12-21.md)), Round 3 ([design-review-construction-3-codex-2026-12-21.md](./metakit/probes/design-review-construction-3-codex-2026-12-21.md)), Round 4 ([design-review-construction-4-codex-2026-12-21.md](./metakit/probes/design-review-construction-4-codex-2026-12-21.md)), and [row 298](./metakit/decisions/298.md). Docs only: no source files were changed. Every TypeScript declaration in §§1–4 was verified against `tsrs 7.1.0-rc.1` (`strict: true`, `exactOptionalPropertyTypes: true`, `noUncheckedIndexedAccess: true`; 0 diagnostics) and the runtime `SEAL` + `Object.freeze(Cls.prototype)` + cross-class lexical `planIdOf*` protocol was verified by a standalone Node JS probe (21/21 assertions). Claims marked *by reading* were verified against committed source at HEAD `260c00785` / `868c826c5` (incorporating `87f2a7372` and `87a6ee2af`).

Measures are the project's ("What a delegated judgement aims for", root `AGENTS.md`): the best design, not the smallest; correct by construction before checked; state the seams.

## 0. The problem, and the idea

Four structural failure classes drove the defects of 2026-12-19 through 2026-12-21:

- `#870`: a step was handed a state its own Schema refuses, and five doors returned it as success. Row 291 made the step refuse it at runtime (`Why.State`), yet whole-state consumers outside the step (`Graph`, `History`, `Journal`, `Temporal`) still ran ad-hoc checks or trusted unvalidated values, and `Journal.install` checked one state while persisting a separately reconstructed state.
- Wave 1 Codex H1–H4 (row 298): `Transition` held dual representations (optional live Schemas beside recorded `accepts`/`keeps`), and `{ ...t, ... }` reassembly silently dropped loaded obligations on `Machine.each`, `insideState`, `Transition.lift`, and `withStateSchema`, while allowing child-only carried owners with no root admission.
- `#880` and `#875`: executable writes carried optional `holds`/`optionHold` plans and structural descriptors; `PathNode` carried optional shallow `forms` and unbound `bound`/`root` fields; and expression constructors carried serialized hold metadata (`FieldHoldKey`) that row 296 deletes.
- `#887`, `#898`, `#906`: absence storage decisions, stage groups, and refusal reasons/blame were duplicated across reference, compiled, loaded, prover, Abstract, SQL, and History readers.

The design has two halves, each stating both its static boundary and its runtime enforcement honestly:

1. **Controlled products with closed construction and runtime authenticity.**
   - *Checked state (`Checked<S>`):* **Ordinary construction of an unchecked object is rejected at a checked-state argument. Every reader that depends on admission validates the state against its own contract or consumes runtime evidence of that admission. Generic TypeScript operations can preserve the static indication of admission without preserving its runtime validity** (Decision 293, amended 2026-12-21).
   - *Closed `Transition` obligation algebra (executable AND intermediate; row 298 / item 80 (a)):* Live-Schema checks and recorded checks unify behind sealed `OwnedObligation`, `RootAdmission` (`at: []`), `TransitionObligations`, and `PartialObligations` carriers. Every executable and intermediate product (`ExecutableTransition`, `TransitionPart`, `ProjectedTransition`, `BoundWrite`, `WritePlan`, `Absence`, `PathRead`, `PathNode`, `Binder`, `Recording`) is a sealed class guarded at compile time by `private constructor()` + ECMAScript `#brand` and **at runtime by a module-private, non-exported `SEAL: unique symbol` construction token** (throwing `InvalidDefinitionError` on unauthorized `new (instance.constructor)(...)` constructor recovery), **`Object.freeze(Cls.prototype)` at module load** (blocking prototype-descriptor replacement; zero overridable prototype getters on `BoundWrite`/`PathNode`), invariant verification inside each constructor, defensive deep-snapshotting/freezing of nested inputs, and `#brand in` checks at trusting boundaries.
2. **One Effect-free definition per finite concept, and honest boundaries for non-finite ones.**
   - Finite maps (absence storage decision `Absence × Held → Stored`, stage order and exact derived `BeforeState` membership, parameterized refusal payload schemas `WhyFieldsFor<R>` with exact field-policy verification `IsValidVariantPolicy`) live in Effect-free leaves.
   - Non-finite questions — whether a stored absence satisfies residual field and enclosing Schema refinements (`SomeOnly`, struct filters), and how discriminated refusal provenance (`RefusalOccurrence` / `OccurrenceSite`) maps to claim-specific counterexamples — are owned by explicit Schema-derived analysis and Item 75's pipeline-independent occurrence contract (consumed verbatim by Item 76).

## 1. (a) Checked states, runtime admission, and closed `Transition` obligations

### 1.1 Current source state (committed baseline at HEAD `260c00785`; R4-L1)

Committed source progress verified in git history against HEAD `260c00785`:

| Recorded probe / Wave 1 fix | Committed fix (exact commit & lines) | Remaining structural gap closed by Item 75 + Item 80 (a) |
| --- | --- | --- |
| P5 — empty assembly / load | `59fc18e7d`: `transitionAssemble.ts` rejects empty `stateSchema` + `carried`; `interpreterLoad.ts:334` returns `MissingAdmission`; `bundleLoadable.ts:74–83` rejects empty `keeps`. | Still accepts child-only carried owners (`at: ['child']`) with no root admission (`at: []`) (R2-M1). |
| P7 — stale plan on spread | `59fc18e7d`: `transitionAssemble.ts` reconstructs writes explicitly without spreading old `holds`/`optionHold`. | `TransitionWrite` and `WritePlan` remain structural and replaceable (R2-H3). |
| P9 — getter start as `Invalid(Selection)` | `803b76be5`: `writtenStage.ts:65–101,157–159` reports start failures as `Why.State` / `Why.Unreadable(State)`. | Retained as regression evidence; no new filing needed. |
| Wave 1 Codex H1–H4 — `assemble` & `transitionPreserve.ts` | `87f2a7372`: `transitionAssemble.ts:36–55,116–119` enforces `writeTargetsProblem` in `assemble`, and `transitionPreserve.ts:1–134` adds `withGuard`, `hasRecordedOwners`, and `preserveAdmission`. `87a6ee2af` recorded the Wave 1 confirming review (`fix-soundness-review-wave1-confirm-codex-2026-12-21.md`), leaving 3 remaining High follow-ups in flight (unsnapshotted `parts.writes` getter TOCTOU, public assembly without admission, and `Machine.each` row ownership depending on a changed write). | Dual live/recorded representation still relies on `liveOwnerCount` slicing in `transitionPreserve.ts`; `graph/resume.ts:239–246` still spreads `...transition` and casts `plan.schema` to `State`; intermediate parts and runtime construction authority (`SEAL`) are not yet sealed. |

Item 75 / Item 80 (a) replaces the interim `preserveAdmission` slicing in `transitionPreserve.ts` and `transitionAssemble.ts` with the closed `transitionAlgebra.ts` obligation carrier (§1.4). P5, P7, P9, and Wave 1 H1–H4 (plus the follow-up for `87a6ee2af`) remain in the regression suite as tracked instances.

### 1.2 Why the raw-state `#private` phantom stays (and its exact limits)

Round 1's probe (P1, P2) compared a TS-`private` mark, an ECMAScript `#private` mark, and an opaque handle `Admitted<S>`:

- Generic TypeScript operations (`<T extends Account>(a: T) => ({ ...a, … })`, `Object.assign({}, checked, …)`, `structuredClone(checked)`) preserve the static type of **all three** representations, including an opaque handle.
- A runtime opaque handle (`#payload` + `WeakMap` check) *can* detect a forged handle at runtime and produce a structured refusal, but it breaks TEA ergonomics (`h.state.balance`, `Equal`/`Hash`/encoding wrappers on every model) while still requiring a runtime check at every trusting boundary.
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

1. *Generic transformers:* generic spreads, `Object.assign`, and `structuredClone` preserve `Checked<S>` statically (as they do for all sealed products; see §3.5). MetaKit itself publishes no such state transformer (`applyObserved` is retyped in §1.6, enforced by census §6.3).
2. *Broad / erased state types:* `Checked<unknown>` resolves to `unknown` (accepting `{ n: 0.5 }` statically), as does `Checked<any>` and any sufficiently wide supertype. Two definitions with identical TypeScript types and different refinements are also statically compatible.
3. *Scalar and nullish roots:* `Checked<number>` is `number`. A literal `0.5` passes a `Schema.Int` root statically, and a literal `5` passes `Schema.Int.check(Schema.isGreaterThan(10))` statically (R2-L3). Arbitrary scalar refinements run in full at the runtime admission boundary.

Because of limits 1–3, **no consumer that depends on admitted state may omit runtime admission on the strength of `Checked<S>` alone.**

### 1.3 Root admission and machine admission (R2-M1, R2-M2)

**1. Every executable definition requires an actual root capability (`RootAdmission<State>`).**

A non-empty owner list is **not** root admission: an owner at `at: ['child']` checks only `state.child` and leaves the rest of the root state unchecked. Therefore:

- `RootAdmission<State>` is a sealed class (`private constructor()`, `#rootAdmissionBrand`) constructed exclusively from either:
  - a live root `Schema` bound at `at: []`, or
  - a verified `PortableCheck` at `at: []` (constructed by `Artifact.decodeLoadable` from `env.state`, or by `Interpreter.load` / `planLoadable` only after verifying an owner with `at.length === 0` is present in `definition.keeps`).
- `Interpreter.load`, `Artifact.encodeLoadable`, and Item 76's `planLoadable` all refuse any definition lacking an `at: []` owner (`MissingAdmission`), even when `keeps` contains child owners such as `['child']` (reconciled with Item 76 in §4.4).
- Derived definitions without a root Schema (an existing transition lifted or placed onto a Schema-less path) are typed as the **sealed class `TransitionPart`** (§1.4), never executable `ExecutableTransition`. Raw author-written equations without derived obligations are plain `WriteEquation`s / `TransitionSpec`. `TransitionPart` is accepted by `Machine.make`, `Transition.lift`, `Machine.each`, and `Transition.assemble` (when supplied a root Schema), and rejected by every executable door (`step`, `run`, `dispatch`, `Compile`, `encodeLoadable`, `planStep`).

**2. Machine admission is root-only (R2-M2).**

- **`Machine.check(machine, state)` is root-only:** it admits `state` against `machine.stateSchema` at `at: []`. Inferring machine admission from accidental overlap across arms is permanently withdrawn (unsound for single-arm, empty, client-subset, and row-keyed machines). If explicit machine-level invariants beyond `stateSchema` are ever introduced, they must be explicitly declared on `Machine.make` and preserved by every arm.
- **`Transition.check(transition, state)`** checks `transition.obligations.root` (`at: []`) followed by every `transition.obligations.additionalOwners` in placement order.
- **Arm-local obligations stay at dispatch:** `Machine.dispatch` / `dispatchClient` / `update` run the selected arm's full `State` stage (the machine's root Schema plus the arm's own root/carried owners). An arm with a stricter Schema than the machine's root may still decline a machine-admitted state with `Why.State`.
- **`Machine.update` stays total:** on any arm refusal (including arm-local `Why.State`), `update` returns its supplied `state` unchanged and emits nothing.

### 1.4 Closed `Transition` obligation algebra — executable and intermediate (Row 298 / Item 80 (a), R3-H1, R3-M5)

To eliminate dual live-Schema / recorded-check representations, `{ ...t }` reassembly, AND structural obligation removal on intermediate parts (`{ ...part, shiftedOwners: [] }`, R3-H1), every obligation carrier, executable transition, intermediate part, and projected transition is a **sealed class** owned exclusively by `transitionAlgebra.ts`.

**1. Single internal factory for `OwnedObligation` (`Check` vs `PortableCheck` accurately separated):**

`valueCheck.ts:148–151` distinguishes `Check` (`CheckOf<TestFn>`, which may contain a JS predicate function) from `PortableCheck` (`CheckOf<never>`, pure data). `OwnedObligation` is never constructed from independently supplied `stage` and `check` fields; one internal constructor derives both together from a single source:
- *From a live `Schema.Top`:* freezes and rebuilds the Schema once (`rebuilt(schema)`), deriving `stage = writtenStage([{ at, check: stepCheckOf(r), copy: stepCopyOf(r) }])`, `check = checkOf(r)` (a `Check`, possibly containing `Tested<TestFn>`), `portable = Option.none()` (lowered on demand via `portable(profile, check)`, which explicitly refuses non-portable `Tested` filters with `BundleRefusedError('accepts')` at `encodeLoadable` / `Compile` time), and `liveSchema = Option.some(schema)`.
- *From a verified `PortableCheck`:* (`Artifact.decodeLoadable` / `Interpreter.load`): derives `stage = keptStage([[portableCheck, at]])`, `check = portableCheck`, `portable = Option.some(portableCheck)`, and `liveSchema = Option.none()`.

**2. Concrete retained state-codec capability (`LiveStateCodec` vs `ErasedStateCodec`; R3-M5):**

```ts
// transitionAlgebra.ts (closed construction & transform module)
const SEAL: unique symbol = Symbol('metakit/transitionAlgebra/seal') // module-private, never exported, never stored on `this`

export interface LiveStateCodec<State, Encoded, DecodeR, EncodeR> {
  readonly _tag: 'LiveStateCodec'
  readonly schema: Schema.Codec<State, Encoded, DecodeR, EncodeR>
}
export interface ErasedStateCodec {
  readonly _tag: 'ErasedStateCodec'
}
export type AnyStateCodec = LiveStateCodec<any, any, any, any> | ErasedStateCodec

export class OwnedObligation {
  readonly #ownedObligationBrand = true
  readonly at: ReadonlyArray<string>          // defensively copied & frozen
  readonly check: Check                       // CheckOf<TestFn>; portable only when portable is Some or portable(profile, check) succeeds
  readonly portable: Option.Option<PortableCheck>
  readonly stage: WrittenStage                // derived atomically with `check` by the one internal factory
  readonly liveSchema: Option.Option<Schema.Top>
  private constructor(seal: symbol, /* ... */) {
    if (seal !== SEAL) throw new InvalidDefinitionError('OwnedObligation: unauthorized direct construction')
    /* deep-copy & freeze `at` */
    Object.freeze(this)
  }
}

export class RootAdmission<State> {
  readonly #rootAdmissionBrand = true
  readonly obligation: OwnedObligation        // invariant enforced in constructor: isOwnedObligation(obligation) && obligation.at.length === 0
  readonly _state?: () => State
  private constructor(seal: symbol, obligation: OwnedObligation) {
    if (seal !== SEAL) throw new InvalidDefinitionError('RootAdmission: unauthorized direct construction')
    if (!isOwnedObligation(obligation) || obligation.at.length !== 0) {
      throw new InvalidDefinitionError('RootAdmission: obligation must be an authentic root owner at []')
    }
    this.obligation = obligation
    Object.freeze(this)
  }
}

export interface SliceObligation<V> {
  readonly accepts: Check
  readonly whole: WholeCheck
  readonly liveSchema: Option.Option<Schema.Codec<V, unknown, unknown, unknown>>
}

export class TransitionObligations<State, Input, Supplied> {
  readonly #obligationsBrand = true
  readonly root: RootAdmission<State>
  readonly additionalOwners: ReadonlyArray<OwnedObligation> // defensively copied & frozen
  readonly input: SliceObligation<Input>
  readonly supplied: SliceObligation<Supplied>
  private constructor(seal: symbol, /* ... */) {
    if (seal !== SEAL) throw new InvalidDefinitionError('TransitionObligations: unauthorized direct construction')
    /* validate root & owners, snapshot & freeze */
    Object.freeze(this)
  }
}

/** Sealed intermediate obligations for derived `TransitionPart` (blocks `{ ...part, shiftedOwners: [] }` and constructor recovery). */
export class PartialObligations<Input, Supplied> {
  readonly #partialObligationsBrand = true
  readonly shiftedOwners: ReadonlyArray<OwnedObligation> // defensively copied & frozen
  readonly input: SliceObligation<Input>
  readonly supplied: SliceObligation<Supplied>
  private constructor(seal: symbol, /* ... */) {
    if (seal !== SEAL) throw new InvalidDefinitionError('PartialObligations: unauthorized direct construction')
    /* validate owners, snapshot & freeze */
    Object.freeze(this)
  }
}

export class ExecutableTransition<
  State,
  Input,
  Emit = never,
  Supplied = NoSupplied,
  InputServices = unknown,
  Codec extends AnyStateCodec = ErasedStateCodec,
> {
  readonly #transitionBrand = true
  readonly _tag = 'Transition' as const
  readonly obligations: TransitionObligations<State, Input, Supplied>
  readonly stateCodec: Codec
  readonly when: ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>
  readonly writes: ReadonlyArray<BoundWrite<State, Input, unknown, Supplied>>
  readonly emits: ReadonlyArray<EmitSpec>
  readonly ensures: Option.Option<ExprType<TransitionPostEnv<State, Input, Supplied>, boolean | null>>
  private constructor(seal: symbol, /* ... */) {
    if (seal !== SEAL) throw new InvalidDefinitionError('ExecutableTransition: unauthorized direct construction')
    /* validate obligations & writes, snapshot & freeze all arrays/specs */
    Object.freeze(this)
  }
}

/** Sealed non-executable derived part (distinguished from raw caller-authored `WriteEquation`s). */
export class TransitionPart<
  State,
  Input,
  Emit = never,
  Supplied = NoSupplied,
  InputServices = unknown,
> {
  readonly #transitionPartBrand = true
  readonly _tag = 'TransitionPart' as const
  readonly obligations: PartialObligations<Input, Supplied>
  readonly when: ExprType<TransitionEnv<State, Input, Supplied>, boolean | null>
  readonly writes: ReadonlyArray<WriteEquation<State, Input, unknown, Supplied>>
  readonly emits: ReadonlyArray<EmitSpec>
  readonly ensures: Option.Option<ExprType<TransitionPostEnv<State, Input, Supplied>, boolean | null>>
  private constructor(seal: symbol, /* ... */) {
    if (seal !== SEAL) throw new InvalidDefinitionError('TransitionPart: unauthorized direct construction')
    /* validate obligations, snapshot & freeze */
    Object.freeze(this)
  }
}

/** Sealed projected transition (`Graph.holding`), distinct from full `State`; `stateCodec` is `ErasedStateCodec`. */
export class ProjectedTransition<Full, Proj, Input, Emit = never, Supplied = NoSupplied> {
  readonly #projectedBrand = true
  readonly _tag = 'ProjectedTransition' as const
  readonly inner: ExecutableTransition<Proj, Input, Emit, Supplied, unknown, ErasedStateCodec>
  readonly paths: ReadonlyArray<ReadonlyArray<string>>
  readonly _full?: () => Full
  private constructor(seal: symbol, /* ... */) {
    if (seal !== SEAL) throw new InvalidDefinitionError('ProjectedTransition: unauthorized direct construction')
    /* validate inner, snapshot & freeze */
    Object.freeze(this)
  }
  static { Object.freeze(ProjectedTransition.prototype) }
}
```

*(Every sealed class in `transitionAlgebra.ts` executes `static { Object.freeze(Cls.prototype) }` at module load before any instance is constructed or published; see §3.4.)*

**How every Row 298 constructor and transform preserves obligations AND codec metadata:**

| Operation | Obligations & runtime authenticity (`transitionAlgebra.ts`) | Retained `stateCodec` (`Codec`) |
| --- | --- | --- |
| `Transition.make`, `Transition.opaque`, `Transition.contract` | Validates `writeTargetsProblem`; snapshots equations; builds `RootAdmission` + `input`/`supplied` from live Schemas; binds writes via `bindWrite` → `ExecutableTransition`. | `LiveStateCodec<S['Type'], S['Encoded'], S['DecodingServices'], S['EncodingServices']>` |
| `Transition.assemble` | Validates `writeTargetsProblem`; requires an explicit root Schema (or authentic `RootAdmission`); rejects missing/child-only admission; binds raw `WriteEquation`s cleanly via `bindWrite`. | `LiveStateCodec<…>` when given live root codec, else `ErasedStateCodec` |
| `Interpreter.load` | Verifies an owner at `at: []` in `keeps` (`MissingAdmission` otherwise); builds `RootAdmission`, `additionalOwners`, `input`, and `supplied` from verified `PortableCheck`s; binds writes via `bindLoadedWrite`. | `ErasedStateCodec` (no live codec) |
| `withGuard(t, when)` (used by `insideState`) | Verifies `isExecutableTransition(t)` (or `isTransitionPart(t)`); preserves `obligations`, `stateCodec`, `writes`, `emits`, `ensures` verbatim. | Preserved verbatim |
| `Transition.lift(path, child, options)` | Verifies `isExecutableTransition(child)` or `isTransitionPart(child)` and `isPathNode(path.node)`. Shifts all child owners under `path.segments`, preserves `child.obligations.input`/`.supplied` verbatim. With outer root Schema (`options.state` or `path.root`): builds outer `RootAdmission` and re-binds extracted `.equation`s via `bindWrite` → `ExecutableTransition`. Without outer root Schema: returns sealed `TransitionPart` carrying `PartialObligations`. | `LiveStateCodec<Outer…>` when `options.state` is a live codec; `ErasedStateCodec` when lifted via `path.root` AST only; N/A on `TransitionPart` |
| `withStateSchema(arm, machineSchema)` | Verifies `isExecutableTransition(arm)` or `isTransitionPart(arm)`. Binds `machineSchema` as `RootAdmission`, appends all prior root/shifted/`additionalOwners` (including loaded-only checks, zero `liveOwnerCount` slicing), preserves `input`/`.supplied`, re-binds `.equation`s via `bindWrite`. | `LiveStateCodec<M…>` when `machineSchema` retains codec types (post-item-69 step 4), else `ErasedStateCodec` |
| `Machine.each` (`placeEach`) | Verifies child transition authenticity; wraps `child.obligations.input` with row-key check (preserving loaded input checks), keeps `supplied`, enforces child obligations per matched row, binds outer list writes via `bindWrite`. Returns `ExecutableTransition` if `list` carries root Schema, else sealed `TransitionPart`. | Follows outer root Schema (or N/A on `TransitionPart`) |
| `Machine.compose` / `Machine.merge` / `Machine.states` | Verifies every arm is authentic (`isExecutableTransition` or `isTransitionPart`), places via `withStateSchema` / `withGuard` inside `transitionAlgebra.ts`; never spreads arms with `Object.assign` dropping `#brand` (metadata like `name`/`place`/`answerStates`/`internal` is attached via `transitionAlgebra.ts` arm wrappers preserving `#transitionBrand`). | Machine carries `LiveStateCodec<…>` after item 69 step 4; `ErasedStateCodec` before |
| `Graph.holding(t, plan)` (`project`) | Verifies `isExecutableTransition(t)`. Builds `ProjectedTransition<Full, Proj, …>` with `plan.schema` as `RootAdmission<Proj>`, projects live `additionalOwners` via `projectSchema`, **refuses projection by name (`ProjectionRefused`)** if any loaded/recorded-only owner (`liveSchema: None`) intersects `plan.paths` and cannot be soundly projected, and binds writes freshly against `plan.schema`. Never casts `plan.schema` to `Full`. | `ErasedStateCodec` (projected subset never claims full-state encoding) |
| `History.upcastCommand`, `Migration` | Verify `isExecutableTransition(arm)` at entry; never reconstruct transitions by spread. | Unchanged |

### 1.5 The admission API and `checkedSchema` (R2-M8, R3-M5)

```ts
export const check: <X extends ExecutableTransition.Top | Machine.Top>(
  definition: X,
  state: NoInfer<StateOf<X>>,
) => Result.Result<Checked<StateOf<X>>, Refused>

// Concrete codec capability constraint & extractors (verified with tsrs)
export type HasStateCodec = {
  readonly stateCodec: LiveStateCodec<any, any, any, any>
}
export type StateOfCodec<X extends HasStateCodec> =
  X['stateCodec'] extends LiveStateCodec<infer S, any, any, any> ? S : never
export type EncodedOf<X extends HasStateCodec> =
  X['stateCodec'] extends LiveStateCodec<any, infer E, any, any> ? E : never
export type DecodeServicesOf<X extends HasStateCodec> =
  X['stateCodec'] extends LiveStateCodec<any, any, infer DR, any> ? DR : never
export type EncodeServicesOf<X extends HasStateCodec> =
  X['stateCodec'] extends LiveStateCodec<any, any, any, infer ER> ? ER : never

export const checkedSchema: <X extends (ExecutableTransition.Top | Machine.Top) & HasStateCodec>(
  definition: X,
) => Schema.Codec<
  Checked<StateOfCodec<X>>,
  EncodedOf<X>,
  DecodeServicesOf<X>,
  EncodeServicesOf<X>
>
```

- `Transition.check` and `Machine.check` are one runtime entry point over the definition's `State` stage (`writtenStage.copy` + owner checks). `checkedState` and `Machine.startsOf` are deleted.
- **`checkedSchema` decode:** runs `definition.stateCodec.schema`'s decode with the caller's `ParseOptions` (supporting `onExcessProperty: 'error'`, transformations like `NumberFromString`, and async or service-dependent decodes requiring `DecodeServicesOf<X>`), then runs synchronous `check(definition, decoded)`. If synchronous admission returns `Why.Unavailable` (e.g., an async type-side filter that steps cannot execute synchronously), `Why.State`, or `Why.Unreadable`, `checkedSchema` **refuses** with a structured `SchemaIssue` at the refusal's exact `at` path carrying `Refused`.
- **`checkedSchema` encode:** delegates directly to `definition.stateCodec.schema` (`EncodeServicesOf<X>`).
- **Erased / loaded / projected definitions:** `Interpreter.load`, `ProjectedTransition`, and pre-Item-69-step-4 machines carry `ErasedStateCodec` and are rejected at compile time by `HasStateCodec` (`tsrs`-verified).
- **Compiled forms:** `Compile.transition(t)` and `Compile.machine(m)` return a step object with lowered `.check(heldState)` running the lowered `State` stage over `Held<State>` with separate `PortableCheck` marks.

### 1.6 Complete whole-state admission and persistence inventory (R2-H4, R3-H2)

**Amended by [row 301](./metakit/decisions/301.md):** the cached head is removed, and the journal's parts of this section, its rows in the acceptance matrix and the mutation list are read as [the note](./metakit-journal-head-DESIGN.md), "Item 75, section 1.6", says. Nothing is built on `snapshot.headState`.

Every consumer is classified by its exact **state representation** (*Live state*, *Projected state*, *Stored observation*, or *Redacted persistence form*), **authority**, **admission point**, **result**, **failure channel**, and **reuse**.

**Journal persistence kernel, full producer inventory, exact equivalence predicate, and segment vs cached-head verification (closing R3-H2, R4-H3 & R5-H1):**
`History.schema(machine)` requires every `Schema.Redacted` place in `machine.stateSchema` to sit inside a declared absence form (`Option(Redacted(T))`, `NullOr(Redacted(T))`, or `optionalKey(Redacted(T))`), so `normalizeRedactedMarkers(value, ast)` (`journalRedactNormalize.ts:1–8,397–412`) replaces every live `Redacted.Redacted<T>` or wire `{ _id: 'metakit/Redacted' }` marker with that place's **Schema-valid absent form** (`Option.none()`, `null`, or key omitted).

1. **One persistence admission kernel (`admitPersistedHead(machine, state)`):**
   ```ts
   // journalPersist.ts (sole persistence admission & recovery funnel)
   export const admitPersistedHead = <M extends AnyMachine>(
     machine: M,
     state: unknown,
   ): Result.Result<Checked<StateOf<M>>, Refused> =>
     Machine.check(machine, normalizeRedactedMarkers(state, machine.stateSchema.ast))
   ```
   `admitPersistedHead` scrubs any live `Redacted` values or wire `{ _id: 'metakit/Redacted' }` markers to their Schema-valid absent forms and validates the resulting normalized state through `Machine.check(machine, normalized)` (catching any refinement such as `SomeOnly` that accepts a live secret but rejects its scrubbed absent form, as well as corrupt snapshots or unnormalized markers at non-redacted places).
   **Every producer and recovery consumer of a persisted head MUST call `admitPersistedHead`:**
   - `Journal.open` (after live `Machine.check(machine, start)`),
   - `Journal.append` and `Journal.appendRaw` (`appendInternal` in `journalOps.ts:297–331`, covering **both** `ExtendHead` and `ExtendAndCheckpoint` automatic checkpointing; `appendInternal` also replaces its `{ ...baseRec }` spread at `journalOps.ts:272` with a controlled `SEAL`-guarded `resumeRecording` helper in `historyRecord.ts`),
   - `Journal.checkpoint` (`journalOps.ts:424–435`),
   - `Journal.install` (`journalOps.ts:399–425`, after live `Machine.check`),
   - `Journal.migrate` (`journalMigrate.ts`, after `crossSegment` admits `startV2`), and
   - `Journal` recovery (`readHead`, on BOTH `snap.headState` and any replayed segment result; removing raw `as StateOf<M>` casts).
   If `admitPersistedHead` refuses during `append` / `appendRaw` (e.g., an admitted live state contains a secret whose scrubbed absent form violates a refinement), the operation refuses **before** committing to `JournalStore` — never committing a head that the next `readHead` cannot recover.

2. **One exact journal persistence equivalence predicate (`journalPersistedEqual`):**
   Eliminating any ambiguity between `sameInMemoryRedacted` and `sameStored`, the sole persistence equivalence predicate on two `normalizeRedactedMarkers`-normalized states `a` and `b` is (`journalVerify.ts:380–382`):
   ```text
   journalPersistedEqual(machine, a, b)  :=
     encodeForCompare(stateCodec, a) === encodeForCompare(stateCodec, b)
     && sameInMemoryRedacted(a, b)
   ```
   Both conjuncts are mandatory: `encodeForCompare` compares canonical wire-encoded forms across all non-redacted fields and structure, while `sameInMemoryRedacted` verifies in-memory redacted-form structure where wire encoding scrubs or normalizes markers.

3. **Segment-boundary agreement vs cached-head agreement (`Journal.install`, `Journal.verify`, `Journal.verifyDecoded`; R4-H3 & R5-H1):**
   - **Installed-boundary write law (`Journal.install`):** Snapshots caller `writes` **once at ingress** (Rule 35), applies them once to admitted `liveBefore`, admits `liveChecked = Machine.check(machine, liveNext)`, admits `persistedHead = admitPersistedHead(machine, liveChecked)`, and commits `seg` (`seg.recorded.start = persistedHead`, `boundary: Installed { writes: sanitizedWrites }`) and cached `headState = persistedHead`. The committed `persistedHead` and `sanitizedWrites` MUST satisfy:
     ```text
     journalPersistedEqual(
       machine,
       persistedHead,
       normalizeRedactedMarkers(applyObserved(persistedBefore, sanitizedWrites), ast),
     )
     ```
   - **Segment-boundary verification (`verifySegments`, `journalVerify.ts:379–382`, run by both `Journal.verify` and `Journal.verifyDecoded`):** For every `Installed` segment `seg`, reconstructs `normInstalled = normalizeRedactedMarkers(applyObserved(prevState, seg.boundary.writes), stateAst)`, admits it via `Machine.check(machine, normInstalled)`, normalizes `normStart = normalizeRedactedMarkers(seg.recorded.start, stateAst)`, and checks `journalPersistedEqual(machine, normInstalled, normStart)` — reporting `InstallMismatch({ reason: 'state-mismatch', … })` on divergence.
   - **Cached-head verification (`Journal.verify` on store `snapshot.headState`, `journalVerify.ts:460–482`, `journalTypes.ts:144–145`):** Because `verifySegments` receives only `snapshot.segments`, and `snapshot.headState` is `Option.Option<unknown>` (explicitly `Option.none()` for a cold-loaded journal), `Journal.verify` (when `fromSegment === undefined`, full-stream verification against `JournalStore`) handles `snapshot.headState` explicitly via `Option.match`:
     - **`Option.none()` (cold store, no cached head):** retains successful segment verification without reporting a cached-head mismatch.
     - **`Option.some(head)`:** runs `admitPersistedHead(machine, head)` and checks `journalPersistedEqual(machine, normHead, finalNormalizedSegmentState)` against the final verified segment state, reporting `{ _tag: 'HeadStateMismatch', reason: 'invalid-state' | 'state-mismatch', at }` if the independently stored `head` is invalid or disagrees with the verified segment history.
     - **Recovery (`Journal.readHead`, `journalOps.ts:137`):** applies the same explicit `Option.match` rule — on `Option.some(head)`, unwraps `head` and passes it through `admitPersistedHead(machine, head)` before returning; on `Option.none()`, replays segments and admits the replayed head via `admitPersistedHead`. `Journal.verifyDecoded` inspects an unattached `DecodedJournalEnvelope` (which has no store cached head) and therefore checks segment boundaries only.

| Consumer | State representation | Authority | Exact admission point (final value) | Result type | Failure channel | Reuse / mark survival |
| --- | --- | --- | --- | --- | --- | --- |
| `Transition.step`, `run`, `stepObserved` | Live state | `t.obligations.root` + `additionalOwners` | `State` stage (verifies `isExecutableTransition(t)`) | `Checked<S>` | `Result.fail(Refused)` | Per-Schema weak mark hit if frozen & mutable-free |
| `Interpreter.step`, `run`, service | Live state | Same (or loaded `keeps` with `at: []`) | `State` stage (reference or `host.copied`) | `Checked<S>` | `Result.fail(Refused)` | Per-Schema or per-`PortableCheck` mark (never shared) |
| `Machine.dispatch`, `dispatchClient`, `stepObserved` | Live state | Selected arm's obligations (machine root + arm-local owners) | Dispatches arm, then arm's `State` stage | `Checked<S>` | `Result.fail(Refused)` (arm-local `Why.State` possible) | Root mark hits; arm-local owners checked |
| `Machine.update` | Live state | Selected arm's obligations | Calls `dispatch` (arm `State` stage) | `Checked<S>` (unchanged on refusal) | Total: `[state, []]` on refusal | Same as `dispatch` |
| `Compile.transition`, `machine`, `machineClient`, `compile/stored` | Lowered live state (`Held<S>`) | Lowered `PortableCheck` owners (`at: []` required) | Lowered `State` stage (`loweredWritten.ts`) | `Checked<Held<S>>` (plus `.check`) | `{ ok: false, why: LoweredWhy }` | Per-`PortableCheck` weak mark (untrusted keyed indexes excluded) |
| `Interpreter.load`, `Artifact.decodeLoadable` | Loaded executable definition | Mandatory `RootAdmission` (`at: []` in `keeps`) | Validates root owner at load/decode; step runs lowered `State` stage | `ExecutableTransition<S, …, ErasedStateCodec>` | `MissingAdmission` / `BundleRefusedError`; `Refused` at step | Per-`PortableCheck` mark at step |
| `hostBatch` | Wire JSON → lowered live state | Lowered `PortableCheck` owners | Lowered `State` stage on wire state | Wire `Answer` | `Answer.Refused` (`stage: 'State'`) | Never (untrusted wire input) |
| `Machine.make({ start })` | Live state | `machine.stateSchema` (root-only) | `Machine.check(machine, start)` | `Option<Checked<S>>` on `machine.start` | Throws `MachineStartRefused({ refusal })` | Fresh check; result enters root weak mark |
| `Graph.reachable` | Live state | `machine.stateSchema` (root-only) | `Machine.check(machine, state)` before `Path.getStorage` phase read | `Result<Reach<A>, Refused>` | `Result.fail(Refused)` | O(1) root weak mark hit |
| `Graph.resume` | Live state → projected plan | `machine.stateSchema` (root-only) | `Machine.check(machine, state)` once at entry; passes admitted copy to `allow`, `storagePaths`, internal `reachableAdmitted`, `project`, `specialize` | `Result<ResumePlan<S>, PrivateOperand \| Refused>` | `Result.fail(PrivateOperand \| Refused)` | O(1) root weak mark hit |
| `Graph.holding` | Projected state | `plan.schema` at `[]` + projected `additionalOwners` | `State` stage over `ProjectedTransition.inner` | `ProjectedTransition<Full, Proj, …>` stepping `Checked<Proj>` | `ProjectionRefused` at `holding` for unprojectable loaded owner; `Refused` at step | Per-projected-Schema mark; never reuses full-state marks |
| `History.generated` (incl. 0 cmds), `author(…).start`, `authorContract`, `witnessTrace`, `witness` | Live state | `machine.stateSchema` (root-only) | Explicit `Machine.check(machine, start)` BEFORE command loop (runs even for 0 commands) | Branded history carrying admitted `start` | `HistoryEncodeError({ phase: 'schema', refusal })` | O(1) root weak mark hit |
| `History.recording` | Live state | `machine.stateSchema` (root-only) | Explicit `Machine.check(machine, start)` at entry | Sealed `Recording<M>` (`#recordingBrand`) storing admitted `start` & `state` | `Result.fail(HistorySchemaError \| Refused)` | O(1) root weak mark hit |
| `History.record` | Live state | Selected arm's obligations + sealed `Recording<M>` | Verifies `isRecording(rec)` (`#recordingBrand in`), then `stepObserved` (runs arm `State` stage) | Updated sealed `Recording<M>` + `RecordStep` | `InvalidDefinitionError` on forged `Recording`; `Refused` on step | Root mark hits; arm-local owners checked |
| `History.runner` | Wire → Live state | History wire codec + `machine.stateSchema` | `decodeState(unescaped)` THEN `Machine.check(machine, nextState)` | `StepAnswer<M>` (`Admitted.next: Checked<S>`) | `RunFailed({ reason: 'invalid-answer', … })` | Never on wire decode |
| `History.replay` (`historyReplay.ts`) | **Stored observation** (intentionally unverified by step rules; includes 0-entry histories) | Branded history (`isBrandedHistory`) + observed-write fold; **no live admission claimed** | Verifies `isBrandedHistory` & origin; folds writes via `applyObserved` | Plain `StateOf<M>` (NOT `Checked<S>`; must enter `Machine.check` before stepping) | `ReplayError` (`unbranded`, `invalid-origin`, `has-previous`, `write-failed`) | N/A (unverified output) |
| `History.cut` (`historyReplay.ts`) | **Stored observation** suffix | Branded history (`isBrandedHistory`) + `replayPrefix` | Verifies `isBrandedHistory`; folds prefix writes | Branded suffix `H` (start is stored observation, not `Checked<S>`) | `ReplayError` | N/A |
| `History.snapshotHistory` (`historyReplay.ts:372`) & `History.verify` | Untrusted / decoded snapshot → live verification | Rule 35 single-read deep snapshot (`snapshotHistory`), THEN `Machine.check` inside `History.verify` | `snapshotHistory` freezes once; `verify` admits `start` via `Machine.check(machine, snap.start)` before stepping | `Decoded<M>` (unverified snapshot) → `VerifyReport` | `VerifyError` / `Refused` | Never on untrusted snapshot |
| `History.crossSegment` & `History.upcastCommand` (`historyMigrate.ts`) | Stored observation → Live state across migration | `mm.from.stateSchema` → `mm.to.stateSchema` | `crossSegment` replays branded segment, admits `finalStateV1` via `Machine.check(mm.from, …)`, runs migration, admits `startV2` via `Machine.check(mm.to, …)`. `upcastCommand` takes `Checked<StateOf<M1>>` and validates via `Machine.check(mm.from, state)` | Admitted `Checked<StateOf<M2>>` / upcast command | `CrossSegmentError` / `MigrationRefused` / `UpcastRefused` | Root mark hit on `upcastCommand`; fresh check on migration output |
| `Journal.open` | Live state → Normalized persisted head | `machine.stateSchema` (live & scrubbed absent form) | (1) `Machine.check(machine, start)` on live `start`; (2) `admitPersistedHead(machine, admittedLive)` before persisting | Persisted stream initialized with validated scrubbed head | `Refused` (replaces `JournalInvalidStartError`, §6.1) / `JournalStoreError` | O(1) root mark hit on step 1; step 2 checks scrubbed head (no-op if no redacted values present) |
| `Journal.append`, `Journal.appendRaw` (`ExtendHead` & `ExtendAndCheckpoint`, `journalOps.ts:297–331`) | Live stepped state → Normalized persisted head (+ auto-checkpoint start) | `admitPersistedHead` (`normalizeRedactedMarkers` + `Machine.check`) | Recovers head via `readHead`; resumes sealed `Recording<M>` via `resumeRecording` (no `{ ...baseRec }` spread); steps via `record`; admits persisted head via **`admitPersistedHead(m, stepped.recording.state)`** BEFORE committing `ExtendHead` or `ExtendAndCheckpoint` | `{ revision, state: Checked<StateOf<M>>, result, checkpointed, compacted }` (live) + validated persisted `headState` & checkpoint start | `Refused` / `JournalStoreError` before commit if scrubbed head violates a refinement (never commits unrecoverable head) | Root mark hit on step; fresh check on scrubbed head when redacted values changed |
| `Journal.checkpoint` (`journalOps.ts:424–435`) | Recovered live state → Normalized checkpoint start & head | `admitPersistedHead` | Recovers head via `readHead`; admits persisted checkpoint via **`admitPersistedHead(m, state)`** before `cutEmpty` + `pushSeg` | `{ revision, segmentIndex }` + validated persisted checkpoint & `headState` | `Refused` / `JournalStoreError` | Weak mark hit when already normalized & frozen |
| `Journal` recovery (`readHead` for `append`, `appendRaw`, `checkpoint`, `install`) | Persisted head / replayed segment → Admitted live state | `admitPersistedHead` (`normalizeRedactedMarkers` + `Machine.check`) | Removes raw `as StateOf<M>` cast on `snap.headState`; runs **`admitPersistedHead(machine, recovered)`** on BOTH `snap.headState` AND replayed segment | Admitted `Checked<StateOf<M>>` (redacted places hold absent form) | `JournalStoreError({ operation: 'read', stream, detail, cause: refused })` | Weak mark hit for frozen in-memory normalized snapshot; full check on deserialized/corrupt store data |
| `Journal.install` (`journalOps.ts:399–425`) | External writes → Live state → Normalized persisted head + boundary writes | `Machine.check` + `admitPersistedHead` + `journalPersistedEqual` | Snapshots `writes` once at ingress (Rule 35); (1) applies once → `liveChecked = Machine.check(machine, nextState)`; (2) admits persisted head via **`admitPersistedHead(machine, liveChecked)`** (no divergent second `applyObserved`!); commits `seg` (`seg.recorded.start = persistedHead`), cached `headState = persistedHead`, and `sanitizedWrites` satisfying `journalPersistedEqual` | `{ revision, state: Checked<StateOf<M>> }` (live) + validated persisted segment start & cached head | `JournalInstallError({ stream, reason, at, refusal })` | Never (freshly mutated external writes) |
| `Journal.replay` (`journalReplay.ts`) | **Redacted persistence form / stored observation** (evaluator-free cold replay) | Branded `Recorded` segment + `applyObserved` + `normalizeRedactedByPlan`; **no live admission claimed** | Verifies `isBrandedHistory` and segment bounds; folds writes without loading transition evaluators | `ReplayResult<S>` with plain `S` (NOT `Checked<S>`) | `ReplayError` / `JournalNotFoundError` / `RevisionCompactedError` / `RevisionOutOfRangeError` / `JournalStoreError` | N/A (intentionally unverified cold replay) |
| `Journal.verify` & `Journal.verifyDecoded` (`journalVerify.ts`) | Persisted segments & boundaries (+ cached store `snapshot.headState` in `verify`) | `admitPersistedHead` + `journalPersistedEqual` | Replaces ad-hoc `checkerOf(rebuilt(machine.stateSchema))` (`journalVerify.ts:198,214,352`) with `Machine.check` on normalized states; `verifySegments` checks segment-boundary `journalPersistedEqual(machine, normInstalled, normStart)` (`InstallMismatch`); `Journal.verify` (when `fromSegment === undefined`) additionally verifies store `snapshot.headState` via `admitPersistedHead` + `journalPersistedEqual` (`HeadStateMismatch`); `verifyDecoded` verifies segments only | `JournalVerifyReport<M>` (no `Checked<S>` returned) | `BoundaryFailure` (`InstallMismatch`, `HeadStateMismatch`, `CheckpointStateMismatch`, …) | Per-owner mark on unchanged frozen segments |
| `Journal.migrate` (`journalMigrate.ts`) | Live migration → Normalized persisted head | `mm.from` → `mm.to` (`admitPersistedHead`) | `crossSegment` admits `startV2: Checked<StateOf<M2>>`; admits persisted head via **`admitPersistedHead(mm.to, startV2)`** before commit | `{ segment, finalStateV1, startV2: Checked<StateOf<M2>>, upcast }` | `JournalStoreError` / `CrossSegmentError` / `MigrationRefused` | Fresh check on migrated state |
| `Journal.replayAcross` (`journalMigrate.ts`) | **Stored observation** across migrations | Branded segments + `runMigration` at boundaries + `applyObserved` + `normalizeRedactedMarkers`; **no live admission claimed** | Verifies `isBrandedHistory`; runs migration at `Migration` boundaries; folds observed writes | Plain `unknown` (NOT `Checked<S>`) | `ReplayError \| MigrationRefused` | N/A (unverified multi-version observation) |
| `Temporal.explore`, `generate`, `reach`, `Machine.reachability` | Live state | `machine.stateSchema` (root-only) | Explicit `Machine.check(machine, s)` on every `from` element and every drawn `assumptions.start` (`machine.start` checked at `Machine.make`) | Admitted starts | `TemporalInvalidStartError({ refusal })` / `Refused` | Root mark hit for `from` / `machine.start`; fresh check for drawn starts |
| `Transition.can`, `Machine.affordances`, `intent.can` | Partial / untrusted state | None (expressly partial) | Reads `PartialEnv`; claims answers over admitted states only (`seams.md`) | Boolean / affordances | Guard/eval refusal | N/A |
| `Machine.applyObserved`, lowered observed replay | Plain unverified state | None on output | `(machine, state: Checked<S>, writes) => S` returns **plain `S`** (never `Checked<S>`) | Plain `S` | Throws / `Result` on invalid write | Never on output |
| `Transition.evaluateStep`, `Transition.stepWith`, `Machine.startsOf` | Removed from public barrel | Internal only | — | — | — | — |

### 1.7 Mark machinery and contract isolation

`stateChecked.ts` holds one Effect-free weak-mark machinery (weak set per owner token, frozen values only, mutable descendants and untrusted keyed indexes excluded as in `loweredWrittenCheck.ts`). **Entries are never shared between reference Schema nodes and lowered `PortableCheck` tokens** (P3). Marks are written only by `State` and `Written` stages. Effect `Equal`/`Hash` is never used as admission evidence.

## 2. (b) Absence, residual obligations, and controlled bound writes

### 2.1 Separating storage decision from proof of admission (R2-H1)

`test/abstract-policy-review-fixes.test.ts:225–252` proves that a declared absence form never unconditionally implies Schema admission (`SomeOnly = Schema.Option(Schema.Finite).check(Schema.makeFilter(opt => Option.isSome(opt)))`, plus `OptionFromNullOr` with nullable input). The same applies to nullable fields with refinements rejecting `null`, optional fields constrained by enclosing struct filters, unions admitting multiple absence forms with different restrictions, `Unknown` vs `Date`, and carried owners imposing stricter checks than the immediate field.

**Three-way authority separation:**

1. **Stored candidate (`absenceTable.ts`, Effect-free):** `nullStores(absence, held): Stored` decides which stored candidate writing logical `null` produces (`'none' | 'null' | 'omit' | 'undefined' | 'keep' | 'refused'`).
2. **Storage disposition (`absenceTable.ts`, Effect-free):** `nullStorageDisposition(absence): 'declared' | 'deferred' | 'refused'` decides whether the storage operation itself refuses (`'refused'`, producing `Invalid` at `WriteOrder` stage `'Hold'`, row 289), defers candidate `null` (`'deferred'`), or stores a declared absence form (`'declared'`). **`nullVerdict` and `'fits'` are deleted everywhere** (including Item 76, §4.4).
3. **Proof of Schema admission (Schema-derived, in Abstract / Z3 / SQL):** When `nullStorageDisposition` is `'declared'` or `'deferred'`, proof readers MUST discharge ALL residual obligations on every reachable stored candidate produced by `nullStores(absence, held)`:
   - *Field-level obligations:* every refinement/filter on the target AST (including wrapper filters like `SomeOnly` and `OptionFromNullOr`, filters on `NullOr`, opaque `Declaration`s like `Date`), checked via `takesExactly(fieldAst, candidate)` / solver encoding and `wrapperUnread`.
   - *Enclosing and carried-owner obligations:* every ancestor struct, union, or carried-owner filter covering the target (critical for `'omit'`). **Caching invariant (Codex §4.1):** a cached field-level proof `(fieldAst, candidateKind) → proved` MUST NOT discharge an enclosing cross-field constraint whose truth depends on other state components; enclosing constraints require symbolic context or an undecided (`Unknown`) result.
   - *Fresh vs preserved absence:* proof readers check both the fresh ranked candidate (`nullStores(absence, 'fresh')`) and any preserved absence (`'keep'`) reachable from admitted start states in multi-absence unions.
   - *Undecided default:* any unrepresented field, wrapper, or enclosing check yields `Unknown` (never `True`). In SQL, unlowerable `'declared'` checks or `'deferred'` places without a representable SQL `CHECK` decline lowering by name.

### 2.2 Immutable, Effect-free, sealed `Absence` (R2-H2, R2-M3)

```ts
// absenceTable.ts (Effect-free leaf: zero imports from `effect` or `src`)
const SEAL: unique symbol = Symbol('metakit/absenceTable/seal') // module-private, never exported, never stored on `this`

export const AbsenceForms = ['none', 'null', 'omitted', 'undefined'] as const
export type AbsenceForm = (typeof AbsenceForms)[number]
export type Undeclared = 'refuse' | 'defer'
export const AbsenceBit = { none: 1, null: 2, omitted: 4, undefined: 8 } as const

let makeAbsenceInternal!: (mask: number, undeclared: Undeclared) => Absence
let isAbsenceInternal!: (u: unknown) => u is Absence

export class Absence {
  readonly #absenceBrand = true
  readonly mask: number
  readonly undeclared: Undeclared

  private constructor(seal: symbol, mask: number, undeclared: Undeclared) {
    if (seal !== SEAL) throw new InvalidDefinitionError('Absence: unauthorized direct construction')
    this.mask = mask
    this.undeclared = undeclared
    Object.freeze(this)
  }

  has(form: AbsenceForm): boolean { return (this.mask & AbsenceBit[form]) !== 0 }
  get isEmpty(): boolean { return this.mask === 0 }
  toForms(): ReadonlyArray<AbsenceForm> {
    const out: Array<AbsenceForm> = []
    for (const form of AbsenceForms) if (this.has(form)) out.push(form)
    return Object.freeze(out)
  }

  static {
    Object.freeze(Absence.prototype)
    makeAbsenceInternal = (mask, undeclared) => new Absence(SEAL, mask, undeclared)
    isAbsenceInternal = (u): u is Absence =>
      typeof u === 'object' && u !== null && #absenceBrand in u
  }
}
```

- Zero `Set`, zero Effect imports, primitive-only frozen fields (no nested mutable aliases possible).
- Public barrel exports `export type { Absence }` only; `isAbsenceInternal` enforces runtime authenticity at trusting boundaries; internal creation is restricted to `absenceShape.ts`, verified decoders (`bundleDecode.ts`, `Artifact.decodeLoadable`), and module-private `believedAbsence` in `interpreterLoad.ts`.

### 2.3 Controlled bound writes: `WriteEquation`, sealed `WritePlan`, sealed `BoundWrite` (R2-H3, R3-H3, R3-M1)

The sealed executable write product is named **`BoundWrite`** (shared verbatim with Item 76 in §4.4, replacing Round 3's `CompiledWrite`).

```ts
// transitionShape.ts / transitionWrite.ts
/** Public, inspectable write equation: carries ZERO derived execution metadata. */
export interface WriteEquation<State, Input, V = unknown, Supplied = NoSupplied> {
  readonly _tag: 'WriteEquation'
  readonly target: ReadonlyArray<string>
  readonly value: ExprType<TransitionEnv<State, Input, Supplied>, V>
}

export type WriteImpossibility = {
  readonly _tag: 'UnwritableVariant'
  readonly detail: string
}

export type WritePlanKind =
  | { readonly _tag: 'Store' }
  | { readonly _tag: 'Hold'; readonly plan: HoldPlan }
  | { readonly _tag: 'Impossible'; readonly reason: WriteImpossibility }

export class WritePlan {
  readonly #writePlanBrand = true
  readonly kind: WritePlanKind
  private constructor(seal: symbol, kind: WritePlanKind) {
    if (seal !== SEAL) throw new InvalidDefinitionError('WritePlan: unauthorized direct construction')
    // Deep-freeze `kind` (and any nested `HoldPlan` / `WriteImpossibility`) before publishing
    this.kind = freezeWritePlanKind(kind)
    Object.freeze(this)
  }
  static { Object.freeze(WritePlan.prototype) }
}

/**
 * Sealed executable write binding snapshotted equation, frozen variant checks, and storage plan together.
 * Exposes canonical frozen own data properties (`equation`, `variant`, `plan`) — zero overridable prototype getters
 * (all readers consume `write.equation.target` and `write.equation.value` directly; R5-M1).
 */
export class BoundWrite<State, Input, V = unknown, Supplied = NoSupplied> {
  readonly #boundWriteBrand = true
  readonly _tag = 'BoundWrite' as const
  readonly equation: WriteEquation<State, Input, V, Supplied>
  readonly variant: Result.Result<VariantWrite, string>
  readonly plan: WritePlan
  private constructor(
    seal: symbol,
    equation: WriteEquation<State, Input, V, Supplied>,
    variant: Result.Result<VariantWrite, string>,
    plan: WritePlan,
  ) {
    if (seal !== SEAL) throw new InvalidDefinitionError('BoundWrite: unauthorized direct construction')
    if (!isWritePlan(plan)) throw new InvalidDefinitionError('BoundWrite: invalid WritePlan')
    // Defensive deep snapshot & freeze (R3-M1, R5-M1): caller aliases cannot mutate target, value, or variant
    this.equation = Object.freeze({
      _tag: 'WriteEquation' as const,
      target: Object.freeze([...equation.target]),
      value: snapshotExpr(equation.value),
    })
    this.variant = freezeVariantResult(variant)
    this.plan = plan
    Object.freeze(this)
  }
  static { Object.freeze(BoundWrite.prototype) }
}
```

- **Unambiguous impossibility timing (reconciled with Item 76; R3-H3):**
  1. *Statically invalid write definitions* (`writeTargetsProblem` duplicate/overlapping targets, raw `ReadonlySet`/`HashSet` destination, lifting through an `Option`): **thrown at definition time** (`Transition.make` / `assemble` / `lift`), never producing a `BoundWrite`.
  2. *Build/profile-unsupported writes* (e.g., a set or nested keyed write in a lowering profile that cannot emit it): **refused at build / `Compile` / `encodeLoadable` time** (`LowerUnsupportedError` / `BundleRefusedError`), NEVER converted into an executable `WritePlan.Impossible`.
  3. *Unavailable in the currently held runtime variant* (`variant: Result.succeed(VariantWrite)` with `WritePlan` = `Store` | `Hold`): refuses at runtime at `WriteOrder[0] = 'Variant'` with `Why.Unwritable`.
  4. *Impossible across every variant due to untagged/conflicting union structure* (`variant: Result.fail(detail)` and `WritePlan` = `Impossible({ _tag: 'UnwritableVariant', detail })`): **scheduled and refuses at `WriteOrder[0] = 'Variant'`** with `Why.Unwritable({ target, detail })` — matching `writeStepChecks.ts:31` and Item 76 (§§2.1 & 2.5). **Zero `Impossible` refusals occur at `Hold`.**
- **Rebinding always discards old derived metadata:** every transform in `transitionAlgebra.ts` extracts `write.equation` and calls `bindWrite(equation, destinationAst)` freshly.

### 2.4 Writer inventory after Row 296 (R2-H5)

Row 296 decision D removes destination storage construction from all expression constructors (`Rec.make`, `Rec.with`, `Arr.append`, `Arr.with`, patch folds, partial rows, compiled record/list builders) and deletes `FieldHoldKey` / `HoldPlanDescriptor`. Only destination writes and explicit storage boundaries consume `WritePlan` and `Absence`:

| Destination writer / reader | Today | Post-Row-296 + Item 75 |
| --- | --- | --- |
| `transitionAlgebra.ts` (`bindWrite`) | optional `holds`/`optionHold` | returns sealed `BoundWrite` with required sealed `WritePlan` + snapshotted `WriteEquation`; `holds`/`optionHold` deleted |
| `transitionStep.ts`, `writeHoldRun.ts`, `passes/held.ts` | reads `write.holds ?? write.optionHold` | matches `write.plan.kind` (`Store` / `Hold` / `Impossible`, with `Impossible` settled at `Variant`) |
| `loweredHold.ts`, `loweredRows.ts` | own copy `absenceHeld` (`#887`) + separate direct `Option` branch | interprets `absenceTable.nullStores` for both `Absence` and direct `Option` null handling; preserves `Plan` vs `UnkeyedPlan` split |
| `Path.set` (explicit storage write API) | `writePlanOf` + `heldAbsence` | consumes `WritePlan` + `nullStores` |
| `machineEachFold.ts`, `transitionOpaque.ts` | reads `write.holds ?? write.optionHold` | consumes `write.plan` (destination writes only; expression-level `fieldHoldsOf` for `Rec.make` deleted by Row 296) |
| Bundle / Loadable (`bundleDecode.ts`, `interpreterLoad.ts`) | `PortableAbsence` hydrated into `WriteHolds` | derives `Absence` from receiver Schema and compares; `interpreterLoad` uses private `believedAbsence` |
| `sqlStatements.ts` | `absenceOf(each).nullWrite` | reads `nullStorageDisposition` + `nullStores(…, 'fresh')`; declines unlowerable `'declared'` / `'deferred'` checks by name |
| `abstract/fits.ts`, `abstract/stepCheck.ts`, `prove/fits.ts`, `prove/transition.ts` | `nullWrite === 'fits'` | reads `nullStorageDisposition` + `nullStores`; `'refused'` refutes; `'declared'`/`'deferred'` discharge field + enclosing obligations (else `Unknown`) |
| `Rec.make`, `Rec.with`, `Arr.append`, `Arr.with`, `writeHoldsCodec.ts` (`FieldHoldKey` / `HoldPlanDescriptor`) | built storage forms on operands | **Removed from writer inventory** (deleted by Row 296 D) |
| `absenceOf` (`@doeixd/metakit/build`) | exposes `nullWrite`, `absentWrite` | exposes `absence: Absence`, `inner`, `present`, `Option` shape facts, `mayBeAbsent` |

## 3. (c) Complete controlled paths, sealed binders, and runtime ownership

### 3.1 Sealed `Binder`, sealed `PathRead`, and sealed `PathNode` (R2-H2, R3-M3)

`Binder` in `nodeTree.ts:22–27` is currently structural (`{ readonly slot: symbol }`), allowing `{ slot: Symbol() }` to forge a bound element witness (R3-M3). Round 4 seals `Binder` alongside `PathRead` and `PathNode`, and binds the element's Schema AST (`elementAst`) directly on `Binder`:

```ts
// nodeTree.ts / pathRead.ts (Effect AST layer; deep ReadPlan imported from Row 296's heldRead.ts)
const SEAL: unique symbol = Symbol('metakit/pathRead/seal') // module-private, never exported, never stored on `this`

export class Binder {
  readonly #binderBrand = true
  readonly slot: symbol
  readonly elementAst: Option.Option<SchemaAST.AST>
  private constructor(seal: symbol, slot: symbol, elementAst: Option.Option<SchemaAST.AST>) {
    if (seal !== SEAL) throw new InvalidDefinitionError('Binder: unauthorized direct construction')
    this.slot = slot
    this.elementAst = elementAst
    Object.freeze(this)
  }
  static is(u: unknown): u is Binder {
    return typeof u === 'object' && u !== null && #binderBrand in u
  }
  static { Object.freeze(Binder.prototype) }
}

export type ReadPlanFingerprint = string & { readonly __readPlanFingerprint: unique symbol }

export interface DeepReadPlan {
  readonly fingerprint: ReadPlanFingerprint
  readonly shallowForms: ReadonlyArray<HeldRead>
  readonly isIdentity: boolean
  readonly read: (env: unknown) => Result.Result<unknown, Refusal>
}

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
  readonly segments: ReadonlyArray<string>       // defensively copied & frozen
  readonly plan: DeepReadPlan
  readonly ast: Option.Option<SchemaAST.AST>
  readonly bound: Option.Option<Binder>
  readonly root: Option.Option<PathRoot>         // defensively copied & frozen (`at` frozen)
  readonly storage: Option.Option<StorageOrigin>
  private constructor(seal: symbol, /* ... */) {
    if (seal !== SEAL) throw new InvalidDefinitionError('PathRead: unauthorized direct construction')
    /* snapshot & freeze */
    Object.freeze(this)
  }
  static { Object.freeze(PathRead.prototype) }
}

/** Sealed path node: exposes canonical frozen own data (`read`, `label`) with zero overridable prototype getters (R5-M1). */
export class PathNode {
  readonly #pathNodeBrand = true
  readonly _tag = 'Path' as const
  readonly read: PathRead
  readonly label: string | undefined
  private constructor(seal: symbol, read: PathRead, label: string | undefined) {
    if (seal !== SEAL) throw new InvalidDefinitionError('PathNode: unauthorized direct construction')
    if (!isPathRead(read)) throw new InvalidDefinitionError('PathNode: invalid PathRead')
    this.read = read
    this.label = label
    Object.freeze(this)
  }
  static { Object.freeze(PathNode.prototype) }
}
```

- **Typed storage & bound-element construction (R3-M3):**
  - `PathRead.forBoundElement(binder: Binder, segments)`: verifies `Binder.is(binder)` at runtime; when `Option.isSome(binder.elementAst)`, derives the deep `DeepReadPlan` from `binder.elementAst` at `segments` (never silently dropping a known row Schema to bare `'storage'`!); falls back to storage read only when `Option.isNone(binder.elementAst)`. Every enclosing `Transition.make` / `closed()` / `Rows` constructor validates scope (`Node.unbound(node)` and binder-to-source matching), rejecting wrong-scope binders and authentic binders paired with unrelated sources.
  - `PathRead.forEnvironmentRoot(token: EnvSliceToken, root, segments)`, `PathRead.forOpaqueEnv(token: OpaqueEnvToken, segments)`, and `PathRead.forLoaded(token: LoadedPathToken, segments, carriedPlan)` require module-private capability tokens (verifying `#tokenBrand in token` at runtime).

### 3.2 Makers, downstream `packages/entity`, and Row 296 fingerprint compatibility (R2-H5, R3-L2)

| Maker | Where | Purpose |
| --- | --- | --- |
| `PathRead.walk(schemaPath)` | `pathSchema.ts` | Derives deep `DeepReadPlan`, `ast`, and frozen `root` from a Schema walk (`Path.from(schema)`). |
| `PathRead.ending(segments, ast)` | `pathSchema.ts` | Derives deep `DeepReadPlan` for terminal `ast` with storage above (`Path.make(segments, ast)`). |
| `PathRead.insertPrefix`, `join`, `reroot`, `narrow`, `stripRoot`, `withLabel` | `pathRead.ts` | Rewrites an authentic `PathNode` (`isPathNode` verified) while recomputing/preserving `DeepReadPlan`, `bound`, and `root`. |
| `PathRead.derive(encoded, receiver)` | decoders (`artifactClaims.ts`, `bundleDecode.ts`) | Derives `DeepReadPlan` from `receiver` Schema; preserves compatibility where equivalent forms at an `exact` position derive the same identity fingerprint, and verifies `ReadPlanFingerprint` wherever deep reads can differ. |
| `Path.fromSchema(segments, schema)` & `Path.prefix(path, prefix)` (**published**, `@doeixd/metakit/build`) | `path.ts` | Published controlled makers for downstream builders such as `packages/entity/src/writeTransition.ts`, eliminating raw `Node.Path` calls. |

`Node.Path` is removed as a constructor from `/node`; `export type { PathNode }` stays readable. `historyReplay.ts` (`snapshotNode`) rebuilds via `PathRead`'s controlled rebuilder.

**Shared deep plan identity & Row 296 compatibility law (R3-L2):**
- `Node.key`, `readsAlike` (`ops/kind.ts`), residualize, Abstract/Z3 reflexivity checks (`#896` candidates: `abstract/opsDecide.ts`, `abstract/opsRows.ts`, `abstract/lists.ts`, `prove/text.ts`), definition hashing, and `artifactClaims.ts` all share `PathRead.plan.fingerprint`.
- **One-way compatibility law (matching `EQUALITY:167`, correcting Round 3's `iff`):** *equal serialized read descriptions MUST derive equal `ReadPlanFingerprint`s; wherever serialized forms alone cannot distinguish differing deep reads (e.g., whole-record `{ opt: Option(Int) }` vs `{ opt: Int }`), `ReadPlanFingerprint` joins the definition hash and `artifactClaims.ts` verification.* The converse is not required: distinct accepted serialized forms (such as equivalent forms at an `exact` position) may legitimately map to the same identity fingerprint.

### 3.3 `Path<Env, A, Mode>` logical vs storage type distinction and `Path.getResult` (R2-M6, R3-M4)

To separate Schema-directed logical reads from raw storage reads statically as well as at runtime (`EQUALITY:49–51,136`):

```ts
// path.ts
export type PathMode = 'logical' | 'storage'

export interface Path<Env, A, Mode extends PathMode = 'logical'>
  extends Expr<Env, Mode extends 'logical' ? LogicalOf<A> : A> {
  readonly [PathTypeId]: {
    readonly env: (env: Env) => void
    readonly out: () => A
    readonly mode: () => Mode
  }
  readonly node: PathNode
  readonly segments: ReadonlyArray<string>
  readonly ast: Option.Option<SchemaAST.AST>
}

/** Refusal-aware deep logical read: accepts ONLY Schema-directed `'logical'` paths. */
export const getResult: <Env, A>(
  path: Path<Env, A, 'logical'>,
  env: Env,
) => Result.Result<Option.Option<LogicalOf<A>>, Node.Refusal>

/** Raw storage read (Row 296 storage API): returns stored `A` (e.g. `Option.Option<number>`), never converts by Schema. */
export const getStorage: <Env, A, M extends PathMode>(
  path: Path<Env, A, M>,
  env: Env,
) => Option.Option<A>

/**
 * Mode-preserving read:
 * - `'logical'` path → delegates to `getResult`, returning `Option<LogicalOf<A>>` (throws `PathReadRefused` outside admitted domain).
 * - `'storage'` path → delegates to `getStorage`, returning raw `Option<A>`.
 * - Erased `Path<Env, A, PathMode>` → returns `Option<LogicalOf<A> | A>` honestly.
 */
export const get: <Env, A, M extends PathMode>(
  path: Path<Env, A, M>,
  env: Env,
) => Option.Option<M extends 'logical' ? LogicalOf<A> : A>
```

- `Path.from(schema)` and `Path.fromSchema(segments, schema)` return `Path<Env, A, 'logical'>`.
- `Path.of(segments)` and Schema-free `Path.make(segments)` return `Path<Env, A, 'storage'>`.
- Verified with `tsrs`: `getResult(storageOptPath, env)` is a compile error; `get(logicalOptPath, env)` infers `Option<number | null>`; `get(storageOptPath, env)` infers `Option<Option<number>>`; `get(erasedOptPath, env)` infers `Option<number | null | Option<number>>`.

### 3.4 Runtime construction authority, immutable prototypes, product ownership, and hostile-JS boundaries (R3-M1, R4-H2, R5-M1)

TypeScript erases `private constructor()`, and any JavaScript caller holding a class instance `x` can recover its constructor via `Object.getPrototypeOf(x).constructor` and invoke `new (x.constructor)(...)` — which initializes genuine `#brand` private slots and defeats `#brand in u` alone (R4-H2). Freezing an instance also leaves its prototype mutable, so a caller holding a legitimate instance can run `Object.defineProperty(Object.getPrototypeOf(x), ...)` to replace prototype getters or methods and cause readers to disagree on a frozen authentic instance (R5-M1). Likewise, generic spreads (`<W extends { plan: WritePlan }>(w: W, plan: WritePlan) => ({ ...w, plan })`), `Object.assign`, `structuredClone`, `Object.create(proto)`, and mutable nested aliases can bypass static brands and shallow freezes.

**Unforgeable runtime construction authority & frozen-prototype boundary (`SEAL` + `Object.freeze(Cls.prototype)`, verified in Node JS):**
1. Every sealed class module defines a **module-private, non-exported `const SEAL: unique symbol = Symbol('metakit/<module>/seal')`** (never stored on `this`, never registered via `Symbol.for`, never exported).
2. Every sealed constructor takes `seal: symbol` as its first parameter and checks `if (seal !== SEAL) throw new InvalidDefinitionError(...)` **synchronously before writing any field**, followed by checking structural invariants directly inside the constructor (e.g., `RootAdmission` enforces `isOwnedObligation(obligation) && obligation.at.length === 0`; `BoundWrite` enforces `isWritePlan(plan)`).
3. Consequently, `#brand in u` at runtime **genuinely proves authorized construction**: no caller outside the owning module can obtain `SEAL`, so `new (x.constructor)(...)` throws `InvalidDefinitionError`, while `Object.create(proto)` / spread / `Object.assign` / `structuredClone` lack `#brand` and fail `#brand in u`.
4. **Frozen prototypes & canonical own data properties (R5-M1):** Every sealed class executes `static { Object.freeze(Cls.prototype) }` at module load before any instance is constructed or published — making `Object.defineProperty(Object.getPrototypeOf(instance), ...)` throw `TypeError` on every behavior-bearing prototype (`Absence.prototype.has`/`toForms`/`isEmpty`, `BoundWrite.prototype`, etc.). In addition, overridable prototype getters are removed from `BoundWrite` and `PathNode`: every reader consumes the canonical deeply frozen own data properties (`write.equation.target`, `write.equation.value`, `node.read.segments`, `node.read.plan`, etc.) directly, eliminating getter-vs-field divergence across readers.
5. All nested inputs (including `WritePlan.kind`, `BoundWrite.variant`, `equation.target`, `equation.value`, `segments`, `root.at`, owner/write/emit arrays) are defensively copied and frozen inside the constructor; public barrels export `export type { … }` only (never runtime class constructors).

| Product | Authorized maker(s) (`SEAL` owner) | Invariants & nested data enforced/frozen in constructor (+ `Object.freeze(Cls.prototype)`) | Runtime authenticity predicate | Trusting boundary refusal on forged/invalid product |
| --- | --- | --- | --- | --- |
| `Absence` | `absenceTable.ts` (`makeAbsenceInternal` used by `absenceShape.ts`, decoders, `interpreterLoad.ts`) | `seal === SEAL`; primitive `mask` + `undeclared` frozen; `Absence.prototype` frozen | `isAbsence` (`#absenceBrand in`) | Throws `InvalidDefinitionError` in `nullStores` / `bindWrite` |
| `Binder` | `nodeTree.ts` (`Node.binder`) | `seal === SEAL`; `slot` + `elementAst` frozen; `Binder.prototype` frozen | `Binder.is` (`#binderBrand in`) | Throws `InvalidDefinitionError` in `PathRead.forBoundElement` & `Rows` |
| `PathRead` / `PathNode` | `pathRead.ts` makers (`walk`, `ending`, `forBoundElement`, token makers, rewriters) | `seal === SEAL`; `isPathRead(read)`; `segments`, `root.at`, `root`, `DeepReadPlan` frozen; zero prototype getters; prototypes frozen | `isPathRead` / `isPathNode` (`#pathNodeBrand in`) | Throws `InvalidDefinitionError` in `evalNode`, `Path.getResult`, `Transition.make`/`lift`, `Graph.resume` |
| `WritePlan` / `BoundWrite` | `transitionAlgebra.ts` (`bindWrite`, `bindLoadedWrite`) | `seal === SEAL`; `isWritePlan(plan)`; `kind`, `variant`, `equation`, `equation.target`, `equation.value` (`snapshotExpr`) deeply frozen; zero prototype getters; prototypes frozen | `isWritePlan` / `isBoundWrite` (`#boundWriteBrand in`) | Throws `InvalidDefinitionError` in `step`, `Compile`, `encodeLoadable`, `planStep` |
| `OwnedObligation`, `RootAdmission`, `TransitionObligations`, `PartialObligations` | `transitionAlgebra.ts` internal factories only | `seal === SEAL`; `RootAdmission` enforces `isOwnedObligation(o) && o.at.length === 0`; `at`, `additionalOwners`, `shiftedOwners`, Schemas frozen; prototypes frozen | `isOwnedObligation`, `isRootAdmission`, `isObligations`, `isPartialObligations` | Throws `InvalidDefinitionError` at placement (`withStateSchema`, `lift`, `placeEach`, `Machine.make`) |
| `ExecutableTransition`, `TransitionPart`, `ProjectedTransition` | `transitionAlgebra.ts` & `Interpreter.load` (via `transitionAlgebra.ts`) | `seal === SEAL`; validates obligations & writes; `writes`, `emits`, `emit.fields`, `paths` frozen; prototypes frozen | `isExecutableTransition`, `isTransitionPart`, `isProjectedTransition` | Throws `InvalidDefinitionError` at every door (`step`, `dispatch`, `Compile`, `Machine.make`, `History`, `Graph`, `planStep`) |
| `Recording<M>` | `historyRecord.ts` (`History.recording`, `History.record`, controlled `resumeRecording` for `journalOps.ts`) | `seal === SEAL`; `entries`, admitted `start` & `state` frozen; `Recording.prototype` frozen | `isRecording` (`#recordingBrand in`) | Throws `InvalidDefinitionError` in `History.record` / `History.finish` |

Negative type tests for spreads supply **all** required public properties (including valid typed `Expr` guards, never boolean `false`) so each test isolates `#brand` (Codex §4.2). Hostile-JS runtime tests explicitly exercise `new (instance.constructor)(...)` constructor recovery, prototype-descriptor replacement (`Object.defineProperty(Object.getPrototypeOf(instance), ...)` throwing `TypeError`), `Object.create(Object.getPrototypeOf(instance))`, generic spread, `Object.assign`, `structuredClone`, and post-binding alias mutation on every sealed product.

## 4. (d) Effect-free tables, discriminated provenance, payload policies, and Item 76 reconciliation

Each finite map lives in an Effect-free leaf (§4.5). **No copy is removed before an independent oracle (Row 294 / Item 78 (a)–(b)) covers it.**

### 4.1 Absence storage table (`absenceTable.ts`, Effect-free; R2-H1, R2-M3)

`absenceTable.ts` absorbs `absenceKinds` and `absentWrites` from `absenceShape.ts` (re-exported there; no second list) and imports **zero** Effect runtime modules:

| `Absence` descriptor | `null` over matching held form | Fresh / over present value: rank & `Stored` | `nullStorageDisposition` | `shownAsForm` (plain) |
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

Effect-side `absence.ts` wraps `shownAsForm` as `shownAs = (a: Absence): Option.Option<AbsenceForm> => Option.fromUndefinedOr(shownAsForm(a))`. Both `absenceWrite.ts` and `loweredHold.ts` (including direct `Option` branches and `Some(null)` where admitted, `absenceWrite.ts:91`, `loweredHold.ts:206–218`) classify `previous` into `Held` (`'missing'`, `'undefined'`, `'null'`, `'none'` including nullable `Some(null)`, `'value'`, `'fresh'`) and return `previous` unchanged on `'keep'`.

### 4.2 Step stages and exact derived membership (`writeStepOrder.ts`; R2-L2)

```ts
// writeStepOrder.ts (Effect-free)
type PrefixBefore<T extends ReadonlyArray<string>, Stop extends string> =
  T extends readonly [infer H extends string, ...infer Rest extends ReadonlyArray<string>]
    ? H extends Stop ? readonly [] : readonly [H, ...PrefixBefore<Rest, Stop>]
    : readonly []

type FilterTuple<T extends ReadonlyArray<string>, Allowed extends string> =
  T extends readonly [infer H extends string, ...infer Rest extends ReadonlyArray<string>]
    ? H extends Allowed ? readonly [H, ...FilterTuple<Rest, Allowed>] : FilterTuple<Rest, Allowed>
    : readonly []

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
type Assert<T extends true> = T

export type BeforeStateStages = FilterTuple<PrefixBefore<typeof StepOrder, 'State'>, CheckingStage>
export const BeforeState = ['Input', 'Supplied'] as const
export type BeforeStateExact = Assert<Same<typeof BeforeState, BeforeStateStages>>
```

Omitting `'Supplied'`, reordering, or adding a stage at/after `'State'` fails compilation (`tsrs`-verified). `historyWire.ts`'s `StepOneStages` becomes `BeforeState`. Execution-algorithm copies (`#906`) remain owned by Item 76.

### 4.3 Discriminated refusal provenance and exact payload field policies (R2-M4, R3-M2, R3-L3)

**1. Discriminated `OccurrenceSite` union (eliminating invalid stage/field combinations; R3-L3 + R3-H3):**

Item 75 owns `RefusalOccurrence` independently of Item 76's step-0 probe; the reference step (`transitionStep.ts`) produces it first (allocating nothing on successful steps), and Item 76 consumes it verbatim (§4.4):

```ts
// refusalOccurrence.ts (Effect-free plain data; zero Effect imports)
export type WriteStep = (typeof WriteOrder)[number] // 'Variant' | 'InsideOption' | 'MissingParent' | 'Hold' | 'Mutate'

export type OccurrenceSite =
  | { readonly stage: 'Input' }
  | { readonly stage: 'Supplied' }
  | { readonly stage: 'State'; readonly ownerIndex: number }
  | { readonly stage: 'Guard' }
  | { readonly stage: 'WriteValues'; readonly writeIndex: number }
  | { readonly stage: 'EmitValues'; readonly emitIndex: number; readonly part: 'when' }
  | { readonly stage: 'EmitValues'; readonly emitIndex: number; readonly part: 'field'; readonly fieldIndex: number }
  | { readonly stage: 'Writes'; readonly writeIndex: number; readonly writeStep: WriteStep }
  | { readonly stage: 'Written'; readonly ownerIndex: number }

export interface RefusalOccurrence {
  readonly reason: WhyTag
  readonly site: OccurrenceSite
  readonly at: ReadonlyArray<PlainSegment>
  readonly origin: PlainOrigin | undefined
  readonly nestedProvenance: RefusalOccurrence | undefined
  readonly detail: OccurrenceDetail
}
```

**Required-field discrimination vs exact-object enforcement (R4-M2):** In TypeScript, the discriminated `OccurrenceSite` union enforces **required-field discrimination** (direct object literals omitting `ownerIndex` on `Written` or `fieldIndex` on `EmitValues { part: 'field' }`, or adding excess properties directly on a literal like `{ stage: 'Guard', writeStep: 'Variant' }`, fail to compile). It does **not** enforce exact objects across aliased variables (an aliased variable carrying extra fields can structurally assign into a union member). Therefore, runtime construction of `OccurrenceSite` flows through closed factory helpers in `refusalOccurrence.ts` (`Site.Input()`, `Site.Supplied()`, `Site.State(ownerIndex)`, `Site.Guard()`, `Site.WriteValues(writeIndex)`, `Site.EmitWhen(emitIndex)`, `Site.EmitField(emitIndex, fieldIndex)`, `Site.Writes(writeIndex, writeStep)`, `Site.Written(ownerIndex)`) that freeze exact object shapes, and unit tests assert exact `Object.keys(occurrence.site)`.

**2. Parameterized payload shapes + normalized `PayloadKeysOf` + mapped `VerifyAllPolicies` (R3-M2, R4-M2):**

Because `keyof Readonly<Record<PropertyKey, never>>` is `PropertyKey` rather than `never`, `PayloadKeysOf<T>` normalizes `ExactEmpty` to `never` keys; and `VerifyAllPolicies` enforces a complete `{ kept, transformed, discarded, redacted }` partition across **every variant** of **every** target projection (`historyWire.ts`, `loweredBase.ts`, `hostBatch.ts`) via one mapped check per projection module (plus a census requiring every projection module to export its `VerifyAllPolicies` assertion):

```ts
// refusalShape.ts (Effect-free)
export type ExactEmpty = Readonly<Record<PropertyKey, never>>
/** Normalized payload keys: `never` for `ExactEmpty`, else `keyof T & string`. */
export type PayloadKeysOf<T> = [T] extends [ExactEmpty] ? never : keyof T & string

type Disjoint<A, B> = [A & B] extends [never] ? true : false
type AllTrue<T extends Record<string, boolean>> = [T[keyof T]] extends [true] ? true : false

export interface VariantPolicy<Keys extends string> {
  readonly kept: Keys
  readonly transformed: Keys
  readonly discarded: Keys
  readonly redacted: Keys
}

export type IsValidVariantPolicy<Src, P extends VariantPolicy<string>> = [
  Same<PayloadKeysOf<Src>, P['kept'] | P['transformed'] | P['discarded'] | P['redacted']>,
  Disjoint<P['kept'], P['transformed'] | P['discarded'] | P['redacted']>,
  Disjoint<P['transformed'], P['discarded'] | P['redacted']>,
  Disjoint<P['discarded'], P['redacted']>,
] extends [true, true, true, true]
  ? true
  : false

/** Enforces exhaustive per-variant field policies across ALL non-excluded variants of a projection. */
export type VerifyAllPolicies<
  FromMap extends object,
  ExcludeTags extends keyof FromMap,
  PolicyMap extends { readonly [K in Exclude<keyof FromMap, ExcludeTags>]: VariantPolicy<string> },
> = AllTrue<{
  readonly [K in Exclude<keyof FromMap, ExcludeTags>]: IsValidVariantPolicy<FromMap[K], PolicyMap[K]>
}>
```

- Adding any field (e.g., `diagnosticCode: string`) to ANY variant in `RefWhyRep` immediately fails `Assert<VerifyAllPolicies<RefWhyRep, UnrecordableTag, WirePolicyMap>>`, `LoweredPolicyMap`, and `HostBatchPolicyMap` at compile time (`tsrs`-verified), while empty variants (`Input`, `Supplied`, `Wire.UnknownMessage`) cleanly normalize `PayloadKeysOf<ExactEmpty>` to `never`. Every projection module (`historyWire.ts`, `loweredBase.ts`, `hostBatch.ts`) exports its mapped `VerifyAllPolicies` assertion, enforced by a `pnpm rules` projection-policy census (§6.3) so no projection can omit policy coverage.
- Paired with runtime `onExcessProperty: 'error'` and serialized-output tests verifying zero discarded/prose keys survive on the wire.

**3. Per-representation projection and field-policy table:**

| Target projection | Representation | Field policy (Kept / Transformed / Discarded / Redacted) |
| --- | --- | --- |
| Reference public `Refused` | `RefWhyRep` (`Data.TaggedEnum`) | Keeps `why` tag, `at`, `origin`, `stage`, `refusal`, `target`, `detail`, `answer`, `tag`; discards `site` indices and `nestedProvenance` wrapper |
| Lowered refusal (`loweredBase.ts`) | `LoweredWhyRep`, excludes `Unobservable` | Plain `Segment`/`Origin` and `LoweredRefusal` (with optional `cause?: LoweredWhy` for nested `Machine.each`); zero Effect imports |
| Host agreement (`hostBatch.ts`) | `Answer.Refused` from `RefusalOccurrence` | Keeps true `site.stage` (fixing `hostBatch.ts:339–343` forcing `Invalid` → `Written`), `origin`, `place`, `reason`, `detail` |
| History wire (`historyWire.ts`) | `WireWhyRep`, excludes `Unobservable`; `BeforeState` → `RejectedWhyWire` | `Unwritable`: kept `target`, discarded `detail`; `Evaluation`/`GuardRefused`: transformed `refusal` → `{ reason, at }`; `UnknownMessage`: discarded `tag` (`ExactEmpty`); `Unreadable`: kept `stage`, redacted `at`, discarded `kind`; `State`/`Invalid`/`Unavailable`: redacted `at` & `Origin.Selection.place` at first `Schema.Redacted` ancestor |
| Abstract replay (`abstract/replay.ts`) | `AbstractCheckClaim(occurrence, ctx)` | Reads `site`, `nestedProvenance`, checked candidate, and bound Schema |
| Z3 provers (`prove/transition.ts`, `prove/migration.ts`) | `TransitionKeepsSchema`, `MigrationNeverRefuses` | `TransitionKeepsSchema`: `Invalid` at `Writes` or `Written` from admitted start; `MigrationNeverRefuses`: `Evaluation` or `Invalid` from an admitted value. Not any refusal, as this row said: a check that could not finish or could not read a value (`Unavailable`, `Unreadable`) decided nothing, so the claim is `Unknown` there and never `False`, and a guard that does not hold is outside the claim. The table is `refusalClaims.ts` (#898) |
| Temporal (`temporalBfs.ts`, `temporalDiagnose.ts`) | `TransitionKeepsSchema` | Classifies defect iff `TransitionKeepsSchema(occurrence, domainMet)` holds |

### 4.4 Authoritative shared executable contract between Item 75 and Item 76 (R3-H3, R4-H1, R4-M1)

This section is the **sole authoritative definition** of all shared executable contracts consumed verbatim by Item 76 ([metakit-step-pipeline-DESIGN.md](./metakit-step-pipeline-DESIGN.md), Round 5) and [Decision 297](./metakit/decisions/297.md) — zero parallel field inventories or renames exist in Item 76:

```ts
// Authoritative shared completion contract (owned by Item 75, refusalOccurrence.ts / transitionStep.ts)
export interface WriteNotice<S> {
  readonly writeIndex: number
  readonly target: ReadonlyArray<string>
  readonly before: S
  readonly after: S
}

export type StepCompletion<S, E> =
  | {
      readonly _tag: 'Done'
      readonly state: Checked<S>
      readonly emitted: ReadonlyArray<E>
      readonly changed: ReadonlyArray<ReadonlyArray<string>>
      readonly notices: ReadonlyArray<WriteNotice<S>>
      /** True iff Object.is(state, given) under row 291 B no-op identity. */
      readonly noop: boolean
    }
  | {
      readonly _tag: 'Refused'
      readonly why: Why
      readonly occurrence: RefusalOccurrence
    }
```

| Shared concept | Authoritative contract (Item 75 — consumed verbatim by Item 76 Round 5) |
| --- | --- |
| **1. Loaded & executable root admission** | Actual root owner at `at: []` required (`RootAdmission` on `TransitionObligations`, distinct from intermediate `PartialObligations` on `TransitionPart`). `Interpreter.load`, `Artifact.encodeLoadable`, and Item 76's `planLoadable` all require `keeps.some(o => o.at.length === 0)`, failing `MissingAdmission` on empty OR child-only `keeps`. |
| **2. Absence storage vs proof** | `nullVerdict` / `'fits'` deleted everywhere; `absenceTable.ts` exports `nullStores(absence, held)` and `nullStorageDisposition(absence): 'declared' \| 'deferred' \| 'refused'`. Symbolic/proof algebras in Item 76 discharge residual field + enclosing Schema obligations on every reachable candidate or answer `Unknown` (never inferring `True` from `'declared'`). |
| **3. Impossibility timing (settled once)** | Build/profile-unsupported writes fail at build/`Compile`/`encodeLoadable` (`LowerUnsupportedError` / `BundleRefusedError`) — **never** emitted as an executable `WritePlan.Impossible`. The **only** executable `WritePlan.Impossible` is `UnwritableVariant`, and **every** executable `Impossible` is scheduled and refuses at **`WriteOrder[0] = 'Variant'`** (`Why.Unwritable`, matching `writeStepChecks.ts:31`); **zero `Impossible` refusals occur at `Hold`**. |
| **4. Bound write & scheduling wrapper** | Item 75 exports sealed `BoundWrite<State, Input, V, Supplied>` (`equation`, `variant`, `plan` — all canonical frozen own data properties with zero overridable prototype getters; every reader consumes `write.equation.target` and `write.equation.value` directly). Item 76's sealed scheduling wrapper is named **`BoundWriteStep`**, wrapping `readonly write: BoundWrite<unknown, unknown, unknown, unknown>` with plan-scheduling metadata (`writeIndex`, `slot: WriteSlotRef`, `options`, `parents`, `canDelete`, `keyedFamily`). |
| **5. Completion & nested provenance** | Item 75 owns `StepCompletion<S, E>` (above), `WriteNotice<S>`, `RefusalOccurrence`, `OccurrenceSite`, and `nestedProvenance: RefusalOccurrence \| undefined`. Item 76 produces and consumes these exact types with zero renaming (`no exprSite`, `no nested`, `no optional fieldIndex`). |
| **6. Runtime construction authority** | Both Item 75's sealed products and Item 76's sealed plan/slot classes (`StepPlan`, `BoundWriteStep`, `EmitScopePlan`, `EmitFieldBinding`, `WriteSlotRef`, `EmitFieldSlotRef`) enforce a module-private `SEAL` token inside their constructors (blocking `new (instance.constructor)(...)` forgery) AND `Object.freeze(Cls.prototype)` at module load (blocking prototype-descriptor replacement), plus Item 76's per-class lexical `planIdOf*` closures checking `(planId, writeIndex)` and `(planId, emitIndex, fieldIndex)` against cross-plan and same-emit slot substitution. |

### 4.5 Effect integration and tree-shaking import boundaries (R2-M3)

| Module responsibility | Leaf / owner | Permitted runtime dependencies | Explicitly forbidden |
| --- | --- | --- | --- |
| Absence storage decision | `absenceTable.ts` | Plain JS data & pure functions only | Zero Effect imports (`Option`, `Schema`, `Data`) |
| Stage order & `BeforeState` | `writeStepOrder.ts` | `platform.ts` only | Zero Effect imports |
| Refusal shape, policies & occurrence | `refusalShape.ts`, `refusalOccurrence.ts` | Type-only imports + plain data | Zero Effect runtime imports, zero reference `Refusal`/`Refused` |
| Admission mark machinery | `stateChecked.ts` | Weak collections + frozen/stable-value checks (`platform.ts`) | Zero Effect `Schema` / `Equal` / `Hash` |
| Reference Schema admission & `checkedSchema` | `transitionCheck.ts`, `transitionCodec.ts` | Effect `Schema`, `Result`, `Option`, `wholeCheck.ts`, `writtenStage.ts` | Must never be imported by `@doeixd/metakit/lowered` |
| Witness presentation (`shownAs`) | `absence.ts` / witness adapter | Effect `Option` wrapping `shownAsForm` | Must never be imported by `loweredHold.ts` |
| Lowered storage interpretation | `loweredHold.ts`, `loweredRows.ts` | `absenceTable.ts`, `loweredBase.ts`; keeps `Plan` vs `UnkeyedPlan` split | Zero Effect imports, zero keyed code in `UnkeyedPlan` pages |

## 5. Seams (rule 47)

Cells follow the exact 13 columns and four-state vocabulary (`*consumes*`, `*refuses*`, `*own copy*`, `*does not meet*`) of `packages/metakit/docs/seams.md`. These are proposed seam-map updates to land with Item 75 (not yet present in the committed seam map). Remaining independent implementations (`#906`, `#898`, `#893`) are marked honestly; zero new *own copy* cells are introduced.

### 5.1 New seam row: Admission of a start & transition obligations (Row 293 A + Row 298)

- **Kernel:** `stateChecked.ts` (mark machinery), `transitionAlgebra.ts` (`OwnedObligation`, `RootAdmission`, `TransitionObligations`, `PartialObligations`, sealed `ExecutableTransition`/`TransitionPart`/`ProjectedTransition`), `transitionCheck.ts` (`check`), `journalPersist.ts` (`admitPersistedHead`, `journalPersistedEqual`), `writtenStage.ts`.

**Agreement held by:** item 74's small-start admission slice across every definition kind (transition, machine with stricter arm, loaded, compiled, projected, intermediate part) and every whole-state consumer (including forged `Checked<S>` passed to `Graph`, 0-command `History`, `Journal.open`/`readHead`/`install`, and `Temporal`); full-field negative type tests (§6.2); `census:transition-algebra` and signature censuses (§6.3). Note on `covers ⇒ check`: `covers(schema)` implies `check` for `schema` at its root only, never for unrelated arm-local or extra carried owners unless those owners also cover the state.

| Column (`seams.md`) | Before | After |
| --- | --- | --- |
| Reference step and evaluation | `writtenStage.ts`; dual live/recorded fields (`transitionAssemble.ts`); `checkedState` (`machineStart.ts`) | *consumes* `check` (`transitionCheck.ts`), mark machinery (`stateChecked.ts`), and `transitionAlgebra.ts` (both executable & intermediate); doors typed `Checked<S>`; `Machine.update` total |
| Compiled step (`Compile.transition`, `Compile.machine`) | `loweredWritten.ts`, `loweredWrittenCheck.ts` (separate `PortableCheck` marks) | *consumes* mark machinery (`stateChecked.ts`) with separate `PortableCheck` entries (untrusted-index exclusion kept); exposes `.check`; doors typed `Checked<Held<S>>` |
| Loaded bundle (`/loadables`) | `interpreterLoad.ts` (`MissingAdmission` on empty `keeps` only); `bundleLoadable.ts` | *consumes* `RootAdmission` (`transitionAlgebra.ts`, requires `at: []`); refuses child-only `keeps` as `MissingAdmission` |
| Residualize | *does not meet*: partial state over one term | unchanged |
| Judge | *does not meet*: partial state over one predicate | unchanged |
| Abstract checker | *consumes* `covers` (`abstract/replay.ts`) | unchanged; `covers(schema) ⇒ check` qualified to that schema's root |
| Z3 prover | *consumes* `covers`, `outside` (`abstract/replay.ts`) | unchanged; same qualification on `covers ⇒ check` |
| SQLite | *does not meet*: table rows constrained by column/table `CHECK`s | unchanged |
| Postgres | *does not meet*: table rows constrained by column/table `CHECK`s | unchanged |
| Drizzle | *does not meet*: renders SQL lowering | unchanged |
| Artifact decoder | `decodeLoadable` builds `keeps` from `env.state` | *consumes* `RootAdmission` (`transitionAlgebra.ts`) from `env.state` |
| History codec | `historyCodec.ts` / `historySchema.ts` (wire codec); `historyBuild.ts` used `checkedState`; `historyRunner.ts` decoded without `check` | codec unchanged for wire format; `historyBuild.ts`, `historyRecord.ts`, `historyRunner.ts`, `historyMigrate.ts`, `historyVerify` *consume* `check` (`transitionCheck.ts`) at runtime; `historyReplay.ts` (`replay`/`cut`) explicitly returns unverified stored observation |
| Printers | *does not meet*: prints values; admits no state | unchanged |

**Non-column consumers tracked in the admission row's *Other answers* / detector:**
- `Graph.reachable`, `Graph.resume`: *consume* `check` (`transitionCheck.ts`) at entry.
- `Graph.holding`: *consumes* `TransitionAlgebra.project` (`transitionAlgebra.ts`), returning `ProjectedTransition<Full, Proj, …>` (refusing unprojectable loaded-only owners by name).
- `Journal.open`, `Journal.append` / `Journal.appendRaw` (`ExtendHead` & `ExtendAndCheckpoint`), `Journal.checkpoint`, `Journal` recovery (`readHead`), `Journal.install`, `Journal.verify` (segment-boundary + cached `snapshot.headState`), `Journal.verifyDecoded` (segment-boundary), and `Journal.migrate`: *consume* one persistence admission kernel **`admitPersistedHead`** (`normalizeRedactedMarkers` + `Machine.check`) and one equivalence predicate **`journalPersistedEqual`**; eliminates `Journal.install`'s unvalidated second reconstruction, `appendInternal`'s unvalidated `nextHead` and `{ ...baseRec }` spread, and `readHead`'s raw cast.
- `Journal.replay`, `Journal.replayAcross`, `History.replay`, `History.cut`, `History.snapshotHistory`: explicitly classified as stored-observation / cold-replay / snapshot boundaries returning unverified plain types (never `Checked<S>`).
- `Temporal.explore`, `generate`, `reach`, `Machine.reachability`: *consume* `check` (`transitionCheck.ts`).
- `Machine.make`, `Machine.compose`, `Machine.merge`, `Machine.states`, `Machine.each`, `Migration`: *consume* `check` (root-only for machines) and `transitionAlgebra.ts` (verifying authenticity of executable and intermediate parts).
- `can.ts` (`Transition.can`, `Machine.affordances`, `intent.can`): *does not meet* (partial state; answers over admitted states only).
- `Machine.applyObserved` / lowered observed replay: returns plain `S`, never `Checked<S>`.

### 5.2 Absence and the hold of a written null

**Agreement held by:** item 78 (a)–(b)'s independent hold law (covering `SomeOnly`, nullable refinement, enclosing struct filter, multi-absence union, `Unknown`/`Date`, fresh vs kept absence, `Some(null)`, direct `Option` branch) before any copy goes; item 74's absence slice; `absence-boundary.test.ts`; `test/abstract-policy-review-fixes.test.ts:225–252`.

| Column (`seams.md`) | Before | After |
| --- | --- | --- |
| Reference step and evaluation | `writePlanOf`, `heldAbsence`, `absenceOf`; expression holds deleted in Row 296 | *consumes* `nullStores` (`absenceTable.ts`) through sealed `BoundWrite`/`WritePlan`; expression constructors removed per Row 296 D |
| Compiled step | *own copy* `loweredHold.ts` (`absenceHeld`), `#887` | *consumes* `nullStores` (`absenceTable.ts`) for both `Absence` and direct `Option` branches; `#887` closed |
| Loaded bundle | `absenceOf`, `absentWrites`, `heldAbsence` | *consumes* `Absence` (`believedAbsence` private to `interpreterLoad.ts`) and `nullStores` (`absenceTable.ts`) |
| Residualize | *consumes* `evalNode` | unchanged |
| Judge | *consumes* `evalNode` | unchanged |
| Abstract checker | *consumes* `absenceOf` (`nullWrite`) + `takesExactly` | *consumes* `nullStorageDisposition`, `nullStores` (`absenceTable.ts`) AND discharges residual field + enclosing checks (never infers fit from `declared`) |
| Z3 prover | *consumes* `absenceOf` (`nullWrite`) | *consumes* `nullStorageDisposition`, `nullStores`, `shownAs` AND discharges residual field + enclosing checks (`Unknown` on unread refinements) |
| SQLite | *consumes* `absenceOf`, `holdPlanOf` (`sqlStatements.ts`) | *consumes* `nullStorageDisposition`, `nullStores(…, 'fresh')`; *refuses* unlowerable `'declared'` / `'deferred'` checks by name |
| Postgres | *consumes* `absenceOf`, `holdPlanOf` (`sqlStatements.ts`) | same as SQLite |
| Drizzle | *consumes* `lowerUpdate` (`sqlStatements.ts`) | unchanged |
| Artifact decoder | *consumes* `compileHoldPlan` | *consumes* `deriveAbsence` (`absenceShape.ts`); `HoldPlanDescriptor` deleted by Row 296 |
| History codec | *consumes* `absenceOf`, `plainOption` | unchanged |
| Printers | *does not meet* | *consumes* `Absence.toForms()` + derived `write` from `absenceTable.ts` |

### 5.3 A value's read forms and deep read-plan identity (post-Row 296)

**Agreement held by:** sealed `PathNode`/`PathRead`/`Binder` construction and runtime `#brand in` checks; Row 296's independent logical-domain oracle and one-way fingerprint compatibility law; item 74's read slice (including `Path.getResult`/`getStorage`/`get`); `#875` decoder tests; `#896` reflexivity mutation tests; scope validation.

| Column (`seams.md`) | Before (post-Row 296 baseline) | After (Item 75) |
| --- | --- | --- |
| Reference step and evaluation | deep `ReadPlan` (Row 296); structural `PathNode` & `Binder`; `Path.get` lacked refusal channel & mode type | *consumes* sealed `PathNode`/`PathRead`/`Binder` (`pathRead.ts`, `nodeTree.ts`); `Path<Env, A, Mode>` + `Path.getResult`/`getStorage`/`get`; `Node.Path` constructor removed from `/node` |
| Compiled step | *consumes* deep `ReadPlan` (Row 296) | *consumes* `PathRead.plan` (always present) |
| Loaded bundle | *consumes* deep `ReadPlan` (Row 296); bare `Node.Path` in `interpreterLoad.ts` | *consumes* `PathRead.forLoaded(loadedToken, …)` carrying decoded/trusted read plan |
| Residualize | *consumes* `readsAlike` by plan fingerprint (Row 296) | *consumes* `PathRead.plan.fingerprint` via `readsAlike` and `PathRead` rewriters |
| Judge | *consumes* `lookupPartial`, `keepsGivenOperand` | *consumes* sealed `PathNode` via `PathRead` |
| Abstract checker | bare `Node.Path`; `#896` reflexivity candidates | *consumes* `PathRead` makers (`forBoundElement` with sealed `Binder`, …) and `Node.key` covering `ReadPlanFingerprint` |
| Z3 prover | bare `Node.Path`; `#896` reflexivity candidate (`prove/text.ts`) | *consumes* `PathRead` makers and `Node.key` covering `ReadPlanFingerprint` |
| SQLite / Postgres / Drizzle | `readForms`, `joinedReadForms`, `formsInserted` / `lowerUpdate` | *consumes* `PathRead` makers (`pathRead.ts`) / unchanged |
| Artifact decoder | `artifactClaims.ts` (`formOf`, `formAt`, plan fingerprint) | *consumes* `PathRead.derive` enforcing Row 296's one-way fingerprint compatibility law |
| History codec | *does not meet* (codec); `historyReplay.ts` built paths | codec: *does not meet*; `historyReplay.ts` (*Other answers*) *consumes* `PathRead` rebuilder |
| Printers | `Node.key` ignored forms; prints segments | `Node.key` *consumes* `PathRead.plan.fingerprint`; segment printing unchanged |

**Downstream consumer:** `packages/entity/src/writeTransition.ts` *consumes* published `Path.fromSchema` and `Path.prefix` (`@doeixd/metakit/build`). `Graph.reachable`/`resume` read raw phase discriminants via `Path.getStorage` on the admitted state and protect `path.read.root` via sealed `PathNode`.

### 5.4 A step's stages and their order

**Agreement held by:** `BeforeStateExact` compile-time proof; `satisfies never` in each reader; item 78 (b)'s spec step order; item 74's step slice. Execution-algorithm copies (`#906`) remain honestly tracked as *own copy* until Item 76 lands: Reference (`machineEachFold.ts`), Compiled (`loweredStep.ts`), Loaded (`interpreterLoad.ts`), Abstract (`abstract/stepCheck.ts`, `abstract/afterWrites.ts`), Z3 (`prove/transition.ts`). All 13 columns remain accounted for; History codec moves `StepOneStages` onto `BeforeState` (`writeStepOrder.ts`); `semantics.md` §6 is printed from `StepOrder`/`WriteOrder`; Residualize, Judge, Artifact decoder, Printers *do not meet*; SQLite/Postgres *consume* `StepOrder`; Drizzle *consumes* `lowerUpdate`.

### 5.5 Refusal and its order

**Agreement held by:** `IsValidVariantPolicy` + `ProjectWhy` + `ExactEmpty` + serialized-output tests; discriminated `RefusalOccurrence` (`OccurrenceSite`) captured in reference step; claim functions (`TransitionKeepsSchema`, `MigrationNeverRefuses`, `AbstractCheckClaim`); `test/refusal-blame.test.ts`; item 78 (b)'s whole-refusal comparison. SQL's refusal ordering (`#898`) stays honestly tracked as *own copy* until Item 76.

| Column (`seams.md`) | Before | After (Item 75) |
| --- | --- | --- |
| Reference step and evaluation | `applying`, `Why` (`transitionStep.ts`) | *consumes* `WhyFieldsFor<RefWhyRep>` (`refusalShape.ts`) and produces discriminated `RefusalOccurrence` (`refusalOccurrence.ts`) |
| Compiled step | *own copy* `loweredBase.ts` (`#898`) | *consumes* `WhyFieldsFor<LoweredWhyRep>` (`refusalShape.ts`, zero Effect imports); `#898` closed for lowered |
| Loaded bundle | *consumes* `Why` in `hostBatch.ts` (forced `Invalid` → `Written`) | *consumes* `RefusalOccurrence` projection preserving true `site.stage`/origin/place |
| Residualize / Judge | *consume* `nullBesideUnrefused` (`ops/laws.ts`) | unchanged |
| Abstract checker | *own copy* `abstract/replay.ts` (`#898`) | *consumes* `AbstractCheckClaim` over `RefusalOccurrence`; `#898` closed for Abstract |
| Z3 prover | *own copy* `prove/transition.ts`, `prove/migration.ts` (`#898`) | *consumes* `TransitionKeepsSchema`, `MigrationNeverRefuses`; `#898` closed for Z3 |
| SQLite / Postgres | *own copy* `sqlRefusal.ts` (`#898`) | *own copy* `sqlRefusal.ts` (`#898`, honestly retained until Item 76's SQL lowering) |
| Drizzle | *consumes* `lowerUpdate` | unchanged |
| Artifact decoder / Printers | *does not meet* | unchanged |
| History codec | *consumes* `Why`, `RefusalReasons`; *own copy* `historyWire.ts`, `historyBuild.ts`, `historyWitness.ts` (`#898`) | *consumes* `ProjectWhy` + `IsValidVariantPolicy` + `ExactEmpty` (`refusalShape.ts`); `#898` closed for History |

Non-column consumers: `temporalBfs.ts` and `temporalDiagnose.ts` *consume* `TransitionKeepsSchema`; `Machine.update` remains total on every refusal.

## 6. What it breaks, verification, adversarial checks, size, and order

### 6.1 Published breaks

- **Doors and whole-state consumers (§1.6):** executable doors take and return `Checked<…>`; `Graph.reachable` returns `Result<Reach<A>, Refused>`; `Graph.resume` adds `Refused` to its failure union; `Graph.holding` returns `ProjectedTransition<Full, Proj, …>`; `Journal.open` fails with `Refused` (removing `JournalInvalidStartError`); `History.recording` returns sealed `Recording<M>` and adds `Refused`; `Machine.make` and `Temporal` replace `checkedState`'s untyped `Error` with structured refusal errors carrying `Refused`. `Transition.evaluateStep`, `Transition.stepWith`, and `Machine.startsOf` leave the public barrel. `applyObserved` takes `machine` and returns plain `S`. New exports: `Transition.check`, `Machine.check`, `Transition.checkedSchema`, `Checked`, `TransitionPart`, `ProjectedTransition`, `BoundWrite`, `PathMode`, `Path.getResult`, `Path.getStorage`, `Path.fromSchema`, `Path.prefix`.
- **Call sites:** ~1,700 door calls across ~252 MetaKit tests, 47 examples, and 29 downstream files (mechanical codemod wrapping initial starts in `Result.getOrThrow(Transition.check(…))` or `machine.start`). Existing invalid-start tests keep passing literal bad starts with `// @ts-expect-error` (no cast).
- **Writes, paths, and absence:** sealed `BoundWrite` replaces structural `TransitionWrite`; `holds`/`optionHold` removed; `absenceOf` returns sealed immutable `Absence` and removes `nullWrite`/`absentWrite`; `Node.Path` removed from `/node`; `PathNode`, `PathRead`, `Binder` sealed; `Path<Env, A, Mode>` distinguishes `'logical'` vs `'storage'`; `Path.get` throws `PathReadRefused` outside its admitted domain; `Node.key` covers `ReadPlanFingerprint`.

### 6.2 Type composition tests and runtime regression matrix (rule 39)

All type tests run under `strict: true`, `exactOptionalPropertyTypes: true`, `noUncheckedIndexedAccess: true`, with full-field structural objects (supplying ALL public properties, prototype getters, and valid typed `Expr` guards so every negative test isolates `#brand`, Codex §4.2):

- **Sealed outer products & inner descriptors (`type-composition-construction.test-d.ts`):**
  - Negative (`@ts-expect-error`): `new` and subclassing for `Absence`, `Binder`, `PathRead`, `PathNode`, `WritePlan`, `BoundWrite`, `OwnedObligation`, `RootAdmission`, `TransitionObligations`, `PartialObligations`, `ExecutableTransition`, `TransitionPart`, `ProjectedTransition`, `Recording`; full-field spreads/literals replacing `mask`, `segments`, `bound`, `root`, `read`, `plan` (literal AND exchanged authentic `WritePlan`), `target`, `when` (with a valid typed `Expr` guard!), `shiftedOwners: []` on `PartialObligations`, `obligations` on `TransitionPart`; structural `{ slot: Symbol() }` as `Binder`; `TransitionPart` or `ProjectedTransition` into an executable full-state door; `PathRead.forLoaded('loaded', …)`; `Path.getResult(storagePath, env)`; `checkedSchema(loadedTransition)` and `checkedSchema(projectedTransition)`; `BeforeState` missing/extra stages; `OccurrenceSite` invalid stage/field combinations (`Guard` + `writeStep`, `Written` without `ownerIndex`, `EmitValues` field without `fieldIndex`); `IsValidVariantPolicy` with an unclassified added field (`diagnosticCode`) or overlapping classification; excess property on `ExactEmpty`.
  - Positive: valid sealed products, `WriteEquation` extraction, `Path.getResult`/`getStorage`/`get` across `'logical'`, `'storage'`, and erased `PathMode` (including Schema-free vs Schema-directed paths into an `Option` field and generic helpers), `checkedSchema` inferring exact `Encoded`, `DecodeServices`, and `EncodeServices` on live and re-rooted definitions.
- **Checked states & codecs (`type-composition-transition.test-d.ts`, `-machine.test-d.ts`):**
  - Negative: literal state, direct spread, Effect `Schema.brand`, `applyObserved` result into a door, `Checked<Held<S>>` into reference door where `Held<S> !== S`, erased-codec machine into `checkedSchema`, projected state claiming `Checked<Full>`.
  - Positive: `check → step → step`, `machine.start`, nullable/nullish roots, colliding property names, readonly arrays/tuples/optional fields/discriminated unions, `checkedSchema` in Effect Schema Model, unions of compatible definitions (negative for incompatible), distinct decode/encode services.
  - Documented-limit rows (positive, pinned explicitly): generic spread, `Object.assign`, `structuredClone`, `Checked<unknown>` accepting `{ n: 0.5 }`, scalar `0.5` into `Schema.Int` and `5` into `Schema.Int.check(isGreaterThan(10))`, two Schemas with one TS type.
- **Runtime regression & hostile-JS feature-crossing matrix:**
  - *Forged checked states, mutable prototypes & forged sealed products:* constructor recovery `new (instance.constructor)(...)` (throwing `InvalidDefinitionError` under `SEAL`), prototype-descriptor replacement `Object.defineProperty(Object.getPrototypeOf(instance), ...)` (throwing `TypeError` on frozen prototypes across `Absence`, `BoundWrite`, `WritePlan`, `PathNode`, `Binder`, `OwnedObligation`, `RootAdmission`, `ExecutableTransition`, `TransitionPart`, `Recording`), `Object.create(Object.getPrototypeOf(instance))`, generic spread / `Object.assign` / `structuredClone` / unbranded JS objects / mutable `equation.target`, `variant`, `kind`, and `owners` aliases mutated after binding passed into `Transition.step`, `Machine.dispatch`, `Machine.make`, `withStateSchema`, `Graph.reachable`/`resume`, `History.generated` (0 commands), `History.recording`/`record`, `Journal.open`/`append`/`appendRaw`/`checkpoint`/`readHead`/`install`/`verify`/`migrate`, and `Temporal` (`from`) → every one refuses via its documented channel!
  - *Closed transition algebra (Row 298 / Item 80 (a) matrix):* loaded × bound × lifted × sealed `TransitionPart` (removing/swapping `shiftedOwners`, substituting `input`/`supplied`, permissive authentic owner swap, nested loaded-only child placement, constructor-recovery `RootAdmission` with child `at: ['child']`) × `Machine.each` (flat + nested + substituted + fallback) × `Machine.states` (`insideState`) × `Machine.compose`/`merge` × stricter child state (`Int` inside `Number`) × `Graph.holding` (including unprojectable loaded owner refusal) × `History.upcastCommand` × `Migration` × overlapping writes × flipping nested input/supplied.
  - *Absence oracle & `SomeOnly` regressions:* `test/abstract-policy-review-fixes.test.ts:225–252`, nullable field rejecting `null`, optional field with enclosing struct filter, multi-absence union, `Unknown` vs `Date`, fresh vs preserved absence (incl. `Some(null)`, missing keys, direct `Option` branch in `loweredHold.ts`).
  - *Persistence kernel, full producer coverage, recovery & verification (R3-H2, R4-H3, R5-H1):* `Journal.open`, `Journal.append`/`appendRaw` (`ExtendHead` & `ExtendAndCheckpoint` automatic checkpointing, including admitted live state whose scrubbed form violates `SomeOnly`), `Journal.checkpoint`, `Journal.install` (with `Schema.Redacted` fields, read-once `writes` snapshotting, installed-boundary agreement under `journalPersistedEqual`, and divergent non-redacted-field mutation), `Journal.readHead` recovery (legacy wire markers normalized & checked; unnormalized marker / refinement violation refused), `Journal.verify` (segment-boundary `InstallMismatch` AND cached store `snapshot.headState` `HeadStateMismatch`), `Journal.verifyDecoded` (segment-boundary only), zero-entry `History.replay`/`cut`, `Journal.replay`/`migrate`/`replayAcross`.
  - *Codec, `Path.getResult`, refusal payloads & historical regressions:* distinct decode/encode services, `NumberFromString`, service-dependent decode, synchronous `Unavailable` → structured `SchemaIssue`, `onExcessProperty: 'error'`, `Path.getResult`/`get`/`getStorage` across nested `Option`/sets/plain `{ _tag: 'Some' }`/ambiguous unions/`Schema.Unknown` + `Option.some(1)`, `hostBatch` true stage, `historyWire` serialized-output zero-leak test, P3, P4, P5, P7, P9.

### 6.3 Censuses and mutations (`pnpm rules`; R2-M7, R3-H1)

- **`census:transition-algebra` (Row 298 / Item 80 (a), expanded per Codex §8.3):** fails if any module outside `transitionAlgebra.ts` constructs or spread-reconstructs `ExecutableTransition`, `TransitionPart`, `ProjectedTransition`, `OwnedObligation`, `RootAdmission`, `TransitionObligations`, or `PartialObligations`, calls `recorded`, or spreads an existing transition/part into `assemble`, `withStateSchema`, `lift`, `Machine.each`, `Machine.states`, `Machine.compose`/`merge`, `Graph.holding`, `History.upcastCommand`, or `Migration`.
- **Public signature & transformer census:** checks public parameters, callbacks, and returned callables for state accessors (including erased `unknown` state accessors) not typed `Checked`, `PartialEnv`, or explicitly allowlisted plain-state results (`applyObserved`, `History.replay`, `Journal.replay`, `Journal.replayAcross`); rejects identity-preserving generic state transformers (including inside objects/intersections).
- **Internal escape-point, projection-policy & scope census:** `markChecked`, `makeAbsenceInternal`, `believedAbsence`, and private capability tokens (`OpaqueEnvToken`, `LoadedPathToken`, `EnvSliceToken`) restricted to owning modules; bans casts to sealed types outside blessed funnels; checks wrong-scope and mismatched-source binders; and verifies every refusal-projection module (`historyWire.ts`, `loweredBase.ts`, `hostBatch.ts`) exports its mapped `VerifyAllPolicies` assertion covering every non-excluded variant. Every census carries negative fixtures proving it catches each prohibited shape.
- **Mutations (all run in one spec):**
  1. `nullStorageDisposition === 'declared'` treated as `fits` without discharging residual field/enclosing checks → killed by `SomeOnly` and enclosing-struct-filter tests.
  2. `none` and `null` swapped in `absenceTable.ts` rank → killed by item 78 (a)'s hold law.
  3. `Graph.reachable` or 0-command `History.generated` skips `Machine.check` → killed by forged-`Checked` runtime tests.
  4. `Journal.install` sanitization alters or drops a non-redacted field so both reconstructed states independently satisfy `machine.stateSchema` yet disagree on that field → killed by the installed-boundary agreement test (`journalPersistedEqual`) and `Journal.verify` (`InstallMismatch`).
  5. `Interpreter.load` / `planLoadable` accepts child-only `keeps: [{ at: ['child'], check }]` → killed by root-admission load test.
  6. `Node.key` omits `ReadPlanFingerprint` → killed by deep-read reflexivity test.
  7. `hostBatch` maps `Invalid` at `Writes`/`Hold` to `Written` → killed by provenance projection test.
  8. `Path.get` unwraps `Option.some(1)` at `Schema.Unknown` → killed by `Path.getResult`/`Path.get` test.
  9. Adding `diagnosticCode: string` to reference `Unwritable` without updating wire/lowered policy → killed at compile time by `VerifyAllPolicies`.
  10. Shared mark table between reference and lowered runtime → killed by P3 test.
  11. `MigrationNeverRefuses` ignores `Evaluation` → killed by `refusal-blame.test.ts`.
  12. `state: NoInfer<State>` planted back in `Transition.step` → killed by signature census.
  13. Weakening `TransitionPart` (`{ ...part, shiftedOwners: [] }`), recovering a sealed class constructor (`new (instance.constructor)(...)`), replacing a sealed prototype descriptor (`Object.defineProperty(Object.getPrototypeOf(instance), ...)`), or mutating `equation.target`/`variant`/`kind` after binding → killed by `#transitionPartBrand` / `SEAL` constructor guard / `Object.freeze(Cls.prototype)` / deep-freeze / `#brand in` check / `census:transition-algebra`.
  14. Ordinary `Journal.append` / `appendRaw` (`ExtendHead` or `ExtendAndCheckpoint`) produces an admitted live state containing a live `Redacted` secret whose normalized scrubbed form violates a refinement (e.g., `SomeOnly`) → killed when `appendInternal` runs `admitPersistedHead` before commit (refusing instead of committing an unrecoverable head; R5-H1).
  15. An `Installed` segment's `seg.recorded.start` agrees with its boundary `writes`, while an independently stored cached `snapshot.headState = Option.some(head)` in `JournalStore` disagrees (or violates `Machine.check`) → killed by `Journal.verify`'s cached-head check (`HeadStateMismatch`; R5-H1), paired with two positive fixtures: a cold-store `snapshot.headState = Option.none()` fixture (segment verification succeeds with no mismatch) and a matching `snapshot.headState = Option.some(head)` fixture (full verification succeeds; R6-M1).

### 6.4 Row 298 pre-code adversarial checks

1. **Forgery / JS hostility:** Static brands (`Checked<S>` and all sealed classes) are explicitly documented as ergonomics for ordinary typed code, never runtime security. Every sealed constructor enforces a module-private `SEAL` token (blocking `new (instance.constructor)(...)` constructor recovery) plus internal invariants (`RootAdmission` enforcing `at.length === 0`); every sealed class freezes `Cls.prototype` at module load (blocking `Object.defineProperty(Object.getPrototypeOf(instance), ...)` prototype tampering) and exposes canonical deeply frozen own data properties (`write.equation`, `node.read`, zero overridable prototype getters on `BoundWrite`/`PathNode`); every trusting boundary validates runtime admission (`Machine.check` / `Transition.check`) or `#brand in` authenticity (§3.4), defensively snapshots nested mutable inputs (`equation`, `target`, `variant`, `kind`, `segments`, `root`, owner arrays, `Journal.install` `writes`) on construction/ingress (Rule 35), and rejects non-plain objects.
2. **Transform composition:** One closed `transitionAlgebra.ts` module handles every constructor and transform (`make`, `assemble`, `opaque`, `contract`, `load`, `withGuard`, `insideState`, `lift`, `withStateSchema`, `Machine.each`, `Machine.states`, `Machine.compose`/`merge`, `Graph.holding`, `History.upcastCommand`, `Migration`) across both `ExecutableTransition` and sealed intermediate `TransitionPart`, with zero `{ ...t }` reassembly and full feature-crossing regression tests (§6.2).
3. **Seam duplication:** Zero new *own copy* cells added anywhere in §5; Item 75 §4.4 and Item 76 Round 6 share ONE verbatim executable contract (`BoundWrite`, `BoundWriteStep`, `UnwritableVariant` at `Variant` only, `StepCompletion`, `OccurrenceSite`, `nestedProvenance`); all 13 `seams.md` columns plus non-column consumers are mapped with kernels and agreement laws; pre-existing copies (`#906`, `#898` SQL, `#893`) stay honestly tracked for their scheduled owners; no copy is removed before Item 78's independent oracle covers it.
4. **Wire surface:** Zero executable metadata crosses wire boundaries (`FieldHoldKey`/`HoldPlanDescriptor` deleted by Row 296 D; `PortableAbsence` is pure data re-derived and verified against the receiver Schema); `HistoryWire` strips all prose/runtime causes under compile-time `VerifyAllPolicies` + `PayloadKeysOf<ExactEmpty>` + runtime `onExcessProperty: 'error'`; every journal persisted-head producer (`open`, `append`/`appendRaw` `ExtendHead` & `ExtendAndCheckpoint`, `checkpoint`, `install`, `migrate`, `readHead`) routes through one `admitPersistedHead` kernel (`normalizeRedactedMarkers` + `Machine.check`), and `Journal.verify` checks both segment-boundary agreement (`seg.recorded.start`) and cached `snapshot.headState` agreement under one `journalPersistedEqual` predicate.

### 6.5 Performance, tree-shaking, and independent verification order

- **Performance & bundle closure:** No-op identity, per-owner weak marks, untrusted keyed-index exclusion, deep-mutability checks, single definition-time `ReadPlan`/`WritePlan` derivation, and zero `RefusalOccurrence` allocation on successful steps are preserved. `checkedSchema`, Effect `Option`, and reference `Refused` stay unreachable from `@doeixd/metakit/lowered`; unkeyed pages exclude keyed table code (`UnkeyedPlan` vs `Plan`). Absolute step-time comparisons run alongside scaling budgets (`each-step-time`, `keyed-step-time`, `lowered-step-time`).
- **Strict verification order (retained):**
  1. **Row 296** (`metakit-equality-congruence-DESIGN.md`) and its independent logical-domain oracle (`DeepReadPlan`, `ReadPlanFingerprint`, logical expression constructors, wire versions `CODEC_VERSION` 4 / `EVALUATION_VERSION` 8 / `metakit/lowered@3`).
  2. **Item 78 (a) & (b)** — independent laws and specification step from `semantics.md` alone (covering absence incl. `SomeOnly`/enclosing filters/direct Options, step stage order, and whole refusals). No copy is removed before the independent oracle covers it.
  3. **Item 75 (Round 6)** in four slices: (1) closed obligation algebra + `SEAL`-guarded, frozen-prototype sealed `ExecutableTransition`/`TransitionPart`/`ProjectedTransition`/`BoundWrite` + `census:transition-algebra` (Item 80 (a)); (2) sealed `Absence`, Effect-free `absenceTable.ts`, proof-reader residual obligations, `BeforeState`, authoritative `StepCompletion`/`WriteNotice`/discriminated `RefusalOccurrence` (`Site.*`) + `PayloadKeysOf`/`VerifyAllPolicies` projections; (3) sealed `Binder`/`PathRead`/`PathNode`, `Path<Env, A, Mode>` + `getResult`/`getStorage`/`fromSchema`/`prefix`, `Node.key` fingerprint; (4) `Checked<S>`, `check`, `checkedSchema`, full whole-state/persistence admission inventory (`admitPersistedHead` across every producer, `journalPersistedEqual`, segment + cached-head verification), codemod, tests, absolute timings, and Jev per published file.
  4. **Item 76** — step-0 representative probe and conditional generic driver consuming Item 75's shared contract (§4.4).

**Estimate:** 28–36 days across Item 75 + Item 80 (a)'s closed algebra work (excluding Row 296, Item 78, and Item 76).

## 7. Decisions, and what is open

**Decided here:**

1. `Checked<S> = S extends object ? S & StateMark : S` (`#checked` + `private constructor()`). Honest narrower guarantee recorded in Decision 293: ordinary unchecked objects are rejected statically; runtime admission at every trusting consumer is authoritative.
2. Every executable definition requires sealed `RootAdmission` at `at: []`; derived definitions without a root Schema are sealed `TransitionPart` (never executable). `Machine.check` is **root-only**; arm-local obligations run at dispatch; `Machine.update` stays total.
3. Live-Schema checks and recorded checks unify in sealed `OwnedObligation` / `TransitionObligations` / `PartialObligations` managed exclusively by `transitionAlgebra.ts` (Row 298 / Item 80 (a)), with `Check` vs `PortableCheck` accurately separated and concrete `LiveStateCodec` / `ErasedStateCodec` retained for `checkedSchema`. `Graph.holding` returns sealed `ProjectedTransition`.
4. Every whole-state consumer (§1.6) is explicitly classified across live, projected, stored-observation, and redacted-persistence representations; **every** journal persisted-head producer (`Journal.open`, `Journal.append`/`appendRaw` on both `ExtendHead` and `ExtendAndCheckpoint`, `Journal.checkpoint`, `Journal.install`, `Journal.migrate`, and `Journal.readHead` recovery) routes through one `admitPersistedHead` kernel (`normalizeRedactedMarkers` + `Machine.check`); `Journal.install` and `Journal.verify` enforce one `journalPersistedEqual` predicate (`encodeForCompare` equality AND `sameInMemoryRedacted`), distinguishing segment-boundary verification (`seg.recorded.start` in `verify` & `verifyDecoded`) from cached store `snapshot.headState` verification (`HeadStateMismatch` in `verify`); and cold-replay/observation APIs (`History.replay`, `Journal.replay`, `Journal.replayAcross`) explicitly return unverified plain state types.
5. Every sealed product (`Absence`, `Binder`, `PathRead`, `PathNode`, `WritePlan`, `BoundWrite`, `OwnedObligation`, `RootAdmission`, `TransitionObligations`, `PartialObligations`, `ExecutableTransition`, `TransitionPart`, `ProjectedTransition`, `Recording`) enforces a module-private `SEAL: unique symbol` construction token (blocking `new (instance.constructor)(...)` constructor recovery), `Object.freeze(Cls.prototype)` at module load (blocking prototype-descriptor replacement; zero overridable prototype getters on `BoundWrite`/`PathNode`), in-constructor invariants (`RootAdmission` enforcing `at.length === 0`), defensive deep-freezing of nested inputs (`kind`, `variant`, `equation`, `segments`, `root`, owner/write/emit arrays), and runtime `#brand in` authenticity at trusting boundaries.
6. `Absence` is a frozen sealed bitmask class (zero Effect imports). `absenceTable.ts` decides storage only (`nullStores`, `nullStorageDisposition`, plain `shownAsForm`); proof readers discharge residual field and enclosing obligations (caching field proofs without bypassing cross-field constraints).
7. Executable writes are sealed `BoundWrite` instances wrapping a snapshotted `WriteEquation`, `variant`, and sealed `WritePlan`. Build/profile-unsupported writes fail at build/`Compile`/`encodeLoadable`; all executable `Impossible` writes (`UnwritableVariant`) fail at `WriteOrder[0] = 'Variant'`.
8. `Path<Env, A, Mode>` statically distinguishes `'logical'` vs `'storage'` paths; `Path.getResult` accepts `'logical'` only; `Path.getStorage` reads raw storage; `Node.key`, `readsAlike`, optimization, provers, and `artifactClaims.ts` share `ReadPlanFingerprint` under Row 296's one-way compatibility law.
9. `BeforeState` is checked by exact tuple equality against `StepOrder` before `'State'`. Authoritative `StepCompletion<S, E>`, `WriteNotice<S>`, discriminated `RefusalOccurrence` (`OccurrenceSite` via closed `Site.*` constructors, `nestedProvenance`), and `WhyFieldsFor<R>` + `PayloadKeysOf<ExactEmpty>` + `IsValidVariantPolicy` + mapped `VerifyAllPolicies` live in Effect-free leaves owned by Item 75 and consumed verbatim by Item 76 (§4.4).
10. Strict verification order: Row 296 → Item 78 (a)–(b) → Item 75 → Item 76.

**Open for the maintainer:**

1. **Optional throwing machine door:** `Machine.update` stays total; any development-mode throwing door for root-refused starts is a separate decision.
2. **Explicit machine invariants:** `Machine.check` is root-only (`machine.stateSchema`); any future machine-level invariants beyond `stateSchema` must be explicitly declared on `Machine.make`.

## 8. Disposition of reviews

### Round 5 joint confirming review (`design-review-items75-76-5-codex-2026-12-21.md`, commit `868c826c5`, verdict *Adopt with changes*)

Confirmed 12/12 shared-contract agreement between Item 75 and Item 76. Both remaining Item 75 findings (R5-H1, R5-M1) are **accepted** and closed in Round 6 alongside Item 76 R5-M2:

| Finding | Verdict | Resolution in Round 6 | Section(s) |
| --- | --- | --- | --- |
| **R5-H1** Journal persistence admission omitted `append`/`appendRaw` (`ExtendHead` & `ExtendAndCheckpoint`) and `checkpoint`; equivalence predicate & segment-vs-cached-head verification needed precision | Accepted | Defined one persistence admission kernel `admitPersistedHead` (`normalizeRedactedMarkers` + `Machine.check`) routed through **every** persisted-head producer (`open`, `append`/`appendRaw` `ExtendHead` & `ExtendAndCheckpoint`, `checkpoint`, `install`, `migrate`, `readHead`) plus controlled `resumeRecording`; defined one exact predicate `journalPersistedEqual` (`encodeForCompare` equality `&&` `sameInMemoryRedacted`); explicitly separated segment-boundary verification (`seg.recorded.start` in `verify` & `verifyDecoded`) from cached store `snapshot.headState` verification (`HeadStateMismatch` in `verify`); added all 3 requested mutations (#4, #14, #15). | §1.6, §5.1, §6.2–6.4, §7; Decision 293 |
| **R5-M1** Sealed prototypes remained mutable (`Object.defineProperty(Object.getPrototypeOf(x), ...)`); `BoundWrite`/`PathNode` exposed prototype getters; `kind`/`variant` freeze omitted from constructor sketches | Accepted | Added `static { Object.freeze(Cls.prototype) }` at module load on every sealed class; removed overridable prototype getters from `BoundWrite` and `PathNode` so every reader consumes canonical frozen own data (`write.equation.target`/`value`, `node.read.*`); explicitly deep-froze `WritePlan.kind` (`freezeWritePlanKind`) and `BoundWrite.variant` (`freezeVariantResult`) in constructors; added prototype-descriptor replacement to hostile-JS matrix and verified via Node JS probe (21/21). | §0, §1.4, §2.2–2.3, §3.1, §3.4, §4.4, §6.2–6.4, §7, Appendix; Decision 293 |

### Round 4 review (`design-review-construction-4-codex-2026-12-21.md`, HEAD `b2f8f82e3`, verdict *Adopt with changes*)

All 6 findings (R4-H1–R4-H3, R4-M1–R4-M2, R4-L1) are **accepted** and resolved in one unified Round 5 lockstep revision across Item 75, Item 76, Decision 293, and Decision 297:

| Finding | Verdict | Resolution in Round 5 | Section(s) |
| --- | --- | --- | --- |
| **R4-H1** Item 75 and Item 76 disagreed on executable impossibility timing | Accepted | Settled one shared rule in both Item 75 §4.4 and Item 76 Round 5 (plus Decision 297): build/profile-unsupported writes fail at build/`Compile`/`encodeLoadable` before execution; the sole executable `Impossible` is `UnwritableVariant` at `WriteOrder[0] = 'Variant'` (matching `writeStepChecks.ts:31`); zero `Impossible` refusals occur at `Hold`; Item 76 cases 26–27 updated accordingly. | §2.3, §4.4; Item 76 §§2.1–2.5, §7.5; Decision 297 |
| **R4-H2** Runtime `#brand` did not block `new (instance.constructor)(...)` | Accepted | Added module-private, non-exported `SEAL: unique symbol` token checked synchronously inside every sealed constructor (throwing `InvalidDefinitionError` on unauthorized invocation) plus in-constructor invariant enforcement (`RootAdmission` enforcing `isOwnedObligation(o) && o.at.length === 0`); verified with Node JS probe; added constructor-recovery tests to hostile-JS matrix. | §0, §1.4, §2.2–2.3, §3.1, §3.4, §6.2–6.4; Decision 293 |
| **R4-H3** Journal recovery & installed-boundary agreement underspecified | Accepted | Specified exact `normalizeRedactedMarkers` persistence/recovery conversion (`persist` scrubs live `Redacted` to Schema-valid absent form; `readHead` normalizes wire markers then runs `Machine.check`, refusing corrupt/refinement-violating heads with `JournalStoreError`); required read-once `writes` snapshot + installed-boundary agreement law (`≡_journal`) and divergent non-redacted-field mutation. | §1.6, §5.1, §6.2–6.4 |
| **R4-M1** Shared write & refusal representations drifted between Item 75 & Item 76 | Accepted | Published authoritative `StepCompletion<S, E>` and `WriteNotice<S>` declarations in Item 75 §4.4; reconciled Item 76 Round 5 verbatim onto `BoundWrite`, `BoundWriteStep`, `OccurrenceSite`, `nestedProvenance`, and `TransitionObligations`/`PartialObligations` (deleting `CompiledWrite`, `ScheduledWrite`, `exprSite`, `nested`, optional `fieldIndex`). | §4.4; Item 76 §§2.1–2.7, §7.5, §10; Decision 297 |
| **R4-M2** `ExactEmpty` `keyof` & occurrence exactness precision | Accepted | Added `PayloadKeysOf<T>` normalizing `ExactEmpty` to `never` keys and mapped `VerifyAllPolicies` covering every variant of every projection (`tsrs`-verified); distinguished required-field discrimination on `OccurrenceSite` from exact-object enforcement via closed `Site.*` constructors and `Object.keys` assertions. | §4.3, §6.3 |
| **R4-L1** `transitionAssemble.ts` working-tree status aged | Accepted | Refreshed §1.1 against committed HEAD `260c00785` (noting `writeTargetsProblem` committed in `transitionAssemble.ts:36–55,116–119` and `withGuard`/`hasRecordedOwners`/`preserveAdmission` in `transitionPreserve.ts:1–134` at `87f2a7372`, plus `87a6ee2af` Wave 1 confirming review with 3 remaining High follow-ups in flight). | §1.1 |

### Round 3 review (`design-review-construction-3-codex-2026-12-21.md`, commit `e653971e0`, verdict *Adopt with changes*)

All 11 findings (R3-H1–R3-H3, R3-M1–R3-M5, R3-L1–R3-L3) and all 6 required amendments in §9 are **accepted** and resolved below:

| Finding / §9 Amendment | Verdict | Resolution in Round 4 | Section(s) |
| --- | --- | --- | --- |
| **R3-H1** Structural `TransitionPart` obligation removal; `Check` vs `PortableCheck` / **§9.1** | Accepted | Sealed `TransitionPart`, `PartialObligations`, and `OwnedObligation` (`private constructor()`, `#brand`, runtime `#brand in`); single internal factory deriving `stage` + `check` accurately separating `Check` vs `PortableCheck` (`BundleRefusedError` on non-portable); distinct plain `WriteEquation` vs derived `TransitionPart`; expanded `census:transition-algebra` across all Row 298 transforms + negative fixtures. | §1.3, §1.4, §3.4, §6.2, §6.3 |
| **R3-H2** `Journal.install` dual reconstruction & missing History/Journal paths / **§9.2** | Accepted | Fixed `Journal.install` (single live admission → `toPersistedRedacted` → `checkPersistedState`, zero divergent second `applyObserved`) and `Journal.open` order; sealed `Recording<M>`; added explicit 6-column rows for `History.replay`, `History.cut`, `History.snapshotHistory`/`verify`, `History.crossSegment`/`upcastCommand`, `Journal.replay`, `Journal.verify`, `Journal.migrate`, `Journal.replayAcross`, separating live, projected, stored-observation, and redacted-persistence forms. | §1.6, §5.1, §6.2, §6.3 |
| **R3-H3** Item 75 ↔ Item 76 executable contract mismatches / **§9.3** | Accepted | Added authoritative §4.4 Shared Contract: `at: []` root required in `planLoadable`; `nullVerdict`/`fits` deleted everywhere; build-profile refusals at build/`Compile`/`encodeLoadable` vs ALL executable `Impossible` (`UnwritableVariant`) at `Variant` (zero at `Hold`); unified `BoundWrite` name + `BoundWriteStep` wrapper; `nestedProvenance` field; exact `emitIndex`/`fieldIndex`/`writeIndex`/`writeStep`/`ownerIndex` on discriminated `OccurrenceSite`. | §2.3, §4.3, §4.4 |
| **R3-M1** Runtime authenticity & shallow freeze on sealed products / **§9.4** | Accepted | Added explicit runtime ownership table (§3.4): defensive snapshotting of all nested inputs (`equation`, `target`, `segments`, `root`, owner/write/emit arrays), `#brand in` runtime checks at trusting boundaries with typed `InvalidDefinitionError` refusal, type-only public exports, honest generic-spread limitation for all sealed products, and full-field negative test hygiene (§6.2). | §2.3, §3.4, §6.2, `decisions/293.md` |
| **R3-M2** `ProjectWhy` did not force payload field acknowledgment / **§9.5** | Accepted | Added compile-time `IsValidVariantPolicy` (exact disjoint partition of `keyof Src` into `Kept`/`Transformed`/`Discarded`/`Redacted` using tuple conjunction) + `ExactEmpty = Readonly<Record<PropertyKey, never>>` + serialized-output tests + `diagnosticCode` mutation (`tsrs`-verified). | §4.3, §6.2, §6.3 |
| **R3-M3** Structural `Binder` forgeable / **§9.5** | Accepted | Sealed `Binder` (`#binderBrand`, `elementAst`, `Binder.is`); `PathRead.forBoundElement` derives `DeepReadPlan` from `binder.elementAst` when present; scope validation (`Node.unbound`) + wrong-scope/mismatched-source negative tests & census. | §3.1, §3.4, §6.2, §6.3 |
| **R3-M4** `Path.get` lacked static logical vs storage distinction / **§9.5** | Accepted | Parameterized `Path<Env, A, Mode extends PathMode = 'logical'>`; restricted `Path.getResult` to `'logical'`; `Path.getStorage` reads raw `A`; `Path.get` returns `Option<M extends 'logical' ? LogicalOf<A> : A>` (`tsrs`-verified). | §3.3, §5.3, §6.2 |
| **R3-M5** `checkedSchema` / `HasStateCodec` disconnected from transition type / **§9.5** | Accepted | Added concrete `LiveStateCodec<State, Encoded, DecodeR, EncodeR>` vs `ErasedStateCodec` parameter on `ExecutableTransition` (and post-Item-69-step-4 `Machine`), with exact `HasStateCodec`, `StateOfCodec`, `EncodedOf`, `DecodeServicesOf`, `EncodeServicesOf` traced across make/lift/place/project/load (`tsrs`-verified). | §1.4, §1.5, §6.2 |
| **R3-L1** Source status mixed committed & uncommitted work / **§9.6** | Accepted | Separated committed fixes (`59fc18e7d`, `803b76be5` with exact committed line ranges) from observed uncommitted working-tree edits (`writeTargetsProblem`, `withGuard`, `preserveAdmission`). | §1.1 |
| **R3-L2** Fingerprint law overclaimed `iff` / **§9.6** | Accepted | Restored Row 296's actual one-way compatibility law (`equal serialized read descriptions ⇒ equal ReadPlanFingerprint`). | §3.2 |
| **R3-L3** Occurrence record admitted invalid stage/field combinations / **§9.3** | Accepted | Replaced flat optional fields with discriminated `OccurrenceSite` union (`tsrs`-verified). | §4.3, §4.4, §6.2 |
| **§8.2** Decision 293 precision & conditional C/D | Accepted | Updated `decisions/293.md` with static-vs-runtime precision for all controlled products, explicit Row 297 Gate 0/step-0 conditionality on C and D, and explicit tradeoff/amendment rationale. | `decisions/293.md` |

*Earlier reviews:* Round 2 (`design-review-construction-2-codex-2026-12-21.md`): 11 Closed in Round 3, remaining 5 Partial (R2-H3, R2-H4, R2-M1, R2-M5, R2-M7) closed by R3-H1–H3 and R3-M1–M5 above. Round 1 (`design-review-construction-codex-2026-12-21.md`): all 18 findings resolved across Rounds 2–4.

## Appendix: probe output

### Round 6 probe (2026-12-21, Node JS runtime — frozen prototypes & cross-class lexical `#planId`)

- **Node JS `SEAL` + `Object.freeze(Cls.prototype)` + cross-class lexical `planIdOf*` probe (21/21 assertions passed):** `Object.defineProperty(Object.getPrototypeOf(abs), 'has', ...)` and `Object.defineProperty(Object.getPrototypeOf(bw), 'target', ...)` and `Object.defineProperty(Object.getPrototypeOf(planA), 'writes', ...)` all throw `TypeError`; `BoundWrite` has no prototype `target` getter and deeply frozen `equation.target`, `variant`, and `WritePlan.kind`; positive same-plan `assertWriteSlotForPlan(planA, wsA0, 0)` and `assertEmitFieldSlotForPlan(planA, fsA0, 0, 0)` / `(planA, fsA1, 0, 1)` succeed cleanly across distinct lexical classes; negative same-emit swapped fields (`fsA1` at index 0, `fsA0` at index 1), cross-plan slots (`wsB0`/`fsB0` against `planA`), wrong write/emit indices, constructor recovery, `Object.create(proto)`, and generic spread all throw `InvalidDefinitionError`; zero own symbols leaked on `StepPlan` or `EmitFieldSlotRef`.

### Round 5 probes (2026-12-21, Node JS runtime + `tsrs 7.1.0-rc.1`)

- **Node JS `SEAL` + `#planId` runtime authority probe (13/13 assertions passed):** authorized factory `makeOwned([])` + `makeRoot(rootO)` passes `isRoot`; `makeRoot(childO)` throws `InvalidDefinitionError` inside `RootAdmission`'s constructor (`at.length !== 0`); `new (Object.getPrototypeOf(validRoot).constructor)(Symbol('fake'), rootO)` and `new (Object.getPrototypeOf(rootO).constructor)(undefined, [])` throw `InvalidDefinitionError`; `Object.create(proto)` and generic `{ ...validRoot }` fail `isRoot`; `makeSlot(planA, 0)` passes `assertSlotForPlan(slotA, planA)` while `assertSlotForPlan(slotB, planA)` and `new (Object.getPrototypeOf(slotA).constructor)(Symbol('fake'), planA, 0)` throw `InvalidDefinitionError`; `Object.getOwnPropertySymbols` leaks zero symbols (`SEAL` and `#planId` are never stored as own symbols); `!Object.is(-0, 0) === true` vs `(0 !== -0) === false` and `!Object.is(NaN, NaN) === false` vs `(NaN !== NaN) === true`.
- **`tsrs 7.1.0-rc.1` declaration probe (0 diagnostics, all negative assertions fired):** `PayloadKeysOf<ExactEmpty>` resolves to `never`; `VerifyAllPolicies<SampleFromMap, 'Unobservable', GoodWirePolicy>` passes; adding `diagnosticCode: string` to `Unwritable` fails `VerifyAllPolicies` (`TS2344`); `StepCompletion<S, E>` / `WriteNotice<S>` / `OccurrenceSite` / `SEAL`-guarded `WriteSlotRef` with `private constructor` compile cleanly and reject direct `new WriteSlotRef(...)`.

### Round 4 declaration probe (2026-12-21, `tsrs 7.1.0-rc.1`)

Checked under `strict: true`, `exactOptionalPropertyTypes: true`, `noUncheckedIndexedAccess: true` (scratch file outside workspace, 0 diagnostics, all 13 new Round 4 `@ts-expect-error` assertions + 31 Round 3 assertions triggered):

```
Sealed Binder & intermediate TransitionPart (R3-H1, R3-M3):
  structural { slot: Symbol() } as Binder: rejected (TS2322)
  new Binder(...): rejected (TS2673)
  { ...validPart.obligations, shiftedOwners: [] }: rejected (TS2322)
  full-field TransitionPart replacing obligations: rejected (TS2322)
  full-field ExecutableTransition replacing valid typed Expr guard: rejected (TS2322)
  full-field BoundWrite swapping authentic WritePlan (getters included): rejected (TS2322)
Retained codec capability (R3-M5):
  checkedSchema(validExec) infers encoded={ a: string }, decodeR='DecodeSvc', encodeR='EncodeSvc'
  checkedSchema(loadedExec) (ErasedStateCodec): rejected (TS2345)
Path<Env, A, Mode> distinction (R3-M4):
  getResult(logicalOptPath, env): number | null | undefined
  getResult(storageOptPath, env): rejected (TS2345)
  getStorage(storageOptPath, env): Opt<number> | undefined
  get(logicalOptPath / storageOptPath / erasedOptPath): exact discriminated return types
Discriminated OccurrenceSite (R3-H3, R3-L3):
  { stage: 'Guard', writeStep: 'Variant' }: rejected
  { stage: 'Written' } (missing ownerIndex): rejected
  { stage: 'EmitValues', emitIndex: 0, part: 'field' } (missing fieldIndex): rejected
Exact payload field policy (R3-M2):
  IsValidVariantPolicy<RefUnwritable, 'target', never, 'detail', never>: true
  overlapping Kept/Discarded: rejected (TS2344)
  RefUnwritableMutated (+ diagnosticCode): rejected (TS2344)
  ExactEmpty = Readonly<Record<PropertyKey, never>>: {} passes, { leaked: 'prose' } rejected (TS2322)
```

### Earlier probes (Round 3 `tsrs`, Round 2 at `095d3eeae`, Round 1 at `cd9f6e4b1`)

Retained empirical evidence (full Round 1–2 transcripts in git history at `32acf33d6` and `791ef80ca`):
- **Round 3 `tsrs` (31 `@ts-expect-error`):** private constructors & subclassing rejected for `Absence`, `PathRead`, `PathNode`, `WritePlan`, `BoundWrite`, `ExecutableTransition`, `RootAdmission`, `TransitionObligations`; spreads/literals/swaps rejected; `BeforeState` exact tuple equality verified; `Checked<unknown>` documented limit pinned.
- **P1–P11 (Rounds 1–2):** generic spread/`Object.assign`/`structuredClone` preserve all static brands (P1); `#private` distributive `Checked<S>` handles nullish and colliding fields (P2); separate reference/lowered admission marks required (P3); arm-local `Why.State` and total `Machine.update` (P4); original P5/P7/P9 reproductions (committed fixes in `59fc18e7d`, `803b76be5`); `Unknown` vs `Date` and `SomeOnly` regression (`test/abstract-policy-review-fixes.test.ts:225–252`) (P6); `StepTable.map` loses tuple positions (P11).
