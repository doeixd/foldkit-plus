# W12 item 37: Casts designed out, a family at a time

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 37". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-21).** Not started as an item. No lint holds the casts. `node scripts/metakit-casts.mjs packages/metakit/src` now counts 1,586 (935 by its non-null pattern, which reads high; 112 `as unknown as`, 44 `as never`), against 472 on 2026-12-04; why it grew was not looked into.

The final audit (W10) lists every cast with its justification. That is too late and asks the wrong question: a cast on a public boundary is a type promise nothing enforces, and the time to remove it is while the API can still change shape. This item moves the work forward and changes its aim from justifying casts to designing them out. Added 2026-12-04 from an inventory of `packages/metakit/src` taken that day by reading, with a script that strips comments and strings; about thirty sites were read in full and the group sizes are approximate.

**The count, corrected.** W10's baseline of 892 casts was a plain search that also counted prose, `as const` and import renames. Counted properly there are 472 casts in `src` on 434 lines, in 113 of 241 files: 19 `as unknown as`, 10 `as never`, no `any`. Only 57 carry a comment saying why. The tests hold 187 more and `examples/metakit/test` 13, against the rule that a test or an example never casts. The count is `node scripts/metakit-casts.mjs packages/metakit/src`, which prints the totals and the files with the most casts; its non-null count is a pattern match and reads high.

**The families, in the order to take them.** One design change usually removes a family.

1. **A generic the implementation cannot express** (about 196 lines). A body built from erased parts is cast to the declared generic result: `fnCombinators.ts` casts merged parameter Schemas and whole clause lists to `P1 & P2`; `aggregates.ts` returns `exactTotal(...) as A` and `Number(delta) as A` for a generic `A`; `Operation.define`'s builder is a variadic function cast to a declared arity with only a run-time length check behind it. This is the family most likely to hide a real mismatch. Row 139 (operations generic in a Schema) reshapes the largest part of it, so it is designed with that row and not before.
2. **Objects built as `Object.assign(Object.create(proto) as X, { … })`** (about 13 lines, but every public value: `Machine`, `Policy`, `Relation`, `Transition`, `Expr`). A forgotten field never fails the check. One typed constructor per family, which takes the fields and returns the value, removes these and the phantom `undefined as never` brands with them. W12 item 34's shared prototype is where it lands.
3. **A typed transition, codec or expression widened to its `unknown` form** (about 77 lines, most of the `as unknown as`). Mostly harmless, with exceptions on public parameters: `can.ts:72` accepts a hand-made arm that has only `name` and `when` and fails when run; `transitionCommutes.ts` and `pairs.ts:262` erase the same way. An erased `AnyTransition` with a typed accessor, stored once, removes the cast at each lookup and closes those.
4. **A brand applied by a cast** (about 27 lines): `CalendarDayValue`, `OrdinalValue`, `Digest<Kind>`, and a plain codec cast to a branded one in `id.ts`, `decimal.ts` and `money.ts`. W12 item 34(f) already moves the domain Schemas to `Schema.brand`; this extends it to `Digest` and to a validating constructor wherever a value is branded outside a Schema.
5. **Narrowing `unknown` to a record to index it** (about 82 lines), **scalar casts of erased operation arguments** (16), **key lists re-typed after `Object.keys` or `fromEntries`** (11; `machinePhases.ts:156` is the sharp one, where the cast is the only link between the phase names and the type), **annotation bags** (12) and **the solver's sorts** (8). Internal, mostly guarded at run time. Each gets one checked helper in place of the repeated cast, or its comment.

**What the tests' casts say about the API.** Each is a place the types fall short, and each becomes a ledger entry or a fix:

- `params as Array<SQLInputValue>` at about forty sites: a SQL fragment's parameters are not typed as a driver's input. `#719` reported this and is closed; the casts remain, so either the fix did not reach these sites or it did not hold.
- `Inspect.toJsonSchema(x) as { … }` at eight sites: the result is untyped.
- `Expr.evaluate(partial, { … } as State)`: evaluating over part of a state has no typed way.
- No exported constructor for `ArtifactFingerprint`, so a test forges one.
- A decoded witness is read by string key and cast (`w['state.balance'] as number`).
- Thirty-six `as never` pass a deliberately wrong value to show a run-time throw. These are legitimate in intent; they take a named helper (`illTyped(value)`) so a search for casts finds only the real ones.

*Found 2026-12-05 by item 41 (d)* (casts in `operation*.ts` 38 to 29). One cast left in `operationDefine.ts` hides a real mismatch: `claims as Node.ForeignClaims & C`, where `C` types an `invertible` claim's inverse as an operation but the descriptor stores that operation's descriptor. Family 1 designs it out: the claim's stated type and its stored type are one, or the stored one is read through a function that says the difference. *Done 2026-12-05 by item 40 (`33895605f`), the second way:* a descriptor's claims are typed `Operation.StoredClaims<C>`, which holds an inverse as its descriptor, and a type test holds it; the cast stays, now stating what is stored, because a generic body cannot relate `C`'s conditional claims to the stored shape. Casts in `operation*.ts` 29 before and after.

*Needs:* row 139 for family 1; item 34 for families 2 and 4. Families 3 and 5 and the tests' list need nothing and may start. *Tier:* judgement for families 1 to 3 (each is a public type's shape); ordinary for the rest.

*Done when:* no `as unknown as` and no `as never` remains on a value an exported function returns or accepts, each either designed out or, where TypeScript cannot say it, checked at run time where it is built with a type test of the public signature; every remaining cast in `src` carries a `// cast:` line with its reason, held by a lint script that counts them and fails on a new one without it; `packages/metakit/test` and `examples/metakit` hold no cast but the named ill-typed helper; the count is recorded here before and after, by the same script; W10's type-safety row reads this item's result instead of repeating it.

*Reviewed* ([kinds](../../reviews.md)): bout and mutations per family; Jev where a family changes an exported signature.
