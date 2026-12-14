# W12 Item 22 Design Note: What `@doeixd/metakit/policy` Lacks for `foldkit-guard`

**Status:** Revised for confirming design & security review (2026-12-14; addresses all 4 High, 4 Medium, and 3 Low findings from [`design-security-review-item22-2026-12-14.md`](./metakit/probes/design-security-review-item22-2026-12-14.md)). Covers [W12 item 22](./metakit/workstreams/W12/item-22.md), [row 83](./metakit/decisions/083.md), and the related-fold disclosure requirement of [row 205](./metakit/decisions/205.md) (`#699`, `#752` §10, `#753` §7).

**Thesis (`#699`, row 83).** Unify the *meaning* of authorization rules in `@doeixd/metakit/policy` so one typed term is read identically by runtime evaluation, partial evaluation, Postgres and SQLite SQL/Drizzle lowering, Tier 3 abstract checks, and Tier 4 Z3 proofs. Keep *enforcement* (principal resolution, Effect-ful server checks, CRUD/member/relation placement, redaction, write transactions, revision pinning, Sync/Agent admission, and `GuardServer.validate`) in `packages/guard` until Stage 3.

**Key result of probing the source:** Every gap in `/policy` closes with **zero new kernel AST node kinds** and **zero new primitive operations**. The wider environment (`row`, `next`, `input`, `principal`), non-weakening composition (`always`, `compose`, `restrict`), four-way decision separation (`Policy.decide`), options parity (K2's class), and principal-scoped vs disclosed related folds (`Policy.readable`, `Policy.allRows` as `RelationSource` variants) are all built over existing kernel primitives (`Path`, contravariant `Expr<in Env, out A>`, `Bool.and`, `Node.If`, `Opt.coalesce`, `Node.Rows`, `Node.rewriteReads`).

---

## 1. Gap Analysis (Probed Against Current Source)

### 1.1 Inventory of `packages/guard` Today

`packages/guard` (`foldkit-guard`, 8 subpath entries in `packages/guard/package.json`) already delegates expression evaluation to `@doeixd/metakit` (`build` and `/policy`), but maintains its own rule algebra (`AnyRule`, `Condition`) and hand-rolled bridges to every reader:

| Guard module | What it does today | Belongs to (row 83) |
|---|---|---|
| `declare.ts` (`Guards.declare`) | Declares `PrincipalGuard` (server-only) and `RowGuard` (Entity predicate with `principal.<field>` inputs); rejects `Expr.now` and undeclared `Expr.viewer`; builds `inputOf` and `Principal` Context key. | Rule semantics → `/policy`; Context key & `viewer` → Guard |
| `attach.ts` (`Guards.attach`, `all`, `anyone`, `inherit`, `on`, `redact`, `explain`, `matrix`) | Attaches rules per `row` (`Read`, `Create`, `Update`, `Delete`, `Write`, custom `Interaction`), `members`, `relations`, and `always` (ANDed everywhere, never out-voted). Merges multiple attachments (ORs surface rules, ANDs `always`). Tracks `Deny` (`NotFound`, `Omit`, `Redact`, `Forbidden`, `Explain`). | `always` & non-weakening composition → `/policy`; surface placement, attachment merging & `Deny` shapes → Guard |
| `condition.ts` (`Condition.*`) | Custom 6-tag AST (`Always`, `Never`, `Row`, `Inherit`, `And`, `Or`). Runs `settleNode` / `judgeNode` via `@doeixd/metakit/build`, checks `refusesInput` (NUL, non-finite, `> MAX_SAFE_INTEGER`, `fractionBesideInteger`), computes `residual`, `reachedFrom`, `unsetting`. | Replaced by `/policy` rules + `Policy.decide` / `Policy.can` |
| `policyMembers.ts` (`GuardPolicy.implement`) | Binds Effect-ful `PrincipalGuard` bodies; exposes `decide`, `readable`, `readMembers`, `writable`, `writeMembers`, `linkable`, `keyOf` (full JSON-encoded claims), `isPrincipal`, `provide`. | Effect runtime & `keyOf` → Guard; rule evaluation → `/policy` |
| `serverMembers.ts` (`GuardServer.*`) | `filter` (member omission/redaction), `memory`, `writer` (checks `before`, `after`, and undone-per-member `{ ...after, [key]: before[key] }`; `discloses` blocks hidden fields in `when`/`expect`/assignments/invariants; revision pinning; cascade delete), `mutation`, `me`, `validate`. | Enforcement stays in Guard (Stage 3 moves to hosts); update rule semantics → `/policy` |
| `drizzleMembers.ts` (`GuardDrizzle.visible`) | Compiles row `Read` + `always` + `Inherit` subqueries to Drizzle `SQL`. Explicitly passes `visibleOf: () => Option.none()` (`drizzleMembers.ts:125`) — related rows in a rule are read **unfiltered** (implicit all-rows default). | SQL lowering & scoped related folds → `/policy` + `/sql` + `/drizzle`; Drizzle binding wiring → Guard |
| `may.ts`, `agentMembers.ts`, `syncMembers.ts` | Client UI/agent hints (`May` derived member, `May.answer` → `Verdict`, `predict` assumes principal guards both ways); Sync document admission (`readers`, `authorize`, `admit`). | Stays in Guard (Stage 3); client partial judgement → `Policy.can` |
| `checkMembers.ts` (`GuardCheck.policy`) | Hand-builds a throwaway `Policy.make` with `principal: Schema.Unknown`, replacing every `PrincipalGuard`, `Inherit`, `reachesOther`, and optional/NaN-admitting `RowGuard` with `Expr.opaque` (`unknownRule`), then calls `Policy.checkConsistent` and `Policy.checkImplication`. | Replaced by checking the compiled `Policy` directly |

### 1.2 Exact Gaps in `@doeixd/metakit/policy` Today

Probing `packages/metakit/src/policy.ts`, `policyMake.ts`, `policyChecks.ts`, `policyRun.ts`, `prove/policy.ts`, `passes/specialize.ts`, `sqlPipeline.ts`, `sqlStoredCompile.ts`, `drizzle.ts`, and `nodePaths.ts` exposes **six concrete gaps**:

1. **Fixed two-slice environment (`policyMake.ts:12-15`, `82-119`).**
   `PolicyEnv<Row, Principal>` is hardcoded to `{ readonly row: Row; readonly principal: Principal }`. A policy cannot express:
   - Update rules that compare stored and proposed rows (`row` vs `next`), e.g. preventing a two-field change (`status` + `ownerId`) that passes single-row checks (`#699` §5), or checking `isOwner` on both `row` and `next`.
   - Interaction/command rules that read an `input` payload (e.g. a transfer `amount` against `principal.limit`).
   - Meanwhile, `Prove.policy(shape, goal, options)` (`prove/policy.ts:15-31`) already supports arbitrary `Shape` slices, and `Expr<in Env, out A>` (`path.ts:59`) is already contravariant in `Env`.

2. **No `always` invariant and no non-weakening composition (`policyMake.ts`).**
   `Policy` has no `always` clause, no `Policy.compose`, and no `Policy.restrict`. Callers must manually conjoin tenant/scope rules into every rule and have no definition-time guard against a composition dropping a mandatory rule or an update moving a row out of `always`'s scope.

3. **Decision collapse in `Policy.allow` (`policyRun.ts:17-29`).**
   ```ts
   Result.match(evalResult(ruleOf(policy, rule, 'Policy.allow'), env), {
     onSuccess: value => value === true,
     onFailure: () => false,
   })
   ```
   `Policy.allow` is fail-closed, but collapses `false` (denied), `null` (absent/denied), and `Node.Refusal` (NUL byte, NaN, safe-int overflow, missing foreign op, ill-typed operand) into a single `false`. Guard and audit logs need to distinguish *Allowed*, *Denied*, and *Refused* without losing `Policy.allow`'s strict boolean gate. `Policy.can` already returns `Verdict<Node.Refusal>`, which keeps all four outcomes (*True*, *False(none)*, *False(some(refusal))*, *Unknown*) apart.

4. **Missing options across readers — K2's class (`policyRun.ts`, `policyChecks.ts`, `passes/specialize.ts`, `sqlPipeline.ts`, `sqlStoredCompile.ts`, `drizzle.ts`).**
   - `Policy.allow(policy, rule, env)` and `Policy.can(policy, rule, partial)` accept **no** `options` (`foreign` / `implementations`, `rewritePolicy`, `facts`).
   - `Policy.checkImplication` and `Policy.checkConsistent` accept **no** `options`, and `Prove.policyImplies` / `policyConsistent` do not forward options to them (`prove/policy.ts:58, 79`).
   - `passes/specialize.ts:17-39` (`Options<Env>`) does not accept `foreign` or `rewritePolicy`; `under({ partial: env })` calls `residualize(term, options.partial)` with neither.
   - `SqlOptions` (`sqlPipeline.ts:51-77`) and `DrizzleOptions` (`drizzle.ts:79-89`) accept `foreign?: ForeignLowerings` (for SQL rendering) but **not** `implementations?: ForeignImplementations` or `rewritePolicy?: ForeignRewritePolicy` (for specializing `env` and passing `total: totalUnder(...)` into `lowerPredicate` / `lowerNode`), unlike `Sql.toUpdate`'s `ClaimOptions`.
   - `StoredSqlOptions<D>` (`sqlStoredCompile.ts:101`) is `Omit<SqlOptions<D>, 'column'> & StoredOptions` — widening `SqlOptions` must exclude `implementations` and `rewritePolicy` from `StoredSqlOptions` (matching `toUpdate` at `sqlStoredCompile.ts:257-258`) so `EvidenceStore` keys cannot be poisoned.
   - `packages/metakit/test/composition-table.test.ts` has **zero** `Policy` rows.

5. **Unscoped related-row folds (`relation.ts`, `policyMake.ts`, `drizzleMembers.ts:125`).**
   `Relation.count`, `any`, `every`, `sum`, `min`, `max`, `the`, `countDistinct`, and `reduce` fold *all* related rows with no visibility filter. Inside a policy rule (or a viewer-facing derived value), this silently discloses rows the principal may not read (row 205). Furthermore, probing `ops/eval.ts:100-108` (`ifArm`) shows that `Node.If` returns `null` when `cond` is `null` — so a naive `If(readRule, test, true)` for `Relation.every` would evaluate to `null` on a hidden row whose `readRule` is `null`, turning `every` to `false` and **leaking** that hidden row's existence.

6. **Field-level visibility, denial shapes, and audit/explain boundaries.**
   Guard needs member-level hiding (`Omit`/`Redact`) without leaking why, `NotFound` vs `Forbidden` vs `Explain` denial shapes, `discloses` checks on `when`/`expect`/invariants, and `Guards.matrix`. Per row 83, these are **enforcement/surface concerns** that stay in Guard (and Stage 3 hosts), *not* `/policy` primitives — `/policy` only needs typed rule references (including member/relation rules in `policy.rules`), `Policy.decide` (keeping `Allowed`/`Denied`/`Refused` apart), and `policy.disclosures` (surfacing intentional all-rows folds transitively for audit).

---

## 2. Concrete API Design

### 2.1 Wider Environment (`row`, `next`, `input`, `principal`)

Widen `Policy.make` in `packages/metakit/src/policyMake.ts` while keeping **100% backwards compatibility** with existing 3-argument `Policy<Row, Principal, Rules>` and `Definition<Row, Principal, Rules>` callers (including `packages/guard/src/checkMembers.ts:18`):

```ts
export interface Definition<
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Input = never,
> {
  readonly rowSchema: Schema.Codec<Row, unknown, unknown, unknown>
  readonly principalSchema: Schema.Codec<Principal, unknown, unknown, unknown>
  readonly inputSchema?: Schema.Codec<Input, unknown, unknown, unknown> | undefined
  readonly always: Readonly<Record<string, Expr.Expr<never, boolean>>>
  readonly rules: Rules
  readonly disclosures: ReadonlyArray<PolicyDisclosure>
}

export interface Policy<
  Row,
  Principal,
  Rules extends Readonly<Record<string, Expr.Expr<never, boolean>>>,
  Input = never,
> extends Definition<Row, Principal, Rules, Input>, Pipeable.Pipeable {}

export type RuleEnv<Row, Principal, Input = never> = {
  readonly row: Path.PathAccessor<{ readonly row: Row }, Row>
  readonly principal: Path.PathAccessor<{ readonly principal: Principal }, Principal>
  readonly next: Path.PathAccessor<{ readonly next: Row }, Row>
} & ([Input] extends [never]
  ? {}
  : { readonly input: Path.PathAccessor<{ readonly input: Input }, Input> })
```

**Why per-slice contravariant accessors work with zero ceremony:**
Because `Expr<in Env, out A>` is contravariant in `Env` (`path.ts:59`), each rule's TypeScript `Env` infers *only the slices it actually reads*, intersected with `AlwaysEnv` (every slice read by `always`, plus `{ readonly next: Row }` whenever the rule reads `next`):
- If `always` reads `{ row, principal }` and `Read` reads `{ row }`, `pol.rules.Read` has `Env = { readonly row: Row } & { readonly principal: Principal }` — calling `Policy.allow(pol, pol.rules.Read, { row })` without `principal` is a **compile-time type error**, while `Policy.allow(pol, pol.rules.Read, { row, principal })` compiles without `next` or `input`.
- `Update: ({ row, next, principal }) => Bool.and(Eq.is(row.ownerId, principal.id), Eq.is(next.ownerId, row.ownerId))` infers `Env = { readonly row: Row } & { readonly next: Row } & { readonly principal: Principal }`. Calling `Policy.allow(pol, pol.rules.Update, { row, principal })` without `next` is a **compile-time type error**.
- `Transfer: ({ row, principal, input }) => Ord.lte(input.amount, principal.limit)` requires `{ row, principal, input }` (when `input` Schema is given to `Policy.make`).

**Reusing a single-row rule on `next` (`Policy.onNext`) and lowering in-statement (`Policy.substituteNext`):**
Add two pure helpers in `policyMake.ts`:
```ts
/** Rebind `row.*` reads (including `Node.Opaque`) in `expr` to `next.*`. */
export const onNext: <Row, Rest, A>(
  expr: Expr.Expr<{ readonly row: Row } & Rest, A>,
) => Expr.Expr<{ readonly next: Row } & Rest, A>

/** Replace `next.<field>` reads with their proposed `row`-expressions (unwritten fields → `row.<field>`). */
export const substituteNext: <Row, Rest, A>(
  expr: Expr.Expr<{ readonly next: Row } & Rest, A>,
  writes: Readonly<Partial<{ readonly [K in keyof Row & string]: Expr.Expr<Rest, Row[K]> }>>,
) => Expr.Expr<{ readonly row: Row } & Rest, A>
```
- **`Node.rewriteReads` (not `Node.mapPaths`) is mandatory:** `Node.mapPaths` leaves `Node.Opaque` untouched (`nodePaths.ts:135-136`). `Policy.onNext` uses `Node.rewriteReads` to rebind both unbound `['row', ...]` `Path`s AND `Opaque.run` / `Opaque.reads` (mapping `env.row` → `env.next` while preserving `principal`, `input`, and fold binder symbols, as `Node.prefix` does in `nodePaths.ts:109-129`). Thus an `Opaque` predicate reading `env.row` inside `isOwner` evaluates on `after` (never stale `before`) under `Policy.onNext(isOwner)`.
- **`Policy.substituteNext` refuses `next`-reading or unknown `Opaque`:** Because an opaque closure cannot be symbolically substituted into `writes`, `Policy.substituteNext` throws at definition time (Rule 11) if it encounters any `Node.Opaque` whose `reads` is `Option.none()` or includes `['next', ...]`.

**Two-field change refusal in evaluation and both SQL dialects:**
Suppose `Task` has `{ tenantId, ownerId, status, locked }` and an update rule forbids changing `status` while `locked` or changing `ownerId` unless admin:
```ts
Update: Bool.and(
  Eq.is(row.ownerId, principal.id),
  Bool.or(principal.isAdmin, Bool.and(Eq.is(next.ownerId, row.ownerId), Bool.not(row.locked))),
)
```
- **Evaluation:** `Policy.decide(pol, pol.rules.Update, { row: before, next: after, principal })` evaluates one expression over `{ row, next, principal }`.
- **SQL (Postgres & SQLite):**
  - When `after` is known (Guard's `writer` after `Write.apply`): `Sql.toWhere(pol.rules.Update, { dialect, env: { principal, next: after }, ... })` specializes `principal.*` and `next.*` into bound parameters and leaves `row.*` as table columns.
  - When `next` is computed in-statement from `row` (a `Transition` or SQL `SET` expressions): `Policy.substituteNext(pol.rules.Update, writes)` yields a `{ row, principal }` expression that lowers directly into the `UPDATE ... WHERE ...` in both Postgres and SQLite.

### 2.2 Non-Weakening Composition (`always`, `Policy.compose`, `Policy.restrict`)

**`always` in `Policy.make`:**
```ts
Policy.make({
  row: TaskSchema,
  principal: UserSchema,
  input?: InputSchema,
  always?: (env: AlwaysEnv<Row, Principal>) => AlwaysGiven, // named rules over { row, principal }
  rules: (env: RuleEnv<Row, Principal, Input>) => Given,
})
```
- `always` is a named record of rules (Rule 22: typed references `policy.always.tenantScope`, never magic strings) reading `{ row, principal }` only.
- **Unconditional `next` enforcement (no opt-in footgun):**
  - Every rule in `policy.rules` has `always` conjoined via `Bool.and`.
  - Whenever a rule in `Policy.make`, `Policy.compose`, or `Policy.restrict` **structurally reads `next`** (detected via pure AST walk / `readsOfNode`), `Policy.onNext(always)` is **unconditionally conjoined** alongside `always` (`Bool.and(...alwaysNodes, ...onNextAlwaysNodes, ruleNode)`). Because the rule already requires `next` in its `Env`, this adds zero call-site ceremony and makes cross-tenant row reassignment (`next = { ...row, tenantId: 'tenant-B' }`) impossible to bypass.
  - For single-row `Update` rules that do *not* read `next`, the enforcement host (`GuardServer.writer`) must evaluate the rule on both `before` and `after` (or Guard P1 compiles `Update` as `Bool.and(rule, Policy.onNext(rule))`, which triggers automatic `onNext(always)` enforcement too).
- `policy.always` is frozen and exposed as typed references, each carrying its own `name` and identity.

**`Policy.compose(a, b)`:**
- Combines two policies with compatible `rowSchema`, `principalSchema`, and `inputSchema`:
  - Incompatible `rowSchema` or `principalSchema` throws at definition time (Rule 11).
  - If both define `inputSchema` and they are incompatible, throws at definition time (Rule 11); if only one defines `inputSchema`, the composed policy preserves it.
- `always`: union of `a.always` and `b.always`. Colliding `always` key with different expression throws (Rule 9, never last-wins); identical rule reference deduplicates.
- `rules`: disjoint union of `a.rules` and `b.rules` (colliding rule key throws, Rule 9). Every rule in the composed policy has the **combined** `always` conjoined — plus `Policy.onNext(combinedAlways)` for every rule that structurally reads `next`.
- `disclosures`: union of `a.disclosures` and `b.disclosures`.

**`Policy.restrict(policy, config)`:**
```ts
Policy.restrict(policy, {
  always?: (env) => ExtraAlways,          // ANDed with existing policy.always
  rules?: (env, existing) => PartialMap,  // each entry ANDed onto the named existing rule
  keep?: ReadonlyArray<RuleOf<Rules>>,    // optional subset of rules (typed refs, Rule 22)
})
```
- **Cannot weaken:** Every existing `policy.always` rule is unconditionally retained (and `Policy.onNext` applied to any rule reading `next`, including rules that newly read `next` after restriction). Every entry in `rules` is conjoined (`Bool.and`) with the existing rule — never replaced.
- **Throws at definition time (Rule 11) if an `always` rule would be dropped:**
  - Passing a rule from another policy throws (`ruleOf`).
  - Passing an `always` rule reference in an exclusion or attempting to drop/omit an `always` rule throws immediately: `[metakit/policy] Policy.restrict: cannot drop always-applying rule "<name>"`.
  - Passing an unknown rule key in `rules` throws.

### 2.3 Four-Way Decision Values (`Policy.decide`, `Policy.allow`, `Policy.can`)

Add `PolicyDecision` and `Policy.decide` in `packages/metakit/src/policyRun.ts`:

```ts
export type PolicyDecision =
  | { readonly _tag: 'Allowed' }
  | { readonly _tag: 'Denied'; readonly because: 'false' | 'null' }
  | { readonly _tag: 'Refused'; readonly refusal: Node.Refusal }

export const decide = <Row, Principal, Rules, Input, R extends RuleOf<Rules>>(
  policy: Policy<Row, Principal, Rules, Input>,
  rule: NoInfer<R>,
  env: NoInfer<EnvOfRule<R>>,
  options?: Expr.ReaderOptions,
): PolicyDecision =>
  Result.match(evalResult(ruleOf(policy, rule, 'Policy.decide'), env, options), {
    onSuccess: value =>
      value === true
        ? { _tag: 'Allowed' }
        : { _tag: 'Denied', because: value === null ? 'null' : 'false' },
    onFailure: refusal => ({ _tag: 'Refused', refusal }),
  })

export const allow = <...>(policy, rule, env, options?: Expr.ReaderOptions): boolean =>
  decide(policy, rule, env, options)._tag === 'Allowed'
```

- **Allowed** (`value === true`) is the *only* outcome that grants (Rule 2).
- **Denied** (`false` vs `null`) is distinct from **Refused** (`Node.Refusal`).
- **Unknown** appears only in partial/static readers: `Policy.can` returns `Verdict<Node.Refusal>` (`True` = Allowed, `False(none)` = Denied, `False(some(refusal))` = Refused, `Unknown` = Unknown — grants nothing).
- **Server-internal boundary for `Node.Refusal`:** `Node.Refusal.detail` embeds raw formatted operand values (`formatValue`, e.g. `ops/eval.ts:94`, `ops/format.ts:7-19`). Both `PolicyDecision.Refused.refusal` and `Policy.can`'s `Verdict.False(Option.some(refusal))` are **server-internal diagnostics only** and must never be serialized to clients; enforcement layers must map `Refused` to the surface's opaque `Deny` (`NotFound`/`Forbidden`/`Omit`) and strip `Refusal` details from any client-bound `Policy.can` / `May` verdict.
- **SQL lowering** (`Sql.toWhere` / `Drizzle.toWhere` via `lowerPredicate`): keeps a row **only** on SQL `TRUE`. `FALSE`, `NULL`, and guarded refusals exclude the row; unguarded refusals fail lowering with `LowerUnsupportedError` (fail-closed).

### 2.4 Same Options at Every Use (K2's Class)

Thread `foreign` / `implementations` and `rewritePolicy` uniformly through every `Policy` reader — including `total` checks in SQL lowering and `SqlStored` cache safety:

| Reader | Option added | Behavior |
|---|---|---|
| `Policy.allow`, `Policy.decide` | `options?: Expr.ReaderOptions` (`foreign`, `rewritePolicy`) | Forwarded to `evalResult`. Missing foreign impl → `Refused` (`allow` returns `false`). |
| `Policy.can` | `options?: Expr.PartialOptions<Env>` (`foreign`, `rewritePolicy`, `facts`) | Forwarded to `judge`. Missing foreign impl → `Unknown` (grants nothing). |
| `passes/specialize.ts` (`under`, `specializingFront`) | `foreign?: ForeignImplementations`, `rewritePolicy?: ForeignRewritePolicy` | Forwarded to `residualize` / `specialize`. |
| `SqlOptions` (`sqlPipeline.ts`) & `DrizzleOptions` (`drizzle.ts`) | `implementations?: ForeignImplementations`, `rewritePolicy?: ForeignRewritePolicy` | Forwarded to `specializeExprPass` (`under({ partial: env, foreign: implementations, rewritePolicy })`) **and** `frontFor` in `drizzle.ts`, **and** passed as `total: totalUnder(options?.rewritePolicy, options?.implementations)` into `lowerPredicate` / `lowerNode` (matching `lowerStepPass` and `Drizzle.toUpdate` so `total: true` foreign ops over `row.*` / `each.*` in absorbing positions like `Bool.or` / `Opt.coalesce` agree with `Policy.allow`). Keeps `foreign?: ForeignLowerings` distinct for SQL rendering. |
| `StoredSqlOptions<D>` (`sqlStoredCompile.ts:101`) | `Omit<SqlOptions<D>, 'column' \| 'implementations' \| 'rewritePolicy'> & StoredOptions` | Explicitly excludes `implementations` and `rewritePolicy` (matching `toUpdate` at `sqlStoredCompile.ts:257-258`) so `EvidenceStore` keys cannot be poisoned by unkeyed implementation/rewrite policies. |
| `Policy.checkImplication`, `Policy.checkConsistent` | `options?: Expr.ReaderOptions` | Forwarded to `AbstractState`; `slicesOf(policy)` includes `[['next'], policy.rowSchema]` when any rule reads `next` (assuming `next` satisfies `rowSchema` invariants) and `[['input'], policy.inputSchema]` when `inputSchema` is present. |
| `Prove.policyImplies`, `Prove.policyConsistent`, `Prove.policyAllConsistent` | `ProveOptions & Expr.ReaderOptions` | Forward `ReaderOptions` into `Policy.checkImplication` / `Policy.checkConsistent` (`prove/policy.ts:58, 79`), and widen `policyShape` to include `next` (assuming `rowSchema` invariants) and `input`. |

**Composition table (`packages/metakit/test/composition-table.test.ts`):**
Add `Policy` rows for `Policy.compose` and `Policy.restrict` across every applicable contract column (always-preservation on `row` and `next`, foreign implementations, rewrite policy, SQL Postgres & SQLite lowerings, `can` partial evaluation, `checkImplication`/`Prove.policyImplies`), with zero skipped cells.

### 2.5 Whose Rows a Fold Counts (Row 205)

Inside a policy rule, **neither "readable rows" nor "all rows" is a silent default**, and callers use the **single existing `Relation.*` fold API** (zero duplicated fold functions):

1. **`ScopedRelation` variant of `RelationSource` (`relation.ts`):**
   Add a plain data variant `ScopedRelation<To, From, EL = unknown>` to `RelationSource` in `relation.ts` alongside `ListRelation` (zero imports of `policy` in `relation.ts`, preserving Rule 26):
   ```ts
   export type FoldScope =
     | { readonly _tag: 'Readable'; readonly relation: string; readonly policyRule: string; readonly readRule: Node.Node }
     | { readonly _tag: 'AllRows'; readonly relation: string; readonly disclosure: string }

   export interface ScopedRelation<To, From, EL = unknown> {
     readonly _tag: 'ScopedRelation'
     readonly source: RelationSource<To, From, EL>
     readonly scope: FoldScope
   }
   ```
   Callers pass `Policy.readable(...)` or `Policy.allRows(...)` straight to `Relation.count`, `Relation.any`, `Relation.every`, `Relation.sum`, `Relation.min`, `Relation.max`, `Relation.the`, `Relation.countDistinct`, or `Relation.reduce`:
   ```ts
   const readableTasks = Policy.readable(projectTasks, taskPolicy, taskPolicy.rules.Read)
   Relation.count(row, readableTasks, each => Eq.is(each.status, 'open'))

   const allTasks = Policy.allRows(projectTasks, {
     disclosure: 'project deletion checks total task count across all assignees',
   })
   Relation.count(row, allTasks)
   ```

2. **Principal-scoped fold (`Policy.readable`):**
   - Takes a typed `RelationSource<To, From, EL>`, a `targetPolicy`, and a typed `RuleOf` (`taskPolicy.rules.Read`, Rule 22).
   - Verifies `ruleOf(targetPolicy, rule, 'Policy.readable')` and verifies the rule reads only `row` and `principal` (throws at definition time if it reads `next` or `input`, Rule 11).
   - When `Relation.*` builds the `Node.Rows` with `binder`:
     - Rebinds `rule` (which already carries `targetPolicy.always`!) using **`Node.rewriteReads`** (not `Node.mapPaths`): unbound `['row', ...]` `Path`s become `{ segments: rest, bound: binder }`, AND `Opaque.run` / `Opaque.reads` rebind their `row` slice to `Node.element(env, binder)` while preserving `principal`, `input`, and inner binder symbols.
     - Builds a standard kernel `Node.Rows` whose `where` is:
       ```text
       If(Opt.coalesce(reboundReadRule, false), test ?? true, fold === 'every' ? true : false)
       ```
     - **Why `Opt.coalesce(reboundReadRule, false)` is mandatory (probed from `ops/eval.ts:106`):**
       - `reboundReadRule === true` → evaluates `test` (and `value` if `test` is true).
       - `reboundReadRule === false` or `null` → `coalesce` yields `false` → `If` returns `true` (for `every`) or `false` (for all other folds) **without evaluating `test` or `value`**. Hidden rows are completely excluded and cannot leak via `every` turning `null`→`false` or via `test`/`value` refusing on hidden fields.
       - `reboundReadRule === Refusal` → `coalesce` preserves `Refusal` (Rule 3) → `If` returns `Refusal` → fold refuses (fail-closed).

3. **Explicit all-rows disclosure (`Policy.allRows`):**
   - Requires a non-empty `disclosure` string (throws if empty/whitespace, Rule 11).
   - Builds the standard `Node.Rows` without adding a read filter, tagged with `{ _tag: 'AllRows', relation, disclosure }`.

4. **`FoldScope` propagation & transitive enforcement in `Policy.make` (Rule 11, Rule 28):**
   - `FoldScope` metadata on a `Node.Rows` is propagated across `rewriteReads` / `mapRows` (`nodePaths.ts:74, 85-86`, using the same `notes`-style propagation mechanism already in `nodePaths.ts`). Thus 2-level nested `Policy.readable` (e.g. `projectPolicy` → `taskPolicy` → `commentPolicy`), `Policy.onNext`, and `Policy.substituteNext` all preserve `FoldScope` on every rewritten inner `Node.Rows`.
   - `Policy.make` (and `compose`/`restrict`) runs a pure structural AST walk over `always` and `rules` (no evaluation, no Schema walk — Rule 26 & 28 compliant):
     - Any `Node.Rows` with `RowsOver.Related` lacking a `FoldScope` (i.e. a raw `Relation.count(row, projectTasks)`) **throws at definition time** naming the rule and relation.
     - All `AllRows` scopes encountered anywhere in the tree (including nested inside a `Policy.readable` target rule) are collected **transitively** onto `policy.disclosures: ReadonlyArray<PolicyDisclosure>` (and preserved by `Policy.compose` / `Policy.restrict`) for audit and `Guards.matrix`.
   - Outside `Policy.make`, `Relation.count(row, Policy.readable(...))` works identically in viewer-facing derived values (`Expr`).

### 2.6 Rebuilding `packages/guard`'s Rules on `/policy` (P1, Keeping Enforcement in Guard)

Per row 83, P1 rebuilds Guard's rule layer on `@doeixd/metakit/policy` **behind Guard's existing public API**, compared decision-for-decision against the old `Condition` evaluator, while keeping all enforcement in `packages/guard` until Stage 3:

1. **Entity policy compilation:** `Guards.attach` continues merging multiple `Attachment`s first (`appendSurface` ORs colliding surface rules and ANDs `always`, `attach.ts:173-182, 195-200`), and `GuardPolicy.implement` compiles the merged `Attachment` into a MetaKit `Policy` (using `Policy.compose` only for disjoint rule namespaces):
   - `rowSchema` = `Schema.toEncoded(entity.schema)` (with Entity invariants attached for `GuardCheck.policy`).
   - `principalSchema` = `Schema.Struct({ ...guardSet.principal.fields, __guards: Schema.Struct({ [principalGuardName]: Schema.Boolean }) })`: server-side Effect-ful `PrincipalGuard` bodies run in Effect on the server (§1) and supply their boolean decisions as facts in `principal`.
   - `always` = Guard's `attachment.always` rules.
   - `rules` = row surfaces (`Read`, `Create`, `Update`, `Delete`, named `Interaction`s), member surfaces (`member.<name>.Read/Create/Update`), and relation surfaces (`relation.<name>.Read/Link/Unlink`). `Update` compiles as `Bool.and(rule, Policy.onNext(rule))` so `always` is automatically enforced on both `row` and `next`.
2. **Evaluation (`serverMembers.ts`, `policyMembers.ts`):**
   - `GuardServer.writer` evaluates `Update` rules using `Policy.decide(pol, pol.rules.Update, { row: before, next: after, principal }, { foreign, rewritePolicy })` and member/link rules over `{ row: before, next: { ...after, [key]: before[key] }, principal }`, mapping `Refused` to opaque `Forbidden` (never forwarding `Node.Refusal.detail`).
   - `Condition.holds` / `Condition.judge` / `Condition.residual` are retired internally in favor of `Policy.decide`, `Policy.can`, and `Expr.residualize`.
3. **SQL (`drizzleMembers.ts`):**
   - `GuardDrizzle.visible` lowers `pol.rules.Read` via `@doeixd/metakit/drizzle`'s `Drizzle.toWhere` with `{ env: { principal }, implementations: policy.operators, rewritePolicy, relations }`.
   - Related-row folds in Guard rules use `Policy.readable` (or `Policy.allRows` with explicit disclosure), eliminating `drizzleMembers.ts:125`'s silent `visibleOf: () => Option.none()`.
4. **Static checking (`checkMembers.ts`):**
   - `GuardCheck.policy` reads the Entity's compiled `Policy` directly via `Policy.checkImplication` / `Policy.checkConsistent` (and `Prove.policyImplies` / `Prove.policyConsistent`), instead of rebuilding a throwaway `Policy` with `Schema.Unknown`.
5. **What stays Guard's until Stage 3 (row 83):**
   - `Guards.declare` (`Principal` Context key, `viewer`, `keyOf`), `GuardPolicy.implement` (Effect runtime, `provide`), `GuardServer.filter` (member `Omit`/`Redact`), `GuardServer.writer` (revision pinning, `discloses` checks on `when`/`expect`/assignments/invariants, `NotFound`/`Forbidden`/`Explain` mapping, cascade delete orchestration), `GuardServer.validate`, `May`, `GuardSync`, `GuardAgent`.

---

## 3. Security Analysis

1. **Authorization boundary, fail-closed default & opaque refusals (Rule 2, Rule 13).**
   - Untrusted inputs (`row`, `next`, `input`, `principal`) must cross a Schema decode boundary before evaluation. `Policy.allow` returns `true` **only** when `evalResult` succeeds with strict `=== true`; `false`, `null`, and every `Node.Refusal` deny.
   - `Policy.can` returns `Verdict<Node.Refusal>`. Only `Verdict.isTrue` is an affirmative hint; `Unknown` grants nothing. Client `Policy.can` / `May` is strictly a UI/agent hint — servers always re-evaluate `Policy.decide` / `Sql.toWhere` at enforcement time.
   - **No refusal detail leaks:** `PolicyDecision.Refused.refusal` and `Verdict.False(Option.some(refusal))` contain `Node.Refusal.detail` with formatted operand values (`formatValue`). Enforcement layers must treat `Node.Refusal` as server-internal diagnostic data only, mapping it to the surface's opaque `Deny` (`NotFound`/`Forbidden`/`Omit`) and stripping refusal details before sending any verdict to a client.
   - `Policy.checkImplication` and `Prove.policyImplies` are static analysis tools and never authorize an action (Rule 4).
   - Server-only `PrincipalGuard` bodies never ship to clients; `Expr.isSpecialized` (`exprRead.ts:133`) prevents shipping principal-specialized residuals to clients or across principals.

2. **Non-weakening composition (`always` on both `row` and `next`).**
   - Tenant isolation or global scope rules declared in `always` are conjoined via `Bool.and` into every rule at construction, composition, and restriction time — AND `Policy.onNext(always)` (using `Node.rewriteReads` so `Opaque` predicates rebind too) is **unconditionally conjoined** whenever a rule structurally reads `next`. No surface disjunction, downstream composition, or cross-tenant field update (`next.tenantId = 'tenant-B'`) can bypass `always`. Attempting to drop an `always` rule throws at definition time (Rule 11).

3. **Hidden fields & related rows never leak existence.**
   - *Member fields:* Guard's `filter` omits or redacts hidden members; Guard's `discloses` (`serverMembers.ts:666-700`) and `told` (`serverMembers.ts:648-659`) continue to refuse writes whose `when`, `expect`, computed assignments, or named invariant errors read a member with a `Read` rule.
   - *Related rows (non-interference, row 205):* For any fold built with `Relation.*(of, Policy.readable(rel, targetPolicy, targetPolicy.rules.Read), ...)`, let $W_1, W_2$ be two worlds differing *only* in **schema-valid** related rows for which `targetPolicy.rules.Read` evaluates to `false | null` (enforced by Schema decoding — `Text.schema`, `Schema.Finite` — at write boundaries so untrusted data cannot persist refusing values and create a refusal oracle or cross-tenant DoS). Because `where` is `If(Opt.coalesce(reboundReadRule, false), test ?? true, fold === 'every' ? true : false)` and `reboundReadRule` rebinds both `Path` and `Opaque` via `Node.rewriteReads`:
     - In `evalNode` and `judgeNode`: `test` and `value` never execute on hidden rows, `null` from `reboundReadRule` is coerced to `false` (never failing `every`), and hidden rows contribute zero elements to `count`, `any`, `every`, `sum`, `min`, `max`, `the`, `countDistinct`, and `reduce`.
     - In Postgres and SQLite (`sqlRender.ts:196-326`): `relatedSubquery` places `where` **inside** the correlated subquery (`WHERE <matches> AND (<where>) IS TRUE`, or for `every`: `NOT EXISTS (SELECT 1 FROM ... WHERE <matches> AND NOT ((<where>) IS TRUE))`), and `sqlRelatedRows.ts` (`anyBodyRefusal` / `quantifiedStatus`) guards `If` refusals by `cond IS TRUE`. Neither dialect leaks hidden rows by result or by refusal oracle.
     - If `reboundReadRule` *itself* refuses on a corrupted row outside the Schema contract, the fold refuses fail-closed — matching `Policy.allow` on that row.
   - *Explicit disclosures (`Policy.allRows`):* Allowed only when explicitly named with a non-empty `disclosure` string, collected transitively onto `policy.disclosures` for audit and `Guards.matrix`.

4. **SQL row filter parity with `Policy.allow`.**
   - Every rule lowered to SQL already contains `policy.always` (and `Policy.onNext(always)` when reading `next`).
   - Threading `implementations` and `rewritePolicy` into `specializeExprPass` (`under`), `frontFor` in `drizzle.ts`, **and** `total: totalUnder(...)` in `lowerPredicate`/`lowerNode` guarantees that foreign calls over both `principal` and `row.*`/`each.*` (including `total: true` ops inside `Bool.or` or `Opt.coalesce`) agree identically across `Policy.allow`, `Policy.can`, Postgres `Sql.toWhere`/`Drizzle.toWhere`, and SQLite `Sql.toWhere`/`Drizzle.toWhere`.
   - `lowerPredicate` guards refusal-before-null so a refused subterm never grants via `or(true, refusal)` or `not(refusal)`.
   - Two-field update rules (`{ row, next, principal }`) refuse the two-field change identically in `Policy.decide`, Postgres, and SQLite.

5. **Cache keying across principals & `EvidenceStore` safety.**
   - Per row 83 and W12 item 21, authorization decisions are **never** cached or skipped across writes or principals.
   - `StoredSqlOptions<D>` (`sqlStoredCompile.ts:101`) explicitly omits `implementations` and `rewritePolicy` (matching `toUpdate`), preventing `EvidenceStore` cache poisoning across different implementation tables or rewrite policies.
   - Prepared SQL statements (`sqlStoredCompile.ts`) must either bind `principal` fields as SQL parameters or key any principal-specialized cache by the full canonical principal encoding (matching Guard's `Policy.keyOf`: `'visitor'` vs `'user:' + canonicalJson(principal)`, never `user.id` alone).

---

## 4. §4.3 Admission Table

| Proposed addition | §4.3 Class | Why existing constructors cannot do it | Two consumers | Readers' answers | Bundle & type cost | What would remove or widen it | Hides internal node (`#680` §6)? |
|---|---|---|---|---|---|---|---|
| Wider `PolicyEnv` (`next`, optional 4th `Input = never`, `AlwaysEnv` intersection) + `Policy.onNext`, `Policy.substituteNext` | API extension + Helper | `Policy.make` hardcodes `{ row, principal }`; cannot compare stored vs proposed row or read command input without a second evaluator. `Node.mapPaths` skips `Opaque`. | `packages/guard` (`writer`, `check`); `packages/metakit/test/policy-conformance.test.ts` | `allow`/`decide`/`can`: exact over `{ row, next, input, principal }`. SQL/Drizzle (PG & SQLite): exact via `env: { principal, next }` or `substituteNext` (throws on `next`/unknown `Opaque`). `checkImplication`/`Prove`: exact via widened `slicesOf`/`policyShape` (assuming `next` satisfies `rowSchema`). | 0 bytes on pages not importing `/policy`; `policyMake.ts` stays 0 reader imports (rule 26). Type cost: minimal (contravariant `Expr<in Env, out A>`). | Widen if a consumer needs a 5th slice; remove `onNext` only if `next` is unused. | Yes (`Expr` opaque wrapper). |
| `always` in `Policy.make` (auto-conjoined on `row` and `next`) + `Policy.compose` + `Policy.restrict` | Helper / Policy combinators | Manual `Bool.and` per rule cannot enforce non-weakening, enforce `always` on `next`, or throw at definition time when a composition drops a mandatory scope rule. | `packages/guard` (`always`, disjoint composition); `composition-table.test.ts` & `policy-conformance.test.ts` | All readers see standard `Bool.and` nodes; `always` (and `onNext(always)` for `next`-reading rules) preserved identically in `allow`, `decide`, `can`, PG/SQLite SQL & Drizzle, Tier 3, Z3. | Pure value code in `policyMake.ts` (~90 lines, 0 reader imports). 0 bytes off `/policy`. | Remove only if policies never compose. | Yes. |
| `Policy.decide` (`Allowed \| Denied \| Refused`) | Reader function (`policyRun.ts`) | `Policy.allow` collapses `false`, `null`, and `Node.Refusal` into `false`; callers cannot separate denial from evaluation refusal. | `packages/guard` (`writer`, diagnostics); `policy-conformance.test.ts` | `decide`: exact 3-way. `allow`: `decide()._tag === 'Allowed'`. `can`: `Verdict<Node.Refusal>` (4-way). SQL: `TRUE`-only `WHERE` + `LowerUnsupportedError` on unguarded refusal. | ~15 lines in `policyRun.ts`; tree-shaken if only `allow` or `make` is imported. | Remove only if no caller distinguishes refusal from denial. | Yes. |
| Options parity (`ReaderOptions` on `allow`/`decide`/`can`/`check*`/`Prove.policy*`; `implementations` + `rewritePolicy` + `totalUnder` on `specialize`, `SqlOptions`, `DrizzleOptions`; omitted from `StoredSqlOptions`) | Options plumbing (K2 class) | Foreign ops over `principal` or `total: true` ops over `row.*`/`each.*` cannot be evaluated or specialized consistently across readers today (`sqlPipeline.ts:141, 163`). | `packages/guard` (`policy.operators`); `composition-table.test.ts` | Every reader honors the same `implementations` and `rewritePolicy`; missing impl → `Refused` in `decide`, `Unknown` in `can`, `LowerUnsupportedError` in SQL. `SqlStored` refuses unkeyed policies. | Negligible (~25 lines across `policyRun.ts`, `prove/policy.ts`, `specialize.ts`, `sqlPipeline.ts`, `sqlStoredCompile.ts`, `drizzle.ts`). No new imports in value modules. | Never removed (K2 soundness invariant). | Yes. |
| `Policy.readable` + `Policy.allRows` returning `ScopedRelation` (`RelationSource` variant) + `FoldScope` propagation across `rewriteReads` | Helper over `Node.Rows` + `Node.If` + `Opt.coalesce` | Raw `Relation.*` folds silently count all rows (row 205 leak); naive `If(readRule, test, true)` leaks on `null` in `every` (`ops/eval.ts:106`); external `WeakMap` drops scope on `rewriteReads`. | `packages/guard` (`GuardDrizzle.visible`, related rules); `policy-conformance.test.ts` (two-world non-interference test) | All readers (`evalNode`, `judgeNode`, PG & SQLite SQL/Drizzle, Tier 3, Z3) see standard `Node.Rows` + `If(coalesce(...))` with filter inside subquery and `Opaque` rebound via `rewriteReads`. Bare `RowsOver.Related` inside `Policy.make` throws (Rule 11). | Zero duplicated fold functions; `relation.ts` imports 0 policy modules (rule 26); `policyFold.ts` tree-shaken when unused. Zero new AST nodes or reader rows. | Widen if serialized `Policy` artifacts need wire-encoded `FoldScope` metadata. | Yes (returns `ScopedRelation` / `Expr`). |

**Bundle & type-instantiation gate:** Implementation will measure `policy` use-fixture bytes (page & Worker bundlers) and `tsc` type-instantiation delta against the 10% rule before closing item 22.

---

## 5. Proposed Decision Row 255

> **Row 255 (proposed).** *Question:* What `@doeixd/metakit/policy` gains for `foldkit-guard` (W12 item 22: wider environment, non-weakening composition, four-way decisions, options parity, and related-row fold visibility) and how Guard rebuilds its rules on `/policy` (P1 of row 83).
>
> *Arises in:* W12 item 22 (`#699`, `#752` §10, `#753` §7); rows [83](./metakit/decisions/083.md), [205](./metakit/decisions/205.md), [254](./metakit/decisions/254.md); [`metakit-guard-policy-DESIGN.md`](./metakit-guard-policy-DESIGN.md).
>
> *Proposed decision:* Adopt `metakit-guard-policy-DESIGN.md` with **zero new kernel AST node kinds and zero new primitive operations**:
> 1. **Wider environment.** `Policy<Row, Principal, Rules, Input = never>` keeps `Input` 4th for backwards compatibility, exposes per-slice contravariant accessors `{ row, principal, next, input? }`, and intersects `AlwaysEnv` into every rule's `Env`. Add `Policy.onNext` (using `Node.rewriteReads` so `Opaque` rebinds) and `Policy.substituteNext` (throwing on `next`-reading or unknown `Opaque`). Widen `Policy.check*` and `Prove.policy*` slices (assuming `next` satisfies `rowSchema` invariants).
> 2. **Non-weakening composition.** Add named `always` rules to `Policy.make`, automatically conjoined on `row` for every rule and **unconditionally conjoined via `Policy.onNext(always)`** on every rule that structurally reads `next`, plus `Policy.compose` (checking `row`/`principal`/`input` schema compatibility) and `Policy.restrict`. Dropping an `always` rule or colliding on a rule key throws at definition time (Rules 9, 11).
> 3. **Four-way decision separation.** Add `Policy.decide` returning `Allowed | Denied | Refused`, with `Policy.allow` delegating to `decide()._tag === 'Allowed'` (Rule 2). Keep `Policy.can` on `Verdict<Node.Refusal>` (`Unknown` grants nothing) and SQL `lowerPredicate` on `TRUE`-only `WHERE`. `Node.Refusal` details are server-internal diagnostics only and must be stripped before client serialization.
> 4. **Options parity (K2's class) & `SqlStored` safety.** Thread `ReaderOptions` / `PartialOptions` through `Policy.allow`, `Policy.decide`, `Policy.can`, `Policy.check*`, and `Prove.policy*`; thread `implementations` + `rewritePolicy` + `total: totalUnder(...)` through `passes/specialize.ts`, `SqlOptions`, and `DrizzleOptions`. Omit `implementations` and `rewritePolicy` from `StoredSqlOptions<D>` (`sqlStoredCompile.ts`) to prevent `EvidenceStore` cache poisoning. Add full `Policy` rows to `composition-table.test.ts` with zero skipped cells.
> 5. **Related-row fold visibility (row 205).** `Policy.readable(source, targetPolicy, rule)` and `Policy.allRows(source, { disclosure })` return a `ScopedRelation` variant of `RelationSource` (no duplicated fold functions; works directly with `Relation.*`). `Policy.readable` rebinds `Path` and `Opaque` via `Node.rewriteReads` and wraps `where` in `If(Opt.coalesce(reboundReadRule, false), test ?? true, fold === 'every' ? true : false)` (filter inside correlated subquery in both Postgres and SQLite; two-world non-interference for schema-valid hidden rows). `FoldScope` propagates across `rewriteReads`/`mapRows`; `Policy.make` throws on any unscoped `RowsOver.Related` fold and collects `AllRows` disclosures transitively onto `policy.disclosures`.
> 6. **Guard P1 boundary.** Rebuild `packages/guard`'s rule layer on `/policy` behind Guard's existing API (merging `Attachment`s first as `attach.ts` does, then compiling to `Policy`, compared decision-for-decision with old `Condition`), keeping enforcement in `packages/guard` until Stage 3 (row 83).
>
> *Breaks:* Nothing in existing `/policy` callers (`Policy<Row, Principal, Rules>` and `Policy.allow`/`can` remain backwards-compatible); any existing `Policy.make` rule containing an unscoped `RowsOver.Related` fold will now throw at definition time until wrapped in `Policy.readable` or `Policy.allRows`.
>
> *Done when:* Item 22's conformance tests (`policy-conformance.test.ts` with row 78 shapes, two-field update refusal in evaluation + Postgres + SQLite, `always`-drop throw, tenant-escape `next` refusal, two-world non-interference for `Policy.readable`), `composition-table.test.ts` `Policy` rows, confirming design & security review, and reader review all pass.

---

## 6. Revision Log (2026-12-14)

Addressed all findings from [`design-security-review-item22-2026-12-14.md`](./metakit/probes/design-security-review-item22-2026-12-14.md):

- **H1:** Removed opt-in `alwaysOnNext`; `Policy.make`, `Policy.compose`, and `Policy.restrict` now unconditionally conjoin `Policy.onNext(always)` whenever a rule structurally reads `next`, and documented single-row `Update` host/P1 handling (§2.2, §2.6, §3.2, Row 255).
- **H2:** Updated `StoredSqlOptions<D>` to `Omit<SqlOptions<D>, 'column' | 'implementations' | 'rewritePolicy'> & StoredOptions` (matching `toUpdate`) so `SqlStored` / `EvidenceStore` keys cannot be poisoned (§1.2, §2.4, §3.5, Row 255).
- **H3 & M4:** Replaced the 9 duplicated `Policy.*` fold helpers with a `ScopedRelation` variant of `RelationSource` in `relation.ts` (zero policy imports, works with all `Relation.*` folds); replaced the fragile external `WeakMap` with `FoldScope` propagation across `rewriteReads`/`mapRows` (`nodePaths.ts`) and transitive `AllRows` disclosure collection in `Policy.make` (§2.5, §4, Row 255).
- **H4:** Switched `Policy.onNext` and `Policy.readable` from `Node.mapPaths` to `Node.rewriteReads` so `Opaque.run`/`reads` rebind properly; required `Policy.substituteNext` to throw at definition time on `next`-reading or unknown `Opaque` nodes (§2.1, §2.5, §3.2, §3.3, Row 255).
- **M1:** Added `total: totalUnder(options?.rewritePolicy, options?.implementations)` to `lowerPredicate`/`lowerNode` in both `sqlPipeline.ts` and `drizzle.ts`, plus `frontFor` threading in `drizzle.ts` (§2.4, §3.4, Row 255).
- **M2:** Documented `PolicyDecision.Refused.refusal` and `Policy.can`'s `Verdict.False(some(refusal))` as server-internal diagnostics only (never serialized to clients; stripped/mapped to opaque `Deny`) (§2.3, §2.6, §3.1, Row 255).
- **M3:** Moved `Input = never` to the 4th type parameter (`Policy<Row, Principal, Rules, Input = never>`), intersected `AlwaysEnv` into every rule's `Env`, and specified `inputSchema` compatibility checks in `Policy.compose` (§2.1, §2.2, §2.3, Row 255).
- **L1:** Clarified that Guard P1 merges `Attachment`s first (`attach.ts` ORs colliding surface rules) before compiling to `Policy` (§2.6, Row 255).
- **L2:** Stated the schema-valid non-refusal precondition (`false | null`) on `Policy.readable`'s two-world non-interference theorem (§3.3, Row 255).
- **L3:** Forwarded `ReaderOptions` in `Prove.policyImplies`/`policyConsistent` and documented the `rowSchema` invariant assumption on `next` in static checks (§2.4, §4, Row 255).
