# Independent Design & Security Review: W12 Item 11 (`metakit-migration-DESIGN.md`)

**Date:** 2026-12-15
**Target:** `docs/design/metakit-migration-DESIGN.md` (W12 Item 11: "Migration as a transition, and the direction of a change"; unblocks W12 Item 64, W12 Item 46(f), W9 step 2)
**Method:** Independent adversarial audit of every design claim against HEAD source files (`packages/metakit/src/prove/transition.ts`, `prove/solve.ts`, `prove/evidence.ts`, `prove/fn.ts`, `prove/witness.ts`, `prove/shape.ts`, `prove/lowerTerms.ts`, `prove/lowerNode.ts`, `prove/lowerOpsSets.ts`, `exprRules.ts`, `ops/eq.ts`, `schemaRebuild.ts`, `wholeCheck.ts`, `transitionAssemble.ts`, `transitionRun.ts`, `machineTypes.ts`, `historyTypes.ts`, `historyRecord.ts`, `historyReplay.ts`, `historyFlow.ts`, `hash.ts`, `toolingDefinitions.ts`, `compileLower.ts`, `sqlStatements.ts`).

---

## Verdict: **Request Changes**

The overall direction is strong: zero new kernel AST node kinds (Rule 8), clear Stage 1 ownership, Rule 22 typed arm references (`from.Deposit` / `to.Credit`), `Migration.carry` lowering to `rec.make`, and `Prove.implies` / `ChangeDirection` cleanly unblocking W12 item 64 and W9 step 2.

However, checking the design against the actual codebase reveals **7 High**, **6 Medium**, and **3 Low** soundness, security, and architectural defects that would cause broken proofs, false `True`/`Equal` verdicts, Rule 1 SQL divergences, or broken `History` segment crossing if implemented as written. Revise the design note to resolve all High (and ideally Medium) findings before starting Phase 1.

---

## High Findings (Must Fix Before Implementation)

### H1. `Prove.schemaDirection` is both unsound on real Schemas and unusable on `Int`/`Finite`/`Text`
**Design ref:** §5.3 item 1
**Code ref:** `packages/metakit/src/exprRules.ts:256-269, 302-367`, `packages/metakit/src/schemaRebuild.ts:238`

1. **Unsound false `Equal`:** `Expr.rulesOfExact` (`collectAstRefinements`, `exprRules.ts:302-367`) only recurses into `Objects`, `Union` (single-present-member nullish unions only), `Option`, and `readerAst` (`Keyed`/`Set`). It **does not recurse into**:
   - `Schema.Redacted(inner)` (a `Declaration` whose `typeParameters[0]` is ignored completely),
   - `Schema.Array(elem)` element checks (`SchemaAST.isArrays` is never descended into),
   - `Schema.Class` fields,
   - `Schema.ReadonlyMap` / `Schema.HashMap`,
   - AST-level structural constraints that are not `checks`: `Schema.Literals(['a','b'])` vs `Schema.Literals(['a','b','c'])` or `Schema.String`, `Schema.String` vs `Schema.NullOr(Schema.String)` / `Schema.Option(Schema.String)`, or added/removed struct fields.
   Because none of these produce entries in `rules` OR `unread`, `Prove.schemaDirection` comparing `Redacted(minLength(8))` vs `Redacted(minLength(12))` or `Array(Int.check(gte(0)))` vs `Array(Int.check(gte(10)))` sees `{ rules: [], unread: [] }` on both sides and **falsely returns `Equal`**.
2. **Unusable on `Schema.Int` / `Schema.Finite` / `Text.schema`:** `exprRules.ts:256-262` pushes `CheckMeaning.Kind` (`effect/schema/isInt`, `effect/schema/isFinite`, `metakit/noNul`) into `unread`. Under §5.3's rule (*"If either has `unread.length > 0`, returns `ChangeDirection.Unknown`"*), `Prove.schemaDirection` returns `Unknown` on every Schema containing `Schema.Int`, `Schema.Finite`, or `Text.schema` — including the design's own `AccountV1`/`AccountV2` example!
3. **Missing `rebuilt(schema)` (`#768`/`#770`):** Neither `beforeSchema` nor `afterSchema` is passed through `rebuilt(...)` before extracting rules, so a spoofed `representation` id can diverge from runtime checks.

**Fix:**
- Run `rebuilt(beforeSchema)` and `rebuilt(afterSchema)` first.
- Explicitly check structural compatibility of both ASTs recursively (matching struct keys, absence forms, literal sets, array element ASTs, `Redacted`/`Class`/`Map` declarations). If any unmodelled declaration (`Redacted`, `Class`, `Map`) or array-element check differs (or has checks the prover cannot read), return `ChangeDirection.Unknown` naming the path.
- Partition `unread` into solver-modelled `Kind` checks (`isInt`, `isFinite`, `noNul`) vs genuinely unread checks: if both Schemas have identical `Kind` checks on a field, keep that `Kind` on the common carrier; if one is `Int` and the other is `Finite`/`Number`, encode the `Kind` difference or return `Unknown` rather than stripping it.

---

### H2. `Prove.migration` will fail with `Unknown` on every `Migration.carry` (`rec.make`) and every `toSchema` with a struct invariant
**Design ref:** §6.2 lines 578-584
**Code ref:** `packages/metakit/src/prove/lowerOpsSets.ts:292`, `packages/metakit/src/prove/transition.ts:223-244`

1. **Well-definedness goal crashes Z3 lowering:** §6.2 item 1 emits `isNull(transform) || !isNull(transform)`. In `prove/lowerOpsSets.ts:292`, `'rec.make'` is lowered via `listWrite('rec.make')`, which **unconditionally throws `LowerUnsupportedError`**. Every struct migration built with `Migration.carry` / `Rec.make` will immediately decline as `Unknown('unsupported')`.
2. **`recordFits` rejects struct-level invariants and hardcodes `'state'`:** In `prove/transition.ts:235-237`, `recordFits` throws `unsupported` whenever `(member.checks ?? []).length > 0` (because `Transition` handles root `stateSchema` rules separately in `solveTransition:393`). In `prove/transition.ts:243`, `recordFits` hardcodes `shapeOf([[['state', ...target], memberSchema]])`. Reusing `recordFits` on `toSchema` rejects every `toSchema` carrying a struct-level `Expr.refine` — the core requirement of W12 item 11.

**Fix:**
- Decompose well-definedness recursively across `rec.make` field expressions and `If`/`Match` branch conditions (emitting `isNull(e) || !isNull(e)` per scalar/path leaf expression, never wrapping `rec.make` in `isNull`).
- Factor `recordFits` to accept a root slice prefix (e.g., `['to']` or `[]`) and to check root struct `Expr.rulesOfExact(toSchema)` via `substituteRecordRule` (refusing only when `unread` contains unmodelled checks, never throwing on `member.checks.length > 0`).

---

### H3. `History.crossSegment` breaks `History.replay` and omits Decision 253 runtime brand/pin/schema enforcement
**Design ref:** §4.3 lines 327-360
**Code ref:** `packages/metakit/src/historyReplay.ts:35-43`, `packages/metakit/src/historyTypes.ts:171-179, 268`, `packages/metakit/src/historyRecord.ts:76, 117-120`

1. **`previous: Option.some(...)` breaks `History.replay` and chained migrations:** `historyReplay.ts:41-43` explicitly rejects any `Recorded<M>` with `Option.isSome(history.previous)`:
   ```ts
   if (history._tag === 'Recorded' && Option.isSome(history.previous)) {
     return Result.fail(new ReplayError({ reason: 'has-previous', at: [] }))
   }
   ```
   Consequently, the `Recorded<M2>` returned by `crossSegment` can **never** be passed to `History.replay`, `History.cut`, or a second `crossSegment` (`M1 -> M2 -> M3`)!
2. **Missing Decision 253 runtime checks:** `crossSegment` must verify `isBrandedHistory(segment)` and `segment._tag === 'Recorded'` at runtime (never trusting TypeScript types alone), verify `segment.pins` match `mm.from` (preventing silently migrating a drifted `M1` segment), and validate `History.schema(mm.to)` (matching `History.recording`, `historyRecord.ts:76`).
3. **Redacted writes during replay:** `historyRecord.ts:118` records `REDACTED_MARKER` in `ObservedWrite` for redacted fields. When `replay` applies those writes onto `segment.start`, redacted fields hold `REDACTED_MARKER` (not a `Redacted` instance), which will fail `Migration.run`'s `WholeCheck` on `fromSchema`.
4. **Error channel mismatch:** §4.3 declares `Artifact.Hash.Unhashable`, whereas `History.hash` fails with `HistoryEncodeError` and `History.schema(mm.to)` fails with `HistorySchemaError`.

**Fix:**
- Specify a segment-local replay helper (e.g., `replaySegment` that folds `segment.entries` from `segment.start` regardless of `previous`, keeping `History.replay` refusing `has-previous` for whole-run replay, or explicitly documenting `crossSegment`'s chained-segment semantics).
- Enforce `isBrandedHistory(segment)`, `segment._tag === 'Recorded'`, `segment.pins` match against `mm.from`, and `History.schema(mm.to)`.
- Specify redacted-field handling across `crossSegment` (either failing with a typed refusal when a redacted field was overwritten with `REDACTED_MARKER` and read by `mm.state`, or preserving `REDACTED_MARKER` for untouched/identity-copied redacted fields without materializing secret bytes).
- Update the error union to include `HistoryEncodeError | HistorySchemaError`.

---

### H4. Missing read-once copying, `rebuilt`/`frozen`/`unwalkable`, and `HoldPlan` in `Migration.make`, `Migration.run`, and `Compile.migration`
**Design ref:** §3.1, §3.2, §6.1, §6.4
**Code ref:** `packages/metakit/src/transitionAssemble.ts:46-49, 83-96`, `packages/metakit/src/wholeCheck.ts:393-398`, `packages/metakit/src/transitionRun.ts:75-89`, `packages/metakit/src/compileLower.ts:124-140`

1. **Missing `frozen`, `rebuilt`, and `declineUnwalkable`:** `Migration.make` (§3.2) compiles `WholeCheck`s without calling `frozen(schema)` (preventing post-definition AST mutation), `declineUnwalkable` (rejecting unwalkable declarations at definition time), or `rebuilt(schema)` (`#768`/`#770`, preventing spoofed `representation` ids from running a lying JS filter in `Migration.run` while `Prove`/`Sql`/`Hash` read the id).
2. **TOCTOU on `from`, `supplied`, and `options.foreign` (rows 247/250):** `WholeCheck` (`wholeCheck.ts:393-398`) returns the isolated read-once copy in `Result.success`. §6.1 checks `from` and `supplied` but does not specify passing those copies into `evalNode`, nor reading `options.foreign` once by own data property (`foreignOf`, `transitionRun.ts:75-89`), nor returning the copy produced by `keeps.to`. Same gap in `upcastCommand` (§4.3) and `Compile.migration` (§6.4, which must run `taken` on BOTH `from` and `supplied`).
3. **Missing `HoldPlan` in `Migration`:** `evalNode` of `rec.make` produces plain values/arrays/`null`, whereas `WholeCheck` requires decoded held forms (`Option.some`/`Option.none`, `KeyedTable`, `ReadonlySet`/`HashSet`). `MigrationShape` (§3.1) has no `holdPlan` field (`compileHoldPlan`, `transitionAssemble.ts:96`), so any `toSchema` with held forms will fail `keeps.to` with `Invalid`.

**Fix:**
- In `Migration.make`: call `frozen`, `declineUnwalkable`, `rebuilt`, `checkerOf(rebuilt(...))`, and `compileHoldPlan(toSchema.ast, [])`, storing the hold plan on `Migration`.
- In `Migration.run` and `upcastCommand`: thread the copies returned by `WholeCheck` into `evalNode`, read `options.foreign` once via `foreignOf`, apply the `toSchema` `HoldPlan` before `keeps.to`, and return `keeps.to`'s copy.
- In `Compile.migration`: emit `taken` for both `from` and `supplied`, `hold` for `toSchema`'s held forms, and `admits` + `decoded` for `toSchema`.

---

### H5. `Schema.Redacted` secret-flow is unenforced in `Migration.make`, `when` guards, SQL lowerings, and `MigrationWhy`
**Design ref:** §3.2, §6.1, §6.3, §7 line 643
**Code ref:** `packages/metakit/src/historyFlow.ts:212-292`, `packages/metakit/src/historyWire.ts`

1. **`Migration.make` skips secret-flow analysis:** Only §4.2 (`Migration.machine`) and §7 mention secret-flow; §3.2 (`Migration.make`) does not. A standalone `Migration.make` can copy a `Schema.Redacted` field from `from` (or `supplied`) into a plain field of `to`, or branch `migration.when` / `ensures` on a `Schema.Redacted` value (leaking secrets via guard refusal or partial-migration row selection).
2. **SQL lowering has no `Schema.Redacted` policy:** §6.3 never mentions `Schema.Redacted`. Lowering a migration that reads or writes a `Schema.Redacted` column into `migrationPreflight` / `migrationSelect` / `migrationUpdate` can leak secret-dependent predicates or copy secrets into plain SQL columns.
3. **`MigrationWhy` leaks raw `detail: string`:** §6.1 uses `{ detail: string }` on `State`, `Supplied`, and `Invalid` instead of `WholeFailure` (`Invalid { at }` / `Unreadable` / `Unavailable`) with paths truncated at redacted ancestors (`stopStringPathAtRedacted`).

**Fix:**
- Run secret-flow analysis in `Migration.make` across `when`, `transform`, and `ensures`: reject any read of a `Schema.Redacted` place in `when`/`ensures`, and reject any write of a `Schema.Redacted` place into a non-redacted place of `toSchema`.
- In `Sql.migration*`: refuse with `LowerUnsupportedError` if `when` reads a `Schema.Redacted` field or if `transform` writes a `Schema.Redacted` field to a non-redacted column.
- Replace `detail: string` in `MigrationWhy` with structured `WholeFailure`-aligned variants (`State`, `Supplied`, `Invalid`, `Unreadable`, `Unavailable`) whose `at` paths stop at redacted ancestors.

---

### H6. `Sql.migrationPreflight` and `Sql.migrationUpdate` break Rule 1 and the §6.3 Operational Guarantee
**Design ref:** §6.3 lines 592-609
**Code ref:** `packages/metakit/src/sqlStatements.ts:89-158, 708-709`

1. **`migrationPreflight` misses non-nullability and type/kind checks on `transform(row)`:** §6.3 checks `NOT (<toCheck(transform(row))> IS TRUE)`. In `sqlStatements.ts:155`, `lowerCheckPartial` returns `TRUE` for a non-nullable column with no refinement checks (e.g. `Schema.String`). If `transform(row)` produces `NULL` (for example, copying a nullable `from` field into a non-nullable `to` field), `NOT (TRUE IS TRUE)` is `FALSE`, so `migrationPreflight` reports **0 failing rows** while `Migration.run` refuses with `Invalid` — violating §6.3's Operational Guarantee.
2. **`migrationUpdate` / `migrationSelect` omit the `toSchema` post-check screen:** §6.3 lines 604 and 608 put only `WHERE <when> AND <no_refusal_guards>` on `UPDATE`/`SELECT`, omitting the `toSchema` fit screen (`writtenScreen` in `sqlStatements.ts:708-709`). If a caller runs `migrationUpdate` without preflight, or if a row mutates between preflight and update (TOCTOU), invalid `V2` data is silently written.

**Fix:**
- In `migrationPreflight`: for every `toSchema` column, emit non-nullability (`(<expr>) IS NULL` when `toSchema` rejects null), `kindRule` (`isInt`, `isFinite`, `noNul`), `literalRules`, and `Expr.rulesOfExact(toSchema)` substituted with `transform(row)`.
- In `migrationUpdate` and `migrationSelect`: include the `toSchema` fit screen in `WHERE` by default (matching `Sql.toUpdate`'s `writtenScreen`), so every migrated row is guaranteed to satisfy `toSchema` atomically.

---

### H7. `Prove.implies` Tier 3 strategy is unspecified and unsound if implemented via `Expr.implies`
**Design ref:** §5.1 lines 374, 394-398
**Code ref:** `packages/metakit/src/prove.ts:91`, `packages/metakit/src/exprTerms.ts`

§5.1 states *"Uses Tier 3 (`Abstract`) first, then Z3"*, but `AbstractCheck.checkInvariant` takes `(schema, goal)` with no `given` array. If Tier 3 is invoked on `Expr.implies(antecedent, consequent)` (`Bool.or(Bool.not(antecedent), consequent)`), it is **unsound under Kleene 3-valued logic and refusals**: when `antecedent` evaluates to `null` or `Refusal` and `consequent` is `false`, `holds(antecedent) => holds(consequent)` is vacuously **`True`**, whereas `Bool.or(Bool.not(antecedent), consequent)` evaluates to `null` or `Refusal` and can be spuriously refuted as `False`.

**Fix:**
- Either implement a dedicated `AbstractCheck.checkImplies(schema, antecedent, consequent)` that refines the abstract environment by `holds(antecedent)` (as `AbstractState` does for `when`) and only returns `True` or `Unknown` (never un-replayed `False`), or skip Tier 3 and go directly to `refute(slices, [antecedent], [consequent], ...)` with witness replay checking `holdsOf(antecedent, env) && !holdsOf(consequent, env)`.

---

## Medium Findings

### M1. `Prove.roundTrip` under-specifies `NaN`, `-0`, absence forms, `Keyed`/`Set`, `Redacted`, and `SupUp`/`SupDown`
**Design ref:** §3.2 lines 224-253, §6.2 lines 550-562
**Code ref:** `packages/metakit/src/ops/eq.ts:19-40`, `packages/metakit/src/prove/lowerTerms.ts:111-139`, `packages/metakit/src/prove/shape.ts:300-375`

- `Eq.is` cannot compare whole structs in Z3 (`sameValue` throws `unsupported`), equates `-0` and `+0`, refuses `NaN` and NUL text, and conflates `Option.none()`, `null`, `undefined`, and omitted optional keys. A migration that turns `{}` (omitted key) into `{ a: null }` or `-0` into `+0` would pass naive `Eq.is` field checks while failing JS `===`/`Object.is` equality.
- `ReversibleMigration<From, To, SupUp, SupDown>` has two separate supplied environments, but §6.2 does not specify whether `SupUp` and `SupDown` are quantified independently or unified on shared keys.

**Fix:**
- Specify default structural equality explicitly as per-field MetaKit `Eq.is` (documenting `-0 === +0` and `NaN`/NUL refusal semantics), plus an absence-form compatibility check (declining `Unknown` if `From` has multiple absent forms like `optionalKey` + `NullOr` that `Expr` conflates, or if `From` holds `Keyed` / `Redacted` fields that Z3 cannot compare).
- Specify `SupUp`/`SupDown` quantification explicitly (quantify independently by default; if callers want shared supplied values like an exchange rate, share one `Supplied` parameter or pass an explicit `Prove.assume` fact).

---

### M2. `Migration.machine` & `upcastCommand` omit `internal` arms, `toArm.suppliedSchema`, and prototype-key guards
**Design ref:** §4.1–§4.3
**Code ref:** `packages/metakit/src/machineTypes.ts:68-80, 182-210`, `packages/metakit/src/historyTypes.ts:75-84`

- §4.2 specifies `client -> client` and `answer -> answer`, leaving `internal` arms unspecified (e.g. could an `internal` arm upcast to `client` or `answer`, or an `answer` arm to `internal`?).
- `History.SentCommand<M2>` carries `supplied: SuppliedOf<ToArm>`, but `Migration.upcast` only transforms `input`. If `toArm` changes `suppliedSchema`, `upcastCommand` cannot construct a valid `SentCommand<M2>`.
- `upcastCommand` must look up `command.arm` via `Object.hasOwn` (never plain property indexing) and run `WholeCheck` on `stateV1`, `command.input`, `command.supplied`, and the upcast `toArm` input.

**Fix:**
- Enforce strict exact-origin preservation at definition time (`client -> client`, `answer -> answer`, `internal -> internal`, with `Retire` permitted for all three).
- Support an optional `supplied` transform in `Migration.upcast` (or require `fromArm.suppliedSchema === toArm.suppliedSchema` when omitted) and validate the resulting `SentCommand<M2>` through `toArm`'s `WholeCheck`s.

---

### M3. `Prove.diffDirection` cannot work on `Definition.expr` entries
**Design ref:** §5.3 item 2
**Code ref:** `packages/metakit/src/toolingDefinitions.ts:51-59`

`DefinitionEntry` for `_tag: 'Expr'` holds only `{ _tag: 'Expr', expr: ExprType<never, unknown> }` — it carries **no root `Schema`**. Similarly, `Definition.transition` may wrap an unattached transition with `stateSchema: Option.none()`. `Prove.direction` requires a Schema.

**Fix:**
- State explicitly that `Prove.diffDirection` skips (or reports `Unknown('no-schema')` for) `Definition.expr` and unattached `Transition` entries unless an optional `schemas?: ReadonlyMap<DeclarationId, Schema.Top>` is provided, and add `'migration'` handling (`when` and `ensures` direction) to `diffDirection`.

---

### M4. Entry-closure and Rule 26 boundary violations in §8
**Design ref:** §2 line 38, §4.3 line 351, §8 lines 652-668
**Code ref:** `packages/metakit/src/historyFlow.ts`, `packages/metakit/src/historyTypes.ts`

1. §8 places `migrationHash.ts` under *"Value layer (imports ZERO readers — rule 26)"*, directly contradicting §2 (*"`migrationShape.ts` and `migrationMake.ts` import zero readers (no `eval`, `prove`, `sql`, `compile`, `hash`, `encode`)"*).
2. Reusing `historyFlow.ts` directly from `migrationMake.ts` pulls `historyTypes.ts`, `transitionStep.ts`, and `historyWire.ts` into the value layer.
3. Putting `upcastCommand` in `migrationRun.ts` (`@doeixd/metakit/migration`) pulls `History.SentCommand` and `migrationHash.ts` into `@doeixd/metakit/migration`.

**Fix:**
- Move `migrationHash.ts` to the Readers/Artifact layer in §8.
- Extract pure AST secret-flow helpers (`collectRedactedPaths`, `nodeReadsRedacted`, `isRedactedTarget`) into a small reader-free module shared by `historyFlow.ts` and `migrationMake.ts`.
- Move `upcastCommand` into `historyMigrate.ts` (`@doeixd/metakit/history`) alongside `crossSegment` so `@doeixd/metakit/migration` imports zero `history*` modules.

---

### M5. `Migration.carry` mishandles `Schema.optionalKey`
**Design ref:** §3.2 lines 146-170

In `CarryOverrides<Env, From, To>`, if `To` declares an optional key (`Schema.optionalKey(Schema.String)`), `CarryOverrides` makes it **required** when absent from `From`. Conversely, if both `From` and `To` declare the same `optionalKey`, auto-carrying `foo: from.foo` inside `rec.make` evaluates to `{ foo: null }` when absent in `From`, which `Schema.optionalKey` rejects as `Invalid`.

**Fix:**
- Preserve optionality in `CarryOverrides` for optional keys of `To`, and specify how `Migration.carry` / `HoldPlan` handles omitted `optionalKey` fields (either omitting the key when `from.<k>` is absent, or refusing auto-carry of `optionalKey` fields in `carry`).

---

### M6. `EvidenceStore` key completeness for `Prove.roundTrip` and `Prove.machineMigration`
**Design ref:** §6.2, §6.5
**Code ref:** `packages/metakit/src/prove/evidence.ts:40-117`

- §6.5 defines no hash domain for `ReversibleMigration` (`up`, `down`, `equivalence`, `bidirectional`), so `Prove.roundTrip` has no complete `ProofSubject.contract`.
- `throughStore` (`prove/evidence.ts:83-117`) only caches boolean `True` `Proof` verdicts (`StoredProof`), not `ChangeDirection` reports (`Weaker`/`Stronger`/`Incomparable`) inside `MachineMigrationReport`.

**Fix:**
- Add `domains.reversibleMigrationContract` (covering `upContract`, `downContract`, `equivalence`) and include `bidirectional`, `front`, `timeoutMs`, and `factAssumptions` in `ProofSubject`.
- Clarify that `Prove.machineMigration` caches its `True` proof sub-goals (`Prove.migration(state)`, upcast input preservation, commutation) in `EvidenceStore`, not per-arm `ChangeDirection` results.

---

## Low Findings

### L1. Schema-matching semantics in `Migration.compose` and `Migration.machine` are unspecified
**Design ref:** §3.2 line 217, §4.2 line 321

Effect `Schema.Top` has no structural equality. Specify that `Migration.machine` checks `===` on `fromSchema === M1.stateSchema` (or `.ast`), and that `Migration.compose` compares overlapping `supplied` keys by `schemaInterface` equality (falling back to `===` if unhashable) rather than raw reference equality, so composing two migrations that each declare `supplied: { now: Schema.Number }` succeeds.

### L2. File-size budget risk on `migrationMake.ts` (Rule 17)
**Design ref:** §8 line 655

Budgeting `make`, `carry`, `compose`, `chain`, `reversible`, `machine`, `keep`, `upcast`, `retire` plus `rebuilt`/`frozen`/`unwalkable`/secret-flow/origin checks into a single ~10k `migrationMake.ts` risks exceeding the 20k-char cap. Split into `migrationMake.ts` (data migrations) and `migrationMachine.ts` (machine migrations and arm dispositions).

### L3. Pass `rebuilt(schema)` into `Prove.implies` slices
**Design ref:** §5.1
**Code ref:** `packages/metakit/src/prove/witness.ts:281`

`prove/witness.ts:281` validates counterexamples via `Schema.is(schema)`. Pass `rebuilt(schema)` into `refute`'s `slices` in `Prove.implies` so Z3's `Expr.rulesOf` and witness replay both observe rebuilt checks (`#768`/`#770`).

---

## Confirming Review (2026-12-15)

**Verdict: Approve (0H, 0M)**

Re-read the revised `docs/design/metakit-migration-DESIGN.md` end-to-end and verified every finding (H1–H7, M1–M6, L1–L3) against HEAD source (including `ops/rec.ts:90-92` for `omitNull`):

- **H1 (`Prove.schemaDirection`):** Resolved. Runs `rebuilt` on both Schemas, performs a recursive structural compatibility walk covering `Schema.Redacted`, `Schema.Class`, `ReadonlyMap`/`HashMap`, `Schema.Array` elements, absence forms, and literals, and partitions `unread` into solver-modelled `Kind` checks (`isInt`, `isFinite`, `noNul`) vs genuinely unread checks.
- **H2 (`Prove.migration`):** Resolved. Decomposes well-definedness recursively across `rec.make` fields and `If`/`Match` branches (never passing `rec.make` to Z3 `isNull`), and factors `recordFits` to accept a root slice prefix and check root struct `Expr.rulesOfExact` without throwing on `member.checks.length > 0`.
- **H3 (`History.crossSegment`):** Resolved. Adds `replaySegment` (keeping `History.replay` refusing `has-previous` while supporting chained `M1 -> M2 -> M3`), enforces Decision 253 runtime checks (`isBrandedHistory`, `_tag === 'Recorded'`, `pins` match, `History.schema(mm.to)`), handles `REDACTED_MARKER` normalization / `redacted-read` refusal, and fixes the error union (`HistoryEncodeError | HistorySchemaError`).
- **H4 (Read-once copying, `rebuilt`/`frozen`/`unwalkable`, `HoldPlan`):** Resolved. `Migration.make` runs `frozen`, `declineUnwalkable`, `rebuilt`, `checkerOf`, and `compileHoldPlan`; `Migration.run`, `upcastCommand`, and `Compile.migration` thread read-once copies (`WholeCheck`/`taken`) and `foreignOf`, apply `HoldPlan`, and validate outputs.
- **H5 (`Schema.Redacted` & `MigrationWhy`):** Resolved. Secret-flow enforced in `Migration.make` (`when`, `ensures`, `transform`), `Migration.machine`, and `Sql.migration*`; `MigrationWhy` uses structured `WholeFailure`-aligned variants with paths truncated at redacted ancestors.
- **H6 (`Sql.migration*` Rule 1 soundness):** Resolved. `migrationPreflight` checks non-nullability, `kindRule`, `literalRules`, and `toCheck` on `transform(row)`; `migrationUpdate` and `migrationSelect` enforce the full `toSchema` fit screen atomically in `WHERE`.
- **H7 (`Prove.implies` Tier 3):** Resolved. Uses a dedicated `AbstractCheck.checkImplies` returning `True | Unknown` (never `Expr.implies` / un-replayed `False`), escalating to Z3 `refute` with `holdsOf(antecedent) && !holdsOf(consequent)` replay.
- **M1–M6 & L1–L3:** All cleanly resolved (`Prove.roundTrip` equality/absence/`SupUp`/`SupDown` semantics; exact-origin `client`/`answer`/`internal` + `upcast` `supplied` + `ReadonlyMap` lookup; `diffDirection` `schemas` map + `'migration'` support; Rule 26 `redactedFlow.ts` extraction, `migrationHash.ts` in Readers, `upcastCommand` in `historyMigrate.ts`; `Migration.carry` `OptionalKeysOf` + `omitNull` verified at `ops/rec.ts:90-92`; `domains.reversibleMigrationContract` + `EvidenceStore` caching boundaries; `compose`/`machine` schema matching; `migrationMachine.ts` split; `rebuilt` slices in `Prove.implies`).

No new regressions introduced. Design is approved to proceed to Phase 1 implementation.
