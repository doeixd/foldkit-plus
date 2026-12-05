# W12 item 52: A machine's Messages as a Schema, and an installation

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 52". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-05).** Not started. Added from [the MetaKit UI design](../../../metakit-ui-DESIGN.md), sections 1 and 9. Probed for the design (`packages/metakit/.rdesign/run.ts`): `Machine.dispatch` and `Machine.update` take a typed Message, and nothing turns a value of unknown shape into one without a cast; `Machine.intent`'s Message Schema has an input of `Schema.Unknown` (item 39's probe 2). A step does decode a Message's input.

The model has two ways in, and each lacks a value today.

- **(a) A machine's Messages as one Schema.** `Machine.messages(machine)`: the union of tagged structs `{ _tag, input }`, one per transition, each input the transition's own Schema, derived and never written by hand. It is what a server decodes a posted form into, what a journal entry (item 46) and an agent's call hold, and what a devtool's event stream carries. A transition is still named by value in code (rule 22); the tag is its name on the wire, where a string is allowed. A machine with a transition whose input Schema needs a service says so in the union's type (row 65).
- **(b) An installation.** A value an authority already decided, entering the model with no guard: a server's answer, the URL on Back, the state a resumed page carries, a replicated document's checkpoint. It is a write of a root, or of a part of one, with a delta reported as a step's is (`ObservedWrite`), decoded against the root's Schema, and journaled as an installation (item 46(a)). It is not a transition: it has no input, no guard and no emitted records, it cannot be sent by a control, and only the code that speaks for that root's authority may make one. Foldkit Plus has the split today as `ModelRef.set` and `WritableProjection.set` beside `Message → update` (`docs/state-model.md`).
- **(c) Roots.** A model's top-level parts each declare their authority and, for a page with no script, where they live between two requests (the URL, the server, the page, or script only; the design's section 9). MetaKit gives the declaration and the check that a transition of one root's machine writes no other root; what each place means is the successor's.

Each part has an admission under §4.3.

*Needs:* item 32 (tagged unions as Effect declares them) for (a); item 2 for an installation's delta; item 44 for roots as parts of one machine. *Tier:* judgement.

*Done when:* the cart's posted `Pay` is decoded from a request body of unknown shape into a Message by `Machine.messages` and stepped, with no cast, and a body with a wrong tag, a missing input field or an extra key is refused with the Schema's own error; a type test shows the union's member for `Add` carries the row's key; an installation of one row of a keyed root reports one keyed write and never evaluates a guard; a transition that writes a root its machine does not own is refused where it is built; a generated test holds "install the value a step produced" equal to the step on every generated state; a mutation spec; the changelog entry.
