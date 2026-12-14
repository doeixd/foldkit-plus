# W12 Item 16: Generated Scenarios as History — Design Note

**Status:** Design proposal (not yet built).
**Workstream:** [W12 item 16](./metakit/workstreams/W12/item-16.md) (sharpened by [row 208](./metakit/decisions/208.md), [row 209](./metakit/decisions/209.md), [row 210](./metakit/decisions/210.md), [row 137](./metakit/decisions/137.md), and [row 253](./metakit/decisions/253.md) / W12 item 63).
**Stage:** Stage 1 (`@doeixd/metakit/temporal`, with two small checked constructors in `@doeixd/metakit/history` and `supplied`/`claim` fields on `Prove`'s `WitnessReport` already specified by row 253).

---

## 0. Problem Statement

Today, MetaKit has:
- **Single-step proofs** (`@doeixd/metakit/prove`): proves one transition at a time from *any* state the Schema admits. It does not know which states are reachable from `machine.start`, so an invariant that holds on every reachable state but fails on an unreachable state is reported as *refuted* identically to a real defect.
- **Closure interleaving walks** (`Temporal.walk` in `packages/metakit/src/temporalWalk.ts`): permutes hand-written steps, but generates nothing from a machine's own arms, guards, or Schemas.
- **One portable step-sequence format** (`@doeixd/metakit/history`, decided in row 253): `History<M>` with four origins (`Recorded`, `Authored`, `Generated`, `Witness`), pinned hashes, redaction-safe wire Schemas, `History.replay`, `History.cut`, `History.adopt`, and `History.verify(machine, history, runner, { budget })`.

What is missing is the engine that **explores a machine's reachable state space and produces `History<M>` values**:
1. **Bounded safety checking** (row 69): breadth-first exploration from `start` that finds the shortest defect trace as a `History.Witness<M>`, reports dead-end states, and measures phase-table edge coverage.
2. **Target reachability** (row 210 D): finds the shortest `History.Generated<M>` that reaches a state satisfying a predicate.
3. **Seeded scenario generation and shrinking**: generates admitted and refused `History.Generated<M>` sequences covering the machine's phase-by-message table (serving as the oracle for W12 items 13, 14, and 65), and shrinks any failing `History<M>` to a minimal, replayable regression test.
4. **Prover counterexample replay and inductiveness diagnosis** (rows 69 & 137): exports refuted arms of `Prove.machine` as replayable `History.Witness<M>` values (rule 24), separates *reachable defects* from *non-inductive invariants*, and synthesizes candidate inductive facts (sampled evidence, rule 4) from reached states.

---

## 1. One Idea, Four Capabilities

**One idea explains the whole design:** *bounded state-space exploration over the reference evaluator, emitting branded `History<M>` values.*

Every capability is a projection of one deterministic, bounded exploration engine:
- **BFS frontier** (depth-ordered, visited-state deduplicated) guarantees that the first defect or target state discovered yields a **shortest** trace.
- **Schema-driven input drawing** enumerates small finite input Schemas exhaustively via `Shape.valuesOf` (row 208) and falls back to seeded `Arbitrary.schema` + adversarial injections + guard-constant harvesting otherwise.
- **Zero new trace formats** (row 209): every trace emitted is a branded `History.Generated<M>` or `History.Witness<M>` constructed through `@doeixd/metakit/history`'s checked reference-stepping doors, so every trace immediately works with `History.verify` (on the reference, compiled JS, and SQL runners), `History.replay`, `History.cut`, `History.adopt`, and `History.encode`.
- **Zero solver dependency** (rule 10): the entire engine lives in `@doeixd/metakit/temporal`, whose import closure excludes SQL, Drizzle, `prove*` / `z3-solver`, and `storeCheck`.

### Alignment with W12 Item 66 and Decision 253

W12 item 16's earlier text (2026-12-04) described a defect as "a reached state fails the state Schema". Since W12 item 66 landed (row 215/226), `evaluateStep` / `Transition.step` never returns an invalid state: when an arm's guard passes and its writes produce a state violating `stateSchema`, the step is refused at the `Written` stage with `Why.Invalid({ origin: 'Write' | 'Selection', at })`.

Decision 253 (`packages/metakit/src/historyTypes.ts`) already models all three defect kinds in `WitnessClaim<M>`:
1. **`StateInvariant { at, origin: 'Write' | 'Selection' }`**: an arm's guard passed, its writes ran, and `Written` refused the resulting state. (Step-1 `Input` / `Supplied` refusals are normal rejected inputs, *not* machine defects.)
2. **`Ensures { arm }`**: an arm was admitted, and its `ensures` postcondition evaluated to `false`, `null`, or a refusal over `{ state, input, supplied, next }`.
3. **`Predicate { expr }`**: an arm was admitted, and a caller-supplied `StatePredicate<M>` evaluated to `false`, `null`, or a refusal on `next`.

Note an important edge case from `packages/metakit/src/historyCodec.ts`: a `Witness<M>` must have at least one entry (`entries.length >= 1`). If a caller-supplied invariant already fails on a `start` state (depth 0), exploration reports a dedicated `StartDefect` outcome rather than minting an unencodable 0-entry `Witness`.

---

## 2. Synergy, Module Boundaries, and Plan Rules

| Rule / Constraint | How this design satisfies it |
|---|---|
| **Rule 1 (One reference)** | All stepping runs through `stepObserved` / `Transition.step` (with `History.Foreign` for foreign ops). Opaque arms are walked naturally because the reference runs them. |
| **Rule 4 (Evidence provenance)** | `ExploreReport` never answers `True` (only `False` with a verified `Witness`, or `Unknown` with counts and `exhausted`). Candidate inductive facts are explicitly tagged as sampled evidence. |
| **Rule 10 (No solver needed)** | Everything lives in `@doeixd/metakit/temporal`. `Temporal.diagnose` reads `MachineProofReport` structurally (type-only / duck-typed interface), never importing `prove*` or `z3-solver`. |
| **Rule 11 (Definition vs data errors)** | Missing `start` (when no `from` / `assumptions.start` is given), an arm belonging to another machine, duplicate arm assumptions, or invalid bounds throw at definition time. Runtime failures (unrecordable writes, schema violations) return typed `Result` / `Effect` errors. |
| **Rule 22 (Typed references, no magic strings)** | Arms are always passed by typed reference (`machine.transitions.Transfer`), never string tags. Per-arm narrowed Schemas use `Temporal.narrow(arm, { input?, supplied? })` with compile-time subtype checking. Phase coverage carries `Phase<State, Name>` and arm references. |
| **Rule 23 (One base, one door)** | `@doeixd/metakit/temporal` imports only public exports of `@doeixd/metakit/history`, `@doeixd/metakit/machine`, `@doeixd/metakit/path`, `@doeixd/metakit/conformance`, etc. It never imports `historyTypes.ts` to call `brandHistory`. |
| **Rule 24 (Witnesses must replay)** | Every `Witness<M>` and `Generated<M>` is minted by re-running its commands through the reference inside `@doeixd/metakit/history`. A prover counterexample that does not fail at the reference is refused (`WitnessError`). |
| **Rule 26 (Values never import readers)** | `Machine`, `Transition`, and `History` types stay pure values. Exploration, generation, shrinking, and diagnosis are standalone reader functions in `@doeixd/metakit/temporal`. |
| **Entry closures** | `@doeixd/metakit/history` does NOT import `temporal*`. `@doeixd/metakit/temporal` keeps its existing `entry-closures.test.ts` exclusion list (`sql`, `drizzle`, `solver`, `storeCheck`). |

### Sanctioned `@doeixd/metakit/history` Doors (Rule 23 + Decision 253 Security)

Currently `history.ts` has no public constructor for `Generated<M>`, and `History.witness` only constructs 1-entry `Witness<M>` values. Exposing `brandHistory` directly would violate Decision 253's security guarantee (allowing arbitrary fabricated `ObservedWrite`s).

Instead, `@doeixd/metakit/history` adds two **checked stepping constructors** that share `historyRecord.ts`'s `stepObserved` + redaction + `computePins` pipeline:

```ts
/** Input command for building a `Generated` or multi-entry `Witness` history. */
export type StepCommand<M extends AnyMachine> = SentCommand<M>

/**
 * Execute `commands` from `start` through the reference evaluator, recording
 * exact `ObservedWrite`s and emitted records, pinning the used arms, and
 * branding the result as `Generated<M>`.
 *
 * Validates `History.schema(machine)` up front. Foreign ops come from
 * `History.Foreign` in context (if any).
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

**Why this is the right design:**
- Preserves the `Made` brand's invariant: *no caller can ever mint a branded `Generated<M>` or `Witness<M>` whose outcomes did not come from running the reference.*
- Eliminates all duplicated stepping, redaction-fallback, and pinning logic between `historyRecord.ts` and `temporal`.
- Keeps `History.witness` (1-step prover counterexample) as a thin wrapper over `witnessTrace`.

### Prerequisite in `@doeixd/metakit/prove` (Already Recorded in Decision 253)

`packages/metakit/src/prove/witness.ts`'s `Replay` and `WitnessReport` currently carry `{ before, input, after, violated, reproducer }`. Decision 253 already specifies adding:
- `supplied: unknown` (default `{}` when the arm has no `suppliedSchema`), and
- `claim`: the structured claim kind that failed (`StateInvariant`, `Ensures`, or `Predicate`), so `History.witness` and `Temporal.diagnose` do not have to guess the claim from prose in `violated`.

---

## 3. Input Drawing, Assumptions, and State Deduplication

### 3.1 Deterministic PRNG

All random choices use `Temporal.generator(seed)` (mulberry32, already exported by `packages/metakit/src/temporalWalk.ts:56`). Effect's `Random.withSeed` is intentionally *not* used because its sequence is not guaranteed stable across Effect versions, whereas a `Generated<M>` history's `seed` must reproduce identically across upgrades.

### 3.2 Three-Tier Value Drawing for Inputs and Supplied Values

For each arm's `inputSchema` (and `suppliedSchema`, if present) — using the narrowed Schema from `assumptions.arms` when provided — we build a deterministic, deduplicated candidate list bounded by `maxInputsPerArm`:

1. **Tier 1 — Exact finite enumeration (Row 208):**
   Call `valuesOf(schema.ast, finiteCap)` from `passes/shapeSchema.ts`.
   - If `Values.$is('Finite')`: filter every returned value through `Schema.is(schema)` (necessary because `valuesOf` documents that it may include values refused by custom/refinement checks, and does not open `Option` declarations).
   - Special-case `Option` wrappers (`optionInner(ast)`): enumerate `[Option.none(), ...innerValues.map(Option.some)]` when the inner AST is finite within `finiteCap - 1`, so `Schema.Option(Schema.Boolean)` is still enumerated exhaustively!
   - Record `exhaustive: true` for this arm when the schema is fully enumerated without hitting `finiteCap` or unopenable declarations.
2. **Tier 2 — Guard-guided boundary harvesting (pure AST walk, no solver):**
   When an arm is not exhaustively enumerated, walk `arm.when.node` (and any `phaseEdges` `When` conditions) to harvest literal constants compared against `input.*` or `supplied.*`:
   - Equality / membership (`eq.is`, `eq.in`): harvest the literal `c`.
   - Ordering (`ord.lt`, `ord.lte`, `ord.gt`, `ord.gte`): for numeric literals `c`, harvest `[c - 1, c, c + 1]` (or `c` and adjacent steps for floats).
   - String length / array count comparisons: harvest boundary-length strings/arrays where constructible.
   - Filter every harvested candidate through `Schema.is(schema)`.
   This directly unlocks guarded edges (e.g., threshold checks, exact phase/mode tokens) that blind random sampling would miss.
3. **Tier 3 — Seeded `Arbitrary.schema` + adversarial injections:**
   Call `valuesForSchema(schema, { seed: armSeed, count: remaining, size })` (reusing `conformanceValues.ts`: `examples` annotations, seeded `Arbitrary.schema`, `numericCheckBounds`, and row-78 adversarial shape injections).
   - If `Arbitrary.schema` fails (reported in `arbitraryError`), do not silently swallow it: record the warning in the report's `inputCoverage` for that arm so the caller knows sampling was degraded.
   - If `Redacted` fields appear in an arm's input/supplied Schema, draw from the inner Schema and wrap with `Redacted.make(v)` (synthetic deterministic test placeholders only; never real secrets).

### 3.3 Narrowed Schemas (`assumptions`)

Per row 210 D, exploration and generation accept narrowed Schemas for `start` and for individual arms:

```ts
/** A per-arm Schema narrowing, bound to the arm by typed reference (Rule 22). */
export interface ArmAssumption<State> {
  readonly arm: Transition<State, any, any, any>
  readonly input: Option.Option<Schema.Top>
  readonly supplied: Option.Option<Schema.Top>
  readonly label: Option.Option<string>
}

/**
 * Narrow an arm's input and/or supplied Schema for bounded exploration or
 * scenario generation. Compile-time checked: narrowed types must be subtypes
 * of the arm's declared `Input` and `Supplied` types.
 */
export const narrow: <
  State,
  Input,
  Emit,
  Supplied,
  NI extends Input = Input,
  NS extends Supplied = Supplied,
>(
  arm: Transition<State, Input, Emit, Supplied>,
  schemas: {
    readonly input?: Schema.Codec<NI, unknown, unknown, unknown>
    readonly supplied?: Schema.Codec<NS, unknown, unknown, unknown>
    readonly label?: string
  },
) => ArmAssumption<State>
```

**Assumption recording:**
- Every narrowed Schema is fingerprinted (`schemaFingerprint`) and summarized deterministically (e.g. from `numberShape` / `lengthsOf` / `label`, such as `"int[0..5]"`).
- In `History.Generated<M>.assumptions` (typed `Readonly<Record<string, string | number | boolean>>`), narrowed Schemas are recorded under stable keys:
  - `'start'`: summary + interface hash prefix (when `assumptions.start` is provided)
  - `` `input.${tag}` `` / `` `supplied.${tag}` ``: summary + interface hash prefix (for each narrowed arm)
  - `'mode'`: `'host' | 'client'`
- In `ExploreReport.assumptions`, the full structured `AssumptionSummary` is also returned (including each narrowed Schema's full `Digest<'schema'>`, human-readable summary, and whether it was enumerated exhaustively).
- Every start state drawn from `assumptions.start` (or passed via `from`) is validated through `checkedState(machine.stateSchema, s, ...)` so an invalid start state fails loudly at entry.

### 3.4 Canonical State Deduplication

BFS visited-state tracking must neither collapse distinct states nor loop forever on structurally identical states:
- Compute a canonical state key using `encodeForCompare` (the `History` value codec + `canonical` JSON) **plus** an in-memory discriminator for `Redacted` values (so two states differing only inside a `Redacted` field are still distinguished during in-process BFS without writing any secret to any history or report!).
- Distinguish `-0` vs `0`, `NaN`, `Option.none()` vs `null`, `Keyed` lists, `Set`, and `Map` (handled by `History`'s value codec and `valueKey`).

---

## 4. Public API Surface (`@doeixd/metakit/temporal`)

All new exports live in `@doeixd/metakit/temporal` (re-exported from focused submodules, each under 20,000 characters per rule 17).

### 4.1 Common Options and Bounds

```ts
export interface ExploreBounds {
  /** Maximum BFS depth (number of admitted transitions from start). Default: 8. */
  readonly maxDepth?: number
  /** Maximum distinct reachable states to keep. Default: 500. */
  readonly maxStates?: number
  /** Maximum total reference step evaluations. Default: 5_000. */
  readonly maxSteps?: number
  /** Maximum candidate inputs drawn per arm when not finitely enumerated. Default: 12. */
  readonly maxInputsPerArm?: number
  /** Maximum cardinality for exact finite enumeration via `Shape.valuesOf`. Default: 32. */
  readonly finiteCap?: number
  /** Maximum dead-end witness histories to retain. Default: 16. */
  readonly maxDeadEnds?: number
}

export interface ExploreAssumptions<State> {
  /** Narrowed Schema from which to draw start states (replaces `machine.start` when given). */
  readonly start?: Schema.Codec<NoInfer<State>, unknown, unknown, unknown>
  /** Per-arm narrowed input/supplied Schemas, built with `Temporal.narrow(arm, ...)`. */
  readonly arms?: ReadonlyArray<ArmAssumption<NoInfer<State>>>
}

export interface ExploreOptions<M extends AnyMachine> {
  readonly seed?: number
  readonly mode?: HistoryMode
  /** Explicit start states (checked against `machine.stateSchema`). Overrides `machine.start`. */
  readonly from?: ReadonlyArray<NoInfer<StateOf<M>>>
  /** Restrict exploration to a subset of arms (typed references, Rule 22). */
  readonly arms?: ReadonlyArray<NoInfer<ArmOf<M>>>
  /** Additional state invariants checked at `start` and after every admitted step. */
  readonly invariants?: ReadonlyArray<StatePredicateBuilder<StateOf<M>>>
  readonly assumptions?: ExploreAssumptions<StateOf<M>>
  readonly bounds?: ExploreBounds
}
```

### 4.2 Bounded BFS Exploration (`Temporal.explore`)

```ts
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
}

export interface DeadEnd<M extends AnyMachine> {
  readonly state: StateOf<M>
  readonly trace: Generated<M>
}

export interface ArmInputSummary {
  readonly tag: string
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
  /** True iff every arm's input and supplied Schemas were enumerated completely (no sampling). */
  readonly exhaustiveInputs: boolean
  readonly assumptions: Readonly<Record<string, string | number | boolean>>
  readonly inputs: ReadonlyArray<ArmInputSummary>
  readonly deadEnds: ReadonlyArray<DeadEnd<M>>
  /** Present when the machine has phases (`Machine.phases` or `Machine.states`). */
  readonly phaseCoverage: Option.Option<PhaseCoverage<StateOf<M>, string, TagOf<M>>>
}

export type ExploreResult<M extends AnyMachine> =
  | {
      readonly _tag: 'Defect'
      /** Shortest `Witness<M>` from a start state to the failing step (`reached: true`). */
      readonly witness: Witness<M>
      readonly stats: ExploreStats<M>
    }
  | {
      readonly _tag: 'StartDefect'
      /** A caller-supplied invariant already failed at a start state (depth 0). */
      readonly start: StateOf<M>
      readonly invariantIndex: number
      readonly stats: ExploreStats<M>
    }
  | {
      readonly _tag: 'Unknown'
      /** Bounded exploration never answers `True` (row 69, rule 4). */
      readonly stats: ExploreStats<M>
    }

/**
 * Explore `machine` breadth-first from its start state(s) through the reference
 * evaluator. Finds the shortest `Witness<M>` for any `StateInvariant`, `Ensures`,
 * or caller `invariant` violation within `bounds`; otherwise answers `Unknown`
 * with visited counts, exhaustion flags, dead ends, and phase-table coverage.
 *
 * Throws at definition time if `machine` has no `start` and neither `from` nor
 * `assumptions.start` is supplied, or if any arm reference does not belong to `machine`.
 */
export const explore: <M extends AnyMachine>(
  machine: M,
  options?: ExploreOptions<M>,
) => Effect.Effect<
  ExploreResult<M>,
  HistorySchemaError | UnrecordableError | HistoryEncodeError | WitnessError
>
```

### 4.3 Target Reachability (`Temporal.reach`)

```ts
export type ReachResult<M extends AnyMachine> =
  | {
      readonly _tag: 'Reached'
      /** Shortest `Generated<M>` history reaching a state that satisfies `target`. */
      readonly history: Generated<M>
      readonly state: StateOf<M>
      readonly depth: number
      readonly stats: ExploreStats<M>
    }
  | {
      readonly _tag: 'Unreached'
      readonly stats: ExploreStats<M>
    }

/**
 * Find the shortest `History.Generated<M>` reaching a state where `target`
 * evaluates to `true`, within `bounds`.
 */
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
  /** Number of seeded random-walk scenarios to generate in addition to edge-covering traces. Default: 12. */
  readonly scenarios?: number
  /** Maximum entries per generated scenario. Default: 16. */
  readonly maxLength?: number
  /** Target fraction of refused steps to include alongside admitted steps (0..1). Default: 0.3. */
  readonly refusedRatio?: number
}

export interface GeneratedSuite<M extends AnyMachine> {
  /** Branded `Generated<M>` histories covering admitted & refused outcomes and phase edges. */
  readonly histories: ReadonlyArray<Generated<M>>
  /** Total admitted and refused entries across `histories`. */
  readonly reached: Reached
  readonly phaseCoverage: Option.Option<PhaseCoverage<StateOf<M>, string, TagOf<M>>>
  readonly assumptions: Readonly<Record<string, string | number | boolean>>
  readonly seed: number
}

/**
 * Generate a deterministic suite of `History.Generated<M>` scenarios from
 * `machine`: combines BFS edge-covering traces (aiming to cover every edge of
 * `Machine.phaseTable`) with seeded walks containing both admitted and refused
 * steps. Every returned history verifies through `History.verify`.
 */
export const generate: <M extends AnyMachine>(
  machine: M,
  options?: GenerateOptions<M>,
) => Effect.Effect<
  GeneratedSuite<M>,
  HistorySchemaError | UnrecordableError | HistoryEncodeError
>
```

### 4.5 History Shrinking (`Temporal.shrink`)

```ts
export interface ShrinkOptions {
  /** Maximum candidate re-evaluations during shrinking. Default: 200. */
  readonly maxShrinkSteps?: number
  /**
   * When `true` (default), keeps `history.start` fixed so reachability from
   * `machine.start` (`reached: true`) is preserved. Set `false` to also try
   * advancing `start` via prefix drops for local defects.
   */
  readonly preserveStart?: boolean
}

export interface ShrinkResult<M extends AnyMachine, H extends RunHistory<M>> {
  readonly history: H
  readonly originalEntries: number
  readonly shrunkEntries: number
  readonly stepsUsed: number
  readonly exhausted: boolean
}

/**
 * Shrink a failing `Generated<M>`, `Witness<M>`, or `Recorded<M>` history to a
 * minimal history that still satisfies `stillFails`. Every candidate is
 * re-stepped through the reference evaluator so the shrunk history has exact
 * `ObservedWrite`s, valid `pins`, and verifies through `History.verify`.
 */
export const shrink: <M extends AnyMachine, H extends RunHistory<M>, R = never>(
  machine: M,
  history: H,
  stillFails: (candidate: H) => Effect.Effect<boolean, never, R>,
  options?: ShrinkOptions,
) => Effect.Effect<
  ShrinkResult<M, H>,
  HistorySchemaError | UnrecordableError | HistoryEncodeError | WitnessError,
  R
>
```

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
export type CandidateFact<State> =
  | {
      readonly _tag: 'NumericRange'
      readonly field: ReadonlyArray<string>
      readonly min: number
      readonly max: number
      readonly expr: Expr<State, boolean | null>
      readonly summary: string
    }
  | {
      readonly _tag: 'ObservedValues'
      readonly field: ReadonlyArray<string>
      readonly values: ReadonlyArray<unknown>
      readonly expr: Option.Option<Expr<State, boolean | null>>
      readonly summary: string
    }
  | {
      readonly _tag: 'FieldPair'
      readonly left: ReadonlyArray<string>
      readonly right: ReadonlyArray<string>
      readonly relation: 'equal' | 'lte' | 'gte' | 'observed-pairs'
      readonly pairs: ReadonlyArray<readonly [unknown, unknown]>
      readonly expr: Option.Option<Expr<State, boolean | null>>
      readonly summary: string
    }

export type ArmDiagnosis<M extends AnyMachine> =
  | {
      readonly _tag: 'Defect'
      readonly arm: TagOf<M>
      /** Full reachable `Witness<M>` from `start` through `before` to the refuting step (`reached: true`). */
      readonly witness: Witness<M>
    }
  | {
      readonly _tag: 'NotInductive'
      readonly arm: TagOf<M>
      /** 1-step `Witness<M>` starting at the unreached `before` state (`reached: false`). */
      readonly witness: Witness<M>
      readonly before: StateOf<M>
      /** Candidate facts that hold in every reached state and fail in `before` (sampled evidence, rule 4). */
      readonly candidates: ReadonlyArray<CandidateFact<StateOf<M>>>
    }
  | {
      readonly _tag: 'Unreplayed'
      readonly arm: TagOf<M>
      /** Counterexample failed to reproduce at the reference (rule 24: not a witness). */
      readonly reason: string
    }

export interface DiagnosisReport<M extends AnyMachine> {
  readonly arms: ReadonlyArray<ArmDiagnosis<M>>
  readonly stats: ExploreStats<M>
  readonly format: () => string
}

/**
 * Given a `Prove.machine` report, run bounded BFS from `machine.start` and
 * classify every refuted arm as:
 * - `Defect` (if `before` was reached — attaching the shortest trace from `start`),
 * - `NotInductive` (if `before` was not reached — attaching the 1-step `Witness`
 *   and candidate inductive facts that hold in all reached states and fail in `before`), or
 * - `Unreplayed` (if the prover's counterexample did not reproduce at the reference).
 */
export const diagnose: <M extends AnyMachine>(
  machine: M,
  proof: ProofReportInput<TagOf<M>>,
  options?: ExploreOptions<M> & {
    readonly maxObservedValues?: number
    readonly maxObservedPairs?: number
  },
) => Effect.Effect<
  DiagnosisReport<M>,
  HistorySchemaError | UnrecordableError | HistoryEncodeError | WitnessError
>
```

---

## 5. Shrinking Strategy in Detail

Shrinking a failing `History<M>` is subtle because entries are **stateful**: removing entry `k` changes the state seen by entry `k + 1`, so naive array slicing would leave stale `ObservedWrite`s that fail `History.verify`.

Therefore, `Temporal.shrink` shrinks the **command sequence** `(start, commands)` and rebuilds each candidate through `History.generated` / `History.witnessTrace` (running the reference evaluator) before testing `stillFails(candidate)`.

### Four Deterministic Phases (Bounded by `maxShrinkSteps`)

1. **Phase 1 — Prefix binary search:**
   If the failure occurs at an earlier prefix `commands[0..mid]`, binary-search for the shortest failing prefix. (O(log n) steps; immediately eliminates trailing noise.)
2. **Phase 2 — Delta debugging (`ddmin`) on entries:**
   Try removing contiguous chunks of size `n/2`, `n/4`, ..., down to `1` entry. Whenever removing a chunk produces a valid history that satisfies `stillFails`, commit to the shorter command list and restart at the current granularity.
3. **Phase 3 — Start advancement (only when `preserveStart: false`):**
   Try dropping leading entries by advancing `start` to the state reached after entry `k` (equivalent to `History.cut`). Disabled by default (`preserveStart: true`) so reachability witnesses always start at `machine.start`.
4. **Phase 4 — Schema-guided value shrinking on remaining commands:**
   For each remaining entry's `input` and `supplied` values, generate strictly simpler candidates admitted by `Schema.is(armSchema)`:
   - **Numbers:** `0`, schema minimum/maximum bound (if closer to 0), halving toward 0 (`Math.trunc(x / 2)`), `x - 1` / `x + 1` toward 0.
   - **Strings:** `""`, prefix of `minLength`, halving length.
   - **Arrays:** `[]`, single-element removal (`ddmin`), shrinking elements.
   - **Options:** `Option.none()`, shrinking inner `Some` value.
   - **Records / Structs:** shrinking each field independently.
   - **Redacted values:** never shrunk (or treated as opaque atomic tokens).
   Every candidate is filtered by `Schema.is(armSchema)`, re-stepped through the reference, and kept if `stillFails` holds.

### Regression-Test Workflow

Once `Temporal.shrink` returns a minimal `Witness<M>` or `Generated<M>`:
```ts
const authored = History.adopt(shrunk.history)       // drops pins, locks exact expectations
const json = yield* History.encode(machine, authored) // redaction-safe JSON for test/fixtures/
```
Later, in CI, `History.decode` + `History.verify(machine, decoded, runner, { budget })` replays it verbatim against the reference, `Compile.runner`, and `Sql.runner`.

---

## 6. Candidate Inductive Fact Synthesis (Row 69)

When `Temporal.diagnose` finds a refuted arm whose `before` state was *not* reached by the bounded BFS walk, it inspects the set of reached states `R` (excluding any field with a `Redacted` ancestor — secrets never enter candidate facts) and collects facts that hold for **every** `s ∈ R` and **fail** for `before`:

1. **Numeric field range (`NumericRange`):**
   For each numeric leaf path `p` in `machine.stateSchema`:
   - Compute `min = min_{s ∈ R} s[p]` and `max = max_{s ∈ R} s[p]`.
   - If `before[p] < min || before[p] > max` (or `Number.isNaN(before[p])`), emit `min <= p && p <= max` as a core-op `Expr<State, boolean | null>`.
2. **Observed single-field values (`ObservedValues`):**
   For each leaf path `p` where the number of distinct observed values `|V_p| <= maxObservedValues` (default `16`):
   - If `before[p] ∉ V_p`, emit `ObservedValues` with `V_p` (and `Eq.in_(path, V_p)` when all values are primitive literals).
3. **Observed field pairs (`FieldPair`):**
   For each pair of leaf paths `(p, q)` (`p < q`, capped at `maxObservedPairs` = `64` pairs total to avoid quadratic blowup on wide states):
   - If `∀ s ∈ R. Object.is(s[p], s[q])` and `!Object.is(before[p], before[q])`: emit `relation: 'equal'` with `expr: Option.some(Eq.is(pathP, pathQ))`!
   - Else if both are numeric and `∀ s ∈ R. s[p] <= s[q]` and `!(before[p] <= before[q])`: emit `relation: 'lte'` with `expr: Option.some(Ord.lte(pathP, pathQ))`.
   - Else if both are numeric and `∀ s ∈ R. s[p] >= s[q]` and `!(before[p] >= before[q])`: emit `relation: 'gte'` with `expr: Option.some(Ord.gte(pathP, pathQ))`.
   - Else if the distinct observed pairs `|(s[p], s[q])| <= maxObservedValues` and `(before[p], before[q])` is not among them: emit `relation: 'observed-pairs'` with the observed pair list (and disjunction-of-conjunctions `Expr` when small and primitive).

### Walkthrough: The Two-Counter Done-When Example

- State: `{ x: Int[0..5], y: Int[0..5] }`, start `{ x: 0, y: 0 }`, one transition `Step` with guard `x < 5 && y < 5` writing `x: x + 1, y: y + 1`.
- Invariant on state Schema: `x === 2 => y === 2`.
- `Prove.machine` alone reports **`refuted`** (e.g. `before: { x: 1, y: 0 }` -> `after: { x: 2, y: 1 }`).
- `Temporal.diagnose(machine, proof)` runs BFS from `{ x: 0, y: 0 }`:
  - Reaches exactly 6 states: `(0,0), (1,1), (2,2), (3,3), (4,4), (5,5)`, with `exhausted: true`, `exhaustiveInputs: true`.
  - `{ x: 1, y: 0 }` is not among the 6 reached states.
  - Reports `NotInductive` with the 1-step `Witness` (`reached: false`) and candidate `FieldPair` `{ left: ['x'], right: ['y'], relation: 'equal', pairs: [[0,0], ..., [5,5]], expr: Some(Eq.is(s.x, s.y)) }`.
- Adding `Eq.is(s.x, s.y)` to the state Schema's invariant makes `Prove.machine` return **`proved`**.

---

## 7. Threat Model, Bounds, and Security

1. **Resource exhaustion (infinite state spaces / shrinking loops):**
   Every loop has an explicit, finite, non-negative integer bound (`maxDepth`, `maxStates`, `maxSteps`, `maxInputsPerArm`, `finiteCap`, `maxShrinkSteps`, `maxDeadEnds`, `maxObservedValues`, `maxObservedPairs`). Invalid bounds (`NaN`, `Infinity`, `< 0`, non-integer) throw at definition time (rule 11).
2. **Secret leakage (`Schema.Redacted`):**
   - `History.schema(machine)` is validated up front (refusing unwrapped `Redacted`, redacted map keys/set members, and secret-to-plain flows).
   - Redacted places are excluded from `CandidateFact` synthesis, `DeadEnd` summaries, and `assumptions` strings.
   - All `Witness` / `Generated` outputs pass through `@doeixd/metakit/history`'s redacting codec and place-stopping (`stopWhyWire`, `stopStringPathAtRedacted`).
   - Synthetic inputs drawn for `Redacted` input fields never read external secrets.
3. **Brand forgery:**
   `@doeixd/metakit/temporal` has no access to `brandHistory`. All `Generated<M>` and `Witness<M>` values are minted by `History.generated` / `History.witnessTrace` after executing the reference evaluator.
4. **Trust domain:**
   Stage 1 scope matches Decision 253: exploration runs inside the application's own trust domain (tests, dev tools, CI). No untrusted bytes are decoded.

---

## 8. §4.3 Admission and Cost

- **Why existing constructors / plain TypeScript cannot do it:** `Temporal.walk` only permutes author-supplied closures; `conformanceValues.ts` draws single values, not reachable multi-step histories; `Prove.machine` checks single steps with Z3 and cannot determine reachability or synthesize inductive candidates.
- **Consumers (more than two):**
  1. W12 item 16's own tests (including the §5.2 dialog and the two-counter inductiveness test).
  2. W12 items 13 and 14 (cross-runner agreement harnesses comparing reference, compiled JS, and SQL over generated `History.Generated<M>` traces).
  3. W12 item 65 (mutant killing over generated histories).
  4. W11 dogfood builds and user test suites.
- **Every reader's answer:** No new AST node kind or operator is added; every existing reader (`eval`, `judge`, `sql`, `compile`, `prove`, `history`) works unchanged.
- **Cost:**
  - **0 bytes** on any production page bundle (`@doeixd/metakit/temporal` is a dev/test entry excluded from page closures).
  - **0 solver / SQL dependencies** added to `@doeixd/metakit/temporal`.
  - **File size (rule 17):** Split cleanly into focused modules each well under 20,000 chars:
    - `historyBuild.ts` (~250 lines): `History.generated` and `History.witnessTrace` (sharing `historyRecord.ts` helpers).
    - `temporalInputs.ts` (~250 lines): `narrow`, 3-tier input drawing (`Shape.valuesOf`, guard-constant harvesting, `valuesForSchema`), assumption summaries.
    - `temporalExplore.ts` (~350 lines): bounded BFS engine, canonical state key, dead ends, phase-table coverage, `explore`, `reach`.
    - `temporalGenerate.ts` (~250 lines): `generate` (edge-covering + seeded admitted/refused walks) and `shrink` (4-phase shrinker).
    - `temporalDiagnose.ts` (~250 lines): `diagnose` + `CandidateFact` synthesis + `format`.
    - Small additions to `prove/witness.ts` / `prove/transition.ts` (~40 lines): `supplied` and `claim` on `Replay` / `WitnessReport`.
- **What would remove or widen it:** If a future symbolic model checker (row 69's condition) subsumes bounded BFS for large state spaces, `Temporal.explore`'s `ExploreResult` and `History.Witness<M>` contract stays unchanged while a solver-backed engine plugs in beside it.

---

## 9. Phased Implementation, Test, and Mutation Plan

### Phase 1: Checked History Doors & Prover Witness Metadata
- Add `History.generated` and `History.witnessTrace` in `packages/metakit/src/historyBuild.ts`, exported from `history.ts`.
- Add `supplied` and `claim` to `Replay` and `WitnessReport` in `prove/witness.ts` and `prove/transition.ts` (per row 253).
- Tests: unit + type tests confirming `Generated<M>` and multi-entry `Witness<M>` pass `History.verify`, reject invalid claims, and keep `Made` unforgeable.

### Phase 2: Input Drawing & Narrowing (`temporalInputs.ts`)
- Implement `Temporal.narrow`, `Shape.valuesOf` enumeration (including `Option` wrapper), guard-constant harvesting, `valuesForSchema` fallback, and assumption recording.
- Tests: finite int `[0..5]` enumerated exhaustively and recorded in `assumptions`; unbounded string/int falls back deterministically by seed; type test rejecting a widened Schema in `Temporal.narrow` and rejecting a foreign arm.

### Phase 3: Bounded BFS Exploration & Reachability (`temporalExplore.ts`)
- Implement `Temporal.explore` and `Temporal.reach`, canonical state keying, dead-end detection, phase-table edge coverage, and opaque-arm walking.
- Tests covering item 16's done-when:
  - Machine with a real defect 3 Messages deep -> shortest `Witness<M>` of length 3 that verifies through `History.verify`.
  - Target 3 Messages deep -> shortest `Generated<M>` of length 3 that verifies through `History.verify`.
  - Input narrowed to `0..5` recorded in both `ExploreResult.stats.assumptions` and `Generated.assumptions`.
  - Machine with no `start` refused by name.
  - Machine holding an `Opaque` arm walked successfully.

### Phase 4: Seeded Scenario Generation & Shrinking (`temporalGenerate.ts`)
- Implement `Temporal.generate` and `Temporal.shrink`.
- Tests covering item 16's done-when:
  - Seeded generator on the W5 §5.2 dialog yields both admitted and refused `Generated<M>` sequences, covers every edge of `Machine.phaseTable` (or names uncovered edges), and every sequence verifies through `History.verify`.
  - `Temporal.shrink` reduces a noisy failing sequence to a minimal failing `History<M>` that verifies through `History.verify` and round-trips through `History.adopt` + `History.encode` + `History.decode`.

### Phase 5: Prover Inductiveness Diagnosis (`temporalDiagnose.ts`)
- Implement `Temporal.diagnose` and `CandidateFact` synthesis.
- Tests covering item 16's done-when:
  - Two-counter machine (`x`, `y` stepped together 0..5, invariant `x == 2 => y == 2`): `Prove.machine` refutes; `Temporal.diagnose` reports `NotInductive`, `exhausted: true`, 6 states visited, and `x == y` + observed pairs as candidates; adding `Eq.is(s.x, s.y)` makes `Prove.machine` prove it.
  - Refuted arm on a reachable defect exports as `Defect` with `reached: true` `Witness<M>` that verifies through `History.verify`.
  - Fabricated non-replaying prover witness is reported as `Unreplayed` (rule 24).
  - Verify `entry-closures.test.ts` stays green (no `prove*` / `z3-solver` / `sql` in `@doeixd/metakit/temporal`).

### Mutation Spec (`packages/metakit/test/temporal-explore.mutations.ts`)
Must kill at minimum:
1. Dropping the visited-state deduplication check in BFS (item 16 done-when).
2. Skipping an arm during BFS expansion (item 16 done-when).
3. Switching BFS queue (`shift`) to DFS stack (`pop`) — killed by shortest-trace length assertion.
4. Dropping `Schema.is` filtering on `Shape.valuesOf` results.
5. Dropping assumption recording from `Generated.assumptions`.
6. Skipping `stillFails` check or reference re-stepping in `Temporal.shrink`.
7. Allowing a redacted field into `CandidateFact` synthesis.
8. Skipping the `start` presence check for a machine with no `start`.

---

## 10. Proposed Decision Row

**Question.** How generated scenarios, bounded reachability checks, history shrinking, and prover inductiveness diagnosis are built on `History<M>` (W12 item 16; rows 69, 137, 208, 209, 210, 253).

**Decision.**
1. **One engine in `@doeixd/metakit/temporal`, zero new trace formats.** `Temporal.explore`, `Temporal.reach`, `Temporal.generate`, `Temporal.shrink`, and `Temporal.diagnose` all emit branded `History.Generated<M>` and `History.Witness<M>` values, with no solver dependency (rule 10).
2. **Checked stepping doors on `@doeixd/metakit/history` (rule 23).** `History.generated` and `History.witnessTrace` step commands through the reference evaluator inside `/history` before branding, preserving Decision 253's unforgeable `Made` brand.
3. **Three-tier deterministic input drawing.** Finite Schemas are enumerated via `Shape.valuesOf` (row 208) filtered by `Schema.is`; larger/infinite Schemas use guard-constant harvesting plus seeded `Arbitrary.schema` and row-78 injections (`conformanceValues.ts`), driven by mulberry32 (`Temporal.generator`).
4. **Typed-reference narrowing (rule 22).** `Temporal.narrow(arm, { input?, supplied? })` narrows arm Schemas with compile-time subtype checks and records assumptions in both the report and `Generated.assumptions`.
5. **Inductiveness diagnosis without importing the solver.** `Temporal.diagnose` reads `MachineProofReport` structurally, classifies refuted arms as `Defect` (`reached: true`), `NotInductive` (`reached: false` + sampled-evidence `CandidateFact`s as core-op `Expr`s, excluding redacted fields), or `Unreplayed` (rule 24).
6. **Reference-replayed shrinking.** `Temporal.shrink` shrinks commands and Schema-valid inputs in four bounded phases, re-stepping every candidate through the reference so the shrunk history always verifies via `History.verify` and adopts cleanly via `History.adopt`.
