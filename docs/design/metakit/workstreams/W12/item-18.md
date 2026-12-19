# W12 item 18: Short-circuit control flow as derived helpers

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 18". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-12).** Built: `Expr.andThen(left, right, nulls)` and `Expr.orElse(left, right, nulls)` in `exprTerms.ts` beside `implies` and `when`, exported through `Expr`. Each is plain TypeScript that builds `Expr.when`, not an `Fn`. The null policy is a value of `Expr.NullAs` (`Null()`, `False()`, `True()`, a `Data.taggedEnum`) with no default; `False` and `True` settle the condition with `Eq.is(left, true)` and `Eq.isNot(left, false)`, so a refused left still refuses. Operands are typed `boolean | null`, and the result type has null only under `NullAs.Null()`. Commits: `9dab352ec` (code, `short-circuit.test.ts`, `.test-d.ts`, `.mutations.ts`; the catalog's short-circuit case in `derivations.test.ts` is now the helper, and the `Fn` case stays as the test of strictness), `b00c5b850` (`semantics.md` §4, the skill reference, the changelog), `20b6ae4f6` (the generated inventory). The test holds a model of the contract against evaluation, the interpreter, `Compile`, SQLite as a value, the solver (`Prove.invariant` proves `orElse` of an always-true left over a refusing right, and refuses `Bool.or` of the same), and `sql-parity.test.ts` runs the six policy terms on Postgres, SQLite and Drizzle (its `held` now uses `Expr.holds`). Seven mutations, all killed. Not done: the reviews (bout review, Jev).

**Status (2026-12-04).** Not started. `and` and `or` are the database versions; no short-circuit helper. Audited by reading at HEAD, nothing run.

(`#648` P1 #6): `and`/`or` keep database (Kleene) logic and evaluate both operands; where an author wants JavaScript-style short circuit, a standard-library constructor derived from `If`/`Match` with an explicit null policy, and a test that a refused operand in the branch not taken does not refuse. By row 60 it is a helper, plain TypeScript that builds `Expr.when`, and not an `Fn`: a guarded call checks every argument.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev.
