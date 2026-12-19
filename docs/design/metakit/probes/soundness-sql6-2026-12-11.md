# Soundness review: the SQL and Drizzle readers, round 6 (fresh, after fixes)

- **Date:** 2026-12-11
- **Reviewed at:** `a5cf37b2f`
- **Reviewers:** Codex gpt-6.3-astra (started the pass and wrote the first probes) and Claude (finished it).
- **Kind:** soundness review (`reviews.md`). It asks one question: is there an input on which a claim the code makes is false? It reports no design or style findings.
- **Area:** `Sql.toWhere`, `Sql.toValue`, `Sql.toUpdate`, `Sql.toKeyedTable`, `Sql.toKeyWhere`, `Sql.toKeyedUpdate`, `Sql.toCheck`, `Sql.toCheckExact`, `Drizzle.toWhere`, `Drizzle.toUpdate` and `Drizzle.toCheck`, on SQLite (`node:sqlite`) and Postgres (PGlite).
- **Probes:** `packages/metakit/.rsound-sql6/`, each run alone with `npx tsx` from `packages/metakit`. `highs.ts` reproduces every High below.
- **Result:** **4 Highs.** The generated searches made 479,799 row-level comparisons and 5,156 checks that no value appears in SQL text. They found no counterexample. All four Highs come from the targeted probes.

## Highs

### H1. A field whose Schema admits null (`Schema.Unknown`, `Schema.Any`, `Schema.Void`) is taken as a nullable struct's presence column

- **Claim broken:** lowered SQL agrees with evaluation, and `Sql.toUpdate` and `Drizzle.toUpdate` write what `Transition.step` writes.
- **Minimal counterexample:** `Row = Struct({ id: Int, obj: NullOr(Struct({ a: Unknown, n: Int })) })`. The value is `{ id: 1, obj: { a: null, n: 1 } }`, stored as `obj_a = NULL, obj_n = 1`.
  - `Opt.isNone(row.obj)` evaluates to `false`. `Sql.toWhere` and `Drizzle.toWhere` select the row on both dialects, because the presence test is `"obj_a" IS NULL`.
  - A transition `T.set(state.obj.n, 2)` steps to `obj.n = 2`. `Sql.toUpdate` lowers to `UPDATE "h1" SET "obj_n" = … WHERE … AND NOT COALESCE(("obj_a" IS NULL), FALSE)`, which leaves `obj_n = 1`. `Drizzle.toUpdate` does the same.
  - `S.Any` and `S.Void` behave the same. When the field is `S.optionalKey`, `S.Option`, `S.NullOr` or `S.suspend(() => S.NullOr(…))`, the probe agrees: the witness moves to `obj_n`.
- **Cause:** `packages/metakit/src/sqlPresence.ts:41`. `presence` skips a field only when `mayHoldNoValue(field.type)` is true. That reads `absenceOf(ast).mayBeAbsent` (`src/absence.ts:41-55`), which counts only explicit `Null`, `Undefined`, optional and `Option` members. An `Unknown`, `Any` or `Void` AST admits null or undefined but has none of those members.
- **Fix:** take as a witness only a field whose Schema cannot hold null or undefined. Either make `absenceOf`'s `admitsNull` and `admitsUndefined` true for `Unknown`, `Any` and `Void` (and for any AST that admits them), or have `presence` require a positive kind (string, number, boolean, literal, struct) in place of "not marked absent".
- **Fixed in `984f2a8f4`:** `presence` takes a field only where it is not marked absent and every member is a positive kind (string, number, boolean, bigint, literal, template literal, enum, list, struct). `absenceOf` is unchanged, so its other readers keep their answers. A struct with no such field is refused. Test: `test/soundness-sql6.test.ts` (H1); mutations in `soundness-sql6.mutations.ts`.

### H2. Two union tags that differ only by a lone surrogate: the step tells them apart, the database does not

- **Claim broken:** `Sql.toUpdate` and `Drizzle.toUpdate` write what `Transition.step` writes, or refuse.
- **Minimal counterexample:** `P = Union([Struct({ _tag: Literal('\ud800'), k: Int }), Struct({ _tag: Literal('\udc00'), j: Int })])` and `Row = Struct({ p: P })`. The value is `{ p: { _tag: '\udc00', j: 0 } }`. The table holds `p__tag` (the driver stores U+FFFD), `p_k = NULL` and `p_j = 0`.
  - A tag write `T.set(state.p._tag, '\ud800')`: the step refuses (`changes the variant of "p" from "\udc00" to "\ud800": write the whole value`). SQL lowers `… WHERE … AND NOT COALESCE((NOT COALESCE("p__tag" = ($3), FALSE)), FALSE)`. The parameter `'\ud800'` reaches the database as U+FFFD and equals the stored tag, so the update runs.
  - A field write `T.set(state.p.k, 5)`: the step refuses (`is a field of the variant "\ud800" only, and "p" holds the variant "\udc00"`). SQL's guard is `"p__tag" NOT IN ($3)`, which is false, so it writes `p_k = 5` into a row whose variant does not declare `k`.
  - Both dialects. Codex's first form of this case (tags `'�'` and `'\ud800'`) shows the same thing.
- **Cause:** `src/transitionStep.ts:173` and `:189` compare tags with `Object.is` on raw code units. `src/sqlStatements.ts:243` (`emitTagWrite`) and `:262` (`emitAllowedTags`) compare in the database, which holds each lone surrogate as U+FFFD (`nodeText.ts:27`). Evaluation also reads text that way. Tags that collapse together under that mapping are one tag to SQL and two to the step.
- **Fix:** make the step compare tags as evaluation and SQL do, through `Node.wellFormed` or `Node.textIdentity`. Alternatively, have every SQL write under a union whose tag literals are not all distinct after `wellFormed` refuse with `SqlUnsupportedError`. The first fix keeps every reader on one identity of text.
- **Fixed in `984f2a8f4`, by the second fix:** a SQL write under a union whose string tags are one text after `Node.wellFormed` is refused (`SqlUnsupportedError` naming both tags), in `Sql.toUpdate` and `Drizzle.toUpdate`. The first fix is not sound: comparing by `wellFormed`, the step would write `'\ud800'` over a held `'\udc00'`, or `k` into the `'\udc00'` variant, and produce a state the Schema refuses. The tags are distinct values, so the step, Compile's lowered step (`loweredStep.ts`) and `Machine.each`'s step (`machineEachFold.ts`), which all compare with `Object.is`, stay as they are and agree. Where the tags stay distinct after `wellFormed`, a well-typed write's value is one of them, so raw and well-formed equality agree and SQL lowers as before.

### H3. A `Machine.each` fold in an emit is never lowered, so its refusal is lost (#756 bypass)

- **Claim broken:** `Sql.toUpdate` and `Drizzle.toUpdate` write what `Transition.step` writes, or refuse. Also #756: SQL lowers no fold other than a kernel fold.
- **Minimal counterexample:** `Row = Struct({ items: Array(Struct({ id: Int })), n: Int })`. The value is `{ items: [{ id: 1 }, { id: 1 }], n: 0 }`. `owned` is `Arr.any(items, c => Expr.when(Eq.is(c.id, 1), { then: true, else: false }))` with its fold replaced by `eachGuardFold('id')`, which is `Machine.each`'s guard. The transition is `apply: [T.set(state.n, 1)]` with `emits: [T.emit('Seen', { x: owned })]`.
  - The step refuses with `duplicate-key`.
  - `Sql.toUpdate` gives `UPDATE "h3" SET "n" = … WHERE ?` and writes `n = 1`. `Drizzle.toUpdate` also lowers it. Both dialects.
  - The emit's `when` does the same: `T.emit('Seen', { x: 1 }, { when: owned })`.
  - The same term in a write value, in `transition.when`, or in `Sql.toWhere`, `Sql.toValue` or `Drizzle.toWhere` (alone, or under `or`, `and`, `isNone`, `when` or `eq`) is refused by `foldRefusal` as #756 intends.
- **Cause:** `lowerStep` (`src/sqlStatements.ts:712-738`) lowers an emit's fields and `when` only through `lowerRefusal`, which stops early where `mayRefuse` (`src/passes/shape.ts:101`) is false. `mayRefuse` first asks `cannotRefuse` (`src/ops/kind.ts:124`). For a `Rows` node, that asks `foldCannotRefuse` (`src/ops/kind.ts:263-268`), which reads only `rows.fold.id === 'any' | 'every'` and never the fold's owner. An owned `any` whose body cannot refuse is therefore "cannot refuse", and the term never reaches `relatedRows` and its `foldRefusal` (`src/sqlRelatedRows.ts:24`).
- **Fix:** have `foldCannotRefuse` return false when `Node.ownerOf(rows.fold)` or `Node.unknownFold(rows)` is some. That fixes every reader of the Shape fact, not only SQL. As defence in depth, have `lowerStep` run `foldRefusal` over every `Rows` node in an emit's fields and `when`.
- **Fixed in `984f2a8f4`:** `foldCannotRefuse` is false where `Node.ownerOf(rows.fold)` or `Node.unknownFold(rows)` is some, which also corrects `cannotRefuse` and the partial judge (`ops/judge.ts`). `lowerStep` runs `foldRefusalIn` (`sqlRelatedRows.ts`), `foldRefusal` over every `Rows` node of the guard, the writes and each emit's fields and `when`. Since the first change, the second refuses nothing the first does not (its mutation survives, declared).

### H4. A self-relation on a table named `__rel_0`: the subquery's alias hides the outer table

- **Claim broken:** lowered SQL agrees with evaluation (folds over related rows).
- **Minimal counterexample:** `Row = Struct({ id: Int, parent: Int })` and `L = Relation.make('children', Row)`. The term is `Eq.is(Relation.count(row, L), 0)` over table `__rel_0`, which holds `(1, 0)` and `(2, 1)`, with `relations: [[L, { table: '__rel_0', foreignKey: 'parent' }]]`.
  - Evaluation over whole slots gives row 1 `false` (it has one child) and row 2 `true`.
  - `Sql.toWhere` renders `(SELECT COUNT(*) FROM "__rel_0" AS "__rel_0" WHERE "__rel_0"."parent" = "__rel_0"."id") …`. That compares each child with itself, so it selects ids `[1, 2]`. `Drizzle.toWhere` does the same. Both dialects.
- **Cause:** `src/sqlText.ts:166-167`: `const alias = selfRef ? `__rel_${aliasCount++}` : related.table`, with the outer table written as `quoteIdent(outer)` at `:186`. When the outer table's name equals the generated alias, the inner `FROM … AS` hides it. The Drizzle renderer names its alias the same way (`src/drizzle.ts:194`).
- **Fix:** pick an alias that is not the outer table's name (and not any table named in the statement). Loop `aliasCount` until the name differs, or alias the outer table as well.
- **Fixed in `984f2a8f4`:** `selfAliases` (`sqlRender.ts`) gives `__rel_0` on, skipping the outer table's name and every related table's, for both `sqlText.ts` and `drizzle.ts`.

### H5. A CHECK wrote no rule for a literal type (the coordinator's decision to count it)

- **Claim broken:** `Sql.toCheckExact` with `omitted: []` stands for the whole Schema. `S.Literals(['a', 'b'])`, `S.Literal` and `S.Enum` gave `CHECK (TRUE)` with `omitted: []` (see "Checks" below).
- **Fixed in `984f2a8f4`:** `literalRules` (`sqlCheckExact.ts`) adds a rule for each column whose members are all literals of one kind: `Eq.in` of them, with null among them where the column may be null, written inline as `IN (...)` with CHECK's documented quoting. It names in `omitted` a literal it cannot write: one beside a member of another kind, of mixed kinds, or inside a list or a union of structs. `Sql.toCheck` and `Drizzle.toCheck` take the same rules (`toCheck` has no `omitted`; its literal columns are written, not left out).

## What held, and over how many cases

**Generated search, flat rows** (`gen.ts`, seeds 1 to 6, 1,938 terms, 320,945 comparisons, 0 mismatches):

- **Terms** of depth up to 4 over `Num.add/sub/mul/neg/min/max/abs/div/rem` (all five rounding modes; `onZero` set to `null` and to `refuse`), `Opt.getOrElse/isNone/isSome`, `Ord.lt/gte`, `Eq.is/equals/among`, `Bool.and/or/not`, `Str.concat/lowerAscii/upperAscii/trim/len/startsWith/endsWith/contains/lt/gte`, `Expr.when`, `Expr.match`, and `Time.addDays/addMonths/daysBetween/startOfMonth/overlaps`.
- **Rows** (49 per dialect, all Schema-valid):
  - integers at ±MAX_SAFE, ±2^31 and MAX_SAFE−1;
  - floats with `-0`, `1e308` and `-1e-300`;
  - text: NUL (SQLite only), a lone surrogate, astral characters, the private-use ``, case pairs, spaces, `%_`, and the hostile strings `O'Brien`, `x';--`, `/*c*/`, `a\b`, `semi;colon` and `q"uote`;
  - null in every nullable column;
  - days at the calendar's ends.
- **Readers compared** with `Expr.evalResult` row by row: `Sql.toValue` (a refusal must come back as NULL or a database error, as its doc says), and `Sql.toWhere` and `Drizzle.toWhere` (a refused row must never be selected). The search also checked that `Sql.toWhere` and `Drizzle.toWhere` refuse the same terms.
- **Refusals:** 786 lowerings were refused, and 4,587 rows where evaluation refuses were not selected, as the doc allows.

**Generated search, related rows** (`genrel.ts`, seeds 7 to 10, 960 terms, 158,854 comparisons, 0 mismatches):

- **Folds:** `Relation.any/every/count/sum/min/max`, with and without a test, with bodies that may refuse (a division by a child's column) and with NULL, MAX_SAFE, `±1e308` and lone-surrogate children. The folds appear bare and under `isNone`, `Eq.is`, `Ord.gt`, `not` and `when`.
- **Data:** 30 to 40 parents, each with 0 to 4 children, compared with evaluation over whole slots on `Sql.toWhere`, `Sql.toValue` and `Drizzle.toWhere`.
- **Missing and partial slots:** `related.ts` checked these. A row with no slot evaluates folds to null, and one with `whole: false` refuses. SQL reads the table, where the slot is always whole, so its input is the whole-slot environment, and it agreed with that on 0, 1 and 2 children, all-null children included.

**Updates and keyed lists:**

- **#756 refusal:** an owned fold is refused in `Sql.toWhere`, `Sql.toValue`, `Drizzle.toWhere`, a write value and `transition.when` (`owned.ts`, `owned3.ts`, `related.ts`, 6 enclosing shapes × 2 dialects). The one exception is H3.
- **`e6e027aa4`:** `Sql.toKeyedUpdate` refuses a write to a key part. Writes to a non-key column agreed with the step for tuple keys and `Key.by` struct keys whose select order differs from the declared column order. That was 240 pinned writes, including the key value `z'\;--/*?*/`, and the SQL text never held it. `ORDER BY` agreed with `Key.order` over astral text, private-use text and case pairs (`key.ts`).
- **Presence fixes (`sqlPresence.ts`):** `optionalKey`, `Option`, `NullOr` and `suspend` fields agreed on `Opt.isNone` and on writes under a nullable struct (`presence.ts`). Codex flagged the Postgres update `SET "obj_n" = $1::bigint WHERE … NOT COALESCE(("obj_n" IS NULL), FALSE)` (the `optionalKey` case). It does not diverge: the step writes `obj.n = 2` where the struct is present, the SQL writes 2, and both leave the null struct's row alone. Only the `Unknown`, `Any` and `Void` witnesses diverge (H1).
- **Emits:** an emit's own refusal (a partial related slot in `updates.ts`) applies to evaluation only. The kernel folds over a list column in an emit were refused or agreed (`owned2.ts`).

**Checks** (`checks.ts`, `checkinline.ts`, `checklit.ts`, 12 + 3 + 8 Schemas × 2 dialects): wherever `omitted` was empty, `Sql.toCheckExact`, `Sql.toCheck` and `Drizzle.toCheck` accepted exactly the rows the Schema's checks accept. Where a check is not written, it is listed in `omitted`.

The CHECK clause is not written for the Schema's *type*: `S.Literals(['a', 'b'])`, `S.Literal`, `S.Enum` and `S.Boolean` give `CHECK (TRUE)` with `omitted: []`, so a text column accepts `'other'`. The docs promise "every rule", meaning Schema checks, not member types, so this is not counted as a High. If `toCheckExact` is meant to stand for the whole Schema, this is a fifth one.

**Parameter-only lowering:**

- **Statements:** from the emitters, every value in a statement goes through the renderer's `Value` piece, which pushes it as a bound parameter (`src/sqlText.ts:108-115`; Drizzle's `sql.param`, `src/drizzle.ts:154`).
- **DDL:** `inlineLiteral` (`src/sqlRender.ts:50`) is used only where `inline: true`, which is only `Sql.toCheckExact`/`toCheck` (`src/sql.ts:137`) and `Drizzle.toCheck` (`src/drizzle.ts:309`). DDL takes no parameters, as those functions' docs say. It doubles single quotes; the CHECK probes with quotes, backslashes, `--`, `/*` and `;` kept and accepted exactly the right rows.
- **Identifiers:** these go through `quoteIdent`, which doubles `"`.
- **Generated search:** 5,156 lowered statements from the generated search held none of the hostile literals in their text.

**Not searched this round:** declared sets (`Sets.of`) and `Drizzle.toCheck` beyond the shapes above.
