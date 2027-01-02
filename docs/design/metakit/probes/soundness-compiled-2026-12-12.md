# Soundness pass: the compiled path and the pass pipeline (2026-12-12)

A fresh soundness pass over what compile-passes items A to G built (decision rows 211 to 223): the Held fact, the Shape fact, the stage order (`writeStepOrder.ts`), the shared front (Normalize, Specialize, `Front.bottomUp`, `frontOver.ts`), `Target` and `LowerUnsupportedError`, and the `front` option on every target door. Reviewer: Claude (Opus 5.5), at `47b0ae414`. The question asked of each claim: is there an input on which it is false?

The probes and the generated searches are in `packages/metakit/.rsound-compiled/` (`p1` to `p9`, `gen.ts`, `helpers.ts`). Each was run with `npx tsx` from `packages/metakit`.

**Result: 5 Highs.** Two are wrong answers a caller sees (H1, H2). Three are Shape fact answers that are false as stated (H3 to H5). For those three, no target was found giving a wrong result, because SQL refuses the same terms by a separate check, but the brief counts a wrong "cannot refuse" or "integral" as a High.

## The Highs

### H1. A SQL refusal names a term that was not refused

**Claim.** `LowerUnsupportedError.parts[].node` is the refused term, the node the definition holds (row 222.1). This holds through specialization and the front (`test/sql-refusal-node.test.ts`, "points through specialization to the original parameter").

**Counterexample** (`p1-sql-node.ts`):

```ts
const Row = Schema.Struct({ id: Schema.Int, qty: Schema.Number })
const In = Schema.Struct({ flag: Schema.Boolean, bad: Schema.Number, ok: Schema.Number })
const { row, input } = Path.forEnv({ row: Row, input: In })
const env = { input: { flag: true, bad: NaN, ok: 1 } }

Sql.toWhere(Bool.and(input.flag, Bool.and(Ord.lt(row.qty, input.bad), Ord.gt(row.id, 0))), { env })
// refused "non-finite number literal: NaN"; part.node is input.flag's node, expected input.bad's

Sql.toWhere(Bool.or(Expr.lit(false), Bool.or(Ord.lt(row.qty, input.bad), Ord.gt(row.id, 0))), { env })
// part.node is the literal `false`, expected input.bad's node
```

Both nodes belong to the definition, but neither is the term that was refused. A tool that highlights the refused node points at the wrong code.

**Cause.** `src/sqlSource.ts:56-75` (`originalNode`'s `find`) maps the rewritten term back onto the original by position. It descends whenever the two nodes have the same tag, operator and number of children. Specialization folds `and(true, X)` to `X`. When `X` is again an `and` with two arguments, the residual lines up with the outer original, and the mapping pairs the residual's first child with the original's first child (`input.flag`). At `src/sqlSource.ts:63-67` the tags then differ, and `find` returns that wrong original node as the owner.

**Fix.** Do not reconstruct where the refused node came from by matching shapes. Record it while rewriting:
- `Front.bottomUp` and the specializer each record, for every node they build, the original node it stands for (a `WeakMap<Node, Node>` filled where `relabelled` and `record` already run, as `exprRead.ts`'s `built` set is).
- `atNode` reads that map. Where no entry exists, it falls back to the nearest original ancestor that contains the refused node, never to a sibling.

Add the two terms above to `sql-refusal-node.test.ts`.

**Fixed in** `716002d15` (with `7f04d1dd8`, `d0d8aa579`). `passes/origin.ts` keeps a `WeakMap` from each node a rewrite builds to the author's node it stands for. `Front.bottomUp`, the specializer (`runSpecialize`) and `withSchemaAst` fill it where they build the node. A record composes, so a node rebuilt by two passes names the first pass's input. `atNode` reads the record, and the shape match is gone. A node built with no record is owned by the nearest node around it that has an owner. `sql-refusal-node.test.ts` adds the two terms above, an author pass that hands back the refused child, and a generated search: 400 terms, each under the standard front and under an author front that rebuilds every node, in both dialects. Every part of every refusal is `===` the definition's refused node. `sql-refusal-node.mutations.ts` holds 6 mutations, all killed.

### H2. Stored SQL serves an `UPDATE` for an input that a fresh compile refuses

**Claim.** `/sql/stored` returns a kept statement only for the same definition, dialect, options and compiler (`sqlStored.ts`'s header). A refusal is never kept, so a hit stands for a statement a fresh compile would produce.

**Counterexample** (`p6-stored.ts`, S3):

```ts
const Row = Schema.Struct({ id: Schema.Int, qty: Schema.Int })
const In = Schema.Struct({ x: Schema.optionalKey(Schema.Int) })
const t = Transition.make({ state: Row, input: In, apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))] })

Sql.toUpdate('t', t, { x: undefined })     // Failure: Refused (the input is not a value of its Schema)
// in one EvidenceStore:
SqlStored.toUpdate('t', t, {})             // { reused: false, sql: UPDATE "t" SET ... }
SqlStored.toUpdate('t', t, { x: undefined }) // { reused: true,  sql: the same UPDATE }: no refusal
```

The reverse case also holds: with a required `Schema.UndefinedOr` field, `{ x: undefined }` is valid and `{}` is not.

**Cause.**
- The key's options hold `input` (`src/sqlStoredCompile.ts:286`).
- They are written by `canonical`, which leaves out a key holding `undefined` (`src/hash.ts:124`), so `{}` and `{ x: undefined }` get one key.
- A hit returns the kept statement (`src/sqlStoredCompile.ts:167`) without running `lowerStepPass`, which is where the input is checked against its Schema (`sqlPipeline.ts`, `lowerStepPass`).

**Fix.** Check the input against the transition's `accepts.input` before the store is consulted, in `storedWith.toUpdate`, so that a hit can never skip the check. Also key on the decoded-and-encoded input, or refuse a key that holds `undefined` as `Unhashable`, so that two inputs a Schema tells apart never share a key. `toWhere`'s `env` has the same conflation, but `{}` and `{ x: undefined }` lower the same way today (S2: both refused), so no wrong answer was found there.

**Fixed in** `7696f5bf3`. `stepAdmits` (`sqlStatements.ts`) holds the checks `Sql.toUpdate` runs before it lowers anything: that there is a write, that the input fits its Schema, and that the supplied values do. `lowerUpdate` calls it, and `SqlStored.toUpdate` now runs it before the store, so a hit can no longer skip a check. The key is unchanged. After the check, the only inputs `canonical` joins are `{}` and `{ x: undefined }`, both valid under a `Schema.optional` field. The specializer reads those two alike, since `lookupPartial` reads a key holding `undefined` as absent (`ops/partial.ts`), and a probe gave the same result for both. `toWhere` and `toValue` have no input check that a hit could skip. `toCheck` takes no input. `c6-compile-cache.test.ts` covers both directions above, and its new mutation is killed.

### H3. Shape `mayRefuse` says a `num.div` or `num.rem` with a fractional literal operand cannot refuse

**Claim.** `shapeOfExpr`'s `mayRefuse(node) === false` means that evaluating `node` never refuses, on any environment the Schemas admit (shape.ts's header: "may say less than is true, never more").

**Counterexample** (`p9-div-frac.ts`, and the generated search `p3-shape-fuzz.ts`):

```ts
const { row } = Path.forEnv({ row: Schema.Struct({ ni: Schema.NullOr(Schema.Int) }) })
Num.rem(row.ni, 0.5, { onZero: 'null' })                    // mayRefuse false; evaluates (ni = 7) to Refusal(ill-typed@num.rem)
Num.div(row.ni, 0.5, { rounding: 'floor', onZero: 'null' }) // mayRefuse false; Refusal(ill-typed@num.div)
Num.div(0.5, row.ni, { rounding: 'floor', onZero: 'null' }) // mayRefuse false; Refusal(ill-typed@num.div)
```

**Cause.** `src/passes/shape.ts:151-159` accepts the operands through `isSafeRead`. For a literal, `isSafeRead` asks only that `|v| ≤ 2^53−1` (`src/ops/kind.ts:55-57`, `isSafeNumber`), so it accepts `0.5`. `num.div` and `num.rem` refuse an operand that is not an integer.

**Consumer.** `sqlRefusal.ts:244` skips its refusal screen when `mayRefuse` is false. No wrong SQL results today, because SQL refuses both operators separately ("needs operands that are integers whatever the row holds").

**Fix.** In the `num.div` and `num.rem` branch, require integer operands: a literal must satisfy `Number.isSafeInteger`, or the operand must pass `isAlwaysInteger`, in place of `isSafeRead`.

**Fixed in** `d99015d0a`. The branch takes an operand through `isIntegerRead`: a literal safe integer, or a path whose Schema admits only integers. `isSafeRead` checks only the bounds, which is what its other readers need: the guards of the numeric laws (`ops/residualize.ts`, and `ops/judge.ts` through `isSafeNumber`) and `isSafeBounded`. Its doc now says it says nothing about integers. The Shape law draws each of the three terms above.

### H4. Shape `linearIntegral` and `exactDomain` say an unsafe-integer literal is integral

**Claim.** Row 219.5: "Integral means a safe integer throughout." `NodeShape.linearIntegral` "gives only integers or null", and `exactDomain` computes over integers only.

**Counterexample** (`p4-rem-sql.ts`, `p3-shape-fuzz.ts`). `Expr.lit(2 ** 53)`, `Expr.lit(2 ** 53 + 2)` and `Expr.lit(1e300)` each answer `integral` true, `exact` true and `linearIntegral` true, while evaluating to an unsafe integer.

The generated search found 561 such subterms over two seeds, every one rooted at a literal:
- `(if nb then ni else 1e300)`;
- `(if (2 >= 1e300) then 2 else 1e300)`.

**Cause.** The `Lit` cases at `src/passes/shapeExact.ts:119-120` (`exact`) and `147-148` (`integral`) test `Number.isInteger`, where row 219.5 requires `Number.isSafeInteger`.

**Consumer.** The change planner (`changePlan.ts:159`, `:293`; `changeRules.ts:199`) reads `integral` to accept linear forms and shifts. Its `rangedBy` receipt may still stop a wrong plan, but that was not shown here.

**Fix.** Use `Number.isSafeInteger` in both `Lit` cases.

**Fixed in** `d99015d0a`. The Shape law now checks `linearIntegral` and `exactDomain` against safe integers, as row 219.5 defines integral.

### H5. Shape `mayHoldNul`, `mayBeNaN` and `isSafeBounded` misread literals

**Claim.** The same "never more than is true", over every query of the fact. `NodeShape.isSafeBounded` "gives null or a number within ±(2^53−1)".

**Counterexample** (`p3-shape-fuzz.ts`, both seeds):
- `Expr.lit('\0')` and `Expr.when(state.nb, { then: '\0', else: '' })`: `mayHoldNul` answers false, and evaluation gives `"\u0000"`.
- `Expr.lit(NaN)` and `Opt.getOrElse(Expr.lit(Infinity), state.i)` (`null.coalesce(Infinity, i)`): `mayBeNaN` answers false, and evaluation gives `Infinity`.
- `Expr.lit(1e300)`: `isSafeBounded` answers true.

**Cause.**
- `src/passes/shape.ts:313` and `:337`: `Lit: () => false`.
- `src/passes/shape.ts:223`: every literal is "safe bounded".
- These are written on the understanding that SQL's `literal` screen refuses such literals, which it does (`p1`: "non-finite number literal: NaN"). The fact's answers nevertheless state something false about the term, and any reader other than SQL inherits the false answer.

**Fix.** Answer from the literal's value:
- `mayHoldNul`: `typeof v === 'string' && v.includes('\0')`;
- `mayBeNaN`: `typeof v === 'number' && !Number.isFinite(v)`;
- `isSafeBounded`: `v === null || isSafeNumber(v)`.

SQL keeps its own literal screen as the target's rule.

**Fixed in** `d99015d0a`. `isSafeBounded` takes a literal that is not a number, or a number within ±(2^53−1). `mayBeNaN` answers true for any literal that is not finite, which is how `astMayBeNaN` already read a Schema; the law now checks finiteness. `shape-fact.test.ts` draws literals with fractions, ±2^53−1, ±2^53, 2^53+2, `1e300`, NaN, ±Infinity and text holding a NUL. Each appears alone, in an arm, as a fallback, in a sum, as either operand of `num.div` and as the divisor of `num.rem`, so a false literal answer fails the law. `shape-fact.mutations.ts` adds 7 mutations, one for each answer fixed in H3 to H5, and all are killed.

## What held, and over how many cases

| Claim | Search | Cases | Counterexamples |
| --- | --- | --- | --- |
| The lowered step equals the step, under the standard front and under a meaning-preserving author front. The author front rebuilds every `Call` and `If` with `Front.bottomUp`, so each node is a fresh object. Readers compared: `Compile.transition`, `Compile.source` run as a printed module, `Compile.machine`, `Machine.dispatch` and `Machine.stepObserved`. Compared: state, refusal (tag, place, reason, target, detail), emitted records and observed writes. Terms cover `-0`, NaN, ±Infinity, the safe-integer ends, NUL, lone surrogates, `If`, guards, emits with `when`, union variant writes and writes under a null parent | `p2-step-fuzz.ts`, 6 seeds | 7,800 transitions, 32,142 state and input pairs, each run through 8 readers | 0 |
| The same, over held values: `Option`, `optionalKey`, a keyed list, a `Key.by` composite key, a declared set, a union with shared fields. Writes are `insert`, `removeWhere`, `patchWhere`, `include`, writes inside `Option`, and whole-structure writes. States come from `valuesForSchema` | `p5-held-fuzz.ts`, 4 seeds | 1,736 transitions, 13,888 cases; 1,092 lowerings refused, each with `LowerUnsupportedError` | 0 |
| `Machine.each`: the lifted step equals the child's `Transition.step` on the row its key finds (state, refusal, emits); a missing key is refused. `Compile.machine` of the parent, under both fronts, equals `Machine.dispatch` | `p7-each-fuzz.ts`, 3 seeds | 1,253 machines, 6,265 cases | 0 |
| The stage order: when two stages would refuse, every reader above gives the first refusal | covered by `p2` and `p7` (guard against write values against emits against `Variant` against `MissingParent`) | as above | 0 |
| Shape `isIntegerOrNull` | `p3-shape-fuzz.ts`, 2 seeds | 5,184 subterms asserted, 41,472 evaluations | 0 |
| Shape `mayRefuse` outside `num.div` and `num.rem` | `p3`, 2 seeds | 18,144 asserted subterms, 145,117 evaluations | 0 (5 inside, H3) |
| `Expr.isSpecialized` after the specializing front, with and without an author's rewrite, for secrets `42`, `0` and `-0` | `p8-specialized-mark.ts` | 24 | 0 |
| One refusal shape: every `Compile` failure in the searches was a `LowerUnsupportedError`; no other throw and no wrong answer | `p2`, `p5`, `p7` | 2,400 refusals (1,092 in `p5`, 1,308 in `p7`) | 0 |
| Stored SQL keys by the front: a front with another pass identity, and a path whose Schema differs (`Int` against `Number`), each compile again | `p6-stored.ts`, S1 and S4 | 4 | 0 |

What was not counted as a High, and why:

- **An unsound author rewrite reaches every target silently.**
  - No guard runs where a pass is placed. Row 223.7 decides this: `Law.same` is enforced by tests and the guide, not by the type.
  - Likewise, two author passes with one `id@version` and different rewrites share a stored key (S1, `reused: true`). Row 222.7's contract is that a pass's version is bumped when its output changes.
  - Both are by decision, not defects against a stated claim.
- **SQL's step runs the front twice.** Once over the transition (`frontOver.over`), and again inside `lowerUpdate`'s `specializingFront` (`sqlStatements.ts:615`). This is harmless for any rewrite `Law.same` holds, and for `Normalize`, which is idempotent.
- **JavaScript refusals still leave `node` empty.** Row 222.1 records this as owed.
