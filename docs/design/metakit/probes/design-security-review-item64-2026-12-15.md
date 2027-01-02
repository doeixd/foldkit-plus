# Design & Security Review: W12 Item 64 — A Transition's Contract Before Its Writes

**Date:** 2026-12-15  
**Subject:** [`docs/design/metakit-contract-DESIGN.md`](../../metakit-contract-DESIGN.md)  
**Plan Item:** [`docs/design/metakit/workstreams/W12/item-64.md`](../workstreams/W12/item-64.md)  
**Verdict:** **Request Changes**

---

## Executive Summary

The overall architecture is strong and well-aligned with MetaKit's principles:

- **Content identity (`metakit/transition-spec@1`)** cleanly solves the design note's first question without breaking `metakit/transition@6`, `metakit/transition-contract@2`, or any golden hash. Collision checks (omitted `emits` -> `null` vs `.emits()` -> `[]`, sorted emit tags, distinct `requires`/`ensures` keys, `supplied` defaulting to `Schema.Struct({})` matching `Transition.make`, excluding `histories`/`label`s/`SourceOrigin`) are sound.
- **No-execution isolation** (`_tag: 'TransitionContract'`, separate prototype `transitionContractProto`, missing `writes`/`accepts`/`keeps`) and **import-graph boundaries** (Rule 10, Rule 23, Rule 26, Rule 29) are clean.
- **Decision 253 history boundaries** (`Made` brand, `pins`, `Schema.Redacted`, `verify`/`runner`/`replay`/`cut`/`adopt` staying on `AnyMachine`) remain intact.

However, verifying the design against the actual source files uncovered **5 High** and **7 Medium** concrete defects — including a runtime crash in `historyAuthor.ts`, a zero-cast type-compatibility failure when `.emits(...)` is omitted, three soundness/replay bugs in `Prove.implements`, and a guaranteed Rule 17 file-size violation in `historyTypes.ts`. These must be resolved in the design before implementation starts.

---

## High Findings (Must Fix Before Implementation)

### H1. `Prove.implements` Obligations 2 & 4 cannot replay `Transition.step` from `Prove.implies` (`flat` vs `env`)

- **Design:** §5.2 Obligation 2 (line 450) and Obligation 4 (line 470–472) call `Prove.implies(...)` and then state: *"replay `Transition.step` on `witness`"*.
- **Source reality:** `packages/metakit/src/prove/direction.ts:91-101` discards `env` and returns only `{ verdict }`, where `Verdict.False` carries `flat` (`prove/solve.ts:490`) — a flat map of dotted path strings (`{ 'state.balance': 10, 'input.amount': 5 }`), **not** the nested `{ state, input, supplied }` environment. Passing `flat` to `Transition.step` will fail. Furthermore, for Obligation 4's undeclared-tag check, `Prove.implies` does not include `parentsPresent`, `variants`, `keysDistinct`, or `rowsMeetTheirRules` in `given`, nor does its `reproduces` callback run `Transition.step`, so Z3 can return a witness where `Transition.step` refuses at `Writes`/`Written` and never emits.
- **Fix:** In `src/prove/implements.ts`, do not replay on `Prove.implies`'s `flat` witness. Instead, run Tier 3 `checkImplies` followed by `refute(slices, given, goals, options, reproduces, spentMs)` directly (matching `prove/transition.ts:624-662`), where `reproduces(env)` extracts `at(env, ['state'])`, `at(env, ['input'])`, `at(env, ['supplied'])` and runs `Transition.step` directly inside `refute`. For Obligation 4's undeclared-tag check, include the same `parentsPresent`, `variants`, `keysDistinct`, and `rowsMeetTheirRules` assumptions in `given` as the declared-tag check.

### H2. `Prove.implements` Obligation 3 falsely refutes sound implementations when `inputSchema` / `suppliedSchema` is contravariantly widened ($I_c \subsetneq I_t$)

- **Design:** §5.2 Obligation 1 (line 441) explicitly permits contravariant `inputSchema` / `suppliedSchema` ($I_c \subseteq I_t$, `Weaker`). Obligation 3 (lines 459–462) then calls:
  - Fast path: `proveTransition(rebuilt(S_c), withEnsures(transition, conjoin(transition.ensures, E)), ...)`
  - Weakened guard step 2: `proveTransition(rebuilt(S_c), withGuardAndEnsures(transition, conjoin(R, W), E), ...)`
- **Source reality:** `packages/metakit/src/prove/transition.ts:356-359` constructs solver slices from `tr.inputSchema` and `tr.suppliedSchema` ($I_t, P_t$), **not** $I_c, P_c$. If $I_c$ requires `amount > 0`, $I_t$ allows `amount >= 0`, and `contract.ensures` ($E$) states `next.balance > state.balance`, then `proveTransition` checks $E$ over $I_t$ and **falsely refutes** a sound implementation with `amount = 0` (which is outside $I_c$).
- **Also in Obligation 3:** Conjoining `transition.ensures` into `Prove.implements(contract, transition)` makes contract refinement fail (`Unknown` or `False`) if the transition carries an extra, harder-to-prove `ensures` clause that the contract never asked for.
- **Fix:**
  1. Gate the single-call fast path on **identical guard (`Node.key(R) === Node.key(W)`) AND identical `inputSchema` and `suppliedSchema`**.
  2. When checking `contract.ensures` ($E$) in step 2, pass a `recorded(...)` transition whose `inputSchema` is `Option.some(rebuilt(I_c))`, `suppliedSchema` is `Option.some(rebuilt(P_c))`, `when` is `conjoin(R, W)`, and `ensures` is `Option.some(E)`.
  3. Decide and document explicitly whether `Prove.implements` checks only `S_c` + `contract.ensures` (recommended: strip `transition.ensures` in step 1 via `ensures: Option.none()`, since `Prove.transition` checks the transition's own `ensures`) or also requires `transition.ensures` to hold.

### H3. `Prove.implements` Obligation 4 turns structural emit-schema violations into `Unknown` (`stray`) instead of `False`

- **Design:** §5.2 Obligation 4 (line 474) lowers declared-tag emit checks via `recordFits(declaredSchema.ast, [], recordNode, shape)`.
- **Source reality:** In `packages/metakit/src/abstract/recordFits.ts:179-182` and `packages/metakit/src/prove/transition.ts:323-325`, if `emitSpec.fields` omits a required field of `declaredSchema` or includes an extra undeclared field, `matchMember` returns `Option.none()` and `recordFits` invokes `stray()`, throwing `LowerUnsupportedError` -> **`Verdict.Unknown`** instead of **`Verdict.False`**!
- **Additional Obligation 4 details missing from design:**
  - `Transition.emit` (`transitionStep.ts:238-242`) always writes every field key directly (`put(record, name, value)`); it never omits `null` keys and never wraps `Option.some`. The synthetic `rec.make` node must therefore use `[name, false, false]` (`option: false, omitNull: false`).
  - When a transition has multiple `emits` entries with the same `_tag`, replay must check `emitted.some(e => e._tag === emitSpec.tag && !Schema.is(declaredSchema)(e))` (and for undeclared tags, `emitted.some(e => !declaredTags.has(e._tag))`).
- **Fix:** Before calling `recordFits`, check structurally whether `emitSpec.fields` + `_tag` matches `declaredSchema.ast` (all required fields present, no excess undeclared fields). If not, lower the goal as `Lit(false)` under `given = [C, ...parentsPresent, ...variants, ...keysDistinct, ...rowsMeetTheirRules]` so any reachable structural emit violation refutes with `Verdict.False(Option.some(witness))` after `Transition.step` replay.

### H4. Runtime crash in `historyAuthor.ts:makePostPaths` on `TransitionContract` arms

- **Design:** §4.1 (lines 298–325) widens `History.author` to `MachineSignature`, claiming `historyAuthor.ts` already reads only `arm.inputSchema` and `arm.suppliedSchema`.
- **Source reality:** `packages/metakit/src/historyAuthor.ts:83-84` does:
  ```ts
  const inputAst = arm !== undefined ? Option.map(arm.inputSchema, s => s.ast) : Option.none()
  const suppliedAst = arm !== undefined ? Option.map(arm.suppliedSchema, s => s.ast) : Option.none()
  ```
  On a `Transition`, `inputSchema` and `suppliedSchema` are `Option.Option<Schema.Codec<...>>`. On `TransitionContract` (§3.2 lines 158–159), they are **bare** `Schema.Codec<...>`. Calling `Option.map` on a `Schema.Codec` crashes at runtime whenever `.send(contractArm, input, History.Expect.admitted(...))` runs.
- **Fix:** Normalize in `makePostPaths`:
  ```ts
  const schemaAstOf = (s: Schema.Top | Option.Option<Schema.Top>): Option.Option<SchemaAST.AST> =>
    Option.isOption(s) ? Option.map(s, x => x.ast) : Option.some(s.ast)
  ```

### H5. Zero-cast `History.verify(Machine, authoredFromSpec, ...)` breaks whenever any contract omits `.emits(...)` (or an implementation emits a subset of declared emits)

- **Design:** §3.2 (line 151) defaults `TransitionContract`'s `Emit` type parameter to `unknown`. §4.1 (line 325) claims `Authored<typeof AccountSpec>` passes directly to `History.verify(AccountMachine, scenario, ...)` with zero casts.
- **Source reality:** In `packages/metakit/src/historyTypes.ts:116,141`, `EmitOfMachine<M>` appears covariantly in `Outcome<M>.emitted: ReadonlyArray<EmitOfMachine<M>>` and `Expectation<M>.emitted: Option.Option<ReadonlyArray<EmitOfMachine<M>>>`.
  - In §4.3's example, this only works by accident because `DepositContract` explicitly called `.emits()` (`Emit = never`) and `Withdraw` was created via `.implement(...)` (which forced `Emit = Withdrawn`).
  - If **any** contract in `AccountSpec` leaves `.emits(...)` omitted (the default!), `EmitOfMachine<typeof AccountSpec>` collapses to `unknown`. Passing `accountScenario: Authored<typeof AccountSpec>` to `History.verify(AccountMachine, ...)` then **fails typechecking** (`ReadonlyArray<unknown>` is not assignable to `ReadonlyArray<Withdrawn>`).
  - Likewise, if a contract declares `.emits(A, B)` and an independently written `Transition.make` only emits `A`, `Authored<Spec>` (`Emit = A | B`) is not assignable to `History<Machine>` (`Emit = A`).
- **Fix:** Either:
  1. Default unconstrained `TransitionContract` `Emit` to `never` (if you want to assert on `emitted` in an authored history, declare `.emits(...)` on the contract — clean and strict), **and/or**
  2. Allow `History.verify` to accept an `Authored` history whose `State`, `Tag`, `Input`, and `Supplied` match `M` while permitting `Emit` compatibility (e.g., `Authored<M>` or a widenable `AuthoredFor<M>`). Option (1) + (2) together guarantees zero-cast `History.verify` in all cases, including independently implemented `Transition.make` arms that emit a subset of declared events.

---

## Medium Findings (Should Fix Before Implementation)

### M1. Rule 17 violation: `historyTypes.ts` is already 19,578 bytes

- **Design:** §8 (line 587) proposes adding `MachineSignature`, `ContractTarget`, and `ContractHistory` to `packages/metakit/src/historyTypes.ts`.
- **Source reality:** `packages/metakit/src/historyTypes.ts` is currently **19,578 characters** (562 lines). Adding ~30–60 lines will breach Rule 17's 20,000-character hard cap.
- **Fix:** Put `MachineSignature`, `ContractTarget`, and `ContractHistory` in a small dedicated leaf module (e.g., `src/historySignature.ts`), import it in `historyTypes.ts`, `historyAuthor.ts`, and (type-only) `transitionContract.ts`, and re-export from `src/history.ts`.

### M2. `Prove.implements` Obligation 2 replay omits `Why.GuardRefused`

- **Design:** §5.2 Obligation 2 (line 450) checks that `Transition.step` refuses with `Guard` (or `Input`/`Supplied`).
- **Source reality:** `packages/metakit/src/transitionStep.ts:353-360` returns `Why.GuardRefused({ refusal })` when `transition.when` evaluates to a `Refusal` (e.g., arithmetic overflow). In that case `holdsOf(W, env)` is `false`, so it is a genuine guard-narrowing counterexample, yet rejecting `GuardRefused` in replay turns a true `False` into `Unknown('unreplayed')`.
- **Fix:** Accept `Guard | GuardRefused | Input | Supplied` in Obligation 2's replay predicate.

### M3. `Prove.implements` Obligation 1: `carried` check, `interfaceOfAst` error channel, and witness key prefixing

- **Design:** §5.2 Obligation 1 (lines 439–443).
- **Issues verified against source:**
  1. Line 443 says *"If `transition.carried.length > 0`, return `Verdict.Unknown` (`kind: 'unsupported'`) unless covered by `proveTransition`"*. In `packages/metakit/src/prove/transition.ts`, `tr.carried` is **never read or checked**. Remove the qualifier and unconditionally return `Verdict.Unknown` (`kind: 'unsupported'`) when `transition.carried.length > 0`.
  2. Line 439 uses `interfaceOfAst` as a fast path, but `interfaceOfAst` returns `Effect<SchemaInterface, Unhashable | EncodeError>`, whereas `Prove.implements` has error type `SolverUnavailableError`. Check `S_c.ast === S_t.ast` (O(1), handles unhashable identical Schemas) first, and catch `Unhashable | EncodeError` from `interfaceOfAst` to fall through to `schemaDirection`.
  3. `Prove.schemaDirection` returns unprefixed flat witnesses (`{ amount: 0 }`), whereas Obligations 2–4 return prefixed witnesses (`{ 'state.balance': ..., 'input.amount': ... }`). Prefix `schemaDirection` refutation witnesses with `state.` / `input.` / `supplied.`, and explicitly specify that `stateSchema` returning `Stronger | Weaker | Incomparable` yields `Verdict.False` with that prefixed witness.

### M4. `Prove.implements` Obligation 3 & §5.3: prototype preservation, budget exhaustion, and partial correctness

- **Issues:**
  1. `withEnsures` / `withGuardAndEnsures` (§5.2 lines 459, 462) must construct the modified transition via `recorded({ ...transition, ... })` (not plain object spread `{ ...transition, ... }`), so `Object.getPrototypeOf` remains `transitionProto` and `isTransition` stays `true`.
  2. §5.3 (line 479) passes `Math.max(1, totalMs - elapsed)` to each subsequent stage. When `totalMs - elapsed <= 0`, the budget is already exhausted — return `Verdict.Unknown(..., Option.some({ kind: 'budget', detail: 'timeout' }))` immediately instead of starting a new Tier 3 + Z3 call with 1ms.
  3. Document explicitly that Obligation 3 proves **partial correctness** (matching `Prove.transition` in `prove/transition.ts:645-649`: if `Transition.step` refuses with `Unwritable` or `Evaluation`, it does not count as a postcondition counterexample).

### M5. `History.verifyContract` missing `stateSchema` edge case, and §4.3 example has wrong `VerifyBudget` shape

- **Design:** §4.2 (line 333) introduces `History.verifyContract(transition, history, options)`; §4.3 (line 407) passes `{ budget: { maxSteps: 10, maxTimeMs: 5_000 } }`.
- **Source reality:**
  1. `packages/metakit/src/historyTypes.ts:318-321` defines `VerifyBudget` as `{ readonly steps: number; readonly evaluations: number }`. The §4.3 example does not compile.
  2. `Transition.stateSchema` is `Option.Option<Schema.Codec<...>>`. If `History.verifyContract` wraps `transition` in `Machine.make`, specify how it handles `Option.none()` (e.g., take `(contract, transition, history, options)` or `(stateSchema, transition, history, options)`, or return a clear failure if `transition.stateSchema` is `Option.none()`), and ensure `options: { readonly budget: VerifyBudget }` is required per Decision 253.

### M6. `toolingDefinitions.ts`: `DefinitionKind` dropped `'migration'`, and `ObligationStatus` has unspecified variants

- **Design:** §6.1 (line 496) writes `DefinitionKind = 'expr' | 'transition' | 'transition-spec' | 'fn' | 'operation' | 'machine'`.
- **Source reality:** `packages/metakit/src/toolingDefinitions.ts:20` already includes `'migration'`. Preserve `'migration'` in the union.
- **Also (§6.2):** `ObligationStatus` defines three variants (`Unimplemented`, `Opaque`, `Unsupported`), but line 545 only specifies emission of `Unimplemented`. Explicitly specify that `Tooling.obligations` / `index.obligations` also emits `Opaque` for `!info.portable` (matching `MK003`) and `Unsupported` when `target` is supplied (matching `MK004`), so there are no dead enum variants (AGENTS.md De-slop).

### M7. Definition-time validation gaps in `.emits(...)` and `.implement(...)` (Rule 11)

- **Issues:**
  1. TypeScript does not perform excess-property checking on `Transition.emit(...)` return values assigned to `Emitted<Env, Emit>`, so `.implement({ emits })` with `.emits(Withdrawn)` would compile `Transition.emit('Withdrawn', { amount: 10, extra: 1 })` if `.implement` only checks `entry.tag`. Since `extractEmitEntry` already inspects `schema.ast`, `.implement` should also verify at definition time that every required field of the declared emit struct is present and no undeclared field is present (unless the struct has an index signature).
  2. `extractEmitEntry` (§3.1 lines 140–143) should explicitly unwrap `SchemaAST.isSuspend` and check `!absenceOf(tagProp.type).forms.omitted` (rejecting optional `_tag`).
  3. Calling `.emits(...)` **after** `.withHistory(...)` changes `Emit` while carrying forward previously attached histories typed against the old `Emit`. Refuse `.emits(...)` if `histories.length > 0` (or disallow at definition time with a clear error).

---

## Low Findings (Polish)

### L1. Validate `compileHoldPlan(state.ast, [])` at `Transition.contract(...)` time
`transitionAssemble.ts:96` calls `compileHoldPlan(ast, [])` to reject raw `ReadonlySet`/`HashSet` even on 0-write transitions. Running it in `Transition.contract` catches that mistake at contract-definition time (Rule 11) rather than deferring until `.implement(...)`.

### L2. Single-clause conjunction identity for `transition@6` / `transition-contract@2` parity
In `.implement(...)`, conjoining 1 `requires` clause `[r1]` should return `r1` directly (not `and(true, r1)`), and 1 `ensures` clause `[e1]` should return `Option.some(e1)`. State this explicitly so `Transition.contract(...).requires(r1).ensures(e1).implement({ apply })` produces byte-identical `transition@6` and `transition-contract@2` hashes to `Transition.make({ when: r1, apply, ensures: e1 })`.

### L3. `ProofEvidence` merging details (§5.3)
- Deduplicate `assumptions` by `${a.kind}:${a.detail}` rather than object reference equality.
- Align tier precedence with `verdict.ts:17` (`'solver' > 'z3' > 'zone' > 'interval' > 'concrete'`).

---

## Compliance Summary

| Area / Rule | Status | Notes |
|---|---|---|
| Content identity (`metakit/transition-spec@1`) | **Pass** | Domain-separated, no collisions across `emits` / `requires` / `ensures` / `supplied`, excludes `histories`/`label`/`SourceOrigin`. |
| Decision 253 (`History` brand, `pins`, `Redacted`) | **Pass (with H4, H5, M5)** | No branding or redaction boundary is weakened; fix `makePostPaths`, `Emit` variance, and `verifyContract` budget/schema. |
| `Prove.implements` soundness | **Needs changes (H1, H2, H3, M2, M3, M4)** | Fix `env` replay, contravariant `input`/`supplied` in `ensures`, structural emit refutation, `GuardRefused`, `carried`, and budget exhaustion. |
| Rule 10 (no Z3 in `/transition` or `/tooling`) | **Pass** | Clean isolation in `/prove`. |
| Rule 17 (`< 20,000` chars per file) | **Needs change (M1)** | `historyTypes.ts` is at 19,578 bytes; split `MachineSignature` into a new leaf module. |
| Rule 22 (typed references) | **Pass** | Arms named by `TransitionContract` reference; emits by `Schema.TaggedStruct`. |
| Rule 23 (one base, one door) | **Pass** | `.implement` builds through `assemble`; hashing through `hash.ts` domains. |
| Rule 26 (values never import readers) | **Pass** | `transitionContract.ts` has zero reader imports and type-only `ContractHistory`. |
| Rule 29 (namespaces as modules) | **Pass** | `Transition.contract`, `Prove.implements`, `History.authorContract`, `Tooling.obligations`. |
| `item-64.md` "Done when" clauses | **Blocked by H1, H4, H5** | All clauses are mapped; fixing the High findings unblocks end-to-end delivery. |

---

## Confirming Review (2026-12-15)

**Verdict:** **Approve (0H, 0M)**

Verified the revised [`docs/design/metakit-contract-DESIGN.md`](../../metakit-contract-DESIGN.md) against every finding from the initial review:

- **High findings (H1–H5):** All 5 cleanly resolved.
  - **H1:** Obligations 2 and 4 run `checkImplies` + `refute(...)` directly with structured `env` replay (`at(env, ['state'|'input'|'supplied'])`) and full step-admission assumptions (`stepGiven`), never replaying on `Prove.implies`'s `flat` map.
  - **H2:** Obligation 3 strips `transition.ensures`, gates the single-call fast path on identical `when`, `inputSchema`, and `suppliedSchema`, and checks `contract.ensures` over `(R ∧ W, rebuilt(I_c), rebuilt(P_c))`.
  - **H3:** Obligation 4 performs a structural emit-field check before `recordFits` (lowering structural mismatches as `Lit(false)` to refute with `False` rather than `stray()` -> `Unknown`), uses `[name, false, false]` for synthetic `rec.make`, and checks `emitted.some(...)` for multi-emit tags.
  - **H4:** `historyAuthor.ts:makePostPaths` normalizes bare vs `Option` schemas via `schemaAstOf`.
  - **H5:** Unconstrained `TransitionContract` defaults `Emit = never` (with `EmitDeclared = false`), and `History.verify` widens to accept `AuthoredFor<M>` for zero-cast verification across unconstrained contracts and subset-emitting `Transition.make` implementations.
- **Medium findings (M1–M7):** All 7 cleanly resolved (`src/historySignature.ts` keeps `historyTypes.ts` under Rule 17's 20k limit; `GuardRefused` included in Obligation 2 replay; `carried.length > 0` unconditionally `Unknown`; `c.ast === t.ast` + `Unhashable`-safe fast path + prefixed `schemaDirection` witnesses; `recorded(...)` + budget-exhaustion short-circuit + partial-correctness note; `verifyContract(contract, transition, history, options)` + `{ steps, evaluations }` `VerifyBudget`; `'migration'` preserved in `DefinitionKind` + all 3 `ObligationStatus` variants actively emitted; definition-time emit field validation, `SchemaAST.isSuspend`/non-optional `_tag`, and `.emits` after `.withHistory` refusal).
- **Low findings (L1–L3):** All 3 cleanly resolved (`compileHoldPlan` at contract creation, single-clause conjunction hash parity, `ProofEvidence` tier precedence and key-based assumption deduplication).
- **Regression check:** No new import-graph, Rule 10/17/22/23/26/29, Decision 253, or soundness regressions introduced. Ready for implementation.
