# Answering-Reader Soundness Review: `@doeixd/metakit/policy` & `@doeixd/metakit/prove` Policy Provers

**Date:** 2026-12-15
**Scope:**
- `@doeixd/metakit/policy`: `packages/metakit/src/policy.ts`, `policyMake.ts`, `policyRun.ts`, `policyChecks.ts`, `policyCompose.ts`, `policyScope.ts` (`Policy.checkImplication`, `Policy.checkConsistent`, `Policy.decide`, `Policy.allow`, `Policy.can`, `Policy.compose`, `Policy.restrict`, `Policy.onNext`, `Policy.substituteNext`, `Policy.readable`, `Policy.allRows`)
- `@doeixd/metakit/prove` policy provers: `packages/metakit/src/prove/policy.ts` (`Prove.policy`, `Prove.policyImplies`, `Prove.policyConsistent`, `Prove.policyAllConsistent`) and their shared lowering/checking layers (`prove/solve.ts`, `prove/witness.ts`, `prove/shape.ts`, `prove/lower*.ts`, `abstract/unordered.ts`)

All findings below were verified against the live codebase by running concrete counterexamples without modifying `src/` or `test/`.

---

## Summary

| ID | Severity | Area | Summary |
|---|---|---|---|
| H1 | **High** | `Policy.checkImplication`, `Prove.policyImplies` | False `Verdict.True` on `Option` / `OptionFromNullOr` / `optional` / nullable-struct fields with upper-only numeric bounds admitting `NaN` |
| H2 | **High** | `Policy.make` (`always`), `Policy.readable` | Undeclared-reads `Opaque` reading `next` silently bypasses `onNext(always)` (and `Policy.readable`'s `next`/`input` rejection) |
| H3 | **High** | `Policy.compose` | `sameAst` ignores check contents and `Declaration` payloads, silently discarding `b`'s schema invariants and causing false `True`/`False` verdicts |
| H4 | **High** | `Policy.substituteNext` | Reading bare `next` (`['next']`) silently rewrites to `row` and drops all proposed `writes` |
| M1 | **Medium** | `Policy.checkImplication`, `Policy.checkConsistent`, `Prove.policyImplies`, `Prove.policyConsistent`, `Prove.policyAllConsistent` | `slicesOf` / `policySlices` unconditionally include `inputSchema` even when checked rules do not read `input` |

---

## Findings

### H1 (High): False `Verdict.True` in `Policy.checkImplication` and `Prove.policyImplies` for `NaN`-admitting upper-bounded numbers inside `Option`, `OptionFromNullOr`, `optional`, or nullable structs

**Locations:**
- `packages/metakit/src/policyChecks.ts:35-36` (`schemaHypotheses`)
- `packages/metakit/src/policyChecks.ts:63-74` (`checkImplication`)
- `packages/metakit/src/abstract/unordered.ts:14-31` (`unordered`, called via `ordered`)
- `packages/metakit/src/prove/policy.ts:73-74` (`policyImplies` trusting Tier 3 `Verdict.True`)

**Mechanism:**
Two bugs compound:
1. `schemaHypotheses` in `policyChecks.ts:35-36` calls `refinementsOf(schema)` directly instead of `rulesUnder(schema, prefix)` (`abstract/stepCheck.ts:85-106`). As a result, built-in upper-only numeric bounds (`Schema.isLessThanOrEqualTo(k)` / `Schema.isLessThan(k)`) on non-finite `Schema.Number` fields are assumed as `ord.lte` / `ord.lt` hypotheses, even though Effect's `Order.Number` admits `NaN` while MetaKit's `ord.lte` / `ord.lt` refuse `NaN`.
2. `unordered` in `abstract/unordered.ts:14-31` only checks `SchemaAST.isObjects`, `SchemaAST.isNumber`, and `nullableNumber` (`Union` containing `Null` and `Number`). It returns `false` without unwrapping:
   - `Schema.Option(Schema.Number.check(...))` (`Declaration`)
   - `Schema.OptionFromNullOr(Schema.Number.check(...))` (`Declaration`)
   - `Schema.optional(Schema.Number.check(...))` (`Union([Number, Undefined])`)
   - `Schema.NullOr(Schema.Struct({ n: Schema.Number.check(...) }))` (`!SchemaAST.isObjects(current)` stops traversal)
3. `Prove.policyImplies` (`prove/policy.ts:73-74`) short-circuits on `if (Verdict.isTrue(tier3)) return Effect.succeed(tier3)`, so it inherits the false `Verdict.True` without escalating to Z3. (`Prove.policy` skips Tier 3 and is not affected because `prove/shape.ts` unwraps these wrappers and sets `info.nan = true`, blocking `Unsat` via `nanReads`.)

**Verified Counterexamples:**
1. `Schema.Option`:
   ```ts
   const Row = Schema.Struct({ x: Schema.Option(Schema.Number.check(Schema.isLessThanOrEqualTo(10))) })
   const pol = Policy.make({
     row: Row,
     principal: Schema.Struct({}),
     rules: ({ row }) => ({ From: Opt.isSome(row.x), To: Ord.lte(row.x, 10) }),
   })
   const env = { row: { x: Option.some(Number.NaN) }, principal: {} }
   ```
   - `Schema.is(Row)(env.row)` → `true`
   - `Policy.allow(pol, pol.rules.From, env)` → `true`
   - `Policy.allow(pol, pol.rules.To, env)` → `false` (`Refused: nan`)
   - `Policy.checkImplication(pol, pol.rules.From, pol.rules.To)` → **`Verdict.True` (`tier: 'zone'`)**
   - `Prove.policyImplies(pol, pol.rules.From, pol.rules.To)` → **`Verdict.True` (`tier: 'zone'`)**

2. `Schema.OptionFromNullOr`: identical schema with `Schema.OptionFromNullOr(Schema.Number.check(Schema.isLessThanOrEqualTo(10)))` and `{ x: Option.some(Number.NaN) }` → **both return `Verdict.True`**.
3. `Schema.optional`: `Schema.optional(Schema.Number.check(Schema.isLessThanOrEqualTo(10)))` with `{ x: Number.NaN }` → **both return `Verdict.True`**.
4. Nullable struct: `Schema.Struct({ box: Schema.NullOr(Schema.Struct({ n: Schema.Number.check(Schema.isLessThanOrEqualTo(10)) })) })`, `From = Opt.isSome(row.box)`, `To = Ord.lte(row.box.n, 10)`, `{ box: { n: Number.NaN } }` → **both return `Verdict.True`**.

**Fix direction:**
Use `rulesUnder(schema, prefix)` (which filters NaN upper bounds via `takeNanUpperRule`) in `policyChecks.ts`, and update `abstract/unordered.ts` to unwrap `absenceOf(current)` (handling `Option`, `OptionFromNullOr`, `optional`, and nullable/optional struct containers).

---

### H2 (High): `Policy.make` silently skips `onNext(always)` when a rule uses an undeclared-reads `Opaque` that reads `next`

**Locations:**
- `packages/metakit/src/policyMake.ts:154-176` (`readsSlice`, `readsNext`)
- `packages/metakit/src/policyMake.ts:391-397` (`buildPolicy`)
- `packages/metakit/src/policyScope.ts:48-52` (`Policy.readable`)

**Mechanism:**
`readsSlice(node, slice)` checks `Opaque` nodes via:
```ts
Opaque: o =>
  (slice === 'next' && onNextOpaques.has(o)) ||
  Option.exists(o.reads, list => list.some(segs => segs[0] === slice)),
```
When an `Opaque` has undeclared reads (`o.reads = Option.none()`) and was not produced by `Policy.onNext`, `readsNext(rawNode)` returns `false` (contrast with `Policy.substituteNext` at `policyMake.ts:274-278`, which treats `Option.isNone(o.reads)` as potentially reading `next`).
- In `Policy.make` (`buildPolicy`, lines 394-396), `onNextAlwaysNodes` is **not** conjoined onto the rule, allowing a `next` row to violate `always` invariants (such as tenant isolation).
- In `Policy.readable` (`policyScope.ts:48`), `readsNext(checked.node) || readsSlice(checked.node, 'input')` fails to reject a target rule whose undeclared-reads `Opaque` reads `next` or `input`.

**Verified Counterexample:**
```ts
const Row = Schema.Struct({ tenantId: Text.schema, status: Schema.Literals(['open', 'done']) })
const Principal = Schema.Struct({ id: Text.schema, tenantId: Text.schema, isAdmin: Schema.Boolean })
const customUpdate = Expr.opaque<Policy.PolicyUpdateEnv<typeof Row.Type, typeof Principal.Type>, boolean>(
  { name: 'customUpdate' },
  env => env.next.status === 'done',
)
const pol = Policy.make({
  row: Row,
  principal: Principal,
  always: ({ row, principal }) => ({ tenant: Eq.is(row.tenantId, principal.tenantId) }),
  rules: () => ({ Update: customUpdate }),
})
```
- `Policy.allow(pol, pol.rules.Update, { row: { tenantId: 't1', status: 'open' }, next: { tenantId: 't2', status: 'done' }, principal: { id: 'u1', tenantId: 't1', isAdmin: false } })` → **`true` (`Allowed`)**, bypassing `always.tenant` on `next`.

**Fix direction:**
Treat `Option.isNone(o.reads)` conservatively for `next` in `buildPolicy` (or reject undeclared-reads opaques in `Policy.readable`, and conjoin `onNextAlwaysNodes` — or require `reads` — whenever a rule contains an undeclared-reads `Opaque` and `always` is non-empty).

---

### H3 (High): `Policy.compose`'s `sameAst` ignores check contents and `Declaration` payloads, silently dropping `b`'s schema invariants

**Locations:**
- `packages/metakit/src/policyCompose.ts:26-56` (`sameAst`, `sameSchema`)
- `packages/metakit/src/policyCompose.ts:78-90, 112-120` (`compose`)

**Mechanism:**
`sameAst` only verifies `a._tag === b._tag` and `(a.checks?.length ?? 0) === (b.checks?.length ?? 0)`, never comparing the checks themselves (nor `Expr.refine` refinements, nor `indexSignatures`). For any AST other than `Literal`, `Objects`, `Union`, or `Arrays` — including every `Declaration` (`Schema.Option`, `Schema.OptionFromNullOr`, `Schema.Redacted`, `Sets.of`, `Arr.keyed`) — it falls through to `return true` at line 53. `compose` then constructs the combined policy using only `a.rowSchema` / `a.principalSchema` / `a.inputSchema`, silently discarding `b`'s schemas and invariants.

**Verified Counterexamples:**
1. Contradictory numeric refinements:
   - `polA` with `RowPos = Schema.Struct({ x: Schema.Int.check(Schema.isGreaterThan(0)) })`, `A: Ord.gt(row.x, 0)`
   - `polB` with `RowNeg = Schema.Struct({ x: Schema.Int.check(Schema.isLessThan(0)) })`, `B: Ord.lt(row.x, 0)`
   - `Policy.compose(polA, polB)` succeeds without throwing; `Policy.checkConsistent(composed, composed.rules.B)` then returns **`Verdict.False` (dead)** even though `B` was reachable under `polB`'s `RowNeg`.
2. Distinct `Declaration` types:
   - `polC` with `Schema.Struct({ x: Schema.Option(Schema.Int) })` and `polD` with `Schema.Struct({ x: Schema.Option(Schema.String) })`
   - `Policy.compose(polC, polD)` succeeds without throwing.

**Fix direction:**
Compare schema identity/equivalence structurally including check annotations/filters (or `Expr.rulesOf` + `SchemaAST` type parameters for `Declaration`s, failing closed to `false` on unknown `Declaration`s / checks unless `a === b`).

---

### H4 (High): `Policy.substituteNext` silently drops all `writes` on bare `next` reads (`['next']`)

**Locations:**
- `packages/metakit/src/policyMake.ts:241-272` (`substituteNext`)

**Mechanism:**
When a rule reads the whole `next` record (`path.segments` is `['next']`, e.g., `Eq.is(next, row)` or `Relation.count(next, ...)`), `const field = path.segments[1]` is `undefined`. `substituteNext` skips the `writes` branch and falls through to rewriting `['next']` to `['row']`, silently discarding every proposed field write in `writes`.

**Verified Counterexample:**
```ts
const Row = Schema.Struct({ ownerId: Schema.String })
const pol = Policy.make({
  row: Row,
  principal: Schema.Struct({}),
  rules: ({ row, next }) => ({ Unchanged: Eq.is(next, row) }),
})
const sub = Policy.substituteNext(pol.rules.Unchanged, { ownerId: Expr.lit('u2') })
```
- `Policy.allow(pol, pol.rules.Unchanged, { row: { ownerId: 'u1' }, next: { ownerId: 'u2' }, principal: {} })` → **`false`**
- `Expr.evaluate(sub, { row: { ownerId: 'u1' }, principal: {} })` → **`true`** (rewrote to `Eq.is(row, row)`)

**Fix direction:**
When `path.segments.length === 1` (`['next']`) and `Object.keys(writes).length > 0`, either throw (as `substituteNext` does for `next`-reading opaques) or synthesize the updated record expression with `writes` applied; only rewrite `['next']` to `['row']` when `writes` is empty.

---

### M1 (Medium): `slicesOf` and `policySlices` unconditionally include `inputSchema` even when checked rules do not read `input`

**Locations:**
- `packages/metakit/src/policyChecks.ts:31` (`slicesOf`)
- `packages/metakit/src/prove/policy.ts:48` (`policySlices`)

**Mechanism:**
Both `slicesOf` and `policySlices` gate the `next` slice on `nodes.some(readsNext)`, but unconditionally push `[['input'], policy.inputSchema]` whenever `policy.inputSchema !== undefined`, even when none of the checked rules read `input`. At runtime, `Policy.allow(pol, pol.rules.Read, { row, principal })` does not require `input` for rules whose `EnvOfRule` omits `input`.

**Impact:**
1. If `policy.inputSchema` is unsatisfiable, `Policy.checkConsistent`, `Prove.policyConsistent`, and `Prove.policyAllConsistent` falsely declare non-`input` rules **dead (`Verdict.False`)**, and `Policy.checkImplication` / `Prove.policyImplies` falsely prove **`Verdict.True`** for invalid implications between non-`input` rules.
2. Even when `inputSchema` is satisfiable, including it for non-`input` rules lets unmaterializable types (e.g. `Schema.Redacted`) or `NaN`-admitting fields in `inputSchema` needlessly block witness replay or `ordered` checks.

**Verified Counterexample:**
```ts
const Row = Schema.Struct({ x: Schema.Int })
const UnsatInput = Schema.Struct({ n: Schema.Int.check(Schema.isGreaterThan(10), Schema.isLessThan(0)) })
const pol = Policy.make({
  row: Row,
  principal: Schema.Struct({ id: Text.schema }),
  input: UnsatInput,
  rules: ({ row }) => ({ Read: Ord.gt(row.x, 0), Write: Ord.gt(row.x, 100) }),
})
```
- `Policy.allow(pol, pol.rules.Read, { row: { x: 5 }, principal: { id: 'a' } })` → `true`
- `Policy.allow(pol, pol.rules.Write, { row: { x: 5 }, principal: { id: 'a' } })` → `false`
- `Policy.checkConsistent(pol, pol.rules.Read)` & `Prove.policyConsistent(pol, pol.rules.Read)` → **`Verdict.False` (dead)**
- `Policy.checkImplication(pol, pol.rules.Read, pol.rules.Write)` & `Prove.policyImplies(pol, pol.rules.Read, pol.rules.Write)` → **`Verdict.True`**

**Fix direction:**
Gate `[['input'], policy.inputSchema]` on `nodes.some(n => readsSlice(n, 'input'))` (matching `readsNext`).

---

## Areas Checked Without Soundness Issues

- **`Policy.decide` / `Policy.allow`** (`policyRun.ts`): Three-way `Allowed` / `Denied('false' | 'null')` / `Refused` mapping matches `Expr.evalResult` exactly; `allow` is strictly `_tag === 'Allowed'`.
- **`Policy.restrict`** (`policyCompose.ts`): Always conjoins via `andOp`, prevents dropping `always` rules via `keep`, and triggers `onNext(always)` when an added rule introduces a `next` read.
- **`Policy.readable` / `Policy.allRows`** (`policyScope.ts`, `relationScope.ts`, `prove/lowerRows.ts`, `prove/lowerLists.ts`): `Policy.readable` desugars into `scopedWhere` (`If(coalesce(rebindReadRule(readRule, binder), false), test ?? true, fold.id === 'every')`), keeping `readable` and `allRows` distinct in both Z3 `whereKey` and list unrolling, with sound `null`/`every` handling.
- **Kleene `null` vs `false` vs `Refused`**: `Bool.or(true, refusing)` and `Bool.and(false, refusing)` do not absorb refusals across `Policy.decide`, `Policy.checkImplication`, `Policy.checkConsistent`, `Prove.policyImplies`, and `Prove.policyConsistent`.
- **`Sets.of` (including NUL text), `Keyed` lists, `Schema.Redacted`, `Number.gt(0)` with `+Infinity`, `Policy.can` on `onNext(opaque)` with missing `next`, and K19 dropped-assumption refutations**: All probed cases returned sound verdicts (`Unknown` or replayed `False` / valid `True`).
