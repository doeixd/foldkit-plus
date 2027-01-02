# Run one rule as JavaScript, SQL and a proof

You want to run a withdrawal rule in a browser, enforce it in a database and check that it keeps the balance nonnegative. What if the database can express only half the rule? Dropping the other half changes which withdrawals succeed.

Write the rule once as data. MetaKit calls the language you translate to a **target** and the translation **lowering**. Each translation must preserve the answer you ask for or tell you which part it cannot translate. The [account demo](../../../examples/metakit/src/demo.ts) interprets withdrawals with a **machine** (a state machine of named transitions, stepped by `Machine.update`), queries a database through the Drizzle ORM, and checks the rule with a solver, a program that searches for counterexamples (it does not invoke the JavaScript lowering).

If you're adding a target, start with a case it must refuse. That tells you what information you need to keep through the translation.

## Read a refusal

This example uses `@doeixd/metakit` and `effect` (`^4.1.0`). A `Schema` describes allowed values. `Operation.define` declares `halve` for integers. `Row` uses `Schema.Number` so the same snippet also shows why SQL refuses it; TypeScript accepts `row.n` here, and the JavaScript target cannot translate this custom operation even for integers.

`Expr.in` builds a rule over a row (a plain record). `Ord.gt` asks whether the result exceeds zero.

A **pass** is one named, versioned translation step. A **pipeline** runs passes in order. Each entry in a target's `capabilities` (`CapabilityEntry`) is either a fixed `Pipeline` or a front-parameterized factory `(front?: Front.Front) => Pipeline` (as on `Compile.jsTarget` and `Sql.sqlTarget`). Resolve any capability with `Target.capability(target, name, front?)` rather than reading `target.capabilities.<name>` directly. Here `Target.capability(Compile.jsTarget, 'lowerExpr')` selects JavaScript's expression pipeline; run it on `positive.node`, the rule's tree of operations, and inspect the returned `Result`, Effect's success or failure value.

```ts
import { Result, Schema } from 'effect'
import { Expr, Ord, Path } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Operation from '@doeixd/metakit/operation'
import { Pipeline, Target } from '@doeixd/metakit/pass'

const halve = Operation.define({
  id: 'shop.halve',
  version: 1,
  args: [Schema.Int],
  returns: Schema.Int,
})
const Row = Schema.Struct({ n: Schema.Number })
const positive = Expr.in({ row: Row }, ({ row }) => Ord.gt(halve(row.n), 0))

const lowered = Pipeline.runSync(
  Target.capability(Compile.jsTarget, 'lowerExpr'),
  Path.nodeOf(positive),
)
if (Result.isFailure(lowered)) {
  const { target, pass, parts } = lowered.failure
  console.log(target, pass.id, parts[0].at, parts[0].detail)
  console.log(lowered.failure.message)
}
// js metakit.js.lowerExpr [ 'expression' ] the custom operation shop.halve@1 has no lowering
// [js/metakit.js.lowerExpr@1] expression: the custom operation shop.halve@1 has no lowering
```

Both `Schema.Number` and `Schema.Int` describe TypeScript `number` values. Lowering inspects the call without running `halve`. SQL cannot establish that `n` is an integer. Z3, the solver, cannot model the custom call. [All three pipelines](../test/target-refusal.test.ts) identify the same call in the original tree.

Construct the public `LowerUnsupportedError` from `@doeixd/metakit/pass` with `new LowerUnsupportedError({ target, pass, parts })`. Set `target` to your target's ID, `pass` to the failing pass's `meta` (name and version) and `parts` to a nonempty list of problems. Today all three targets stop at the first refusal and populate one part.

- `at` lists enclosing places, outermost first. Here `['expression']` locates the call in the expression. For a whole definition use an empty list.
- `node` identifies the offending term, a subtree of the rule. Wrap the original node in Effect's `Option.some` so a caller can distinguish two calls to `halve` by reference. Use `Option.none()` for a problem like a missing state Schema.
- `detail` explains why. Add `fix` when you can suggest a correction.

How you receive the error depends on the **door** (public entry point) you call.

- `Compile.expr` throws it. `Sql.toWhere`, `Sql.toValue`, `Sql.toUpdate` and `Sql.toCheck` run `Sql.sqlTarget`'s pipelines and return a failed `Result`. Drizzle's `Drizzle.toWhere` and `Drizzle.toCheck` run their own SQL lowering and rendering directly rather than `Sql.sqlTarget`. Once all inputs outside the row are known, `Graph.queryReadiness` (from `@doeixd/metakit/graph`, which checks whether a query can run in SQL) calls `lowerNode` directly — skipping the **front** (the shared initial rewrite pipeline, below) — and reports SQL preparation failures under `unsupported`.
- A transition describes a state change. `Sql.toUpdate` can also return `Transition.Refused` when the transition rejects its input. That says something about one call, while a lowering error says something about the definition.
- `Prove.z3Target`'s raw pipeline can fail with `LowerUnsupportedError`. The `Prove.*` doors do not run `Prove.z3Target`: they ask the `Solver` service (`z3Backend.solve`, which calls `z3Solve` directly), turning a lowering refusal into an undecided answer (`Unknown`) with the reason and an `unsupported` obligation, a record of what remains to check.

**Status ([Decision 248](../../../docs/design/metakit/decisions/248.md)):** pipelines return a typed `LowerUnsupportedError` so callers can locate the offending term without parsing a message, and proofs can remain undecided without reporting a false counterexample. Under Decision 248, every door runs through its target's pipeline and collects all unsupported parts in one failure.

> Read at `10dc81c87`. `../package.json:350-353`, `exprTerms.ts:211-216`, `operationCall.ts:27-33,51-59`, `ops/ord.ts:64-69`, `operationDefine.ts:134-165,439-462`, `pass.ts:11-14`, `passes/error.ts:10-59`, `compileLower.ts:99-108,509-512`, `passes/pipeline.ts:150-161`, `compileJsPipeline.ts:36-52,70`, `compileNode.ts:327-328`, `compileScope.ts:258-262`, `compileStep.ts:197-205`, `sqlLowering.ts:499-505`, `sql.ts:103-111,158-199`, `sqlStatements.ts:614-629`, `drizzle.ts:320-337`, `graph/readiness.ts:44-66`, `prove/lowerNode.ts:58-60`, `prove/solve.ts:370-406,455-469`, `../test/target-refusal.test.ts:19-98`.

## What does a target supply?

Use `Target.make` from `@doeixd/metakit/pass`. Supply an `id` and a pipeline for each job the target supports (`capabilities`). `endings` maps names to passes that turn the target's syntax tree into output. `runtime` lists the modules that output can import.

| Target                                            | What you can ask for                     | What you receive                                       |
| ------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------ |
| `Compile.jsTarget` from `@doeixd/metakit/compile` | An expression, one transition step or a machine (`lowerExpr`, `lowerStep`, `lowerMachine`; `endings.print` emits source) | A JavaScript module as data |
| `Sql.sqlTarget` from `@doeixd/metakit/sql`        | An expression, step, parameterized step template or Schema check (`lowerExpr`, `lowerStep`, `lowerStepTemplate`, `checkSchema`; `endings.text` renders SQL text; Drizzle and `queryReadiness` lower separately) | SQL with parameters, or a check with any omitted rules |
| `Prove.z3Target` from `@doeixd/metakit/prove`     | Whether assumptions allow a goal to fail (`prove` raw pipeline; `Prove.*` calls `Solver` directly) | A solver answer |

The jobs are called `lowerExpr`, `lowerStep`, `lowerStepTemplate`, `lowerMachine`, `checkSchema` and `prove`. `Target.CapabilitiesOf` gives the names available on a particular target, and `Target.capability(target, name, front?)` resolves either a fixed pipeline or a `(front?: Front.Front) => Pipeline` factory. `Compile.machine` and `Compile.machineClient` still invoke their pipelines directly rather than through `Compile.jsTarget` (the client pipeline lowers only client-callable arms).

Give each target the same initial rewrites, called the **front**. The default `Front.standard` from `@doeixd/metakit/kit` rewrites a literal `-0` to `0` and `undefined` to `null`. It leaves values inside a literal list or record alone. SQL's `lowerExpr` and `lowerStep` pipelines run the front (substituting known expression inputs first), while `checkSchema` holds no front. `Prove.z3Target`'s pipeline also holds no front; for `Prove.*` doors, the front runs in the door on the definition before the solver gets its question.

For an expression target, use `Pass.sync` with an `id`, a numeric `version`, `kind` set to `'lower'` and a `run` function returning a `Result`. Append that pass to `Front.standard` with `Pipeline.andThen`. Give `Target.make` the pipeline as `capabilities.lowerExpr`. If you need neither an ending nor an import, use `{}` for `endings` and `[]` for `runtime`:

```ts
import { Option, Result } from 'effect'
import type { Node } from '@doeixd/metakit'
import { Front } from '@doeixd/metakit/kit'
import { LowerUnsupportedError, Pass, Pipeline, Target } from '@doeixd/metakit/pass'

const lowerPass = Pass.sync({
  id: 'my.lowerExpr',
  version: 1,
  kind: 'lower',
  run: (node: Node.Node) =>
    Result.fail(
      new LowerUnsupportedError({
        target: 'my',
        pass: { id: 'my.lowerExpr', version: 1 },
        parts: [{ at: ['expression'], node: Option.some(node), detail: 'unsupported term' }],
      }),
    ),
})

const myTarget = Target.make({
  id: 'my',
  capabilities: { lowerExpr: Front.standard.pipe(Pipeline.andThen(lowerPass)) },
  endings: {},
  runtime: [],
})
```

> Read at `10dc81c87`. `pass.ts:11-14`, `passes/target.ts:14-64`, `passes/pass.ts:10-18,94-118`, `passes/pipeline.ts:95-119`, `compileJsPipeline.ts:85-99,111-127`, `compileStep.ts:155-189`, `sqlPipeline.ts:114-155,212-245,262-280`, `prove/solve.ts:82-107,385-406`, `kit.ts:17-18`, `passes/front.ts:23-30`, `passes/normalize.ts:1-23`, `prove.ts:69-84`, `prove/transition.ts:306-323`.

## What does SQL assume of a column?

**SQLite requires a UTF-8 database.** Check `PRAGMA main.encoding` on the connection that runs the generated SQL. It must return `UTF-8`. The SQL generator sees no connection. SQLite can replace U+FFFE and U+FFFF with U+FFFD while storing text in a UTF-16 database, before any comparison runs. Its binary collation also compares the stored bytes, so UTF-16 can change the order even for ordinary text. Setting the encoding after creating the database does not convert existing tables.

`Sql.toWhere`, `Sql.toValue` and `Sql.toCheck` see a Schema, not the table, so they read each column as holding and comparing the value its Schema declares. These are the column forms where that needs care (`test/sql-column-forms.test.ts`):

- **Text compares by code point.** A comparison of text, an ordering, a membership and a pattern test are pinned to code points whatever collation the column declares: SQLite's `COLLATE BINARY` on the column, Postgres's `COLLATE "C"` on the value it is compared with and in ordering and pattern tests. Postgres drops the clause where the value meets a `uuid` or enum column (see the next point). An equality or membership on Postgres is written twice, plain and pinned (`("k" = $1) AND ("k" = $2 COLLATE "C")`), since Postgres uses an index only under the collation it was built with: the plain test lets an index of the column's own collation find the rows.
- **On Postgres, a column compared as text is `text` or `varchar` under a deterministic collation.** `char(n)` pads its text with spaces that its own comparison and `char_length` ignore, and `citext` folds case, so `Eq.equals(row.c, 'a')` keeps a row the driver reads as `'a  '`, which evaluation rejects. A `uuid` compares case-blind, though the driver reads it lower case, so `Eq.equals(row.u, 'B0EE…')` keeps a row whose text is `'b0ee…'`; an enum orders by its declaration, not by code point; and text either cannot hold, or a text function of a `uuid`, makes Postgres raise. The lowering cannot see the column's type, so it answers as the column compares. `Drizzle.*`, which sees it, refuses a `char`, `citext` or collated column it reads, naming the column and the fix, and reads a `uuid`, enum, `time` or `numeric` column the driver gives as text as its text (`"u"::text`), which compares as evaluation does: an index on `("u"::text)` serves its equality, an index on `"u"` does not. Postgres builds no such index for an enum, whose labels can be renamed. A `date` or `timestamp` read as text is its ISO text (`2026-02-01`, `2026-02-01 10:00:00.5`) in a term, whatever `DateStyle` the session has; a driver in a session whose `DateStyle` is not ISO gives you another. A filter on that text uses no index: not the one on the column, and Postgres refuses to build one on the text. Where a filter needs an index, compare the column in your own SQL beside the lowered predicate, or store milliseconds in a `bigint`. The text of a `timestamptz` follows the session's time zone, and that of an `interval` its `IntervalStyle`, so a term over one is refused: store UTC in a `timestamp`, or milliseconds in a `bigint`.
- **A join compares text keys by code point.** The key of a related row (`Relation.count`, `any`, `every`, `sum`) is pinned as any compared text is: `COLLATE BINARY` on SQLite, and on Postgres the database's default collation (`COLLATE "default"`), which is deterministic, so two key columns under different collations join instead of raising, and an index under the default collation still serves the join. A key is text where the related rows' Schema declares its field text (`Sql.*`) or its Drizzle column is `text` or `varchar` (`Drizzle.*`).
- **A Postgres array may start at any index.** `'[0:1]={7,8}'` is read by the driver as `[7, 8]`, so `Arr.at(list, i)` reads the element at `array_lower(list, 1) + i`.
- **A column's type holds every value of the field's Schema, and only as itself.** `Sql.*` cannot see the type, so this is yours to keep. `Drizzle.*` sees it, and refuses a column that does not, with the types that do:

  | Field | Postgres | SQLite |
  | --- | --- | --- |
  | `Schema.Int` | `smallint`, `integer`, `bigint`, `numeric`, `double precision` | `integer`, `real`, `numeric` |
  | `Schema.Finite`, `Schema.Number` | `double precision` | `integer`, `real`, `numeric` |
  | text | `text`, `varchar` | `text` |
  | `Schema.Boolean` | `boolean` | `integer` |

  A `double precision` column under `Schema.Int` is read as a `bigint`, so a sum past 2^53 is refused as evaluation refuses it. A `numeric` under `Schema.Finite` may hold more digits than a number, so two of its values can be read as one: it is read as `double precision`, unless it declares 15 digits at most (`numeric(12, 2)`), which a number carries exactly. Each cast keeps an index on the bare column from serving the comparison. A `real` column holds `0.1` as another number, so `Eq.is(row.rate, 0.1)` finds no row. The library must also read the column as the field's value: a `bigint` in Drizzle's `mode: 'number'`, a SQLite `integer` in `mode: 'boolean'` for a `Schema.Boolean`.

  These Postgres columns are read and not written, because the database stores another value and says nothing: an integer type under `Schema.Finite` (a fraction is rounded), `numeric` under `Schema.Finite` (15 digits, or its scale), a `varchar(n)` whose Schema admits longer text (spaces past `n` are cut), `uuid` (upper case is lowered), and a `date`, `time`, `timestamp` or `numeric` read as text (`'2026-1-1'` comes back as `'2026-01-01'`). `Drizzle.toUpdate` refuses a write to one. A value the database itself refuses, such as one past `smallint`, needs no check: the statement fails.
- **`-0` reads as `0`.** A SQLite column with no declared type keeps `-0.0`, and a Postgres `double precision` does too, so a number `Sql.toValue` gives is normalized on both dialects; a value whose kind the Schema does not say is refused, since SQL cannot tell whether it is a number.
- **A `Schema.Boolean` column holds `true` or `false`.** `Sql.toCheck` checks it holds one of them: on SQLite, which types a column by nothing, the `1` or `0` a boolean is stored as. On SQLite it also checks that a number column holds a number and a text column text (`typeof("n") IN ('null', 'integer', 'real')`).
- **A row has a column for each field its Schema declares, and for nothing else.** The fields of a struct are columns named by their path (`address.city` is `address_city`). A key of an open record has no column, so reading one is refused, and so is any statement over a table where two fields come to one name, such as `a_b` beside `a: { b }`: give one another name with `column`.
- **A struct that may hold no value has no column of its own.** `Sql.toCheck` checks that its columns are all null, or that each field under it that is never null holds a value, since no `NOT NULL` can say "null only with its struct".
- **A value stored in a form only its decode reads is not checked.** SQL cannot tell which text decodes to a `BigDecimal` or a `DateTimeUtc`, so `Sql.toCheck` refuses such a field by name and `Sql.toCheckPartial` lists it in `omitted`.
- **A list is one parameter, and a statement binds only so many.** `Eq.in(row.id, ids)` binds its whole list as one value, however long it is: JSON text on SQLite, the text of an array on Postgres. So lists of any length share one statement to prepare. A statement that binds more than 32,766 values on SQLite, or 65,535 on Postgres, is refused by name. A service may take fewer: for Cloudflare D1, which takes 100, pass `parameterLimit: 100` to the function that writes the statement, and one past it is refused where you write it, not where it runs.
- **A term is at most 400 deep, and its statement nests no deeper than the dialect parses.** A term nested deeper (a chain of 401 `Bool.and`s) is refused by name before anything recurses into it. A statement whose parentheses nest deeper than 750 on SQLite (its parser stops at 1,000 levels of expression and ran out of stack at 831 parentheses) or 1,500 on Postgres (its parser ran out of memory at 3,501) is refused by name instead of handed to the database: a sum of 200 additions already nests about 1,000 deep. Build a long chain as a balanced tree (`Bool.and` of halves) or split it.
- **The parameters (`env`) are read where the term reads them.** Each value a term reads is read once, and a part of `env` it does not read, whatever it holds, is not looked at. A symbol among the values read is refused by name.

## How do you keep data out of the source text?

Build a tree of the target's syntax as data. Keep values distinct from instructions. The **printer** converts that tree to the final form. Never paste a value the printer did not print. Bind it separately, quote it according to the language, or use a typed constructor.

- JavaScript's `print` ending writes the module as source. It quotes property names and writes `__proto__` as a computed key so it creates an ordinary field. You can run the same tree directly or print a compiled function with `Compile.source`.
- SQL builds ordered pieces for text, columns and values. The expression pass renders each bound value as a placeholder and records its parameter in order, including repetitions. A `CHECK` constraint uses the literal printer instead.
- Z3 builds solver terms with separate flags for null and refusal. Its pass submits terms to the solver directly. It needs no text printer.

**Status ([Decision 248](../../../docs/design/metakit/decisions/248.md)):** emitted source is produced by a separate ending so printing can be tested independently. Solvers that consume their own terms pass them directly to the solver API, avoiding an extra print-and-reparse translation.

> Read at `10dc81c87`. `compileJs.ts:12-63,112-134,147-166,344-360`, `compileJsPipeline.ts:72-78,122-127`, `compileStep.ts:112-119,197-205`, `sqlPieces.ts:28-56,101`, `sqlText.ts:100-126`, `sqlPipeline.ts:126-155,217-225,278`, `prove/lowerTypes.ts:17-27`, `prove/lower.ts:34-67`, `prove/solve.ts:138-145,385-405`.

## Where does each operator's translation belong?

Keep the translation beside the operator it implements, either on its descriptor (the data defining the operator) or in a neighbouring module. The **reader**, the code that interprets or translates a definition, imports the translation. A value such as an operator or transition must never import a reader. Only a reader that needs every operator should assemble the complete table.

SQL has a table covering every built-in operator, including explicit refusals for list writes. Z3 assembles a complete table from groups. JavaScript handles some calls separately and looks up others in a partial table. It names the operator when it finds no entry. For custom operations SQL can select a translation by database dialect, the particular SQL a database speaks.

**Status ([Decision 248](../../../docs/design/metakit/decisions/248.md)):** operator coverage uses a checked, exhaustive table assembled from groups, where each entry either translates or refuses by name. Adding a new built-in operator then forces a decision at compile time, even for a target that cannot implement it.

Use only names exported by the owning package entry. Never import a value module's private helper, recover a hidden field through a cast or symbol, or install a callback in another module to get around that boundary. If a required fact is missing, record it and refuse the affected part until a typed public way to read it exists.

> Read at `10dc81c87`. `sqlLowering.ts:86-100`, `sqlOperators.ts:91-96,415-432`, `operationSql.ts:115-142,199-225`, `prove/lower.ts:59-67`, `compileNode.ts:42-74,327-351,481-487`, `../test/support/valuesAndReaders.ts:1-28`, `../test/base-boundary.test.ts:131-169,284-309`.

## Which version should run the output?

Name the helpers your output calls and the version it expects. The **runtime** supplies those helpers. A **prelude** loads them before the program runs.

JavaScript lists `@doeixd/metakit/lowered` and `@doeixd/metakit/lowered/structured`, the latter for structured keys such as a pair of fields. The printer imports only the names used. SQL and Z3 list no runtime imports. The Z3 backend separately records its encoding (how it represents rules as solver terms) and reads the solver package version.

`Target.runtime` accepts plain module names or `RuntimeContract` entries (`{ entry, contract }`) naming the observable helper contract version; `Compile.jsTarget` already declares `{ entry: '@doeixd/metakit/lowered', contract: 'metakit/lowered@1' }` and `{ entry: '@doeixd/metakit/lowered/structured', contract: 'metakit/lowered-structured@1' }`. Stored SQL (`@doeixd/metakit/sql/stored`, which wraps `Sql.sqlTarget`'s statements) keys each statement by the definition's content hash (`fingerprint`), the dialect, serialized options, and the Schema's hash where present. The key also includes the compiler version, `Pipeline.identity` (each pass's name and version in order), and any custom operations' lowering identities. Binding `Target.runtime` contracts into a unified `Target.identity` cache key across stored SQL, kept proofs, and lowered JS is still planned.

**Status ([Decision 248](../../../docs/design/metakit/decisions/248.md)):** targets record the required runtime or prelude contract alongside the output and include it in the cache key, rejecting mismatches before execution. A helper can change its answer while the printed call stays identical.

> Read at `10dc81c87`. `passes/target.ts:38-45`, `compileScope.ts:15-22,66-77`, `compileLower.ts:442-450`, `compileJs.ts:147-166`, `lowered.ts:14-41`, `loweredStructured.ts:1-24`, `keySelection.ts:16-29,70-81`, `sqlPipeline.ts:271-280`, `prove/solve.ts:284-292,370-374,401-406`, `passes/pipeline.ts:141-143`, `sqlStoredCompile.ts:41-79,143-176`.

## How do you know the target agrees?

Before relying on an answer, generate calls and run them through both the target and the **reference**, the implementation that defines the rule's meaning. Use `evalNode` from `@doeixd/metakit/build` for an expression and `evaluateStep` from `@doeixd/metakit/transition` for a transition.

- For an expression, compare values, nulls and refusals with their reasons. For a step, compare the next state, changed paths and emitted records in order, or the reason the step refused. Pass `onWrite` to `evaluateStep` to capture the writes that changed state.
- For SQL, execute the statement on each supported database. A `WHERE` keeps a row only for true. A selected value can represent a refused calculation as `NULL` or a database error. Test an enclosing operation that could mistake refusal for null, such as one that substitutes a default.
- For a proof of `True`, evaluate the predicate on every generated input in scope. For a transition, run each step and decode the resulting state against its Schema. A write rejected for violating that Schema also contradicts the proof.
- Replay each `False` witness, the input said to break the rule. Check that the input is allowed and actually breaks it. Count `Unknown` answers where the reference finds a counterexample and fail above a fixed ceiling.

Use the [shared test cases](../src/conformanceShapes.ts), grouped by input shape. Include null, `NaN`, `-0`, text containing a zero byte, both safe integer limits and values just beyond, lists containing these, partially known operands and values rejected by their Schema. Test pairs, branches the rule skips and fields whose names collide with generated names, such as a database helper's columns. Fail if the generator misses an applicable shape or the target declines every translation. Add each newly discovered disagreement to the generator before fixing it.

For JavaScript, `Law.runs` from `@doeixd/metakit/pass/laws` compares execution of the tree with the reference. `Law.prints` compares the loaded output with that tree. Bind the test to the pass by reference. Change a translation to give a wrong answer and verify that the test fails. List it beside the reader in the [inventory](./inventory.md#answering-readers).

> Read at `10dc81c87`. `build.ts:56-66`, `transition.ts:49`, `ops/eval.ts:138-166`, `transitionRun.ts:36-62`, `transitionStep.ts:101-112,190-216`, `loweredBase.ts:71-78,252-254`, `sql.ts:103-125`, `sqlOperators.ts:218-232`, `conformanceLowerings.ts:155-197,285-300`, `conformanceShapes.ts:9-62`, `passes/laws.ts:68-98,144-194`, `../test/pass-pipeline.test.ts:191-225,267-320`, `../test/conformance.test.ts:264-271`, `../test/transition-conformance.test.ts:46-83,340-364,381-388`, `../test/prove-invariant-conformance.test.ts:690-738`, `../test/support/shapes.ts:31-49`.

## How do you test a host in another process?

A **host** runs the translated program. Send it one program and many calls together, so startup costs apply once and a refusal on one call leaves the rest testable.

**Status ([Decision 248](../../../docs/design/metakit/decisions/248.md)):** the batch format is a versioned Effect Schema carrying the target identity, program, and calls with distinct IDs. Each call carries its inputs (including starting state for an independent step) and encodes special values such as `NaN` and `-0` explicitly where the transport would lose them.

Return one tagged result per ID as data. A success carries a value (possibly null) or the step's state, writes and emitted records. A refusal carries its reason and location. For example, if calls A, B and C return zero, refuse an invalid input and return null, the test must receive all three answers.

Check the version and decode the replies before comparing by ID. Fail the test on a crash, malformed reply, missing ID, duplicate ID or unexpected ID. None tells you that the rule refused. JavaScript already distinguishes expression failures (`refusal`) from step failures (`why`).

> Read at `10dc81c87`. `compileLower.ts:51-52,407-427,505-542`, `loweredBase.ts:28-39,71-78,252-254`, `loweredStep.ts:208-212`.

## Appendix: private dependencies (maintainer status)

These findings are a maintainer audit of existing targets, triaged in [Decision 248](../../../docs/design/metakit/decisions/248.md) (point 7). If you are writing a new target, avoid these dependencies: [MetaKit's plan](../../../docs/design/metakit-PLAN.md) rule 23 requires using a value's public interface (a public re-export counts even if the import names the original file). Paths below without a prefix start in `packages/metakit/src` (read at `10dc81c87`; intro references `../../../examples/metakit/src/demo.ts:37-58,109-118,148-199` and `passes/target.ts:1-6`).

Count each hidden field, private import source and installed callback once. The import list covers modules that define other values. It excludes shared utilities and the reader's own implementation.

**Hidden fields in JavaScript**

1. `compileNode.ts:259-275` searches symbols by description for `metakit/Rec.keyedHold` and reads `plan`, `field` and `structured` to rebuild a record field. See `nodeOps.ts:83` (re-exported at `nodeKey.ts:28`) and `writeHolds.ts:654-670`.
2. `compileRows.ts:192,239-245` recovers the key for a per-row guard through `metakit/eachGuard`. See `machineEachFold.ts:36,177`.
3. `compileRows.ts:193,207-208` recovers a refusal reason through `metakit/eachPatch`. See `machineEachFold.ts:39,506`.

**Imports from other value modules**

4. `absent.ts:7` supplies the deletion marker `Absent` to `compileNode.ts:11,534`. The runtime exports the same symbol as `ABSENT` from `loweredBase.ts`.
5. `compileLower.ts:33,472-474` selects client-callable transitions with `machineTypes.ts:209-214` (`isClientArm`).
6. `compileNode.ts:40,250,393` uses `HoldPlan` and `isPlainOptionPlan` from `writeHolds.ts:26-66,639` to recognise stored representations. `passes/held.ts:20,57-58` also uses `HoldPlan`.
7. `passes/held.ts:21,40-43` derives those representations from a Schema with `compileHoldPlan` from `writeHoldsOf.ts:382`.
8. `compileRows.ts:20,348` and `sqlKeyed.ts:9,325` recognise a lookup by key with `pinOf` from `keyedPin.ts:83`.
9. `sql.ts:14,185` and `sqlStoredCompile.ts:15,281` extract the chosen key field with `fieldOf` from `fieldSelector.ts:42`.
10. SQL uses `bindingKey`, `identityTable`, `namedBy` and `Identified` from `operationImplementations.ts:84-124` to identify custom operations. See `operationSql.ts:11,142` and `sqlStoredCompile.ts:19,96,126-136`.
11. SQL and Z3 use `taggedUnion` or `variantChecks` from `variantWrite.ts` to inspect variants, and Z3 asks a written literal as the writer stores it with `storesExactly` from `writeHoldsOf.ts`. See `sqlPresence.ts:13,63`, `sqlStatements.ts:65,232,311`, `prove/shape.ts:10,509`, `prove/fits.ts:17,261` and `prove/transition.ts:30,236,459`.
12. `prove/patchRows.ts:14,260` checks which list a write reads with `readsList` and `readsTargetOf` from `transitionPatch.ts:8-17`.
13. `prove/witness.ts:11,294-302` uses `recorded` from `transitionRecorded.ts:95` to replay a rejected write without its final state check.
14. All three reach beyond the exported error type for `refusal`, `within` or `explain` in `passes/error.ts:38-68`. See `compileLower.ts:42`, `compileScope.ts:11`, `sqlPieces.ts:5`, `sqlStatements.ts:25`, `prove/lowerTypes.ts:3`, `prove/fn.ts:19`, `prove/solve.ts:20` and `prove/transition.ts:34`.
15. SQL and Z3 read bounds through `numberShape`, `lengthIn` and the types `End` and `NumberShape` from `passes/shapeSchema.ts:29-49,172,291`. See `sqlStatements.ts:19,685` and `prove/shape.ts:7,98,154`.

**Callbacks installed in the JavaScript runtime**

16. `loweredRows.ts:21,325` installs a table builder in `loweredTable.ts:55-71`. `loweredCopy.ts:226` calls it when copying rows.
17. `keyedTree.ts:137` installs a way to read tree nodes in `loweredTable.ts:78-89`. `loweredWrittenTable.ts:53` uses it to inspect a table.

> Read at `10dc81c87`. For module roles and exports see `../test/support/valuesAndReaders.ts:7-28,364-378`, `../package.json:30-339`, `pass.ts:11-14` and `../test/base-boundary.test.ts:131-176,284-309`.

What should a rule return? See [expression and transition semantics](./semantics.md). How can you share a rewrite? See [rewrite your terms once for every target](../../../docs/guides/write-a-language.md#rewrite-your-terms-once-for-every-target).
