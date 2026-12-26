# Reader review: `Sql.toWhere`, `Sql.toValue`, `Sql.toCheck` (2026-12-18)

- **Kind:** reader review (`docs/design/metakit/reviews.md`), one reader per run (row 79).
- **Commit reviewed:** `ad034d3b80b143fb07e47ff725c75bc73d0c1580` (working tree carried other sessions' uncommitted edits to `ops/*`, `exprMatch.ts`, `exprTerms.ts`; none in `sql*.ts`).
- **Reference:** `Expr.evalResult` (`src/ops/eval.ts`); `Schema.is` for `toCheck`.
- **Databases:** Postgres (PGlite, `@electric-sql/pglite`) and SQLite (`node:sqlite` `DatabaseSync(':memory:')`), the harness of `test/sql-where-value-check-soundness.test.ts`.

## Run log (appended as each probe ran)

- **Baseline.** `npx vitest run packages/metakit/test/sql-where-value-check-soundness.test.ts`: 1 file, 8 tests passed. This file replays H1 to H4 of the 2026-12-15 review on both databases.
- **zz-sql-1 (list folds over a list column).** `Arr.any`, `every`, `sum`, `min`, `max`, `count`, `the`, `find`, `countDistinct` over `Schema.Array(Number)` and `Schema.Array(String)`: every one refused by name on both dialects ("a list held in a column is not lowered to SQL"). `Arr.has` over `float8[]` holding `NaN`: agrees. A Postgres-side `Arr.has` mismatch was a fixture artifact (the Postgres row could not hold the NUL the JS row had) and is not counted.
- **zz-sql-2 (scalars, absence, names, opaque Schemas, SQLite NOCASE).** Agreement, or refusal by name, on: `Num.div` of `Schema.Number` (refused: needs integers), `Expr.matchOrElse`, `Eq.is`/`equals`/`among`, `Str.startsWith` on a SQLite `COLLATE NOCASE` column, `Opt.isNone` of a `NullOr` struct (presence column) and of its nullable child, `Opt.getOrElse` through it, fields named `value`, `select` and `q"x`, `Eq.equals` over `Schema.Unknown`, `Union([Number, String])` and `BigDecimal` (refused: kind not known). Postgres `toValue` of a `BigDecimal` path is refused (`-0` cannot be normalised); SQLite `toValue` of the same path answers the stored text (see M1). `Opt.isNone` over a `NaN` in `Schema.Unknown`: not counted, because SQLite stores `NaN` as NULL (a storage limit, not this reader).
- **zz-sql-3 (Postgres column semantics, array bounds, lone surrogate, SQLite `-0`).** Findings H1 (bpchar), H2 (array lower bound) and M1 (SQLite `-0`). The ICU case-insensitive collation case agreed, but zz-sql-4 showed it says nothing (see "Not covered"). A lone surrogate literal against a stored `U+FFFD` agrees.
- **zz-sql-4 (PGlite ICU).** `SELECT 'A' = 'a' COLLATE ci` returns `false` on PGlite 0.5.11 (PostgreSQL 18.6, wasm). PGlite creates the nondeterministic collation but does not apply it, so the zz-sql-3 ICU rows are vacuous.
- **zz-sql-5 (`toCheck` against `Schema.is`).** Agree: a literal set and an `Expr.refine` equality on a SQLite `NOCASE` column, both refusing `'A'`; a `NullOr` ancestor with a checked child (absent, failing, passing); a refinement through `Opt.getOrElse` and `Expr.when`; a refinement that reads NUL text (SQLite refuses the row); `optionalKey(Int)` at `1.5`, absent, and `2^53`; `Int` on a column with no declared type holding the text `'1'`; `Text.schema.check(isMaxCodePoints(2))` with astral characters; `Finite` holding `NaN` on Postgres; `-0`. The column collision `a_b` against `a.b` is refused by name. Mismatches: three on Postgres `char(n)` (H1). One on SQLite `Schema.Boolean` holding `2`, where `CHECK (TRUE)` stores it (L1).
- **zz-sql-6 (`Arr.at` edges; Drizzle door).** `Opt.getOrElse(Arr.at(list, 5 | -1), d)` is refused by name ("may refuse"). `Arr.at` of a list of lists, and `Arr.at` of `Arr.at`, are refused by name. `Eq.equals` and `Str.len` of `Arr.at(Array(String), 0)` agree on both databases, including an astral character and an empty list. `Drizzle.toWhere(Eq.equals(row.c, 'a'), pgTable(... char('c', { length: 3 })))` lowers to `("dz"."c" = $1)` and returns the row `{ c: 'a  ' }`. Evaluation of the same predicate on the row Drizzle returned is `false` (H1, at the door that has the column's type).
- **zz-sql-7 (a refusing predicate under each observation).** The predicate is `Str.startsWith(s, 'a')` over `'a\u0000'` on SQLite, and `Ord.gt(x, 0)` over `NaN` on Postgres. Each was run under `p`, `not p`, `p or not p`, `isNone p`, `isSome p`, `is p null`, `is p false`, `isNot p true`, `when(p, true, true)`, `getOrElse(p, true)`, `among(p, [false])`, `not among(p, [true])`, and a `matchOrElse` over `when(p, …)`, both as `WHERE` and as a value. All 156 comparisons agree; the refusing row is excluded in every case.
- **zz-sql-8 (struct-valued terms).** `Opt.isNone` agrees over `Option(Struct)`, `optionalKey(Struct)` and `optional(Struct)` stored flattened, and over their children. A struct read through `Expr.when` is refused by name. `Opt.getOrElse` of two structs, and `Eq.equals`/`Eq.is` of two structs, are refused, but the reason given is "kind not known from its Schema". `Eq.is(struct, null)` is refused although `Opt.isNone(struct)` lowers (L2).
- **zz-sql-9 (how the caller's `env` is read).** A getter on `input.n` is read twice. A symbol in a part of `env` the term never reads refuses the whole lowering. A 200,000-deep value in an unread part of `env` makes `Sql.toWhere` throw `RangeError: Maximum call stack size exceeded` instead of returning a `Result` (M2).
- **zz-sql-10 (SQLite `-0` through a declared Schema).** A `Schema.Number` or `Schema.Int` path in a column with no declared type holds `-0`. `toValue` returns `-0` where evaluation gives `0`. `Num.neg` and `Num.mul` are normalised (`+ 0`) (M1).

## Verdict

**2 High, 2 Medium, 2 Low.** All four Highs of the 2026-12-15 review still hold. Both new Highs are one class: the lowering assumes how a column compares and how its value is stored, and on Postgres nothing checks that assumption. SQLite has a check for the same class (`COLLATE BINARY`, pinned by `sqliteCollation`). Postgres pins its collation for ordering only.

## The 2026-12-15 Highs

| Previous | State | Evidence |
| --- | --- | --- |
| H1 `Arr.at` skips NaN and NUL screening | **holds** | `test/sql-where-value-check-soundness.test.ts` (H1 block) is green. zz-sql-3 shows the screen in the SQL text: `CASE WHEN (("nums")[1] = 'NaN'::float8) THEN NULL …`. zz-sql-6 shows the SQLite `instr(json_extract(…), char(0))` guard. `passes/shape.ts` `atElementMay` is the fix. |
| H2 `rows.reduce` lowers without a `rewritePolicy` | **holds** | Same file (H2 block) is green: refused with no policy and with an empty verified policy, lowered under `trusted`. |
| H3 `rows.reduce` skips the per-row NaN and NUL screen | **holds** | Same file (H3 block) is green on PGlite and SQLite. |
| H4 `toCheck` drops element checks inside collections | **holds** | Same file (H4 block) is green. Only `fd45009f7` addressed it; it moved the omission into `sqlCheckExact.ts`. |

The 2026-12-15 review missed a class. It probed `Arr.at` only for values the Schema rejects: NaN, and NUL that Postgres refuses to store. It did not ask whether the column itself compares or indexes the way evaluation does. H1 and H2 below are that class.

## Findings

### H1. A Postgres `char(n)` column: `toWhere`, `toValue` and `toCheck` answer by the padding-blind comparison

- **Severity:** High: a wrong answer from all three doors, and from `Drizzle.toWhere`, which can see the column's type and still lowers it.
- **Probes:** zz-sql-3 (`equals c a`, `len c`), zz-sql-5 (three `bpchar` rows), zz-sql-6 (Drizzle door). Source is in the appendix.
- **What happens.** Postgres pads a `char(3)` value with spaces. The driver reads `'a  '`, and so does Drizzle. Comparison and `char_length` ignore the trailing spaces.
  - `Sql.toWhere(Eq.equals(row.c, 'a'))` is `("c" = $1)`. It keeps the row, but evaluation of the row as the driver returns it is `false`.
  - `Sql.toValue(Str.len(row.c))` is `char_length("c")`, which gives `1` where evaluation gives `3`.
  - `Drizzle.toWhere` returns the row `{ c: 'a  ' }`, and evaluating the predicate on that row gives `false`.
  - `toCheck` stores rows `Schema.is` refuses, each with its emitted check:
    - `Schema.Literals(['a', 'b'])` stores `'a '`, under `CHECK ((("s" IS NOT NULL) AND ("s" IN ('a', 'b'))) IS TRUE)`.
    - `Text.schema.check(isMaxCodePoints(2))` stores `'ab '`, under `char_length("t") <= 2`.
    - An `Expr.refine` of `Str.endsWith(t, 'b')` stores `'ab '`.
- **Rule broken:** rules 1 and 2 (the lowering answers and must give the reference's outcome, or refuse by name), and rule 24.
- **Class:** column semantics the lowering assumes but does not check: collation, padding and storage form. This is row 267 H's "a value held in another form than declared", where the form belongs to the column, not the value.
  - The same class is handled on SQLite: `sqliteCollation` and `withSqliteBinary` in `sqlPieces.ts:330-343` pin `COLLATE BINARY` against `NOCASE`, and zz-sql-2 and zz-sql-5 agree on a `NOCASE` column.
  - On Postgres only ordering (`sqlBuilders.ts:464`, `COLLATE "C"`) and `lower`/`upper` (`sqlOperators.ts:239,247`) are pinned. Equality, `IN`, `LEFT`/`RIGHT` and `char_length` are not.
  - A nondeterministic collation (ICU, `deterministic = false`) belongs to the same class: `("s" = $1)` would be true for `'A'` against `'a'`. PGlite does not apply ICU collations, so that case was **not** shown (see "Not covered").
- **Direction, not a fix.** A cast cannot repair this: `bpchar::text` strips the padding, which still differs from the driver's read. The door that knows column types (`Drizzle.*`) can refuse a `char(n)` column, and a nondeterministic collation if Drizzle states one. The string doors (`Sql.*`) can state the assumption as part of their contract: a text column is `text`/`varchar` under a deterministic collation. `toCheck` emits DDL beside a column whose type it does not write.

### H2. A Postgres array whose lower bound is not 1: `Arr.at` reads the wrong element

- **Severity:** High: a wrong answer in `toValue` and `toWhere`, and so in `toCheck` through an `Expr.refine` that uses `Arr.at`.
- **Probe:** zz-sql-3 (`at nums 0`, `at nums 0 gt 7`).
- **What happens.**
  - `'[0:1]={7,8}'::float8[]` is a value a `float8[]` column holds. A Postgres assignment such as `nums[0] := x` on an empty array produces one. The driver reads it as `[7, 8]`.
  - `Arr.at(row.nums, 0)` lowers to `(("nums")[1] + 0)` (`sqlElementAt.ts:43`, `` q`(${column})[${String(at + 1)}]` ``), which gives `8` where evaluation gives `7`.
  - `toWhere(Ord.gt(Arr.at(row.nums, 0), 7))` keeps the row where evaluation gives `false`.
  - `arr.count` (`array_length`) and `arr.has` (`= ANY`) do not depend on the bound and agree.
- **Rule broken:** rules 1, 2 and 24. **Class:** the same as H1: a stored form the driver maps to the declared logical value, but which the SQL reads differently (row 267 H, "a collection held in another form than declared").
- **Direction:** index from the array's own lower bound (`("nums")[array_lower("nums", 1) + i]`), or refuse `arr.at` on Postgres.

### M1. SQLite `toValue` of a bare number path does not normalise `-0`; Postgres does

- **Severity:** Medium. `toValue` returns `-0` where evaluation reads `0` ("A `-0` read from the environment reads as `0`", `semantics.md` §1). `-0` and `0` differ only under `Object.is`; every comparison treats them as equal. It needs a column whose affinity keeps `-0.0`: no declared type, or `BLOB`. `REAL` and `INTEGER` columns read it back as `0` (zz-sql-3).
  - Postgres has a normaliser for this case, `+ 0` (`normalizeNegativeZero`, `sqlBuilders.ts:50`). Where it cannot tell the kind, Postgres refuses the bare path by name: "cannot tell whether to normalize -0" (zz-sql-2, `BigDecimal`).
  - SQLite applies neither. A `Schema.Number` or `Schema.Int` path gives `-0` (zz-sql-10), and a `Schema.Unknown` or `BigDecimal` path is answered verbatim (zz-sql-2, zz-sql-3).
- **Rule broken:** rule 1 (same outcome). Also rule 36: one concept, normalising `-0`, is decided per dialect and differently. **Class:** a check that runs on one dialect is skipped on the other.
- Counted as Medium rather than High only because of how narrow the trigger is. A coordinator who counts a `-0` leak as a wrong answer (the 2026-12-15 review checked it on Postgres) should raise it.

### M2. `Sql.toWhere` and `Sql.toValue` walk the caller's whole `env` without a bound, and throw past the `Result`

- **Severity:** Medium: an unbounded input.
- **Probe:** zz-sql-9. `holdsSymbol` (`sqlPieces.ts:431-436`) recurses through every `Object.values` of `env` before anything is specialised (`sqlPipeline.ts:136-138`):
  - A 200,000-deep value in a part of `env` the term never reads makes `Sql.toWhere` throw `RangeError: Maximum call stack size exceeded`. It does not fail with a `LowerUnsupportedError`.
  - A symbol in an unread part refuses the whole lowering ("the parameter "input" holds a symbol").
  - Each value the term does read is read twice, once by this walk and once by the specialiser: a getter on `input.n` ran 2 times.
- **Rule broken:** rule 3 (a refusal is named and decided, not thrown) and rule 36 (one reader of a caller value).
- **Class:** a caller value read by a second walk beside the one that specialises. **Direction:** check for a symbol where the specialiser reads a path (`under`), on the values it reads, iteratively.

### L1. `toCheck` of `Schema.Boolean` is `CHECK (TRUE)` on SQLite, which stores `2`

zz-sql-5: `Schema.is` refuses `{ f: 2 }`, and the `CHECK` stores `2`. `toCheck`'s documentation says "every rule of `schema`", and a Boolean's kind is not a rule, so this matches the documented contract. But `Schema.Int`'s kind is checked (a text `'1'` is refused), so whether a kind is checked depends on whether Effect spells it as a refinement. Recorded so that the contract is decided rather than accidental.

### L2. `Eq.is(struct, null)` is refused although `Opt.isNone(struct)` lowers, and the refusal names the wrong reason

zz-sql-8. `Eq.is(row.addr, null)` and `Eq.equals(row.addr, row.addr2)` fail with "the kind of an operand is not known from its Schema". The real reason is the one the struct read gives: "a flattened table has a column for each of its fields and none for the struct". `Eq.is(x, null)` and `null.isNull(x)` are one test (`semantics.md`: `Opt.isNone` is `null.isNull`), and only one of the two spellings answers. Rules 3 and 9: a refusal names its cause, and one concept has one spelling.

## What the WHERE door is held to (row 272, `#844`)

Every agreement above is under the observation "a row is kept only on `true`". zz-sql-7 shows that a refusing row is dropped under the predicate, under its negation, and under every null test and conditional around it: 156 of 156 agree. That makes the `WHERE` right as a filter.

It would be wrong where a consumer reads "dropped" as "false", for example `count(*) WHERE p` together with `count(*) WHERE NOT p` taken as a partition of the table. A refusing row is in neither count, while an aggregate over evaluation would be refused. No door that is part of this reader does that: `toValue` returns NULL for the refusing row (zz-sql-7, value mode), and `Relation.*` aggregates screen per row (the 2026-12-15 review's H3). Row 272's point stands: it is the caller's observation that decides whether a dropped row is correct.

## Census (rule 36)

Searches were run on `packages/metakit/src` at the reviewed commit.

- **NULL against absence.** One funnel. `absenceOf` (`build.ts`) is called by `sqlPresence.ts:15,37` (`mayHoldNoValue`, `witnesses`), `sqlCheckExact.ts:414,429,463`, `sqlKeyed.ts:48`, `sqlMigrationPrep.ts:69,254` and `sqlStatements.ts:8`. The flattened struct's null test is one function, `nullTestOf`/`presence` (`sqlPresence.ts:57-102`), called once from `sqlOperators.ts:208`. Search: `grep -n "absenceOf\|mayHoldNoValue\|nullTestOf\|presence(" sql*.ts`. The exception is L2: `eq.is` against `null` does not go through `nullTestOf`.
- **NUL.** The "may hold" question is one funnel: `mayHoldNul`/`astMayHoldNul` in `passes/shape.ts:241,335`, read through the Shape fact. The SQLite NUL test is written in five places: `sqlBuilders.ts:152,188,190`, `sqlHas.ts:103`, `sqlCheckExact.ts:351`, `sqlStatements.ts:1315` and `sqlMigrationPrep.ts:236`. The last three are one sentence, "a text column on SQLite holds no NUL", written three times. Search: `grep -rn "char(0)" --include=*.ts`. The JavaScript side has three `holdsNul`s: `nodeText.ts:379`, `domain/text.ts:16` and `propertyChecks.ts:71`. **Medium-shaped (a second concept), not counted as a finding:** each copy agrees today.
- **NaN and infinities.** The "may be NaN" question is one funnel (`passes/shape.ts:254,361`). The Postgres test is spelled six times: `sqlBuilders.ts:155,183`, `sqlHas.ts:83`, `sqlRender.ts:187`, `sqlCheckExact.ts:313` and `sqlStatements.ts:1304`. The last two are the same clause, `((v = 'NaN'::float8) OR (v op bound))`, written twice: `lowerPgNanUpperBound`, and `owes` in `toUpdate`'s check. They differ in parenthesisation and in the nullable guard. Search: `grep -rn "'NaN'::float8"`.
- **`-0`.** Postgres has one funnel, `normalizeNegativeZero` (`sqlBuilders.ts:50`). SQLite has none for bare paths (M1). Outside SQL, `Object.is(…, -0) ? 0 : …` is copied about 10 times: `abstract/interval.ts:18`, `abstract/zone.ts:66,112`, `keptDelta.ts:90`, `keptDistinct.ts:170`, `keptFolds.ts:274,332,438` and `abstract/afterWrites.ts:47`. This is outside this reader. Search: `grep -rn "Object.is(.*-0"`.
- **Integer range and overflow.** One funnel in arithmetic, `safeOperand`/`clampSafe` (`sqlBuilders.ts:123-140`). The safe-range literal `SAFE = String(Number.MAX_SAFE_INTEGER)` is defined four times: `sqlBuilders.ts:125`, `sqlCheckExact.ts:322`, `sqlMulScaled.ts:22` and `sqlRender.ts:141`. Literal checks are in `sqlPieces.ts:257` and `sqlTemplateSlots.ts:140`. These are constants, not logic, so this is Low.
- **Equality, collation and canonical text.** SQLite has one funnel (`sqliteCollation`/`withSqliteBinary`, `sqlPieces.ts:330-343`). Postgres has none for equality (H1). Canonical text (`Node.wellFormed`) is read by `sqlStatements.ts:297` for tags and by `sqlCheckExact.ts:505` for literals. Comparisons rely on the driver to replace a lone surrogate with U+FFFD, and zz-sql-3 agrees.
- **Array indexing.** One writer, `sqlElementAt.ts:43`. It assumes a lower bound of 1 (H2).
- **Who reads each caller value, and how often.** `options.env` is read by `holdsSymbol` (a full walk) and then by the specialiser (`under({ partial: env })`), so each value is read twice (M2). `sqlStoredCompile.ts:254` binds `env` once more, through `readSegments`, for stored templates. Search: `grep -n "options?.env\|\.env\b" sql*.ts`.

## Not covered

- **A nondeterministic collation on Postgres.** PGlite 0.5.11 accepts `CREATE COLLATION … deterministic = false` but compares bytewise (`'A' = 'a' COLLATE ci` is `false`, zz-sql-4). The case, which is H1's class, needs a real Postgres with ICU. The same goes for `citext`.
- **Relations** (`Relation.*`), `For`, `Time`/`CalendarDay`, `Sets.has`, `toUpdate`, aggregates (`Rows`), stored templates (`sqlStoredCompile`) and Drizzle's other doors. The 2026-12-15 review covered most of them and nothing here touched them.
- **Lists held in a column** under list folds. Every one is refused (zz-sql-1), so there is nothing to compare.
- **A NaN on SQLite.** SQLite stores `NaN` as NULL, so a NaN row cannot be built there. A `toUpdate` that writes one is the write door's question.
- **Row 78 shape 4** (ragged lists of lists) and **shape 5** (calendar ends). The first is refused at `arr.at` (zz-sql-6). The second was covered on 2026-12-15.
- **Shrinking** (row 272 C). The probes are already small.

## Appendix: probe sources

Each probe was written to `packages/metakit/test/zz-sql-<n>.test.ts`, run alone with `npx vitest run <file> --silent=false` from the repository root, and deleted after the run. The sources follow, as run (after the two in-place `sed` fixes noted in the log: `Num.div` needs `{ rounding }`, and `drizzle({ client })`).

### zz-sql-1

```ts
// Reader-review probe (2026-12-18): list folds over a list column vs evaluation. Deleted after the run.
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterAll, beforeAll, it } from 'vitest'
import { Arr, Eq, Expr, Ord, Path, Str } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

let pg: PGlite
let lite: DatabaseSync
beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
})
afterAll(async () => {
  await pg.close()
  lite.close()
})

const outcome = (expr: Expr.Expr<any, unknown>, row: unknown) => {
  const r = Expr.evalResult(expr, { row })
  return Result.isSuccess(r) ? r.success : `REFUSED`
}
const norm = (v: unknown) => (v === true ? 1 : v === false ? 0 : v)

const Row = Schema.Struct({
  id: Schema.Int,
  nums: Schema.Array(Schema.Number),
  ss: Schema.Array(Schema.String),
})
const p = Path.forSchema(Schema.Struct({ row: Row })).row

const pgRows: Array<[{ id: number; nums: number[]; ss: string[] }, string]> = [
  [{ id: 1, nums: [Number.NaN, -1], ss: ['a\u0000', 'b'] }, `(1, ARRAY['NaN'::float8, -1], ARRAY['a', 'b'])`],
  [{ id: 2, nums: [Number.NaN, 5], ss: ['b'] }, `(2, ARRAY['NaN'::float8, 5], ARRAY['b'])`],
  [{ id: 3, nums: [-1], ss: [] }, `(3, ARRAY[-1]::float8[], ARRAY[]::text[])`],
  [{ id: 4, nums: [], ss: ['B'] }, `(4, ARRAY[]::float8[], ARRAY['B'])`],
  [{ id: 5, nums: [0, -0], ss: ['a', 'a'] }, `(5, ARRAY[0, '-0'::float8], ARRAY['a', 'a'])`],
  [{ id: 6, nums: [Number.NaN, Number.NaN], ss: ['x'] }, `(6, ARRAY['NaN'::float8, 'NaN'::float8], ARRAY['x'])`],
  [{ id: 7, nums: [1e308, 1e308], ss: ['x'] }, `(7, ARRAY[1e308, 1e308]::float8[], ARRAY['x'])`],
  [{ id: 8, nums: [Number.POSITIVE_INFINITY, 1], ss: ['x'] }, `(8, ARRAY['Infinity'::float8, 1], ARRAY['x'])`],
]

const exprs: Array<[string, Expr.Expr<any, unknown>]> = [
  ['any gt0', Arr.any(p.nums, x => Ord.gt(x, 0))],
  ['every gt0', Arr.every(p.nums, x => Ord.gt(x, 0))],
  ['any eq5', Arr.any(p.nums, x => Eq.equals(x, 5))],
  ['has 5', Arr.has(p.nums, 5)],
  ['sum', Arr.sum(p.nums, x => x)],
  ['min', Arr.min(p.nums, x => x)],
  ['max', Arr.max(p.nums, x => x)],
  ['countDistinct', Arr.countDistinct(p.nums, x => x)],
  ['count gt0', Arr.count(p.nums, x => Ord.gt(x, 0))],
  ['the gt0', Arr.the(p.nums, x => x, x => Ord.gt(x, 0))],
  ['find gt0', Arr.find(p.nums, x => Ord.gt(x, 0))],
  ['ss any startsWith a', Arr.any(p.ss, x => Str.startsWith(x, 'a'))],
  ['ss countDistinct', Arr.countDistinct(p.ss, x => x)],
  ['ss has a', Arr.has(p.ss, 'a')],
  ['ss min', Arr.the(p.ss, x => x, x => Eq.equals(x, 'b'))],
]

it('postgres', async () => {
  await pg.exec(`CREATE TABLE t (id int, nums float8[], ss text[]); INSERT INTO t VALUES ${pgRows.map(r => r[1]).join(', ')};`)
  for (const [label, expr] of exprs) {
    for (const mode of ['where', 'value'] as const) {
      const lowered = mode === 'where' ? Sql.toWhere(expr, { dialect: 'postgres' }) : Sql.toValue(expr, { dialect: 'postgres' })
      if (Result.isFailure(lowered)) {
        console.log(`PG ${label} ${mode}: REFUSED-LOWER ${lowered.failure.message.slice(0, 160)}`)
        continue
      }
      for (const [row] of pgRows) {
        const want = outcome(expr, row)
        let got: unknown
        try {
          const res = await pg.query<{ v: unknown }>(
            mode === 'where'
              ? `SELECT (${lowered.success.text}) IS TRUE AS v FROM t WHERE id = ${row.id}`
              : `SELECT (${lowered.success.text}) AS v FROM t WHERE id = ${row.id}`,
            [...lowered.success.params],
          )
          got = res.rows[0]?.v
        } catch (e) {
          got = `SQLERROR ${(e as Error).message}`
        }
        const ok =
          mode === 'where'
            ? (want === true) === got
            : want === 'REFUSED' || want === null
              ? got === null
              : JSON.stringify(want) === JSON.stringify(typeof got === 'string' && typeof want === 'number' ? Number(got) : got)
        if (!ok) console.log(`PG MISMATCH ${label} ${mode} row ${row.id}: eval=${String(want)} sql=${JSON.stringify(got)} text=${lowered.success.text.slice(0, 300)}`)
      }
    }
  }
})

it('sqlite', () => {
  lite.exec(`CREATE TABLE t (id INTEGER, nums TEXT, ss TEXT)`)
  const ins = lite.prepare('INSERT INTO t VALUES (?, ?, ?)')
  // SQLite stores NaN as NULL in JSON text: JSON.stringify(NaN) is null, so only finite and NUL rows are meaningful
  const rows = [
    { id: 1, nums: [-1, 2], ss: ['a\u0000', 'b'] },
    { id: 2, nums: [5], ss: ['b', 'a\u0000'] },
    { id: 3, nums: [0, -0], ss: ['A', 'a'] },
    { id: 4, nums: [9007199254740991, 1], ss: [] },
    { id: 5, nums: [0.1, 0.2], ss: ['\ud800', '�'] },
  ]
  for (const r of rows) ins.run(r.id, JSON.stringify(r.nums), JSON.stringify(r.ss))
  for (const [label, expr] of exprs) {
    for (const mode of ['where', 'value'] as const) {
      const lowered = mode === 'where' ? Sql.toWhere(expr, { dialect: 'sqlite' }) : Sql.toValue(expr, { dialect: 'sqlite' })
      if (Result.isFailure(lowered)) {
        console.log(`SQLITE ${label} ${mode}: REFUSED-LOWER ${lowered.failure.message.slice(0, 160)}`)
        continue
      }
      for (const row of rows) {
        const want = outcome(expr, row)
        let got: unknown
        try {
          got = lite
            .prepare(
              mode === 'where'
                ? `SELECT (${lowered.success.text}) IS TRUE AS v FROM t WHERE id = ${row.id}`
                : `SELECT (${lowered.success.text}) AS v FROM t WHERE id = ${row.id}`,
            )
            .get(...(lowered.success.params as Array<SQLInputValue>))?.['v']
        } catch (e) {
          got = `SQLERROR ${(e as Error).message}`
        }
        const ok =
          mode === 'where'
            ? (want === true ? 1 : 0) === got
            : want === 'REFUSED' || want === null
              ? got === null
              : JSON.stringify(norm(want)) === JSON.stringify(got)
        if (!ok) console.log(`SQLITE MISMATCH ${label} ${mode} row ${row.id}: eval=${String(want)} sql=${JSON.stringify(got)} text=${lowered.success.text.slice(0, 300)}`)
      }
    }
  }
})
```

### zz-sql-2

```ts
// Reader-review probe (2026-12-18): scalars, absence, names, undeclared/opaque Schemas, collation. Deleted after the run.
import { PGlite } from '@electric-sql/pglite'
import { BigDecimal, Result, Schema } from 'effect'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterAll, beforeAll, it } from 'vitest'
import { Eq, Expr, Num, Opt, Ord, Path, Str } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

let pg: PGlite
let lite: DatabaseSync
beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
})
afterAll(async () => {
  await pg.close()
  lite.close()
})

const outcome = (expr: Expr.Expr<any, unknown>, row: unknown) => {
  const r = Expr.evalResult(expr, { row })
  return Result.isSuccess(r) ? r.success : `REFUSED(${r.failure.reason ?? JSON.stringify(r.failure)})`
}
const norm = (v: unknown) => (v === true ? 1 : v === false ? 0 : v)

const Addr = Schema.Struct({ city: Schema.NullOr(Schema.String), zip: Schema.String })
const Row = Schema.Struct({
  id: Schema.Int,
  a: Schema.Number,
  b: Schema.Number,
  s: Schema.String,
  addr: Schema.NullOr(Addr),
  value: Schema.Number,
  select: Schema.String,
  'q"x': Schema.String,
  u: Schema.Unknown,
  ns: Schema.Union([Schema.Number, Schema.String]),
  dec: Schema.BigDecimal,
  dec2: Schema.BigDecimal,
})
const p = Path.forSchema(Schema.Struct({ row: Row })).row

const exprs: Array<[string, Expr.Expr<any, unknown>]> = [
  ['div a/b', Num.div(p.a, p.b, { rounding: 'floor' })],
  ['div eq 0.5', Eq.equals(Num.div(p.a, p.b, { rounding: 'floor' }), 0.5)],
  ['div gt 0', Ord.gt(Num.div(p.a, p.b, { rounding: 'floor' }), 0)],
  ['add a+b', Num.add(p.a, p.b)],
  ['matchOrElse s', Expr.matchOrElse(p.s, { a: 1 }, 0)],
  ['is s a', Eq.is(p.s, 'a')],
  ['equals s a', Eq.equals(p.s, 'a')],
  ['among s [a]', Eq.among(p.s, ['a'])],
  ['startsWith s a', Str.startsWith(p.s, 'a')],
  ['isNone addr', Opt.isNone(p.addr)],
  ['isNone addr.city', Opt.isNone(p.addr.city)],
  ['getOrElse addr.city', Opt.getOrElse(p.addr.city, 'x')],
  ['equals value 1', Eq.equals(p.value, 1)],
  ['equals select', Eq.equals(p.select, 'x')],
  ['equals q"x', Eq.equals(p['q"x'], 'y')],
  ['equals u 1', Eq.equals(p.u, 1)],
  ['isNone u', Opt.isNone(p.u)],
  ['equals ns 1', Eq.equals(p.ns, 1)],
  ['equals dec dec2', Eq.equals(p.dec, p.dec2)],
  ['is dec dec2', Eq.is(p.dec, p.dec2)],
  ['value dec', p.dec],
]

const rows = [
  { id: 1, a: 1, b: 2, s: 'A', addr: null, value: 1, select: 'x', 'q"x': 'y', u: 1, ns: 1, dec: BigDecimal.fromStringUnsafe('1.0'), dec2: BigDecimal.fromStringUnsafe('1.00') },
  { id: 2, a: 3, b: 2, s: 'a', addr: { city: null, zip: '1' }, value: 2, select: 'X', 'q"x': 'Y', u: '1', ns: '1', dec: BigDecimal.fromStringUnsafe('2'), dec2: BigDecimal.fromStringUnsafe('2') },
  { id: 3, a: -1, b: 2, s: 'b', addr: { city: 'c', zip: '2' }, value: 1, select: 'x', 'q"x': 'y', u: Number.NaN, ns: Number.NaN, dec: BigDecimal.fromStringUnsafe('3'), dec2: BigDecimal.fromStringUnsafe('4') },
]
const flat = (r: (typeof rows)[number]): Array<SQLInputValue> => [
  r.id, r.a, r.b, r.s, r.addr === null ? null : r.addr.city, r.addr === null ? null : r.addr.zip,
  r.value, r.select, r['q"x'],
  typeof r.u === 'number' && Number.isNaN(r.u) ? null : (r.u as number | string),
  typeof r.ns === 'number' && Number.isNaN(r.ns) ? null : (r.ns as number | string),
  BigDecimal.format(r.dec), BigDecimal.format(r.dec2),
]

it('sqlite', () => {
  // NUMERIC affinity stores 1.0 as INTEGER 1; s is NOCASE.
  lite.exec(`CREATE TABLE t (id INTEGER, a NUMERIC, b NUMERIC, s TEXT COLLATE NOCASE, addr_city TEXT, addr_zip TEXT, value REAL, "select" TEXT, "q""x" TEXT, u, ns, dec TEXT, dec2 TEXT)`)
  const ins = lite.prepare('INSERT INTO t VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
  for (const r of rows) ins.run(...flat(r))
  for (const [label, expr] of exprs) {
    for (const mode of ['where', 'value'] as const) {
      const lowered = mode === 'where' ? Sql.toWhere(expr, { dialect: 'sqlite' }) : Sql.toValue(expr, { dialect: 'sqlite' })
      if (Result.isFailure(lowered)) {
        console.log(`SQLITE ${label} ${mode}: REFUSED-LOWER ${lowered.failure.message.slice(0, 200)}`)
        continue
      }
      for (const row of rows) {
        const want = outcome(expr, row)
        let got: unknown
        try {
          got = lite
            .prepare(mode === 'where' ? `SELECT (${lowered.success.text}) IS TRUE AS v FROM t WHERE id = ${row.id}` : `SELECT (${lowered.success.text}) AS v FROM t WHERE id = ${row.id}`)
            .get(...(lowered.success.params as Array<SQLInputValue>))?.['v']
        } catch (e) {
          got = `SQLERROR ${(e as Error).message}`
        }
        const refusedOrNull = typeof want === 'string' && want.startsWith('REFUSED') || want === null
        const ok = mode === 'where' ? (want === true ? 1 : 0) === got : refusedOrNull ? got === null : JSON.stringify(norm(want)) === JSON.stringify(got)
        console.log(`SQLITE ${ok ? 'ok' : 'MISMATCH'} ${label} ${mode} row ${row.id}: eval=${String(want)} sql=${JSON.stringify(got)}${ok ? '' : ` text=${lowered.success.text.slice(0, 300)} params=${JSON.stringify(lowered.success.params)}`}`)
      }
    }
  }
})

it('postgres', async () => {
  const icu = await pg
    .exec(`CREATE COLLATION ci (provider = icu, locale = 'und-u-ks-level2', deterministic = false)`)
    .then(() => 'icu ok', e => `icu unavailable: ${(e as Error).message}`)
  console.log(`PG ${icu}`)
  const coll = (await pg.query<{ c: string }>(`SELECT datcollate AS c FROM pg_database WHERE datname = current_database()`)).rows[0]?.c
  console.log(`PG datcollate=${coll}`)
  await pg.exec(`CREATE TABLE t (id int, a int, b int, s text, addr_city text, addr_zip text, value float8, "select" text, "q""x" text, u text, ns text, dec numeric, dec2 numeric)`)
  for (const r of rows) {
    await pg.query(`INSERT INTO t VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, flat(r).map(v => (v === null ? null : v)) as unknown[])
  }
  for (const [label, expr] of exprs) {
    for (const mode of ['where', 'value'] as const) {
      const lowered = mode === 'where' ? Sql.toWhere(expr, { dialect: 'postgres' }) : Sql.toValue(expr, { dialect: 'postgres' })
      if (Result.isFailure(lowered)) {
        console.log(`PG ${label} ${mode}: REFUSED-LOWER ${lowered.failure.message.slice(0, 200)}`)
        continue
      }
      for (const row of rows) {
        const want = outcome(expr, row)
        let got: unknown
        try {
          got = (
            await pg.query<{ v: unknown }>(
              mode === 'where' ? `SELECT (${lowered.success.text}) IS TRUE AS v FROM t WHERE id = ${row.id}` : `SELECT (${lowered.success.text}) AS v FROM t WHERE id = ${row.id}`,
              [...lowered.success.params],
            )
          ).rows[0]?.v
        } catch (e) {
          got = `SQLERROR ${(e as Error).message}`
        }
        const refusedOrNull = typeof want === 'string' && want.startsWith('REFUSED') || want === null
        const ok = mode === 'where' ? (want === true) === got : refusedOrNull ? got === null : JSON.stringify(want) === JSON.stringify(typeof got === 'string' && typeof want === 'number' ? Number(got) : got)
        console.log(`PG ${ok ? 'ok' : 'MISMATCH'} ${label} ${mode} row ${row.id}: eval=${String(want)} sql=${JSON.stringify(got)}${ok ? '' : ` text=${lowered.success.text.slice(0, 300)}`}`)
      }
    }
  }
})
```

### zz-sql-3

```ts
// Reader-review probe (2026-12-18): Postgres column comparison semantics (nondeterministic collation, bpchar), array lower bound, lone surrogate; SQLite -0. Deleted after the run.
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterAll, beforeAll, it } from 'vitest'
import { Arr, Eq, Expr, Ord, Path, Str } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

let pg: PGlite
let lite: DatabaseSync
beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
})
afterAll(async () => {
  await pg.close()
  lite.close()
})

const outcome = (expr: Expr.Expr<any, unknown>, row: unknown) => {
  const r = Expr.evalResult(expr, { row })
  return Result.isSuccess(r) ? r.success : `REFUSED`
}

const Row = Schema.Struct({ id: Schema.Int, s: Schema.String, c: Schema.String, ss: Schema.Array(Schema.String), nums: Schema.Array(Schema.Number) })
const p = Path.forSchema(Schema.Struct({ row: Row })).row

const exprs: Array<[string, Expr.Expr<any, unknown>]> = [
  ['equals s a', Eq.equals(p.s, 'a')],
  ['is s a', Eq.is(p.s, 'a')],
  ['among s [a]', Eq.among(p.s, ['a'])],
  ['matchOrElse s', Expr.matchOrElse(p.s, { a: 1 }, 0)],
  ['startsWith s a', Str.startsWith(p.s, 'a')],
  ['contains s a', Str.contains(p.s, 'a')],
  ['lt s b', Str.lt(p.s, 'b')],
  ['equals s c', Eq.equals(p.s, p.c)],
  ['has ss a', Arr.has(p.ss, 'a')],
  ['equals c a', Eq.equals(p.c, 'a')],
  ['len c', Str.len(p.c)],
  ['at nums 0', Arr.at(p.nums, 0)],
  ['at nums 0 gt 7', Ord.gt(Arr.at(p.nums, 0), 7)],
  ['equals s lone', Eq.equals(p.s, '\ud800')],
]

it('postgres', async () => {
  await pg.exec(`CREATE COLLATION ci (provider = icu, locale = 'und-u-ks-level2', deterministic = false);
    CREATE TABLE t (id int, s text COLLATE ci, c char(3), ss text[] COLLATE ci, nums float8[]);
    INSERT INTO t VALUES (1, 'A', 'a', ARRAY['A'], '[0:1]={7,8}'::float8[]);
    INSERT INTO t VALUES (2, 'a', 'b', ARRAY['b'], ARRAY[7, 8]::float8[]);
    INSERT INTO t VALUES (3, '�', 'ab ', ARRAY['a'], ARRAY[9]::float8[]);`.replace('\\uFFFD', '�'))
  const read = await pg.query<Record<string, unknown>>(`SELECT * FROM t ORDER BY id`)
  console.log(`PG driver rows ${JSON.stringify(read.rows)}`)
  for (const [label, expr] of exprs) {
    for (const mode of ['where', 'value'] as const) {
      const lowered = mode === 'where' ? Sql.toWhere(expr, { dialect: 'postgres' }) : Sql.toValue(expr, { dialect: 'postgres' })
      if (Result.isFailure(lowered)) {
        console.log(`PG ${label} ${mode}: REFUSED-LOWER ${lowered.failure.message.slice(0, 200)}`)
        continue
      }
      for (const row of read.rows) {
        const want = outcome(expr, row)
        let got: unknown
        try {
          got = (
            await pg.query<{ v: unknown }>(
              mode === 'where' ? `SELECT (${lowered.success.text}) IS TRUE AS v FROM t WHERE id = ${row['id']}` : `SELECT (${lowered.success.text}) AS v FROM t WHERE id = ${row['id']}`,
              [...lowered.success.params],
            )
          ).rows[0]?.v
        } catch (e) {
          got = `SQLERROR ${(e as Error).message}`
        }
        const ok = mode === 'where' ? (want === true) === got : want === 'REFUSED' || want === null ? got === null : JSON.stringify(want) === JSON.stringify(typeof got === 'string' && typeof want === 'number' ? Number(got) : got)
        console.log(`PG ${ok ? 'ok' : 'MISMATCH'} [${lowered.success.text.slice(0,120)}] ${label} ${mode} row ${row['id']}: eval=${JSON.stringify(want)} sql=${JSON.stringify(got)}${ok ? '' : ` text=${lowered.success.text.slice(0, 300)} params=${JSON.stringify(lowered.success.params)}`}`)
      }
    }
  }
})

it('sqlite -0', () => {
  const R = Schema.Struct({ id: Schema.Int, x: Schema.Number, u: Schema.Unknown })
  const q = Path.forSchema(Schema.Struct({ row: R })).row
  lite.exec(`CREATE TABLE z (id INTEGER, x REAL, u)`)
  lite.prepare('INSERT INTO z VALUES (?, ?, ?)').run(1, -0, -0)
  const back = lite.prepare('SELECT x, u FROM z').get()!
  console.log(`SQLITE stored -0 reads back x=${Object.is(back['x'], -0) ? '-0' : String(back['x'])} u=${Object.is(back['u'], -0) ? '-0' : String(back['u'])}`)
  for (const [label, e] of [['x', q.x], ['u', q.u]] as const) {
    const lowered = Sql.toValue(e as Expr.Expr<any, unknown>, { dialect: 'sqlite' })
    if (Result.isFailure(lowered)) {
      console.log(`SQLITE -0 ${label}: REFUSED-LOWER ${lowered.failure.message.slice(0, 200)}`)
      continue
    }
    const v = lite.prepare(`SELECT (${lowered.success.text}) AS v FROM z`).get(...(lowered.success.params as Array<SQLInputValue>))!['v']
    const want = outcome(e as Expr.Expr<any, unknown>, { id: 1, x: -0, u: -0 })
    console.log(`SQLITE -0 ${label}: eval=${Object.is(want, -0) ? '-0' : String(want)} sql=${Object.is(v, -0) ? '-0' : String(v)} text=${lowered.success.text}`)
  }
})
```

### zz-sql-4

```ts
// Reader-review probe (2026-12-18): is PGlite's ICU nondeterministic collation real? Deleted after the run.
import { PGlite } from '@electric-sql/pglite'
import { it } from 'vitest'

it('icu', async () => {
  const pg = await PGlite.create()
  await pg.exec(`CREATE COLLATION ci (provider = icu, locale = 'und-u-ks-level2', deterministic = false);
    CREATE TABLE t (s text COLLATE ci); INSERT INTO t VALUES ('A');`)
  for (const sql of [
    `SELECT ('A' = 'a' COLLATE ci) AS v`,
    `SELECT ("s" = 'a') AS v FROM t`,
    `SELECT ("s" = $1) AS v FROM t`,
    `SELECT ("s" = $1::text) AS v FROM t`,
    `SELECT version() AS v`,
    `SELECT collprovider::text || ':' || coalesce(colliculocale, collcollate, '') AS v FROM pg_collation WHERE collname = 'ci'`,
  ]) {
    try {
      const r = await pg.query<{ v: unknown }>(sql, sql.includes('$1') ? ['a'] : [])
      console.log(`ICU ${sql} -> ${JSON.stringify(r.rows[0]?.v)}`)
    } catch (e) {
      console.log(`ICU ${sql} -> ERROR ${(e as Error).message}`)
    }
  }
  await pg.close()
})
```

### zz-sql-5

```ts
// Reader-review probe (2026-12-18): Sql.toCheck against Schema.is on stored rows. Deleted after the run.
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterAll, beforeAll, it } from 'vitest'
import { Eq, Expr, Opt, Ord, Str } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Sql from '@doeixd/metakit/sql'

let pg: PGlite
let lite: DatabaseSync
beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
})
afterAll(async () => {
  await pg.close()
  lite.close()
})

let n = 0
const sqliteCase = (label: string, schema: Schema.Top, cols: string, rows: Array<{ value: unknown; stored: Array<SQLInputValue> }>) => {
  const check = Sql.toCheck(schema, { dialect: 'sqlite' })
  if (Result.isFailure(check)) return console.log(`SQLITE ${label}: REFUSED-LOWER ${check.failure.message.slice(0, 220)}`)
  const table = `c${n++}`
  try {
    lite.exec(`CREATE TABLE ${table} (${cols}, ${check.success})`)
  } catch (e) {
    return console.log(`SQLITE ${label}: DDL ERROR ${(e as Error).message} check=${check.success}`)
  }
  for (const { value, stored } of rows) {
    const is = Schema.is(schema as Schema.Codec<unknown, unknown>)(value)
    let admitted: boolean
    try {
      lite.prepare(`INSERT INTO ${table} VALUES (${stored.map(() => '?').join(', ')})`).run(...stored)
      admitted = true
    } catch {
      admitted = false
    }
    console.log(`SQLITE ${is === admitted ? 'ok' : 'MISMATCH'} ${label} ${JSON.stringify(value)}: Schema.is=${is} CHECK admits=${admitted}${is === admitted ? '' : ` check=${check.success}`}`)
  }
}

const pgCase = async (label: string, schema: Schema.Top, cols: string, rows: Array<{ value: unknown; stored: string }>) => {
  const check = Sql.toCheck(schema, { dialect: 'postgres' })
  if (Result.isFailure(check)) return console.log(`PG ${label}: REFUSED-LOWER ${check.failure.message.slice(0, 220)}`)
  const table = `c${n++}`
  try {
    await pg.exec(`CREATE TABLE ${table} (${cols}, ${check.success})`)
  } catch (e) {
    return console.log(`PG ${label}: DDL ERROR ${(e as Error).message} check=${check.success}`)
  }
  for (const { value, stored } of rows) {
    const is = Schema.is(schema as Schema.Codec<unknown, unknown>)(value)
    const admitted = await pg.exec(`INSERT INTO ${table} VALUES ${stored}`).then(() => true, () => false)
    console.log(`PG ${is === admitted ? 'ok' : 'MISMATCH'} ${label} ${JSON.stringify(value)}: Schema.is=${is} CHECK admits=${admitted}${is === admitted ? '' : ` check=${check.success}`}`)
  }
}

it('sqlite', () => {
  sqliteCase('literal set on NOCASE', Schema.Struct({ s: Schema.Literals(['a', 'b']) }), 's TEXT COLLATE NOCASE', [
    { value: { s: 'a' }, stored: ['a'] },
    { value: { s: 'A' }, stored: ['A'] },
  ])
  sqliteCase('refine equals on NOCASE', Schema.Struct({ s: Schema.String }).pipe(Expr.refine(r => Eq.equals(r.s, 'a'))), 's TEXT COLLATE NOCASE', [
    { value: { s: 'A' }, stored: ['A'] },
  ])
  sqliteCase('column collision a_b vs a.b', Schema.Struct({ a_b: Schema.Int.check(Schema.isGreaterThan(0)), a: Schema.Struct({ b: Schema.Int.check(Schema.isLessThan(0)) }) }), 'a_b INTEGER', [
    { value: { a_b: 1, a: { b: -1 } }, stored: [1] },
  ])
  sqliteCase('NullOr ancestor, checked child', Schema.Struct({ o: Schema.NullOr(Schema.Struct({ x: Schema.Int.check(Schema.isGreaterThan(0)), y: Schema.Int })) }), 'o_x INTEGER, o_y INTEGER', [
    { value: { o: null }, stored: [null, null] },
    { value: { o: { x: -1, y: 1 } }, stored: [-1, 1] },
    { value: { o: { x: 1, y: 1 } }, stored: [1, 1] },
  ])
  sqliteCase('refine via getOrElse/when', Schema.Struct({ a: Schema.NullOr(Schema.Int), b: Schema.Int }).pipe(Expr.refine(r => Ord.gte(Opt.getOrElse(r.a, Expr.when(Ord.gt(r.b, 0), { then: 1, else: -1 })), 0))), 'a INTEGER, b INTEGER', [
    { value: { a: null, b: 1 }, stored: [null, 1] },
    { value: { a: null, b: -5 }, stored: [null, -5] },
    { value: { a: -2, b: 5 }, stored: [-2, 5] },
  ])
  sqliteCase('refine reads NUL text', Schema.Struct({ s: Schema.String }).pipe(Expr.refine(r => Bool(Str.startsWith(r.s, '')))), 's TEXT', [
    { value: { s: 'a\u0000' }, stored: ['a\u0000'] },
  ])
  sqliteCase('optionalKey Int', Schema.Struct({ k: Schema.optionalKey(Schema.Int) }), 'k', [
    { value: { k: 1.5 }, stored: [1.5] },
    { value: {}, stored: [null] },
    { value: { k: 9007199254740993 }, stored: ['9007199254740993'] },
  ])
  sqliteCase('Int on no-affinity column (text form)', Schema.Struct({ k: Schema.Int }), 'k', [
    { value: { k: '1' }, stored: ['1'] },
  ])
  sqliteCase('Boolean', Schema.Struct({ f: Schema.Boolean }), 'f', [
    { value: { f: 2 }, stored: [2] },
    { value: { f: true }, stored: [1] },
  ])
  sqliteCase('Text maxCodePoints', Schema.Struct({ t: Text.schema.check(Schema.isMaxCodePoints(2)) }), 't TEXT', [
    { value: { t: '😀😀' }, stored: ['😀😀'] },
    { value: { t: 'abc' }, stored: ['abc'] },
  ])
})

it('postgres', async () => {
  await pgCase('literal set on bpchar', Schema.Struct({ s: Schema.Literals(['a', 'b']) }), 's char(2)', [
    { value: { s: 'a ' }, stored: `('a ')` },
  ])
  await pgCase('Text maxCodePoints on bpchar', Schema.Struct({ t: Text.schema.check(Schema.isMaxCodePoints(2)) }), 't char(3)', [
    { value: { t: 'ab ' }, stored: `('ab')` },
  ])
  await pgCase('refine startsWith on bpchar', Schema.Struct({ t: Schema.String }).pipe(Expr.refine(r => Str.endsWith(r.t, 'b'))), 't char(3)', [
    { value: { t: 'ab ' }, stored: `('ab')` },
  ])
  await pgCase('NullOr ancestor, checked child', Schema.Struct({ o: Schema.NullOr(Schema.Struct({ x: Schema.Int.check(Schema.isGreaterThan(0)), y: Schema.Int })) }), 'o_x bigint, o_y bigint', [
    { value: { o: null }, stored: `(NULL, NULL)` },
    { value: { o: { x: -1, y: 1 } }, stored: `(-1, 1)` },
  ])
  await pgCase('Finite NaN', Schema.Struct({ f: Schema.Finite }), 'f float8', [{ value: { f: Number.NaN }, stored: `('NaN')` }])
  await pgCase('refine Arr.at bound', Schema.Struct({ f: Schema.Number }), 'f float8', [{ value: { f: -0 }, stored: `('-0')` }])
})

function Bool(e: Expr.Expr<any, boolean>) {
  return e
}
```

### zz-sql-6

```ts
// Reader-review probe (2026-12-18): Arr.at edge indices; whether the Drizzle door (which sees column types) refuses a bpchar column. Deleted after the run.
import { PGlite } from '@electric-sql/pglite'
import { char, doublePrecision, integer, pgTable } from 'drizzle-orm/pg-core'
import { drizzle } from 'drizzle-orm/pglite'
import { Result, Schema } from 'effect'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterAll, beforeAll, it } from 'vitest'
import { Arr, Eq, Expr, Opt, Path, Str } from '@doeixd/metakit'
import * as Drizzle from '@doeixd/metakit/drizzle'
import * as Sql from '@doeixd/metakit/sql'

let pg: PGlite
let lite: DatabaseSync
beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
})
afterAll(async () => {
  await pg.close()
  lite.close()
})

const outcome = (expr: Expr.Expr<any, unknown>, row: unknown) => {
  const r = Expr.evalResult(expr, { row })
  return Result.isSuccess(r) ? r.success : `REFUSED(${(r.failure as { reason?: string }).reason})`
}

const Row = Schema.Struct({ id: Schema.Int, c: Schema.String, nums: Schema.Array(Schema.Number), ss: Schema.Array(Schema.String), ll: Schema.Array(Schema.Array(Schema.Number)) })
const p = Path.forSchema(Schema.Struct({ row: Row })).row

it('Arr.at edges', async () => {
  const exprs: Array<[string, Expr.Expr<any, unknown>]> = [
    ['at 5 orElse', Opt.getOrElse(Arr.at(p.nums, 5), 42)],
    ['at -1 orElse', Opt.getOrElse(Arr.at(p.nums, -1), 42)],
    ['ss at 5 orElse', Opt.getOrElse(Arr.at(p.ss, 5), 'z')],
    ['ss at 0 equals', Eq.equals(Arr.at(p.ss, 0), '1')],
    ['ll at 0', Arr.at(p.ll, 0)],
    ['ll at0 at0', Arr.at(Arr.at(p.ll, 0), 0)],
    ['ss at 0 len', Str.len(Arr.at(p.ss, 0))],
  ]
  const rows = [
    { id: 1, c: 'x', nums: [1, 2], ss: ['1', '😀'], ll: [[3], []] },
    { id: 2, c: 'x', nums: [], ss: [], ll: [] },
  ]
  lite.exec(`CREATE TABLE t (id INTEGER, c TEXT, nums TEXT, ss TEXT, ll TEXT)`)
  for (const r of rows) lite.prepare('INSERT INTO t VALUES (?,?,?,?,?)').run(r.id, r.c, JSON.stringify(r.nums), JSON.stringify(r.ss), JSON.stringify(r.ll))
  await pg.exec(`CREATE TABLE t (id int, c text, nums float8[], ss text[], ll float8[][]);
    INSERT INTO t VALUES (1, 'x', ARRAY[1,2]::float8[], ARRAY['1', '\u{1F600}'], ARRAY[ARRAY[3]]::float8[][]), (2, 'x', '{}', '{}', '{}');`)
  for (const dialect of ['sqlite', 'postgres'] as const) {
    for (const [label, expr] of exprs) {
      const lowered = Sql.toValue(expr, { dialect })
      if (Result.isFailure(lowered)) {
        console.log(`${dialect} ${label}: REFUSED-LOWER ${lowered.failure.message.slice(0, 200)}`)
        continue
      }
      for (const row of rows) {
        const want = outcome(expr, row)
        let got: unknown
        try {
          got =
            dialect === 'sqlite'
              ? lite.prepare(`SELECT (${lowered.success.text}) AS v FROM t WHERE id = ${row.id}`).get(...(lowered.success.params as Array<SQLInputValue>))?.['v']
              : (await pg.query<{ v: unknown }>(`SELECT (${lowered.success.text}) AS v FROM t WHERE id = ${row.id}`, [...lowered.success.params])).rows[0]?.v
        } catch (e) {
          got = `SQLERROR ${(e as Error).message}`
        }
        console.log(`${dialect} ${label} row ${row.id}: eval=${JSON.stringify(want)} sql=${JSON.stringify(got)} text=${lowered.success.text.slice(0, 160)}`)
      }
    }
  }
})

it('Drizzle door with a char(n) column', async () => {
  const table = pgTable('dz', { id: integer('id'), c: char('c', { length: 3 }), x: doublePrecision('x') })
  const R = Schema.Struct({ id: Schema.Int, c: Schema.String, x: Schema.Number })
  const r = Path.forSchema(Schema.Struct({ row: R })).row
  const where = Drizzle.toWhere(Eq.equals(r.c, 'a'), table, { dialect: 'postgres' })
  if (Result.isFailure(where)) return console.log(`DRIZZLE char: REFUSED ${where.failure.message}`)
  await pg.exec(`CREATE TABLE dz (id int, c char(3), x float8); INSERT INTO dz VALUES (1, 'a', 0);`)
  const db = drizzle({ client: pg })
  const found = await db.select().from(table).where(where.success)
  const evalSays = outcome(Eq.equals(r.c, 'a'), found[0] ?? { id: 1, c: 'a  ', x: 0 })
  console.log(`DRIZZLE char: rows=${JSON.stringify(found)} eval on the row Drizzle read=${JSON.stringify(evalSays)}`)
})
```

### zz-sql-7

```ts
// Reader-review probe (2026-12-18): a refusing predicate seen through each observation (negation, null tests, conditionals). Deleted after the run.
import { PGlite } from '@electric-sql/pglite'
import { Result, Schema } from 'effect'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { afterAll, beforeAll, it } from 'vitest'
import { Bool, Eq, Expr, Null, Opt, Ord, Path, Str } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

let pg: PGlite
let lite: DatabaseSync
beforeAll(async () => {
  pg = await PGlite.create()
  lite = new DatabaseSync(':memory:')
})
afterAll(async () => {
  await pg.close()
  lite.close()
})

const outcome = (expr: Expr.Expr<any, unknown>, row: unknown) => {
  const r = Expr.evalResult(expr, { row })
  return Result.isSuccess(r) ? r.success : `REFUSED`
}

const Row = Schema.Struct({ id: Schema.Int, s: Schema.NullOr(Schema.String), x: Schema.NullOr(Schema.Number) })
const p = Path.forSchema(Schema.Struct({ row: Row })).row

const shapes = (pred: Expr.Expr<any, boolean | null>): Array<[string, Expr.Expr<any, unknown>]> => [
  ['p', pred],
  ['not p', Bool.not(pred)],
  ['p or not p', Bool.or(pred, Bool.not(pred))],
  ['isNone p', Opt.isNone(pred)],
  ['isSome p', Opt.isSome(pred)],
  ['is p null', Eq.is(pred, null)],
  ['is p false', Eq.is(pred, false)],
  ['isNot p true', Eq.isNot(pred, true)],
  ['when p t t', Expr.when(pred, { then: true, else: true })],
  ['getOrElse p true', Opt.getOrElse(pred, true)],
  ['among p [false]', Eq.among(pred, [false])],
  ['not among p [true]', Bool.not(Eq.among(pred, [true]))],
  ['matchOrElse', Eq.equals(Expr.matchOrElse(Expr.when(pred, { then: 'y', else: 'n' }), { y: 1 }, 0), 0)],
]

const run = async (dialect: 'sqlite' | 'postgres', pred: Expr.Expr<any, boolean | null>, rows: Array<Record<string, unknown>>) => {
  for (const [label, expr] of shapes(pred)) {
    for (const mode of ['where', 'value'] as const) {
      const lowered = mode === 'where' ? Sql.toWhere(expr, { dialect }) : Sql.toValue(expr, { dialect })
      if (Result.isFailure(lowered)) {
        console.log(`${dialect} ${label} ${mode}: REFUSED-LOWER ${lowered.failure.message.slice(0, 160)}`)
        continue
      }
      for (const row of rows) {
        const want = outcome(expr, row)
        const text = mode === 'where' ? `SELECT CASE WHEN (${lowered.success.text}) THEN 1 ELSE 0 END AS v FROM t WHERE id = ${row['id']}` : `SELECT (${lowered.success.text}) AS v FROM t WHERE id = ${row['id']}`
        let got: unknown
        try {
          got = dialect === 'sqlite'
            ? lite.prepare(text).get(...(lowered.success.params as Array<SQLInputValue>))?.['v']
            : (await pg.query<{ v: unknown }>(text, [...lowered.success.params])).rows[0]?.v
        } catch (e) {
          got = `SQLERROR ${(e as Error).message}`
        }
        const norm = got === true ? 1 : got === false ? 0 : got
        const ok = mode === 'where' ? (want === true ? 1 : 0) === norm : want === 'REFUSED' || want === null ? got === null : (want === true ? 1 : want === false ? 0 : want) === norm
        console.log(`${dialect} ${ok ? 'ok' : 'MISMATCH'} ${label} ${mode} row ${row['id']}: eval=${JSON.stringify(want)} sql=${JSON.stringify(got)}${ok ? '' : ` text=${lowered.success.text.slice(0, 260)}`}`)
      }
    }
  }
}

it('sqlite NUL', async () => {
  lite.exec(`CREATE TABLE t (id INTEGER, s TEXT, x REAL)`)
  const rows = [{ id: 1, s: 'a\u0000', x: 1 }, { id: 2, s: null, x: 1 }, { id: 3, s: 'b', x: 1 }]
  for (const r of rows) lite.prepare('INSERT INTO t VALUES (?,?,?)').run(r.id, r.s, r.x)
  await run('sqlite', Str.startsWith(p.s, 'a'), rows)
})

it('postgres NaN', async () => {
  await pg.exec(`CREATE TABLE t (id int, s text, x float8); INSERT INTO t VALUES (1, 'a', 'NaN'), (2, 'a', NULL), (3, 'a', -1);`)
  const rows = [{ id: 1, s: 'a', x: Number.NaN }, { id: 2, s: 'a', x: null }, { id: 3, s: 'a', x: -1 }]
  await run('postgres', Ord.gt(p.x, 0), rows)
})

void Null
```

### zz-sql-8

```ts
// Reader-review probe (2026-12-18): struct-valued terms (presence through a conditional, struct equality, Option/optional struct forms). Deleted after the run.
import { Result, Schema } from 'effect'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { it } from 'vitest'
import { Eq, Expr, Opt, Ord, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

const outcome = (expr: Expr.Expr<any, unknown>, row: unknown) => {
  const r = Expr.evalResult(expr, { row })
  return Result.isSuccess(r) ? r.success : `REFUSED`
}

const Addr = Schema.Struct({ city: Schema.String, n: Schema.NullOr(Schema.Number) })
const Row = Schema.Struct({
  id: Schema.Int,
  f: Schema.Boolean,
  addr: Schema.NullOr(Addr),
  addr2: Schema.NullOr(Addr),
  o: Schema.Option(Addr),
  k: Schema.optionalKey(Addr),
  u: Schema.optional(Addr),
})
const p = Path.forSchema(Schema.Struct({ row: Row })).row

it('sqlite', () => {
  const lite = new DatabaseSync(':memory:')
  lite.exec(`CREATE TABLE t (id INTEGER, f INTEGER, addr_city TEXT, addr_n REAL, addr2_city TEXT, addr2_n REAL, o_city TEXT, o_n REAL, k_city TEXT, k_n REAL, u_city TEXT, u_n REAL)`)
  const { Option } = require('effect') as typeof import('effect')
  const rows = [
    { id: 1, f: true, addr: null, addr2: { city: 'c', n: null }, o: Option.none(), u: undefined },
    { id: 2, f: false, addr: { city: 'c', n: null }, addr2: { city: 'c', n: null }, o: Option.some({ city: 'c', n: 1 }), k: { city: 'd', n: null }, u: { city: 'e', n: null } },
  ]
  lite.prepare('INSERT INTO t VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(1, 1, null, null, 'c', null, null, null, null, null, null, null)
  lite.prepare('INSERT INTO t VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(2, 0, 'c', null, 'c', null, 'c', 1, 'd', null, 'e', null)
  const exprs: Array<[string, Expr.Expr<any, unknown>]> = [
    ['isNone when(f, addr, addr2)', Opt.isNone(Expr.when(p.f, { then: p.addr, else: p.addr2 }))],
    ['isNone getOrElse(addr, addr2)', Opt.isNone(Opt.getOrElse(p.addr, p.addr2))],
    ['equals addr addr2', Eq.equals(p.addr, p.addr2)],
    ['is addr addr2', Eq.is(p.addr, p.addr2)],
    ['is addr null', Eq.is(p.addr, null)],
    ['isNone o', Opt.isNone(p.o)],
    ['isNone k', Opt.isNone(p.k)],
    ['isNone u', Opt.isNone(p.u)],
    ['o.n gt 0', Ord.gt(p.o.n, 0)],
    ['isNone o.n', Opt.isNone(p.o.n)],
    ['isNone k.city', Opt.isNone(p.k.city)],
  ]
  for (const [label, expr] of exprs) {
    for (const mode of ['where', 'value'] as const) {
      const lowered = mode === 'where' ? Sql.toWhere(expr, { dialect: 'sqlite' }) : Sql.toValue(expr, { dialect: 'sqlite' })
      if (Result.isFailure(lowered)) {
        console.log(`SQLITE ${label} ${mode}: REFUSED-LOWER ${lowered.failure.message.slice(0, 200)}`)
        continue
      }
      for (const row of rows) {
        const want = outcome(expr, row)
        let got: unknown
        try {
          got = lite.prepare(mode === 'where' ? `SELECT (${lowered.success.text}) IS TRUE AS v FROM t WHERE id = ${row.id}` : `SELECT (${lowered.success.text}) AS v FROM t WHERE id = ${row.id}`).get(...(lowered.success.params as Array<SQLInputValue>))?.['v']
        } catch (e) {
          got = `SQLERROR ${(e as Error).message}`
        }
        const w = want === true ? 1 : want === false ? 0 : want
        const ok = mode === 'where' ? (want === true ? 1 : 0) === got : want === 'REFUSED' || want === null ? got === null : w === got
        console.log(`SQLITE ${ok ? 'ok' : 'MISMATCH'} ${label} ${mode} row ${row.id}: eval=${JSON.stringify(want)} sql=${JSON.stringify(got)} text=${lowered.success.text.slice(0, 200)}`)
      }
    }
  }
  lite.close()
})
```

### zz-sql-9

```ts
// Reader-review probe (2026-12-18): how Sql.toWhere reads the caller's env (reads per value, depth, unread symbols). Deleted after the run.
import { Result, Schema } from 'effect'
import { it } from 'vitest'
import { Eq, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

const { row, input } = Path.forEnv({ row: Schema.Struct({ n: Schema.Int }), input: Schema.Struct({ n: Schema.Int, other: Schema.Unknown }) })
const pred = Eq.equals(row.n, input.n)

it('reads', () => {
  let reads = 0
  const inputValue = {
    get n() {
      reads++
      return 3
    },
    other: null,
  }
  const r = Sql.toWhere(pred, { dialect: 'sqlite', env: { input: inputValue } })
  console.log(`ENV getter reads of input.n: ${reads}; result ${Result.isSuccess(r) ? r.success.text + ' ' + JSON.stringify(r.success.params) : r.failure.message}`)

  const unread = Sql.toWhere(pred, { dialect: 'sqlite', env: { input: { n: 3, other: { tag: Symbol('x') } } } })
  console.log(`ENV unread symbol: ${Result.isSuccess(unread) ? 'lowered ' + unread.success.text : 'REFUSED ' + unread.failure.message}`)

  let deep: Record<string, unknown> = {}
  const root = deep
  for (let i = 0; i < 200000; i++) {
    const next = {}
    deep['next'] = next
    deep = next
  }
  try {
    const d = Sql.toWhere(pred, { dialect: 'sqlite', env: { input: { n: 3, other: root } } })
    console.log(`ENV deep unread value: ${Result.isSuccess(d) ? 'lowered ' + d.success.text : 'REFUSED ' + d.failure.message}`)
  } catch (e) {
    console.log(`ENV deep unread value: THREW ${(e as Error).name}: ${(e as Error).message}`)
  }
})
```

### zz-sql-10

```ts
// Reader-review probe (2026-12-18): SQLite toValue of a Schema.Number path holding -0 in a column with no declared type. Deleted after the run.
import { Result, Schema } from 'effect'
import { DatabaseSync } from 'node:sqlite'
import { it } from 'vitest'
import { Expr, Num, Path } from '@doeixd/metakit'
import * as Sql from '@doeixd/metakit/sql'

it('-0', () => {
  const lite = new DatabaseSync(':memory:')
  const p = Path.forSchema(Schema.Struct({ row: Schema.Struct({ x: Schema.Number, i: Schema.Int }) })).row
  lite.exec(`CREATE TABLE z (x, i)`)
  lite.prepare('INSERT INTO z VALUES (?, ?)').run(-0, -0)
  for (const [label, e] of [['x', p.x], ['i', p.i], ['neg x', Num.neg(p.x)], ['x*1', Num.mul(p.x, 1)]] as const) {
    const lowered = Sql.toValue(e as Expr.Expr<any, unknown>, { dialect: 'sqlite' })
    if (Result.isFailure(lowered)) {
      console.log(`NEGZERO ${label}: REFUSED ${lowered.failure.message.slice(0, 160)}`)
      continue
    }
    const v = lite.prepare(`SELECT (${lowered.success.text}) AS v FROM z`).get(...(lowered.success.params as Array<string | number>))!['v']
    const r = Expr.evalResult(e as Expr.Expr<any, unknown>, { row: { x: -0, i: -0 } })
    const want = Result.isSuccess(r) ? r.success : 'REFUSED'
    const show = (n: unknown) => (Object.is(n, -0) ? '-0' : String(n))
    console.log(`NEGZERO ${label}: eval=${show(want)} sql=${show(v)} text=${lowered.success.text}`)
  }
  lite.close()
})
```
