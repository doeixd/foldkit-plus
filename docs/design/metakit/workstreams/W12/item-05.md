# W12 item 5: Typestate on `Transition`

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 5". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-21).** Not started. Phases exist (W5 step 5.2); nothing in `src/transition*.ts` indexes a `Transition` by phase.

A transition indexed by the phase it leaves and the phase it enters, and a per-phase vocabulary of available intents (`#612`, 2026-11-28 15:05, its stages A and C). It extends W5 step 5 and waits for its stage 2.

*Reviewed* ([kinds](../../reviews.md)): bout and Jev, with type tests; a design review of the typestate's shape.
