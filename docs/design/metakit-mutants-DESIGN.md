# Design: Mutants of a Definition, and What Kills Them (W12 Item 65)

**Status:** Revised design (2026-12-15, addressing [independent design & security review](./metakit/probes/design-security-review-item65-2026-12-15.md)).
**Plan reference:** [W12 item 65](./metakit/workstreams/W12/item-65.md), row 210 part B ([Fable RFC `#751`/`#750` review](./metakit/probes/fable-rfc-751-750-2026-12-11.md)).
**Entry point:** `@doeixd/metakit/conformance` (`packages/metakit/src/conformance.ts`).

---

## 1. Problem and Core Idea

MetaKit already has source-text mutation specs (`pnpm mutate`, rule 18) for testing MetaKit's own TypeScript implementation. Nothing yet mutates a **MetaKit definition as data**.

Because every MetaKit expression (`Node`), transition (`Transition`), and machine (`Machine`) is inspectable data over Effect Schema, semantic mutation is a pure function `Def -> MutantSet<Def>`:

1. **Measure a suite's strength on a user's or W11 build's definitions.** Given a `Transition` or `Machine` and a suite of `History` values (plus optional `Prove` checks), verify a baseline against the original, then classify every structural mutant into a closed four-way verdict: `Killed`, `Equivalent`, `Invalid`, or `Survived`. A suite missing a refusal case leaves the corresponding `drop-conjunct` mutant `Survived`, by name.
2. **Calibrate pass laws (`Law.runs`) for JS and SQL.** Take a mutant's lowering (`Compile.jsTarget` or `Sql.sqlTarget` pipeline/pass) and run `Law.runs` against the *original* definition's reference evaluator. A sound, adequately exercised `Law.runs` test must fail on the mutant; if it passes, the law's input suite failed to distinguish that semantic class.

### Design Principles

- **Pure AST data, never source-text regexes.** Mutants are constructed by structural rewrites over `Node`, `Transition`, and `Machine`.
- **Interpretation is the default (Rule 10).** Generating mutants, running history-based killing (`History.verify`), and calibrating `Law.runs` require no solver, no compiler, and no bundler plugin. Prover-based killing (`Prove.transition`) and equivalence proving are opt-in.
- **Rule 24: `Equivalent` is a `True`.** A mutant is classified `Equivalent` *only* when the prover returns an unconditional `Verdict.True` (zero unproved `assumptions`) on the full semantic equivalence obligation (well-definedness, null-awareness, exact outcome agreement, refusal/write-order fidelity). Syntactic heuristics, sampling, or `Verdict.Unknown` never produce `Equivalent`.
- **Rule 22: Typed references over magic strings.** Machine arm selection takes typed `ArmOf<M>` values validated via `memberName`, never raw tag strings. `Killed` records carry the killing `History` reference (or proof/claim). Names and mutant IDs exist only for deterministic reporting to humans.
- **Rule 23 & Rule 26: One base, one door; values never import readers.** All mutation modules are readers exported through `@doeixd/metakit/conformance`. No value module imports them, and they use only kernel/entry public APIs (plus internal `conformance` helpers).
- **Rule 17: `< 20,000` characters per source file.** The implementation splits cleanly across focused reader modules.

---

## 2. Mutant Taxonomy

Every mutant carries a closed `MutantKind` tag, a structured `MutantLocation`, a deterministic `id` (e.g. `when:drop-conjunct@0`), and a human-readable `description`.

### 2.1 Expression-Level Kinds (`ExprMutantKind`)

Applied structurally to `Node` trees (standalone `Expr`, or inside `Transition.when`, `writes[i].value`, `emits[i].when`, `emits[i].fields[j]`, and `ensures`):

| `MutantKind` | Target `Node` | Structural Rewrite | Notes |
|---|---|---|---|
| `drop-conjunct` | `Call('bool.and', ...)` | Flatten nested `bool.and` conjuncts `[c_0, ..., c_{k-1}]`; emit one mutant per `i` dropping `c_i` (when `k >= 2`, keeping remaining conjuncts). | Primary guard-weakening mutant. Flattening avoids duplicate drops on left/right-nested `and`. |
| `drop-disjunct` | `Call('bool.or', ...)` | Flatten nested `bool.or` disjuncts `[d_0, ..., d_{k-1}]`; emit one mutant per `i` dropping `d_i` (when `k >= 2`). | Primary guard-strengthening mutant. |
| `swap-bool-connective` | `Call('bool.and' \| 'bool.or', [a, b])` | `bool.and` ↔ `bool.or`. | Tests boolean logic boundaries. |
| `negate-predicate` | Non-literal boolean root (`when`, `If.cond`, `emit.when`, `ensures`) or `Call('bool.not', [x])` | If `Call('bool.not', [x])`, replace with `x`; otherwise wrap in `Call('bool.not', [node])`. | Skipped on `Lit(true)`/`Lit(false)` (covered by `const-bool`) and never emits `not(not(x))`. |
| `const-bool` | Boolean predicate position (`when`, `If.cond`, `emit.when`, `ensures`) | Replace with `Lit(true)` (if not already `Lit(true)`) and `Lit(false)` (if not already `Lit(false)`). | Sub-detail records `target: true \| false`. Tests whether both admission and refusal paths are exercised. |
| `flip-comparison-strictness` | `ord.lt`, `ord.lte`, `ord.gt`, `ord.gte`, `str.lt`, `str.lte`, `str.gt`, `str.gte` | `lt` ↔ `lte`, `gt` ↔ `gte` (within `ord.*` and `str.*`). | Catches off-by-one boundary tests (`x == bound`). |
| `flip-comparison-direction` | `ord.lt`, `ord.lte`, `ord.gt`, `ord.gte`, `str.lt`, `str.lte`, `str.gt`, `str.gte` | `lt` ↔ `gt`, `lte` ↔ `gte`. | Catches reversed inequalities. |
| `negate-equality` | `eq.is`, `eq.equals`, `eq.in`, `eq.among` | Wrap in `Call('bool.not', [call])` (skipped if parent is already `bool.not`, which `negate-predicate` covers). | Covers `==` ↔ `!=` and membership negation. |
| `swap-arithmetic` | `num.add`, `num.sub`, `num.mul`, `num.div`, `num.neg` | `num.add` ↔ `num.sub`; `num.mul(a, b)` → `Call(divOp, [a, b, Lit('toward-zero'), Lit('refuse')])`; `num.div(a, b, mode, onZero)` → `Call(mulOp, [a, b])`; `num.neg(x)` → `x`. | Respects `num.div`'s 4-arg signature `[a, b, mode, onZero]` vs `num.mul`'s 2-arg signature `[a, b]`. |
| `mutate-number-literal` | Non-structural `Lit(n)` where `typeof n === 'number' && Number.isFinite(n)` | Emit up to three variants: `n + 1`, `n - 1` (each emitted only if `Number.isFinite(v) && (!Number.isInteger(n) || Number.isSafeInteger(v))`), and `0` (if `n !== 0`). | Sub-detail records `delta: '+1' \| '-1' \| 'zero'`. Safe on `±Number.MAX_SAFE_INTEGER` and `±Number.MAX_VALUE`. |
| `swap-if-branches` | `If({ cond, then, otherwise })` | `If({ cond, then: otherwise, otherwise: then })`. | Catches dead or swapped conditional branches. |
| `mutate-null-op` | `null.isNull(x)`, `null.coalesce(a, b)` | `isNull(x)` → `bool.not(isNull(x))`; `coalesce(a, b)` → `a` (drop fallback) and `b` (always fallback). | Tests null-handling paths. |
| `mutate-match` | `Match({ on, cases, otherwise })` | If `cases.length >= 2`: swap adjacent case bodies (`cases[i]` ↔ `cases[i+1]`) and drop each case `i` (exposing `otherwise` or `unmatched` refusal). If `cases.length === 1 && Option.isSome(otherwise)`: drop the single case (exposing `otherwise`). | Tests exhaustiveness and branch dispatch. |

### 2.2 Transition-Level Kinds (`TransitionMutantKind`)

Applied to a `Transition` record in addition to `ExprMutantKind` across its expression slots:

| `MutantKind` | Target | Structural Rewrite | Notes |
|---|---|---|---|
| `drop-write` | `writes[i]` | Remove write `i` from `writes`. | Tests that every state write is observed. |
| `drop-emit` | `emits[i]` | Remove emit `i` from `emits`. | Tests that emitted events are verified (full-fidelity runner). |
| `drop-ensures` | `ensures: Option.some(e)` | Replace `ensures` with `Option.none()`. | Contract-level mutant: weakens the postcondition spec. See §4.4. |

### 2.3 Machine-Level Mutants

A machine mutant mutates one arm of a `Machine<State, Transitions>` using `mutantsOfTransition` and replaces that single arm in a frozen copy of the machine:
- **Machine cloning:** Copy the machine using `Object.create(Object.getPrototypeOf(machine), Object.getOwnPropertyDescriptors(machine))` with `transitions` replaced (mirroring `copied()` in `passes/front.ts`). This preserves `machineProto` (`.pipe()`, `toJSON()`, `[MACHINE_LIFT]`), the non-enumerable `PLACED_CHILDREN` symbol, and optional `lazyChildren` / `states` properties.
- **Arm metadata preservation:** Copy descriptors (`name`, `place`, `answerStates`, `internal`, `phaseEdges`) into a fresh object *before* freezing — never call `Object.assign` onto a frozen `placed()` / `armOf()` object.
- **Type preservation:** The mutated machine keeps the exact `Machine<State, Transitions>` type so existing `History<M>` suites verify directly with zero casts.
- **`oneWriter` check:** Where a machine carries `PLACED_CHILDREN`, if a mutated arm violates `Machine.make`'s definition-time `oneWriter` invariant (checked without mutating the original), emit it as `InvalidMutant`.

### 2.4 AST Traversal, Deduplication, and Structural Bounds

- **Traversal order:** Deterministic pre-order over slots (`when` → `writes[0..n]` → `emits[0..m]` → `ensures`) and pre-order over AST children, including descending into `Node.Rows`: both `Rows.over` (source list when `RowsOver.List`) and `Node.rowsBody(rows)`.
- **Structural metadata literals skipped:** `mutate-number-literal` and `const-bool` never mutate structural spec arguments:
  - `rec.make`'s `args[0]` field-descriptor array,
  - `arr.append`'s multi-arg `args[1]` descriptor array,
  - `num.div`'s `args[2]` (`mode`) and `args[3]` (`onZero`) literals,
  - `eq.in` / `eq.among`'s `args[1]` candidate array literal.
- **Syntactic deduplication:** Before emitting a mutant, compute its canonical structural key (`Node.key` for expressions; structural tuple of `when`, `writes`, `emits`, `ensures` keys for transitions). Skip any mutant identical to the original or to an already-emitted mutant.
- **Bounds (Rule 13):**
  - `maxMutants`: default `256` per expression/transition, `512` per machine. When reached, generation stops cleanly and returns `truncated: true` alongside `skippedByCap`.
  - `maxDepth`: default `64` AST levels. Nodes deeper than `maxDepth` are not descended into.
  - `kinds`: optional `ReadonlyArray<MutantKind>` allowlist to restrict generation.
- **Fast transition construction (avoiding O(M × |Schema|) Schema recompilation):** Because mutations never change `stateSchema`, `inputSchema`, `suppliedSchema`, or `carried`, `mutantsOfTransition` reuses the original transition's `accepts`, `keeps`, and untouched writes' `variant`/`holds`/`optionHold` via `recorded(...)`, running only lightweight structural validation (`outsideRoots`, `kindOf` preservation on `when`/`ensures`, `variant` checks) on mutated expressions/writes. Any failure is captured as `InvalidMutant`.

---

## 3. Concrete API Surface and Types

All public symbols are exported from `@doeixd/metakit/conformance`.

### 3.1 Core Types (`mutantKinds.ts`)

```ts
export type ExprMutantKind =
  | 'drop-conjunct'
  | 'drop-disjunct'
  | 'swap-bool-connective'
  | 'negate-predicate'
  | 'const-bool'
  | 'flip-comparison-strictness'
  | 'flip-comparison-direction'
  | 'negate-equality'
  | 'swap-arithmetic'
  | 'mutate-number-literal'
  | 'swap-if-branches'
  | 'mutate-null-op'
  | 'mutate-match'

export type TransitionMutantKind = ExprMutantKind | 'drop-write' | 'drop-emit' | 'drop-ensures'

export type MutantKind = TransitionMutantKind

/** Where in a definition a mutation was applied. */
export type MutantLocation = Data.TaggedEnum<{
  Expr: { readonly nodePath: ReadonlyArray<number> }
  When: { readonly nodePath: ReadonlyArray<number> }
  Write: { readonly target: ReadonlyArray<string>; readonly index: number; readonly nodePath: ReadonlyArray<number> }
  EmitWhen: { readonly tag: string; readonly index: number; readonly nodePath: ReadonlyArray<number> }
  EmitField: { readonly tag: string; readonly index: number; readonly field: string; readonly nodePath: ReadonlyArray<number> }
  Ensures: { readonly nodePath: ReadonlyArray<number> }
  MachineArm: { readonly arm: string; readonly inner: MutantLocation }
}>

/** A valid, assembled structural mutant of `Def`. */
export interface Mutant<Def> {
  readonly _tag: 'Mutant'
  readonly id: string
  readonly kind: MutantKind
  readonly location: MutantLocation
  readonly description: string
  readonly definition: Def
}

/** A mutant rejected at definition/assembly time (never executed or proved). */
export interface InvalidMutant {
  readonly _tag: 'InvalidMutant'
  readonly id: string
  readonly kind: MutantKind
  readonly location: MutantLocation
  readonly description: string
  readonly reason: string
}

export type GeneratedMutant<Def> = Mutant<Def> | InvalidMutant

export interface MutantGenerateOptions {
  /** Maximum number of mutants to emit. Default 256 (expr/transition) or 512 (machine). */
  readonly maxMutants?: number
  /** Maximum AST depth to traverse. Default 64. */
  readonly maxDepth?: number
  /** Restrict generation to these mutant kinds. Default: all kinds. */
  readonly kinds?: ReadonlyArray<MutantKind>
  /** Include mutations inside `ensures` and `drop-ensures`. Default `true`. */
  readonly includeEnsures?: boolean
}

export interface MutantSet<Def> {
  readonly mutants: ReadonlyArray<GeneratedMutant<Def>>
  readonly truncated: boolean
  readonly skippedByCap: number
}
```

### 3.2 Pure Generators (Synchronous, Rule 10)

```ts
export const mutantsOfExpr = <Env, A>(
  expr: Expr.Expr<Env, A>,
  options?: MutantGenerateOptions,
): MutantSet<Expr.Expr<Env, A>>

export const mutantsOfTransition = <State, Input, Emit, Supplied, InputServices>(
  transition: Transition.Transition<State, Input, Emit, Supplied, InputServices>,
  options?: MutantGenerateOptions,
): MutantSet<Transition.Transition<State, Input, Emit, Supplied, InputServices>>

export const mutantsOfMachine = <M extends History.AnyMachine>(
  machine: M,
  options?: MutantGenerateOptions & {
    /** Mutate only these arms, named by typed reference (Rule 22). Default: all arms. */
    readonly arms?: ReadonlyArray<NoInfer<History.ArmOf<M>>>
  },
): MutantSet<M>
```

### 3.3 Classification Report Types (`mutantReport.ts`)

Every mutant is classified into a closed four-way `Data.TaggedEnum` — no mutant can be left unclassed:

```ts
/** Result of verifying the suite against the original definition before running mutants. */
export interface MutantBaseline {
  /** True iff every history/case agreed on the original with no execution failure. */
  readonly ok: boolean
  /** Indices of histories/cases that failed (`Differs`/`Failed`) on the original and are excluded from crediting kills. */
  readonly failedIndices: ReadonlyArray<number>
  /** Non-fatal baseline diagnostics (e.g. `Exceeded` budget, `Unsupported` runner, `Partial` with `compared === 0`). */
  readonly warnings: ReadonlyArray<string>
}

/** What killed a mutant. */
export type MutantKiller<M extends History.AnyMachine = History.AnyMachine> = Data.TaggedEnum<{
  /** A History that passed on the original disagreed when verified against the mutated machine. */
  History: {
    readonly index: number
    readonly label: Option.Option<string>
    readonly history: History.History<M> | History.Decoded<M>
    readonly entry: 'start' | number
    readonly verification: History.Verification<M>
  }
  /** The prover refuted the mutated transition/machine (invariant or `ensures` broken). */
  Proof: {
    readonly arm: Option.Option<string>
    readonly verdict: Verdict.Verdict<Readonly<Record<string, unknown>>>
    readonly witness: Option.Option<WitnessReport>
  }
  /** Concrete evaluation on a supplied input/environment disagreed with the original. */
  Evaluation: {
    readonly envIndex: number
    /** Live in-memory value; callers must not serialize raw if Schema contains `Schema.Redacted`. */
    readonly env: unknown
    readonly original: unknown
    readonly mutated: unknown
  }
}>

/** Closed four-way classification of one mutant. */
export type MutantStatus<M extends History.AnyMachine = History.AnyMachine> = Data.TaggedEnum<{
  Killed: { readonly killer: MutantKiller<M> }
  /** Only when the equivalence prover returned an unconditional `Verdict.True` (Rule 24). */
  Equivalent: { readonly proof: Verdict.Verdict<Readonly<Record<string, unknown>>> }
  /** Rejected at definition/assembly time. */
  Invalid: { readonly reason: string }
  /** Neither killed, invalid, nor proved equivalent. */
  Survived: {
    /** Replayed distinguishing input if the equivalence prover refuted equivalence (live in-memory value; do not serialize raw). */
    readonly distinguishingWitness: Option.Option<Readonly<Record<string, unknown>>>
    /** Reason if the equivalence prover was asked and returned `Unknown` (or budget cap reached). */
    readonly equivalenceUnknown: Option.Option<string>
  }
}>

export interface MutantEntry<Def, M extends History.AnyMachine = History.AnyMachine> {
  readonly id: string
  readonly kind: MutantKind
  readonly location: MutantLocation
  readonly description: string
  readonly status: MutantStatus<M>
  readonly mutant: Option.Option<Mutant<Def>>
}

export interface MutantSummary {
  readonly total: number
  readonly killed: number
  readonly equivalent: number
  readonly invalid: number
  readonly survived: number
  readonly truncated: boolean
  readonly skippedByCap: number
  /** Score over non-equivalent, non-invalid mutants: `killed / (killed + survived)` (1 when denominator is 0). */
  readonly score: number
}

export interface MutantReport<Def, M extends History.AnyMachine = History.AnyMachine> {
  readonly baseline: MutantBaseline
  readonly entries: ReadonlyArray<MutantEntry<Def, M>>
  readonly summary: MutantSummary
  readonly byKind: Readonly<Record<MutantKind, { readonly killed: number; readonly equivalent: number; readonly invalid: number; readonly survived: number }>>
  /** Human-readable summary with all `Schema.Redacted` values recursively scrubbed to `'<redacted>'`. */
  readonly format: () => string
}
```

### 3.4 Classification Functions

```ts
export interface NamedHistory<M extends History.AnyMachine> {
  readonly label?: string
  readonly history: History.History<M> | History.Decoded<M>
}

export interface MutantProveOptions {
  /** Run `Prove.transition` on surviving mutated arms to kill mutants that break Schema/ensures. Default `true`. */
  readonly refuteInvalidTransitions?: boolean
  /** Run equivalence prover on still-surviving mutants to detect `Equivalent`. Default `true`. */
  readonly checkEquivalence?: boolean
  /** Equivalence fidelity for transitions: `'full'` (default) or `'state-only'`. */
  readonly fidelity?: 'full' | 'state-only'
  /** Per-proof timeout in ms. Default `2_000`. */
  readonly timeoutMs?: number
  /** Maximum total solver proofs across the entire report. Default `64`. */
  readonly maxProofs?: number
  /** Front rewrites for the prover (note: `facts` are excluded from equivalence proofs; see §4.2). */
  readonly front?: Front.Front
}

export interface CheckMachineMutantsOptions<M extends History.AnyMachine, R = never>
  extends MutantGenerateOptions {
  /** Arms to mutate, by typed reference (Rule 22). Default: all arms. */
  readonly arms?: ReadonlyArray<NoInfer<History.ArmOf<M>>>
  /** Histories to verify against each mutant. */
  readonly histories: ReadonlyArray<History.History<M> | History.Decoded<M> | NamedHistory<M>>
  /** Runner for `History.verify`. Default: `History.runner` (the reference interpreter). */
  readonly runner?: History.Runner<R>
  /** Required finite budget forwarded to `History.verify`. */
  readonly budget: History.VerifyBudget
  /** When omitted, no solver is loaded (Rule 10); unkilled valid mutants are `Survived`. */
  readonly prove?: MutantProveOptions
}

export type TransitionCase<State, Input, Supplied> = {
  readonly state: State
  readonly input: Input
} & ([keyof Supplied] extends [never] ? unknown : { readonly supplied: Supplied })

export interface CheckTransitionMutantsOptions<State, Input, Supplied>
  extends MutantGenerateOptions {
  /** Concrete `(state, input[, supplied])` cases run via `Transition.step`. */
  readonly cases?: ReadonlyArray<TransitionCase<State, Input, Supplied>>
  readonly prove?: MutantProveOptions
}

export const checkMachineMutants: <M extends History.AnyMachine, R = never>(
  machine: M,
  options: CheckMachineMutantsOptions<M, R>,
) => Effect.Effect<MutantReport<M, M>, never, R>

export const checkTransitionMutants: <State, Input, Emit, Supplied>(
  stateSchema: Schema.Codec<State, unknown, unknown, unknown>,
  transition: Transition.Transition<State, Input, Emit, Supplied>,
  options?: CheckTransitionMutantsOptions<State, Input, Supplied>,
) => Effect.Effect<MutantReport<Transition.Transition<State, Input, Emit, Supplied>>, never>

export const checkExprMutants: <S extends Schema.Top, A>(
  schema: S,
  expr: Expr.Expr<S['Type'], A>,
  options: MutantGenerateOptions & {
    readonly envs: ReadonlyArray<S['Type']>
    readonly prove?: Omit<MutantProveOptions, 'refuteInvalidTransitions' | 'fidelity'>
  },
) => Effect.Effect<MutantReport<Expr.Expr<S['Type'], A>>, never>
```

**Baseline check & kill semantics:**
- Before evaluating any mutant, `checkMachineMutants` runs every history against the **original** machine:
  - Any history whose run on the original is `Differs` or `Failed` is recorded in `baseline.failedIndices` (`baseline.ok = false`) and **never** credits a `Killed` verdict on mutants (preventing a red suite from reporting a fake 100% score).
  - Any history whose run on the original is `Exceeded`, `Unsupported`, or `Partial` with `compared === 0` appends a diagnostic string to `baseline.warnings`.
- On a mutant, `History.verify` separates `identity` (`Drifted`) from `run` (`Agreed` | `Differs` | `Failed` | ...). A history kills a mutant **only** when `verification.run._tag === 'Differs'` or `'Failed'` — **never** on `identity._tag === 'Drifted'` alone.
- `SolverUnavailableError` never fails the report: when Z3 is unavailable or times out, the mutant stays `Survived` with `equivalenceUnknown: Option.some(reason)`.

---

## 4. Equivalence Proof Contract (Rule 24)

Rule 24 requires that every `True` answer be sound against the reference evaluator. In `prove/solve.ts`, `refute`'s replay callback runs **only on `Sat`**, never on `Unsat` — replay prevents false `False`, not false `True`. Therefore, every semantic distinction that `evalNode` or `Transition.step` can observe **must** be encoded in the Z3 goals themselves (or declined to `Unknown`).

### 4.1 Standalone Expression Equivalence (`proveExprEquivalent`)

```ts
export const proveExprEquivalent = <S extends Schema.Top, A>(
  schema: S,
  original: Expr.Expr<S['Type'], A>,
  mutant: Expr.Expr<S['Type'], A>,
  options?: Omit<ProveOptions, 'facts'>,
): Effect.Effect<Proof, SolverUnavailableError>
```

Given `e1 = original.node`, `e2 = mutant.node`, and slice `[[], schema]`:

1. **Unconditional proof only:** `options.facts` is not accepted (and any `Verdict.True` whose `evidence.assumptions.length > 0` is downgraded to `Unknown` rather than classified `Equivalent`).
2. **Set-abstraction soundness guard:** Because Z3 lowers `arr.include`, `arr.exclude`, `set.union`, `set.intersect`, and `set.difference` to extensional `ZSet` equality (ignoring element order and duplicates on plain arrays), `proveExprEquivalent` declines to `Unknown` whenever either `e1` or `e2` contains one of those five operators.
3. **Front normalization:** Run both through `frontPipelines(options?.front ?? Front.standard).invariant`. If `Node.key(e1') === Node.key(e2')`, return `Verdict.True(Option.some(Verdict.Proved('tier3')))`.
4. **Well-definedness & exact-outcome goals** (`slices = [[[], schema]]`, `given = []`):
   - `g_def1`: `bool.or(null.isNull(e1), bool.not(null.isNull(e1)))` — `e1` never refuses.
   - `g_def2`: `bool.or(null.isNull(e2), bool.not(null.isNull(e2)))` — `e2` never refuses.
   - `g_eq`: `bool.or(bool.and(null.isNull(e1), null.isNull(e2)), eq.is(e1, e2))` — when neither refuses, both are `null` or equal.
   *(Requiring both `g_def1` and `g_def2` ensures Z3 never equates two distinct refusal reasons or equates a refusal with `null`.)*
5. **Replay verification (`refute` callback):**
   `env => !sameAnswer(evalNode(original.node, env), evalNode(mutant.node, env))`.
   *(Note: `sameAnswer` and `eq.is` both equate `-0` and `+0`; `solve.ts` already declines `nanReads`, `nulFlags`, `opaque`, `timeout`, `nonlinear`, `unreplayed`, and `LowerUnsupportedError` to `Unknown`.)*

### 4.2 Transition Equivalence (`proveTransitionEquivalent`)

```ts
export const proveTransitionEquivalent = <State, Input, Emit, Supplied>(
  stateSchema: Schema.Codec<State, unknown, unknown, unknown>,
  original: Transition.Transition<State, Input, Emit, Supplied>,
  mutant: Transition.Transition<State, Input, Emit, Supplied>,
  options?: Omit<ProveOptions, 'facts'> & { readonly fidelity?: 'full' | 'state-only' },
): Effect.Effect<Proof, SolverUnavailableError>
```

Two transitions `t1` (original) and `t2` (mutant) with the same `stateSchema`, `inputSchema`, `suppliedSchema`, and `carried` are proved equivalent **only if all of the following hold** for every Schema-admitted `(state, input, supplied)`:

1. **Unconditional proof only:** `facts` are excluded; any `Verdict.True` with non-empty `assumptions` is never treated as `Equivalent`.
2. **Guard equivalence & well-definedness:**
   - `defined(t1.when)` and `defined(t2.when)`.
   - Under `fidelity: 'full'` (default): require **exact 3-valued guard equality** `(isNull(t1.when) && isNull(t2.when)) || eq.is(t1.when, t2.when)` so `Why.Guard({ answer: false })` and `Why.Guard({ answer: null })` are never conflated.
   - Under `fidelity: 'state-only'`: require admission equality `(isTrue(t1.when) && isTrue(t2.when)) || (!isTrue(t1.when) && !isTrue(t2.when))`, where `isTrue(n) := null.coalesce(n, false)`.
3. **Every write RHS well-defined (under `given = [t1.when]`):**
   - Require `defined(w.value.node)` for **every** write `w` in `t1.writes` AND every write `w` in `t2.writes` (not only `afterWrites` outputs), because `WriteValues` evaluates every write's RHS before applying writes and refuses on the first refusal — even for overwritten writes.
4. **Effective state writes equivalence (under `given = [t1.when]`):**
   - For each path `p ∈ targets(t1) ∪ targets(t2)`:
     - Let `v1 = afterWrites(Path(['state', ...p]), t1.writes)` and `v2 = afterWrites(Path(['state', ...p]), t2.writes)` (any `LowerUnsupportedError` yields `Unknown`).
     - **Set-abstraction guard:** If either `v1` or `v2` uses a set-abstracted array op (`arr.include`, `arr.exclude`, `set.union`, `set.intersect`, `set.difference`), allow Z3 equality **only** when `shape.paths.get(['state', ...p])?.distinct === true` (`Sets.of`); otherwise decline to `Unknown`.
     - Require `(isNull(v1) && isNull(v2)) || eq.is(v1, v2)`.
5. **Write-order, `Written`-check, and `undefined` soundness when write lists differ (e.g. `drop-write`):**
   Whenever `t1.writes` and `t2.writes` differ in target list or write count:
   - Check `absenceOf` on every dropped target `p`: if the Schema admits `undefined` (`absent.forms.undefined`), decline to `Unknown` (because `putAt` overwrites `{ x: undefined }` with `{ x: null }` on `state.x := state.x`, which Z3 collapses to `isNull = true`).
   - Require that neither `t1` nor `t2` can refuse in `Writes` or `Written` on any admitted state where `t1.when` holds: include `variantsHeld`, `parentsPresent`, `keysDistinct`, `fits`, `rules`, and `carried` owner checks (reusing the goal builders from `prove/transition.ts`), and decline to `Unknown` on any `InsideOption` write or Tier 3 gap. This prevents falsely equating a write that refuses (`Unwritable` / `Invalid` with a different `Why.Invalid.origin`) with a dropped write that admits.
6. **Emits equivalence (under `given = [t1.when]`):**
   - Require `defined(e.when)` (under `t1.when`) for every emit `e` and `defined(field)` (under `[t1.when, e.when]`) for every emit field in both `t1` and `t2`.
   - If `t1.emits` and `t2.emits` have identical canonical specs, emit equivalence holds.
   - If `drop-emit` removed emit `e`: prove `not(isTrue(e.when))` under `t1.when` (dead emit). If `e.when` is `Option.none()`, equivalent only if `t1.when` is unsatisfiable.
   - If an emit's `when` or field `f` was mutated: prove exact equivalence of `when` under `t1.when` and of `f` under `[t1.when, e.when]` (with the same set-abstraction guard as §4.1).
7. **Ensures (`drop-ensures` / mutated `ensures`):**
   - `drop-ensures` is **never** declared `Equivalent` (dropping a postcondition weakens the contract).
   - A mutated `ensures` expression `e1` → `e2` is equivalent iff `e1` and `e2` are proved equivalent under `[t1.when]` after `substituteNext`.
8. **Replay verification (`refute` callback):**
   Run `Transition.step(t1, before, input, supplied)` and `Transition.step(t2, before, input, supplied)`, comparing admission, next state (`sameAnswer` / codec), emitted records, and (under `fidelity: 'full'`) `equalWhyWire(whyToWire(w1), whyToWire(w2))`.

### 4.3 Rule 24 Soundness Test for Equivalence

Because `Equivalent` is a `True` verdict, `test/mutants-soundness.test.ts` runs a generated conformance test across diverse expressions and transitions (including W5's dialog, the bank transfer, nullable/undefined fields, plain arrays vs `Sets.of`, bounded ints, unions, and awkward values from `valuesForSchema`):
- Every mutant proved `Equivalent` (`Verdict.True`) is evaluated on every drawn adversarial environment and asserted to match `evalNode` / `Transition.step` (including `equalWhyWire` at `fidelity: 'full'`).
- Every `Verdict.False(witness)` is replayed and asserted to diverge.

### 4.4 Special Case: `drop-ensures` and Contract-Only Mutants

`ensures` is a prover postcondition not executed by `Transition.step`, JS `Compile`, or SQL `toUpdate`:
- Mutating *inside* `ensures` is killed by `Prove.transition`.
- `drop-ensures` removes the postcondition entirely, so it survives `History.verify` and `Prove.transition` and is only killable by a contract-conformance oracle (W12 item 64).
- In `calibrateLawRuns`, `drop-ensures` and `Ensures`-located mutants are recorded as `NotReaching` for both JS and SQL. Callers measuring pure runtime suites can pass `includeEnsures: false`.

---

## 5. Pass-Law Calibration Helper (`mutantCalibrate.ts`)

Item 65 requires:
> *a calibration helper that runs a pass law on a mutant's lowering against the original's reference and expects it to fail.*
> *Done when: each of `Law.runs` for JavaScript and SQL fails on at least one mutant of each kind or the kind is recorded as not reaching that law.*

### 5.1 How Calibration Works

Both `Compile.jsTarget` and `Sql.sqlTarget` expose `SyncPipeline`s (e.g. `sqlStepPipeline`, `sqlExprPipeline`, `jsTransitionPipeline`, `jsExprPipeline`) in addition to individual `SyncPass`es. Moreover, `Sql.sqlStepPipeline`'s `StepRequest` bundles the transition's `input` into the pass input `In`, so a calibration run needs multiple `Law.Case<In, Env>` entries per definition.

Given `original`, `mutants`, a `pass: SyncPass<In, Tree, E> | SyncPipeline<In, Tree, E>`, `toCases(def) -> ReadonlyArray<Law.Case<In, Env>>`, `reference(original, input, env) -> Answer`, and `execute(tree, env) -> Answer`:

1. Normalize `pass` into a `SyncPass<In, Tree, E>` (wrapping a `SyncPipeline` via `Pipeline.runSync`).
2. Compute `origCases = toCases(original)`.
3. For each entry `m` in `mutants`:
   - If `m._tag === 'InvalidMutant'` → **`Invalid({ reason: m.reason })`** (kept visible in `byKind` so a regression making all mutants of a kind invalid never passes vacuously!).
   - If `notReaching?.(m)` returns `Option.some(reason)` → **`NotReaching({ reason })`**.
   - Otherwise, compute `mutCases = toCases(m.definition)` (must match `origCases.length`), wrap `pass` in a `SyncPass` that lowers `mutCases[index].input` for case `index` while `Law.runs` calls `reference(original, origCases[index].input, env)`:
     - `Law.runs` returns `Result.fail(failure)` → **`Caught({ failure })`**.
     - `Law.runs` returns `Result.succeed({ checked: 0, declined })` (with `declined > 0`) → **`Declined({ declined })`**.
     - `Law.runs` returns `Result.succeed({ checked })` (with `checked > 0`) → **`Missed({ checked })`**.

*(Note on `-0` vs `+0`: `Law.runs`'s default `agree` uses `Object.is` (`-0 !== +0`), whereas MetaKit's `sameAnswer` / `sameOutcome` equates `-0` and `+0`. Callers calibrating numeric expressions should pass `equal: sameOutcome` or `sameAnswer` as appropriate.)*

### 5.2 Calibration API

```ts
export type CalibrationOutcome = Data.TaggedEnum<{
  Caught: { readonly failure: Law.LawFailure }
  Declined: { readonly declined: number }
  NotReaching: { readonly reason: string }
  Invalid: { readonly reason: string }
  Missed: { readonly checked: number }
}>

export interface CalibrationEntry {
  readonly id: string
  readonly kind: MutantKind
  readonly location: MutantLocation
  readonly description: string
  readonly outcome: CalibrationOutcome
}

export interface CalibrationKindSummary {
  readonly kind: MutantKind
  readonly caught: number
  readonly declined: number
  readonly notReaching: number
  readonly invalid: number
  readonly missed: number
  readonly notReachingReason: Option.Option<string>
}

export interface CalibrationReport {
  readonly pass: PassMeta
  readonly entries: ReadonlyArray<CalibrationEntry>
  readonly byKind: ReadonlyArray<CalibrationKindSummary>
  /**
   * True iff every mutant kind present in `mutants` was either `Caught` at least once
   * or had every entry explicitly recorded as `NotReaching` (a kind with all `Invalid`,
   * `Declined`, or `Missed` fails `ok`).
   */
  readonly ok: boolean
  readonly format: () => string
}

export const calibrateLawRuns = <Def, In, Tree, E, Env, Answer>(spec: {
  readonly original: Def
  readonly mutants: ReadonlyArray<GeneratedMutant<Def>>
  readonly pass: SyncPass<In, Tree, E> | SyncPipeline<In, Tree, E>
  readonly toCases: (def: Def) => ReadonlyArray<Law.Case<In, Env>>
  readonly reference: (original: Def, input: In, env: Env) => Answer
  readonly execute: (tree: Tree, env: Env) => Answer
  readonly equal?: (expected: Answer, actual: Answer) => boolean
  readonly notReaching?: (mutant: Mutant<Def>) => Option.Option<string>
}): CalibrationReport
```

### 5.3 Reaching Table for JavaScript and SQL `Law.runs`

| `MutantKind` / Location | JS `Law.runs` (`jsTransitionPipeline` / `jsExprPipeline`) | SQL `Law.runs` (`sqlStepPipeline` / `sqlExprPipeline`) |
|---|---|---|
| `drop-conjunct`, `drop-disjunct`, `swap-bool-connective`, `negate-predicate`, `const-bool` | **Reaches** (guard, `If.cond`, `emit.when`) | **Reaches** (`WHERE` / `toWhere`) |
| `flip-comparison-strictness`, `flip-comparison-direction`, `negate-equality` | **Reaches** | **Reaches** |
| `swap-arithmetic`, `mutate-number-literal` | **Reaches** | **Reaches** |
| `swap-if-branches`, `mutate-null-op`, `mutate-match` | **Reaches** | **Reaches** (`CASE WHEN`, `COALESCE`, `IS NULL`) |
| `drop-write` | **Reaches** (`SET` / state writes) | **Reaches** (`UPDATE ... SET`; fixture must have ≥2 writes since `stepAdmits` declines 0-write transitions) |
| `drop-emit` / `EmitWhen` / `EmitField` | **Reaches** (JS step returns `emitted`) | **NotReaching** (`Sql.toUpdate` lowers `WHERE` + `SET` only, not emitted records) |
| `drop-ensures` / `Ensures` | **NotReaching** (`ensures` is a prover postcondition, not lowered to JS) | **NotReaching** (`ensures` is a prover postcondition, not lowered to SQL) |

---

## 6. Module Architecture (Rules 17, 23, 26)

Every file is a reader module registered in `packages/metakit/test/support/valuesAndReaders.ts` and kept well under 20,000 characters:

| Module (`packages/metakit/src/`) | Responsibility | Est. Size |
|---|---|---|
| `mutantKinds.ts` | `ExprMutantKind`, `TransitionMutantKind`, `MutantKind`, `MutantLocation`, `Mutant`, `InvalidMutant`, `MutantSet`, `MutantGenerateOptions`, canonical ID/formatting & `Redacted` scrubber | ~6k chars |
| `mutantExpr.ts` | Pure structural AST mutator `mutantsOfNode` / `mutantsOfExpr` (`Node.Rows`, metadata-literal skip list, 4-arg `num.div` handling, `maxMutants`, `maxDepth`, `Node.key` dedup) | ~12k chars |
| `mutantTransition.ts` | `mutantsOfTransition` (mutating `when`, `writes`, `emits`, `ensures` + `drop-write`/`drop-emit`/`drop-ensures`, reusing `keeps`/`accepts` via `recorded(...)` and capturing invalid mutations as `InvalidMutant`) | ~9k chars |
| `mutantMachine.ts` | `mutantsOfMachine` (typed `ArmOf<M>` via `memberName`, prototype/symbol-preserving machine clone, fresh descriptor copy for frozen arms, `oneWriter` check) | ~6k chars |
| `mutantEquivalence.ts` | `proveExprEquivalent`, `proveTransitionEquivalent` (Rule 24 unconditional proof obligations, 3-valued guard fidelity, all-writes well-definedness, set-abstraction guard, `Writes`/`Written`/`undefined` soundness, replay) | ~14k chars |
| `mutantReport.ts` | `MutantBaseline`, `MutantKiller`, `MutantStatus`, `MutantEntry`, `MutantReport`, `checkExprMutants`, `checkTransitionMutants`, `checkMachineMutants` | ~15k chars |
| `mutantCalibrate.ts` | `CalibrationOutcome`, `CalibrationReport`, `calibrateLawRuns` (`SyncPass | SyncPipeline`, multi-case `toCases`, `Invalid` visibility) | ~8k chars |
| `conformance.ts` | Re-export public mutant APIs from `@doeixd/metakit/conformance` | +45 lines |

---

## 7. Security and Resource Bounds

1. **No dynamic code execution or text manipulation.** All mutations are pure AST rewrites on frozen `Node` / `Transition` / `Machine` records.
2. **Redaction scrubbing.** `MutantReport.format()` recursively scrubs `Redacted.isRedacted(v)` values (across objects, arrays, `Map`, `Set`, `Option`) to `'<redacted>'`. Raw in-memory fields (`distinguishingWitness`, `Evaluation`) are documented as non-serializable when Schemas hold `Schema.Redacted`.
3. **Bounded generation (`maxMutants`, `maxDepth`).** Prevents exponential blowup and stack overflow on adversarial ASTs (Rule 13); truncation is explicit in `MutantSummary.truncated`.
4. **Bounded verification (`VerifyBudget`).** `checkMachineMutants` requires a finite `History.VerifyBudget` forwarded to `History.verify`.
5. **Bounded proving (`timeoutMs`, `maxProofs`).** Default `timeoutMs: 2_000` per proof and `maxProofs: 64` per report; excess surviving mutants stay `Survived` with `equivalenceUnknown: Option.some('proof budget reached')`.
6. **Baseline integrity.** A history/case that fails on `original` is recorded in `baseline.failedIndices` and never credits a `Killed` verdict.

---

## 8. Phased Implementation & Verification Plan

### Phase 1: Mutant Taxonomy & Pure Generators (`mutantKinds.ts`, `mutantExpr.ts`, `mutantTransition.ts`, `mutantMachine.ts`)
- Implement all 16 `MutantKind` rewrites, `Node.Rows` traversal, structural metadata skip list, 4-arg `num.div` ↔ 2-arg `num.mul`, safe numeric literal bounds, `recorded(...)` fast transition cloning, prototype/symbol-preserving machine cloning, and typed `ArmOf<M>` selection.
- Register new files in `test/support/valuesAndReaders.ts` as `'reader'`.
- Unit tests: every `MutantKind`, `Node.Rows`, metadata literal non-mutation, deduplication, `maxMutants` / `maxDepth`, `InvalidMutant` capture, prototype & `PLACED_CHILDREN` preservation on mutated machines.

### Phase 2: Classification Engine (`mutantReport.ts`)
- Implement baseline verification, `checkExprMutants`, `checkTransitionMutants`, `checkMachineMutants`, `Redacted` scrubbing in `format()`, and `Differs`/`Failed`-only kill semantics.
- **Done-when verification (W5 dialog + bank transfer):**
  - Run on W5's dialog machine and the two-account transfer machine with full `History.author` suites; assert `baseline.ok === true` and every mutant is classed (`total === killed + equivalent + invalid + survived`).
  - Remove the refusal case from the transfer history suite and assert the `when:drop-conjunct@...` mutant transitions from `Killed` to `Survived`, by name.
  - Verify a failing baseline history cannot credit `Killed` verdicts.

### Phase 3: Equivalence Prover (`mutantEquivalence.ts`)
- Implement `proveExprEquivalent` and `proveTransitionEquivalent` per §4 (exact 3-valued guard at `fidelity: 'full'`, all-write `defined`, set-abstraction guard on plain arrays, `Writes`/`Written`/`undefined` soundness on `drop-write`, unconditional `assumptions.length === 0`).
- **Done-when verification:**
  - Redundant guard conjunct (`x >= 0` on `x >= 0` Schema) or provable no-op write (`add(x, 0)` on non-undefined safe int) is classified `Equivalent` (`Verdict.True`) and **not** `Survived`.
  - Plain-array set-op mutants, nullable-guard `false`-vs-`null` mutants, `undefined`-admitting `drop-write` mutants, and `opaque` mutants are **never** classified `Equivalent`.
  - Rule 24 generated soundness test (`test/mutants-soundness.test.ts`) checks every `Equivalent` verdict against `valuesForSchema` adversarial samples.

### Phase 4: Pass-Law Calibration (`mutantCalibrate.ts`)
- Implement `calibrateLawRuns` accepting `SyncPass | SyncPipeline` and `toCases`, exporting all public APIs from `conformance.ts`.
- **Done-when verification (JS & SQL `Law.runs`):**
  - Calibrate `jsTransitionPipeline` / `jsExprPipeline` and `sqlStepPipeline` / `sqlExprPipeline` (with a ≥2-write fixture so `drop-write` lowers in SQL) across all 16 `MutantKind`s.
  - Assert `report.ok === true`: every kind is `Caught` at least once or explicitly recorded as `NotReaching` (`drop-emit`/`Emit*` for SQL, `drop-ensures`/`Ensures` for JS and SQL).

### Phase 5: Type Tests, Self-Mutation Spec, and Reviews
- **Type tests (`test/mutants.test-d.ts`):** Positive inference tests (no casts) and `@ts-expect-error` negative cases (string instead of `ArmOf<M>`, arm of another machine, `History<OtherMachine>`, missing `budget` on `checkMachineMutants`, missing `supplied` on `checkTransitionMutants` when `Supplied` is non-empty).
- **Mutation spec (`test/mutants.mutations.ts`):** Mutations of the mutator, baseline check, classifier, equivalence prover (including H1/H2 guards), and calibration helper; verify `pnpm mutate packages/metakit/test/mutants.mutations.ts` kills every mutation.
- **Reviews:** Bout diff review, Jev preference review on `conformance.ts` public API additions, and independent reader review of `mutantEquivalence.ts` (Rule 24).
