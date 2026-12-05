# W12 item 26: Entity's rows as MetaKit records

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 26". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Not started. The inventory of part (a) is not written. Audited by reading at HEAD, nothing run.

(maintainer, 2026-12-01: "the entities we already have should be records?"; row 119). An Entity's row is already a value of a `Schema.Struct`, so there is one record notion and nothing to convert. What is Entity's own is its layer of expression wrappers and the stored-form reading. Two parts, in two stages:
- **(a) The inventory, in stage 1** (after item 25; no code in Entity but item 25's test). Written from `packages/entity/src/expr/`, `refine.ts`, `invariant.ts`, `write.ts`, `writeTransition.ts` and `variants.ts`, and from who imports each (Guard, Remote, the Drizzle and SQLite bindings): which wrappers restate a MetaKit constructor and could be that constructor over a record; which hold something Entity owns (relations, collation, stored-form typing, derived members, Selections); which of Entity's public exports change if the first kind go. It also says whether row 113's column rule for a union is built from Entity's variant CHECK. The result amends row 119.
- **(b) The slice, in stage 3** (row 84: inside the first slice, billing or inventory on a real SQL target; `docs/direction.md`, stage 3). Entity's rules, refinements, query tests and writes are MetaKit expressions over the Entity's own Schema through `Rec` and paths, with the wrappers of the first kind gone or thin. It moves with the packages that read Entity's expressions, not alone. *Done when:* the slice's example behaves as before under its end-to-end test; Entity's conformance suite and its bindings' are green with no assertion weakened; no source file of Entity holds a second record or row type beside the Schema; a rule written once is read by Entity's judge, the SQL bindings, `Prove` and the description; no cast in Entity's tests or the example; the public names that changed are in the changelog with their replacements.

*Needs:* item 25 for (a); MetaKit UI's plan and stage 3's gate for (b) (`docs/direction.md`, "The order"). Part (b) is recorded here so the record design is held to it; it is not closed by this plan.

*Reviewed* ([kinds](../../reviews.md)): for (a), a design review of the inventory; for (b), bout, mutations and Jev over Entity's changed exports.
