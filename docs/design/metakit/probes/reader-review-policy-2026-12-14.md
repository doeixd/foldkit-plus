# Reader review: `Policy.checkImplication` and `Policy.checkConsistent`

A MetaKit authorization policy pairs a data-row Schema and a caller-principal Schema with named boolean rules. At run time, `Policy.allow` evaluates one rule through MetaKit's reference expression evaluator (`Expr.evalResult` / `evalNode`) and grants access only when the rule evaluates to `true` (treating `false`, `null`, and any evaluation refusal as denial). Two synchronous static readers in `@doeixd/metakit/policy` answer questions about those rules without running them or calling an SMT solver: `Policy.checkImplication` tries to prove that every admitted environment allowed by one rule is also allowed by another, and `Policy.checkConsistent` tries to prove that a rule is dead (never allows any admitted environment). Both run a Tier 3 abstract checker based on numeric intervals and a Zone (a difference-bound matrix tracking `x - y <= c` inequalities), returning a `Verdict` (`True`, `False`, or `Unknown`).

This review checks whether those two readers ever disagree with the reference evaluator, whether they miss decisions their own rules support or stall on valid inputs, and whether their generated agreement test can fail. It found **4 High**, **5 Medium**, and **3 Low** findings.

- **Date:** 2026-12-14
- **Commit:** `9bdcf6bf7` (reviewed source unchanged from `6debf0919`)
- **Reviewer:** Gemini 4 Neon (independent reviewer, read-only on source)
- **Readers under review:** `Policy.checkImplication` and `Policy.checkConsistent` (`packages/metakit/src/policyChecks.ts`, with `policyMake.ts`, `member.ts`, `exprRules.ts`, `schemaChecks.ts`, and `abstract/{fields,state,entail,facts,values,ops,opsDecide,opsRows,matches,lists,rowOf,support,unordered,interval,zone,mulScaled}.ts`).
- **Reference:** `packages/metakit/docs/semantics.md`, `Policy.allow` (`packages/metakit/src/policyRun.ts`), and `Expr.evalResult` / `evalNode` (`packages/metakit/src/ops/eval.ts`).
- **Agreement test and mutation spec reviewed:** `packages/metakit/test/policy-conformance.test.ts`, `packages/metakit/test/support/generatePolicies.ts`, `packages/metakit/test/policy-conformance.mutations.ts`, `packages/metakit/test/policy.test.ts`.
- **Probes run:** 4 probe suites under `C:/Users/Patrick/agent-briefs/probe-review/policy/` (targeted edge-case probes plus 7,000 generated adversarial policies: 3,000 across NUL-admitting string checks and upper-bounded `NaN` schemas, and 4,000 excluding those two known bugs), plus `pnpm mutate` on the two `Policy.*` mutations in `policy-conformance.mutations.ts`.
- **Counts:** **4 High**, **5 Medium**, **3 Low**.

---

## Answer kinds and semantic claims

Both readers reject a rule not owned by the passed `policy` (checked by object identity in `memberName`, throwing an `Error`).

### `Policy.checkImplication(policy, from, to)`

| Answer kind | Semantic claim |
| --- | --- |
| `Verdict.True(Some(Proved(tier)))` | For every `{ row, principal }` admitted by `rowSchema` and `principalSchema`, if `from` evaluates to `true`, then `to` evaluates to `true`. |
| `Verdict.Unknown(reason, obligation)` | Tier 3 did not prove `from => to` (either `state.entails(to)` returned `Unknown` or `False`, or `ordered(...)` downgraded `True`). |
| Throw (`Error`) | `from` or `to` is not a member of `policy.rules` by identity. |

`Policy.checkImplication` never returns `Verdict.False`: when `state.entails(to)` returns `False`, line 47 converts it to `Verdict.Unknown` because refuting `to` without proving `from` reachable does not establish a counterexample.

### `Policy.checkConsistent(policy, rule)`

| Answer kind | Semantic claim |
| --- | --- |
| `Verdict.False(None)` | For every `{ row, principal }` admitted by `rowSchema` and `principalSchema`, `rule` does not evaluate to `true` (it is `false`, `null`, or refused everywhere — a dead rule). |
| `Verdict.Unknown(reason, obligation)` | Tier 3 did not prove `rule` unsatisfiable (both `!state.propagate()` and `base.entails(Bool.not(rule))` did not decide, or `ordered(...)` downgraded `False`). |
| Throw (`Error`) | `rule` is not a member of `policy.rules` by identity. |

`Policy.checkConsistent` never returns `Verdict.True`: proving a rule reachable requires a concrete satisfying environment, which is left to `Prove.policyConsistent`.

---

## High findings (wrong answers contradicting the reference evaluator)

### H1. Built-in string Schema checks on `Schema.String` admit NUL bytes, yet `Policy.checkImplication` assumes them as `str.*` calls and marks the field portable, returning wrong `Verdict.True`

- **Severity:** High
- **Locations:**
  - `packages/metakit/src/schemaChecks.ts:80-100` (`textTest` for `isStartingWith`, `isEndingWith`, `isIncluding`)
  - `packages/metakit/src/schemaChecks.ts:156-159` (`codePointCheck` for `isMinCodePoints`, `isMaxCodePoints`, `isBetweenCodePoints`)
  - `packages/metakit/src/policyChecks.ts:38-44` (assumes `refinementsOf(policy.rowSchema)` and `refinementsOf(policy.principalSchema)`)
  - `packages/metakit/src/abstract/facts.ts:61, 83, 166-170` (`markPortable` adds operands of `unportable` calls to `portableKeys`)
- **Probes:**
  - `C:/Users/Patrick/agent-briefs/probe-review/policy/probe-01-soundness.test.ts` (Test 1: **30/30** disagreements across all 6 checks x 5 target predicates)
  - `C:/Users/Patrick/agent-briefs/probe-review/policy/probe-04-clean-fuzz.test.ts` (Test F: reproduces on `principalSchema` too)
  - `C:/Users/Patrick/agent-briefs/probe-review/policy/probe-03-infinity-and-fuzzer.test.ts` (Test G: **49** disagreements out of 922 `True` verdicts in 3,000 generated policies)
- **Exact counterexample (100% `Schema.is`-admitted):**
  - `Row = Schema.Struct({ s: Schema.String.check(Schema.isStartingWith('a')) })`
  - `From = Expr.lit(true)`, `To = Eq.is(row.s, row.s)` (also fails for `Str.startsWith(row.s, '')`, `Str.lte(row.s, row.s)`, `Ord.gte(Str.len(row.s), 0)`, and `Bool.or(Expr.lit(true), Eq.is(row.s, 'ok'))`).
  - Concrete environment: `{ row: { s: 'a\u0000' }, principal: { userId: 'u1', role: 'guest' } }`.
  - Same failure for `isEndingWith('z')` on `'\u0000z'`, `isIncluding('x')` on `'x\u0000'`, `isMinCodePoints(1)` / `isMaxCodePoints(5)` / `isBetweenCodePoints(1, 5)` on `'a\u0000'`, and for `principalSchema` (`userId: Schema.String.check(Schema.isStartingWith('u'))` on `'u\u0000'`).
- **Quoted probe outputs:**
  ```json
  PROBE 1 RESULTS: {
    "total": 30,
    "bugCount": 30,
    "sample": [
      {
        "check": "isStartingWith",
        "target": "EqSelf",
        "admitted": true,
        "verdict": "True",
        "allowFrom": true,
        "allowTo": false,
        "evalTo": "unportable",
        "BUG": true
      }
    ]
  }
  ```
  ```text
  PROBE 4F (Union/Keyed/Sets/Rec/Principal): {
    admittedRow: true,
    admittedPrincipal: true,
    Always_to_PrincipalEqSelf: 'True',
    allow_PrincipalEqSelf: false, ...
  }
  ```
- **Root cause:** Effect's built-in string checks accept strings containing `\u0000` (e.g. `'a\u0000'.startsWith('a') === true`). However, `schemaChecks.ts` lowers all six checks to MetaKit `str.*` calls without requiring `isText(ast)` (NUL-free text). When `policyChecks.ts` assumes those refinements in `AbstractState`, `markPortable` records `row.s` (or `principal.userId`) in `portableKeys`, causing Tier 3 to treat the field as NUL-free and return `Verdict.True` on predicates that refuse `'a\u0000'` with `Refusal('unportable')`.
- **Suggested fix:** In `packages/metakit/src/schemaChecks.ts`, require `presentMembers(ast).every(isText)` in `textTest` and `codePointCheck` before lowering to `str.*` `Term`s (returning `CheckMeaning.Refused` when the string Schema admits NUL, since Effect's check and MetaKit's `str.*` disagree on `\u0000`). That fixes Tier 3, Z3, and SQL at one place.

---

### H2. `notNaN` trusts a finite upper bound alone (`isLessThan` / `isLessThanOrEqualTo` admit `NaN` in Effect 4.2), and `unordered.ts` misses `Option`, `OptionFromNullOr`, `optional`, and structs under nullable wrappers, returning wrong `Verdict.True`

- **Severity:** High
- **Locations:**
  - `packages/metakit/src/abstract/values.ts:172-175` (`notNaN` on `Path` checks `Number.isFinite(iv.lo) || Number.isFinite(iv.hi)`)
  - `packages/metakit/src/abstract/unordered.ts:10-31` (`unordered` only walks bare `SchemaAST.isObjects` and only inspects bare `SchemaAST.isNumber` or `Union` with `Null`)
- **Probes:**
  - `C:/Users/Patrick/agent-briefs/probe-review/policy/probe-01-soundness.test.ts` (Test 2: **8** disagreements across `Option(Less10)`, `OptionFromNullOr(Less10)`, `optional(Less10)`, `Option(Lte10)`)
  - `C:/Users/Patrick/agent-briefs/probe-review/policy/probe-02-exhaustive.test.ts` (Test B: **6** disagreements across `NullOr(Struct({ x: Less10 }))`, `Option(Struct({ x: Less10 }))`, `optional(Struct({ x: Less10 }))`)
- **Exact counterexample (100% `Schema.is`-admitted):**
  - `Less10 = Schema.Number.check(Schema.isLessThan(10))` (`Schema.is(Less10)(NaN) === true` in Effect 4.2, because Effect's numeric order places `NaN` below every number; same for `Schema.isLessThanOrEqualTo(10)`).
  - `Row = Schema.Struct({ x: Schema.Option(Less10) })` (or `Schema.OptionFromNullOr(Less10)`, `Schema.optional(Less10)`, or `Schema.NullOr(Schema.Struct({ x: Less10 }))`).
  - `From = Expr.lit(true)`, `To = Eq.is(row.x, row.x)` or `To = Bool.or(Expr.lit(true), Ord.lt(row.x, 10))`.
  - Concrete environment: `{ row: { x: Option.some(NaN) }, principal }` (or `{ row: { x: NaN }, principal }` for `optional`).
- **Quoted probe outputs:**
  ```text
  Effect 4.2 Schema.is(NaN) checks: {
    Less10_NaN: true,
    Lte10_NaN: true,
    Gt0_NaN: false,
    Gt0_Inf: true,
    Less10_NegInf: true
  }
  ```
  ```json
  {
    "wrapper": "Option(Less10)",
    "target": "EqSelf",
    "admitted": true,
    "verdict": "True",
    "allowFrom": true,
    "allowTo": false,
    "evalTo": "non-finite",
    "BUG": true
  },
  {
    "wrapper": "Option(Less10)",
    "target": "OrLt",
    "admitted": true,
    "verdict": "True",
    "allowFrom": true,
    "allowTo": false,
    "evalTo": "non-finite",
    "BUG": true
  },
  {
    "case": "NullOr(Struct({ x: Less10 }))",
    "target": "EqSelf",
    "admitted": true,
    "verdict": "True",
    "allowTo": false,
    "BUG": true
  }
  ```
- **Root cause:** `fieldsOf` initializes the Zone upper bound of `row.x` to `nextDown(10)` from `Less10`, even though `Less10` admits `NaN` (`shapeSchema.ts:36` notes: "a greatest end alone admits it"). `values.ts:174` then concludes `notNaN(row.x)` is `true` from `Number.isFinite(iv.hi)`. Meanwhile `unordered.ts` fails to unwrap `Schema.Option`, `Schema.OptionFromNullOr`, `Schema.optional` (`Union` with `Undefined`), or nullable/optional enclosing structs, so `ordered(...)` lets the unsound `Verdict.True` through.
- **Suggested fix:**
  1. In `packages/metakit/src/abstract/values.ts:172-175`, remove `|| Number.isFinite(iv.hi)` when inferring `notNaN` from the Zone — only a finite lower bound (`Number.isFinite(iv.lo)`), `info.finite`, or membership in `this.valued` (set by an assumed comparison that actually rejected `NaN`) excludes `NaN`.
  2. In `packages/metakit/src/schemaChecks.ts:57-72`, do not lower upper-only bounds (`isLessThan`, `isLessThanOrEqualTo`) to `ord.lt`/`ord.lte` on a `Schema.Number` that admits `NaN` (no `isFinite`/`isInt` and no lower bound), because Effect accepts `NaN` while `ord.lt`/`ord.lte` refuse it.

---

### H3. `astNotNaN` and `astPortable` assume `Schema.Struct` values carry no excess properties, contradicting Effect `Schema.is` and returning wrong `Verdict.True` on struct equality

- **Severity:** High
- **Locations:**
  - `packages/metakit/src/abstract/values.ts:133-135` (`astNotNaN`)
  - `packages/metakit/src/abstract/values.ts:149-151` (`astPortable`)
- **Probe:** `C:/Users/Patrick/agent-briefs/probe-review/policy/probe-01-soundness.test.ts` (Test 3)
- **Exact counterexample (`Schema.is(Row)(row) === true`):**
  - `Row = Schema.Struct({ s: Schema.Struct({ a: Schema.Int }) })`
  - `From = Expr.lit(true)`, `To = Eq.is(row.s, row.s)` (and `To = Eq.equals(row.s, row.s)`).
  - Concrete environments: `{ row: { s: { a: 1, extra: NaN } }, principal }` and `{ row: { s: { a: 1, extra: 'a\u0000b' } }, principal }`.
- **Quoted probe output:**
  ```text
  PROBE 3 (excess NaN): {
    admitted: true,
    vIs: 'True',
    allowIs: false,
    evalIs: { _id: 'Result', _tag: 'Failure', failure: { reason: 'non-finite', at: 'eq.is', detail: 'NaN has no order and no equal', _tag: 'Refusal' } },
    vEq: 'True',
    allowEq: false
  }
  PROBE 3 (excess NUL): {
    admitted: true,
    vIs: 'True',
    allowIs: false,
    evalIs: { _id: 'Result', _tag: 'Failure', failure: { reason: 'unportable', at: 'eq.is', detail: 'text holding a NUL character, which Postgres cannot store', _tag: 'Refusal' } },
    vEq: 'True',
    allowEq: false
  }
  ```
- **Root cause:** Effect's `Schema.Struct` does not reject excess keys in `Schema.is`, so `{ s: { a: 1, extra: NaN } }` and `{ s: { a: 1, extra: 'a\u0000b' } }` are admitted by `Row` (as `parsedReads.ts:5` already notes for stored values). `Node.refusedForEquality` (`nodeText.ts:408-414`) inspects every own key of a plain object and refuses `extra: NaN` (`non-finite`) and `extra: 'a\u0000b'` (`unportable`), whereas `astNotNaN` and `astPortable` inspect only `member.propertySignatures`.
- **Suggested fix:** Return `false` for `SchemaAST.isObjects` in `astNotNaN` and `astPortable` unless the struct AST forbids excess properties.

---

### H4. `foreignPredicate` sets `unportable: true`, causing `AbstractState.assume` to mark custom-predicate arguments NUL-free even though `applyForeign` accepts NUL arguments

- **Severity:** High
- **Locations:**
  - `packages/metakit/src/abstract/rowOf.ts:23, 28, 41` (`unportable: true` on `foreignTerm`, `foreignPredicate`, `foreignValue`)
  - `packages/metakit/src/abstract/facts.ts:61, 166-170` (`markPortable`)
  - `packages/metakit/src/ops/foreignCall.ts:107-170` (`applyForeign` screens only the return value for NUL at line 169, never the arguments)
- **Probe:** `C:/Users/Patrick/agent-briefs/probe-review/policy/probe-02-exhaustive.test.ts` (Test A)
- **Exact counterexample:**
  - `allowAnyStr = Operation.define({ id: 'probe.allowAnyStr2', version: 1, args: [Schema.String], returns: Schema.Boolean, nulls: 'strict' })` with implementation `{ run: () => true }`.
  - `Row = Schema.Struct({ s: Schema.String })`, `From = allowAnyStr(row.s)`, `To = Eq.is(row.s, row.s)`.
  - Concrete environment: `{ row: { s: 'a\u0000b' }, principal }` (`Schema.is(Row)(env.row) === true`).
- **Quoted probe output:**
  ```text
  PROBE 2A (ForeignOp): {
    admitted: true,
    verdict: 'True',
    fromEval: { _id: 'Result', _tag: 'Success', success: true },
    toEval: {
      _id: 'Result',
      _tag: 'Failure',
      failure: {
        reason: 'unportable',
        at: 'eq.is',
        detail: 'text holding a NUL character, which Postgres cannot store',
        _tag: 'Refusal'
      }
    },
    policyAllowFrom: false
  }
  ```
- **Note on `Policy.allow` vs `Expr.evalResult`:** `Policy.allow` currently accepts no `foreign` table, so `Policy.allow(policy, From, env)` denies via `Refusal('unsupported')`; against the reference evaluator `Expr.evalResult(rule, env, { foreign })`, `From` evaluates to `true` while `To` refuses with `unportable`, contradicting `Policy.checkImplication`'s `Verdict.True`.
- **Suggested fix:** Do not treat `unportable: true` on foreign ops as proof that their arguments contain no NUL: in `facts.ts:markPortable`, return immediately when `Node.isForeign(call.op)` (or distinguish "may refuse NUL" from "always refuses NUL arguments before returning").

---

## Medium findings (hangs, missing decisions, inconsistencies)

### M1. Unbounded exponential/factorial hang in `evalMatchInterval` when multiple `Match` terms appear in one numeric expression

- **Severity:** Medium
- **Location:** `packages/metakit/src/abstract/matches.ts:83-89` (`evalMatchInterval`), compared to `packages/metakit/src/abstract/state.ts:344-355` (`propagatingBranch` guard for `If`).
- **Probes:**
  - `C:/Users/Patrick/agent-briefs/probe-review/policy/probe-03-infinity-and-fuzzer.test.ts` (Test F, `n = 2..4` two-arm `Match`es summed with `Num.add`)
  - `C:/Users/Patrick/agent-briefs/probe-review/policy/probe-02-exhaustive.test.ts` (Test F, `n = 6` hung >1 hour)
- **Quoted probe output:**
  ```text
  PROBE 3F (nested Match timing n=2..4): {"Sum2":{"verdict":"True","ms":20.5},"Sum3":{"verdict":"True","ms":665.3},"Sum4":{"verdict":"True","ms":170713.6}}
  TestTimeoutError: Test timed out in 5000ms.
  ```
- **Root cause:** `state.ts:346` stops recursive `If` splits during `branch.propagate()` via `propagatingBranch` (explicitly noting that otherwise "a sum of n conditionals took n! rounds"). `evalMatchInterval` calls `branch.propagate()` per candidate with no `propagatingBranch` guard and no `splitting` set, so a sum of four 2-arm `Match`es takes 170.7 seconds and six hangs for over an hour.
- **Suggested fix:** Guard `evalMatchInterval` with the same `propagatingBranch` counter and `splitting` set as `state.ts:338-368`, falling back to joining the unsplit arm intervals when `propagatingBranch > 0`.

---

### M2. `Policy.checkConsistent` does not split `pendingOrs`, returning `Unknown` on dead disjunctions that `Policy.checkImplication(policy, Rule, False)` proves `True`

- **Severity:** Medium
- **Location:** `packages/metakit/src/policyChecks.ts:90-102`.
- **Probe:** `C:/Users/Patrick/agent-briefs/probe-review/policy/probe-01-soundness.test.ts` (Test 7).
- **Exact input:** `OrOfTwoContradictions = Bool.or(Bool.and(Ord.gt(row.x, 5), Ord.lt(row.x, 3)), Bool.and(Ord.gt(row.x, 10), Ord.lt(row.x, 8)))` over `Schema.Struct({ x: Schema.Int })`.
- **Quoted probe output:**
  ```text
  OrOfTwoContradictions_checkConsistent: 'Unknown',
  OrOfTwoContradictions_impliesFalse: 'True',
  ```
- **Root cause:** `checkConsistent` only calls `!state.propagate()` (which never splits `pendingOrs`) and `base.entails(Bool.not(target))` (which does not split conjunction contradictions inside `not(or(...))`). Calling `state.entails(Node.Lit({ value: false }))` splits `pendingOrs` and subsumes `!state.propagate()`.
- **Suggested fix:** Replace `if (!state.propagate()) return dead()` in `policyChecks.ts:90` with `if (Verdict.isTrue(state.entails(Node.Lit({ value: false })))) return dead()`.

---

### M3. `Policy.checkImplication` and `Policy.checkConsistent` skip `normalize(...)`

- **Severity:** Medium
- **Location:** `packages/metakit/src/policyChecks.ts:38-45, 82-100` (compare `packages/metakit/src/abstract/check.ts:50-51`).
- **Probe:** `C:/Users/Patrick/agent-briefs/probe-review/policy/probe-01-soundness.test.ts` (Test 7).
- **Exact input:** `From = Ord.gt(Num.add(row.x, Num.neg(row.y)), 0)`, `To = Ord.gt(Num.sub(row.x, row.y), 0)` over `Schema.Struct({ x: Schema.Int, y: Schema.Int })`.
- **Quoted probe output:**
  ```text
  AddNeg_implies_Sub: 'Unknown'
  ```
- **Root cause:** Unlike `Abstract.checkInvariant`, `checkGoal`, and `checkTransition`, `policyChecks.ts` does not pass hypotheses or goals through `abstract/normalize.ts` (`x + -y -> x - y`, `arr.count(Arr.keep(...)) -> Rows(count)`).
- **Suggested fix:** Export `normalize` via `abstract/readers.ts` and normalize hypotheses and goals in `policyChecks.ts`.

---

### M4. `Policy.checkConsistent` returns `Unknown` on `Eq.is(row.x, 5) && Eq.isNot(row.x, 5)` for numbers and on `Eq.is('a', 'b')` / `Eq.is(true, false)`

- **Severity:** Medium
- **Location:** `packages/metakit/src/abstract/opsDecide.ts:23-31, 78-81, 131-136, 175-180`.
- **Probe:** `C:/Users/Patrick/agent-briefs/probe-review/policy/probe-01-soundness.test.ts` (Test 7).
- **Quoted probe output:**
  ```text
  EqAndNeqInt_checkConsistent: 'Unknown',
  EqAndNeqStr_checkConsistent: 'False',
  TwoDistinctLits_checkConsistent: 'Unknown',
  TwoDistinctBoolLits_checkConsistent: 'Unknown',
  ```
- **Root cause:** (1) For numeric `Path`s, `assumeEqual` constrains only `Zone` and does not write `eqFacts`, while `assumeUnequal` checks only `eqFacts` and writes `neqFacts` without checking `Zone`. (2) For two `Lit` operands, `termAndLiteral` returns `Option.none()`, so `assumeEqual` drops the equality and `decideEqual` falls through to `Interval.is(Interval.top, Interval.top)` -> `Unknown`.
- **Suggested fix:** Evaluate two-`Lit` equalities directly with `Node.apply(Eq.isOp, [a.value, b.value])` in `assumeEqual`, `assumeUnequal`, and `decideEqual`; check numeric `neqFacts` against singleton `Zone` intervals (or record singleton numeric `eqFacts` alongside `Zone`).

---

### M5. `unordered.ts` inconsistently rejects provable implications on `NullOr(Int)` and `optionalKey(Finite)` while accepting `optional(Finite)` and `Option(Int)`

- **Severity:** Medium
- **Location:** `packages/metakit/src/abstract/unordered.ts:10-31`.
- **Probe:** `C:/Users/Patrick/agent-briefs/probe-review/policy/probe-01-soundness.test.ts` (Test 6).
- **Quoted probe output:**
  ```json
  { "name": "NullOr(Int)", "posImpliesNonNeg": "Unknown", "neitherConsistent": "Unknown" },
  { "name": "optionalKey(Finite)", "posImpliesNonNeg": "Unknown", "neitherConsistent": "Unknown" },
  { "name": "optional(Finite)", "posImpliesNonNeg": "True", "neitherConsistent": "False" },
  { "name": "Option(Int)", "posImpliesNonNeg": "True", "neitherConsistent": "False" },
  { "name": "OptionFromNullOr(Int)", "posImpliesNonNeg": "True", "neitherConsistent": "False" }
  ```
- **Root cause:** `unordered.ts` only checks bare `SchemaAST.isNumber` with `isOptional` or a `Union` containing `Null`. `AbstractState` itself already handles null-strictness and `NaN` refusal (once H2 is fixed), so `ordered(...)` blocks valid `NullOr(Int)` and `optionalKey(Finite)` proofs while missing the real `Option`/`optional` `NaN` bugs in H2.
- **Suggested fix:** Once H2 is fixed in `AbstractState`, remove `ordered(...)` from `policyChecks.ts` (updating the legacy `Unknown` expectations in `test/policy.test.ts:95-107` if the policy check is intended to decide `NullOr(Int)`/`optionalKey(Finite)` consistently with `Option(Int)` and `optional(Finite)`).

---

## Low findings (comments, docs, messages)

### L1. False comments in `packages/metakit/src/abstract/unordered.ts`

- **Severity:** Low
- **Locations:**
  - `packages/metakit/src/abstract/unordered.ts:39-40`: says `"and evaluation compares null as zero while the checkers keep it apart from every number"`. Evaluation is null-strict (`ord.*` and `eq.equals` yield `null` on `null`, never comparing `null` as `0`).
  - `packages/metakit/src/abstract/unordered.ts:53`: says `"// A fold is never decided, so what its body compares proves nothing."` `Rows` with `fold.id === 'count'` is collected and decided in `AbstractState` (`state.ts:260`, `values.ts:104-109`).
- **Suggested fix:** Correct both comments (or remove `unordered.ts` if M5 retires it).

### L2. Stale seed recorded in `packages/metakit/docs/inventory.md`

- **Severity:** Low
- **Location:** `packages/metakit/docs/inventory.md:984-985` names `seed 20261201` for `policy-conformance.test.ts`, whereas `packages/metakit/test/policy-conformance.test.ts:23` runs `seed = 20261203`.
- **Suggested fix:** Update the seed in both rows of `inventory.md` to `20261203`.

### L3. `Policy.checkConsistent` hardcodes an `imprecise` obligation detail even for opaque or unsupported rules

- **Severity:** Low
- **Location:** `packages/metakit/src/policyChecks.ts:103-106`.
- **Details:** Returns `Option.some({ kind: 'imprecise', detail: 'a reachable allow rule' })` unconditionally, even when `base.entails(notTarget.node)` returned `Unknown` with `{ kind: 'opaque', ... }` or `{ kind: 'unsupported', ... }`.
- **Suggested fix:** Preserve the obligation from `base.entails(notTarget.node)` when `Verdict.isUnknown(...)` rather than overwriting it with `imprecise`.

---

## Agreement test and mutation verification

`packages/metakit/test/policy-conformance.test.ts` (seed `20261203`, 2,000 generated policies) checks every `Verdict.True` of `Policy.checkImplication` and every `Verdict.False` of `Policy.checkConsistent` against `Policy.allow` on schema-admitted environments, counts row 78's shapes, and enforces decline ceilings.

To confirm the test can fail on real reader bugs, both `Policy.*` mutations in `packages/metakit/test/policy-conformance.mutations.ts` were run through `heavy.sh`:

```text
> tsx scripts/mutate.mjs "packages/metakit/test/policy-conformance.mutations.ts" "--only" "Policy.checkImplication asks whether From entails itself" "--only" "Policy.checkConsistent calls a rule dead where its facts propagate"

ok   Policy.checkImplication asks whether From entails itself: killed by policy conformance, Tier 3 holds each True of Policy.checkImplication to evaluation (seed 20261203, 2000 policies) and 1 more
ok   Policy.checkConsistent calls a rule dead where its facts propagate: killed by policy conformance, Tier 3 holds each False of Policy.checkConsistent to evaluation (seed 20261203, 2000 policies) and 1 more

2 of 2 as expected
```

In addition, our clean 4,000-policy fuzzer (`probe-04-clean-fuzz.test.ts`, seed `20261299`, excluding the already-identified H1/H2 shapes) checked 1,569 `True` implications and 676 `False` consistency verdicts across `Time.*`, `Num.*`, `Str.*`, `Arr.*`, `Sets.of`, `Option`, `optional`, `NullOr`, `If`, `Match`, lone surrogates, `-0`, `NaN`, `Infinity`, and safe-integer bounds with **0 additional disagreements**.

Why `policy-conformance.test.ts` missed H1–H4: `generatePolicies.ts` never generates Effect's built-in string checks (`isStartingWith`, `isMinCodePoints`, etc.) on bare `Schema.String`, never generates upper-only numeric bounds (`isLessThan`/`isLessThanOrEqualTo`) under `Option`/`optional`/nested structs, never tests `Eq.is` on nested structs carrying excess keys, and never puts `Operation.define` foreign predicates in policy rules. Adding those shapes to `generatePolicies.ts` (and a mutation targeting Path 2, `base.entails(notTarget.node)`, in `policy-conformance.mutations.ts`) will close those gaps once H1–H4 are fixed.
