# W12 item 34: Effect's traits on MetaKit's values

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 34". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** In progress. `Equal`, `Hash` and `Inspectable` on `Expr` and `Path`, and `Eq.equivalence` and `Ord.order`, are built (`cf1b50882`, `014083936`). Not met: nothing on transitions or definitions, no `Brand` in the domain Schemas, no 243-object check, no ceiling measurement. P18 came from part (e). Audited by reading at HEAD, nothing run.

(rows 129 and 130).
- **(a) Probe.** What `Equal.equals` and `Hash.hash` answer, cost and throw today for two equal expressions, two paths, a fold's element read after its body returned, two transitions; whether `operationDefine.ts:396` calls equal Schemas built apart different; what a node with a prototype does to the codec, `structuredClone` and each test for a plain object; entry bytes and instantiation counts before.
- **(b) `Equal` and `Hash`** from `Node.key`, on nodes and definitions.
- **(c) `Inspectable`** without the printer.
- **(d) `Pipeable`** on definitions, with their combinators in both forms.
- **(e) `Eq.equivalence` and `Ord.order`** (row 129).
- **(f) `Brand`** in the domain Schemas, by the type test.

*Tier:* judgement: it is the identity of every value the package exports. *Done when:* a generated test holds, over row 124's terms, that `Equal.equals(a, b)` is `Node.key(a) === Node.key(b)` and that equal values have equal hashes; a `HashMap` keyed by expressions built apart finds one entry; `45a811d37`'s four-deep term is 243 objects after a call and after a prefix, as before; the note states which way `Equal` and the content hash imply each other, with a test; no kernel module calls `Equal.equals` on a node; every entry is inside W3 step 8's ceilings and a page that imports no printer ships none, both measured; `Eq.equivalence` and `Ord.order` agree with the operators on generated values and throw at definition for a Schema that admits NaN, a NUL or, under an order, a null; the domain Schemas hold no cast, and a mixed scale or currency is still an error on the mismatched argument; a mutation spec. If (a) shows a prototype cannot be had, the fallback of row 130 is taken and the row amended.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a design review, since the item sets the identity of every value the package exports.
