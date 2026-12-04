# W12 item 2: Footprints

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 2". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-04).** Not started. Footprints exist in `graph.ts` and `transitionObserve.ts`; the four classes (exact, must-read, may-read, unknown) are not written. Audited by reading at HEAD, nothing run.

A transition's reads and writes as *exact*, *must-read*, *may-read* and *unknown*, usable by `/graph` for dependency indexing without running the transition (`#612` body and 2026-11-28). Check what `can.ts`, `graph.ts` and `machine.ts` already compute, then write what is missing.
