# Migration as a transition, and the direction of a change

When a stored Schema or a state machine evolves from `V1` to `V2`, teams today write the migration as an opaque JavaScript callback and the database backfill as a hand-written SQL script. Neither can be checked by the prover, neither can be compared with the other, and neither can tell you whether a changed guard or invariant became weaker, stronger, equal, or incomparable.

This note is the design for **W12 item 11** (`docs/design/metakit/workstreams/W12/item-11.md`; `#598`, `#739` P2, row 137). It defines two closely related capabilities in Stage 1 (`packages/metakit`):

1. **A declarative migration (`@doeixd/metakit/migration`)**: a first-class MetaKit definition mapping `From -> To` (and `Machine M1 -> Machine M2`, including pending command and in-flight answer upcasting) built strictly from MetaKit expressions — zero opaque callbacks and zero new kernel AST node kinds. Every reader (`Migration.run`, `Abstract`, `Prove`, `Sql`, `Compile`, `Tooling`, `History`) reads, proves, lowers, hashes, and replays the same value.
2. **Predicate implication and direction of a change (`Prove.implies`, `Prove.direction`, `Prove.schemaDirection`, `Prove.diffDirection`)**: asking implication both ways between two predicates, guards, or Schema invariants and reporting `Equal`, `Weaker`, `Stronger`, `Incomparable`, or `Unknown` — with `Unknown` kept strictly apart from all four (rule 2). This directly serves **W9 step 2's CLI** and **W12 item 64** (`implements(contract, transition)`).

**Reviews.** An independent adversarial design and security review ([`design-security-review-item11-2026-12-15.md`](./metakit/probes/design-security-review-item11-2026-12-15.md), 2026-12-15) returned Request Changes with 7 High, 6 Medium, and 3 Low findings (H1–H7, M1–M6, L1–L3). Every finding has been incorporated into this revision. Nothing here is built yet. Source references are against `packages/metakit/src/` at HEAD.

**Follow-on design (2026-12-28).** This note defines the migration value and its pure readers. How those values are versioned into contract states, composed into a graph across branches and storage spaces, planned from a store's signature to a ref, policy-checked and applied through a verified ledger is designed in [`metakit-storage-contracts-DESIGN.md`](./metakit-storage-contracts-DESIGN.md). The boundary in §1 stands: DDL execution, signatures, ledgers and refs stay host-side.

---

## 1. Ownership decision: MetaKit vs. Entity

`W12/item-11.md` asks whether stored-data migrations belong in MetaKit or in Entity.

**Decision: the migration value, its readers, and implication/direction belong in MetaKit (Stage 1).**

1. **Four Stage 1 consumers already exist.** W12 item 64 (`implements`) requires `Prove.implies` and `Prove.direction`; W9 step 2's CLI requires diff direction; W12 item 46(f) requires `History` segment crossing and upcasting pending commands / in-flight answers; W11's builds exercise Schema evolution.
2. **One record notion (row 119).** An Entity's row is a `Schema.Struct`. When Stage 3 rebuilds Entity on MetaKit, Entity upcasters become `Migration<V1, V2>` values directly — no adapter and no second migration model.
3. **Clear Stage 1 boundary.** MetaKit owns the pure migration definition, evaluation, proof, round-trip check, SQL statement generation (`SELECT` / `UPDATE` / pre-flight), JS compilation, hashing, and `History` segment crossing. DDL orchestration (`ALTER TABLE`, table swaps, batching cursors, `_migrations` ledger tables) stays outside MetaKit in host/storage adapters (Stage 2/3).

---

## 2. §4.3 Admission & Rule Compliance

| Requirement | How this design meets it |
|---|---|
| **Kernel class (§4.3)** | **Zero new kernel AST node kinds and zero new `CoreOpId`s.** Migrations are built exclusively from existing `Expr` terms (`Rec.make`, `Rec.with`, `Expr.matchTags`, `Arr.*`, `For.*`, etc.) (rule 8). |
| **Rule 1 (One reference)** | `Migration.run` (and `History.upcastCommand`) is the single reference evaluator. `Abstract`, `Prove`, `Sql`, and `Compile` agree with it on every admitted/refused outcome or refuse by name. |
| **Rule 2 (Four outcomes)** | `ChangeDirection` has five disjoint variants: `Equal`, `Weaker`, `Stronger`, `Incomparable`, and `Unknown`. `Unknown` is never collapsed into any of the four decided answers. |
| **Rule 7 (Effect Schema authority)** | `from`, `to`, and `supplied` are Effect `Schema.Top` values. All target checks, held forms (`Option`, `Sets.of`, `Arr.keyed`, `BigDecimal`, `DateTime.Utc`), and refinements come from Effect Schema via `frozen` + `declineUnwalkable` + `rebuilt` (`#768`/`#770`). |
| **Rule 10 (Interpretation default)** | `Migration.run` evaluates synchronously via `evalNode` + `WholeCheck` + `HoldPlan` with zero compiler, bundler plugin, or solver required. |
| **Rule 11 (Throw vs. Result)** | Definition-time mistakes (unbound paths, missing/duplicate arms in `Migration.machine`, arms from another machine, origin escalation, secret-flow violation, unwalkable Schema) throw. Runtime data failures return `Result.fail(MigrationRefused)`. |
| **Rule 22 (Typed refs, never magic strings)** | `Migration.machine` maps arms by passing the arm values (`from.Deposit`, `to.Credit`), resolved via `memberName`. Fields are accessed via `PathAccessor`s (`from.balance`). Zero string arm tags or field-name strings in call sites. |
| **Rule 23 (One base, one door)** | `@doeixd/metakit/migration` imports only public kernel primitives (`Path`, `Expr`, `Rec`, `Node`, `Schema`); readers live in their own subpaths (`/prove`, `/sql`, `/compile`, `/tooling`, `/history`). |
| **Rule 26 (Values never import readers)** | `migrationShape.ts`, `migrationMake.ts`, `migrationMachine.ts`, and `redactedFlow.ts` import zero readers (no `eval`, `prove`, `sql`, `compile`, `hash`, `encode`, `history*`). Running, proving, lowering, and hashing are separate reader functions taking the value. |
| **Rule 29 (Subpath namespace)** | Published at `@doeixd/metakit/migration` (named module exports), never an object literal on the root barrel. |
| **Rule 17 (<20k chars/file)** | Split into small focused modules (see §8), each budgeted well under 20,000 characters. |

---

## 3. Core Data Model (`@doeixd/metakit/migration`)

A migration is a heteromorphic transition `From -> To` (with optional host-`supplied` context such as `now` or `defaultCurrency`, and no untrusted `input`).

### 3.1 Environments and Types (`migrationShape.ts`)

```ts
import type { Option, Pipeable, Schema } from 'effect'
import type { Expr, PathAccessor } from './path.js'
import type { NoSupplied, SuppliedShape } from './transitionShape.js'
import type { WholeCheck } from './wholeCheck.js'
import type { WriteHolds } from './writeHolds.js'

/** Environment seen by a migration's `when` guard and `transform` expression. */
export interface MigrationEnv<From, Supplied = NoSupplied> {
  readonly from: From
  readonly supplied: Supplied
}

/** Environment seen by a migration's optional `ensures` postcondition. */
export interface MigrationPostEnv<From, To, Supplied = NoSupplied> {
  readonly from: From
  readonly supplied: Supplied
  readonly to: To
}

export interface MigrationPaths<From, Supplied> {
  readonly from: PathAccessor<MigrationEnv<From, Supplied>, From>
  readonly supplied: PathAccessor<MigrationEnv<From, Supplied>, Supplied>
}

export interface MigrationPostPaths<From, To, Supplied> {
  readonly from: PathAccessor<MigrationPostEnv<From, To, Supplied>, From>
  readonly supplied: PathAccessor<MigrationPostEnv<From, To, Supplied>, Supplied>
  readonly to: PathAccessor<MigrationPostEnv<From, To, Supplied>, To>
}

/**
 * Pre-assembled Schema checks and hold plan compiled once from `rebuilt(...)`
 * at definition time, so `Migration.run` validates and rebuilds held forms
 * (`Option`, `KeyedTable`, `ReadonlySet`/`HashSet`, `BigDecimal`, `DateTime.Utc`)
 * with read-once isolation and without re-walking ASTs.
 */
export interface MigrationKeeps {
  readonly from: WholeCheck
  readonly supplied: Option.Option<WholeCheck>
  readonly to: WholeCheck
  readonly toHoldPlan: Option.Option<WriteHolds>
}

/**
 * A declarative, first-class migration from `From` to `To`.
 * Total when `isTotal` is true (`when` omitted); partial when `when` is given.
 */
export interface Migration<
  From,
  To,
  Supplied = NoSupplied,
> extends Pipeable.Pipeable {
  readonly _tag: 'Migration'
  readonly fromSchema: Schema.Codec<From, unknown, unknown, unknown>
  readonly toSchema: Schema.Codec<To, unknown, unknown, unknown>
  readonly suppliedSchema: Option.Option<Schema.Codec<Supplied, unknown, unknown, unknown>>
  readonly isTotal: boolean
  readonly when: Expr<MigrationEnv<From, Supplied>, boolean | null>
  readonly transform: Expr<MigrationEnv<From, Supplied>, To>
  readonly ensures: Option.Option<Expr<MigrationPostEnv<From, To, Supplied>, boolean | null>>
  readonly keeps: MigrationKeeps
}
```

### 3.2 Constructors (`migrationMake.ts`)

#### `Migration.make`

```ts
export const make = <
  F extends Schema.Top,
  T extends Schema.Top,
  Sup extends SuppliedShape = NoSupplied,
>(config: {
  readonly from: F
  readonly to: T
  readonly supplied?: Sup
  /** Optional precondition (partial migration). Omit for a total migration (`Lit(true)`). */
  readonly when?: (
    env: MigrationPaths<F['Type'], Path.EnvOf<Sup>>,
  ) => ExprInput<MigrationEnv<F['Type'], Path.EnvOf<Sup>>, boolean | null>
  /** Declarative expression building `To` from `{ from, supplied }`. */
  readonly transform: (
    env: MigrationPaths<F['Type'], Path.EnvOf<Sup>>,
  ) => ExprInput<MigrationEnv<F['Type'], Path.EnvOf<Sup>>, T['Type']>
  /** Optional relational postcondition over `{ from, supplied, to }`, proved by `Prove.migration`. */
  readonly ensures?: (
    env: MigrationPostPaths<F['Type'], T['Type'], Path.EnvOf<Sup>>,
  ) => ExprInput<MigrationPostEnv<F['Type'], T['Type'], Path.EnvOf<Sup>>, boolean | null>
}): Migration<F['Type'], T['Type'], Path.EnvOf<Sup>>
```

Definition-time checks (rule 11, rule 28 — zero evaluation):
1. **Schema hardening (H4, `#768`/`#770`):** `from`, `to`, and `supplied` are each passed through `frozen(...)` (preventing post-definition AST mutation), `declineUnwalkable(...)` (rejecting unwalkable declarations), and `rebuilt(...)` (ensuring runtime checks match representation ids).
2. **Closedness:** `when` and `transform` are checked closed over roots `['from', 'supplied']`; `ensures` over `['from', 'supplied', 'to']`.
3. **Secret-flow enforcement (H5):** Using the shared reader-free `redactedFlow.ts` module:
   - Rejects any read of a `Schema.Redacted` place (in `from` or `supplied`) inside `when` or `ensures` (prevents secret-dependent guard refusals or row selection).
   - Rejects any flow from a `Schema.Redacted` place (in `from` or `supplied`) into a non-redacted place of `toSchema` inside `transform`.
4. **Pre-compiled checks and hold plan (H4):** `keeps` stores `checkerOf(rebuilt(from))`, `checkerOf(rebuilt(supplied))`, `checkerOf(rebuilt(to))`, and `compileHoldPlan(rebuilt(to).ast, [])`.

#### `Migration.carry` — ergonomic struct evolution without a second representation

Real migrations typically keep 18 of 20 fields unchanged and add, rename, or reshape 2. Rather than adding a second migration AST, `Migration.carry` is a pure expression helper that emits an ordinary `rec.make` node:

```ts
/** Keys of `To` that are optional in `To` (`Schema.optionalKey`). */
type OptionalKeysOf<T> = {
  [K in keyof T]-?: {} extends Pick<T, K> ? K : never
}[keyof T]

/**
 * Required fields of `To` that cannot be copied directly from `From` are required;
 * compatible fields and `optionalKey` fields of `To` are optional overrides (M5).
 */
export type CarryOverrides<Env, From, To> = {
  readonly [K in Exclude<keyof To, OptionalKeysOf<To>> as K extends keyof From
    ? Path.Read<From[K]> extends Path.Read<To[K]>
      ? never
      : K
    : K]: ExprInput<Env, Path.Read<To[K]>>
} & {
  readonly [K in keyof To as K extends OptionalKeysOf<To>
    ? K
    : K extends keyof From
      ? Path.Read<From[K]> extends Path.Read<To[K]>
        ? K
        : never
      : never]?: ExprInput<Env, Path.Read<To[K]>>
}

export const carry = <
  Env,
  From extends Readonly<Record<string, unknown>>,
  ToSchema extends StructSchema,
>(
  from: PathAccessor<Env, From>,
  to: ToSchema,
  overrides: CarryOverrides<Env, From, ToSchema['Type']>,
): Expr<Env, ToSchema['Type']>
```

`Schema.optionalKey` handling (M5):
- Optional keys of `To` that are absent from `From` are optional in `overrides` (omitted from the constructed record if not supplied).
- When both `From` and `To` declare the same `Schema.optionalKey` field (and `To` does **not** also admit `null` via `NullOr`), `Migration.carry` sets `omitNull: true` on its `rec.make` `FieldSpec` tuple (`ops/rec.ts:92`), so an absent `from.<k>` is omitted cleanly rather than written as `null`.
- If a field of `To` is **both** `Schema.optionalKey` and `Schema.NullOr` (ambiguous between omitted key and explicit `null`), `Migration.carry` throws at definition time asking for an explicit override or `Rec.make`.

Example:

```ts
const AccountV1 = Schema.Struct({
  id: Schema.String,
  owner: Schema.String,
  balanceDollars: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  legacyNote: Schema.NullOr(Schema.String),
})

const AccountV2 = Schema.Struct({
  id: Schema.String,
  owner: Schema.String,
  balanceCents: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  currency: Schema.Literals(['USD', 'EUR']),
})

const v1ToV2 = Migration.make({
  from: AccountV1,
  to: AccountV2,
  when: ({ from }) => Ord.lte(from.balanceDollars, 90_071_992_547_409), // safe-int guard
  transform: ({ from }) =>
    Migration.carry(from, AccountV2, {
      balanceCents: Num.mul(from.balanceDollars, 100),
      currency: 'USD',
    }),
  ensures: ({ from, to }) => Eq.is(to.balanceCents, Num.mul(from.balanceDollars, 100)),
})
```

#### Composition: `Migration.compose` and `Migration.chain`

1. **`Migration.compose(m1, m2)`** (`Migration<V1, V2, S1>`, `Migration<V2, V3, S2>` $\to$ `Migration<V1, V3, S1 & S2>`):
   - Fuses two migrations into **one** `Migration<V1, V3, S1 & S2>` via capture-avoiding path substitution (`Node.substitutePaths` + `project`, W12 item 23):
     - `when` = `Bool.and(m1.when, subst(m2.when, from := m1.transform))`
     - `transform` = `subst(m2.transform, from := m1.transform)`
     - `ensures` = conjunction of substituted `m1.ensures` (with `to := m1.transform`) and `m2.ensures` (with `from := m1.transform`) when present.
   - **Schema compatibility (L1, Rule 26):** Checks `m1.toSchema.ast === m2.fromSchema.ast` (throwing if mismatched). For overlapping `supplied` keys, compares Schemas by AST reference equality first (`===`) and falls back to a pure reader-free structural AST comparator (so two migrations each declaring `supplied: { now: Schema.Int }` compose cleanly without importing `schemaInterface` / `hash.ts` into the value layer). Throws if overlapping `supplied` keys have incompatible Schemas.
   - Re-runs `Migration.make`'s secret-flow and closedness checks on the fused migration.
   - Best for 2–3 hops that should lower to a **single** SQL `UPDATE`/`SELECT` or a single `Compile.migration` function.

2. **`Migration.chain(m1, m2, ...)`** $\to$ `MigrationChain<V1, Vn, Sup>`:
   - Keeps an ordered list of hops `[m1, m2, ..., mk]` without AST substitution, verifying adjacent `m_i.toSchema.ast === m_{i+1}.fromSchema.ast`.
   - `Migration.runChain` steps hop-by-hop (validating each intermediate Schema), `Prove.migrationChain` proves each hop independently in $O(k)$ time with zero expression blowup, and `History` segments record one checkpoint per hop.

#### Reversibility: `Migration.reversible`

```ts
export interface ReversibleMigration<
  From,
  To,
  SupUp = NoSupplied,
  SupDown = NoSupplied,
> {
  readonly _tag: 'ReversibleMigration'
  readonly up: Migration<From, To, SupUp>
  readonly down: Migration<To, From, SupDown>
  /**
   * Optional equivalence predicate over `{ before: From, after: From }` for lossy-but-consistent
   * rollbacks. When omitted, `Prove.roundTrip` proves per-field MetaKit `Eq.is` equality (§6.2).
   */
  readonly equivalence: Option.Option<
    Expr<{ readonly before: From; readonly after: From }, boolean | null>
  >
}

export const reversible = <From, To, SupUp, SupDown>(config: {
  readonly up: Migration<From, To, SupUp>
  readonly down: Migration<To, From, SupDown>
  readonly equivalence?: (env: {
    readonly before: PathAccessor<{ readonly before: From; readonly after: From }, From>
    readonly after: PathAccessor<{ readonly before: From; readonly after: From }, From>
  }) => ExprInput<{ readonly before: From; readonly after: From }, boolean | null>
}): ReversibleMigration<From, To, SupUp, SupDown>
```

---

## 4. Machine Migration & Command/Answer Upcasting (W12 Item 46(f))

A `Machine` has both a state Schema and a set of named transition arms (`'client'`, `'answer'`, and `'internal'` origins). When `M1` evolves to `M2`, both stored state and pending commands / in-flight answers must cross the boundary safely.

### 4.1 Typed Arm Dispositions (`migrationMachine.ts`, Rule 22)

No arm is ever named by a string at a call site. `Migration.machine` passes `from: M1['transitions']` and `to: M2['transitions']` into the `commands` callback, and every disposition takes the arm values directly:

```ts
export type UpcastEnv<FromState, FromArm> = {
  readonly state: FromState
  readonly input: InputOf<FromArm>
  readonly supplied: SuppliedOf<FromArm>
}

export type ArmDisposition<FromState, FromArm, ToArm> =
  | {
      readonly _tag: 'Upcast'
      readonly fromArm: FromArm
      readonly toArm: ToArm
      readonly when: Expr<UpcastEnv<FromState, FromArm>, boolean | null>
      readonly input: Expr<UpcastEnv<FromState, FromArm>, InputOf<ToArm>>
      /** Optional transform for `toArm`'s `supplied` values; required if `suppliedSchema` changed (M2). */
      readonly supplied: Option.Option<Expr<UpcastEnv<FromState, FromArm>, SuppliedOf<ToArm>>>
      /** Opt-in: ask `Prove.machineMigration` to prove diagram commutation `state(step(A1)) == step(A2, state)`. */
      readonly commutes: boolean
    }
  | {
      readonly _tag: 'Retire'
      readonly fromArm: FromArm
      readonly reason: string
    }
```

Three constructors:

- **`Migration.keep(fromArm, toArm, options?: { commutes?: boolean })`**:
  Identity upcaster `({ input }) => input` (and identity `supplied`). Compile-time error if `InputOf<FromArm>` is not assignable to `InputOf<ToArm>` or `SuppliedOf<FromArm>` is not assignable to `SuppliedOf<ToArm>`. Handles both unchanged arms and renamed arms (`from.Deposit -> to.Credit`) with zero boilerplate.
- **`Migration.upcast(fromArm, toArm, { when?, input, supplied?, commutes? })`**:
  Declarative expression upcaster mapping `{ state, input, supplied }` (from `M1`) to `InputOf<ToArm>` (and optionally `SuppliedOf<ToArm>`, M2). When `supplied` is omitted, `fromArm.suppliedSchema` and `toArm.suppliedSchema` must be structurally compatible (checked at compile time and definition time).
- **`Migration.retire(fromArm, reason)`**:
  Explicitly retires an arm or wait-answer. `reason` must be non-empty (throws at definition time otherwise).

### 4.2 `Migration.machine` (`migrationMachine.ts`)

```ts
export const machine = <
  M1 extends AnyMachine,
  M2 extends AnyMachine,
  Sup extends SuppliedShape = NoSupplied,
  const Dispositions extends ReadonlyArray<
    ArmDisposition<StateOf<M1>, ArmOf<M1>, ArmOf<M2>>
  > = readonly [],
>(config: {
  readonly from: M1
  readonly to: M2
  readonly state: Migration<StateOf<M1>, StateOf<M2>, Path.EnvOf<Sup>>
  readonly commands: (arms: {
    readonly from: M1['transitions']
    readonly to: M2['transitions']
  }) => Dispositions
} & ExhaustiveArmsCheck<M1, Dispositions>): MachineMigration<M1, M2, Path.EnvOf<Sup>>
```

Definition-time checks (rule 11):
- **Schema match (L1):** `config.state.fromSchema.ast === M1.stateSchema.ast` and `config.state.toSchema.ast === M2.stateSchema.ast`.
- **Arm membership & exhaustiveness:** Every `fromArm` is resolved via `memberName(M1.transitions, fromArm, ...)` and every `toArm` via `memberName(M2.transitions, toArm, ...)`. Every arm of `M1.transitions` appears **exactly once** (missing or duplicate arm throws).
- **Strict exact-origin preservation (M2, rows 164 & 180):** `'client' -> 'client'`, `'answer' -> 'answer'`, `'internal' -> 'internal'`, with `Retire` permitted for all three. Any cross-origin upcast throws at definition time.
- **Secret-flow safety (H5):** Using `redactedFlow.ts`, rejects any upcast `when` reading a `Schema.Redacted` place, and rejects any upcast `input`/`supplied` expression copying a `Schema.Redacted` place into a non-redacted place of `toArm`.
- **Pre-compiled checks:** Stores a `ReadonlyMap<string, CompiledDisposition>` (keyed by resolved `fromArm` tag, avoiding plain object prototype lookup) with `WholeCheck`s + `HoldPlan`s for `toArm.inputSchema` and `toArm.suppliedSchema`.

### 4.3 `History` Segment Crossing & Command Upcasting (`historyMigrate.ts` on `@doeixd/metakit/history`)

Placed in `@doeixd/metakit/history` (M4) so `@doeixd/metakit/migration` imports zero `history*` modules.

```ts
export class CrossSegmentError extends Data.TaggedError('CrossSegmentError')<{
  readonly reason: 'unbranded' | 'invalid-origin' | 'drifted-pins' | 'redacted-read'
  readonly detail: string
}> {}

export class UpcastRefused extends Data.TaggedError('UpcastRefused')<{
  readonly migration: Option.Option<Digest<'machine-migration'>>
  readonly arm: string
  readonly why:
    | 'UnknownArm'
    | 'Retired'
    | 'State'
    | 'Input'
    | 'Supplied'
    | 'Guard'
    | 'GuardRefused'
    | 'Evaluation'
    | 'Invalid'
  readonly at: ReadonlyArray<SegmentWire>
  readonly reason?: string | undefined
}> {}

/**
 * Fold a single segment's entries from `segment.start` regardless of `segment.previous`
 * (H3: keeps `History.replay` refusing `has-previous` for whole-run replay while allowing
 * chained segment migration `M1 -> M2 -> M3`).
 */
export const replaySegment = <M extends AnyMachine>(
  machine: M,
  segment: History.Recorded<M>,
): Result.Result<StateOf<M>, History.ReplayError>

/**
 * Migrate a recorded `M1` segment's final state across `mm` and start a new
 * `Recorded<M2>` segment whose `previous` is `Option.some(hash(segment))`.
 * Never mutates or rewrites `segment`.
 */
export const crossSegment = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
  segment: History.Recorded<M1>,
  options?: { readonly supplied?: Supplied; readonly foreign?: ForeignImplementations },
): Effect.Effect<
  { readonly segment: History.Recorded<M2>; readonly finalStateV1: StateOf<M1> },
  | MigrationRefused
  | CrossSegmentError
  | History.ReplayError
  | History.HistoryEncodeError
  | History.HistorySchemaError
>

/**
 * Upcast a pending command (or in-flight wait answer) captured under `M1`
 * against the pre-migration state `stateV1` into a `SentCommand<M2>`,
 * or refuse it naming the migration and retired/failing arm.
 */
export const upcastCommand = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
  stateV1: StateOf<M1>,
  command: History.SentCommand<M1>,
  options?: { readonly supplied?: Supplied; readonly foreign?: ForeignImplementations },
): Result.Result<History.SentCommand<M2>, UpcastRefused>
```

**Runtime & security invariants (H3, H4, M2):**
1. **Decision 253 checks in `crossSegment`:** Verifies `isBrandedHistory(segment)` and `segment._tag === 'Recorded'` at runtime; verifies `segment.pins` match `mm.from` (failing with `CrossSegmentError('drifted-pins')` if stale); validates `History.schema(mm.to)` (failing with `HistorySchemaError` if `mm.to` violates redaction/codec rules).
2. **Redacted writes during segment replay (H3):** When `replaySegment` applies recorded `ObservedWrite`s, any redacted field written in `segment` holds `REDACTED_MARKER` (per `historyRecord.ts:118`, where journaled state secrets must allow absence per row 168: `Schema.Option(Schema.Redacted(T))` / `Schema.NullOr` / `Schema.optionalKey`). Before calling `Migration.run`, `crossSegment` normalizes any `REDACTED_MARKER` at an absent-capable redacted place to `Option.none()` / `null` (so `keeps.from` succeeds cleanly with zero secret materialization). If `mm.state.transform` applies a non-identity expression to a redacted place that was overwritten with `REDACTED_MARKER`, `crossSegment` fails with `CrossSegmentError('redacted-read')`.
3. **Hardened `upcastCommand` (H4, M2):** Looks up `command.arm` in `mm.dispositions` (`ReadonlyMap`, immune to prototype keys; refuses unknown arms with `UpcastRefused('UnknownArm')`). Runs `WholeCheck`s on `stateV1`, `command.input`, and `command.supplied`, threads their read-once copies into `evalNode` (with `foreignOf(options?.foreign)`), applies `HoldPlan`s and `WholeCheck`s for `toArm`'s `inputSchema` and `suppliedSchema`, and returns the isolated copies in `SentCommand<M2>`.

---

## 5. Direction of a Change & Predicate Implication (`@doeixd/metakit/prove`)

This half of W12 item 11 serves **W9 step 2's CLI** (`semanticDiff` direction) and **W12 item 64** (`implements(contract, transition)`).

### 5.1 `Prove.implies`

```ts
/**
 * Prove that for every environment admitted by `rebuilt(schema)` (or slice map),
 * whenever `antecedent` holds (`=== true`), `consequent` holds (`=== true`).
 *
 * Uses Tier 3 (`AbstractCheck.checkImplies`) first, then Z3 `refute`. Any `False`
 * verdict carries a replayed environment where `antecedent` evaluates to `true`
 * and `consequent` evaluates to `false`, `null`, or a `Refusal`.
 */
export const implies: {
  <S extends Schema.Top>(
    schema: S,
    antecedent: Expr.Expr<S['Type'], boolean | null>,
    consequent: Expr.Expr<S['Type'], boolean | null>,
    options?: ProveOptions<S['Type']>,
  ): Effect.Effect<Proof, SolverUnavailableError>
  <Shape extends Readonly<Record<string, Schema.Top>>>(
    shape: Shape,
    antecedent: Expr.Expr<Path.EnvOf<Shape>, boolean | null>,
    consequent: Expr.Expr<Path.EnvOf<Shape>, boolean | null>,
    options?: ProveOptions<Path.EnvOf<Shape>>,
  ): Effect.Effect<Proof, SolverUnavailableError>
}
```

**Soundness details (H7, L3):**
- **Rebuilt slices (L3):** Every Schema passed to `Prove.implies` is wrapped in `rebuilt(schema)` before constructing `slices`, so both Z3 (`Expr.rulesOf`) and witness replay (`Schema.is` in `prove/witness.ts:281`) observe identical rebuilt checks (`#768`/`#770`).
- **Kleene-sound Tier 3 (H7):** `Prove.implies` **never** lowers to `AbstractCheck.checkInvariant` over `Expr.implies(antecedent, consequent)` (`!antecedent || consequent`), which is unsound when `antecedent` is `null` or `Refusal`. Instead, it runs a dedicated `AbstractCheck.checkImplies(slices, antecedent, consequent)` that refines the abstract environment by `holds(antecedent)` (as `AbstractState` does for transition `when` guards) and returns **only `True` or `Unknown`** (never un-replayed `False`). On `Unknown`, it escalates to Z3 `refute(slices, [antecedent], [consequent], options, env => holdsOf(antecedent, env) && !holdsOf(consequent, env))`.
- **Unread checks on `schema`:** Because unread checks *restrict* the domain, Z3 `Unsat` on the wider domain is sound (`True`), while any Z3 `Sat` model is replayed against `Schema.is(rebuilt(schema))` — rejecting candidates that violate unread checks as `Unknown('unreplayed')`, never a spurious `False`.

### 5.2 `Prove.direction` and `ChangeDirection`

```ts
export type ChangeDirection = Data.TaggedEnum<{
  /** `before <=> after` on every value of the Schema. */
  Equal: { readonly forward: Proof; readonly backward: Proof }
  /** `before => after`, and `after` also admits `witness` (which `before` rejects). */
  Weaker: {
    readonly forward: Proof
    readonly backward: Proof
    readonly witness: Readonly<Record<string, unknown>>
  }
  /** `after => before`, and `before` also admits `witness` (which `after` rejects). */
  Stronger: {
    readonly forward: Proof
    readonly backward: Proof
    readonly witness: Readonly<Record<string, unknown>>
  }
  /** Neither implies the other; both directions have replayed witnesses. */
  Incomparable: {
    readonly forward: Proof
    readonly backward: Proof
    readonly onlyBefore: Readonly<Record<string, unknown>>
    readonly onlyAfter: Readonly<Record<string, unknown>>
  }
  /**
   * At least one direction is `Unknown`. Kept strictly apart from the four
   * decided outcomes (rule 2); `forward` and `backward` preserve whichever
   * half (and witness, if any) was decided.
   */
  Unknown: {
    readonly forward: Proof
    readonly backward: Proof
    readonly reason: string
  }
}>
export const ChangeDirection = Data.taggedEnum<ChangeDirection>()
```

Truth table for `(forward = implies(before, after), backward = implies(after, before))`:

| `forward` (`before => after`) | `backward` (`after => before`) | `ChangeDirection` |
|---|---|---|
| `True` | `True` | `Equal` |
| `True` | `False(w)` | `Weaker { witness: w }` |
| `False(w)` | `True` | `Stronger { witness: w }` |
| `False(w1)` | `False(w2)` | `Incomparable { onlyBefore: w1, onlyAfter: w2 }` |
| Either is `Unknown` | Either is `Unknown` | `Unknown { forward, backward, reason }` |

**Timeout budget:** `Prove.direction` caps `forward` at `Math.max(1, Math.floor(timeoutMs / 2))` and gives `backward` the remaining budget (`timeoutMs - elapsed`), ensuring both halves stay within the caller's total `timeoutMs`.

### 5.3 Higher-Level Direction Helpers

1. **`Prove.schemaDirection(beforeSchema, afterSchema, options?)` (H1):**
   - Runs `rebuilt(beforeSchema)` and `rebuilt(afterSchema)` first (`#768`/`#770`).
   - Performs an explicit recursive **structural compatibility walk** over both ASTs:
     - Verifies identical struct keys, identical absence forms (`absenceOf`), identical literal sets (or tracks subset/superset literal sets on the common carrier), and identical array/tuple structure. If keys or base types differ incompatibly $\to$ `ChangeDirection.Unknown` naming the path.
     - Explicitly checks unmodelled declarations (`Schema.Redacted`, `Schema.Class`, `Schema.ReadonlyMap`, `Schema.HashMap`) and `Schema.Array` element ASTs (which `Expr.rulesOfExact` does not descend into): if either side has checks or differing inner ASTs inside an unmodelled declaration or array element, returns `ChangeDirection.Unknown` naming the path — **never** a false `Equal`.
   - Extracts `Expr.rulesOfExact` on both rebuilt Schemas and partitions `unread` into:
     - **Solver-modelled `Kind` checks:** `effect/schema/isInt`, `effect/schema/isFinite`, `metakit/noNul`.
     - **Genuinely unread checks:** everything else. If any genuinely unread check exists on either side $\to$ `ChangeDirection.Unknown` naming the check and path.
   - Builds the **common carrier Schema** by stripping non-`Kind` refinements while keeping identical `Kind` checks on each field (so `Schema.Int`, `Schema.Finite`, and `Text.schema` work seamlessly, including `AccountV1`/`AccountV2`). If a field's `Kind` differs between `before` and `after` (e.g. `Int` vs `Finite`, or `Text.schema` vs `Schema.String`), returns `ChangeDirection.Unknown` naming the field unless the `Kind` difference is explicitly modelled on the wider carrier.
   - Calls `Prove.direction(carrier, conjunction(beforeRules), conjunction(afterRules), options)`.

2. **`Prove.diffDirection(beforeEntries, afterEntries, options?)` (M3):**
   - Takes two arrays of live `DefinitionEntry`s plus optional `schemas?: ReadonlyMap<DeclarationId, Schema.Top>` (for `Definition.expr` entries and unattached `Transition`s whose `stateSchema` is `Option.none()`, since `DefinitionEntry` for `'Expr'` carries no root Schema).
   - Runs `Tooling.manifest` + `Tooling.semanticDiff` first.
   - For every `id` in `diff.changed` present on both sides with matching `kind`:
     - `Expr`: `Prove.direction` using `options?.schemas?.get(id)`, or `ChangeDirection.Unknown` (`reason: 'no-schema'`) if absent.
     - `Transition`: `Prove.direction` on `before.when` vs `after.when` (and `ensures` when both exist), using `stateSchema` (or `options?.schemas?.get(id)`, else `Unknown('no-schema')`).
     - `Machine`: `Prove.schemaDirection` on `stateSchema`, plus per-arm guard `Prove.direction` for shared arm tags.
     - `Fn`: `Prove.direction` on `where` conjunctions and `ensures` conjunctions.
     - `Migration`: `Prove.direction` on `when` and `ensures` when `fromSchema` (and `toSchema` for `ensures`) match.
   - Keeps `@doeixd/metakit/tooling` Z3-free (rule 15); W9 step 2's CLI calls `Prove.diffDirection`.

### 5.4 Contract Refinement for W12 Item 64 (`implements`)

With `Prove.implies` and `Prove.transition`:
1. **Precondition (contravariant):** `Prove.implies({ state, input, supplied }, contract.requires, transition.when)` must be `True` (a narrower guard yields `False(witness)` that replays).
2. **Postcondition & preservation (covariant):** `Prove.transition(stateSchema, transitionWithContractEnsures)` (with `when: contract.requires`, `ensures: contract.ensures`) must be `True`.
3. Both combine into one `Proof`: `True` iff both are `True`; `False` with replayed witness if either is `False`; `Unknown` otherwise.

---

## 6. Every Reader's Specification

### 6.1 Reference Evaluator (`migrationRun.ts`, H4 & H5)

```ts
/** Structured refusal aligned with `WholeFailure` / `WhyWire`: paths stop at redacted ancestors (H5). */
export type MigrationWhy = Data.TaggedEnum<{
  State: { readonly at: ReadonlyArray<SegmentWire> }
  Supplied: { readonly at: ReadonlyArray<SegmentWire> }
  Guard: { readonly answer: false | null }
  GuardRefused: { readonly refusal: Node.Refusal }
  Evaluation: { readonly refusal: Node.Refusal }
  Invalid: { readonly at: ReadonlyArray<SegmentWire> }
  Unreadable: {
    readonly stage: 'From' | 'Supplied' | 'To'
    readonly at: ReadonlyArray<SegmentWire>
  }
  Unavailable: {
    readonly stage: 'From' | 'Supplied' | 'To'
    readonly at: ReadonlyArray<SegmentWire>
  }
}>

export interface MigrationRefused {
  readonly _tag: 'MigrationRefused'
  readonly why: MigrationWhy
}

/** Run `migration` on `from` (and optional `supplied`), with read-once isolation and held-form rebuilding. */
export const run = <From, To, Supplied>(
  migration: Migration<From, To, Supplied>,
  from: From,
  ...rest: [keyof Supplied] extends [never]
    ? [options?: { readonly foreign?: ForeignImplementations }]
    : [supplied: Supplied, options?: { readonly foreign?: ForeignImplementations }]
): Result.Result<To, MigrationRefused>
```

Execution order (identical to `Transition.step` & rows 247/250):
1. Read `options?.foreign` once by own data property via `foreignOf` (`transitionRun.ts:75-89`).
2. Validate `from` with `migration.keeps.from` $\to$ produces isolated copy `fromCopy` (or fails with `State` / `Unreadable` / `Unavailable`, path truncated via `stopStringPathAtRedacted`).
3. Validate `supplied` with `migration.keeps.supplied` $\to$ produces isolated copy `suppliedCopy` (or fails with `Supplied` / `Unreadable` / `Unavailable`).
4. Evaluate `migration.when` over `{ from: fromCopy, supplied: suppliedCopy }`:
   - `Refusal` $\to$ `GuardRefused` (rule 3: refusal decides before null).
   - `false` or `null` $\to$ `Guard({ answer })`.
5. Evaluate `migration.transform` over `{ from: fromCopy, supplied: suppliedCopy }`:
   - `Refusal` $\to$ `Evaluation`.
6. Apply `migration.keeps.toHoldPlan` (if present) to rebuild held forms (`Option`, `KeyedTable`, `ReadonlySet`/`HashSet`, `BigDecimal`, `DateTime.Utc`) $\to$ `Invalid` on hold refusal.
7. Validate the held output with `migration.keeps.to` $\to$ return the isolated copy `toCopy` (or fail with `Invalid` / `Unreadable` / `Unavailable`, path truncated at redacted ancestors).

`Migration.can(migration, from, ...)` evaluates steps 1–4 and returns `boolean`.

### 6.2 Prover (`prove/migration.ts`, H2, M1, M6)

```ts
export const migration = <From, To, Supplied>(
  m: Migration<From, To, Supplied>,
  options?: ProveOptions,
): Effect.Effect<Proof, SolverUnavailableError>

export const roundTrip = <From, To, SupUp, SupDown>(
  rev: ReversibleMigration<From, To, SupUp, SupDown>,
  options?: ProveOptions & { readonly bidirectional?: boolean },
): Effect.Effect<RoundTripReport, SolverUnavailableError>

export const machineMigration = <M1 extends AnyMachine, M2 extends AnyMachine, Supplied>(
  mm: MachineMigration<M1, M2, Supplied>,
  options?: ProveOptions,
): Effect.Effect<MachineMigrationReport<TagOf<M1>>, SolverUnavailableError>
```

**Soundness of `Prove.migration` (H2):**
- Slices use `rebuilt(m.fromSchema)` at `['from']` and `rebuilt(m.suppliedSchema)` at `['supplied']`.
- Runs Tier 3 (`resultFit`) on `transform` against `rebuilt(m.toSchema)` first; **never** upgrades a Tier 3 `Gap` to `True`.
- **Recursive well-definedness (H2):** Never wraps a `rec.make` node in `isNull(...)` (which `prove/lowerOpsSets.ts:292` rejects as unsupported). Instead, `wellDefinedGoals(node)` recurses through `rec.make` field expressions and `If`/`Match` branches (guarding branch goals by their conditions), emitting `isNull(e) || !isNull(e)` only on scalar/path/call leaves.
- **Struct-invariant-aware `recordFits` (H2):** Factors `recordFits` in `prove/transition.ts` to accept an explicit root slice prefix (`['to']` or `[]`) and to check root struct invariants via `Expr.rulesOfExact(rebuilt(memberSchema))` + `substituteRecordRule` (refusing only on genuinely unmodelled `unread` checks, never throwing on `member.checks.length > 0`).
- **Witness replay (rule 24):** Every Z3 `Sat` model is replayed through `Migration.run(m, from, supplied)` and `m.ensures`. Unreproducible models become `Unknown('unreplayed')`.
- **EvidenceStore caching (M6):** Keyed by `migrationHashes(m).contract` + solver identity + `front` + `timeoutMs` + `factAssumptions`.

**Soundness of `Prove.roundTrip` (M1, M6):**
- Default equality (when `rev.equivalence` is `Option.none()`): per-field MetaKit `Eq.is` over `From`'s fields (documenting `-0 === +0` and `NaN`/NUL refusal semantics).
- **Absence & uncomparable-field guard (M1):** If `rev.equivalence` is absent, declines with `Unknown` if `From` declares multiple distinct absent forms on a field (e.g. `optionalKey` + `NullOr`) that `Expr` conflates, or if `From` holds `Keyed`/`Set`/`Redacted` fields that Z3 cannot structurally compare.
- **Supplied quantification (M1):** `SupUp` and `SupDown` are quantified **independently** by default; callers needing shared supplied values share one `Supplied` parameter or pass `Prove.assume`.
- **Retraction claims (rule 4):** Never trusts unproved `retraction` claims on foreign operations; derived operations are inlined and proved, while primitive foreign operations return `Unknown` unless backed by an explicit `Prove.assume` fact.
- **EvidenceStore caching (M6):** Cached under `domains.reversibleMigrationContract` (`upContract`, `downContract`, `equivalence`) + `bidirectional`, `front`, `timeoutMs`, and `factAssumptions`.

**Soundness of `Prove.machineMigration` (M6):**
- Proves and caches boolean `True` proof sub-goals in `EvidenceStore` via `throughStore`: `Prove.migration(mm.state)`, each upcast arm's input/supplied Schema preservation. It answers `Unknown` for a `commutes: true` arm: that claim is tried on sampled cases by `Conformance.checkMachineMigration`, not proved.
- Computes per-arm guard `ChangeDirection` (`Weaker`/`Stronger`/`Equal`/`Incomparable`/`Unknown`) fresh via `Prove.direction` (not cached in `StoredProof`).

### 6.3 SQL Lowering (`sqlMigration.ts` on `@doeixd/metakit/sql`, H5 & H6)

All three SQL lowerers share `sqlLowering.ts` and `sqlStatements.ts`, use `rebuilt(fromSchema)` / `rebuilt(toSchema)`, and refuse with `LowerUnsupportedError` if `when` reads a `Schema.Redacted` field or `transform` reads/writes a `Schema.Redacted` field into a non-redacted column (H5).

1. **`Sql.migrationPreflight(table, migration, options?)`** $\to$ `Result<SqlFragment<D>, LowerUnsupportedError>`:
   - Emits a parameterized `SELECT` finding every existing row in `table` that would fail `Migration.run`:
     - `NOT (<fromCheck> IS TRUE)` (when `includeFromChecks` is true, default `true`), OR
     - `NOT (<when> IS TRUE)` (for partial migrations), OR
     - `<transform refuses>` (via `lowerRefusal` on every output column expression), OR
     - **Full `toSchema` fit negation (H6):** for every column of `toSchema`, emits `(<expr>) IS NULL` whenever `toSchema` rejects `null` (catching nullable-to-non-null writes that `lowerCheckPartial` alone returns `TRUE` for), plus `NOT (<kindRule> IS TRUE)`, `NOT (<literalRules> IS TRUE)`, and `NOT (<toCheck(transform(row))> IS TRUE)`.
   - Fails with `LowerUnsupportedError` on any check SQL cannot enforce faithfully (rule 6); `Sql.migrationPreflightPartial` returns `{ sql, omitted }` matching `Sql.toCheckPartial`.
   - **Operational guarantee:** If `migrationPreflight` returns 0 rows on a snapshot, every row in `table` is guaranteed to succeed under `Migration.run` and `migrationUpdate`/`migrationSelect`.

2. **`Sql.migrationUpdate(table, migration, options?)`** $\to$ `Result<SqlFragment<D>, LowerUnsupportedError>`:
   - For same-table struct migrations (`transform` is `rec.make`): emits `SET <col> = <lowered(expr)>` only for changed/new columns.
   - Guards `WHERE <when> AND <no_refusal_guards> AND <toSchema_fit_screen>` (H6: atomic `writtenScreen` matching `sqlStatements.ts:708-709`, preventing invalid `V2` writes even without preflight or under concurrent row mutation).

3. **`Sql.migrationSelect(fromTable, migration, options?)`** $\to$ `Result<SqlFragment<D>, LowerUnsupportedError>`:
   - Emits `SELECT <lowered(expr_1)> AS <col_1>, ... FROM <fromTable> WHERE <when> AND <no_refusal_guards> AND <toSchema_fit_screen>` (H6).
   - Powers SQLite table-rebuild migrations (`INSERT INTO new_table (...) SELECT ...`) and dry-run previews.

### 6.4 Compiled JS Lowering (`compileMigration.ts` on `@doeixd/metakit/compile`, H4)

- `Compile.migration(m, options?)` $\to$ `(from: From, supplied?: Supplied) => Answer<To>` (plain JS function, zero Effect/Schema runtime).
- Emits `taken` for **both** `from` and `supplied` (read-once isolation), evaluates `when` and `transform`, emits `hold` for `toSchema`'s held forms, and emits `admits` + `decoded` for `toSchema` (H4).
- `Compile.source` emits a standalone ES module importing only `@doeixd/metakit/lowered`. Refuses unsupported nodes with `LowerUnsupportedError`.

### 6.5 Content Hashing & Tooling (`migrationHash.ts`, `toolingDefinitions.ts`, `toolingManifest.ts`, M6)

New hash domains in `hash.ts`:

| Domain | Tag | Payload |
|---|---|---|
| `domains.migration` | `metakit/migration@1` | `{ from: SchemaInterface, to: SchemaInterface, supplied: SchemaInterface \| null, when: ExprDigest, transform: ExprDigest }` |
| `domains.migrationContract` | `metakit/migration-contract@1` | `{ executable: MigrationDigest, ensures: ExprDigest \| null }` |
| `domains.reversibleMigrationContract` | `metakit/reversible-migration-contract@1` | `{ up: MigrationContractDigest, down: MigrationContractDigest, equivalence: ExprDigest \| null }` |
| `domains.machineMigration` | `metakit/machine-migration@1` | `{ from: MachineDigest, to: MachineDigest, state: MigrationDigest, commands: SortedDispositions }` |
| `domains.machineMigrationContract` | `metakit/machine-migration-contract@1` | `{ executable: MachineMigrationDigest, stateContract: MigrationContractDigest, commutes: SortedArmTags }` |

`DefinitionKind` adds `'migration'`, and `Definition.migration(id, migration, options?)` registers migrations in `SemanticIndex` and `manifest`. Adding `ensures` changes only `contract`, never `executable`.

---

## 7. Threat Model & Soundness Contract

| Threat / Failure Mode | Mitigation |
|---|---|
| **False `True` past unread Schema checks** | `Prove.migration` runs Tier 3 `resultFit` first and refuses to upgrade a `Gap` to `True`. `Prove.schemaDirection` walks both ASTs recursively and returns `Unknown` for unmodelled declarations (`Redacted`/`Class`/`Map`), array-element checks, or genuinely unread checks (H1). |
| **Spoofed Schema representation ids (`#768`/`#770`)** | `Migration.make`, `Prove.implies`, `Prove.schemaDirection`, `Prove.migration`, and `Sql.migration*` all pass Schemas through `rebuilt(...)` (and `frozen` + `declineUnwalkable` at definition time) (H1, H4, L3). |
| **TOCTOU getter mutation on inputs / `options.foreign`** | `Migration.run`, `upcastCommand`, and `Compile.migration` thread read-once copies from `WholeCheck`/`taken` into `evalNode` and read `options.foreign` once via `foreignOf` (H4). |
| **Kleene 3-valued / refusal unsoundness in `Prove.implies`** | Tier 3 uses a dedicated `AbstractCheck.checkImplies` (returning only `True \| Unknown`), never `Expr.implies` (`!A \|\| B`); Z3 `Sat` witnesses replay `holdsOf(A) && !holdsOf(B)` (H7). |
| **Spurious `False` counterexample from Z3** | Every `Sat` model across `Prove.*` is replayed against `Migration.run` / `holdsOf` / `Schema.is(rebuilt(schema))`; unreproducible models become `Unknown('unreplayed')` (rule 24). |
| **Collapsing `Unknown` into a decided direction** | `ChangeDirection` keeps `Unknown` strictly disjoint from `Equal`/`Weaker`/`Stronger`/`Incomparable` (rule 2). |
| **Trusting unproved `retraction` claims** | `Prove.roundTrip` ignores unproved `retraction` claims on foreign ops (rule 4); only derived bodies or explicit `Prove.assume` facts are used. |
| **Privilege escalation via command upcasting** | `Migration.machine` enforces exact origin preservation (`client -> client`, `answer -> answer`, `internal -> internal`) and `ReadonlyMap` arm lookup (M2). |
| **Secret leakage across migration (`Schema.Redacted`)** | `redactedFlow.ts` blocks redacted reads in `when`/`ensures` and redacted-to-plain flows in `transform`/`upcast` at definition time; `Sql.migration*` refuses redacted leaks; `MigrationWhy` uses `WholeFailure` paths truncated at redacted ancestors; `crossSegment` never materializes secret bytes (H3, H5). |
| **Silent SQL divergence / invalid `V2` writes** | `Sql.migrationPreflight` checks non-nullability, `kindRule`, `literalRules`, and `toCheck` on `transform(row)`; `migrationUpdate` and `migrationSelect` enforce the full `toSchema` fit screen atomically in `WHERE` (H6). |
| **Forged / drifted / chained `History` segments** | `crossSegment` enforces `isBrandedHistory`, `_tag === 'Recorded'`, `pins` match against `mm.from`, `History.schema(mm.to)`, and folds via `replaySegment` without rewriting old segment bytes (H3). |

---

## 8. File Layout (Rule 17: every file < 20k chars, Rule 26: strict DAG)

```text
Value layer (imports ZERO readers — rule 26; zero history*, hash*, eval*, prove*, sql*, compile*):
  packages/metakit/src/redactedFlow.ts         (~4k)  Pure AST secret-flow helpers shared by historyFlow.ts & migration*
  packages/metakit/src/migrationShape.ts       (~6k)  Types: Migration, ReversibleMigration, MachineMigration, ArmDisposition
  packages/metakit/src/migrationMake.ts        (~8k)  Migration.make, carry, compose, chain, reversible (L2 split)
  packages/metakit/src/migrationMachine.ts     (~7k)  Migration.machine, keep, upcast, retire, exact-origin & secret-flow checks (L2 split)

Reference & entry point:
  packages/metakit/src/migrationRun.ts         (~7k)  Migration.run, can, runChain, MigrationWhy, MigrationRefused (zero history* imports, M4)
  packages/metakit/src/migration.ts            (~2k)  Public entry `@doeixd/metakit/migration`

Readers / Artifact layer (each in its own existing subpath — M4):
  packages/metakit/src/migrationHash.ts        (~6k)  migrationExecutable, migrationContract, reversibleMigrationContract, machineMigrationHashes
  packages/metakit/src/prove/direction.ts      (~9k)  Prove.implies, Prove.direction, ChangeDirection, schemaDirection, diffDirection
  packages/metakit/src/prove/migration.ts      (~12k) Prove.migration, Prove.roundTrip, Prove.machineMigration
  packages/metakit/src/sqlMigration.ts         (~12k) Sql.migrationPreflight, migrationPreflightPartial, migrationUpdate, migrationSelect
  packages/metakit/src/compileMigration.ts     (~7k)  Compile.migration, source support
  packages/metakit/src/historyMigrate.ts       (~8k)  replaySegment, crossSegment, upcastCommand, CrossSegmentError, UpcastRefused (M4)
```

Minimal edits to existing files:
- `hash.ts`: add 5 domain entries (`migration`, `migrationContract`, `reversibleMigrationContract`, `machineMigration`, `machineMigrationContract`).
- `historyFlow.ts`: delegate pure AST secret-flow helpers to `redactedFlow.ts`.
- `prove/transition.ts`: factor `recordFits` to accept root slice prefix and check root struct `Expr.rulesOfExact` (H2).
- `abstract/check.ts`: add `checkImplies` returning `True | Unknown` (H7).
- `prove.ts`: re-export `implies`, `direction`, `schemaDirection`, `diffDirection`, `ChangeDirection`, `migration`, `roundTrip`, `machineMigration`.
- `sql.ts`: re-export `migrationPreflight`, `migrationPreflightPartial`, `migrationUpdate`, `migrationSelect`.
- `compile.ts`: re-export `migration`.
- `history.ts`: re-export `replaySegment`, `crossSegment`, `upcastCommand`, `CrossSegmentError`, `UpcastRefused`.
- `toolingDefinitions.ts`, `toolingAnalysis.ts`, `toolingManifest.ts`: add `'migration'` to `DefinitionKind` and `Definition.migration`.
- `package.json`: add `"./migration"` subpath export.

---

## 9. Phased Implementation Plan

### Phase 1: Implication & Direction of a Change (unblocks W12 item 64 & W9 step 2)
- Add `AbstractCheck.checkImplies` (H7) and implement `packages/metakit/src/prove/direction.ts` (`Prove.implies` with `rebuilt(schema)` slices, `Prove.direction`, `ChangeDirection`, `Prove.schemaDirection` with recursive structural + `Kind` + unmodelled-declaration checks, `Prove.diffDirection` with optional `schemas` map and `'migration'` support).
- **Tests:**
  - `test/prove-direction.test.ts`: all 5 `ChangeDirection` outcomes, Kleene null & refusal edge cases (verifying `antecedent = null | Refusal` never yields spurious `False`), `schemaDirection` on `Schema.Int`/`Finite`/`Text.schema`, `schemaDirection` returning `Unknown` on `Redacted`/`Array`/`Class`/`Map` check differences (never false `Equal`), `diffDirection` on `Expr`/`Transition`/`Machine`/`Fn`/`Migration` with and without `schemas`.
  - **Rule 24 generated agreement test:** seeded property test over random pairs of boolean expressions verifying `Equal`/`Weaker`/`Stronger`/`Incomparable` agree with `evalNode` across 1,000+ adversarial environments (null, NaN, `-0`, safe-int bounds, NUL text) and every witness replays.
  - Type tests (`test/types/direction.typecheck.ts`) + mutation spec (`test/prove-direction.mutations.ts`).

### Phase 2: Migration Value, Reference Evaluator, Hashing & Tooling
- Extract `redactedFlow.ts` and implement `migrationShape.ts`, `migrationMake.ts`, `migrationMachine.ts`, `migrationRun.ts`, `migrationHash.ts`, `migration.ts`, `hash.ts` domains, `tooling*.ts`, and `package.json` export.
- **Tests:**
  - `test/migration.test.ts`: total & partial migrations, `Migration.carry` (copied/added/dropped/overridden/`optionalKey`/`optionalKey+NullOr` refusal), `Migration.compose` (overlapping `supplied` structural match), `Migration.chain`, `Migration.reversible`, held forms (`Option`, `Sets.of`, `Arr.keyed`, `BigDecimal`, `DateTime.Utc`), TOCTOU getter isolation, spoofed `representation` id caught by `rebuilt`, secret-flow refusal in `when`/`ensures`/`transform`, redacted-path truncation in `MigrationWhy`, content hashing stability, `SemanticIndex` & `manifest`.
  - Rule 26 import-graph check: verify `redactedFlow.ts`, `migrationShape.ts`, `migrationMake.ts`, `migrationMachine.ts` reach zero readers, and `@doeixd/metakit/migration` reaches zero `history*` modules.
  - Type tests (`test/types/migration.typecheck.ts`) + mutation spec (`test/migration.mutations.ts`).

### Phase 3: Prover for Migrations & Round-Trip (`Prove.migration`, `Prove.roundTrip`)
- Factor `recordFits` in `prove/transition.ts` (H2) and implement `packages/metakit/src/prove/migration.ts` (recursive `wellDefinedGoals`, Tier 3 `resultFit` gap-safety, Z3 `refute` + witness replay, `EvidenceStore` caching for `migration` and `reversibleMigrationContract`).
- **Tests:**
  - `test/prove-migration.test.ts`: `Migration.carry` (`rec.make`) + struct-level `toSchema` `Expr.refine` proved `True`, broken `V2` invariant / `ensures` refuted with replaying witness, Tier 3 `Gap` never upgraded to `True`, `EvidenceStore` cache hits, `Prove.roundTrip` (lossless bijection, left-inverse retraction, lossy with `equivalence`, `optionalKey+NullOr`/`Keyed`/`Redacted` declining `Unknown`, independent `SupUp`/`SupDown`, broken rollback with replaying `{ before, migrated, rolledBack }` witness, unproved foreign `retraction` claim returning `Unknown`).
  - **Rule 24 generated agreement test** + mutation spec (`test/prove-migration.mutations.ts`).

### Phase 4: SQL & Compiled JS Lowerings
- Implement `packages/metakit/src/sqlMigration.ts` and `packages/metakit/src/compileMigration.ts`.
- **Tests:**
  - `test/sql-migration.test.ts`: live SQLite execution verifying exact row-for-row agreement between `Migration.run` and `Sql.migrationSelect`/`migrationUpdate`, `migrationPreflight` catching nullable-to-non-null `NULL` outputs (H6) and every row `Migration.run` refuses (0 false negatives, 0 false positives), atomic `toSchema` fit screen in `UPDATE`/`SELECT` `WHERE`, and `LowerUnsupportedError` on `Schema.Redacted` leaks (H5).
  - `test/compile-migration.test.ts`: differential test verifying `Compile.migration(m)(from, supplied)` agrees outcome-for-outcome with `Migration.run`, including TOCTOU getter isolation on `from` and `supplied` and held-form rebuilding (H4).
  - Mutation specs (`test/sql-migration.mutations.ts`, `test/compile-migration.mutations.ts`).

### Phase 5: Machine Migration & `History` Segment Crossing (W12 Item 46(f))
- Implement `Prove.machineMigration` and `packages/metakit/src/historyMigrate.ts` (`replaySegment`, `crossSegment`, `upcastCommand`).
- **Tests:**
  - `test/migration-machine.test.ts`: exhaustive typed-ref arm mapping, exact-origin enforcement (`client`/`answer`/`internal`), `upcast` with `supplied` transform, `ReadonlyMap` arm lookup (prototype-key safety), `Prove.machineMigration` (`EvidenceStore` caching on proof sub-goals + fresh `ChangeDirection`), chained `crossSegment` (`M1 -> M2 -> M3`) via `replaySegment`, Decision 253 runtime checks (unbranded, drifted pins, `History.schema(mm.to)`), redacted-write normalization & `redacted-read` refusal, in-flight wait answer upcast once or refused naming the migration.
  - Type tests (`test/types/migration-machine.typecheck.ts`) + mutation spec (`test/migration-machine.mutations.ts`).

---

## 10. Mapping to `item-11.md` Done-When & Review Checklist

| Clause in `item-11.md` / `reviews.md` | Satisfied by |
|---|---|
| Stored-data migration written as a transition, checked by prover from old invariant to new | Phases 2 & 3 (`Migration.make`, `Migration.carry`, `Prove.migration` with `rebuilt`, recursive well-definedness, factored `recordFits`, Tier 3 + Z3 + witness replay) |
| Pre-flight SQL (plus `UPDATE` / `SELECT` migration SQL) | Phase 4 (`Sql.migrationPreflight`, `migrationUpdate`, `migrationSelect` with full non-nullability/`kindRule`/`toSchema` fit screen, tested against live SQLite) |
| Decision on MetaKit vs. Entity ownership | §1 (MetaKit owns declarative migration + readers; Entity upcasters adopt it in Stage 3) |
| Direction of a change (`#739` P2; row 137): weaker / stronger / equal / incomparable, `Unknown` kept apart | Phase 1 (`Prove.implies`, `Prove.direction`, `ChangeDirection`, `Prove.schemaDirection`, `Prove.diffDirection`) |
| Unblocks W12 item 64 (`implements(contract, transition)`) | §5.4 + Phase 1 (`Prove.implies` with replaying witness on narrower guard) |
| Unblocks W12 item 46(f) (`History` segments + pending command / in-flight answer upcasting) | §4.3 + Phase 5 (`Migration.machine`, `replaySegment`, `crossSegment`, `upcastCommand`) |
| Reviews owed (`item-11.md`): design review of this note, bout, mutations, Jev, reader review held to reference (rule 24) | Re-review of this revised note before Phase 1 code; Rule 24 generated tests + mutation specs in Phases 1–5; Jev on published APIs; cross-family reader review per reader (`prove/direction`, `prove/migration`, `sqlMigration`, `compileMigration`) |
