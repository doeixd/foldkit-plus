# Run one rule as JavaScript, SQL and a proof

You write a rule once, say "an order may ship only when it is paid", and you want it in three places: as plain code on a page, as a `WHERE` clause in the database, and checked by a solver before you deploy. Each place speaks a different language, and each can meet a part of the rule it cannot say: a custom operation the database has no SQL for, a check the solver does not model. When that happens you want the same answer from all three: which part, which term, and which step of the translation gave up.

In MetaKit a rule is a **definition**: an expression (a typed term over an environment, built with `Expr`), a transition (a named change to a state: a guard that says when it may run, and the writes it makes), a machine (named transitions over one state, each one of its arms), or a Schema's rules. MetaKit calls each language a definition is translated into a **target**, and translating it **lowering** it. A target is a value you can read: what kinds of definition it lowers, the steps it takes, and what its output needs when it runs. Every target refuses what it cannot lower with one error, `LowerUnsupportedError`.

## The three targets

A target is a `Target` (from `@doeixd/metakit/pass`). It has four parts:

- `id`: its name, which its refusals carry.
- `capabilities`: each kind of definition it lowers, as a pipeline of passes. A **pass** is one small step with a name and a version; a **pipeline** runs passes left to right (`Pipeline.runSync`, or `Pipeline.runEffect` once a pass is effectful). There are four capabilities: `lowerExpr` (an expression), `lowerStep` (a transition's step: running it once on a state and an input), `checkSchema` (a Schema's rules as the target's check) and `prove` (a question answered by a solver).
- `endings`: passes that turn the target's tree (its syntax as data) into output.
- `runtime`: the entries its output imports when it runs.

| Target | From | `capabilities` | `endings` | `runtime` |
| --- | --- | --- | --- | --- |
| `Compile.jsTarget`, id `js` | `@doeixd/metakit/compile` | `lowerExpr`, `lowerStep` | `print`: the module as ES module source | `@doeixd/metakit/lowered`, `@doeixd/metakit/lowered/structured` |
| `Sql.sqlTarget`, id `sql` | `@doeixd/metakit/sql` | `lowerExpr`, `lowerStep`, `checkSchema` | none: its lowering pass writes the text | none |
| `Prove.z3Target`, id `z3` | `@doeixd/metakit/prove` | `prove` | none: its output is the solver's answer | none |

The types say which capabilities a target has: `Compile.jsTarget.capabilities.checkSchema` is a type error, and `Target.CapabilitiesOf<typeof Sql.sqlTarget>` is `'lowerExpr' | 'lowerStep' | 'checkSchema'`.

You rarely run a pipeline yourself: `Compile.expr`, `Compile.transition`, `Sql.toWhere`, `Sql.toValue`, `Sql.toUpdate` and `Sql.toCheckExact` run these. `Compile.machine` and `Compile.machineClient` run pipelines of their own that lower every arm of a machine; they are not capabilities.

Every pipeline that lowers a term begins with the **front**: the rewrites each target runs a term through first, so JavaScript, SQL and the solver read the same term. The standard front, `Front.standard` (from `@doeixd/metakit/kit`), holds one pass, `Normalize.pass`, which writes a literal `-0` as `0` and `undefined` as `null`. A language adds its own rewrite after it and passes the front as the `front` option of `Compile.*`, `Sql.*`, `Drizzle.*` and `Prove.invariant`, `Prove.transition` and `Prove.machine`; [Write your own typed language](../../../docs/guides/write-a-language.md#rewrite-your-terms-once-for-every-target) shows one.

## Read a refusal

The rule below calls a custom operation, `halve`, declared to take an integer, on a field that holds any number. No target can lower it: JavaScript writes no custom operation, SQL cannot tell the argument is an integer, and the solver models no custom operation. Here the JavaScript target refuses it.

```ts
import { Result, Schema } from 'effect'
import { Expr, Ord } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Operation from '@doeixd/metakit/operation'
import { Pipeline } from '@doeixd/metakit/pass'

const halve = Operation.define({ id: 'shop.halve', version: 1, args: [Schema.Int], returns: Schema.Int })
const Row = Schema.Struct({ n: Schema.Number })
const positive = Expr.in({ row: Row }, ({ row }) => Ord.gt(halve(row.n), 0))

const lowered = Pipeline.runSync(Compile.jsTarget.capabilities.lowerExpr, positive.node)
if (Result.isFailure(lowered)) {
  const { target, pass, parts } = lowered.failure
  console.log(target, pass.id, parts[0].at, parts[0].detail)
  console.log(lowered.failure.message)
}
// js metakit.js.lowerExpr [ 'expression' ] the custom operation shop.halve@1 has no lowering
// [js/metakit.js.lowerExpr@1] expression: the custom operation shop.halve@1 has no lowering
```

`positive.node` is the expression's term, the tree of operations it is made of. Run `Sql.sqlTarget.capabilities.lowerExpr` or `Prove.z3Target.capabilities.prove` on the same term and each fails the same way, with its own `target`, its own pass and its own words in `detail`.

A `LowerUnsupportedError` holds:

- `target`: the target's `id`.
- `pass`: the name and version of the pass that refused, one of the passes of the pipeline that ran.
- `parts`: every part it could not lower, at least one. A part has:
  - `at`, the places around it from the outermost (a machine's arm, then a write such as `the write to balance`), empty where the part is the whole definition;
  - `node`, the term it refused, as `Option.some` of the very node your definition holds, where the refusal is of one term (here, the call of `halve`);
  - `detail`, why;
  - and an optional `fix`.

Its `message` is `[target/pass@version]` and then each part's places and detail.

How each function gives it to you:

- `Compile.*` throws it.
- `Sql.*` and `Drizzle.*` (the same SQL as Drizzle ORM `SQL` values) return it as the failure of a `Result`. Beside it is `Transition.Refused`, for an input the transition's input Schema refuses. Where the transition is a machine's arm, its parts are placed under `the transition "Name"`.
- `queryReadiness` (`@doeixd/metakit/graph/readiness`), which asks whether a query can run once its parameters are known, reports it as `unsupported`.
- The proof functions (`Prove.invariant`, `Prove.transition`, `Prove.machine`) never fail with it. A goal the solver cannot lower is proved neither true nor false: the answer is `Unknown`, with an obligation (the note of what was left undecided) of kind `unsupported` whose detail is the parts' places and details.
- `Prove.z3Target`'s `prove` capability, run yourself, fails with the error itself.

Every SQL refusal names the pass `metakit.sql.lower`, including one that comes while the SQL text is being written. SQL chooses some things only as it writes the text: a dialect's SQL for a custom operation, the table a relation reads, the column a path names. Every solver refusal names `metakit.z3.lower`.

## Stored SQL is keyed by its pipeline

`@doeixd/metakit/sql/stored` keeps compiled statements in an `EvidenceStore`, a store you provide that keeps a value under a key, so a statement compiled once is read back the next time. A statement's key holds the package version and its pipeline's identity (`Pipeline.identity`: each pass's `id@version`, in order), so a `WHERE` is keyed by `metakit.specialize@1->metakit.normalize@1->metakit.sql.lower@1`: the term is specialized under the parameters you give, run through the front's one pass, then lowered. Given a front holding a pass of your own, the key names that pass too. A change to a pass that could change a statement's text bumps that pass's `version`, and every statement it wrote is compiled again.

## What a target supplies, and what it must not do

A target supplies:

- a tree of its syntax as data (a module of JavaScript statements for JavaScript, SQL pieces for SQL, the solver's terms for Z3);
- the passes that lower each capability to that tree, and the endings that write it out;
- one refusal, `LowerUnsupportedError`, naming the part, its term and the pass;
- the entries its output imports at run time, where it imports any;
- a lowering for each operator it accepts, refusing the others by name.

A target must not read a field a MetaKit module keeps private. It must not put into its output a value it did not write through its own printer, such as an object pasted into JavaScript source or a string spliced into SQL: only its printer knows how to write a value so that it reads back the same.

Each target is held to the reference evaluator (MetaKit's own evaluator, whose answer says what a term means) by tests that generate inputs and compare answers:

- For JavaScript these are `Law.runs` and `Law.prints` from `@doeixd/metakit/pass/laws`.
- For SQL they are the conformance and parity tests, run on SQLite and Postgres.
- For the solver they are replayed counterexamples: a `True` is never contradicted by evaluation, and a `False` comes with a witness that replays.

The laws are bound to a target's passes by reference. The `Target` value therefore carries no test code, and importing it pulls no test harness into the code you build.

Every target today runs in your own process. A target whose output runs in a host of its own, such as a WebAssembly module, would answer each call's value or refusal as data, as a lowered JavaScript step answers `{ ok: false, why }`, and would be held to the reference the same way.
