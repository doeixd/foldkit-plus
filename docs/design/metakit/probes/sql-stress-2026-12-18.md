# SQL stress: every SQL door against the reference (2026-12-18)

- **Kind:** stress suite (seeded, counted, shrinking), asked for by the maintainer; the suite is the deliverable, this file is its report. No source was changed.
- **Tree:** `5fe331727` plus other sessions' uncommitted edits to `packages/metakit/src` (`ops/eval.ts`, `stateCopy*`, `lowered*`, `compile*`, `writeHoldsOf.ts`, and, during the run, `sqlBuilders.ts`, `sqlExact.ts`, `sqlOperators.ts`, `sqlPipeline.ts`, `sqlTemplate.ts`). Twice an in-progress edit broke evaluation itself (`copyUndeclared is not a function`) for a few minutes; every result below is from a run where the reference evaluated.
- **Reference:** `Expr.evalResult` over the rows each driver reads back; `Transition.step`; `Rows.evaluate`; `Schema.is` of the value a stored row decodes to.
- **Databases:** Postgres 18.6 (PGlite 0.5.11) and SQLite 3.53.4 (`node:sqlite` on Node 22.23, CI's Node) and 3.53.3 (Node 26.5).
- **Doors:** `Sql.toWhere`, `Sql.toValue`, `Sql.toCheck`, `Sql.toUpdate`, `Sql.toKeyedUpdate`, `RowsSql.toSql`, `Drizzle.toWhere`, `Drizzle.toCheck`, `Drizzle.toUpdate`.

## The suite

| File | What it holds to what |
| --- | --- |
| `test/support/sqlStress.ts` | The generator and harness: one row Schema with a column of each kind a term compares; seeded rows per dialect from row 78's shapes; terms as data (`NumSpec`, `TxtSpec`, `BoolSpec`) built over any accessor of the row, so a disagreement shrinks; storage, read-back and comparison. |
| `test/sql-stress-where-value.test.ts` | `Sql.toWhere`, `Drizzle.toWhere`, `Sql.toValue` against evaluation of the read-back rows. Each disagreement is shrunk to the smallest term that still disagrees on its row and must be a `known` entry; each known entry replays from its own row. |
| `test/sql-stress-check.test.ts` | `Sql.toCheck`, `Drizzle.toCheck`: every candidate stored form inserted under the `CHECK`; stored exactly when it decodes to a value `Schema.is` admits. |
| `test/sql-stress-update.test.ts` | `Sql.toUpdate`, `Drizzle.toUpdate` (each row after one `UPDATE` against `Transition.step`), `Sql.toKeyedUpdate` (a composite-key list), `RowsSql.toSql` (value and refusal against `Rows.evaluate`). |
| `test/sql-stress-columns.test.ts` | Postgres `uuid` and enum columns through `Sql.toWhere` and `Drizzle.toWhere`; the key related rows are joined on (`Relation.count`, `any`, `every`, `sum`) under folding and ICU collations. |
| `test/sql-stress-limits.test.ts` | Membership lists at each dialect's binding limit and one past it; deep terms (time, depth limits, the stack); reserved, quote-heavy and colliding names; 1 MB text; 600 columns; the terms SQL must refuse by name. `SQL_STRESS_BIG=1` adds 100,000 rows per dialect. |
| `test/sql-stress.mutations.ts` | Mutations of the SQL source the suite must kill. |

Every disagreement is recorded as a known failure keyed by an id (`SS-…`), asserted to still reproduce, so the suite is green today and fails when a finding is fixed (delete the entry then). No assertion states a wrong answer as right; no test casts.

### Seeds, counts, runtime

Seed `20261218` throughout (offsets per file). Default run, Node 22, one file at a time: where-value about 14 s, check about 5 s, update about 9 s, columns about 4 s, limits about 18 s (the 65,535-parameter statements are most of it); about 50 s for the suite one file at a time, 18 s with Vitest's files in parallel. It passes on Node 22 and Node 26. `SQL_STRESS_REPORT=1` prints, per door and dialect, what lowered, every refusal by reason, the refusing rows and the shape counts.

What each door was asked, per dialect (Postgres / SQLite), and how much of it lowered; a term or Schema not lowered was refused by name (`SQL_STRESS_REPORT=1` lists each reason), and none threw except SS-L2's deep terms.

| Door | Asked | Lowered and compared | Rows each was compared on |
| --- | --- | --- | --- |
| `Sql.toWhere`, `Drizzle.toWhere` | 920 / 965 predicates: 480 / 525 from the one-operation grid, 440 random (220 and their negations) | 676 / 659 each (244 / 306 refused, in 30 / 32 reasons) | 72 |
| `Sql.toValue` | 1,170 / 1,215 terms: the predicates, 15 + 15 grid and 110 + 110 random numbers and texts | 797 / 769 (373 / 446 refused, in 35 reasons) | 72 |
| `Sql.toUpdate`, `Drizzle.toUpdate` | 60 transitions each | 54 of 120 lowerings | 48 (each row stepped; 562 / 564 row-steps refused, so left as they were) |
| `Sql.toKeyedUpdate` | 40 patches of a 24-row keyed table | 40 | the whole table after each |
| `RowsSql.toSql` | 80 aggregates (sum, count, min, max, any, every) | 33 (the rest refused when built or lowered) | 48; 2 / 5 totals refused |
| `Sql.toCheck`, `Drizzle.toCheck` | 166 Schemas each (160 generated, 6 whole-row) | 288 of 332 | every candidate of the kind (6 to 25 per Schema) |
| Postgres `uuid`, enum | 14 terms × 2 doors | all | 3 |
| Related rows | 4 predicates × 2 doors × 2 dialects | all | 6 parents, 12 lines |
| Limits | lists at and past the binding limit (numbers and text, both `WHERE` doors), `Bool.and` chains 1,000 and 2,500 deep, `Num.add` chains and balanced trees 250 and 1,000, 14 named-refusal terms, 600 columns | | |

Term depth is 1 to 4 (writes 1 to 3). The refusing rows a `WHERE` dropped: 324 row evaluations on Postgres, 1,860 on SQLite (its NUL text refuses more).

### Shapes (rule 24)

Each file counts the shapes it draws and fails on one drawn zero times.

- **where-value**, per dialect: `controlText`, `loneSurrogate`, `pastSafeRange`, `tinyFloat`, `nullContainer`, `narrowColumn`, `negatedFactor`, `targetColumn` (a field named `value`), `absentAncestor` (from `boundaryShapes`: a field read under a null struct), `caseOnlyLiterals` (`open`/`Open` in a `NOCASE` or ICU column), `computedIndex`, `computedBooleanNeedle`, `nonFiniteNeedle`, `untakenBranch`; Postgres adds `offsetArray` (a third of the rows' arrays start at 0, 2 or -3); SQLite adds `untypedNegativeZero` (`x` has no declared type) and `matchRecordNul`.
- **check**: `schemaRule`, `pastSafeRange` (its Schemas), `caseOnlyLiterals`, `optionField`, `nullOntoHeldKey`, `absentAncestor`; composition rows `refinedRootSchema`, `effectDataInStep`.
- **update**: composition rows `compositeKeyEach`, `compositeKeyObservedKept` (the keyed table).
- **limits**: `delimiterKey` (`p.q`, `p_q`, `p.q` nested, `$`), `mixedArms`, `structRead`, `listOfLists`, `calendarEnds`.
- **Not drawn, and why:** `paddedText` and `unreadParameter` are drawn by `sql-column-forms.test.ts` (#855, #856) and were not redrawn. `boundaryShapes` other than `absentAncestor` do not reach SQL (`test/support/shapes.ts`, `sqlBoundary`, says why for each). `redactedMigration` and `redactedCheckpoint` have no SQL door. `recordThroughCombinator` is refused by SQL (`rec.get` of an expression is not lowered; SS-R1).

## Findings

Severity as the brief set it: **High** is a wrong answer, a check that stores what `Schema.is` refuses, or a total that skips a refusal; **Medium** is an unnamed refusal, a raise or crash, a limit not refused by name, or non-linear lowering; **Low** the rest.

**5 High, 6 Medium, 4 Low.** Every finding below is a `known` entry of the suite, replayed on every run.

### SS-K1 (High). A Postgres `uuid` column equals text the driver never reads from it

- **Doors:** `Sql.toWhere` and `Drizzle.toWhere` (which sees the column is `uuid(...)` and lowers it anyway); `Eq.equals`, `Eq.among`, `Eq.is`.
- **Replay** (`sql-stress-columns.test.ts`): `CREATE TABLE "typed" ("id" bigint, "u" uuid, "k" "mood")`, a row `u = 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'`; `Eq.equals(row.u, 'B0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11')`. SQL keeps the row; the driver reads the column as the lowercase text, and evaluation of that row gives `false`.
- **Why:** `exactValue` (`sqlExact.ts`) pins a bound text value `COLLATE "C"`, and Postgres drops the clause beside a `uuid` column, as `targets.md` says ("which then compares as before"). But a `uuid` compares as a 128-bit value, case-blind, so "as before" is not by code point.
- **Rules:** 1, 2, 24. **Class:** #855's (H1): the lowering assumes how a column compares. `targets.md` names `uuid` as a column the pin is dropped for, so the contract states the case and gets it wrong.

### SS-K3 (High). A Postgres enum column orders by its declaration

- **Doors:** `Sql.toWhere`, `Drizzle.toWhere` (`pgEnum`); `Str.lt`, `Str.gt` (and `lte`, `gte`).
- **Replay:** `CREATE TYPE "mood" AS ENUM ('open', 'closed', 'Open')`, rows `open`, `closed`, `Open`. `Str.lt(row.k, 'closed')`: evaluation keeps `Open` (`O` < `c`), SQL keeps `open` (declared before `closed`). `Str.gt(row.k, 'Open')`: evaluation keeps `open` and `closed`, SQL keeps nothing.
- **Rules:** 1, 2, 24. **Class:** #855's. Equality and membership on the enum agree; only ordering is wrong, and `targets.md` says the enum "compares as before".

### SS-C1 (High). `toCheck` stores a present struct under `NullOr` whose never-null field is null

- **Doors:** `Sql.toCheck`, `Drizzle.toCheck`, both dialects.
- **Replay** (`sql-stress-check.test.ts`, "a struct under NullOr whose field is checked"): `Schema.Struct({ o: Schema.NullOr(Schema.Struct({ x: Int > 0, y: Schema.Int })) })` on columns `o_x`, `o_y`; the row `(1, NULL)` is stored. SQL reads `o` as present (its witness column `o_x` is not null, `sqlPresence.ts`), so the row is `{ o: { x: 1, y: null } }`, which `Schema.is` refuses.
- **Why not the table's:** `toCheck`'s contract leaves null to `NOT NULL`, but neither column can be `NOT NULL`: both are null where `o` is. Only the `CHECK` can say "`o_y` is null only with `o_x`", and it does not.
- **Rules:** 1, 2. **Class:** absence of a flattened struct, read by one funnel (`presence`) for `WHERE` but not stated by `toCheck`.

### SS-C2 (High). On SQLite, a `Schema.Number` column's `CHECK` stores text

- **Doors:** `Sql.toCheck`, `Drizzle.toCheck`, SQLite; `Schema.Number` and `NullOr(Schema.Number)`.
- **Replay:** a column with no declared type under `CHECK (TRUE)` stores `'x'`, which `Schema.is` refuses.
- **Class:** the 2026-12-18 review's L1, fixed for `Schema.Boolean` only: whether a kind is checked depends on whether Effect spells it as a refinement (`Schema.Int` is checked through `isInt`; `Schema.Number` is not). Postgres types its columns, so only SQLite stores it. The suite stored no text in a `Schema.String` column with no type, nor text in a numeric literal set's column; a census of those kinds belongs with the fix.

### SS-V1 (High, narrow). On SQLite, `Arr.at` of a text list gives three U+FFFD for one lone surrogate

- **Door:** `Sql.toValue`, SQLite; `Arr.at(row.tags, 0)` and `Arr.at(row.tags, 1)`.
- **Replay:** `tags` stored as `JSON.stringify(['\ud800', 'a\udc00b'])`, which writes each lone surrogate as a `\ud800` escape. `json_extract("tags", '$[0]')` decodes the escape to the three bytes `ED A0 80`, which the driver reads as three U+FFFD; evaluation reads one (`semantics.md`, "Text normalization"; `toValue`'s documentation).
- **Rules:** 1, 24 (row 78's `loneSurrogate` names this list form). **Class:** a value read out of a list column, where `Arr.has` screens it (its `GLOB` fallback) and `Arr.at` does not.

### SS-K2 (Medium). Text a `uuid` or an enum cannot hold, and a text function of a `uuid`, raise

- **Doors:** `Sql.toWhere`, `Drizzle.toWhere`, Postgres.
- **Replay:** `Eq.equals(row.u, 'x')` raises `invalid input syntax for type uuid`; `Str.lt(row.k, 'm')` raises `invalid input value for enum mood`; `Str.startsWith(row.u, 'b0')` raises `function left(uuid, integer) does not exist`; `Str.len(row.u)` raises `function char_length(uuid) does not exist`. Evaluation answers each.
- **Rule:** 3 (refuse by name, do not raise). `Drizzle.*` sees the column types and could refuse them by name, as it does `char(n)` and `citext`.

### SS-J1 (Medium). Related rows joined on two text keys of different collations raise on Postgres

- **Doors:** `Sql.toWhere`, `Drizzle.toWhere`; `Relation.count`, `any`, `every`, `sum`.
- **Replay:** `owners.id text COLLATE "unicode"`, `lines.owner text COLLATE "und-x-icu"`, both deterministic, so inside `targets.md`'s contract. The subquery's `"__rel_0"."owner" = "owners"."id"` raises `could not determine which collation to use for string comparison` (or `… hashing`).
- **Contrast:** SQLite pins the same key `COLLATE BINARY`, and its `NOCASE` and `RTRIM` keys join as evaluation does (tested, agrees). Postgres pins nothing between two columns (`targets.md`: "Two columns compared with each other are not pinned"), which is sound when both share a collation and raises when they do not.
- **Rule:** 3. **Class:** #855's, at a join key.

### SS-L1 (Medium). A term deeper than SQLite parses is lowered, and the database raises

- **Door:** `Sql.toWhere`, SQLite. `Bool.and` nested 1,000 deep on its left lowers; SQLite raises `Expression tree is too large (maximum depth 1000)` (`SQLITE_MAX_EXPR_DEPTH`). The binding limit is refused by name (`PARAMETER_LIMIT`); the depth limit is not.
- **Rule:** 3; the brief's "a limit not refused by name". Postgres runs the same statement and agrees.

### SS-L2 (Medium). A term 2,000 deep throws `RangeError` out of `Sql.toWhere` and `Drizzle.toWhere`

- **Replay:** `Bool.and` nested 2,500 deep (on Node 22 the first depth that throws is about 2,000): the stack overflows in `passes/bottomUp.ts` (`rewrite`) and `sqlLowering.ts` (`contextAt`, `lowerAt`), past the `Result`.
- **Rule:** 3 (a door returns its refusal). The 2026-12-18 review's M2 made `env` reading iterative; the lowering of the term is still recursive. On Node 26 the exhausted stack surfaces as `TypeError: undefined is not a function`, which hides the cause. Evaluation itself throws past about 4,000 (outside these readers).

### SS-L3 (Medium). Lowering a deep sum takes time quadratic in its depth

- **Door:** `Sql.toWhere` (and so every door on the same lowering), both dialects.
- **Measure** (Node 22, fastest of five): `Ord.gt(Num.add(…Num.add(row.n, 1)…, 1), 0)` nested 125, 250, 500, 1,000, 1,500 deep lowers in 9, 32, 121, 494, 1,271 ms on SQLite and 14, 52, 201, 941, 2,653 ms on Postgres: each doubling about four times the time. A `Bool.and` chain grows about 2.3 times per doubling (92 ms at 1,000 deep, 196 ms at 1,500); a balanced `Bool.and` of 1,000 comparisons lowers in about 20 ms, near linear.
- **Class:** work repeated per level over the whole subtree beneath it; the likely places are the per-operand facts asked at each arithmetic node (`safeOperand`'s `isSafeBounded`, `operandScreens`' `mayHoldNul` and `mayBeNaN`, `normalizeNegativeZero`'s `isAlwaysInteger`), each a walk of the operand. Not confirmed by profiling.
- **Rule:** the brief's "non-linear lowering"; the dogfood performance rule (no derivation repeated per node of what depends only on the subtree).

### SS-C3 (Medium). `toCheck` of `BigDecimal` and `DateTimeUtc` states nothing and names nothing

- **Doors:** `Sql.toCheck`, `Drizzle.toCheck`, both dialects. The `CHECK` is `CHECK (TRUE)`: `'not a number'` and `'yesterday'` are stored though they decode to nothing. `toCheck` promises that a check SQL cannot state is "a failure naming each one"; the encoding is not named in `omitted` either.
- **Class:** SS-C2's (a kind not stated), for a transformation rather than a refinement.

### Low

- **SS-T1. `Expr.match` and `Expr.matchOrElse` cannot be called in code generic in its environment.** Their result's environment is `E & UnionToIntersection<E>`, which does not reduce to `E` while `E` is a type parameter, so a term builder generic over the row accessor (`num<E>(spec, r)`) does not compile. The suite passes the Match terms in per environment (`Matches<E>`, `support/sqlStress.ts`) rather than casting.
- **SS-R1. `Str.len(Rec.get(row.addr, a => a.city))` is refused for the wrong reason.** The message is "the kind of operand `rec.get` is not known from its Schema"; the reason is the one `rec.get` gives alone ("a field read off a record expression is not lowered to SQL"). The 2026-12-18 review's L2 class (rules 3 and 9). It is also why `recordThroughCombinator` has no SQL comparison.
- **SS-M1. `Expr.matchOrElse` throws when built on a label holding a NUL**, "which Postgres cannot store", whatever the target: a SQLite or JavaScript caller cannot write the term.
- **SS-N1 (the driver, not a reader). `node:sqlite` before Node 26 cuts text at a NUL when it reads it.** On Node 22 (CI's) `'a\0b'` reads back as `'a'`; the database holds the whole text and the lowerings screen it. The suite reads SQLite text as bytes (`CAST(… AS BLOB)`); any test that compares SQLite text through the driver on Node 22 meets this. Worth a line in `docs/agents/traps-data-and-sql.md`.

### Not counted

- In the working tree during this run, another session's uncommitted edit made a Postgres text membership bind each candidate twice (`("s" IN ($1, $2)) AND ("s" IN ($3 COLLATE "C", $4 COLLATE "C"))`, an index-usable prefilter), which halves the list a statement can take. It is refused by name past the limit, and the limits test sizes its lists from the lowering's own count, so it holds either way.
- `Rows.sum` throws when built on a contribution it cannot show integral (documented); the suite counts it as a refusal.

### Agreement

Apart from the above, no disagreement: 676 (Postgres) and 659 (SQLite) lowered predicates through each `WHERE` door and 797 and 769 lowered values, each over 72 rows, including 324 and 1,860 row evaluations that refused (every one dropped under the predicate and under its negation); every transition `UPDATE`, keyed patch and aggregate that lowered; and every `CHECK` but SS-C1 to SS-C3.

## Mutations killed

`pnpm mutate packages/metakit/test/sql-stress.mutations.ts`: **9 of 9 killed.**

| Mutation | Killed by |
| --- | --- |
| text compares by the column's collation (`exactCollation` returns nothing) | where-value, both dialects (ICU, `NOCASE`, `RTRIM` columns) |
| a Postgres position counts from 1, not `array_lower` | where-value, Postgres |
| a number read as a value keeps `-0` (`normalizeNegativeZero`) | where-value, Postgres |
| `str.trim` takes only the space on Postgres | where-value, Postgres (the one-operation grid; the random terms alone let it survive, which is why the grid is there) |
| SQLite text with a NUL is not screened (`operandScreens`) | where-value, SQLite |
| an `Int`'s `CHECK` states no integer | check, SQLite |
| a statement past the binding limit is not refused (`sqlText.ts`) | limits, both dialects |
| an `UPDATE` writes a row whose step refuses (`updateGuard`) | update, both dialects |
| a total skips a row whose contribution refuses (`RowsSql.toSql`) | update, both dialects |

The brief's example "skip the binding-limit refusal" is the seventh; "drop the array_lower offset", "drop the exact collation" and "skip the -0 normalisation" are the first three.

## What this could not cover

- **A nondeterministic collation and `citext` on Postgres.** PGlite applies a deterministic ICU collation to ordering (`'a' < 'B' COLLATE "und-x-icu"` is true, so the main table's `s` and `t` columns are ICU-collated and the pinned comparisons are tested against it), but not a nondeterministic one to equality, and loads no `citext`. A libc collation (`en_US`) is present and compares as `C`. Both need a real Postgres.
- **Stored statements, migrations, readiness.** `@doeixd/metakit/sql/stored`, `Sql.migration*` and `Graph.queryReadiness` were not driven.
- **List folds over a list column and `Arr.at` at a computed index.** Every one is refused by name (counted in the report), so nothing is compared.
- **`Rec.get` of a record expression**, and so `recordThroughCombinator`: refused (SS-R1).
- **A relation with a composite foreign key**: `Relation.make` takes one key field; composite keys were driven through `Sql.toKeyedUpdate` only.
- **`Option` fields in a `WHERE`** (`Schema.Option`, `OptionFromNullOr`): only through `toCheck`.
- **100,000 rows** run only with `SQL_STRESS_BIG=1`. Run once for this report (Node 22): 40 generated predicates per dialect over 100,000 stored rows, every lowered one agreeing with evaluation of the 100,000 rows read back; 131 s for both dialects, most of it storing the rows one statement at a time on PGlite.
