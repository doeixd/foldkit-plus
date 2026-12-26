# Design Review: `docs/design/metakit-relations-DESIGN.md` (W12 Item 62)

- **Date:** 2026-12-14
- **Subject:** [`docs/design/metakit-relations-DESIGN.md`](../../metakit-relations-DESIGN.md) (W12 item 62: typed two-ended relations, `Relation.inverse`, `Relation.over`, correlated/nested SQL, `the`, `countDistinct`, partial-row `lowerBound`, `ProveFact` assumptions)
- **Basis:** Independent review against the source (`relation.ts`, `sqlRelatedRows.ts`, `sqlLowering.ts`, `sqlText.ts`, `sqlRender.ts`, `sqlRefusal.ts`, `drizzle.ts`, `sqlStoredCompile.ts`, `ops/rows.ts`, `ops/folds.ts`, `ops/partialRows.ts`, `ops/judge.ts`, `ops/kind.ts`, `ops/laws.ts`, `ops/residualize.ts`, `prove.ts`, `prove/lowerRows.ts`, `prove/solve.ts`, `prove/change.ts`, `prove/evidence.ts`, `prove/witness.ts`, `keyedPin.ts`, `schemaInterface.ts`, `hash.ts`, `nodeOps.ts`, `keptMake.ts`), `AGENTS.md` ("What a delegated judgement aims for"), and `docs/design/metakit-PLAN.md` (§4 rules).
- **Verdict:** **Revise before coding** — **5 High**, **6 Medium**, **4 Low** findings.

The overall architecture is strong: removing `Relation.make`/`cardinality`/`onDelete`, keeping related slots outside the row Schema (confirmed by Probe 4), expressing `Relation.over` as a plain tagged `ListRelation` value rather than a method bag (rule 29), and admitting `the` and `countDistinct` as kernel `RowsFold`s (backed by Probe 3) are all the right calls. However, five High-severity issues—including soundness holes in `judge`/`settleNode`, `Prove`/`EvidenceStore`, and SQL lowering, plus a Rule 26 import-graph violation—must be resolved in the design note before implementation begins.

---

## High-Severity Findings

### H1. Computing `Relation.id` inside `Relation.define` violates Rule 26 ("values never import readers"), breaks valid unhashable Schemas, and truncates the slot hash

**Where:** §2.1 (lines 249, 276, 297), §3.3 (line 654), §4.2 (line 681).

**Problem:**
1. **Rule 26 violation:** §2.1 and §3.3 claim `Relation.define` computes `id` synchronously via `canonical` + SHA-256 over `schemaInterface(from)` and `schemaInterface(to)` with "zero reader imports". In the actual codebase, `schemaInterface.ts` imports `artifactTable.ts`, `artifactSchema.ts`, and `hash.ts`—all **readers** that value modules (`relation.ts`) are forbidden to import by Rule 26 ("building a term reaches no reader… hash, encode"). Importing them into `relation.ts` will fail the import-graph test and pull SHA-256 + `SchemaRepresentation` into every page that defines a relation.
2. **Async/fallible `schemaInterface` on valid Schemas (Rule 5):** `schemaInterface()` returns `Effect.Effect<SchemaInterface, Unhashable | EncodeError>`, not a synchronous value. Throwing at `Relation.define` time whenever `from` or `to` carries a custom `Schema.filter` without a representation identity refuses a relation that is completely valid for in-memory evaluation, judging, and `Compile` (violating Rule 5: valid vs. hashable).
3. **48-bit slot truncation:** §2.1 line 297 truncates `id` to `<${name}#${id.slice(7, 19)}` (12 hex chars = 48 bits) for the in-memory slot key and `Node.key`, even though the full 256-bit `RelationId` is already available.

**Remedy:**
Follow row 41 (`Node.Binder`: in-process identity in memory, content hash on the wire / in readers):
- Keep `relation.ts` pure (no `hash.ts`, no `schemaInterface.ts`). Give each `Relation` an in-process unique slot key (e.g., `Symbol(\`<${name}\`)`—note that `{ ...row }` copies enumerable own Symbol properties—or keep `{ from, to, by, key }` on the relation/node) and let **readers** (`artifactEncode`, `nodeKey`, `sqlRender`, `sqlStoredCompile`) compute the full `metakit/relation@1` SHA-256 contract hash when hashing, encoding, or keying stored SQL.
- If `Node.key` or `RowsOver.Related` must carry a string `id` for decoded artifacts (where live `Schema` objects are absent), compute `id` in `artifactEncode` / a dedicated helper in `hash.ts` and allow `RowsOver.Related` to carry either a live `Relation` reference (in-process) or a decoded `RelationId` (from wire), never truncating the 256-bit digest.

---

### H2. Soundness hole in Part (g) (`lowerBound` in `ops/judge.ts`): `lhs < k` and `lhs <= k` drop `cannotRefuse`, breaking `settleNode` and `Bool.not` / `If` / `Eq.is`; and `count` is not refusal-absorbing

**Where:** §2.6 (lines 460–475).

**Problem:**
1. **`<` and `<=` without `cannotRefuse` are unsound in `settleNode`:** §2.6 states:
   > `lhs < k`: if `lb >= k` → `false` (`Verdict.False`: even if an unheld row refuses, `lhs < k` can never evaluate to `true`!)
   > `lhs <= k`: if `lb > k` → `false` (`Verdict.False`).

   `ops/judge.ts` implements `settleNode` (lines 232–501), which returns concrete values (`Settled.Known({ value: false })`) that enclosing operators consume—not just top-level `Verdict.False`. Returning `false` when an unheld row can refuse produces **wrong `True` verdicts** (Rule 1 & Rule 3):
   - **Counterexample:** Let `R` have `whole: false`, 1 held passing row (`lb = 1`), and an unheld row where `where` refuses (e.g. `Num.div(1, e.x) > 0` with `x = 0`).
     - `evalNode` on `Bool.not(Ord.lt(Relation.count($, R, where), 1))` → `count` refuses → `ord.lt` refuses → `bool.not` returns **`Refusal`** (predicate does **not** hold).
     - With the proposed rule, `ord.lt` returns `false`, so `bool.not(false)` returns **`true`** (`Verdict.True`)!
     - Same failure for `If(Ord.lt(count, 1), 'a', 'b')` (returns `'b'` instead of `Refusal`) and `Eq.is(Ord.lt(count, 1), false)` (returns `true` instead of `Refusal`).
   - Even at the top level of `judgeNode`, it drops the refusal `witness` (`Verdict.False(Option.none())` instead of `Verdict.False(Option.some(refusal))`).
2. **`count` / `countDistinct` are NOT refusal-absorbing, and `foldCannotRefuse` is `false` for them:**
   - Unlike `any` / `every` (where `quantifier` in `ops/folds.ts:136-137` lets a decisive row win over a refusal), `countFold` (`ops/folds.ts:307-315`) evaluates `where` on **every** element and returns the first `Refusal`.
   - Furthermore, `ops/kind.ts:306-315` (`foldCannotRefuse`) returns `true` only for `any`/`every`, and `holdsRead` for `Related` is always `false` (`ops/kind.ts:348`).
   - Crucially, because Probe 4 keeps related slots outside the row Schema, an unheld row in a partial slot is not Schema-checked at runtime unless the partial-row contract explicitly assumes unheld rows conform to `relation.from`'s Schema (just as `Path` reads trust their Schema in `cannotRefuse`).
3. **`residualizeNode` / `judgeNode` divergence:** `ops/judge.ts:3` promises `judgeNode` answers identically to `residualizeNode`. Adding `lowerBound` only to `judge.ts` without `laws.ts` / `residualizeNode` breaks that invariant.

**Remedy:**
- Require `cannotRefuse` on **all four** comparisons (`>=`, `>`, `<`, `<=`), never skipping it for `<` or `<=` inside `settleNode`.
- Specify explicitly how `bodyCannotRefuse` is computed for `count` (`Option.isNone(rows.where) || cannotRefuse(rows.where.value)`) and `countDistinct` (same plus `value` cannot refuse and cannot produce non-finite numbers or NUL text if NUL is refused), and document the assumption that unheld rows in a `whole: false` slot conform to `relation.from`'s Schema (or restrict `lowerBound` to `where: None` for `count` if unheld rows are untrusted).
- Put the comparison law in `Node.View` / `ops/laws.ts` so `residualizeNode` and `judgeNode` stay in lockstep.

---

### H3. Soundness holes in SQL lowering of `the` and `countDistinct` (Postgres & SQLite)

**Where:** §2.5 (lines 418–421, 446–452), §3.2 (lines 639–640).

**Problems:**
1. **`rowsRefusal` (`sqlRefusal.ts:448-477`) omitted for `the` ambiguity and `countDistinct` non-finite/NUL:**
   - §2.5 line 420 mentions `lowerRefusal` (which does not exist; the function is `rowsRefusal` in `sqlRefusal.ts:448`). When `Relation.the` is inside an absorbing operator (`Opt.isNull(Relation.the(...))`, `Opt.coalesce(Relation.the(...), fallback)`, `If`, `Bool.not`), `absorb` calls `rowsRefusal`.
   - **Counterexample:** If `rowsRefusal` does not include `(SELECT COUNT(*) FROM ... WHERE matches AND where) > 1`, then on 2 matching rows `Opt.isNull(Relation.the($, R, r => r.name))` lowers to `TRUE` in SQL (reading the ambiguity-NULL as `null`) while `evalNode` returns `Refusal('ambiguous')`.
2. **`countDistinct` non-finite (`NaN`/`Infinity`) and NUL-byte (`\u0000`) gaps:**
   - In Postgres, `COUNT(DISTINCT col)` on a `DOUBLE PRECISION` column containing `NaN` or `Infinity` **succeeds and counts `NaN` as 1 distinct value** instead of refusing.
   - `sqlLowering.ts:650` and `sqlRefusal.ts:465` only pass `numeric = true` to `eachRefusal` when `numericFold(rows.fold.id)` is true (`sum | min | max`). `countDistinct` over a numeric or unknown-kind `value` must BOTH:
     - screen non-finite values in `eachRefusal` / `rowsRefusal` (just like `min`/`max`), AND
     - guard the aggregate itself against non-finite column values (`finite[dialect]`).
   - For text `value`, the design does not specify whether `countDistinct` in `evalNode` refuses text holding `\u0000` (`unportable`, matching `eq.is` and `Key`). If it refuses `\u0000`, SQLite's `COUNT(DISTINCT ...)` must screen NUL in both `sqlLowering.ts` and `sqlRefusal.ts`. If it does not refuse `\u0000`, Postgres cannot store it anyway and the semantics doc must state the divergence from `eq.is`.
3. **Correlated derived-table hazard in `relatedSubquery` (SQLite & Postgres):**
   - Look at `sqlRender.ts:255-303`: `min`/`max`/`sum`/`reduce` wrap a correlated subquery inside a derived table in `FROM (SELECT val AS "v" FROM ... WHERE matches) AS "__max"`. Neither SQLite nor Postgres (without `LATERAL`) allows a derived table in `FROM` to reference an outer table's column—especially in nested correlated folds!
   - Writing `countDistinct`'s `finite` guard as a flat aggregate over the single correlated `FROM` (`SELECT CASE WHEN COALESCE(MAX(CASE WHEN nonFinite(val) THEN 1 ELSE 0 END), 0) = 0 THEN COUNT(DISTINCT val) END FROM ... WHERE matches AND where`, or checking `finite` via `anyBodyRefusal` / `nullOnRefusal` with a sibling `EXISTS` subquery) avoids derived-table correlation failures in both dialects.
4. **Postgres polymorphic typing for `the`:**
   - `sqlLowering.ts:665` applies `typedArm` only when `observe === 'truth' || numericFold(rows.fold.id)`. For `the`, `value` can be `NULL` or any scalar type (`text`, `boolean`, `number`, `date`); `the` must apply `typedArm` on Postgres to avoid `could not determine polymorphic type` errors.
5. **SQLite `?` parameter ordering:**
   - `sqlText.ts:238-239` renders `value` before `where`. For `the`, the `COUNT(*) > 1` refusal check must be emitted as its own `SqlPiece.Rows({ fold: 'count', ... })` inside `nullOnRefusal` in `sqlLowering.ts` (not spliced inside `relatedSubquery`), so `render` walks all `?` placeholders in strict left-to-right SQL text order.

---

### H4. Soundness holes in Part (i) (`ProveFact` in `Prove.invariant`, `Prove.changeDecider`, and `EvidenceStore`)

**Where:** §2.7 (lines 479–538).

**Problems:**
1. **`WholeSlot` makes `prove/lowerRows.ts` UNSOUND when `where` or `value` can refuse!**
   - Look at `prove/lowerRows.ts:47, 64-66`: `lowerRows.ts` does **not** lower `rows.where` at all; it creates a free `matching` integer and uses `slotRefused = flagVar('relRefused:...')` as the **only** refusal flag for `count`, `any`, and `every`.
   - Today that is sound only because `slotRefused` is unconstrained (absorbing both slot refusal and body refusal).
   - **Counterexample:** Under the design (§2.7 line 515), `WholeSlot($, R)` asserts `Not(flagVar('relRefused:...'))`. Now ask `Prove.invariant` for `Ord.gte(Relation.count($, R, e => Ord.gt(Num.div(1, e.x), 0)), 0)` with `facts: [Relation.whole($, R)]`.
     - Z3 sees `matching >= 0`, `slotAbsent = false`, `slotRefused = false` → answers **`Verdict.True`**!
     - `evalNode` on `{ ...row, [slot]: { rows: [{ x: 0 }], whole: true } }` evaluates `Num.div(1, 0)` → **`Refusal('non-finite')`**!
   - **Fix:** Split `slotRefused` (cleared by `WholeSlot`) from `bodyRefused` (cleared only when `rows.where`—and `rows.value` for `countDistinct`/`the`—is statically proven refusal-free via `cannotRefuse`, AND `WholeSlot`'s contract explicitly states that the held rows conform to `relation.from`'s Schema).
2. **`Prove.changeDecider` + `EvidenceStore` cache poisoning (Rule 4):**
   - `prove/change.ts:50-56` (`subjectOf`) sets `assumptions: {}`, and `prove/evidence.ts:22-29` (`StoredProof`) stores only `{ tier, solver }`.
   - If `changeDecider({ facts })` does not include the canonical hashes of all `facts` in `ProofSubject.assumptions`, a `True` proved *with* `facts` will be cached under the unassumed key and recalled as an **unassumed `True`** by a later `changeDecider()` call with no `facts`!
   - `StoredProof` (or `throughStore`) must also preserve `assumptions` on recall so cached verdicts still report what they rest on.
3. **`Prove.changeDecider` slice prefix mismatch (`['state']` vs `[]`):**
   - `Prove.invariant` uses root segments `[]` (`prove.ts:82`), whereas `Prove.changeDecider` prefixes the state slice with `['state']` (`prove/change.ts:37`). A `Relation.whole($state, R)` or `Relation.assume(...)` built from `Path.from(State)` has segments `[]`, so `slotKey` (`$[]:<id>`) will silently fail to match `before`/`after`'s `$["state"]:<id>` unless `changeDecider` prefixes `fact.of` and `fact.expr` with `['state']`.
4. **Caller-supplied `evidence: 'proved'` violates Rule 4:**
   - §2.7 line 508 lets a caller write `Relation.assume(expr, { evidence: 'proved' })` with no proof object. Under Rule 4 ("A claim authorizes nothing"), a caller-supplied assumption must only be `'declared'` or `'trusted'` (default `'declared'`), never `'proved'`.
5. **Other Z3 details:**
   - `the` in Z3 (§2.7 line 518) must set `isNull = ofTerm.isNull || slotAbsent || matching.eq(0) || valueIsNull` (not just `ofTerm.isNull || slotAbsent`), since 0 matching rows yields `null`.
   - `countDistinct` implication `matching >= 1 => distinct >= 1` (§2.7 line 517) is only sound when `value` is a non-null `Path` (or non-null `Lit`), not an arbitrary expression over non-null fields that can return `null` (e.g., `If`, `Num.div`).
   - §2.7 line 537 claims witnesses returned on `False` are replayed against the facts; in `prove/solve.ts:177-183`, `lowerRows.ts` adds `total`/`matching` to `opaque`, so Z3 currently never returns a materialized witness (`Sat`) for related folds—it returns `Undecided('opaque')`. State this accurately instead of promising witness replay that `witness.ts` does not perform.

---

### H5. Nested related folds break `drizzle.ts` column ownership check and `sqlRefusal.ts` `relatedRows`

**Where:** §2.4 (lines 370–384).

**Problems:**
1. **`drizzle.ts` validates `pk` against the root `table` only:**
   - In `drizzle.ts:262-265`, `own` checks `belongsTo(columns, pk, piece.relation, 'key')` against the **root** `table`'s `columns`.
   - In a nested related fold (e.g., `Person` → `Employment` → `Company` → `Employment` from §2.8 lines 606–608), the inner fold's `of` is `c` (`Company`, on the alias stack), not the root `Person` table. Checking `pk` against `Person`'s columns will fail every nested fold in Drizzle with `relation ... key "id" is not a column of its table`.
   - **Fix:** Validate `pk` against `targetTable` (`table` when `ofDepth === 'root'`, or `aliasStack[aliasStack.length - 1 - ofDepth].rel.table` when nested) and render `aliasedCol(pk, targetAlias)` when nested.
2. **`sqlRefusal.ts` calls `relatedRows(rows, ctx.rowPrefix)` without `scopes`:**
   - `sqlRelatedRows.ts:84` refuses any `of` not prefixed by `rowPrefix`. Because `sqlRefusal.ts:457` calls `relatedRows` directly, any nested fold inside an absorbing operator (e.g. `Opt.isNull(Relation.the(e1, Inv, ...))`) will fail refusal lowering unless `LoweringContext` carries `scopes` and `relatedRows` accepts `scopes`.

---

## Medium-Severity Findings

### M1. `Relation.over` $O(1)$ keyed-list pinning claim does not hold for bound `of` or refusable `test`, and `Eq.is` diverges from `withRows` on NUL/NaN keys

**Where:** §2.3 (lines 354–362).

- In `keyedPin.ts:48`, `pinned` checks `Option.isNone(Node.unbound(right))`. When `of` is a bound element of an outer fold (e.g., `Relation.any($p, EmpOfPerson, emp => Relation.the(emp, Relation.over(PersonOfEmp, $.people), p => p.name))`), `of[key[0]]` has `bound = outerBinder`, so `Node.unbound` is `Option.some(...)` and `pinnedAt` returns `Option.none()` (falling back to $O(n)$ scan, still sound). Similarly, if `test` is provided and can refuse, `keyedPin.ts:65` falls back to $O(n)$. State the exact conditions for $O(1)$ pinning (or extend `pinned` to allow outer-bound variables that are constant within the inner fold!).
- `Relation.over` joins via `Eq.is(each[by[i]], of[key[i]])`, which refuses `NaN` and text containing `\u0000`, whereas `Relation.withRows` reads the pre-attached slot directly without running `Eq.is`. Document this boundary for the Part (d) conformance generator (valid keys have no `NaN` or NUL).

### M2. TypeScript inference hazards in `Relation.define`, `Relation.the`, and `RelationSource`

**Where:** §2.1 (lines 207–268), §2.3 (lines 344–351), §2.5 (lines 396–404, 426–431).

1. **Sibling callback inference order in `Relation.define`:** In §2.1 lines 265–266, `by` uses `BySel & MatchingBy<BySel, NoInfer<KeySel>>`, while §2.8 lines 570–576 write `by:` *before* `key:` in the object literal. TypeScript's contextual typing / inference pass across sibling callbacks can infer `KeySel` prematurely as its constraint `KeyFields<To['Type']>` (the union of all fields of `To`) when `by` precedes `key`. Probe both property orders (`by` before `key` and `key` before `by`), composite tuples of length 1–3, and `Schema.Option` / `Schema.NullOr` fields with `tsrs`/`tsc` before finalizing the signature.
2. **`EL` default on `RelationSource`:** In `RelationSource<To, From, EL> = Relation<To, From> | ListRelation<To, From, EL>`, every fold function must declare `EL = unknown` (otherwise passing a plain `Relation<To, From>` leaves `EL` uninferred, risking `never` or `unknown` inconsistency).
3. **`Relation.the` value generic:** §2.5 line 400 types `value` as `(each: Each<From>) => ExprInput<EV, unknown>` with a pseudo-type `ReturnTypeOf<typeof value>`. Spell out the real generic `<..., V>(..., value: (each: Each<From>) => ExprInput<EV, V>, ...): Expr<EO & EL & EV & ER, V | null>`.
4. **`KeyScalar` in `Relation.countDistinct`:** Ensure `KeyScalar` accepts `Id.make` branded strings/numbers with zero casts and aligns with item 55's `Key` type.

### M3. Adding `'ambiguous'` to `Refusal.reason` is not a 1-line change

**Where:** §2.5 (line 416).

`Refusal['reason']` (`nodeOps.ts:90-98`) is a closed 8-member union read by `docs/semantics.md` (rule 19: one test per sentence), `artifactSchema.ts`, the portable corpus, history (`item-63`, row 253), and exhaustive matches. Adding `'ambiguous'` is the right semantic choice, but §4.2 must list these touchpoints explicitly.

### M4. `RelationTable` in `Sql` / `Drizzle` duplicates `by` and `key` already declared on `Relation`

**Where:** §2.1 (line 311), §2.4 (line 383), §4.2 (line 682).

`Relation.define` now declares `by` and `key` on every `Relation`. Keeping `RelationTable` (`sqlText.ts:30-34`) requiring `{ table, foreignKey, key? }` with `key` defaulting to `'id'` invites reversed-edge bugs when passing `Relation.inverse(R)` and disagrees with `Relation.define` removing the `'id'` default. Either default `foreignKey`/`key` from `relation.by`/`relation.key` (mapped through `options.column`) or validate that `RelationTable`'s column counts match `relation.by.length` / `relation.key.length`.

### M5. `Kept.the` and `Kept.countDistinct` retraction & refusal semantics underspecified

**Where:** §3.2 (line 646).

- `Kept.the` cannot track only `count + single row`: when a 2nd matching row is inserted (`count: 1 -> 2`, ambiguous) and the *first* row is then deleted (`count: 2 -> 1`), it must recover the *remaining* row without rescanning—so it needs a map/set of currently matching rows (keyed by row key).
- `Kept.countDistinct` must also track refused rows (from `where`/`value` refusals or non-finite numbers) so deleting the only refused row restores the distinct count, matching `Kept.sum`/`min`/`max`.

### M6. Probe 2 nested-judge `Unknown` root cause and fix in `ops/partialRows.ts`

**Where:** §1.2 (line 82), §2.4 (line 384).

The root cause of Probe 2's nested-judge `Unknown` is that `lookupRead` on a plain object bound in `partialEnv[of.bound.slot]` returns `Option.none()` (treating plain objects as partial), and `ops/partialRows.ts:136` skips slot lookup whenever `of.bound !== undefined`. The fix is to read `partialEnv[of.bound.slot]` (walking `of.segments` and then the related slot key) when `of.bound !== undefined`, not to change `keptOpen()`.

---

## Low-Severity Findings

### L1. Decision row number 252 is already taken
**Where:** §4.1 (line 666).  
Rows **252** (`#769` least failing place) and **253** (W12 item 63 history) are already committed in `docs/design/metakit/decisions/README.md`. Renumber the proposed decision row to **Row 254** (or next free row at commit time).

### L2. API cohesion: `Relation.assume` belongs on `Prove`, not `Relation`
**Where:** §2.7 (lines 500–510).  
`assume(expr, options)` takes any boolean `Expr` (not necessarily a relation) and is consumed only by `Prove`. Putting `Prove.whole` and `Prove.assume` on `@doeixd/metakit/prove` (or `Prove.assume` on `Prove` and `Relation.whole` on `Relation`/`Prove`) keeps proof-only types and helpers off `@doeixd/metakit/relation`.

### L3. Runtime Brand check in `Relation.define` needs Effect 4 AST verification
**Where:** §2.1 (line 275).  
Verify how `Id.make` / `Schema.brand` attaches nominal identity on Effect 4's `SchemaAST.AST` (e.g., `annotations.identifier` vs `checks`) before implementing the runtime brand equality check, so it neither silently passes mismatched brands nor rejects valid ones.

### L4. Avoid `any` in the `examples/metakit` snippet
**Where:** §2.8 (line 597).  
Replace `c: Path.Expr<any, typeof Customer.Type>` with a generic `<E>(c: Path.Expr<E, typeof Customer.Type>)` (rule 16: no `any` in examples).

---

## Summary of Required Revisions Before Coding

1. **H1:** Remove `schemaInterface`/`hash` from `relation.ts` (preserve Rule 26 & unhashable Schemas); use full 256-bit `RelationId` (no 48-bit truncation).
2. **H2:** Require `cannotRefuse` on all four `lowerBound` comparisons (`>=`, `>`, `<`, `<=`), specify `bodyCannotRefuse` + unheld-row Schema contract, and align `residualizeNode` with `judgeNode`.
3. **H3:** Specify `rowsRefusal` (`sqlRefusal.ts`) for `the` (`COUNT(*) > 1`) and `countDistinct` (non-finite + NUL), avoid derived-table correlation in `countDistinct`, apply `typedArm` for `the` on Postgres, and preserve SQLite `?` parameter order.
4. **H4:** Separate `slotRefused` from `bodyRefused` in `prove/lowerRows.ts`, include `facts` in `ProofSubject.assumptions` and `StoredProof`, prefix `changeDecider` facts with `['state']`, remove caller-supplied `evidence: 'proved'`, and fix `the` nullness / `countDistinct` non-null implication / witness-replay wording.
5. **H5:** Fix `drizzle.ts` `belongsTo` for nested `targetTable` and thread `scopes` into `relatedRows` / `sqlRefusal.ts`.
6. Address M1–M6 and L1–L4 (especially renumbering Row 252 → 254+).

---

## Confirming Review (2026-12-14)

Re-read the revised [`docs/design/metakit-relations-DESIGN.md`](../../metakit-relations-DESIGN.md) (§2–§5) against every finding above.

- **H1–H5:** All **5 High** findings are cleanly closed with no new Highs introduced:
  - **H1 (closed):** `relation.ts` imports zero readers (Rule 26); two-layer identity uses enumerable `Symbol` `relation.slot` + live `ref` in process (preserving unhashable Schemas under Rule 5 and `inverse(inverse(r)) === r` via `WeakMap`) and reader-computed full 256-bit `RelationId` (`relationHash.ts`) on the wire and in `EvidenceStore`. *(Minor implementation note: update `holdsValue` in `ops/kind.ts:326` to share the same slot-lookup helper as `ops/rows.ts`.)*
  - **H2 (closed):** `lowerBound` law lives in `Node.View` / `ops/laws.ts` (keeping `judgeNode` and `residualizeNode` in lockstep), requires `cannotRefuse` on all four comparisons (`>=`, `>`, `<`, `<=`), and states `bodyCannotRefuse` + the unheld-row Schema contract explicitly.
  - **H3 (closed):** `rowsRefusal` (`sqlRefusal.ts`) covers `the` (`count > 1` as a separate `SqlPiece.Rows` for SQLite `?` order) and `countDistinct` (non-finite + `\u0000`), `countDistinct` uses flat correlated SQL without derived-table correlation, and `the` applies `typedArm` on Postgres.
  - **H4 (closed):** `slotRefused` is separated from `bodyRefused` in `prove/lowerRows.ts`; `EvidenceStore` keys `ProofSubject.assumptions` and persists `assumptions` in `StoredProof`; `changeDecider` prefixes facts with `['state']`; `Prove.assume` allows only `'declared' | 'trusted'`; `the` nullness, `countDistinct` non-null implication, and opaque-counterexample behavior are accurate.
  - **H5 (closed):** `drizzle.ts` validates `pk` against `targetTable` on the alias stack, and `scopes` threads through `LoweringContext` into `relatedRows` and `sqlRefusal.ts`.
- **M1–M6 & L1–L4:** All addressed cleanly (including Row 254 renumbering, `Prove.whole`/`Prove.assume` placement, `RelationTable` defaults/arity checks, `Kept.the` matching-row map + `Kept.countDistinct` refusals table, `partialEnv[of.bound.slot]` fix, and zero-`any` example).

**Verdict:** **Approve** (0 High, 0 Medium remaining; ready to proceed to Row 254 and implementation of parts (b)–(i)).
