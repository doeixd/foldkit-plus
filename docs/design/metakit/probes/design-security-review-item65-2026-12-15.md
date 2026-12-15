# Independent Design & Security Review: W12 Item 65 (Mutants of a Definition)

**Date:** 2026-12-15
**Subject:** [`docs/design/metakit-mutants-DESIGN.md`](../../metakit-mutants-DESIGN.md) against [W12 item 65](../workstreams/W12/item-65.md) and the live MetaKit implementation.
**Verdict:** **Request Changes**

The overall architecture is clean: pure AST data transforms, solver-free default execution (Rule 10), typed arm selection (Rule 22), reader-only module split under `@doeixd/metakit/conformance` (Rules 17, 23, 26), and `History.verify` kill semantics that properly separate `identity` (`Drifted`) from `run` (`Differs`).

However, checking every claim against the real codebase reveals **4 High** issues (two Rule 24 equivalence-soundness bugs that can emit false `Equivalent` verdicts, a `calibrateLawRuns` API mismatch with `Sql.sqlTarget`/`Compile.jsTarget`, and a `num.mul` ↔ `num.div` arity bug) plus **6 Medium** and **3 Low** findings that should be fixed before implementation.

---

## High Findings

### H1. Rule 24 Soundness: `proveTransitionEquivalent` can return false `Equivalent` (`Verdict.True`) on observable `Why`, write-refusal, `Written`-check, and `undefined` differences

Under Rule 24, `Equivalent` is a `True` verdict: it must never hold if `Transition.step(t1, ...)` and `Transition.step(t2, ...)` can diverge on any Schema-admitted `(state, input, supplied)`. Four distinct gaps in §4.2 allow Z3 to return `Unsat` (`Verdict.True`) on non-equivalent transitions:

1. **`Why.Guard({ answer: false })` vs `Why.Guard({ answer: null })`:**
   - §4.2 step 1 checks `(isTrue(t1.when) && isTrue(t2.when)) || (!isTrue(t1.when) && !isTrue(t2.when))` with `isTrue(n) := null.coalesce(n, false)`, which equates `false` and `null`.
   - In [`transitionStep.ts`](../../../../packages/metakit/src/transitionStep.ts#L353-L357) and [`historyWire.ts`](../../../../packages/metakit/src/historyWire.ts#L66), `Why.Guard` distinguishes `answer: false` from `answer: null`, and `History.verify` at `fidelity: 'full'` (`History.runner`) compares `equalWhyWire(exp.why, act.why)` and **kills** any mutant that turns a `null` guard into `false` (e.g. `const-bool` or `drop-conjunct` on a nullable predicate).
   - §4.2 step 1 claims the `refute` replay callback covers full-fidelity `Why` differences — **it cannot**: `refute` ([`prove/solve.ts`](../../../../packages/metakit/src/prove/solve.ts#L465-L492)) never runs on `Unsat`. Replay only prevents false `False`, never false `True`.
2. **Unchecked `Writes` / `Written` refusals and `Why.Invalid.origin` on `drop-write` / mutated writes:**
   - §4.2 step 2 only checks `defined(v1)`, `defined(v2)`, and `eq.is(v1, v2)` on `afterWrites(state.p, writes)` and claims (line 389) that this proves `drop-write` equivalence iff `w` cannot refuse (`variant`, `duplicate-key`, `Invalid`).
   - In reality, `afterWrites` + `eq.is` checks **none** of `WriteOrder` (`Variant`, `Hold` / `duplicate-key`, `InsideOption`, `MissingParent` in [`transitionStep.ts`](../../../../packages/metakit/src/transitionStep.ts#L367-L421)) nor `Written` state-Schema / `carried` checks ([`transitionStep.ts`](../../../../packages/metakit/src/transitionStep.ts#L265-L279)).
   - Example: dropping a no-op write `state.opt.x := state.opt.x` (where `state.opt` is `Option` or nullable) or `state.v.f := state.v.f` (union variant) makes `v1 === v2 === state.p` (`Unsat` → `Equivalent`), yet `t1` refuses (`Unwritable`) while `t2` admits.
   - Example: if a transition has `[w0: state.a := state.a, w1: state.b := invalid]`, dropping `w0` leaves the next state identical, yet changes `Why.Invalid.origin` from `Origin.Write(['a'])` to `Origin.Write(['b'])` ([`transitionStep.ts`](../../../../packages/metakit/src/transitionStep.ts#L28-L35)), which `History.verify` at `full` fidelity kills.
3. **Overwritten writes whose RHS refuses:**
   - `WriteValues` ([`transitionStep.ts`](../../../../packages/metakit/src/transitionStep.ts#L228-L230)) evaluates *every* write's RHS before applying writes, and refuses on the first refusal ([`transitionStep.ts`](../../../../packages/metakit/src/transitionStep.ts#L249-L254)).
   - If `w0` writes `state.x := num.div(1, input.y, 'floor', 'refuse')` and `w1` overwrites `state.x := 0`, `afterWrites(state.x, t1.writes)` sees only `0`. Dropping `w0` yields `v1 = 0`, `v2 = 0` (`Unsat` → `Equivalent`), even though `t1` refuses when `input.y === 0` and `t2` admits.
4. **`undefined` vs `null` collapse on `drop-write`:**
   - For a field admitting `undefined` (e.g. `Schema.UndefinedOr(Schema.NullOr(Schema.Number))`), reading `state.x` evaluates to `null`, and `putAt` ([`transitionStep.ts`](../../../../packages/metakit/src/transitionStep.ts#L441-L454)) sees `Option.some(undefined)` (key present) and overwrites `{ x: undefined }` with `{ x: null }`. Dropping `state.x := state.x` leaves `{ x: undefined }`. Z3 collapses both `undefined` and `null` to `isNull = true` and falsely returns `Unsat`.

**Concrete fix:**
- For `fidelity: 'full'` (default), require exact 3-valued guard equality `(isNull(t1.when) && isNull(t2.when)) || eq.is(t1.when, t2.when)` (reserve `isTrue` for an explicit `fidelity: 'state-only'` mode).
- Require `defined(node)` on **every** `w.value.node` in both `t1.writes` and `t2.writes` (not only `afterWrites` outputs), and on every `e.when` (under `t1.when`) and `e.fields` (under `[t1.when, e.when]`).
- When `t1.writes` and `t2.writes` differ in target list or write count (e.g. `drop-write`), also require that neither side can refuse in `Writes` or `Written` (incorporating `variantsHeld`, `parentsPresent`, `keysDistinct`, `fits`, `rules`, and `carried` owners from [`prove/transition.ts`](../../../../packages/metakit/src/prove/transition.ts#L485-L622), plus ruling out `absent.forms.undefined` on dropped targets) — or conservatively return `Unknown` whenever target lists differ and any such refusal is not ruled out.

---

### H2. Rule 24 Soundness: `proveExprEquivalent` / `proveTransitionEquivalent` can return false `Equivalent` on plain arrays via Z3's `kind: 'set'` abstraction

In [`prove/lowerOpsSets.ts`](../../../../packages/metakit/src/prove/lowerOpsSets.ts#L78-L120) and [`prove/lowerTerms.ts`](../../../../packages/metakit/src/prove/lowerTerms.ts#L119-L121), `arr.include`, `arr.exclude`, `set.union`, `set.intersect`, and `set.difference` lower to Z3 terms with `kind: 'set'` (`ZSet`), and `eq.is` compares them via extensional set equality `(a.value as ZSet).eq(b.value as ZSet)`.

On a plain array (`Schema.Array(Schema.Int)`, where `info.distinct !== true`), `evalNode` preserves **element order and duplicates**:
- `Set.union(xs, [1, 2])` vs `Set.union(xs, [2, 1])` evaluates to `[1, 2]` vs `[2, 1]` on `xs = []`, yet Z3 proves `ZSet.eq` → `Unsat` (`Equivalent`).
- `Arr.include(xs, 1)` vs `Set.union(xs, [1])` evaluates to `[1, 1]` vs `[1]` on `xs = [1, 1]`, yet Z3 proves `ZSet.eq` → `Unsat` (`Equivalent`).

**Concrete fix:**
- In `proveExprEquivalent`, decline to `Unknown` whenever either expression contains a set-abstracted array operator (`arr.include`, `arr.exclude`, `set.union`, `set.intersect`, `set.difference`).
- In `proveTransitionEquivalent`, allow `kind: 'set'` equality on a written target `p` **only** when `shape.paths.get(p)?.distinct === true` (`Sets.of`); otherwise return `Unknown`.

---

### H3. `calibrateLawRuns` API does not fit `Sql.sqlTarget` or `Compile.jsTarget` (blocks W12 item 65 done-when)

1. **`SyncPass` vs `SyncPipeline`:** §5.2 types `pass: SyncPass<In, Tree, E>`, and §5.3 names `lowerStepPass` / `lowerExprPass` for SQL. In [`sqlPipeline.ts`](../../../../packages/metakit/src/sqlPipeline.ts#L159-L200), `lowerExprPass` and `lowerStepPass` are **module-private**; the public surface (`sqlTarget.capabilities.lowerExpr()`, `sqlTarget.capabilities.lowerStep()`, `sqlExprPipeline`, `sqlStepPipeline`, and `jsTarget.capabilities.*`) consists of **`SyncPipeline`** values, not `SyncPass`es.
2. **Single `toInput` vs multi-case `toCases`:** In [`sqlPipeline.ts`](../../../../packages/metakit/src/sqlPipeline.ts#L93-L108), `StepRequest` bundles `input` into `In` (SQL `toUpdate` specializes per transition `input`). The §5.2 signature `toInput: (def: Def) => In` + `envs: ReadonlyArray<Env>` (which also contradicts §5.1 line 428's `toCases(def) -> ReadonlyArray<Law.Case<In, Env>>`) can only test a single fixed `input` per calibration run, preventing calibration of guard/input-dependent mutants across multiple inputs.
3. **SQL `drop-write` on 1-write transitions:** [`sqlStatements.ts`](../../../../packages/metakit/src/sqlStatements.ts#L672) (`stepAdmits`) returns `Result.fail(noWrites())` when `transition.writes.length === 0`. On a 1-write transition, `drop-write` will be `Declined` instead of `Caught`.

**Concrete fix:**
- Accept `pass: SyncPass<In, Tree, E> | SyncPipeline<In, Tree, E>` (wrapping a pipeline into a `SyncPass` via `Pipeline.runSync`).
- Replace `toInput` + `envs` with `toCases: (def: Def) => ReadonlyArray<Law.Case<In, Env>>` and pass `(original, input, env)` (or case index) to `reference`, aligning `cases[i]` between `original` and `mutant` inside the wrapper pass.
- Ensure the SQL calibration fixture has at least two writes so `drop-write` lowers and is `Caught` rather than `Declined`.

---

### H4. `swap-arithmetic` (`num.mul` ↔ `num.div`) has a 2-arg vs 4-arg arity mismatch

§2.1 specifies `num.mul` ↔ `num.div`. In [`ops/arith.ts`](../../../../packages/metakit/src/ops/arith.ts), `num.mul` takes **2** arguments `[a, b]`; in [`ops/divRem.ts`](../../../../packages/metakit/src/ops/divRem.ts#L112-L119), `num.div` takes **4** arguments `[rawA, rawB, mode, onZero]`.
- Swapping only the operator from `num.mul(a, b)` to `num.div(a, b)` leaves `mode` and `onZero` as `undefined`, so the mutant **always refuses `ill-typed`** on every non-null input (a trivial, malformed mutant).
- Swapping `num.div(a, b, mode, onZero)` to `num.mul` leaves 4 arguments on a binary op.

**Concrete fix:**
- Mutate `num.mul(a, b)` → `Node.Call({ op: divOp, args: [a, b, Node.Lit({ value: 'toward-zero' }), Node.Lit({ value: 'refuse' })] })` (or `'null'`).
- Mutate `num.div(a, b, mode, onZero)` → `Node.Call({ op: mulOp, args: [a, b] })`.

---

## Medium Findings

### M1. Missing baseline check on `original` in `checkMachineMutants` / `checkTransitionMutants` (false kills & silent misconfiguration)

- If a supplied history or case already fails (`Differs` or `Failed`) against the **original** machine, every mutant will fail on it and be classified as `Killed` (100% score on a red suite). This violates the same "requires green tests first" principle that `pnpm mutate` enforces.
- Conversely, if `budget` is too small (`run._tag === 'Exceeded'`) or `History.Foreign` is missing (`run._tag === 'Unsupported'`), or all entries are redacted/tainted (`run._tag === 'Partial'` with `compared === 0`), every mutant silently becomes `Survived` with zero indication in `MutantReport`.

**Concrete fix:** Run a baseline verification on `original` once before evaluating mutants. Surface baseline failures, `Exceeded`, `Unsupported`, and `Partial` (`compared === 0`) runs in `MutantReport` (e.g. `baseline` / `warnings`), and never allow a history that failed on `original` to credit a `Killed` verdict.

### M2. Security / Redaction: `MutantReport` and `format()` can expose `Schema.Redacted` values

[`historyWire.ts`](../../../../packages/metakit/src/historyWire.ts) and [`historyRunner.ts`](../../../../packages/metakit/src/historyRunner.ts) carefully prevent `Schema.Redacted` values from leaking into wire data or logs. In §3.3, `MutantStatus.Survived.distinguishingWitness`, `MutantKiller.Evaluation` (`env`, `original`, `mutated`), and `MutantReport.format()` carry raw values with no redaction scrubbing.

**Concrete fix:** Scrub any `Redacted.isRedacted(v)` value (and recursively inside objects/arrays/Maps/Sets/Options) to `'<redacted>'` inside `MutantReport.format()`, and document that `distinguishingWitness` / `Evaluation` hold live in-memory values that callers must not serialize directly.

### M3. `mutantsOfMachine` must preserve prototype, `PLACED_CHILDREN` symbol, `lazyChildren`, `states`, and avoid mutating frozen arms

- In [`machineMake.ts`](../../../../packages/metakit/src/machineMake.ts#L52-L89), a `Machine` relies on `machineProto` (`.pipe()`, `toJSON()`, `[MACHINE_LIFT]`), the non-enumerable symbol property `PLACED_CHILDREN`, and optional `lazyChildren` / `states` properties ([`machineMake.ts`](../../../../packages/metakit/src/machineMake.ts#L1266-L1268)). A plain `{ ...machine, transitions }` copy drops the prototype and symbol properties.
- Copy the machine using `Object.create(Object.getPrototypeOf(machine), ...)` with `Object.getOwnPropertyDescriptors` (mirroring `copied()` in [`passes/front.ts`](../../../../packages/metakit/src/passes/front.ts#L33-L39)).
- Note: `placed()` and `armOf()` in [`machineTypes.ts`](../../../../packages/metakit/src/machineTypes.ts#L120-L161) return **frozen** objects, so re-attaching `phaseEdges` via `Object.assign` on a `placed()` arm throws a `TypeError` in strict mode — copy descriptors into a new object before freezing.
- Also clarify whether a mutant arm that violates `Machine.make`'s `oneWriter` invariant (e.g. dropping a guard conjunct so a parent arm can run in a child's state) is emitted as `InvalidMutant` or kept as a valid mutant.

### M4. `checkTransitionMutants` options inherit unused `runner` and required `budget` (De-slop)

§3.4 lines 299–306 define `checkTransitionMutants`'s options as `Omit<CheckMachineMutantsOptions<History.AnyMachine>, 'arms' | 'histories'>`, which leaves `runner?: History.Runner<R>` (unused) and a **required** `budget: History.VerifyBudget` (unused, since `checkTransitionMutants` runs `Transition.step` on `cases`, not `History.verify`). Also, `supplied?: Supplied` is optional even when `Supplied` is non-empty.

**Concrete fix:** Give `checkTransitionMutants` its own `CheckTransitionMutantsOptions` without `runner`/`budget`, and type `supplied` conditionally on `[keyof Supplied] extends [never]` (matching `SuppliedArgs` in [`transitionRun.ts`](../../../../packages/metakit/src/transitionRun.ts#L17-L19)).

### M5. AST traversal & literal-mutation edge cases

1. **Structural metadata literals:** `mutate-number-literal` and `const-bool` must NOT mutate structural spec arguments: `rec.make`'s `args[0]` descriptor array, `arr.append`'s multi-arg `args[1]` descriptor array, `num.div`'s `mode`/`onZero` args, or `eq.in`/`eq.among`'s candidate array literal.
2. **`Node.Rows` traversal:** Explicitly specify descending into `Rows.over` (source list) and `Node.rowsBody(rows)` in §2.4.
3. **`mutate-number-literal` bounds:** §2.1 line 48 only guards `n + 1` with `Number.isSafeInteger`, missing `n - 1` (fails on `-Number.MAX_SAFE_INTEGER`) and `Number.isFinite` (overflow on `Number.MAX_VALUE`). Guard both `n + 1` and `n - 1` with `Number.isFinite(v) && (!Number.isInteger(n) || Number.isSafeInteger(v))`.
4. **`negate-predicate` on boolean literals:** Wrapping `Lit(true)` in `bool.not(Lit(true))` duplicates `const-bool`'s `Lit(false)` unless skipped on boolean literals (or deduplicated on normalized `Node.key`).

### M6. `options.facts` can produce conditional `Verdict.True` classified as unconditional `Equivalent`

In [`prove/solve.ts`](../../../../packages/metakit/src/prove/solve.ts#L453-L478), `refute` returns `Verdict.True` carrying `assumptions` whenever `options.facts` is non-empty. If `check*Mutants` classifies any `Verdict.isTrue(proof)` as `Equivalent`, a mutant that is only equivalent under unproved caller `facts` is reported as `Equivalent`.

**Concrete fix:** Require `assumptions.length === 0` to classify as `Equivalent` (or omit `facts` from `checkEquivalence` options / explicitly surface conditional equivalence in `MutantSummary`).

---

## Low Findings

### L1. Performance: Avoid re-running `Transition.assemble` (`keepsOf` / `compileHoldPlan`) per mutant

`Transition.assemble` ([`transitionAssemble.ts`](../../../../packages/metakit/src/transitionAssemble.ts#L73-L120)) freezes and rebuilds every Schema (`rebuilt`, `stepCheckOf`, `stepCopyOf`, `compileHoldPlan`) on every call. Because mutations never change `stateSchema`, `inputSchema`, `suppliedSchema`, or `carried`, `keeps`, `accepts`, and untouched writes' `variant`/`holds`/`optionHold` are identical to the original's. Reusing them via `recorded(...)` (while still validating mutated writes) avoids O(M × |Schema|) repeated Schema compilation.

### L2. Calibration visibility when all mutants of a kind are `Invalid`

In §5.1–§5.2, `InvalidMutant` entries are skipped before building `CalibrationReport.byKind`. If a regression caused every mutant of a `MutantKind` to be `Invalid`, that kind would vanish from `byKind` and `report.ok` would remain vacuously `true`. Add `invalid: number` to `CalibrationKindSummary` (or `CalibrationOutcome.Invalid`).

### L3. Minor edge clarifications (`mutate-match` and `-0`)

- **`mutate-match`:** Clarify whether `cases.length === 1 && Option.isSome(otherwise)` drops the single case (exposing `otherwise`).
- **`-0` vs `+0`:** `sameAnswer` ([`ops/sameAnswer.ts`](../../../../packages/metakit/src/ops/sameAnswer.ts#L8)) and `eq.is` equate `-0` and `+0`, whereas `Law.runs`'s default `agree` ([`passes/laws.ts`](../../../../packages/metakit/src/passes/laws.ts#L48-L49)) uses `Object.is` (`-0 !== +0`). Document this and pass `equal: sameOutcome` / `sameAnswer` in `calibrateLawRuns` examples where appropriate.

---

## Confirming Review (2026-12-15)

**Verdict:** **Approve (0H, 0M)**

Confirmed against the revised [`docs/design/metakit-mutants-DESIGN.md`](../../metakit-mutants-DESIGN.md):
- **H1 (Rule 24 `proveTransitionEquivalent` soundness):** Resolved. §4.2 now enforces exact 3-valued guard equality at `fidelity: 'full'` (default), `defined(...)` on every write RHS and emit expression, `undefined` check on dropped targets, and `Writes`/`Written`/`carried` refusal checks whenever write lists differ.
- **H2 (Rule 24 plain-array `kind: 'set'` soundness):** Resolved. §4.1 and §4.2 decline set-abstracted array operators (`arr.include`, `arr.exclude`, `set.*`) to `Unknown` except on declared `Sets.of` (`distinct: true`) write targets.
- **H3 (`calibrateLawRuns` pipeline & multi-case support):** Resolved. §5.1–§5.3 accept `SyncPass | SyncPipeline`, use `toCases: (def) => ReadonlyArray<Law.Case<In, Env>>` with `(original, input, env)` reference, and specify a ≥2-write SQL fixture for `drop-write`.
- **H4 (`num.mul` ↔ `num.div` arity):** Resolved in §2.1 with explicit 4-arg `divOp` / 2-arg `mulOp` rewrites.
- **M1–M6 & L1–L3:** All resolved (`MutantBaseline` pre-check and warnings, recursive `Redacted` scrubbing in `format()`, prototype/symbol-preserving machine clone and frozen-arm descriptor copy, clean `CheckTransitionMutantsOptions` with conditional `supplied`, `Node.Rows` traversal + metadata skip list + symmetric numeric bounds + boolean-literal skip, `facts` excluded and `assumptions.length === 0` required, `recorded(...)` reuse, `Invalid` visibility in `CalibrationReport`, `mutate-match` 1-case drop and `-0` note).

No new regressions found. Ready for implementation.
