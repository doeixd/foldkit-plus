# Reader Review: `Prove.policy`, `Prove.policyImplies`, `Prove.policyConsistent`, `Prove.policyAllConsistent`

- **Date:** 2026-12-14
- **HEAD commit:** `9bdcf6bf7`
- **Readers reviewed:** `Prove.policy`, `Prove.policyImplies`, `Prove.policyConsistent`, `Prove.policyAllConsistent` (`@doeixd/metakit/prove`, [`packages/metakit/src/prove/policy.ts`](../../../../packages/metakit/src/prove/policy.ts))
- **Reference:** `Policy.allow` ([`packages/metakit/src/policyRun.ts`](../../../../packages/metakit/src/policyRun.ts)), `evalNode` ([`packages/metakit/src/ops/eval.ts`](../../../../packages/metakit/src/ops/eval.ts)), [`packages/metakit/docs/semantics.md`](../../../../packages/metakit/docs/semantics.md)
- **Reviewer:** Gemini 4 Neon

## Summary Verdict

- **Verdict:** **Unsound (3 High findings)** — fixes required before relying on `Prove.policy*` proofs without restriction; a fresh reader review is owed after the fixes land.
- **Findings:** **3 High**, **0 Medium**, **1 Low**
- **Total cases executed:** **1,234** proof/reader cases (109 targeted adversarial & witness-replay cases + 1,125 seeded generated proof queries cross-checked against 1,591 concrete admitted-environment evaluations).

All three High findings are Z3 lowering soundness bugs reachable directly through `Prove.policy`, `Prove.policyImplies`, `Prove.policyConsistent`, and `Prove.policyAllConsistent` (with H1 affecting all four readers and H2/H3 affecting `Prove.policy` and `Prove.policyImplies`). Witness replayability (`refute` -> `valid` + `holdsOf`) held cleanly across every tested shape (structs, nested structs, delimiter keys, `Option`, `optionalKey`, `NullOr`, tagged unions, `Sets.of`, tuples, top-level primitives), and Tier 3 (`Policy.checkImplication` / `Policy.checkConsistent`) produced 0 false `True` / false `False` verdicts across all probes.

---

## Detailed Findings

### H1 (High): `Match` on `kind === 'other'` collides string case codes with numeric literals in Z3

- **Affected readers:** `Prove.policy`, `Prove.policyImplies`, `Prove.policyConsistent`, `Prove.policyAllConsistent`
- **Location:**
  - [`packages/metakit/src/prove/lowerNode.ts#L110-L117`](../../../../packages/metakit/src/prove/lowerNode.ts#L110-L117)
  - [`packages/metakit/src/prove/lowerTerms.ts#L106-L112`](../../../../packages/metakit/src/prove/lowerTerms.ts#L106-L112)
  - [`packages/metakit/src/prove/lowerContext.ts#L186`](../../../../packages/metakit/src/prove/lowerContext.ts#L186)
- **Root cause:** Any path whose Schema has `sort === 'other'` and does not admit `NaN` (e.g., an untagged union `Schema.Union([Schema.String, Schema.Int])`, a struct, or an array) is declared as `z3.Real.const(name)` with `kind: 'other'`.
  1. `Match` (`lowerNode.ts#L112`) checks `if (!z3.isArith(target.value) || target.kind === 'num' || target.kind === 'bool')`, which allows `target.kind === 'other'` because `z3.Real` is `Arith`. It then lowers each case arm to `target.value.eq(codeOf(value))` (integers `1, 2, ...`).
  2. `sameValue` (`lowerTerms.ts#L109`) maps `kind === 'other'` to `'num'`, so `Eq.is(target, 1)` compares the exact same `z3.Real.const(name)` to `1`.
  3. Consequently, the string `'a'` (assigned `codeOf('a') === 1`) and the integer `1` collapse to the same Z3 value `1`.
- **Exact reproducer:**
  ```ts
  const Row = Schema.Struct({ u: Schema.Union([Schema.String, Schema.Int]) })
  const Principal = Schema.Struct({})
  const pol = Policy.make({
    row: Row,
    principal: Principal,
    rules: ({ row }) => ({
      MatchA: Expr.fromNode(
        Node.Match({
          on: row.u.node,
          cases: [['a', Expr.lit(true).node]],
          otherwise: Option.some(Expr.lit(false).node),
        }),
      ),
      EqOne: Eq.is(row.u as any, 1),
      MatchAAndNotOne: Bool.and(
        Expr.fromNode(
          Node.Match({
            on: row.u.node,
            cases: [['a', Expr.lit(true).node]],
            otherwise: Option.some(Expr.lit(false).node),
          }),
        ),
        Bool.not(Eq.is(row.u as any, 1)),
      ),
    }),
  })
  ```
- **Reference outcome vs reader outcome:**
  - Admitted environment `envA = { row: { u: 'a' }, principal: {} }` (`Schema.is(Row)(envA.row) === true`):
    - `Policy.allow(pol, pol.rules.MatchA, envA)` = `true`
    - `Policy.allow(pol, pol.rules.EqOne, envA)` = `false`
    - `Policy.allow(pol, pol.rules.MatchAAndNotOne, envA)` = `true`
  - Admitted environment `env1 = { row: { u: 1 }, principal: {} }` (`Schema.is(Row)(env1.row) === true`):
    - `Policy.allow(pol, pol.rules.EqOne, env1)` = `true`
    - `Policy.allow(pol, pol.rules.MatchA, env1)` = `false`
  - Reader outcomes:
    - `Prove.policyImplies(pol, pol.rules.MatchA, pol.rules.EqOne)` -> **`True`** (`tier: 'z3'`)
    - `Prove.policyImplies(pol, pol.rules.EqOne, pol.rules.MatchA)` -> **`True`** (`tier: 'z3'`)
    - `Prove.policyConsistent(pol, pol.rules.MatchAAndNotOne)` -> **`False`** (claims rule is dead)
    - `Prove.policyAllConsistent(pol)` -> `unreachable: ['MatchAAndNotOne']`
    - `Prove.policy({ row: Row, principal: Principal }, pol.rules.EqOne, { hypotheses: [pol.rules.MatchA] })` -> **`True`** (`tier: 'z3'`)
- **Fix direction:** `Match` in `lowerNode.ts#L112` must require `target.kind === 'text' || target.kind === 'null'` (rejecting `target.kind === 'other'` as `unsupported`).

---

### H2 (High): `arr.count(arr.append(base, element))` ignores `duplicate-key` / invalid-key refusals on `Keyed` lists

- **Affected readers:** `Prove.policy`, `Prove.policyImplies`
- **Location:** [`packages/metakit/src/prove/lowerNode.ts#L63-L79`](../../../../packages/metakit/src/prove/lowerNode.ts#L63-L79)
- **Root cause:** `lowerNode.ts` unconditionally rewrites `arr.count(arr.append(base, element))` to `arr.count(base) + 1`, setting `refused: z3.Or(grown.refused, lower(element!).refused)`. When `base` is a `Keyed` list (`Arr.keyed(...)`), `arr.append` refuses with `duplicate-key` whenever `element` holds a key already present in `base` (or refuses an invalid key), causing `arr.count(arr.append(...))` to refuse and `Policy.allow` to return `false`. Whenever `arr.count(base)` is bounded below `Number.MAX_SAFE_INTEGER` (either via `Schema.isMaxLength(...)` on the `Arr.keyed` schema or via a hypothesis such as `Ord.lte(Arr.count(row.items), 5)`), `grown.refused` is unsatisfiable and Z3 proves the implication `True`.
- **Exact reproducer:**
  ```ts
  const Item = Schema.Struct({ id: Schema.Int, v: Schema.Int })
  const Items = Arr.keyed(Item, r => r.id).check(Schema.isMaxLength(5))
  const Row = Schema.Struct({ items: Items, newItem: Item })
  const Principal = Schema.Struct({})
  const pol = Policy.make({
    row: Row,
    principal: Principal,
    rules: ({ row }) => ({
      Always: Expr.lit(true),
      AppendCountPos: Ord.gt(
        Arr.count(
          Expr.fromNode(
            Node.Call({ op: Arr.appendOp, args: [row.items.node, row.newItem.node] }),
          ) as any,
        ),
        0,
      ),
    }),
  })
  ```
- **Reference outcome vs reader outcome:**
  - Admitted environment `dupEnv = { row: { items: Schema.decodeUnknownSync(Items)([{ id: 1, v: 1 }]), newItem: { id: 1, v: 2 } }, principal: {} }` (`Schema.is(Row)(dupEnv.row) === true`):
    - `Policy.allow(pol, pol.rules.Always, dupEnv)` = `true`
    - `Policy.allow(pol, pol.rules.AppendCountPos, dupEnv)` = `false` (`evalResult`: `Refusal { reason: 'duplicate-key', at: 'keyed', detail: 'two rows would hold the key 1 on field "id"' }`)
  - Reader outcomes:
    - `Prove.policyImplies(pol, pol.rules.Always, pol.rules.AppendCountPos)` -> **`True`** (`tier: 'z3'`)
    - Same when `Items` is unbounded (`Arr.keyed(Item, r => r.id)`) with hypothesis `Small = Ord.lte(Arr.count(row.items), 5)` for both `AppendCountPos` and `Eq.is(Arr.count(arr.append(...)), Num.add(Arr.count(row.items), 1))`.
- **Fix direction:** Do not apply the `arr.count(arr.append(base, element)) -> arr.count(base) + 1` shortcut when `base` may be a `Keyed` list (or unless `base` is provably a plain array whose `arr.append` cannot refuse for duplicate/invalid keys).

---

### H3 (High): `rows.sum` in Z3 omits per-element safe-integer refusal check

- **Affected readers:** `Prove.policy`, `Prove.policyImplies`
- **Location:** [`packages/metakit/src/prove/lowerLists.ts#L396-L409`](../../../../packages/metakit/src/prove/lowerLists.ts#L396-L409) (reference: [`packages/metakit/src/ops/folds.ts#L189-L197`](../../../../packages/metakit/src/ops/folds.ts#L189-L197))
- **Root cause:** Reference evaluation of `rows.sum` (`ops/folds.ts#L190`) refuses with `unsafe-integer` if any passing non-null element satisfies `Math.abs(value) > Number.MAX_SAFE_INTEGER`, even when elements cancel so the final total is within `±(2^53 - 1)`. In `lowerLists.ts#L396-L409`, `case 'sum'` accumulates `total` in unbounded Z3 integers and only checks `unsafe(total)` on the final total, never `unsafe(value)` on each passing non-null element. Because `lowerContext.ts#L167` intentionally omits `Not(unsafe(made))` for integer literal Schemas (such as `Schema.Literal(9007199254740992)`), Z3 treats `[2^53, -2^53]` as summing cleanly to `0`.
- **Exact reproducer:**
  ```ts
  const Row = Schema.Struct({
    pair: Schema.Tuple([
      Schema.Literal(9007199254740992),
      Schema.Literal(-9007199254740992),
    ]),
  })
  const Principal = Schema.Struct({})
  const pol = Policy.make({
    row: Row,
    principal: Principal,
    rules: ({ row }) => ({
      Always: Expr.lit(true),
      SumZero: Eq.is(Arr.sum(row.pair, x => x), 0),
    }),
  })
  ```
- **Reference outcome vs reader outcome:**
  - Admitted environment `env = { row: { pair: [9007199254740992, -9007199254740992] }, principal: {} }` (`Schema.is(Row)(env.row) === true`):
    - `Policy.allow(pol, pol.rules.Always, env)` = `true`
    - `Policy.allow(pol, pol.rules.SumZero, env)` = `false` (`evalResult`: `Refusal { reason: 'unsafe-integer', at: 'rows.sum', detail: 'the value 9007199254740992 is past ±(2^53−1)' }`)
  - Reader outcome:
    - `Prove.policyImplies(pol, pol.rules.Always, pol.rules.SumZero)` -> **`True`** (`tier: 'z3'`)
- **Fix direction:** In `lowerLists.ts#L404-L408`, include `z3.And(passes, z3.Not(term.isNull), unsafe(value))` in `refused` for every element of `read`.

---

### L1 (Low): `Prove.policyImplies` and `Prove.policyConsistent` do not charge Tier 3 time against `options.timeoutMs`

- **Location:** [`packages/metakit/src/prove/policy.ts#L58-L60`](../../../../packages/metakit/src/prove/policy.ts#L58-L60), [`packages/metakit/src/prove/policy.ts#L79-L83`](../../../../packages/metakit/src/prove/policy.ts#L79-L83)
- **Detail:** Both functions invoke `Policy.checkImplication` / `Policy.checkConsistent` directly without `beforeSolver`, so Tier 3 is not bounded by `options.timeoutMs` and its elapsed time is not subtracted (`spentMs`) from the Z3 budget passed to `refute`. No soundness impact.

---

## Probes Run and Logged Outcomes

All probe scripts were written to `C:\Users\Patrick\.gemini\antigravity-cli\brain\2174c6cc-7c08-4666-be53-d4db9de9e947\scratch\probe-prove-policy\` before execution and run with `npx tsx` from `C:\Users\Patrick\ui-sdk-work`.

| Script | Scope | Cases | Result |
|---|---|---:|---|
| `probe1-targeted.ts` | `Option`/`optional`/`NullOr`/`OptionFromNullOr` with `NaN`, NUL bytes in `Schema.String`, safe-int & `Infinity` / `1e308` arithmetic refusals, lone surrogates (`\uD800` vs `\uFFFD`), delimiter keys (`"a.b"`), `div`-by-zero & `Match` unmatched refusals, impossible/empty Schemas (`isGreaterThan(10) & isLessThan(5)`, `makeFilter(() => false)`, `Schema.Never`) | 28 | 0 bugs (18 OK, 10 Unknown) |
| `probe2-nan-tier3.ts` | `unordered.ts` / Tier 3 bypass attempts on `Option(Number)`, `OptionFromNullOr(Number)`, `optional(Number)`, `NullOr(Number)`, `NullOr(Struct({x: Number}))`, `Option(Struct({x: Number}))`, plain `Number` with `LteSelf`, `EqSelf`, `EqualsSelf`, `NotLtSelf` | 19 | 0 bugs (19 Unknown — Tier 3 & Z3 `nanReads` both guarded safely) |
| `probe3-union-match-collision.ts` | Untagged union `Union([String, Int])` with `Match` vs `Eq.is(..., 1)` across `Prove.policyImplies`, `Prove.policyConsistent`, `Prove.policyAllConsistent`, `Prove.policy` | 5 | **H1 confirmed** on all 4 readers (5/5 unsound verdicts) |
| `probe4-shapes-and-ops.ts` | Keyed list `arr.append` literal, `Num.neg`/`Num.add` on `Finite > 1e20`, `Schema.Class`, `BigDecimal`, `Sets.of`, tagged unions, nested `Option(Option(Int))`, `Expr.refine`, UTF-16 `isMinLength(2)` vs `Str.len` on astral `"😀"`, `Expr.when` untaken refusal branch, `Prove.policy` delimiter slice key (`"p.q"` vs `"p"`) | 27 | 0 bugs (14 OK, 13 Unknown) |
| `probe5-keyed-and-foreign.ts` | Unbounded `Keyed` `arr.count(arr.append(row.items, row.newItem))`, `Sets.of` `arr.append`, fixed-length `Keyed` `arr.at(arr.with(...))` | 3 | 0 bugs (3 Unknown — unbounded `arrCount` overflowed to `unreplayed`, `arr.with` unsupported) |
| `probe6-keyed-bounded.ts` | Bounded (`Small: count <= 5`) `Keyed` list `arr.count(arr.append(row.items, row.newItem))` and `Sets.of` `arr.append` | 3 | **H2 confirmed** (2/2 unsound `True` on `Keyed`; `Sets.of` agreed with reference) |
| `probe7-sum-and-tier3.ts` | `Arr.sum([2^53, -2^53])`, `Operation.define` foreign op, `Union([Int, Boolean])`, `optionalKey`/`optional`/`NullOr`/`Option`/`OptionFromNullOr` `policyAllConsistent`, `-0` vs `0`, `Expr.opaque`, `Time.addDays` safe-int overflow | 13 | **H3 confirmed** on `Arr.sum([2^53, -2^53])`; remaining 12 cases clean |
| `probe8-fuzz.ts` | Seeded generated search (`seed = 0x20261214`, mulberry32, 80.5s) across 4 schema/operator families: (1) `Int` arithmetic/`div`/`rem`/`mulScaled`/`Time` (60 policies), (2) nullable/`Option`/`optionalKey`/`Finite`/`Number` with `NaN`/`±Infinity`/`-0` (40 policies), (3) `String` with NUL/lone surrogates/astral + `Match` + literals (40 policies), (4) tuples/bounded arrays/`Sets.of`/tagged unions (40 policies) | 1,125 | **0 bugs** (`True=532`, `False=434`, `Unknown=159`; 1,591 concrete `Policy.allow` checks; `policyAllConsistent` report invariants verified) |
| `probe9-witness-replay-and-edge.ts` | Witness `flat` -> rebuilt `{ row, principal }` replay through `Schema.is` and `Policy.allow` across 6 shapes (plain struct, delimiter key, `Option` + `optionalKey`, tagged union, `Sets.of` + tuple, top-level primitive); foreign-rule identity throw checks; empty `policyAllConsistent`; `Schema.Unknown` vs H1; `Schema.isMaxLength(5)` `Keyed` repro of H2 | 11 | 6/6 witnesses replayed cleanly; 2/2 identity throws OK; empty report OK; `Schema.Unknown` safe (`Unknown` via `nanReads`); **H2 confirmed** without hypothesis |
