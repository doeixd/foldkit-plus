# Reader Review: `Prove.invariant` (`@doeixd/metakit/prove`)

- **Date:** 2026-12-14
- **HEAD commit:** `9bdcf6bf7`
- **Reader reviewed:** `Prove.invariant` (`@doeixd/metakit/prove`)
- **Reviewer:** Gemini 4 Neon
- **Scope:** Soundness of `Prove.invariant` (front pass, Tier 3 `AbstractCheck.checkInvariant`, and Tier 4 Z3 lowering/solving/witness replay in `packages/metakit/src/prove.ts` and `packages/metakit/src/prove/*.ts`) against the reference evaluator (`packages/metakit/src/ops/eval.ts`, `packages/metakit/docs/semantics.md`).

## Summary Verdict

**UNSOUND — 5 High findings (all false `True` verdicts in the Tier 4 Z3 lowering).**

| Severity | Count |
|---|---:|
| **High** | **5** |
| **Medium** | **0** |
| **Low** | **0** |
| **Total cases executed** | **2,474** (91 targeted/verification cases + 2,383 seeded generated cases; 6,000+ concrete state evaluations on `True` verdicts) |

No false `False` witnesses were found (every `False` verdict is gated by `valid(slices, env) && given.every(rule => holdsOf(rule, env)) && reproduces(env)` in `packages/metakit/src/prove/solve.ts:472`), and no Tier 3 (`AbstractCheck.checkInvariant`) soundness bugs were found across all targeted and 2,000 generated cases. All 5 Highs are false `True` (`Unsat`) verdicts in the Z3 lowering.

---

## Detailed Findings

### H1 — Non-integer numeric literals lower to Z3 exact `Real` instead of IEEE-754 `Float64`, proving floating-point non-identities `True`

- **Location:** `packages/metakit/src/prove/lowerTerms.ts:43-48` (`literal`), `packages/metakit/src/prove/lowerTerms.ts:166-199` (`arithmetic`), `packages/metakit/src/prove/lowerTerms.ts:154-162` (`compare`), `packages/metakit/src/prove/lowerContext.ts:58-62` (`aligned`)
- **Root cause:** `literal()` lowers non-integer finite numbers (e.g. `0.1`, `0.2`, `0.3`) to Z3's exact rational sort `z3.Real.val(value)` rather than `z3.Float.val(value, f64)`. When combined with a `Schema.Int` path (lowered to Z3 `Int`), `isFpPair(a, b)` is `false` (neither operand is a `ZFP`), so `arithmetic` and `compare` align the operands with `z3.ToReal` and evaluate them in **exact rational arithmetic** instead of IEEE-754 binary64 floating-point arithmetic.
- **Repro:**
  ```ts
  const S = Schema.Struct({
    a: Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 100 }))),
  })
  const s = Path.from(S)

  // H1a
  const goalA = Eq.is(Num.add(Num.add(s.a, 0.1), 0.2), Num.add(s.a, 0.3))
  // H1b
  const goalB = Eq.is(Num.mul(Num.mul(s.a, 0.1), 10), s.a)
  // H1c
  const goalC = Ord.lte(Num.add(Num.add(s.a, 0.1), 0.2), Num.add(s.a, 0.3))
  ```
- **Reference outcome vs reader outcome:**
  - `goalA` on admitted state `{ a: 0 }`: `Expr.evalResult` returns **`false`** (`0.30000000000000004 !== 0.3`). `Prove.invariant` returns **`True`** (`z3`).
  - `goalB` on admitted state `{ a: 3 }`: `Expr.evalResult` returns **`false`** (`3.0000000000000004 !== 3`). `Prove.invariant` returns **`True`** (`z3`).
  - `goalC` on admitted state `{ a: 0 }`: `Expr.evalResult` returns **`false`** (`0.30000000000000004 <= 0.3` is false). `Prove.invariant` returns **`True`** (`z3`).

---

### H2 — Text-code / integer collision via `mergeKind('num', 'text') => 'other'` and `sameValue` treating `'other'` as `'num'`

- **Location:** `packages/metakit/src/prove/lowerTerms.ts:53-57` (`mergeKind`), `packages/metakit/src/prove/lowerTerms.ts:85-97` (`branches`, `choose`), `packages/metakit/src/prove/lowerTerms.ts:106-127` (`sameValue`), `packages/metakit/src/prove/lowerOpsCore.ts:47-52` (`null.coalesce`), `packages/metakit/src/prove/lowerContext.ts:30-41` (`codeOf`)
- **Root cause:** Strings are interned to integer codes `1, 2, ...` via `codeOf` (Z3 `Int` sort), sharing the same Z3 sort as `Schema.Int`. When `If`, `Match`, or `null.coalesce` combines a `'num'` branch and a `'text'` branch, `branches()` merges their `ZArith` values into a single `z3.If` of sort `Int`, and `mergeKind('num', 'text')` assigns `kind: 'other'`. Then `sameValue()` maps `'other'` to `'num'` (`const sorted = (kind: Kind) => (kind === 'other' ? 'num' : kind)`), permitting equality comparisons between the mixed `If`/`null.coalesce` term and an integer. Because the first interned string receives code `1`, Z3 equates `"hello"` with `1`.
- **Repro:**
  ```ts
  // H2a (If)
  const S1 = Schema.Struct({ flag: Schema.Boolean })
  const s1 = Path.from(S1)
  const goal1 = Eq.is(
    Expr.when(s1.flag, { then: Expr.lit(1) as any, else: Expr.lit('hello') as any }),
    1,
  )

  // H2b (null.coalesce / Opt.getOrElse)
  const S2 = Schema.Struct({ optNum: Schema.NullOr(Schema.Literal(1)) })
  const s2 = Path.from(S2)
  const goal2 = Eq.is(Opt.getOrElse(s2.optNum as any, Expr.lit('hello') as any), 1)
  ```
- **Reference outcome vs reader outcome:**
  - `goal1` on admitted state `{ flag: false }`: `Expr.evalResult` returns **`false`** (`"hello" !== 1`). `Prove.invariant` returns **`True`** (`z3`).
  - `goal2` on admitted state `{ optNum: null }`: `Expr.evalResult` returns **`false`** (`"hello" !== 1`). `Prove.invariant` returns **`True`** (`z3`).

---

### H3 — `elementAt` drops the `index` expression (and any refusal in it) on an empty fixed tuple `Schema.Tuple([])`

- **Location:** `packages/metakit/src/prove/lowerLists.ts:185-203` (`elementAt`)
- **Root cause:** For a fixed tuple of length `0` (`Schema.Tuple([])`) with a non-literal integer index expression, `Array.from({ length: 0 }, (_, at) => at).reduceRight(..., Node.Lit({ value: null }))` returns `Node.Lit({ value: null })` directly without lowering `index`. Any refusal produced by evaluating `index` (such as `unsafe-integer` overflow in `a + 1`) is silently discarded.
- **Repro:**
  ```ts
  const S = Schema.Struct({ t: Schema.Tuple([]), a: Schema.Int })
  const s = Path.from(S)
  const goal = Opt.isNone(Arr.at(s.t, Num.add(s.a, 1)))
  ```
- **Reference outcome vs reader outcome:**
  - On admitted state `{ t: [], a: 9007199254740991 }`: `Expr.evalResult` returns **`Refusal(unsafe-integer at num.add)`** (so the invariant does not hold). `Prove.invariant` returns **`True`** (`z3`).
  - Also independently surfaced by the tautology fuzzer (`probe5`) on `((arr.at(tupEmpty, (i + 1)) * 1) == arr.at(tupEmpty, (i + 1)))` and `(!null.isNull(arr.at(tupEmpty, (i + 1))) || null.isNull(arr.at(tupEmpty, (i + 1))))`.

---

### H4 — `isPositionWrite` for `arr.with` skips lowering the base tuple, missing `NaN` in untouched tuple slots

- **Location:** `packages/metakit/src/prove/lowerNode.ts:87-89`, `packages/metakit/src/prove/lowerLists.ts:124-157` (`writtenAt`)
- **Root cause:** When `arr.with(list, at, value)` satisfies `isPositionWrite`, `lowerNode` returns `present(z3.Real.const('list:...'), 'other')` immediately without lowering `list` (or recording `list` in `nanReads`). If `list` is a fixed tuple containing a `Schema.Number` slot at another index (which may hold `NaN`), `nanReads` remains empty. Comparing the `arr.with` expression to itself with `Eq.is` compares the same Z3 `Real` constant with itself and returns `Unsat` (`True`).
- **Repro:**
  ```ts
  const S = Schema.Struct({ t: Schema.Tuple([Schema.Int, Schema.Number]) })
  const s = Path.from(S)
  const goal = Eq.is(Arr.with(s.t, 0, 1), Arr.with(s.t, 0, 1))
  ```
- **Reference outcome vs reader outcome:**
  - On admitted state `{ t: [0, Number.NaN] }`: `Arr.with([0, NaN], 0, 1)` produces `[1, NaN]`, and `Eq.is([1, NaN], [1, NaN])` returns **`Refusal(non-finite at eq.is: NaN has no order and no equal)`**. `Prove.invariant` returns **`True`** (`z3`).

---

### H5 — `rows.sum` lowering checks `unsafe(total)` on the final sum but omits per-element `unsafe(value)` checks

- **Location:** `packages/metakit/src/prove/lowerLists.ts:396-409` (`lowerListFold` case `'sum'`)
- **Root cause:** The reference evaluator (`packages/metakit/src/ops/folds.ts:190`) refuses `rows.sum` with `unsafe-integer` if **any** passing non-null element has `Math.abs(value) > Number.MAX_SAFE_INTEGER`, even when elements cancel out to a safe total. In `lowerLists.ts:396-409`, `rows.sum` only checks `unsafe(total)` on the final sum, never `unsafe(value)` on each passing non-null element. When a tuple contains unsafe integer literals (which `declareVariables` in `lowerContext.ts:167` intentionally exempts from the safe-integer guard), Z3 proves the cancelled sum equals `0`.
- **Repro:**
  ```ts
  const BIG = Number.MAX_SAFE_INTEGER + 2 // 9007199254740992
  const S = Schema.Struct({ t: Schema.Tuple([Schema.Literal(BIG), Schema.Literal(-BIG)]) })
  const s = Path.from(S)
  const goal = Eq.is(Arr.sum(s.t, x => x), 0)
  ```
- **Reference outcome vs reader outcome:**
  - On admitted state `{ t: [9007199254740992, -9007199254740992] }`: `Expr.evalResult` returns **`Refusal(unsafe-integer at rows.sum: the value 9007199254740992 is past ±(2^53−1))`**. `Prove.invariant` returns **`True`** (`z3`).

---

## Probes Run and Logged Outcomes

All probe scripts were written to `C:\Users\Patrick\.gemini\antigravity-cli\brain\2174c6cc-7c08-4666-be53-d4db9de9e947\scratch\probe-prove-invariant\` before execution and run with `npx tsx` from `C:\Users\Patrick\ui-sdk-work`.

| Probe | Script | Cases | Outcome |
|---|---|---:|---|
| 1 | `probe1-targeted.ts` | 19 | **2 Highs found** (`H3`: empty tuple `arr.at` with overflowing index; `H5`: `rows.sum` with cancelling unsafe int literals). Set canonicalization (`Sets.include`, `Sets.union`, `Sets.intersect`), `Arr.at` NUL propagation, delimiter key `"a.b"` vs `a.b`, `Str.startsWith`/`Str.lte` NUL screening all sound. |
| 2 | `probe2-adversarial-shapes.ts` | 48 | **1 High found** (`H4`: `Arr.with` on `[Int, Number]` tuple with `NaN` in untouched slot). Tested lone surrogates (`\ud800`, `\udc00`), `-0`, `Schema.Finite` > `MAX_SAFE_INTEGER`, `Schema.Option`/`OptionFromNullOr`/`optionalKey`/`optional`/`NullOr`, keyed lists (`Arr.keyed`), declared sets (`Sets.of`), `BigDecimal`/`DateTime`/`Duration`, tagged & untagged unions, `Schema.Class`, `TupleWithRest`, `If`/`Match` untaken branches & NUL scrutinee, `For`, `Rec.make`/`Rec.get`, `Rows` folds (`any`/`every`/`min`/`max`/`find`/`keep`), `Num.div`/`rem`/`mulScaled`, `Time.addDays`, and `Related` folds — all others sound. |
| 3 | `probe3-deep-bugs.ts` | 16 | **2 Highs found** (5 failing cases across `H1`: exact Z3 `Real` vs IEEE-754 float64 on `Schema.Int` + fractional literal; `H2`: text-code/int collision in `If` and `Opt.getOrElse`). `Operation.define`, `Expr.andThen`/`Expr.orElse` (`NullAs`), `Schema.isMultipleOf`, UTF-16 vs code-point `isMinLength`/`isMaxLength` (`"😀"`, `"\u0000a"`) all sound. |
| 4 | `probe4-fuzzer.ts` | 2,200 | Seeded (`20261214`) random search: 2,000 Tier 3 goals (20 `True`, 0 bugs) + 200 full `Prove.invariant` goals (7 `True`, 101 `False`, 92 `Unknown`, 0 bugs) checked against 40 admitted edge-case states (1,080 concrete evaluations). |
| 5 | `probe5-tautology-fuzzer.ts` | 183 | Seeded (`99887766`) tautology-biased search: 183 distinct goals (82 `True`, 44 `False`, 57 `Unknown`) checked against 60 admitted edge-case states (4,920 concrete evaluations + 44 witness checks). Independently surfaced **3 failing instances of `H3`**, 0 other bugs. |
| 6 | `probe6-verify-findings.ts` | 8 | Minimal self-contained verification of all 5 Highs (`H1a`, `H1b`, `H1c`, `H2a`, `H2b`, `H3`, `H4`, `H5`): all 8 confirmed `admitted=true`, reference `eval` returns `false` or `Refusal`, `tier3=Unknown`, and `Prove.invariant=True`. |
