# Reader review: `Sql.toCheck` and `Drizzle.toCheck`

- **Date:** 2026-12-14
- **Commit:** `f75f6db7a`
- **Reviewer:** Claude Sonnet 5.5 (read-only on source; probes under `C:/Users/Patrick/agent-briefs/probe-review/sql-check/`, each copied to `packages/metakit/test/zz-review-sql-check*.test.ts`, run, and deleted)
- **Readers under review:** `Sql.toCheck` and `Sql.toCheckExact` (`packages/metakit/src/sql.ts`, through `lowerCheckExact` in `src/sqlStatements.ts` and its helpers in `src/sqlCheckExact.ts`), and `Drizzle.toCheck` (`src/drizzle.ts`, through `lowerCheck`).
- **Reference:** the Schema's own decode, `Schema.is(schema)(row)`, which runs every Schema check and every `Expr.refine` rule through `Expr.evalResult` (`packages/metakit/docs/semantics.md`).
- **Existing tests read:** `test/check-conformance.test.ts` (and its mutations), `test/sql-to-check-omitted.test.ts`.
- **Summary:** **1 High**, **3 Medium**, **3 Low**.

## What these readers do

A database `CHECK` is a condition the database tests on every row it stores; a row that fails is refused. `Sql.toCheck(schema, { dialect })` writes the rules of a Schema as one `CHECK (...)` clause for Postgres or SQLite, and returns a `Result` holding the text or a `LowerUnsupportedError`. `Drizzle.toCheck(schema, table, { dialect })` writes the same condition as a Drizzle `SQL` value. Both go through `lowerCheckExact`, which does four things:

1. It reads each rule of the Schema as an expression (`Expr.rulesOfExact`): the `Expr.refine` rules, and the Schema's own numeric checks that have a reading (`isGreaterThan`, `isBetween`, `isMultipleOf` of an integer, and so on). Each is lowered with `lowerPredicate`, where a rule that is null or refused makes the row fail (`IS TRUE`).
2. It handles two built-in checks whose database behaviour differs from the reference: on SQLite a text check on a NUL-admitting `Schema.String` is left out (SQLite text may hold NUL), and on Postgres an upper bound on a number that may be NaN lets NaN pass, as Effect's order puts NaN below every number.
3. It adds a rule for each column whose members are all literals of one kind (`Schema.Literals`), `Eq.in`, with null among them where the column may be null.
4. Every Schema check it could not express goes in a list, `omitted`. `Sql.toCheckExact` returns that list. `Sql.toCheck` returns the text and discards it. `Drizzle.toCheck` has no `Exact` form at all.

The claim to hold: the table stores a row exactly where `Schema.is` accepts it.

## Answer kinds and the claim behind each

| Answer | Claim that justifies it |
| --- | --- |
| `Success(CHECK (TRUE))` | the Schema has no rule the reader can state, so it adds none |
| `Success(CHECK ((rules) IS TRUE))` | the conjunction of the lowered rules is true on the row exactly where every rule is true of it; a null or refused rule fails the row |
| `Success` with an `omitted` entry (`toCheckExact` only) | the entry names each check left out; the check is weaker than the Schema by exactly those |
| `Failure(LowerUnsupportedError)` | a rule SQL cannot state the same way (a number literal past the safe range, a text literal with a NUL, a divisor that is not a literal) |

## Findings

### H1. `Sql.toCheck` and `Drizzle.toCheck` return a weaker constraint and say nothing; the README says they fail instead

- **Severity:** High. The reader answers `Success` (a `CHECK` that stores rows the Schema refuses), where its documented behaviour is a `Failure`.
- **Location:** `packages/metakit/src/sql.ts:97-101` (`toCheck` is `Result.map(toCheckExact(...), ({ sql }) => sql)`, dropping `omitted`); `packages/metakit/src/drizzle.ts:309-317` (`Drizzle.toCheck` calls `lowerCheck`, which also drops it, and offers no `toCheckExact`). The false sentence: `packages/metakit/README.md:66`, "a rule SQL cannot express the same way comes back as a failure naming the part it could not write, so `Result.getOrThrow` throws instead of storing a weaker constraint". `src/sql.ts:93-96` says "Every rule of `schema` as a SQL `CHECK (...)` clause".
- **Probe:** `probe-review/sql-check/probe1.test.ts` and `probe7.test.ts`, the Schema against SQLite and PGlite, each dialect, each row stored or refused:

  ```
  [String pattern/sqlite] CHECK (TRUE) OMITTED effect/schema/isPattern: regular expressions have no portable core operator ...
     MISMATCH {"s":"b"}: Schema refuses, sqlite stores
  [String minLength 2/postgres] CHECK (TRUE) OMITTED effect/schema/isMinLength: counts UTF-16 code units ...
     MISMATCH {"s":"b"}: Schema refuses, postgres stores
     MISMATCH {"s":""}: Schema refuses, postgres stores
  [Union struct tag/sqlite] CHECK (TRUE) OMITTED multi-branch union checks; ...
     MISMATCH {"k":"a","n":0}: Schema refuses, sqlite stores
  [Text.schema/sqlite] CHECK (TRUE) OMITTED metakit/text/noNul
     MISMATCH {"t":"a\u0000"}: Schema refuses, stores
  [Ordinal/sqlite] CHECK (TRUE) OMITTED effect/schema/isMinLength ...; metakit/ordinal: base-62 character-set validation ...
     MISMATCH {"t":""}: Schema refuses, stores
     MISMATCH {"t":"a-b"}: Schema refuses, stores
  [Id plain/postgres] CHECK (TRUE) OMITTED metakit/text/wellFormed ...; metakit/id: composite identifier check ...
     MISMATCH {"t":""}: Schema refuses, stores
  ```

  And the two public entries, `probe3.test.ts`:

  ```
  Sql.toCheck pattern: CHECK (TRUE)
  Drizzle.toCheck pattern: Success (rule silently dropped)
  ```

  Every mismatch above is a check the `omitted` list of `toCheckExact` names; `toCheck` and `Drizzle.toCheck` give the caller no way to see it. A migration written from `Sql.toCheck(Account)` for an `Account` with `Schema.NonEmptyString` or `Ordinal.schema` or a tagged union stores the empty string, the malformed ordinal and the wrong variant. An application that follows the README (`Result.getOrThrow(Sql.toCheck(...))`) gets the opposite of what the README promises.
- **Suggested fix:** make `toCheck` and `Drizzle.toCheck` the exact form: fail with a `LowerUnsupportedError` that names each omitted check, and keep `toCheckExact` (and add `Drizzle.toCheckExact`) as the explicit way to accept a weaker constraint and read `omitted`. Where a column's SQL type already says the check (`isInt` on an `INTEGER` column) the reader may say so in the Schema's reading and leave it out of `omitted`, so a plain `Schema.Int` does not fail. Add the case to the agreement test (see M3).

### M1. A literal with a lone surrogate lowers to a rule that admits a different text

- **Severity:** Medium. The `CHECK` stores a row (`'a\ufffd'`) the Schema refuses, and cannot store the value the Schema admits (`'a\ud800'`).
- **Location:** `packages/metakit/src/sqlCheckExact.ts:403-466` (`literalRules`) and the literal writer it reaches (`literal` in `sqlPieces.ts`), which writes a lone surrogate as U+FFFD (the database stores it so).
- **Probe:** `probe1.test.ts`:

  ```
  [Literals text lone surrogate/sqlite] CHECK (... ("s" COLLATE BINARY IN ('a�', 'b')) ...)
     MISMATCH {"s":"a�"}: Schema refuses, sqlite stores
  [Literals text lone surrogate/postgres] CHECK (... ("s" IN ('a�', 'b')) ...)
     MISMATCH {"s":"a�"}: Schema refuses, postgres stores
  ```

  with `Schema.Literals(['a\ud800', 'b'])`. `probe3.test.ts` shows the same through `Expr.refine` (`Eq.in(p.s, ['a\ud800', 'b'])` lowers to `IN ('a�', 'b')`). Rules over rows that hold a lone surrogate agree with the database (`probe6.test.ts`: the reference reads a lone surrogate as U+FFFD, as the database stores it), so only the Schema's own literal, which Effect's `Schema.is` compares exactly, is out of step.
- **Suggested fix:** refuse a literal that holds a lone surrogate in `literalRules` and in a `CHECK` rule alike, as a NUL is, naming it. (Distinct literals that differ only by a lone surrogate collapse to one stored text as well.)

### M2. `Text.schema`'s own NUL check, and `Text.wellFormed`'s, are left out where they matter

- **Severity:** Medium. A check MetaKit defines itself, and could state exactly, is dropped on SQLite, where a NUL is storable.
- **Location:** `packages/metakit/src/sqlStatements.ts:84-145` (no case for the `metakit/text/noNul` and `metakit/text/wellFormed` filters); the check list comes out as `OMITTED metakit/text/noNul`.
- **Probe:** `probe7.test.ts`:

  ```
  [Text.schema/sqlite] CHECK (TRUE) OMITTED metakit/text/noNul
     MISMATCH {"t":"a\u0000"}: Schema refuses, stores
  [Text.wellFormed/sqlite] CHECK (TRUE) OMITTED metakit/text/noNul; metakit/text/wellFormed: ...
     MISMATCH {"t":"a\ud800"}: Schema refuses, stores
  ```

  This is H1's cause, but it deserves its own line because the fix is cheap and local: SQLite can state `instr("t", char(0)) = 0`, and the test `check-conformance.test.ts` (H9, last block) already asserts that a `Text.schema` column is the one case where a text check is enforced on SQLite, which holds for `isStartingWith` over it but not for `Text.schema` itself.
- **Suggested fix:** lower `metakit/text/noNul` on SQLite as `instr(col, char(0)) = 0` (Postgres cannot hold a NUL, so `TRUE` is exact there). Leave `wellFormed` omitted or refuse it, since the database cannot hold a lone surrogate.

### M3. The agreement test cannot see what H1 to M2 find, and its mutations cover two lines

- **Severity:** Medium (an agreement test that cannot fail on a case the reader claims).
- **Location:** `packages/metakit/test/check-conformance.test.ts`, `test/check-conformance.mutations.ts`.
- **Evidence:** the 400 generated Schemas hold only `Expr.refine` rules and numeric bounds on number columns, and one `Schema.String` column read by refine rules. No Schema carries `isPattern`, `isMinLength`, `Schema.NonEmptyString`, `Text.schema`, `Ordinal.schema`, `Id.make`, a literal union or a tagged union, so no row can show a dropped check; and the sweep's SQLite columns are `real` or untyped where the Schemas say `Schema.Int` (see L2). The spec has two mutations: dropping `IS TRUE`, and keeping only the first rule. This finding rests on reading the test, not on a mutation run: I drafted three mutations (drop the literal-member rule, drop the `null` member of a nullable literal column, drop the Postgres NaN clause) but did not run them, because both heavy slots were held by full suites. By that reading the first two survive the sweep, since no generated Schema has a literal member, and the third is covered only by the H9 block.
- **Suggested fix:** add to the sweep Schemas with a literal union (nullable and not), `Schema.NonEmptyString`, `Text.schema` and a pattern, each expected to either fail to lower (after H1) or be stored exactly as `Schema.is` says; add the three mutations above to `check-conformance.mutations.ts`; type the columns as the Schema's types say (`INTEGER` for `Int`).

### L1. `Number` upper bound on SQLite refuses NaN where the Schema accepts it

- **Severity:** Low. A platform limit that the reader and its test both know of (`check-conformance.test.ts` header: "SQLite stores it as NULL").
- **Probe:** `probe1.test.ts`: `[Number<=5 NaN/sqlite] ... MISMATCH {"x":"NaN"}: Schema accepts, sqlite refuses` (the Postgres clause passes NaN, as the Schema does). `node:sqlite` binds NaN as `NULL`, and `NULL <= 5` is not true.
- **Suggested fix:** say it in the `toCheck` documentation (SQLite cannot store NaN, so a `Schema.Number` column that admits NaN cannot hold it), or have the SQLite reader treat the column's `NULL` as NaN only where the Schema is not nullable.

### L2. Integer division in a `CHECK` is only exact on `INTEGER`-typed SQLite columns

- **Severity:** Low. The Schema says `Int`; a column that stores the value as a double breaks the `floor`, `ceiling` and `half-even` lowerings at the end of the safe range.
- **Probe:** `probe5.test.ts` (`Num.div(x, y, { rounding: 'floor', onZero: 'null' }) = 0`, `x = 2^52`, `y = 2^53 - 1`):

  ```
  decl='' (no affinity)  stored=false CHECK constraint failed ... Schema says true
  decl=' REAL'           stored=false ...
  decl=' INTEGER'        stored=true
  decl=' NUMERIC'        stored=true
  ```

  The remainder step `((n % d) + d) % d` rounds in doubles once `d` is a double (`2^52 + (2^53 - 1)` is not representable). The agreement test's SQLite columns are untyped or `real` (`check-conformance.test.ts:226-236`), which is how this case hid; no rule in it divides.
- **Suggested fix:** state in the `toCheck` documentation that an `Int` column must be an integer column; type the sweep's columns by the Schema.

### L3. Message for an invalid rounding mode says "not a literal"

- **Severity:** Low (message quality).
- **Location:** `packages/metakit/src/sqlIntegerDivision.ts:25-27`.
- **Probe:** `probe3.test.ts`: `Num.div(p.x, 2, { rounding: 'trunc' })` built with an untyped `p` lowers to `REFUSED ... num.div: rounding mode is not a literal`, though `'trunc'` is a literal. The condition is `!Node.$is('Lit')(modeNode) || !isRoundingMode(modeNode.value)`; the message fits only the first half.
- **Suggested fix:** two messages: not a literal, and a literal that is not a rounding mode (naming it).

## What held

Run against SQLite and Postgres (PGlite), each row compared with `Schema.is`, with no disagreement beyond the findings above:

- Number bounds (`isGreaterThan`, `isLessThanOrEqualTo`, `isBetween` with exclusive ends) over `Int`, `Finite`, `Number`, at `±Infinity`, `-0`, `1e-320`, and the safe-range ends; the Postgres NaN clause.
- Literal unions of text (quote, backslash, `?`, `$1`, `:x`, `--`, non-ASCII, case and normalisation near-misses), of booleans, nullable (`NullOr`), `optionalKey` and `optional`.
- `Expr.refine` rules over text with NUL, lone surrogates, astral characters, no-break space, `ß`, `İ`, combining marks: `Eq.is`, `Eq.in`, `trim`, `lowerAscii`, `upperAscii`, `len`, text order against `U+FFFF`, `startsWith`, `endsWith`, `contains`, `concat` (a NUL text is a refusal in the reference, and the SQLite lowering is `NULL` on it: they agree; Postgres cannot hold one).
- Integer rules at `±(2^53 - 1)` over all 81 pairs: `add`, `mul`, `sub`, `rem` (both signs, `onZero: 'null'`), `abs`, `min`, `max`, conditionals, `not`/`or`, division by a literal with every rounding mode (on `INTEGER` columns).
- Field names holding a quote, a semicolon, a space, a dot and `toString`/`constructor`; the `column` option; an empty Struct and a bare `Schema.String` (`CHECK (TRUE)`); a bare top-level number refuses with a clear reason.
- A number literal past the safe range and a text literal with a NUL are refused, not written.

## Probes

All under `C:/Users/Patrick/agent-briefs/probe-review/sql-check/`: `probe1` (Schema checks and literals, 30 cases, two dialects), `probe2`/`probe4`/`probe6`/`probe7` (rules over awkward text and integers, domain Schemas), `probe3` (the public entries, refusals, Drizzle), `probe5` (the division case on four column types), `probe8` (Drizzle's renamed columns). Results in `result*.txt`. The probe copies in `packages/metakit/test/` were deleted after each run; the mutation spec copy `zz-review-sql-check.mutations.ts` was deleted too.
