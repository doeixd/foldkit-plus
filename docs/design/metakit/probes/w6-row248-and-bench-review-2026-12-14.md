# W6 Reviews: Row 248 Points 4 & 6 Design Review and Step 1 Benchmark Method Review

**Date:** 2026-12-14  
**Scope:**
1. Independent design review of [Decision 248](../decisions/248.md) points 4 (operator tables & public row context) and 6 (host batch Schema & `Law.hosted`), judged against `AGENTS.md` ("What a delegated judgement aims for").
2. Independent method review of [W6 step 1](../probes/w6-step1-prepared-vs-interpreted.md) and [`packages/metakit/bench/prepared.ts`](../../../../packages/metakit/bench/prepared.ts).

---

## Executive Verdicts

- **Part 1 — Row 248 Point 4 (Operator tables & row context):** **Revise before coding** (2 High, 2 Medium, 1 Low). Do not force built-in AST-inspecting rows and safe custom-operation rows into one flat context type; use a staged `.add(group).seal()` table builder with indexed row types and explicit data-level refusal rows so support matrices generate without executing dummy ASTs.
- **Part 1 — Row 248 Point 6 (Host batch Schema & `Law.hosted`):** **Revise before coding** (2 High, 3 Medium, 1 Low). Factor the wire value codec into a genuine bounded `Schema.Codec` (fixing `Set`/`Option`/`Absent`/sentinel gaps in `transitionObservePrepare.ts`), parameterize `BatchRequestSchema(programSchema)`, split `Loaded` vs `Unloadable` at the top level, and carry full structured refusal + `ObservedWrite` fidelity.
- **Part 2 — W6 Step 1 Benchmark Method:** **Recommendation justified; fix method gaps before gating any future default change** (2 High, 3 Medium, 1 Low). The measured effects (5–7× scalar prepare, 0× hybrid `Rows`, 6–12× slower in-proc `Compile.*`, 15–70× cold prepare penalty) are orders of magnitude larger than the noise and method flaws, so keeping `Expr.eval` interpreted by default and requiring Prerequisites 1 & 2 before adopting `prepare` on long-lived sites is sound. Fix inter-phase GC spillover, low warm-up on `fold-1k`/`transition-keyed-1k`, and missing workload shapes before re-measuring Prerequisites 1 & 2.

---

## Part 1: Independent Design Review of Row 248 Points 4 and 6

### Point 4: Operator Tables and the Public Row Context

Row 248 point 4 commits to:
- One combinator assembling a reader's operator table, exhaustive over `CoreOpId` and refusing overlapping keys; every row translates or refuses by name (including JavaScript).
- Later (with W12 item 59): rows live beside their operator family, and a built-in row and a custom operation's lowering share one shape: `Target.row(target, op, lowerer)`.

#### Findings

##### [HIGH] 1. Unifying built-in rows and custom operation lowerings into one `Target.row(target, op, lowerer)` hides a fundamental safety and capability asymmetry

Inspecting the three readers shows that built-in rows and custom-operation lowerings do not run in the same context:

- **SQL built-ins** (`sqlOperators.ts:92`, `sqlPieces.ts:28-54`) take `(checked: CheckedArgs<Id>, ctx: LoweringContext)` where rows inspect raw AST nodes (`isAlwaysInteger`, `isLitBool`, `isNullGuardDisjunction`, `holdsLists`), branch on `ctx.observe` (`'truth' | 'falsity' | 'value'`), and lazily invoke `ctx.lower(node, mode)` for short-circuiting and refusal absorption.
- **SQL custom operations** (`operationSql.ts:43-59, 136-162`) deliberately receive *only* pre-lowered opaque `SqlPiece` holes and build output via the `piece` tagged template (`PIECE_TAG`). `sqlPieces.ts:88-90` explicitly keeps raw `SqlPiece` constructors private so user code cannot inject raw SQL text or bypass parameter binding.
- **Z3 built-ins** (`prove/lower.ts:34-65`, `prove/lowerTypes.ts:30`) close over a live per-solve mutable `TermContext` (`z3`, `solver.add`, `flagVar`, `codeOf`, `opaque`, `nanReads`, `lengths`).
- **JS built-ins** (`compileNode.ts:43-74`, `compileScope.ts:36-56`) read mutable `Unit`/`Scope` state (`imports`, `constants`, `helpers`, `elementAsts`, `read`, `mayBeKeyed`) and inspect raw AST nodes (`sameStateList`, `Rec.keyedHold`).

If `Target.row` exposes the internal compiler context to custom operations, it breaks SQL's injection boundary and freezes internal compiler state (`Unit`, `Scope`, `TermContext`) as public API. Conversely, if `Target.row` restricts built-ins to pre-lowered opaque arguments, built-ins like `bool.and`, `bool.or`, `time.*`, and `arr.count` cannot be written in it. Additionally, SQL custom lowerings are keyed by dialect (`{ sqlite?, postgres?, aggregate? }`), which lets `ReadinessProfile` statically know dialect support; collapsing that into a single `lowerer` function loses static dialect visibility.

**Recommended design:**
- Keep the **table combinator** (`Table`) general and shared across built-in and custom tables, rather than forcing one context type onto both.
- Separate **target-internal built-in rows** (which take the target's internal context and live in reader-side modules beside `ops/*.ts`) from **public extension rows** (`Target.row(target, op, spec)`), where each target declares its own safe `RowSpec<Op>` (e.g., SQL's dialect-keyed `PieceArgs<ArgsOf<Op>> => SqlPiece`, JS's safe expression/runtime-call builder, Z3's pure `Term` combinator).
- Where a built-in needs a reusable fact (like integer-ness or nullability), surface it as a versioned `Pass.Fact` rather than widening the public row context with raw AST internals.

##### [HIGH] 2. A variadic `Table.assemble(...groups)` loses per-operator dependent typing and produces poor TypeScript collision diagnostics

Two concrete TypeScript DX issues arise from `Table.assemble(...groups)`:

1. **Dependent row types:** SQL's table (`sqlOperators.ts:92`) is `{ readonly [Id in Node.CoreOpId]: CheckedLowerer<Id> }`, where each row's parameter type is indexed by `Id` (giving exact arity and checked operand types per operator). A uniform `Table.assemble<K, V>` typed over `Record<K, V>` erases `Id` and degrades SQL to an untyped `ReadonlyArray<Node>` unless the combinator is parameterized by a row-type map `RowMap extends Record<Allowed, unknown>`.
2. **Error localization on overlap:** `kitStaged.ts:18-29` already solves key collisions cleanly with `NoCollisions<Existing, Added>`, which puts the type error *on the colliding key line* in O(n) instantiations because each `.step()` compares two records. A variadic tuple collision check over 6–10 groups is O(n²) in type instantiations and reports tuple-assignability errors on the outer `assemble(...)` call rather than on the duplicate key.

**Recommended design:**
- Use a pipeable builder reusing `Kit.NoCollisions`:
  ```ts
  Table.for<Node.CoreOpId, SqlRowMap>()
    .add(boolRows)
    .add(numRows)
    .add(textRows)
    .seal() // type error lists exact missing CoreOpId keys
  ```
- Each `.add(group)` checks `NoCollisions<Acc, Added>` on the colliding key line and checks each key against `RowMap[K]`.
- `.seal()` enforces `Exclude<Allowed, keyof Acc> extends never` (reporting the exact missing keys) and performs a runtime guard against duplicate keys and reserved prototype keys (`__proto__`, `constructor`, `prototype`), returning a `Readonly<RowMap>` (or `Map`-backed lookup).
- For uniform targets (Z3, JS), provide `Table.uniform<Node.CoreOpId, Lowerer>()` as a thin specialization where `RowMap = Record<Node.CoreOpId, Lowerer>`.

##### [MEDIUM] 3. Opaque refusal closures prevent static support-matrix generation (Row 249 point 4 tension)

Row 248 point 4 says every row translates or refuses by name; Row 249 point 4 says a host's support report (`ReadinessProfile`) is *generated from the target's rows*. Today, SQL (`sqlOperators.ts:416-432`) and Z3 (`prove/lowerTypes.ts:55-57`) write refusals as ordinary functions (`() => unsupported(...)`), which are opaque at runtime — a support-matrix generator cannot tell supported rows from unconditionally refused rows without synthesizing dummy ASTs and executing every row.

**Recommended design:**
- Represent each row as a small tagged value (data that can be read as well as run):
  - `Row.lower(fn)` — translates (may still refuse conditionally on operands/dialect).
  - `Row.refuse(detail, fix?)` — unconditionally refused; statically inspectable.
- Then `Table.supported(table)` and `Table.refused(table)` derive the target's static operator support set directly from the table, keeping `ReadinessProfile` and the lowering table in guaranteed sync.

##### [MEDIUM] 4. `Target.row` omits row identity needed by `Target.identity` (point 5)

In `sqlStoredCompile.ts:88-97, 121-140`, stored SQL requires a separate `loweringIdentities` map because `SqlLowering` functions cannot be hashed. If `Target.row(target, op, spec)` does not carry an optional (or required for cacheable rows) `identity: string` alongside the lowering, `Target.identity` (point 5) will still need a parallel identity side-table for custom operations. Carry `identity` on the row value itself so `Target.identity` reads it directly from the assembled table.

##### [LOW] 5. Preserve declarative compactness for JavaScript's simple runtime-call rows

In `compileNode.ts:43-74`, 28 core operators are declared as data (`{ fn: 'add', arity: 2 }`). When unifying JS's `calls` table and its special-case branches into one complete table, keep a `callRow(fn, arity?)` helper so those 28 rows stay one-liners rather than 28 boilerplate closures.

---

### Point 6: Hosts, the Batch Schema, and `Law.hosted`

Row 248 point 6 (amended by Row 249 point 4) commits to:
- An Effect Schema in `/pass/laws`: a versioned request with `identity`, `program`, and `calls` by id, with values in the artifact's value codec (moving observed-value escapes to `@doeixd/metakit/artifact`).
- A response of one `Value`, `Stepped`, `Refused`, or `Crashed` per id, or `Unloadable` for the whole.
- `Law.hosted` running through a `Host` Effect service, failing on missing, duplicate, or unknown id, with the in-process JS target as its first host.

#### Findings

##### [HIGH] 1. The observed-value encoder (`transitionObservePrepare.ts`) is not yet a valid bidirectional wire `Schema.Codec`

Row 249 rightly caught that `artifactWire.ts` rejects `-0` and `NaN` while `transitionObservePrepare.ts` escapes them. However, inspecting `transitionObservePrepare.ts:42-108` reveals four gaps that will break `BatchRequest` / `BatchResponse` if it is moved as-is:

1. **Lossy `Set` conversion (`line 47-51`):** JS `Set`s are flattened to plain arrays. A host cannot distinguish a `Set` from an `Array` without schema-guided decoding, and `metakit-portable-DESIGN.md:233` explicitly forbids inferring a `Set` from an array.
2. **Live `Option` passthrough (`line 53-57`):** `prepareObserved` leaves Effect `Option` instances as JS objects, relying on `JSON.stringify` to turn them into `{ _id: 'Option', _tag: ... }`. It is not a standalone JSON-value Schema.
3. **`Absent` unhandled (`line 107`):** `Symbol.for('metakit/Absent')` falls through to `return value`, which `JSON.stringify` silently drops on object properties or converts to `null` in arrays.
4. **No decode-time resource limits or malformed-sentinel rejection:** Rule 13 and Row 248 require decoding untrusted host responses with bounds (`maxDepth`, `maxNodes`, `maxStringLength`). Any object carrying a reserved wire `_id` with an invalid payload must fail Schema decode rather than passing through as a user record; decoded `__proto__` keys must use `Object.defineProperty` (matching encode's `setOwn` at `line 24-35`).

**Recommended design:** Build a dedicated `WireValue` `Schema.Codec` in `@doeixd/metakit/artifact` with explicit tagged escapes for `-0`, `NaN`, `±Infinity`, `undefined`, and colliding user records, bounded recursive validation on decode, and explicit profile-governed handling of `Set`/`Option`/`Keyed` (never silent coercion).

##### [HIGH] 2. `BatchRequest` needs a parameterized `program` Schema and discriminated `Call` union; `Law.hosted` cannot simply wrap synchronous `Law.runs`

1. **`program` type:** Different hosts consume different program representations — JS consumes source `string` (or `J.Module` in-process), Reffect consumes a v3 canonical bundle JSON object, and future WASM hosts consume bytes. Hardcoding `program: Schema.String` forces double-encoding of v3 JSON bundles; hardcoding `Schema.Unknown` throws away boundary validation. Expose a Schema constructor `BatchRequestSchema<P>(program: Schema.Schema<P>)` so each host validates its exact program format at the boundary.
2. **Discriminated `Call` union:** Model each call entry as `{ readonly id: string, readonly call: Call }` where `Call` is a `Schema.TaggedUnion`:
   - `Expr`: `{ _tag: 'Expr', env: WireValue }`
   - `Step`: `{ _tag: 'Step', state: WireValue, input: WireValue, supplied?: WireValue }`
   - `Machine`: `{ _tag: 'Machine', state: WireValue, input: WireValue, supplied?: WireValue }`
   This prevents invalid combinations (e.g., `env` alongside `state`) and lets the checker verify exhaustiveness with `Match.valueTags` (per `AGENTS.md` tag-branching rules).
3. **`Host` service & `Law.hosted` composition:** `Law.runs` (`passes/laws.ts:148-163`) is synchronous (`SyncPass`, `Result<Checked, LawFailure>`), whereas a cross-process host is effectful (`Effect.Effect<BatchResponse, HostTransportError>`). Do not force `Law.runs` to become async; instead, factor the pure comparator (`agree`, `disagreement`, `LawFailure`, `Checked`) and have `Law.hosted` run in `Effect` against a `Host` service (`Context.Reference` or `Context.Service`, matching `prove/solve.ts:409`). Keep **transport errors** (process crash, timeout, non-JSON, size limit exceeded) in the Effect error channel, and **protocol answers** (`Loaded` / `Unloadable`) in the Schema-decoded success channel. Also decide whether `LawKind` (`passes/laws.ts:14`) reuses `'runs'` or adds `'hosted'`.

##### [MEDIUM] 3. Enforce `Loaded` vs. `Unloadable` as a strict top-level tagged union

To enforce "reject mixed whole-batch and per-call outcomes" (`metakit-portable-DESIGN.md:237`) at the Schema level, model `BatchResponse` as a two-arm tagged union with excess-property rejection on decode:
- `Loaded`: `{ _tag: 'Loaded', version: 1, answers: ReadonlyArray<{ readonly id: string, readonly answer: Answer }> }`
- `Unloadable`: `{ _tag: 'Unloadable', version: 1, reasons: NonEmptyArray<UnloadableReason> }` (tagging `version-mismatch` | `identity-mismatch` | `runtime-contract-mismatch` | `unsupported-program` | `malformed-request` | `limit-exceeded`).

Putting `version: Schema.Literal(1)` on both `BatchRequest` and `BatchResponse` guarantees version checking during decode.

##### [MEDIUM] 4. `Answer.Refused` must carry structured refusal fields (`stage`, `reason`, `place`, `origin`)

Expression refusals (`Node.Refusal`) carry `{ reason, at, detail }`, whereas transition step refusals (`Transition.Refused`) carry `{ reason, stage, place, origin, detail }` (Row 247 stages + Row 249 `#769` least-failing-place order). A flat `{ reason, location }` refusal answer loses stage-ordering parity between Reffect and the reference. Structure `Answer.Refused` to carry `reason`, `stage` (`Option`), `place` (`ReadonlyArray<string>`), `origin` (`Option`), and diagnostic `detail`, and compare `reason`, `stage`, and `place` strictly while treating `detail` prose as diagnostic.

##### [MEDIUM] 5. Clarify `Answer.Stepped.writes` (`ObservedWrite` vs. path-only)

`loweredBase.ts:107` returns `writes: ReadonlyArray<ReadonlyArray<string>>` (paths only), whereas `Machine.stepObserved` (`transitionObservePrepare.ts`) produces structured `ObservedWrite` records and `metakit-portable-DESIGN.md:225` specifies "ordered observed changes. No write for a no-op." Define `Stepped.writes` explicitly as `ReadonlyArray<ObservedWrite>` (or clearly document if the in-process JS host uses `stepObserved` vs. path-only) so the first host (in-process JS) and Reffect are held to the exact same `Stepped` contract.

##### [LOW] 6. Enforce non-zero `checked` and decline ceilings in `Law.hosted`

`passes/laws.ts:68-99` currently returns `Result.succeed({ checked: 0, declined: N })` if every case is declined. `Law.hosted` should implement Row 249's decline rule from day one: fail if an advertised-supported case returns `Unloadable`, track `expectedDeclined` separately from `checked`, and fail if `checked === 0` (when non-empty cases were supplied) or if declines exceed the configured ceiling.

---

## Part 2: Independent Method Review of W6 Step 1 Benchmark

**Reviewed artifacts:** [`packages/metakit/bench/prepared.ts`](../../../../packages/metakit/bench/prepared.ts) and [`docs/design/metakit/probes/w6-step1-prepared-vs-interpreted.md`](../probes/w6-step1-prepared-vs-interpreted.md).

### What the Benchmark Gets Right

1. **Correctness gate before timing (`prepared.ts:431-451, 635-660`):** Asserts identical answers across all 6 expression modes and 4 transition modes on every input before timing.
2. **Defeating internal `WeakMap` caches (`prepared.ts:135-157`):** Pre-allocates fresh AST instances outside the timed loop so `fingerprints`, `bottomUp.known`, `pins`, and `keys` are cold while AST construction time is excluded.
3. **GC-free gross allocation sampling (`prepared.ts:40-44, 163-196`):** Uses `PerformanceObserver({ entryTypes: ['gc'] })` with automatic batch halving so every reported allocation reading is verified 100% GC-free.
4. **Isolation of Row 247 O(n) boundary (`transition-keyed-10` vs. `transition-keyed-1k`):** Cleanly separates fixed per-step dispatch cost (~300–520 µs) from the 1,000-row state-copy/check cost (~24–30 ms).
5. **Transparent multi-process reporting:** Runs 3 independent Node processes, reports medians alongside full `[r1, r2, r3]` spreads, and explicitly notes laptop thermal/boost variance (Run 2 ~15–35% faster).

### Methodological Findings

#### [HIGH] 1. No GC settle between warm timing modes and fixed sequential execution order cause GC-spillover and thermal-drift bias

In `prepared.ts:535-576` (`benchExpr`) and `prepared.ts:705-732` (`benchKeyedTransition`), all 6 (or 4) warm modes execute back-to-back in a fixed order with **no `await settleGc()` between modes**.

- `warmEval` and `warmEvalEffect` allocate heavily (Effect fibers/structures on every call), leaving young/old-generation garbage that can trigger GC pauses during `warmPreparedSync` or `warmPreparedEffect`.
- Evidence in the reported data: on `fold-1k` and `fold-100k`, `prepare.evaluateSync` is reported as **2–4% slower** than `Expr.eval` (`25.12 ms` vs. `24.52 ms`; `2,493 ms` vs. `2,396 ms`), even though `interpreterPrepare.ts:138-141` delegates `Rows` directly to `evalNode(rows, env, foreign)` with only one ~2 ns wrapper call. That 2–4% drag is GC spillover or thermal throttling from running sequentially after `warmEval` + `warmEvalEffect`.
- **Fix for future runs:** Call `await settleGc()` before each mode's `timeWarm`, and interleave rounds across modes (round-robin per round) so thermal/boost shifts distribute evenly across all modes.

#### [HIGH] 2. Insufficient JIT warm-up on `fold-1k` (5 calls) and `transition-keyed-1k` (3 calls), especially for dynamically imported `Compile.source` modules

In `prepared.ts:839-858, 877`:
- `fold-1k`: `warmup = 5`, `perRound = 5`, `rounds = 9`.
- `fold-100k`: `warmup = 1`, `perRound = 1`, `rounds = 5`.
- `transition-keyed-1k`: `warmup = 3`, `perRound = 3`, `rounds = 9`.

Each benchmark imports a fresh `.mjs` module (`mod-1.mjs`, `mod-2.mjs`, ...). While `fold-100k` runs 100,000 inner-loop iterations per call (triggering V8 OSR within call 1), `fold-1k` runs only 5,000 total loop iterations during warm-up, and `transition-keyed-1k` executes the emitted module's top-level function only **3 times** during warm-up (its lookup is O(1) pinned, so there is no hot inner loop in the emitted wrapper itself — only in `Lowered.copied`/`written`).

- Evidence in the reported data: emitted JS on `fold-1k` takes `151.1 µs` (`151 ns/row`), whereas `fold-100k` takes `9.20 ms` (`92 ns/row`) — a **1.64× per-row gap** consistent with incomplete tier-up on `fold-1k` plus fixed call overhead.
- **Fix for future runs:** Warm `fold-1k` for at least 50–100 calls (only ~10 ms for emitted JS) and warm `transition-keyed-1k` (or share the emitted module's warm-up with `transition-keyed-10` since both run the same compiled transition!) for at least 20–50 calls before timing.

#### [MEDIUM] 3. Runtime-emission break-even omits `import()` / V8 parse+compile cost

In `prepared.ts:510-516, 613-617`, `coldCompileSourceNs` times only `Compile.source(Compile.expr(e))` (string generation), excluding the cost of loading/parsing/compiling the emitted JS module (`import()` or `new Function`). The report's Break-Even table labels this column *"Emitted JS vs ref (if compiled+printed at runtime)"* (`16`, `16`, `67` calls), which materially understates true runtime-emission break-even. (The separate *"Emitted JS (build-time `loadables()`)"* column of `1` call is unaffected and accurate.)

#### [MEDIUM] 4. `measureRetainedBytes` includes WeakMap cache entries attached to live `defs`

In `prepared.ts:202-220`, `defs` are constructed cold before `baseHeap` is sampled, then `prepare(defs[i])` populates both `plans[i]` and module-level `WeakMap` caches keyed by `defs[i]` (`fingerprints`, `bottomUp.known`, `pins`, `keys`). Because `defs` remains live until after `afterHeap` is sampled, the reported "Retained / value" (2.6–7.1 KiB for `prepare`, 30.4 KiB for `Compile.transition`) measures **plan + AST WeakMap cache entries**, not the `PreparedPlan` object in isolation. This is realistic when callers retain definitions, and the numbers remain modest, but the report should state what is included.

Similarly, the report's attribution of `75–81%` of cold `prepare` time to `Artifact.fingerprint (SHA-256)` (`w6-step1-prepared-vs-interpreted.md:98`) is derived by subtracting `warm-AST` from `cold` — that percentage covers the entire `Artifact.fingerprint` pipeline (canonical node-table encoding, Schema interface projection, and SHA-256 hashing), not SHA-256 alone.

#### [MEDIUM] 5. Workload representativeness gaps relative to the candidate default sites

All five expression workloads are success-only, non-null, core-op-only, shallow-path (1 segment), and small (≤ ~20 AST nodes):
1. **Path depth:** `compilePath` (`interpreterPrepare.ts:47-63`) specializes 0, 1, and 2 segments and falls back to `readSegments` for 3+. Every benchmarked expression uses 1-segment paths (`$.active`, `$.qty`, `$.tier`, `$.lines`), exercising only the fastest branch.
2. **Missing candidate-site shapes:** Recommendation #3 nominates `Policy` rules (`Interpreter.allow`), `Schema` refinements (`Expr.refine`), and `Machine` guards, yet none of these — nor any expression calling a **foreign operation** (where `applyForeign` overhead is shared by both interpreted and prepared paths, reducing relative speedup) or **refusal/null** paths — is benchmarked.
3. **No large AST (50–200 nodes):** Cold `prepare` already reached `1.89 ms` / `831 KiB` on the 6-arm `match-6`. Measuring a larger realistic policy/form rule would quantify the upper bound of cold cost (which would likely strengthen, not weaken, the case against eager `prepare`).

#### [LOW] 6. Minor harness notes (`absorb` DCE guard and 3-run laptop variance)

- `absorb` (`prepared.ts:98-102`) adds `1` for any non-null object without inspecting `result.value` or `result.state.revision` on `{ ok: true, ... }` outcomes. V8 cannot eliminate the calls because the closures are opaque, but absorbing the inner scalar value is a tighter guard.
- 3 runs on a laptop with 15–35% boost variance would be insufficient to distinguish a ~10–20% effect, though it is plenty for the 5×–261× separations measured here.

### Verdict: Is the Recommendation Justified?

**Yes.** None of the methodological issues above can reverse any of the report's three recommendations:

1. **Keep `Expr.eval` / `Interpreter.evalExpr` interpreted by default:** Cold `Interpreter.prepare` costs ~0.7–1.9 ms and 300–830 KiB (and scales up with AST size), vs. ~27–48 µs per interpreted call — a 15–70× penalty on one-shot calls with a 23–81 call break-even on scalar/`Match` terms.
2. **Never use in-process `Compile.expr` / `Compile.transition` for runtime speed:** `executeModule` (`compileJs.ts`) is an AST walker over `J.Js` that is 6–12× slower than `evalNode` and retains 30.4 KiB per transition. Build-time `Compile.source` (`loadables()`) is the right compiled path.
3. **Gate any future default adoption on long-lived sites (`Policy`, `Expr.refine`, `Machine` guards) behind Prerequisites 1 & 2:** Both bottlenecks — (1) eager `Artifact.fingerprint` + `evidenceKey` computation inside `prepare` (`interpreterPrepare.ts:211-235`), and (2) `Rows` falling back to `evalNode` (`interpreterPrepare.ts:138-141`) — are directly confirmed in source and explain the measured numbers cleanly.

**Condition before any future default change:** Once Prerequisites 1 & 2 are built, re-run `bench/prepared.ts` with (a) `settleGc()` between modes and interleaved rounds, (b) ≥50 warm-up calls on `fold-1k` and `transition-keyed-1k`, and (c) added workloads for 3+ segment paths, foreign ops, `Policy`/`Expr.refine`, and a ~50–100 node AST, to confirm single-digit break-even for hash-free compilation and call-1 break-even for compiled `Rows`.
