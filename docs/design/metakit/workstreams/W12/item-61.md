# W12 item 61: A family and a factory generic in a Schema

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 61". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-11).** Not started. Added from `#749` by row 204 ([the review](../../probes/fable-rfc-754-749-2026-12-11.md), which probed the cases below with a scratch type test under `pnpm typecheck:fast`). Probed: a family as a plain function and a consumer over two implementations pass with no annotation; a factory that moves a generic value and places a concrete machine passes; an operator on a generically typed path in a generic body, and a factory generic in the Schema itself (`P extends Schema.Top`), do not type-check.

An operation generic in a Schema is item 40. This item is the rest of what a language author asks: a family of related Schemas with operations over them, and a transition or machine parameterized by a Schema. It adds no export.

- **(a) The guide.** A section of `docs/guides/write-a-language.md`, "Make it generic": a family as a plain function from a Schema to a record of Schemas and instantiated operations; a machine factory that takes `Schema.Codec<A>`, moves the generic value and places a concrete machine with `Machine.lift`; what does not compile and why (an operator on a generically typed path in a generic body; a factory generic in the Schema itself); that genericity is TypeScript's and a reader sees only the instantiation; that a law on a family is checked per instantiation. Every snippet compiles.
- **(b) Type tests.** `test/generic-factory.test-d.ts` holds the passing cases (a family at two Schemas; a consumer over two implementations; a moving factory; a placed machine) with a negative case each, and the failing cases under `@ts-expect-error` with one line saying which conditional type defers, so a toolchain that lifts the limit fails the file.
- **(c) The example.** Item 40's example ("one generic operation at two Schemas with one implementation, one SQL lowering and evidence for each") is written as a family: its Schemas, its operation and a law, at two Schemas, with a concrete machine placed in a state built from it, and one builder that derives a term from an admitted Schema through public facts only. One example serves both items.
- **(d) The limit recorded.** A line in `docs/agents/traps-types.md`: *Take a factory's Schema parameter as `Schema.Codec<A>`, never `P extends Schema.Top`*, with the two error texts.

*Needs:* item 40's design note (row 204 part C) for (c). Parts (a), (b) and (d) need nothing and may run now. *Tier:* ordinary; (a) follows `docs/agents/writing-docs.md`.

*Done when:* the guide section passes a cold reader; the type test is green and each `@ts-expect-error` is shown necessary; the example runs with no cast, no private import and no annotation at a call site; the trap is written.

*Reviewed* ([kinds](../../reviews.md)): bout; a cold reader of the guide section; a types review of (b).
