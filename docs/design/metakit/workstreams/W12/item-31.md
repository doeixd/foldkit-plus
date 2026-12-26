# W12 item 31: Effect's dates and numbers in the state

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 31". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-21).** In progress. The held forms and `fromBigDecimal` are built (`edb810e9e`, `e45c6539f`); `examples/metakit/src/dogfood-treasury` declares a `BigDecimal` and a `DateTime.Utc`. Unverified: that its rules are proved and run by SQL as "Done when" asks, and the refusal shapes in the sweeps.

(row 126).
- **(a) Probe.** `DateTime.Utc`'s and `Duration`'s held values and their exact ranges, read from `DateTime.ts` and `Duration.ts`; that a `BigDecimal` normalises to units at a scale without loss where the check holds; what today's path does with each host value.
- **(b) The held-forms table** as one module, with `Option` (item 27) and sets (item 30) moved onto it.
- **(c) `Decimal.fromBigDecimal` and `Money.fromBigDecimal`**, timestamps through `DateTimeUtcFromMillis` and `Schema.Date`, and `Schema.Duration`.

*Tier:* judgement. *Done when:* an example's state holds a `BigDecimal` price and a `DateTime.Utc`, its host code uses Effect's own functions on them, and its rules are proved in exact integer arithmetic and run by SQL over an integer column; the encoded side of `Money.fromBigDecimal(code)` has the interface (`Artifact.schemaInterface`) of `Money.make(code)`; a value with more fractional digits than the scale, units past the safe range, a timestamp past a `Date`'s range and an infinite `Duration` are each refused by name, and each is a shape of row 78 drawn by the sweeps; a zoned time and a `BigInt` are refused where the accessor is built; a day operator over a timestamp is a type error on its own line; no value is rounded anywhere, held by a mutation.

*Reviewed* ([kinds](../../reviews.md)): bout, mutations and Jev; a design review of the held forms; a reader review of each reader over a `BigDecimal` and a `DateTime.Utc`, one per run.
