# W12 item 40: An operation generic in a Schema

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 40". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Decided (row 139) and probed, with a prototype over public imports (its record is [`probes/r139-results.md`](../../probes/r139-results.md); the prototype's files are in the untracked folder `packages/metakit/.r139/`). Nothing built.

The kernel's operators are generic (`eq.is` over any comparable type) and a custom operation has one fixed tuple of argument Schemas, so an author who wants one operation over several types mints an id per type by building a string, and nothing says those are one operation under one law. Row 139 admits `over`, with the measurements.

- **(a) `over` on `Operation.define`** (and on `derived`, as the note decides): a function from Schemas to the signature and the claims, written inline. The result, called with Schemas, is the operation at them; instantiations are kept by content, so two builds of one Schema give one value. `Claims` is rewritten as one flat conditional per claim.
- **(b) One implementation and one lowering** for every instantiation: `Operation.implement` and `lowering` accept the generic. `Language` and `Artifact.registry` hold a generic and several instantiations.
- **(c) Identity**: `id@version` in every table, as now; the content identity adds the interfaces of the instantiated argument and result Schemas (row 97); a call's entry in a fingerprint carries its signature's interface, and the wire's operation reference its fingerprint. This is K38's fix and lands in item 38's new version of the canonical form, so every hash moves once.
- **(d) Evidence per instantiation**: obligation names and kept evidence include the instantiation.
- **(e) List arguments and results of an operation** (row 117's deferred half): the probe is the build that needs them, since `append` outside the kernel can only be a helper over the kernel's own operator without them. Admitted or declined in the note with every reader's answer.

*Needs:* item 38 for (c); item 25(d). It is designed with item 37's first family, since both reshape `operationDefine.ts`. *Tier:* judgement.

*Done when:* a design note with the admission under §4.3 and rows 117 and 139 amended with what building it showed; the prototype's cases are tests: `larger(Qty)($.q, 7)` infers with no annotation, and a wrong argument, a wrong path, a refused Schema, a third argument and a false claim are each an error on their own line (type tests with the negative cases); an id with a core prefix reads as a sentence; two operations of one id and different signatures are refused by name by every table, each of probe 1's rows a test that failed first (K38); an example uses one generic operation at two Schemas with one implementation, one SQL lowering and evidence for each; instantiation counts and bytes are recorded against W5's integer language and held by its ceilings; `Language.describe`, a decoded artifact with two instantiations, and the checker's and the prover's answers on a call of one are each tested; a mutation spec; the changelog.
