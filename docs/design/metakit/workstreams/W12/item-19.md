# W12 item 19: The cross-project fixtures

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 19". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-12).** Built, in one commit: six fixtures (`test/cross-fixture-{tagged-match,structured,nested-bindings,shared-dag,contract-call,invalid-law}.test.ts`), the reader helpers they share (`test/support/crossReaders.ts`: the reference against prepared and partial evaluation, `Compile`, SQL on SQLite and Postgres, `Prove`, the abstract checker, and the artifact codec with the fingerprint and printing), the misuse type tests (`test/cross-fixture.test-d.ts`) and six mutations, all killed (`cross-fixture.mutations.ts`). Where a reader cannot answer it declines by a named `LowerUnsupportedError` (JavaScript on `rec.get` and on a foreign operation, SQL on a record and on a list column) and the fixture pins the reason. Two disagreements are `it.fails` with a comment, for the coordinator: JavaScript declines a tag match whose branches read no field of the variant ("no root Schema" for `shape._tag`) where SQL lowers it, and `Expr.show` prints every fold's element as `element`, so two folds reading different elements print the same text. A trusted rewrite policy on a false identity claim gives wrong residuals and goals (shown in `invalid-law`); a `verified` policy and `attestClaims` catch it. Not done: the reviews (bout review, Jev: no published signature changed).

**Status (2026-12-04, superseded).** Not started. None of the listed fixtures was found by name. Audited by reading at HEAD, nothing run.

(`#648`, 2026-11-27): tagged `Match`, structured construction, nested bindings, a shared DAG, a contract-bearing call, and an invalid claimed law, each compared with the reference on every reader it reaches, with negative compile tests. Law-driven normalisation and e-graphs (`#648` P2 #9) are not before W10; reopen when evidence gating and reader parity hold and a build needs a rewrite the current rules cannot do.

*Reviewed* ([kinds](../../reviews.md)): bout, and mutations for each fixture that holds a behaviour.
