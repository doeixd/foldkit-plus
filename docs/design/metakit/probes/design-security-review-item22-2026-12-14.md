# Design & Security Review: `metakit-guard-policy-DESIGN.md` (W12 Item 22 / Proposed Row 255)

**Date:** 2026-12-14  
**Reviewed:** `docs/design/metakit-guard-policy-DESIGN.md` (against `docs/design/metakit/workstreams/W12/item-22.md`, `docs/design/metakit/decisions/083.md`, `packages/metakit/src/{policy,policyMake,policyChecks,policyRun,prove/policy,nodePaths,ops/eval,ops/folds,ops/rows,ops/partialRows,passes/specialize,sqlPipeline,sqlLowering,sqlRefusal,sqlRelatedRows,sqlRender,sqlOperators,sqlStoredCompile,drizzle,relation,abstract/state}.ts`, and `packages/guard/src/{attach,checkMembers,drizzleMembers,policyMembers,serverMembers}.ts`).  
**Verdict:** **Revise before coding.** The core thesis (zero new kernel AST nodes, contravariant per-slice `Env`, `If(Opt.coalesce(reboundReadRule, false), ...)` for `Policy.readable`, and keeping enforcement in Guard until Stage 3) is sound and well-aligned with Row 83, but the review found **4 High** and **4 Medium** security/design defects that must be resolved in the design note before implementation begins.

---

## Summary of Security Checklist Verification

| Security Question | Verdict | Key Detail |
|---|---|---|
| Can `Policy.readable` leak hidden rows via `where`/`value` refusals, `the` `'ambiguous'`, `countDistinct` non-finite/NUL, or `every`/`any` on `null` read rule? | **Mostly safe; 2 gaps** | `If(Opt.coalesce(reboundReadRule, false), test ?? true, fold === 'every' ? true : false)` is verified sound in `evalNode`, `folds.ts`, `sqlLowering.ts`, `sqlRefusal.ts`, `sqlRelatedRows.ts`, `sqlRender.ts`, and `sqlOperators.ts` (`null.coalesce` calls `absorb`). **Gaps:** `Node.Opaque` inside `reboundReadRule` reads the outer row instead of `each` (**H4**); hidden rows where `reboundReadRule` *itself* refuses still trigger a fail-closed refusal oracle (**L2**). |
| Can `always` rules be bypassed via `Policy.compose`, `Policy.restrict`, `Policy.onNext`, or `Policy.substituteNext`? | **Yes (High)** | `always` is not automatically conjoined on `next` for rules that read `next`, allowing cross-tenant row reassignment (**H1**). `Policy.onNext` / `Policy.substituteNext` also skip `Node.Opaque` (**H4**). |
| Does `Policy.decide` or `Policy.can` ever grant on `Unknown`/`Refusal`, or leak hidden values in refusal details? | **Fail-closed; leaks in `detail`** | Neither grants on `Unknown`/`Refusal`. However, `Node.Refusal.detail` embeds raw formatted operand values (`formatValue`), which leaks hidden fields if forwarded to clients (**M2**). |
| Do `Sql.toWhere` / `Drizzle.toWhere` agree with `Policy.allow` (including correlated `Policy.readable` subqueries and `EvidenceStore` cache keying)? | **No (High + Medium)** | Correlated subqueries keep the filter inside the subquery in both dialects, **but** widening `SqlOptions` breaks `SqlStored` (`EvidenceStore`) cache keying (**H2**), and `Sql.toWhere`/`Drizzle.toWhere` omit `total: totalUnder(...)` on `lowerPredicate` (**M1**). |

---

## High Findings (Must Fix Before Coding)

### H1 [Security] `always` is not automatically enforced on `next`, allowing tenant-escape updates

- **Location:** `metakit-guard-policy-DESIGN.md` §2.2 (line 128), §3.2 (line 271).
- **Problem:** The design applies `always` only to `row`, treating enforcement on `next` as an opt-in (`alwaysOnNext?: true`, not even present in the `Policy.make` signature) or manual `Policy.onNext(...)`.
- **Counterexample:**
  ```ts
  const TaskPolicy = Policy.make({
    row: TaskSchema,
    principal: UserSchema,
    always: ({ row, principal }) => ({
      tenantScope: Eq.is(row.tenantId, principal.tenantId),
    }),
    rules: ({ row, next, principal }) => ({
      Update: Bool.and(
        Eq.is(row.ownerId, principal.id),
        Eq.is(next.ownerId, row.ownerId),
      ),
    }),
  })
  ```
  An attacker in `tenant-A` updates their own task with `next = { ...row, tenantId: 'tenant-B' }`. Because `always` is only checked on `row`, `Policy.decide(TaskPolicy, TaskPolicy.rules.Update, { row, next, principal })` returns **`Allowed`**, moving the row into another tenant and bypassing `always`.
- **Required fix:** Whenever any rule in `Policy.make`, `Policy.compose`, or `Policy.restrict` structurally reads `next` (detectable via pure AST walk / `readsOfNode`), unconditionally conjoin `Policy.onNext(always)` alongside `always`. Because the rule already requires `next` in its `Env`, this adds zero call-site ceremony and eliminates an opt-in footgun. For single-row `Update` rules that do not read `next`, state explicitly that the host (`GuardServer.writer`) must evaluate the rule on both `before` and `after` (or Guard P1 compiles `Update` with `Bool.and(rule, Policy.onNext(rule))`).

### H2 [Security — Cache Poisoning] Adding `implementations` and `rewritePolicy` to `SqlOptions` silently poisons `SqlStored` (`EvidenceStore`) keys

- **Location:** `metakit-guard-policy-DESIGN.md` §2.4 (line 194), §3.5 (line 289); verified in `packages/metakit/src/sqlStoredCompile.ts:101, 183–214, 257–258`.
- **Problem:** `StoredSqlOptions<D>` is defined as `Omit<SqlOptions<D>, 'column'> & StoredOptions` (`sqlStoredCompile.ts:101`). `fragmentKey` (`sqlStoredCompile.ts:190–213`) hashes `{ rowPrefix, env, table, relations }` and `lowerings(foreign, loweringIdentities)` — it does **not** hash `implementations` or `rewritePolicy`. By contrast, `toUpdate` (`sqlStoredCompile.ts:257–258`) explicitly excludes both because *"a policy over implementations is a judgement no key holds."*
- **Counterexample:** Widening `SqlOptions` as proposed makes `SqlStored.toWhere` silently accept `implementations` and `rewritePolicy` while ignoring them in `EvidenceKey`. A statement compiled under `{ env: { principal }, implementations: implA, rewritePolicy: trusted }` will be served as a **cache hit** to a caller passing `{ env: { principal }, implementations: implB, rewritePolicy: strict }` (returning wrong authorization SQL).
- **Required fix:** Update `StoredSqlOptions<D>` to `Omit<SqlOptions<D>, 'column' | 'implementations' | 'rewritePolicy'>` (matching `toUpdate`), or require explicit `implementationIdentities` + `rewritePolicy` digest in `fragmentKey` and throw at call time if omitted.

### H3 [Design & Correctness] `WeakMap<Node.Rows, FoldScope>` breaks on nested `Policy.readable` and on `Policy.onNext` / `Policy.substituteNext`

- **Location:** `metakit-guard-policy-DESIGN.md` §2.5 (lines 222, 232, 235–237); verified in `packages/metakit/src/nodePaths.ts:74, 135`.
- **Problem:** `Node.mapPaths` delegates to `rewriteReads`, whose `Rows` arm calls `mapRows(rows, visit, visit)` (`nodePaths.ts:74`), allocating a **new** `Node.Rows` object. Any `FoldScope` stored in an external `WeakMap<Node.Rows, FoldScope>` is lost on the rewritten node.
- **Counterexample 1 (2-level transitive visibility):** `taskPolicy.rules.Read` folds `taskComments` via `Policy.readable(taskComments, commentPolicy, commentPolicy.rules.Read)`. `projectPolicy.rules.Read` folds `projectTasks` via `Policy.readable(projectTasks, taskPolicy, taskPolicy.rules.Read)`. Rebinding `row` → `each` inside `taskPolicy.rules.Read` allocates a new inner `Node.Rows` for `taskComments` that is not in the `WeakMap`. `Policy.make` for `projectPolicy` then **throws** claiming `taskComments` is an unscoped `RowsOver.Related` fold — and any nested `Policy.allRows` disclosure inside `taskPolicy.rules.Read` is silently lost.
- **Counterexample 2 (`Policy.onNext`):** `Update: Policy.onNext(hasOpenTasks)` allocates a new `Node.Rows` and **throws** in `Policy.make` even though `hasOpenTasks` used `Policy.readable`.
- **Required fix:** Propagate `FoldScope` across `rewriteReads` (using the same `notes`-style propagation mechanism in `nodePaths.ts:85–86`, or explicit propagation in `Policy.readable`/`onNext`/`substituteNext`), and collect nested `AllRows` disclosures transitively in `Policy.make`.

### H4 [Security] `Node.mapPaths` ignores `Node.Opaque`: silent cross-entity and stale-row bypasses in `Policy.readable`, `Policy.onNext`, and `Policy.substituteNext`

- **Location:** `metakit-guard-policy-DESIGN.md` §2.1 (lines 100, 113), §2.5 (line 213); verified in `packages/metakit/src/nodePaths.ts:135–136`.
- **Problem:** `Node.mapPaths` calls `rewriteReads(path, o => o)`, leaving every `Node.Opaque` untouched.
- **Counterexamples:**
  1. **`Policy.readable`:** If `taskPolicy.rules.Read` contains an `Opaque` predicate reading `env.row`, `Node.mapPaths` leaves it reading the **outer `Project` row** (`env.row`) instead of the **inner `Task` row** (`Node.element(env, binder)`), silently authorizing/denying Tasks based on Project fields.
  2. **`Policy.onNext`:** If `isOwner` contains an `Opaque` predicate reading `env.row`, `Policy.onNext(isOwner)` evaluated on `{ row: before, next: after, principal }` still inspects `before` instead of `after`, silently bypassing the check on `after`.
  3. **`Policy.substituteNext`:** An `Opaque` reading `env.next` is left unsubstituted; evaluation reads stale/missing `env.next`.
- **Required fix:** Use `Node.rewriteReads` (not `Node.mapPaths`) in `Policy.onNext` and `Policy.readable` to rebind `Opaque.run`'s `row` slice (to `env.next` or `Node.element(env, binder)`, preserving `principal`, `input`, and binder symbols as `Node.prefix` does in `nodePaths.ts:109–129`) and rewrite `Opaque.reads`. In `Policy.substituteNext`, throw at definition time on any `Opaque` whose `reads` is `None` or touches `['next', ...]`.

---

## Medium Findings (Should Fix Before Coding)

### M1 [Security / K2 Parity] `Sql.toWhere` and `Drizzle.toWhere` must also pass `total: totalUnder(...)` to `lowerPredicate` / `lowerNode`

- **Location:** `metakit-guard-policy-DESIGN.md` §2.4 (line 194); verified in `packages/metakit/src/sqlPipeline.ts:163–167`, `packages/metakit/src/drizzle.ts:366–370`, `packages/metakit/src/sqlRefusal.ts:287–294`.
- **Problem:** Threading `implementations` and `rewritePolicy` only into `specializeExprPass` (`under`) folds foreign calls over known `env` slices (`principal`, `next`), but leaves foreign calls over `row.*` columns unspecialized. When such a call has `claims: { total: true }` and sits inside an absorbing position (`Bool.or`, `Opt.coalesce` — including any `Policy.readable` whose `readRule` calls a total foreign op on `each.*`), `lowerPredicate` → `knownRefusal` checks `ctx.total?.(op) === true` (`sqlRefusal.ts:288`). Without `total: totalUnder(options?.rewritePolicy, options?.implementations)` in `at` (as `lowerStepPass` and `Drizzle.toUpdate` already pass), `Sql.toWhere` and `Drizzle.toWhere` will refuse rules that `Policy.allow` and `Policy.can` accept.
- **Required fix:** Pass `total: totalUnder(options?.rewritePolicy, options?.implementations)` to `lowerPredicate` / `lowerNode` in both `sqlPipeline.ts` and `drizzle.ts`, and verify `Drizzle.toWhere` threads `implementations` + `rewritePolicy` into `frontFor`.

### M2 [Security — Information Leak] `PolicyDecision.Refused.refusal` and `Policy.can` refusals can leak hidden field values in `detail`

- **Location:** `metakit-guard-policy-DESIGN.md` §2.3 (lines 157–174), §3 (lines 262–290); verified in `packages/metakit/src/ops/eval.ts:94`, `packages/metakit/src/ops/folds.ts:196`, `packages/metakit/src/ops/format.ts:7–19`.
- **Problem:** `Node.Refusal.detail` embeds raw formatted operand values (`no case names ${formatValue(target)}`, `the value ${unsafe} is past ±(2^53−1)`, `Node.illTyped`). Unlike `packages/guard/src/serverMembers.ts:801–802` (which explicitly keeps `ComputeRefused` server-only), the design note does not warn that `Refused.refusal` and `Policy.can`'s `Verdict.False(some(refusal))` must never be serialized to clients.
- **Required fix:** Document this boundary in §2.3 and §3: `Node.Refusal` payloads are server-internal diagnostics only; enforcement layers must map `Refused` to the surface's opaque `Deny` (`NotFound`/`Forbidden`/`Omit`) and strip `Refusal` details before sending any `Policy.can` / `May` verdict to a client.

### M3 [Design & Compatibility] Type signatures break 3-arg `Policy<Row, Principal, Rules>` callers and omit `AlwaysEnv` intersection

- **Location:** `metakit-guard-policy-DESIGN.md` §2.1–2.3 (lines 72–84, 119–135, 162–165), §5 (line 321); verified in `packages/metakit/src/policyMake.ts:18–62`, `packages/guard/src/checkMembers.ts:18–22`.
- **Problems:**
  1. `Policy<Row, Principal, Input, Rules>` (line 163) puts `Input` as the 3rd type parameter, breaking existing 3-arg `Policy<Row, Principal, Rules>` callers (including `packages/guard/src/checkMembers.ts:18`), contradicting line 321. Put `Input = never` 4th: `Policy<Row, Principal, Rules, Input = never>` and `Definition<Row, Principal, Rules, Input = never>`.
  2. `Rules` must intersect each rule's inferred `Env` with `AlwaysEnv` (all slices read by `always`). Otherwise a rule reading only `row` under an `always` reading `principal` would compile in `Policy.allow(pol, rule, { row })` without `principal` and silently deny at runtime.
  3. `Policy.compose(a, b)` omits `inputSchema` compatibility rules (must throw at definition time if both define incompatible `inputSchema`s, and preserve the single `inputSchema` if only one defines it).

### M4 [Design — Elegance] Duplicating 9 `Relation.*` fold functions on `Policy` violates "one idea explains it"

- **Location:** `metakit-guard-policy-DESIGN.md` §2.5 (lines 208–209, 229), §4 (line 301); verified in `packages/metakit/src/relation.ts:89–96`.
- **Problem:** Exporting `Policy.count`, `Policy.any`, `Policy.every`, `Policy.sum`, `Policy.min`, `Policy.max`, `Policy.the`, `Policy.countDistinct`, and `Policy.reduce` duplicates the entire `Relation.*` fold API in a second namespace. Any caller passing `projectTasks` to `Policy.readable` already imports `Relation`.
- **Recommendation:** Have `Policy.readable` and `Policy.allRows` return a `ScopedRelation` (a plain data variant of `RelationSource` alongside `ListRelation` in `relation.ts`, requiring zero imports of `policy` in `relation.ts` — preserving Rule 26). Callers then use `Relation.count(row, Policy.readable(projectTasks, taskPolicy, taskPolicy.rules.Read), ...)` with one fold API, zero duplicated functions, and smaller bundle cost.

---

## Low Findings (Minor Cleanups)

### L1 [Factual Accuracy] `Guards.attach` merging ORs surface rules, not `Policy.compose` / `Policy.restrict`
- **Location:** `metakit-guard-policy-DESIGN.md` §2.6 (line 248); verified in `packages/guard/src/attach.ts:173–182, 195–200`.
- **Detail:** `attach.ts` ORs colliding surface rules across multiple `Guards.attach` calls (`appendSurface`) while ANDing `always`. `Policy.compose` throws on colliding keys and `Policy.restrict` ANDs them. Guard P1 must continue merging `Attachment`s first and then compiling the merged `Attachment` into a `Policy` (using `Policy.compose` only for disjoint rule namespaces).

### L2 [Security Nuance] State the non-refusal precondition on `Policy.readable`'s two-world non-interference
- **Location:** `metakit-guard-policy-DESIGN.md` §3.3 (lines 275–278).
- **Detail:** Line 278 notes that if `reboundReadRule` itself refuses on a hidden row (e.g., NUL byte or `NaN` in a field inspected by `readRule`), the fold refuses fail-closed. In two worlds where World 2 adds such a hidden row, the fold changes from a value to `Refusal` (both a refusal oracle and a cross-tenant DoS if another user can persist refusing values). Explicitly state that two-world non-interference holds for schema-valid hidden rows whose `readRule` evaluates to `false | null`, enforced by Schema decoding (`Text.schema`, `Schema.Finite`) at write boundaries.

### L3 [Reader Parity] Forward `options` in `Prove.policyImplies` / `Prove.policyConsistent` and document `next` schema assumption
- **Location:** `metakit-guard-policy-DESIGN.md` §2.4 (lines 195–196); verified in `packages/metakit/src/prove/policy.ts:58, 79`.
- **Detail:** `Prove.policyImplies` and `Prove.policyConsistent` call `Policy.checkImplication` / `Policy.checkConsistent` without forwarding `options`; thread `ReaderOptions` through both. Also note explicitly that adding `[['next'], policy.rowSchema]` to `slicesOf` / `policyShape` assumes `next` satisfies `rowSchema` invariants during static implication/consistency checks.

---

## Confirming Review (2026-12-14)

**Verdict:** **Approve (ready for coding).**

Re-read the revised `docs/design/metakit-guard-policy-DESIGN.md` end-to-end. All 4 High, 4 Medium, and 3 Low findings are cleanly closed with no new High or Medium issues introduced:

- **H1 closed:** `always` is unconditionally conjoined via `Policy.onNext(always)` on every rule that structurally reads `next` in `make`, `compose`, and `restrict`, with single-row `Update` host/Guard P1 handling specified (§2.2, §2.6, §3.2).
- **H2 closed:** `StoredSqlOptions<D>` omits `implementations` and `rewritePolicy` (matching `toUpdate`), closing the `EvidenceStore` cache-poisoning vector (§2.4, §3.5).
- **H3 & M4 closed:** Replaced the 9 duplicated `Policy.*` fold functions with `ScopedRelation` as a `RelationSource` variant in `relation.ts` (zero policy imports, Rule 26 compliant), propagated `FoldScope` across `rewriteReads`/`mapRows`, and made `AllRows` disclosure collection transitive in `Policy.make` (§2.5, §4).
- **H4 closed:** `Policy.onNext` and `Policy.readable` use `Node.rewriteReads` to rebind both `Path` and `Opaque.run`/`Opaque.reads`; `Policy.substituteNext` throws at definition time on `next`-reading or unknown `Opaque` (§2.1, §2.5).
- **M1–M3 & L1–L3 closed:** `total: totalUnder(...)` threaded into `lowerPredicate`/`lowerNode` in both `sqlPipeline.ts` and `drizzle.ts`; `Node.Refusal` server-internal boundary documented; `Input = never` moved to 4th type parameter with `AlwaysEnv` intersection and `Policy.compose` `inputSchema` checks; `attach.ts` merging, two-world non-refusal precondition, and `Prove.policy*` option forwarding all accurately specified.

**One minor implementation note (non-blocking):** When implementing `Policy.readable` and `Policy.allRows` over `RelationSource`, reject an already-`ScopedRelation` input at definition time (Rule 11) so `Policy.allRows(Policy.readable(...))` cannot silently override or double-wrap a scope.
