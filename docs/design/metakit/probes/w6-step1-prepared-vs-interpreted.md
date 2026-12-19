# W6 Step 1: Prepared Against Interpreted (`#645` Open Box)

*Date:* 2026-12-14  
*Status:* **For review** — W6 requires an independent review of this benchmark's method before any default changes. No defaults were changed.  
*Benchmark:* [`packages/metakit/bench/prepared.ts`](../../../../packages/metakit/bench/prepared.ts)

## Problem

MetaKit currently executes definitions through three distinct paths:

1. **Reference interpretation** (`Expr.eval` / `Interpreter.evalExpr`, `Transition.step` / `Interpreter.step`): walks the `Node` tree via `evalNode` (`Node.$match`) on every call.
2. **CSP-safe prepared execution** (`Interpreter.prepare` in `@doeixd/metakit/interpreter`): hashes the expression (`Artifact.fingerprint`), derives an `EvidenceKey`, and builds a closure tree (`compileNode`) exposing `evaluateSync` and `evaluate`. Expressions only; no transition API exists, and `Rows` folds fall back to `strategy: 'hybrid'` (delegating directly to `evalNode`).
3. **JavaScript lowering** (`@doeixd/metakit/compile`): runs `Front.standard` -> `annotate` -> `lower` into a `J.Module` AST. Calling `Compile.expr` / `Compile.transition` executes that `J.Module` in-process via a JS-AST walker (`executeModule` / `evalJs` in `compileJs.ts`), whereas `Compile.source` (used by `@doeixd/metakit/vite` `loadables()`) prints a plain ES module importing `@doeixd/metakit/lowered` that V8 JIT-compiles directly.

Before making `prepare` a default anywhere (`#645`), we need measured answers to four questions across representative terms:

1. What does cold preparation cost in time and allocated heap?
2. How much faster (or slower) is warm evaluation per call?
3. After how many calls does preparation break even?
4. How much heap does a prepared value retain?

## Method

### Runner choice

We wrote a plain TypeScript script ([`packages/metakit/bench/prepared.ts`](../../../../packages/metakit/bench/prepared.ts)) run with Node's `--expose-gc` rather than Vitest's `bench`:

```bash
cd packages/metakit
node --expose-gc --conditions=foldkit-plus:source --import tsx bench/prepared.ts --json
```

Reasons:
- **Heap measurement requires `--expose-gc`.** Measuring gross allocation during cold preparation and live retained heap after GC requires deterministic `globalThis.gc()` plus `process.memoryUsage().heapUsed`, which Vitest's `bench` (tinybench) does not expose.
- **Cold preparation must defeat internal `WeakMap` caches.** MetaKit caches hashes and analyses by node identity (`artifactCanonical.ts:fingerprints`, `passes/bottomUp.ts:known`, `keyedPin.ts:pins`, `nodeKey.ts:keys`). A plain script lets us pre-allocate batches of *fresh* AST instances outside the timed loop so neither AST construction nor `WeakMap` hits pollute cold preparation timing.
- **Source resolution.** `--conditions=foldkit-plus:source` resolves `@doeixd/metakit` through `packages/metakit/package.json` directly to `src/`, matching `vitest.shared.ts`.
- **CI hygiene.** Naming the script `prepared.ts` (matching `change-plans.ts` and `change-plans-21.ts`) avoids breaking `pnpm bench` (`vitest bench --run`), which globs `**/*.bench.ts`.

### Environment and runs

- **Host:** Node `v26.5.0` (`win32/x64`), AMD Ryzen 7 6800U (16 logical cores), 27.8 GiB RAM.
- **Isolation:** 3 independent Node processes executed sequentially inside `metakit-heavy.lock`. Every headline number in the tables below is the **median of the 3 runs**, with the full `[run1, run2, run3]` spread reported to expose machine noise.
- **Correctness gate:** Before timing each term, the script asserts identical outputs across `Expr.eval`, `Interpreter.evalExpr`, `plan.evaluateSync`, `plan.evaluate`, `Compile.expr`, and imported `Compile.source` (and across `Transition.step`, `Interpreter.step`, `Compile.transition`, and imported `Compile.source` for transitions).
- **DCE guard:** Every evaluated result feeds an integer accumulator (`sink`) printed at the end.

### Workloads

| Term | Shape | Input cycling |
| --- | --- | --- |
| `bool-rule` | `active && (role === 'admin' \|\| balance - reserved >= 100)` over a 4-field `Account` struct | 4 envs (short-circuit, admin, balance pass, fail) |
| `num-record` | `(qty * unitPrice - discount) + (shipping + qty * taxBps)` over a 5-field `Order` struct | 4 envs |
| `match-6` | 6-arm exhaustive `Expr.match` over `tier` (`free`..`enterprise`), computing `base + seats * rate` | 6 envs (uniform across all 6 arms; avoids best/worst-case linear-scan bias) |
| `fold-1k` | `Arr.count($.lines, row => Ord.gt(Num.mul(row.qty, row.price), 500))` over 1,000 plain rows | 1 list of 1,000 rows |
| `fold-100k` | Same `Arr.count` predicate fold over 100,000 plain rows | 1 list of 100,000 rows |
| `transition-keyed-10` | `Transition.make` on a 10-row `Arr.keyed` list: pinned guard (`if pin then qty + delta >= 0 else false`, per `keyedPin.ts`), `Transition.patch` on matched row + `Transition.set` on `revision` | 8 distinct keys |
| `transition-keyed-1k` | Same keyed-list transition on 1,000 rows | 8 distinct keys |

*(Note: `transition-keyed-10` was included beside `transition-keyed-1k` to separate fixed per-step dispatch cost from the O(n) state-isolation boundary introduced by Row 247.)*

### Timing, warm-up, and GC protocol

- **Warm evaluation:** High-resolution `process.hrtime.bigint()`.
  - `bool-rule`, `num-record`, `match-6`: 3,000 warm-up calls, 15 rounds × 3,000 calls per round.
  - `fold-1k`: 5 warm-up calls, 9 rounds × 5 calls per round.
  - `fold-100k`: 1 warm-up call, 5 rounds × 1 call (3 rounds for in-process `Compile.expr`, which takes ~14.9 s/call).
  - `transition-keyed-10`: 200 warm-up calls, 15 rounds × 200 calls.
  - `transition-keyed-1k`: 3 warm-up calls, 9 rounds × 3 calls.
  - Emitted JS (`Compile.source`) was written to a temp `.mjs` file (rewriting `@doeixd/metakit/lowered` to `src/lowered.ts` URL) and dynamically imported once before timing.
- **Cold preparation time:** After warming the compiler/preparer functions on 15–20 throwaway fresh definitions (so JIT of `prepare`/`compile` itself is excluded), each of 11 rounds pre-builds a batch of 15–20 *fresh* definitions, forces `gc(); gc();` (+ 20 ms settle), and times only the prepare/compile loop over the pre-built batch. Schema objects are shared across fresh definitions (as in real applications), so Schema-level WeakMaps (`schemaInterface.ts`, `checkOf.ts`) are warm while per-expression/transition AST WeakMaps (`fingerprints`, `bottomUp.known`, `pins`, `keys`) are cold. As a diagnostic, we also timed `Interpreter.prepare` on the *same* `Expr` reference (`warm-AST`, where `fingerprints` hits).
- **Cold gross allocated bytes:** Pre-build 15–25 fresh definitions, force `gc(); gc();` (+ 20 ms), record `heapUsed` before and after preparing the batch while observing `PerformanceObserver({ entryTypes: ['gc'] })`. If any GC event fires inside the window, halve the batch and retry. **Every single allocation reading across all 3 runs was 100% GC-free.**
- **Retained memory:** Pre-build `M` fresh definitions (250 for expressions, 200 for transitions) into a live array `defs`, force `gc(); gc();` (+ 20 ms), record baseline `heapUsed`, prepare all `M` items into `plans`, force `gc(); gc();` (+ 20 ms) while keeping both `defs` and `plans` reachable, and divide `delta / M`.
- **Break-even:** $\lceil C_{\text{cold}} / (T_{\text{interp}} - T_{\text{fast}}) \rceil$ when $T_{\text{fast}} < T_{\text{interp}}$, else `never`.

### Machine noise caveat

Run 2 ran ~15–35% faster on several CPU-bound loops than Runs 1 and 3 (typical laptop thermal/boost variance on Windows, e.g., `transition-keyed-1k` `Transition.step`: `[30.56 ms, 19.87 ms, 33.07 ms]`). Relative ratios within every run and all memory measurements (identical to ±0.1 KiB across all 3 runs) are highly stable.

---

## Results (3-Run Medians)

### 1. Cold Preparation Cost and Retained Memory

| Term | Path | Strategy | Cold time (median `[r1, r2, r3]`) | Warm-AST time (`fingerprints` hit) | Cold gross alloc (GC-free) | Retained / value |
| --- | --- | --- | --- | --- | --- | --- |
| `bool-rule` | `Interpreter.prepare` | `compiled` | **712.0 µs** `[759.6, 689.1, 712.0]` | 159.8 µs | 435.8 KiB | 4.5 KiB |
| `bool-rule` | `Compile.expr` (`+source`) | lowered AST | **234.2 µs** (481.4 µs) | — | 184.8 KiB | 4.6 KiB |
| `num-record` | `Interpreter.prepare` | `compiled` | **870.4 µs** `[883.4, 870.4, 586.6]` | 204.8 µs | 408.6 KiB | 3.9 KiB |
| `num-record` | `Compile.expr` (`+source`) | lowered AST | **249.3 µs** (724.8 µs) | — | 210.8 KiB | 4.7 KiB |
| `match-6` | `Interpreter.prepare` | `compiled` | **1.89 ms** `[1.89, 1.89, 1.63]` | 466.3 µs | 830.6 KiB | 7.1 KiB |
| `match-6` | `Compile.expr` (`+source`) | lowered AST | **492.0 µs** (1.68 ms) | — | 377.0 KiB | 9.4 KiB |
| `fold-1k` / `100k` | `Interpreter.prepare` | `hybrid` | **709.3 µs** `[792.5, 709.3, 638.2]` | 132.2 µs | 309.2 KiB | 2.6 KiB |
| `fold-1k` / `100k` | `Compile.expr` (`+source`) | lowered AST | **217.3 µs** (549.2 µs) | — | 137.3 KiB | 4.3 KiB |
| `transition-keyed` | `Interpreter.prepare` | *N/A* | *not supported* | — | — | — |
| `transition-keyed` | `Compile.transition` (`+source`) | lowered AST | **952.1 µs** (5.14 ms) `[952.1, 695.5, 1005.7]` | — | 604.2 KiB | 30.4 KiB |

**Cold-cost observations:**
- **75–81% of `Interpreter.prepare`'s cold time is `Artifact.fingerprint` (SHA-256).** When the node is already in `artifactCanonical.ts`'s `fingerprints` WeakMap (`warm-AST`), `prepare` drops from 712 µs -> 160 µs (`bool-rule`), 870 µs -> 205 µs (`num-record`), and 1.89 ms -> 466 µs (`match-6`). The remaining 130–466 µs still runs `readiness`, `foreignRun`, SHA-256 `Artifact.evidenceKey`, and `compileNode`.
- **Retained memory is modest for expressions (2.6–9.4 KiB)**, roughly 4–7 KiB for `Interpreter.prepare` plans and 4–9 KiB for `Compile.expr`.
- **`Compile.transition` retains 30.4 KiB per compiled transition** because `withProgram` (`compileStep.ts:118`) attaches the entire `J.Module` AST via `[ProgramId]` so `Compile.source` can print it later. Build-time emitted JS (`loadables()`) does not retain this AST.

### 2. Warm Evaluation Per Call (3-Run Medians)

#### Expressions

| Term | `Expr.eval` (ref sync) | `Interpreter.evalExpr` (ref Effect) | `prepare.evaluateSync` | `prepare.evaluate` (Effect) | `Compile.expr` (in-proc `evalJs`) | `Compile.source` (emitted JS) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `bool-rule` | 34.7 µs | 39.7 µs | **6.80 µs** (5.1×) | **10.4 µs** (3.8×) | 329.2 µs (0.11×) | **4.23 µs** (8.2×) |
| `num-record` | 48.3 µs | 51.2 µs | **9.18 µs** (5.3×) | **10.4 µs** (4.9×) | 409.3 µs (0.12×) | **0.33 µs** (148×) |
| `match-6` | 27.2 µs | 27.9 µs | **3.76 µs** (7.2×) | **4.10 µs** (6.8×) | 336.5 µs (0.08×) | **1.72 µs** (15.8×) |
| `fold-1k` | 24.52 ms | 23.26 ms | 25.12 ms (0.98×) | 23.46 ms (0.99×) | 145.96 ms (0.17×) | **151.1 µs** (162×) |
| `fold-100k` | 2,396 ms | 2,346 ms | 2,493 ms (0.96×) | 2,413 ms (0.97×) | 14,903 ms (0.16×) | **9.20 ms** (261×) |

*(Speedups in parentheses are relative to `Expr.eval`, except `prepare.evaluate` which is relative to `Interpreter.evalExpr`.)*

3-run spreads for headline expression numbers:
- `bool-rule`: `Expr.eval` `[37.4, 34.7, 33.5] µs`, `prepare.evaluateSync` `[6.80, 9.21, 6.13] µs`, emitted `[4.23, 4.62, 2.38] µs`.
- `num-record`: `Expr.eval` `[49.7, 48.3, 32.7] µs`, `prepare.evaluateSync` `[9.99, 9.18, 6.29] µs`, emitted `[0.33, 0.42, 0.24] µs`.
- `match-6`: `Expr.eval` `[21.2, 27.2, 29.2] µs`, `prepare.evaluateSync` `[3.12, 3.76, 4.04] µs`, emitted `[1.72, 2.30, 1.34] µs`.
- `fold-1k`: `Expr.eval` `[24.52, 25.03, 23.49] ms`, `prepare.evaluateSync` `[21.90, 25.12, 26.86] ms`, emitted `[105.7, 159.0, 151.1] µs`.
- `fold-100k`: `Expr.eval` `[2,396, 2,419, 2,375] ms`, `prepare.evaluateSync` `[2,551, 2,423, 2,493] ms`, emitted `[9.20, 6.75, 10.75] ms`.

#### Keyed-List Transitions

| Term | `Transition.step` (ref) | `Interpreter.step` (Effect) | `Interpreter.prepare` | `Compile.transition` (in-proc) | `Compile.source` (emitted JS) |
| --- | ---: | ---: | :---: | ---: | ---: |
| `transition-keyed-10` | 520.7 µs `[529.7, 341.8, 520.7]` | 538.9 µs | *N/A* | 3.21 ms (0.16×) | **304.6 µs** (1.71×) |
| `transition-keyed-1k` | 30.56 ms `[30.56, 19.87, 33.07]` | 29.13 ms | *N/A* | 28.95 ms (1.06×) | **24.89 ms** (1.23×) |

### 3. Break-Even Call Counts

| Term | `prepare.evalSync` vs `Expr.eval` (cold) | `prepare.evalSync` vs `Expr.eval` (warm-AST) | `prepare.evaluate` vs `Interpreter.evalExpr` | `Compile.*` in-proc vs ref | Emitted JS vs ref (if compiled+printed at runtime) | Emitted JS (build-time `loadables()`) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `bool-rule` | **26** | 6 | 25 | never | 16 | 1 |
| `num-record` | **23** | 6 | 22 | never | 16 | 1 |
| `match-6` | **81** | 20 | 80 | never | 67 | 1 |
| `fold-1k` | **never** | never | never | never | 1 | 1 |
| `fold-100k` | **never** | never | never | never | 1 | 1 |
| `transition-keyed-10` | *N/A* | *N/A* | *N/A* | never | 24 | 1 |
| `transition-keyed-1k` | *N/A* | *N/A* | *N/A* | 1 *(see note)* | 1 | 1 |

---

## Diagnosis (Verified Against Source)

1. **Why `Interpreter.prepare` speeds up scalar/control-flow expressions 5–7×:** `compileNode` (`packages/metakit/src/interpreterPrepare.ts:65-145`) eliminates `Node.$match` dispatch per node, specializes 0/1/2-segment paths (`compilePath`), pre-resolves literals, and replaces `matchArm`'s per-call linear case scan + `Node.wellFormed` with a pre-built `Map<string, CompiledFn>`.
2. **Why `Interpreter.prepare` yields 0% speedup on `Rows` folds (break-even `never`):** `interpreterPrepare.ts:138-141` sets `hybrid = true` and delegates the entire `Rows` node straight back to `evalNode(rows, env, foreign)`. Neither the row predicate nor the value expression is compiled. On 100,000 rows, per-row `evalNode` takes 2.40 s while emitted plain JS takes 9.20 ms (**261× faster**).
3. **Why in-process `Compile.expr` / `Compile.transition` is 6–12× slower than the reference interpreter:** `executeModule` (`packages/metakit/src/compileJs.ts:213-360`) is a tree-walking interpreter over `J.Js` (`evalJs`, `execBlock`, `childFrame`) using `Match.valueTags` on every expression and statement — a heavier AST walk than `evalNode` itself. In-process `Compile.*` exists for CSP-safe testing/parity and `Compile.source` emission, not runtime throughput.
4. **Why `transition-keyed-1k` spends ~25–31 ms across all three paths despite O(1) pinned lookup:** Both guard and patch hit the pinned keyed-table lookup (`keyedPin.ts:54`), so the step logic itself takes ~300–520 µs (seen in `transition-keyed-10`). At 1,000 rows, Row 247's whole-state isolation copy and write check (`copied` + `written` in the lowered step, and the equivalent `State` stage + whole check in `Transition.step`) account for ~24–30 ms (~85–95% of step latency). The small 1.06× edge of in-process `Compile.transition` over `Transition.step` at 1,000 rows is only because native JS `Lowered.copied`/`written` runs slightly faster than `Transition.step`'s Effect Schema check, masking the 6× slower step-logic interpreter.

---

## Recommendation (For Review)

**Do not make `Interpreter.prepare` the default for one-shot evaluation (`Expr.eval`, `Interpreter.evalExpr`) or make in-process `Compile.*` a runtime default.**

1. **Keep `Expr.eval` / `Interpreter.evalExpr` interpreted by default.**
   - Cold `Interpreter.prepare` costs **0.71–1.89 ms** and **309–831 KiB** of gross allocation per expression, breaking even only after **23–81 calls** on scalar/`Match` terms and **never** on `Rows` folds.
   - Making `prepare` eager on every one-shot evaluation (e.g., ad-hoc checks, freshly residualized expressions) would regress latency by 15–70× and add heavy allocation churn.

2. **Never use in-process `Compile.expr` / `Compile.transition` as a runtime speed optimization.**
   - It is 6–12× slower than the reference interpreter on expressions and small transitions and retains 30.4 KiB per transition. Only **build-time emitted JS** (`Compile.source` via `@doeixd/metakit/vite` `loadables()`) realizes the 8–261× speedup with zero runtime cold cost.

3. **Where prepared execution *is* worth adopting (flagged for review, pending two targeted improvements):**
   - **Candidate default sites (long-lived definitions evaluated many times):** `Policy` rules (`Interpreter.allow`), `Schema` refinements (`Expr.refine`), and `Machine`/`Transition` guards & derived expressions that are defined once and evaluated dozens to millions of times.
   - **Prerequisite 1 — separate closure compilation from SHA-256 evidence hashing (or lazy threshold caching):** 75–81% of cold `prepare` cost is `Artifact.fingerprint` + `Artifact.evidenceKey`. An internal `WeakMap<Node, CompiledFn>` cache (keyed by foreign-table identity, without computing SHA-256 hashes unless the caller asks for an `EvidenceKey`) — optionally triggered lazily after a small hit threshold (e.g., 4–8 evaluations) — would drop break-even to single-digit calls while paying zero cold cost on one-shot terms and keeping retained memory at ~1–3 KiB per hot expression.
   - **Prerequisite 2 — compile `Rows` bodies inside `interpreterPrepare.ts`:** Passing compiled row-predicate/value closures into `rows.fold.evaluate` instead of delegating `Rows` to `evalNode` would eliminate the 100k-row `hybrid` cliff and make prepared folds break even on call 1 for large lists (even without build-time JS emission).
   - **Transitions:** `Interpreter.prepare` has no transition path today, and on large keyed-list transitions (1,000+ rows) the Row 247 whole-state `copied`/`written` boundary dominates (~25 ms of ~31 ms). Expression/guard preparation will barely move large-list transition latency until state-boundary checking scales with changed rows rather than total rows; for small transitions and large folds, build-time `Compile.source` (`loadables()`) is already the right path.
