# W12 item 18: Short-circuit control flow as derived helpers

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 18". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Not started. `and` and `or` are the database versions; no short-circuit helper. Audited by reading at HEAD, nothing run.

(`#648` P1 #6): `and`/`or` keep database (Kleene) logic and evaluate both operands; where an author wants JavaScript-style short circuit, a standard-library constructor derived from `If`/`Match` with an explicit null policy, and a test that a refused operand in the branch not taken does not refuse. By row 60 it is a helper, plain TypeScript that builds `Expr.when`, and not an `Fn`: a guarded call checks every argument.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev.
