# W12 Item 16: Generated Scenarios as History — Design Note

**Status:** Design proposal (revised after [design & security review](./metakit/probes/design-security-review-item16-2026-12-14.md), not yet built).
**Workstream:** [W12 item 16](./metakit/workstreams/W12/item-16.md) (sharpened by [row 208](./metakit/decisions/208.md), [row 209](./metakit/decisions/209.md), [row 210](./metakit/decisions/210.md), [row 137](./metakit/decisions/137.md), and [row 253](./metakit/decisions/253.md) / W12 item 63).
**Stage:** Stage 1 (`@doeixd/metakit/temporal`, with two checked stepping constructors in `@doeixd/metakit/history` and `supplied`/`claim` fields on `Prove`'s `Replay`/`WitnessReport` already specified by row 253).

---

## 0. Problem Statement

Today, MetaKit has:
- **Single-step proofs** (`@doeixd/metakit/prove`): proves one transition at a time from *any* state the Schema admits. It does not know which states are reachable from `machine.start`, so an invariant that holds on every reachable state but fails on an unreachable state is reported as *refuted* identically to a real defect.
- **Closure interleaving walks** (`Temporal.walk` in `packages/metakit/src/temporalWalk.ts`): permutes hand-written steps, but generates nothing from a machine's own arms, guards, or Schemas.
- **One portable step-sequence format** (`@doeixd/metakit/history`, decided in row 253): `History<M>` with four origins (`Recorded`, `Authored`, `Generated`, `Witness`), pinned hashes, redaction-safe wire Schemas, `History.replay`, `History.cut`, `History.adopt`, and `History.verify(machine, history, runner, { budget })`.

What is missing is the engine that **explores a machine's reachable state space and produces `History<M>` values**:
1. **Bounded safety checking** (row 69): breadth-first exploration from `start` that finds the shortest defect trace as a `History.Witness<M>`, reports dead-end states, and measures phase-table edge coverage.
2. **Target reachability** (row 210 D): finds the shortest `History.Generated<M>` that reaches a state satisfying a predicate.
3. **Seeded scenario generation and shrinking**: generates admitted and refused `History.Generated<M>` sequences covering the machine's phase-by-message table (serving as the oracle for W12 items 13, 14, and 65), and shrinks any failing `Generated<M>` or `Witness<M>` to a minimal, replayable regression test.
4. **Prover counterexample replay and inductiveness diagnosis** (rows 69 & 137): exports refuted arms of `Prove.machine` as replayable `History.Witness<M>` values (rule 24), separates *reachable defects* from *non-inductive invariants*, and synthesizes candidate inductive facts (sampled evidence, rule 4) from reached states.

---

## 1. One Idea, Four Capabilities

**One idea explains the whole design:** *bounded state-space exploration over the reference evaluator, emitting branded `History<M>` values.*

Every capability is a projection of one deterministic, bounded exploration engine:
- **BFS frontier** (depth-ordered, visited-state deduplicated on enqueue, compact parent pointers, O(1) head-index queue) guarantees that the first defect or target state discovered yields a **shortest** trace.
- **Schema-driven input drawing** enumerates small finite `(input, supplied)` pairs exhaustively via `Shape.valuesOf` (row 208) and falls back to guard-constant harvesting plus seeded `Arbitrary.schema` and adversarial injections otherwise.
- **Zero new trace formats** (row 209): every trace emitted is a branded `History.Generated<M>` or `History.Witness<M>` constructed through `@doeixd/metakit/history`'s checked reference-stepping doors, so every trace immediately works with `History.verify` (on the reference, compiled JS, and SQL runners), `History.replay`, `History.cut`, `History.adopt`, and `History.encode`.
- **Zero solver dependency** (rule 10): the entire engine lives in `@doeixd/metakit/temporal`, whose import closure excludes SQL, Drizzle, `prove*` / `z3-solver`, and `storeCheck`.

### Alignment with W12 Item 66 and Decision 253

Since W12 item 66 landed (rows 215/226), `evaluateStep` / `Transition.step` never returns a state violating `stateSchema`: when an arm's guard passes and its writes produce an invalid state, the step is refused at the `Written` stage with `Why.Invalid({ origin: 'Write' | 'Selection', at })`.

Decision 253 (`packages/metakit/src/historyTypes.ts`) already models all three defect kinds in `WitnessClaim<M>`:
1. **`StateInvariant { at, origin: 'Write' | 'Selection' }`**: an arm's guard passed, its writes ran, and `Written` refused the resulting state. (Step-1 `Input` / `Supplied` refusals are normal rejected inputs, *not* machine defects.)
2. **`Ensures { arm }`**: an arm was admitted, and its `ensures` postcondition evaluated to `false`, `null`, or a refusal over `{ state, input, supplied, next }`.
3. **`Predicate { expr }`**: an arm was admitted, and a caller-supplied `StatePredicate<M>` evaluated to `false`, `null`, or a refusal on `next`.

Because `historyCodec.ts` requires every `Witness<M>` to have at least one entry (`entries.length >= 1`), a caller-supplied invariant that already fails on a `start` state (depth 0) is reported as a distinct `StartDefect` outcome rather than minting an unencodable 0-entry `Witness`.

---

## 2. Synergy, Module Boundaries, and Plan Rules

| Rule / Constraint | How this design satisfies it |
|---|---|
| **Rule 1 (One reference)** | All stepping runs through `stepObserved` / `Transition.step` (with `History.Foreign` for foreign ops). Opaque arms are walked naturally because the reference runs them. |
| **Rule 4 (Evidence provenance)** | `ExploreResult` never answers `True` (only `Defect`, `StartDefect`, or `Unknown` with counts and `exhausted`). Candidate inductive facts are explicitly tagged as sampled evidence. |
| **Rule 10 (No solver needed)** | Everything lives in `@doeixd/metakit/temporal`. `Temporal.diagnose` reads `MachineProofReport` structurally, never importing `prove*` or `z3-solver`. |
| **Rule 11 (Definition vs data errors)** | Missing `start` (when no `from` / `assumptions.start` is given), passing both `from` and `assumptions.start`, empty `Temporal.narrow(arm, {})`, narrowing an arm with no corresponding Schema, foreign arms, duplicate arm assumptions, non-core-op invariants, or invalid bounds throw at definition time. Runtime failures return typed `Result` / `Effect` errors. |
| **Rule 22 (Typed references, no magic strings)** | Arms are passed by typed reference (`machine.transitions.Transfer`), never string tags. Per-arm narrowed Schemas use `Temporal.narrow(arm, { input?, supplied? })` with compile-time subtype checking. Phase coverage carries `Phase<State, Name>` and arm tags inferred from `TransitionsOf<M>`. |
| **Rule 23 (One base, one door)** | `@doeixd/metakit/temporal` imports `@doeixd/metakit/history` via its public doors (never `historyTypes.ts` / `brandHistory`). For value sampling, `temporalInputs.ts` imports `valuesForSchema` directly from `./conformanceValues.js` (in-memory closure: `effect`, `effect/Arbitrary`, `conformanceShapes.ts`, `path.ts`, `passes/shapeSchema.ts`) rather than `@doeixd/metakit/conformance`, which pulls in `sql` and `prove` / `z3-solver` via `conformanceLowerings.ts`. |
| **Rule 24 (Witnesses must replay)** | Every `Witness<M>` and `Generated<M>` is minted by re-running its commands through the reference inside `@doeixd/metakit/history`. A prover counterexample that does not fail at the reference is classified as `Unreplayed`. |
| **Rule 26 (Values never import readers)** | `Machine`, `Transition`, and `History` types stay pure values. Exploration, generation, shrinking, and diagnosis are standalone reader functions in `@doeixd/metakit/temporal`. |
| **Entry closures** | `package.json` exports `./history`, and `test/entry-closures.test.ts` enforces both `./history` (excluding `temporal*`, `sql`, `drizzle`, `solver`, `compile*`, `storeCheck`) and `./temporal` (excluding `sql`, `drizzle`, `solver`, `storeCheck`). |

### Sanctioned `@doeixd/metakit/history` Doors (Rule 23 + Decision 253 Security)

`history.ts` exposes two **checked stepping constructors** in `historyBuild.ts` (sharing `historyRecord.ts`'s `stepObserved` + `Unobservable` redacted-write fallback + `computePins` pipeline) rather than exposing `brandHistory`:

```ts
/** Input command for building a `Generated` or multi-entry `Witness` history. */
export type StepCommand<M extends AnyMachine> = SentCommand<M>

/**
 * Execute `commands` from `start` through the reference evaluator, recording
 * exact `ObservedWrite`s and emitted records, pinning the used arms, and
 * branding the result as `Generated<M>`.
 */
export const generated: <M extends AnyMachine>(
  machine: M,
  start: NoInfer<StateOf<M>>,
  commands: ReadonlyArray<StepCommand<M>>,
  meta: {
    readonly mode?: HistoryMode
    readonly seed: number
    readonly bounds: Readonly<Record<string, number>>
    readonly assumptions: Readonly<Record<string, string | number | boolean>>
  },
) => Effect.Effect<
  Generated<M>,
  HistorySchemaError | UnrecordableError | HistoryEncodeError
>

/**
 * Execute `commands` (must be non-empty) from `start` through the reference
 * evaluator, confirm that `claim` stands on the final entry, pin the used
 * arms, and brand the result as `Witness<M>`.
 */
export const witnessTrace: <M extends AnyMachine>(
  machine: M,
  start: NoInfer<StateOf<M>>,
  commands: ReadonlyArray<StepCommand<M>>,
  claim: WitnessClaim<M>,
  options?: { readonly mode?: HistoryMode; readonly reached?: boolean },
) => Effect.Effect<
  Witness<M>,
  WitnessError | HistorySchemaError | UnrecordableError | HistoryEncodeError
>
```

**Mandatory security and soundness gatekeeper checks in `historyBuild.ts`:**
1. **Schema & start validation up front:** Validate `History.schema(machine)` (`HistorySchemaError`) and validate `start` against `machine.stateSchema` via `checkedState` (rejecting any illegal `start` even for 0-entry `generated` or 1-entry `witnessTrace`, returning `HistoryEncodeError` / `WitnessError`).
2. **Arm membership & mode enforcement:** For every command, check `Object.hasOwn(machine.transitions, cmd.arm)` and, when `mode === 'client'`, `isClientArm(arm)` (matching `historyCodec.ts:123-134` and `historyRecord.ts:168-174`). Reject violations with a typed error.
3. **Step-1 refusal rejection:** Because `Generated` and `Witness` only carry `SentCommand<M>` (never `RejectedCommand<M>`), any command that fails with `isStepOneRefusal(why)` (`Input`, `Supplied`, `UnknownMessage`, `Unreadable`, `Unavailable`) is rejected with a typed error (`UnrecordableError` / `WitnessError`) — invalid inputs are never branded into `SentCommand`.
4. **Witness-specific invariants (`witnessTrace`):**
   - Reject `commands.length === 0` with `WitnessError`.
   - For `Predicate` claims, validate `hasOnlyCoreOps(claim.expr.node)` (`historySchema.ts`) before branding, failing with `HistoryEncodeError` if non-core ops are present.
   - Only permit `reached: true` when `Option.isSome(machine.start)` and `start` equals `machine.start` (checked via `encodeForCompare` + `sameInMemoryRedacted`), failing with `WitnessError` otherwise — preventing forged `reached: true` claims.
5. **Finite metadata & defensive cloning (`generated`):** Reject non-finite numbers (`NaN`, `±Infinity`) in `meta.seed`, `meta.bounds`, and numeric `meta.assumptions` (`HistoryEncodeError`), and defensively shallow-clone and freeze `bounds` and `assumptions`.
6. **`History.Foreign` & redacted-write fallback:** Both `generated` and `witnessTrace` (and `History.witness`, refactored as a thin 1-command wrapper over `witnessTrace`) read `Effect.serviceOption(Foreign)`, pass `implementations` to stepping and `identities` to `computePins` (preventing `Drifted` on foreign identities during `History.verify`), and share `historyRecord.ts`'s `Unobservable` fallback for `Redacted` writes.

### Prerequisite in `@doeixd/metakit/prove` (Decision 253)

Add `supplied: unknown` and `claim: Option.Option<WitnessClaim<AnyMachine>>` to `Replay` and `WitnessReport` in `packages/metakit/src/prove/witness.ts` and `prove/transition.ts` so `Prove.machine` carries the exact claim kind and supplied values without guessing from prose.

---

## 3. Input Drawing, Assumptions, and State Deduplication

### 3.1 Deterministic PRNG

All random choices use `Temporal.generator(seed)` (mulberry32, `temporalWalk.ts:56`), guaranteeing identical sequences across Effect versions.

### 3.2 Three-Tier Value Drawing & Bounded `(input, supplied)` Pairs

For each arm's `inputSchema` and `suppliedSchema` (using narrowed Schemas from `assumptions.arms` when provided):

1. **Tier 1 — Exact finite enumeration (Row 208):**
   Call `valuesOf(schema.ast, finiteCap)` from `passes/shapeSchema.ts`, and filter every returned value through `Schema.is(schema)`.
   - Special-case `Option` wrappers (`optionInner(ast)`): enumerate `[Option.none(), ...innerValues.map(Option.some)]` when the inner AST is finite within `finiteCap - 1`.
   - Handle `Option(Redacted(T))` and `NullOr(Redacted(T))` (Decision 253 forbids unwrapped `Schema.Redacted`): draw synthetic deterministic values from `T` and wrap them in `Option.some(Redacted.make(v))` / `Redacted.make(v)` alongside `Option.none()` / `null`.
2. **Tier 2 — Guard-guided boundary harvesting (pure AST walk, no solver):**
   When not exhaustively enumerated, walk `arm.when.node` (and any `phaseEdges` `When` conditions) to harvest literal constants compared against `input.*` or `supplied.*` (`eq.is`/`eq.in` -> `c`; `ord.lt`/`lte`/`gt`/`gte` -> `[c - 1, c, c + 1]`; string/array length boundaries), filtered by `Schema.is(schema)`.
3. **Tier 3 — Seeded `Arbitrary.schema` + adversarial injections:**
   Call `valuesForSchema(schema, { seed: armSeed, count: remaining, size })` from `./conformanceValues.js`. Any `arbitraryError` is surfaced in `ArmInputSummary.arbitraryError` (never swallowed).

**Bounded `(input, supplied)` Cartesian product:**
- When an arm has no `suppliedSchema`, `supplied` is `[{}]`.
- When *both* `inputSchema` and `suppliedSchema` are finite (Tier 1) and `|inputs| * |supplied| <= finiteCap`: enumerate the full Cartesian product and set `exhaustive: true`.
- Otherwise: deterministically pair/sample up to `maxInputsPerArm` `(input, supplied)` pairs (zipping harvested/adversarial values first, then seeded draws) and set `exhaustive: false`.
- `ExploreStats.exhaustiveInputs` is `true` iff *every* explored arm has `exhaustive: true` (no truncation on either input, supplied, or their product).

### 3.3 Narrowed Schemas (`Temporal.narrow` and `assumptions`)

Per row 210 D and Rule 22, per-arm narrowed Schemas are bound by typed arm reference:

```ts
/** A per-arm Schema narrowing, bound to the arm by typed reference (Rule 22). */
export interface ArmAssumption<Arm> {
  readonly arm: Arm
  readonly input: Option.Option<Schema.Top>
  readonly supplied: Option.Option<Schema.Top>
  readonly label: Option.Option<string>
}

/** At least one of `input` or `supplied` must be provided. */
export type NarrowSchemas<Input, Supplied, NI extends Input, NS extends Supplied> =
  | {
      readonly input: Schema.Codec<NI, unknown, unknown, unknown>
      readonly supplied?: Schema.Codec<NS, unknown, unknown, unknown>
      readonly label?: string
    }
  | {
      readonly input?: Schema.Codec<NI, unknown, unknown, unknown>
      readonly supplied: Schema.Codec<NS, unknown, unknown, unknown>
      readonly label?: string
    }

/**
 * Narrow an arm's input and/or supplied Schema for bounded exploration or
 * scenario generation. Compile-time checked: narrowed types must be subtypes
 * of the arm's declared `Input` and `Supplied` types.
 *
 * Throws at definition time (Rule 11) if neither `input` nor `supplied` is
 * given, or if `input` (resp. `supplied`) is passed for an arm that declares
 * no `inputSchema` (resp. `suppliedSchema`).
 */
export const narrow: <
  Arm extends { readonly name: string },
  State,
  Input,
  Emit,
  Supplied,
  NI extends Input = Input,
  NS extends Supplied = Supplied,
>(
  arm: Arm & Transition<State, Input, Emit, Supplied>,
  schemas: NarrowSchemas<Input, Supplied, NI, NS>,
) => ArmAssumption<Arm>
```

**Assumption recording:**
- Every narrowed Schema is fingerprinted (`schemaFingerprint`) and summarized deterministically (from `numberShape` / `lengthsOf` / `label`, e.g. `"int[0..5]"`).
- `ExploreStats.assumptions` and `History.Generated.assumptions` (both `Readonly<Record<string, string | number | boolean>>`) record stable keys: `'mode'`, `'start'` (when `assumptions.start` is provided), and `` `input.${tag}` `` / `` `supplied.${tag}` ``.
- `ExploreStats.assumptionDetails` carries the full structured `ReadonlyArray<AssumptionSummary>` (with target, human-readable summary, full `Digest<'schema'>`, and `exhaustive` flag).
- Passing *both* `from` and `assumptions.start` throws at definition time (Rule 11).

### 3.4 Canonical State Deduplication (`canonicalStateKey`)

Rather than relying on unexported helpers or `JSON.stringify`, `temporalExplore.ts` implements a dedicated, cycle-safe `canonicalStateKey(value, redactedIds)`:
- Tracks active objects in a `visiting: Set<object>` cycle guard (emitting `#cycle` if revisited).
- Explicitly distinguishes: `null`, `undefined`, `boolean`, `number` (`-0` vs `0`, `NaN`, `+Infinity`, `-Infinity`), `bigint`, `string`, `Date`, `RegExp`, `Option` (`none` vs `some(k)`), `HeldList` (`isHeldList(v) ? keyed:[...toArray()]`), `Set` (sorted keys), `Map` (sorted `k=>v`), arrays, and plain structs (sorted own keys).
- **Secret hygiene for `Redacted`:** When `Redacted.isRedacted(v)` is encountered, looks up `Redacted.value(v)` in an ephemeral per-run `Map<unknown, number>` (`redactedIds`), assigning a sequential token `#r0`, `#r1`, … so distinct redacted states remain distinguishable during in-process BFS while **plaintext secrets never enter any key string**.

---

## 4. Public API Surface (`@doeixd/metakit/temporal`)

All new exports live in `@doeixd/metakit/temporal` (split into modules `< 20,000` chars per rule 17). Discriminated results use `Data.TaggedEnum` to match `WalkResult` in `temporalWalk.ts`.

### 4.1 Common Options and Bounds

```ts
export interface ExploreBounds {
  /** Maximum BFS depth (admitted transitions from start). Default: 8. */
  readonly maxDepth?: number
  /** Maximum distinct reachable states kept (enforced on enqueue). Default: 500. */
  readonly maxStates?: number
  /** Maximum total reference step evaluations. Default: 5_000. */
  readonly maxSteps?: number
  /** Maximum `(input, supplied)` pairs per arm when not finitely enumerated. Default: 12. */
  readonly maxInputsPerArm?: number
  /** Maximum cardinality for exact finite enumeration via `Shape.valuesOf`. Default: 32. */
  readonly finiteCap?: number
  /** Maximum start states drawn from `assumptions.start` or accepted in `from`. Default: `Math.min(finiteCap, maxStates)`. */
  readonly maxStarts?: number
  /** Maximum dead-end witness histories to retain. Default: 16. */
  readonly maxDeadEnds?: number
}

export interface ExploreAssumptions<M extends AnyMachine> {
  /** Narrowed Schema from which to draw start states (mutually exclusive with `from`). */
  readonly start?: Schema.Codec<NoInfer<StateOf<M>>, unknown, unknown, unknown>
  /** Per-arm narrowed input/supplied Schemas, built with `Temporal.narrow(arm, ...)`. */
  readonly arms?: ReadonlyArray<ArmAssumption<NoInfer<ArmOf<M>>>>
}

export interface ExploreOptions<M extends AnyMachine> {
  readonly seed?: number
  readonly mode?: HistoryMode
  /** Explicit start states (mutually exclusive with `assumptions.start`; checked via `checkedState`). */
  readonly from?: ReadonlyArray<NoInfer<StateOf<M>>>
  /** Restrict exploration to a subset of arms (typed references, Rule 22). */
  readonly arms?: ReadonlyArray<NoInfer<ArmOf<M>>>
  /** Additional state invariants (validated up front with `hasOnlyCoreOps`, Rule 11). */
  readonly invariants?: ReadonlyArray<StatePredicateBuilder<StateOf<M>>>
  readonly assumptions?: ExploreAssumptions<M>
  readonly bounds?: ExploreBounds
}
```

### 4.2 Bounded BFS Exploration (`Temporal.explore`)

```ts
export interface AssumptionSummary {
  readonly key: string
  readonly summary: string
  readonly schemaHash: Option.Option<Digest<'schema'>>
  readonly exhaustive: boolean
}

export interface EdgeCoverage<State, Name extends string, Tag extends string> {
  readonly phase: Phase<State, Name>
  readonly message: Tag
  readonly to: Phase<State, Name>
  readonly count: number
}

export interface PhaseCoverage<State, Name extends string, Tag extends string> {
  readonly covered: ReadonlyArray<EdgeCoverage<State, Name, Tag>>
  readonly uncovered: ReadonlyArray<Omit<EdgeCoverage<State, Name, Tag>, 'count'>>
  readonly total: number
  /** Placed child machines (`Machine.lift` / `Machine.each`), matching `Machine.phaseTable`. */
  readonly children: ReadonlyArray<Placed<PhaseCoverage<unknown, string, Tag>>>
}

export interface DeadEnd<M extends AnyMachine> {
  readonly state: StateOf<M>
  readonly trace: Generated<M>
}

export interface ArmInputSummary<Tag extends string = string> {
  readonly tag: Tag
  readonly candidates: number
  readonly exhaustive: boolean
  readonly narrowed: boolean
  readonly assumption: Option.Option<string>
  readonly arbitraryError: Option.Option<string>
}

export interface ExploreStats<M extends AnyMachine> {
  readonly seed: number
  readonly statesVisited: number
  readonly stepsEvaluated: number
  readonly maxDepthReached: number
  /** True iff the BFS queue emptied before hitting `maxDepth`, `maxStates`, or `maxSteps`. */
  readonly exhausted: boolean
  /** True iff every explored arm's `(input, supplied)` product was enumerated without truncation. */
  readonly exhaustiveInputs: boolean
  readonly assumptions: Readonly<Record<string, string | number | boolean>>
  readonly assumptionDetails: ReadonlyArray<AssumptionSummary>
  readonly inputs: ReadonlyArray<ArmInputSummary<TagOf<M>>>
  /**
   * States at `depth < maxDepth` whose full arm × candidate expansion finished
   * without hitting `maxSteps` and admitted zero transitions. When
   * `exhaustiveInputs === false`, dead ends are relative to the sampled inputs.
   */
  readonly deadEnds: ReadonlyArray<DeadEnd<M>>
  /** Present when the machine has phases (`Machine.phases` or `Machine.states`). */
  readonly phaseCoverage: Option.Option<
    PhaseCoverage<StateOf<M>, PhaseNameOf<TransitionsOf<M>>, TagOf<M>>
  >
}

export type ExploreResult<M extends AnyMachine> = Data.TaggedEnum<{
  /** Shortest `Witness<M>` to the failing step (`reached: true` iff start equals `machine.start`). */
  readonly Defect: { readonly witness: Witness<M>; readonly stats: ExploreStats<M> }
  /** A caller-supplied invariant already failed at a start state (depth 0). */
  readonly StartDefect: {
    readonly start: StateOf<M>
    readonly invariantIndex: number
    readonly stats: ExploreStats<M>
  }
  /** Bounded exploration never answers `True` (row 69, rule 4). */
  readonly Unknown: { readonly stats: ExploreStats<M> }
}>

export const explore: <M extends AnyMachine>(
  machine: M,
  options?: ExploreOptions<M>,
) => Effect.Effect<
  ExploreResult<M>,
  HistorySchemaError | UnrecordableError | HistoryEncodeError
>
```

**BFS data structures:**
- Uses a flat node array with head index (`queue[head++]`, O(1) dequeue) and compact parent pointers `{ parentIndex: number | -1, command: Option.Option<SentCommand<M>>, state: StateOf<M>, depth: number }`, reconstructing a command list only when emitting a `Witness`, `Reached` trace, or `DeadEnd`.
- Enforces `visited.size < maxStates` **on enqueue**, keeping queue memory strictly bounded by `O(maxStates)`.
- Marks `witness.reached = true` only when the winning trace starts at `machine.start` (not an overridden `from` or `assumptions.start` state that differs from `machine.start`).

### 4.3 Target Reachability (`Temporal.reach`)

```ts
export type ReachResult<M extends AnyMachine> = Data.TaggedEnum<{
  readonly Reached: {
    readonly history: Generated<M>
    readonly state: StateOf<M>
    readonly depth: number
    readonly stats: ExploreStats<M>
  }
  readonly Unreached: { readonly stats: ExploreStats<M> }
}>

export const reach: <M extends AnyMachine>(
  machine: M,
  target: StatePredicateBuilder<StateOf<M>>,
  options?: Omit<ExploreOptions<M>, 'invariants'>,
) => Effect.Effect<
  ReachResult<M>,
  HistorySchemaError | UnrecordableError | HistoryEncodeError
>
```

### 4.4 Seeded Scenario Generation (`Temporal.generate`)

```ts
export interface GenerateOptions<M extends AnyMachine> extends ExploreOptions<M> {
  /** Number of seeded random-walk scenarios in addition to edge-covering traces (non-negative int). Default: 12. */
  readonly scenarios?: number
  /** Maximum entries per generated scenario (non-negative int). Default: 16. */
  readonly maxLength?: number
  /** Target fraction of refused steps alongside admitted steps (finite in [0, 1]). Default: 0.3. */
  readonly refusedRatio?: number
}

export interface GeneratedSuite<M extends AnyMachine> {
  readonly histories: ReadonlyArray<Generated<M>>
  readonly reached: Reached
  readonly phaseCoverage: Option.Option<
    PhaseCoverage<StateOf<M>, PhaseNameOf<TransitionsOf<M>>, TagOf<M>>
  >
  readonly assumptions: Readonly<Record<string, string | number | boolean>>
  readonly seed: number
}

export const generate: <M extends AnyMachine>(
  machine: M,
  options?: GenerateOptions<M>,
) => Effect.Effect<
  GeneratedSuite<M>,
  HistorySchemaError | UnrecordableError | HistoryEncodeError
>
```

The random-walk phase shares `bounds.maxSteps` as a hard total evaluation budget so `generate` can never exceed `O(maxSteps)` reference evaluations.

**Expected `History.verify` outcomes for generated traces:**
- Plain deterministic arms: `run._tag === 'Agreed'` and `identity._tag === 'Pinned'` (`History.passed === true`).
- Machines with `Opaque` arms: `run._tag === 'Agreed'` and `identity._tag === 'Unknown'` (`historyIdentity.ts`).
- Traces containing entries with redacted commands: `run._tag === 'Partial'` (`historyVerify.ts:303-310, 506-514`, so `History.passed === false` and redacted/tainted entries are reported in `skipped`).

### 4.5 History Shrinking (`Temporal.shrink`)

```ts
export interface ShrinkOptions {
  /** Maximum candidate re-evaluations during shrinking (non-negative int). Default: 200. */
  readonly maxShrinkSteps?: number
  /**
   * When `true` (default), keeps `history.start` fixed so reachability from
   * `machine.start` (`reached: true`) is preserved. Set `false` to also try
   * advancing `start` via prefix drops for local defects.
   */
  readonly preserveStart?: boolean
}

export type ShrinkableHistory<M extends AnyMachine> = Generated<M> | Witness<M>

export interface ShrinkResult<M extends AnyMachine, H extends ShrinkableHistory<M>> {
  readonly history: H
  readonly originalEntries: number
  readonly shrunkEntries: number
  readonly stepsUsed: number
  readonly exhausted: boolean
}

/**
 * Shrink a failing `Generated<M>` or `Witness<M>` history to a minimal history
 * of the same origin that still satisfies `stillFails`. Every candidate is
 * re-stepped through `History.generated` / `History.witnessTrace` so the shrunk
 * history has exact `ObservedWrite`s and valid `pins`.
 */
export const shrink: <M extends AnyMachine, H extends ShrinkableHistory<M>, R = never>(
  machine: M,
  history: H,
  stillFails: (candidate: H) => Effect.Effect<boolean, never, R>,
  options?: ShrinkOptions,
) => Effect.Effect<
  ShrinkResult<M, H>,
  HistorySchemaError | UnrecordableError | HistoryEncodeError,
  R
>
```

`Recorded<M>` is intentionally excluded from `ShrinkableHistory<M>` because `Recorded` histories may carry `previous: Option.some(...)` or stripped `Rejected` entries that cannot be re-stepped into `SentCommand`s.

### 4.6 Prover Counterexample Replay & Inductiveness Diagnosis (`Temporal.diagnose`)

```ts
/** Structural view of `Prove.MachineProofReport` (no import of `prove*` or `z3-solver`). */
export interface ProofReportInput<Tag extends string = string> {
  readonly entries: ReadonlyArray<{
    readonly tag: Tag
    readonly status: 'proved' | 'refuted' | 'undecided'
    readonly witness: Option.Option<{
      readonly before: unknown
      readonly input: unknown
      readonly supplied?: unknown
      readonly after: unknown
      readonly violated: ReadonlyArray<string>
      readonly claim?: WitnessClaim<AnyMachine>
    }>
  }>
}

/**
 * A candidate inductive fact synthesized from states reached by a bounded walk.
 * Sampled evidence only (rule 4): add to the invariant and re-run `Prove.machine`
 * to prove or refute it.
 */
export type CandidateFact<State> = Data.TaggedEnum<{
  readonly NumericRange: {
    readonly field: ReadonlyArray<string>
    readonly min: number
    readonly max: number
    readonly expr: Expr<State, boolean | null>
    readonly summary: string
  }
  readonly ObservedValues: {
    readonly field: ReadonlyArray<string>
    readonly values: ReadonlyArray<unknown>
    readonly expr: Option.Option<Expr<State, boolean | null>>
    readonly summary: string
  }
  readonly FieldPair: {
    readonly left: ReadonlyArray<string>
    readonly right: ReadonlyArray<string>
    readonly relation: 'equal' | 'lte' | 'gte' | 'observed-pairs'
    /** Distinct observed pairs, capped at `maxObservedValues`. */
    readonly pairs: ReadonlyArray<readonly [unknown, unknown]>
    readonly expr: Option.Option<Expr<State, boolean | null>>
    readonly summary: string
  }
}>

export type ArmDiagnosis<M extends AnyMachine> = Data.TaggedEnum<{
  /** Full reachable `Witness<M>` from `machine.start` (`reached: true`). */
  readonly Defect: { readonly arm: TagOf<M>; readonly witness: Witness<M> }
  /** 1-step `Witness<M>` starting at unreached `before` (`reached: false`) + candidate facts. */
  readonly NotInductive: {
    readonly arm: TagOf<M>
    readonly witness: Witness<M>
    readonly before: StateOf<M>
    readonly candidates: ReadonlyArray<CandidateFact<StateOf<M>>>
  }
  /** Counterexample failed to reproduce at the reference (rule 24: not a witness). */
  readonly Unreplayed: { readonly arm: TagOf<M>; readonly reason: string }
}>

export interface DiagnosisReport<M extends AnyMachine> {
  readonly arms: ReadonlyArray<ArmDiagnosis<M>>
  readonly stats: ExploreStats<M>
  /**
   * Formats the report using the redacting codec (never raw `JSON.stringify(before)`),
   * and explicitly distinguishes `"unreachable (exhaustive walk)"` from
   * `"not reached within bounds"` when `stats.exhausted === false`.
   */
  readonly format: () => string
}

export const diagnose: <M extends AnyMachine>(
  machine: M,
  proof: ProofReportInput<TagOf<M>>,
  options?: ExploreOptions<M> & {
    readonly maxObservedValues?: number
    readonly maxObservedPairs?: number
    readonly maxPathDepth?: number
    readonly maxFields?: number
  },
) => Effect.Effect<
  DiagnosisReport<M>,
  HistorySchemaError | UnrecordableError | HistoryEncodeError
>
```

**Semantics of `Temporal.diagnose`:**
- **Claim derivation when `witness.claim` is omitted:** If a caller supplies a `ProofReportInput` without `claim`, `diagnose` steps `(before, input, supplied)` once via `stepObserved`: `Why.Invalid` with `origin: 'Write' | 'Selection'` derives `StateInvariant`; an admitted step breaking `arm.ensures` derives `Ensures`; otherwise the arm is classified as `Unreplayed`.
- **Reachable defect upgrade:** If the bounded BFS finds *any* reachable defect on a refuted arm (whether at the solver's exact `before` state or another reachable state), that arm is classified as `Defect` with the shortest reachable `Witness<M>` (`reached: true`).
- **Error channel:** `WitnessError` is caught per arm and turned into `Unreplayed`, so `diagnose` never aborts the whole report on a single non-replaying solver model.

---

## 5. Shrinking Strategy in Detail

Because entries are stateful, `Temporal.shrink` shrinks `(start, commands)` and rebuilds every candidate through `History.generated` / `History.witnessTrace` before evaluating `stillFails(candidate)`. Every rebuild attempt — including candidates that fail `History.witnessTrace` with `WitnessError` (because the claim no longer stands) — decrements `maxShrinkSteps`.

### Four Deterministic Phases (Bounded by `maxShrinkSteps`)

1. **Phase 1 — Prefix binary search:** Binary-search for the shortest failing prefix `commands[0..mid]` (O(log n)).
2. **Phase 2 — Delta debugging (`ddmin`) on entries:** Try removing contiguous chunks of size `n/2`, `n/4`, …, `1`, committing each shorter failing sequence.
3. **Phase 3 — Start advancement (only when `preserveStart: false`):** Try dropping leading entries by advancing `start` to the intermediate state reached after entry `k`. Disabled by default so reachability witnesses remain anchored at `machine.start`.
4. **Phase 4 — Lazy, depth-bounded Schema-guided value shrinking:**
   For each remaining entry's `input` and `supplied` values, a lazy generator `shrinkValue(value, ast, depth)` with `MAX_SHRINK_DEPTH = 16` yields strictly simpler candidates one at a time (never eagerly materializing a combinatorially large tree):
   - **Numbers:** `0`, schema min/max bound closer to 0, `Math.trunc(x / 2)`, step toward 0.
   - **Strings:** `""`, prefix of `minLength`, halved prefix.
   - **Arrays:** `[]`, single-element removal, shrunk elements.
   - **Options:** `Option.none()`, shrunk inner `Some` value.
   - **Structs:** shrink each field lazily one at a time.
   - **Redacted values:** atomic (never shrunk).
   Each yielded candidate is filtered by `Schema.is(armSchema)`, rebuilt via the reference, and kept if `stillFails` returns `true`.

### Regression-Test Workflow

```ts
const authored = History.adopt(shrunk.history)       // drops pins, locks exact expectations
const json = yield* History.encode(machine, authored) // redaction-safe JSON for test/fixtures/
```

---

## 6. Candidate Inductive Fact Synthesis (Row 69)

When `Temporal.diagnose` finds a refuted arm whose `before` state was not reached by BFS, it inspects the reached states `R`:
- **Empty guard:** If `R.length === 0`, return `[]` (no candidates).
- **Bounded, cycle-safe leaf extraction:** Walk `SchemaAST.toType(machine.stateSchema.ast)` with a `visiting: Set<SchemaAST.AST>` cycle guard (handling `Schema.Suspend`), `maxPathDepth` (default `8`), and `maxFields` (default `64`).
- **Two-layer redaction exclusion:** Exclude any path overlapping `collectRedactedPaths(SchemaAST.toType(machine.stateSchema.ast), [])` (`historyFlow.ts:28`) **and** skip any field where a runtime value contains a live `Redacted` (defense-in-depth).
- **Candidate families (all must hold for every `s ∈ R` and fail for `before`):**
  1. **`NumericRange`:** For each numeric leaf path `p` where `∀ s ∈ R. Number.isFinite(s[p])`: compute `[min, max]`. If `!Number.isFinite(before[p]) || before[p] < min || before[p] > max`, emit `min <= p && p <= max`.
  2. **`ObservedValues`:** For each leaf path `p` with `|V_p| <= maxObservedValues` (default `16`) and `before[p] ∉ V_p`: emit `ObservedValues` with `V_p` and `Eq.oneOf(path, V_p)` (`packages/metakit/src/ops/eq.ts:175`) when all values are primitive literals.
  3. **`FieldPair`:** For each pair `(p, q)` (`p < q`, capped at `maxObservedPairs` = `64` pairs total), with `pairs` capped at `maxObservedValues`:
     - `'equal'` (`Eq.is(pathP, pathQ)`) when `∀ s ∈ R. Object.is(s[p], s[q])` and `!Object.is(before[p], before[q])`.
     - `'lte'` (`Ord.lte(pathP, pathQ)`) / `'gte'` (`Ord.gte(pathP, pathQ)`) when both are finite numbers for all `s ∈ R` and `before` breaks the ordering.
     - `'observed-pairs'` when distinct pairs `<= maxObservedValues` and `(before[p], before[q])` is absent.

### Walkthrough: The Two-Counter Done-When Example

- State `{ x: Int[0..5], y: Int[0..5] }`, start `{ x: 0, y: 0 }`, `Step` with guard `x < 5 && y < 5` writing `x: x + 1, y: y + 1`, invariant `x === 2 => y === 2`.
- `Prove.machine` alone reports `refuted` (e.g. `before: { x: 1, y: 0 }`).
- `Temporal.diagnose` runs BFS from `{ x: 0, y: 0 }`: reaches 6 states `(0,0)..(5,5)` with `exhausted: true`, `exhaustiveInputs: true`; reports `NotInductive` with 1-step `Witness` (`reached: false`) and `FieldPair` (`relation: 'equal'`, `expr: Some(Eq.is(s.x, s.y))`, `pairs: [[0,0], ..., [5,5]]`).
- Adding `Eq.is(s.x, s.y)` to the state Schema's invariant makes `Prove.machine` return `proved`.

---

## 7. Threat Model, Bounds, and Security

1. **Resource exhaustion:** Every loop and generator has an explicit finite bound validated at definition time (Rule 11): `maxDepth`, `maxStates`, `maxSteps`, `maxInputsPerArm`, `finiteCap`, `maxStarts`, `maxDeadEnds`, `scenarios`, `maxLength`, `refusedRatio` (finite in `[0, 1]`), `maxShrinkSteps`, `MAX_SHRINK_DEPTH` (`16`), `maxObservedValues`, `maxObservedPairs`, `maxPathDepth`, `maxFields`. BFS enforces `visited.size <= maxStates` on enqueue with O(1) dequeue and compact parent pointers.
2. **Secret leakage (`Schema.Redacted`):**
   - `History.schema(machine)` is validated up front (refusing unwrapped `Redacted`, redacted map keys/set members, and secret-to-plain flows).
   - `canonicalStateKey` maps distinct `Redacted.value` entries to ephemeral per-run IDs (`#r0`, `#r1`, …) — plaintext secrets never enter key strings.
   - Redacted paths are excluded from `CandidateFact` synthesis both statically (`collectRedactedPaths`) and dynamically.
   - `DiagnosisReport.format()` formats `before` through the redacting codec, never raw `JSON.stringify`.
3. **Brand forgery:** `@doeixd/metakit/temporal` has no access to `brandHistory`. `History.generated` and `History.witnessTrace` enforce `checkedState(start)`, `Object.hasOwn`, `isClientArm`, step-1 refusal rejection, `reached: true` equality with `machine.start`, core-op `Predicate` checks, and `History.Foreign` pinning.
4. **Trust domain:** Stage 1 scope matches Decision 253 (application's own trust domain: tests, dev tools, CI).

---

## 8. §4.3 Admission and Cost

- **Why existing APIs cannot do it:** `Temporal.walk` permutes author-supplied closures; `conformanceValues.ts` draws single values; `Prove.machine` proves single steps with Z3 and cannot determine reachability or synthesize inductive candidates.
- **Consumers:** (1) W12 item 16 tests (§5.2 dialog, two-counter inductiveness); (2) W12 items 13 & 14 cross-runner agreement harnesses; (3) W12 item 65 mutant killing; (4) W11 dogfood builds.
- **Reader / bundle cost:** 0 bytes on production pages; 0 SQL or solver dependencies added to `@doeixd/metakit/temporal`.
- **Module split (rule 17, `< 20,000` chars each):**
  - `historyBuild.ts` (~280 lines): `History.generated`, `History.witnessTrace`, shared `Foreign` + `Unobservable` stepping.
  - `temporalInputs.ts` (~260 lines): `narrow`, 3-tier input drawing, bounded `(input, supplied)` pairing, assumption summaries.
  - `temporalExplore.ts` (~360 lines): `canonicalStateKey`, bounded BFS with parent pointers & enqueue cap, dead ends, phase coverage, `explore`, `reach`.
  - `temporalGenerate.ts` (~260 lines): `generate` (budgeted edge-covering + seeded walks) and `shrink` (4-phase lazy shrinker).
  - `temporalDiagnose.ts` (~260 lines): `diagnose`, cycle-safe `CandidateFact` synthesis, redacted `format`.
  - `prove/witness.ts` & `prove/transition.ts` (~40 lines): `supplied` and `claim` on `Replay` / `WitnessReport`.
- **What would remove or widen it:** If a future symbolic model checker (row 69's condition) subsumes bounded BFS for large state spaces, `ExploreResult` and `History.Witness<M>` stay unchanged while a solver-backed engine plugs in beside it.

---

## 9. Phased Implementation, Test, and Mutation Plan

### Phase 1: Checked History Doors, Package Wiring & Prover Witness Metadata
- Add `History.generated` and `History.witnessTrace` in `historyBuild.ts` (with all 6 gatekeeper checks from §2), refactor `History.witness` onto `witnessTrace`, wire `./history` export in `package.json`, and add `./history` + `./temporal` closure assertions in `test/entry-closures.test.ts`.
- Add `supplied` and `claim` to `Replay` and `WitnessReport` in `prove/witness.ts` and `prove/transition.ts`.
- Tests: unit + type tests confirming invalid `start`, unknown/non-client arm, step-1 refusal, forged `reached: true`, non-core-op `Predicate`, and non-finite `seed`/`bounds` are all rejected; `History.Foreign` pins match `History.verify`.

### Phase 2: Input Drawing & Narrowing (`temporalInputs.ts`)
- Implement `Temporal.narrow`, `Shape.valuesOf` (with `Option` and `Option(Redacted)` handling), guard-constant harvesting, `./conformanceValues.js` fallback, bounded `(input, supplied)` pairing, and `AssumptionSummary`.
- Tests: finite int `[0..5]` enumerated exhaustively and recorded; Cartesian product truncation sets `exhaustive: false`; type tests reject widened Schema, empty `{}`, or foreign arm.

### Phase 3: Bounded BFS Exploration & Reachability (`temporalExplore.ts`)
- Implement `canonicalStateKey`, `Temporal.explore`, and `Temporal.reach`.
- Tests: defect 3 Messages deep -> shortest `Witness<M>` verifying via `History.verify`; target 3 Messages deep -> shortest `Generated<M>` verifying via `History.verify`; narrowed input `0..5` recorded; machine with no `start` refused by name; `from` + `assumptions.start` rejected; opaque arm walked (verifies with `Agreed` + `Unhashable`); frontier states at `maxDepth` never misreported as `deadEnds`.

### Phase 4: Seeded Scenario Generation & Shrinking (`temporalGenerate.ts`)
- Implement `Temporal.generate` and `Temporal.shrink`.
- Tests: §5.2 dialog yields admitted and refused `Generated<M>` sequences covering `Machine.phaseTable`, verifying via `History.verify`; `Temporal.shrink` shrinks noisy failing sequences within `maxShrinkSteps` (lazy Phase 4) to a minimal `History` that verifies and round-trips through `History.adopt` + `History.encode` + `History.decode`.

### Phase 5: Prover Inductiveness Diagnosis (`temporalDiagnose.ts`)
- Implement `Temporal.diagnose` and `CandidateFact` synthesis.
- Tests: two-counter done-when (`x`, `y` 0..5, `x === 2 => y === 2` -> `NotInductive`, 6 states, `exhausted: true`, `x == y` + observed pairs candidate; adding `Eq.is(s.x, s.y)` makes `Prove.machine` prove it); reachable defect upgrades to `Defect` (`reached: true`); non-replaying witness -> `Unreplayed`; redacted field excluded from `CandidateFact` and `DiagnosisReport.format()`; recursive `Schema.Suspend` state does not stack-overflow.

### Mutation Spec (`packages/metakit/test/temporal-explore.mutations.ts`)
Must kill at minimum:
1. Dropping the visited-state deduplication check in BFS (item 16 done-when).
2. Skipping an arm during BFS expansion (item 16 done-when).
3. Changing BFS head-index FIFO dequeue to LIFO pop — killed by shortest-trace length assertion.
4. Dropping `Schema.is` filtering on `Shape.valuesOf` results.
5. Dropping assumption recording from `Generated.assumptions`.
6. Skipping `stillFails` check, reference re-stepping, or budget decrement in `Temporal.shrink`.
7. Allowing a redacted field into `CandidateFact` synthesis or `DiagnosisReport.format()`.
8. Skipping the `start` presence check, `checkedState(start)`, or `reached: true` start-equality check.
9. Reporting a `depth === maxDepth` frontier state as a `DeadEnd`.

---

## 10. Proposed Decision Row

**Question.** How generated scenarios, bounded reachability checks, history shrinking, and prover inductiveness diagnosis are built on `History<M>` (W12 item 16; rows 69, 137, 208, 209, 210, 253).

**Decision.**
1. **One engine in `@doeixd/metakit/temporal`, zero new trace formats.** `Temporal.explore`, `Temporal.reach`, `Temporal.generate`, `Temporal.shrink`, and `Temporal.diagnose` all emit branded `History.Generated<M>` and `History.Witness<M>` values, importing `./conformanceValues.js` directly so `@doeixd/metakit/temporal` stays free of SQL and the solver (rule 10).
2. **Checked stepping doors on `@doeixd/metakit/history` (rule 23).** `History.generated` and `History.witnessTrace` validate `History.schema(machine)`, `checkedState(start)`, arm membership/mode, step-1 refusals, finite metadata, core-op `Predicate` claims, `reached: true` equality with `machine.start`, and `History.Foreign` pinning before branding, preserving Decision 253's unforgeable `Made` brand.
3. **Bounded, deterministic input drawing and BFS.** Finite `(input, supplied)` products within `finiteCap` are enumerated via `Shape.valuesOf` (row 208) filtered by `Schema.is`; larger/infinite Schemas use guard-constant harvesting plus seeded `./conformanceValues.js`, bounded by `maxInputsPerArm` and `maxSteps`, with enqueue-capped BFS and secret-safe `canonicalStateKey`.
4. **Typed-reference narrowing (rule 22).** `Temporal.narrow(arm, { input?, supplied? })` requires at least one narrowed subtype Schema, validates arm schema presence at definition time, and records assumptions in both `ExploreStats` and `Generated.assumptions`.
5. **Inductiveness diagnosis without importing the solver.** `Temporal.diagnose` reads `MachineProofReport` structurally, classifies refuted arms as `Defect` (`reached: true`), `NotInductive` (`reached: false` + cycle-safe, redaction-free sampled-evidence `CandidateFact`s using `Eq.oneOf`/`Eq.is`/`Ord.lte`/`Ord.gte`), or `Unreplayed` (rule 24).
6. **Reference-replayed lazy shrinking.** `Temporal.shrink` operates on `Generated<M> | Witness<M>` in four bounded phases with lazy depth-capped value shrinking, re-stepping every candidate through the reference so shrunk histories always verify via `History.verify` and adopt cleanly via `History.adopt`.
