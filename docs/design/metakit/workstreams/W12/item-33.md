# W12 item 33: Descriptions from the Schema's annotations

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 33". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** In progress. `inspect.ts` uses Effect's `toJsonSchemaDocument` (`9779aaf45`, `765a7844d`). Not met: no changelog entry; the test of a title and examples in a witness and a refusal was not found. Audited by reading at HEAD, nothing run.

(row 128).
- **(a) Probe.** Today's `Inspect.toJsonSchema` and Effect's `toJsonSchemaDocument`, side by side, for every Schema the examples describe; what Effect's gives for a declaration with no JSON codec and for the domain Schemas.
- **(b)** `Expr.refine` and the domain metadata reach Effect's document through the filter's own annotation; the reader's side is the Schema mapped through the held forms.
- **(c)** The hand writer deleted; a title in witnesses and refusals; `examples` shown, and drawn first by item 29.

*Tier:* ordinary; it is W9's kind of work and is listed here because it changes a published function's output. *Done when:* `inspect.ts` builds no JSON Schema of its own; (a)'s differences are each listed in the changelog as a fix or a change; a field given a `title`, a `description` and an `examples` once appears with them in an operation's description, in a transition's description of its reads, in a witness and in a refusal, by one test; a documented and an undocumented copy of one definition have one hash; row 8's probe file asserts the functions used.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev.
