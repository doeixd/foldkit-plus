# Reader review: `Sql.toWhere`, `Sql.toValue` and `Sql.lowerNode`

- **Date:** 2026-12-14
- **Commit reviewed:** `6debf0919`
- **Reviewer:** Claude Sonnet 5.5 (reader review run, one reader)
- **Reader under review:** the SQL lowering of an expression (`packages/metakit/src/sql.ts`, `sqlPipeline.ts`, `sqlLowering.ts`, `sqlPieces.ts`, `sqlText.ts`, `sqlRender.ts`, `sqlBuilders.ts`, `sqlOperators.ts`, `sqlElementAt.ts`). `Sql.toWhere` writes a boolean expression as a `WHERE` predicate, `Sql.toValue` writes any expression as a value for a `SELECT` list, and `Sql.lowerNode` is the lowering both run, returning pieces of text, columns and bound values.
- **Reference:** `Expr.evalResult` and `packages/metakit/docs/semantics.md`.
- **Probes (untracked, outside the repository):** `C:/Users/Patrick/agent-briefs/probe-review/sql-where/` (`p1` to `p6`, each with its `.out.txt`).
- **Summary:** **0 High, 2 Medium, 2 Low.** No probe found SQL answering where evaluation answers differently.

## What the reader answers, and the claim behind each answer

Three answer kinds, all in `semantics.md`, "SQL and refusal":

1. **A value or truth.** Where evaluation gives a value, the SQL gives the same one (a boolean as `1` or `0` on SQLite). `toWhere` keeps a row only where the term is true.
2. **`NULL`.** Where evaluation gives null, or refuses. SQL has no refusal, so a refusal is `NULL` (or an error the database raises), which is an answer only where nothing uses it as a value; where something would, the lowering writes the test of refusal beside the value.
3. **A `LowerUnsupportedError`.** Where the lowering cannot write the term so that it agrees (a kind SQL does not tell apart, a literal SQL cannot hold, a call it has no lowering for).

Every value reaches the statement as a bound parameter. I read the emitters to check it. A `Value` piece is built in one place (`literal` in `sqlPieces.ts`), which refuses NaN, infinities, numbers past ±(2^53−1), text holding a NUL, objects, symbols and any refusal; `renderer` in `sqlText.ts` binds each one (`params.push(...)`) and writes only `?`, `$n` and a cast. The only text pieces built from a variable are `quoteIdent` of a column, table or alias name, `String(at)` of a safe integer (`sqlElementAt.ts`) and constants (`SAFE`, `PAST_SAFE`, `EARLIEST_DAY`). Inlining (`inlineLiteral`) happens only where `renderer` is called with `inline: true`, which is `toCheck`'s DDL. Probe `p3` sent eleven hostile strings (`'; DROP TABLE r; --`, `" OR 1=1 --`, `$1`, `?`, a backslash, `%_`, U+2028, `/* */`, `''`, an astral character, a lone surrogate) through `eq.is`, `str.contains` and `eq.in` on both dialects: none appears in any text, and each is in `params`.

## Probes and what they found

| Probe | What it asked | Result |
|---|---|---|
| `p1` | 49 terms over 10 rows (values at ±(2^53−1), `-0`, 5e-324, 1e308, NBSP, BOM, U+2003, U+0085, a combining mark, an astral character, `\ufffd`), `toValue` on PGlite and SQLite and `toWhere` where boolean. Arithmetic at the ends of the safe range, `neg`, `abs`, `min`, `clamp`, text operations, conditionals, `coalesce`, Kleene `and`/`or` over a refusing operand | every answer the reference's, every reference refusal `NULL` |
| `p2` | 52 terms over 8 rows on SQLite, with columns declared `COLLATE NOCASE` and `COLLATE RTRIM` and rows holding NUL (`a\u0000b`, `\u0000`, `x\u0000`): equality, `in`, `among`, order, `starts/ends/contains`, `len` (SQLite's own `length` stops at a NUL), `trim`, `concat`, `match` over a case-folding enum column | zero disagreements, zero database errors |
| `p3` | hostile text (above); 1,000 and 40,000 candidates; 18 odd `env` values (NaN, `-0`, infinity, NUL text, `undefined`, `Option.some`, Date, bigint, objects, holes, symbol, function, 2^53, throwing getter, Map, lone surrogate) | see M2 and L1; every other value a named refusal or the right answer |
| `p4`, `p5` | time of a left-nested `Num.add` chain | M1 |
| `p6` | an `env` `-0` and an `env` lone surrogate through `toValue` | `-0` is `0` as evaluation gives it; see L2 |

One apparent disagreement was a driver artifact, not the lowering: PGlite gives back `"x"` for the text `"\ufeffx"` (its decoder strips a leading BOM), so `p1`'s `str.concat`, `upperAscii`, `lowerAscii` and `trim` of that row differ on Postgres by the BOM. The column itself reads the same way; SQLite keeps it.

## Medium findings

### M1. Lowering time doubles with each level of nested arithmetic

- **Source:** the lowering path of `num.add`, `num.sub` and `num.mul` (`sqlBuilders.ts` `exact`, reached through `lowerCoreOp` in `sqlLowering.ts`, which has no memo of a lowered child). The cause is not located to one line: the output text grows linearly, so some operand analysis in the path (`checkOperandKinds`, `integerArithmetic`, `safeOperand`, the shape reads) is run again at each level. A same-depth chain of `Bool.not` is fast (500 levels in a few milliseconds).
- **Probe:** `p4.test.ts` and `p5.test.ts`, `Num.add(Num.add(… , 1), 1)` over an integer column, depth by depth:

```
add depth 15 postgres: 151 ms, text length 2589
add depth 20 postgres: 5335 ms, text length 3454
add depth 20 sqlite: 6997 ms, text length 2463
depth 12: front 1 ms, lowerNode(sqlite) 98 ms, evalResult 2 ms, toValue mul chain 95 ms, toWhere(add chain) 71 ms
depth 16: front 0 ms, lowerNode(sqlite) 587 ms, evalResult 0 ms, toValue mul chain 1163 ms, toWhere(add chain) 887 ms
depth 18: front 0 ms, lowerNode(sqlite) 2396 ms, evalResult 0 ms, toValue mul chain 4089 ms, toWhere(add chain) 3440 ms
```

  Doubling per level puts thirty terms at about an hour (extrapolated); a first run of `p3` with chains of 500 and 3,000 terms never returned and had to be killed. Evaluation of the same term takes under 3 ms, and the shared front 1 ms, so the cost is in the SQL lowering alone.
- **Why Medium:** no wrong answer, but a long sum or product of columns (a generated report, a policy summed over many fields) hangs the caller, and the lowering has no budget that would turn it into a refusal.
- **Fix:** find the repeated traversal and compute each operand's kind, bounds and nul and NaN facts once per node (a `WeakMap` over `Node`), and add a test that lowers a 200-term sum inside a time budget.

### M2. A `Symbol` in `env` makes `toWhere` throw

- **Source:** the specialization step of `sqlPipeline.ts` (`specializeExprPass`, `under({ partial: env })`) builds a `Lit` of the value, and `Node.key` throws.
- **Probe:** `p3.test.ts`, `Sql.toWhere(Eq.is(row.n, env.p), { env: { p: Symbol('x') } })`:

```
env p=symbol postgres eq: THROWS Error: [metakit] a literal cannot hold a symbol; a Lit node built by hand with one has no key
```

  `toValue` of the same value is a `LowerUnsupportedError` ("a literal of type symbol is not a value a column holds"), as is every other odd value in the list.
- **Fix:** have `specializeExprPass` refuse a value no `Lit` holds as a `LowerUnsupportedError` naming the parameter, so both doors answer alike.

## Low findings

### L1. 40,000 candidates lower, and the database refuses them

`Sql.toWhere(Eq.oneOf(row.n, [0..39999]), { dialect: 'sqlite' })` succeeds with 40,000 parameters; SQLite then raises `Error: too many SQL variables` (its limit is 32,766; Postgres's is 65,535). It is a loud error, not a wrong answer, but a lowering that knows the dialect could refuse it by name or bind the candidates as one list.

### L2. `toValue` of text with a lone surrogate gives U+FFFD

`Sql.toValue` of the text `"\ud800"` (from `env`) comes back from SQLite as U+FFFD, where `Expr.evalResult` returns `"\ud800"`. `semantics.md` says strings are *compared* after this replacement, so every comparison agrees (`p1`: `eq.is` against `"\ud800"` agrees), but it does not say a returned value is replaced. Say it in `toValue`'s doc comment.

## The agreement test

Named mutation the tests kill: in `sqlBuilders.ts`, `textOrder`, replacing `` q`(${left} ${operator} ${right} COLLATE "C")` `` with the same over `lower(...)` is declared in `sql-parity-rows.mutations.ts`, and `sql-parity.test.ts`'s `str.lt` cases over mixed-case text on PGlite fail it. `consumers-review.mutations.ts` and `soundness-sql*.mutations.ts` declare the SQLite `COLLATE BINARY` removals (`startsWith`, the foreign-key join, `whereId`), killed by the NOCASE columns of `sql-shapes.test.ts`. I did not run `pnpm mutate` and did not mutate the source, so these kills are read from the specs, not reproduced.

## What agrees

Everything else I tried: arithmetic at ±(2^53−1) refusing as `NULL`; `-0` read as `0`; NaN and infinities refused as literals; NUL screened on SQLite for text operations (`len`, `contains`, `startsWith`, `endsWith`, `trim`, `concat`, order); NOCASE and RTRIM columns compared exactly; Kleene `and` and `or` with a refusing operand; `coalesce` over a refusing fallback; conditionals and `match` over a case-folding column; an `eq.in` of an empty list; a `toWhere` of a non-boolean (a named refusal); two paths naming one column (a named refusal); a hostile column-name function is the caller's.

## Not covered

Custom operations and their claims, `Rows` over related tables, unions of structs and keyed lists, which other probes and `sql-shapes.test.ts` hold; Drizzle (`Drizzle.toWhere`) was not reviewed here.
