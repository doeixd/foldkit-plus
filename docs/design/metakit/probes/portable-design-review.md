# Review of the portable-programs design note

**Date:** 2026-12-14. **Under review:** [`metakit-portable-DESIGN.md`](../../metakit-portable-DESIGN.md) as committed in `8bb2b1066`, written by another model family. **Source read at:** `d7791e28c` (the note's cited revision) and HEAD; `packages/metakit/src` is identical at both. **Reviewer:** the default Claude model, given the note, the plan, rows 208, 215 and 248 and the source, not the note's conclusions as settled. **Writing rules:** `docs/agents/writing-docs.md`.

## The problem

You want a program written somewhere other than TypeScript (an editor, a Rust service) to produce a MetaKit rule or state change that another program can check and run, with the same answers the TypeScript reference gives. Today you can send the calculation, but the receiver must already know the types: what each input may hold, what a field's bound is, which failure to report first. If you also want the receiver to reserve all its memory up front, it must know how large every value can be.

The note proposes five things to close that gap:

1. A new, self-contained bundle format (version 3) that carries the types with the calculation.
2. A content hash (the identity used to reuse compiled output and proofs) that covers every check a run can observe. The note found two cases where today's hash gives two different programs one identity.
3. A portable form of a Schema (the Effect description of a type) that can be rebuilt on the other side.
4. A support report from each host (the program running it), checked against the program before any call, and a law that compares a host's answers with the reference.
5. Rules for when a host may promise fixed memory, derived from the Schemas' bounds.

**The short answer.** The note's facts hold up: every probe I re-ran gave its numbers, digit for digit. Its two collisions are real, and there is a third it treats only as an export concern. Its design is careful but builds two things that already exist: Effect ships a reversible, persisted Schema form with a rebuilder for every standard check, and row 215 already decided that a step's state Schemas enter its executable identity. Two of its concepts (a profile and a support report) are one concept. Its section on fixed memory restates row 208 and should not be a new row. The plan edits are mostly right in order but put a soundness fix behind a feature gate, and two of them edit files they should not.

## 1. What I checked, and what I found false or unsupported

I re-read every cited location at `d7791e28c` and wrote four probes. Each was written under the session scratchpad (`probe-portable/zz-probe-portable-{a,b,c,d}.test.ts`), copied into `packages/metakit/test/`, run with `npx vitest run` from the repository root, and deleted at once. The outputs quoted below are from those runs.

### Confirmed

- **The opening example.** The three-row table decodes, evaluates and hashes to `sha256:5917666c…d216`, as the note says. The first row's hash is SHA-256 of `["metakit/expr@4",{"_tag":"Lit","value":1}]`: computed independently with Node's `crypto`, both give `sha256:c4d751aa…e999`.
- **Version and excess fields.** Changing `codecVersion` to 3 fails with `ArtifactDecodeError`. A top-level `extra` field passes `decodeExpr`. `bundleDecode.ts:366-369` decodes with `onExcessProperty: 'error'`.
- **Domains.** `hash.ts:27-55` has `expr@4`, `transition@5`, `schema@2`, `signature@1`, `operation@2`, `fn@2`, `machine@2`; the note's proposed bumps are each one above. (`schemaInterface.ts:19,285` still says `schema@1` in two doc comments: a stale comment, not the note's error.)
- **Limits.** `artifactLimits.ts` holds depth 64, 2,048 nodes, 65,536 UTF-16 units per string.
- **Targets today.** `passes/target.ts:22-27` lists four capabilities, and `runtime` is `ReadonlyArray<string>` (`:42`).
- **Literals and observed values.** `artifactWire.ts:99-116` refuses non-finite and `-0` literals; `transitionObservePrepare.ts:37-45` and `loweredObservedTable.ts:99-133` escape `undefined`, non-finite numbers and `-0`. So row 248 point 6 ("values in the artifact's value codec", which "keeps `-0`, `NaN` and absence") rests on a codec that refuses exactly those values. The note is right that this is a gap in an accepted row.
- **Laws.** `passes/laws.ts:66-98` returns `{ checked, declined }` and does not fail when `checked` is zero.
- **Shape and prover caps.** `passes/shape.ts:412` (`VALUES_CAP = 64`), `prove/shape.ts:79` (`MAX_POSITIONS = 64`).
- **Transformations.** `Schema.NumberFromString` and `Schema.Number` have one fingerprint (`sha256:b3896fdf…`), because the projection reads the type side (`schemaInterface.ts:262`).
- **Negative zero.** `Schema.Int` admits `-0` and keeps it: `decodeUnknownSync(Schema.Int)(-0)` is `-0`.

### False or unsupported

1. **"Reopen only the omitted inputs in rows 97, 107 and 140."** The state check's place in the executable identity is already decided, by row 215's answer to finding M2: "The executable identity binds the owners and their placement order, apart from the order-free Schema interface." Row 215's "Stored formats and hashes" orders the executable hashes, goldens and manifests regenerated, and W12 item 66 (`workstreams/W12/item-66.md:117`) carries it. It is unbuilt, not undecided. The note does not cite row 215, so its fix reads as a new decision and its plan edit places it in W4 instead of item 66.
2. **"Keep effective check and field order in `schema@3`."** Row 215 decided the opposite: an order-free interface. Proposing an ordered one reopens that answer, which §9.1 allows only with a better design shown. The note does not say it is reopening anything. Section 3 below weighs the two.
3. **"A promise to parse strings would be lost."** True of the fingerprint, but no step can observe it: a step checks its input and its state on the type side (`semantics.md` §6, step 1 and step 6; `wholeCheck.ts:333-334`). `NumberFromString` and `Number` accept the same values at every place a step reads. The equal fingerprint is correct for execution. What is lost is the encoding, which a portable program does not carry (values cross in the value codec). The consequence the note draws, refusing every transformation at export, is stronger than the evidence.
4. **"Require a verifiable origin" for a check.** No such origin exists to verify. Effect's check identity is an annotation anyone can write (`SchemaRepresentation.d.ts:11-24`). Probe C1: a filter `n => n < 3` annotated as `effect/schema/isBetween` with `{ minimum: 0, maximum: 255 }` projects to the same interface and fingerprint as the real check, yet refuses 10 where the real one accepts it. This is a third collision, and it exists locally today, not only at export. Section 4 gives the fix that needs no origin.
5. **"Several hosts can implement one profile" with two profiles `checked-k3@1` and `checked-k3-ext@1`.** The note also says extension support "is reported by exact reference". If the report lists the extension triples a host has, the second profile says nothing the report does not. Section 2 explains.
6. **"Admission ... unique keys."** `JSON.parse` keeps the last of two equal keys silently, so this needs a hand-written parser as stated. The note's own canonical-bytes rule gives it for free; Section 2 says how.

## 2. The design: one idea that explains more of it

The note's pieces are each sound. What it lacks is the one value they are all functions of. Here is that value, stated plainly:

**A portable definition is one canonical value: a node table and a type table, under a profile.** Its identity is a hash of that value. A host's support is a profile. Checking a program against a host is the same readiness check MetaKit runs today. Everything else (the hash, the support check, the bounds a layout reads) is a reader of that one value.

Four changes follow from it.

### Use Effect's own reversible Schema form

The note's §2 proposes to make MetaKit's interface projection reversible by hand: a closed grammar, payload validation, a rebuild with "the actual Effect constructor", 1,500 to 2,500 lines. Effect 4.2 already ships this. `SchemaRepresentation.toRepresentation` and `toJson` write a Schema as a persisted document; `fromJson` and `fromRepresentation(document, { revivers })` rebuild it. A **reviver** is the rebuilder for one check identity; Effect exports one per standard check (`isIntReviver`, `isBetweenReviver`, `isMaxLengthReviver`, `isMaxCodePointsReviver` and about forty more, `SchemaRepresentation.d.ts:628-1458`). Both directions are marked stable.

Probe D1 round-tripped a struct `{ z: Int between 0 and 255, a: String at most 8 units, l: Array of Int at most 8 }` through JSON and back with five revivers:

- the rebuilt document is byte-identical to the original's;
- decoding four values (one valid, three each failing a different check) gives identical results from both, the failing path included;
- MetaKit's fingerprint of the rebuilt Schema equals the original's;
- the document keeps declaration order (`propertySignatures` in order `z`, `a`, `l`).

Probe D3: with no revivers, `fromRepresentation` throws `Missing reviver for effect/schema/isInt`; a filter with no identity cannot be written at all. So a closed catalogue is simply a profile's list of revivers.

So the portable type is Effect's document, narrowed by the profile. MetaKit adds what Effect does not have:

- a reviver for an `Expr.refine` rule (its id, its local node table as payload; the projection already writes it, `schemaInterface.ts:72-91`);
- the `metakit/domain` annotation, kept in the hash as today;
- a strict gate before `fromJson`, because Probe D3 shows `fromJson` accepts an extra top-level key;
- the profile's narrowing: which tags, which revivers, which limits.

MetaKit's hashing interface stays what it is, a projection of that same document. This is the AGENTS.md "at home in Effect" measure: Effect code that already persists Schemas reads ours with no adapter, and the code MetaKit writes shrinks to the four items above. I estimate 500 to 900 lines in place of 1,500 to 2,500, with the two round-trip laws unchanged.

### A support report is a profile

Today a profile is a value (`ReadinessProfile`, `languageReadiness.ts:20-30`): an id, the operators and node kinds it admits, and its limits. `Language.readiness(expr, profile)` says, at each place, what is outside it. The note's support report lists codec, profile and catalogue revisions, root kinds, nodes, operators, type and check kinds, write ways, extension triples and limits. That is a profile with more fields.

Make it one thing. Widen `ReadinessProfile` with the fields the note lists (the reviver ids it revives, the write ways, the extension triples it implements, its limits). A published profile is such a value; a host's report is such a value generated from the target's rows (row 248 point 4); a host may only narrow a published profile. Readiness then answers both "is this program in the language" and "will this host run it". That removes `checked-k3-ext@1`: a foreign call is admitted where the report lists its triple. It also makes the note's "partial host publishes its exact subset" a narrowed profile, with no new concept. Rule 5 (valid, implemented, supported and permitted are four questions) stays whole: the published profile answers *valid*, the host's narrowed profile answers *supported*, and authorization stays the application's manifest, as the note says.

### One sharing rule for nodes and types

The note inlines every Schema at every position and defers a type table until repetition "hits the byte limit". A table is the better first format for three reasons. A state Schema is repeated in every arm of a machine and every path read of it, so a two-arm machine already carries it many times. The node table already has a sharing rule (children first, share the first structurally equal row, reject a forward or unused row), and types can use exactly that rule. And switching later is a codec version 4 and another round of fixture migration under rows 103 and 110, which costs more than doing it once now. The hash is unchanged by the choice: it reads the expanded meaning either way.

### Admit canonical bytes by one comparison

The note asks a receiver to check UTF-8 without a byte-order mark, one JSON value, unique keys, valid escapes and canonical spelling. A producer must already write canonical JSON to compute a hash. So admit a document only when its bytes equal the canonical writing of their own parse. That one comparison refuses duplicate keys (the parse drops one, so the bytes differ), whitespace, key order and number spelling, with no hand-written parser. Size and nesting limits are still checked before parsing, as the note says.

### Say that version 3 reopens the Reffect plan's D2 and D3

The Reffect adapter plan decided that Rust never walks a Schema (D2: "a second reader of private structure") and lowers over scalar slots (D3). Version 3 asks a host to read Schemas. That is the right change, and the reason is good: a published, versioned document grammar is not private structure, so D2's reason no longer applies, and a slot is just the smallest portable Schema (a scalar with a nullability and an optional literal set). The note should say so in its row, so the adapter repository is not left following a decision this one replaces.

## 3. The identity fix

### The two collisions, re-run

**State bound (#768).** Two transitions differ only in the state Schema's bound (`n` an integer in 0 to 9, or 0 to 10), with an empty input, a guard of `true` and one write of the literal 10 to `n`. Both have executable hash `sha256:9cc0fa57…5f55`, as the note says. The first step refuses `Invalid` at `n` with origin `Write n`; the second returns `{ n: 10 }`. Their machines collide too: each placed in a one-arm machine, both have machine executable hash `sha256:6328cd64…b5f9`. The contract hashes differ.

The collision needs a transition that does not read the field. When the write's value reads `n` (`n + 10`), or the guard does, the hashes differ, because a path node's hash covers the interface of the Schema it reads. So the gap is narrower than "omits the state check", but it is real, and it reaches every key built on the executable hash: lowered JavaScript, stored SQL and W12 item 54's planned output store. A kept lowered step for the bound of 10 would be reused for the bound of 9 and return a state the reference refuses.

**Field order (#769).** Structs declared `{ z, a }` and `{ a, z }` share fingerprint `sha256:07fe4e3e…`, as the note says. Probe B1 shows where the order is observed: a step that writes 10 to both fields of a state bounded at 9 refuses at `z` under one declaration and at `a` under the other, with executable and contract hashes both equal. It is observed nowhere else a step reports: an input that fails its Schema refuses as plain `Input` with no place (Probe B3), and SQL reports no place.

### What to do about each

**The state bound: include the Schemas the step keeps.** This is row 215's decision as written. Build it in the soundness loop under #768, as part of item 66's "Stored formats and hashes", not as a reopening of W4 C4 and C7. The executable payload gains the interface of every Schema the step keeps, at its place and in placement order. The domains bump once (`transition@6`, `machine@3`), together with item 66's other hash changes, so the goldens and the corpus move once.

**Field order: make the reported place independent of declaration order.** I recommend this over hashing the order, for four reasons:

- **It is what row 215 decided.** Row 215 kept the interface order-free. The inconsistency is that `Invalid.at` still follows Effect's declaration order. Fixing the report keeps the decision; fixing the hash reverses it.
- **Identity should name meaning.** Two Schemas that accept exactly the same values are the same type. Hashing declaration order would split every cache, and every kept proof (the contract hash also reads the state interface), on an authoring accident that changes no accepted value.
- **Hosts get simpler.** A host reproduces "the least failing place in place order", a rule it can state from the value alone. It does not need the producer's declaration order, which a Rust struct, a SQL table or a fixed layout may not keep.
- **It costs only on refusal.** The step parses as today. Only when the parse fails does it find the least failing place: Effect's parse with `errors: 'all'`, and the decoded-form walk (`wholeCheck.ts:177-201`) taken in place order. A step that passes pays nothing.

The rule needs three sentences in `semantics.md` §6. First, the order of places: field names by UTF-16 code units, list positions by index, keyed rows by key order. Second, `at` is the least place that fails. Third, at one place, a check that throws (`Unreadable`) comes before one that fails (`Invalid`). The third sentence matters because the failure path now runs checks on later fields that a first-error parse never reached. Every reader that reports a place must follow the rule: `evaluateStep`, the lowered check, `Machine.each`, and a bundle host. `origin` already follows the listed write order, which the hash covers.

Union member order stays in the interface, as it already does (`schemaInterface.ts:240-244`), because Effect picks the first member that accepts and that choice decides the decoded form. Check order within one place stays too (`checksOf`, in order).

**If the coordinator prefers hashing the order instead,** the order must enter one projection used everywhere: executable, contract and portable forms. There must never be a sorted projection for one hash and an ordered one for another.

**The third collision, forged check identity, needs no origin.** A receiver never runs the producer's filter. It revives the catalogue's check by id (Probe D2: the forged filter revives as the real `isBetween` and accepts 10). So the portable meaning of a check is the catalogue's, by construction. At export, the TypeScript side builds the document, revives it, and runs the **revived** Schema as the reference for the hosted law. A forged filter then disagrees with its own revival on generated values, and the projection law reports it. Locally, a check's identity is a claim (rule 4). The coordinator should file this as an issue: a stored proof or compiled output keyed on a fingerprint can be reused across a filter whose code changed but whose identity annotation did not. The note's rule for opaque primitives ("a semantic change requires a new version") is the same lesson.

## 4. Is the portable Schema sound?

Taking each case the brief names:

- **Filters with opaque functions.** Sound when the receiver revives by id and the sender's reference is the revived Schema (Section 3). An unidentified filter cannot be written at all (Probe D3). An `Expr.refine` rule travels as a term, as the note says. The note is right to keep a rule's foreign calls out until their dependencies can be written without cycles.
- **Transformations.** Export the type side and say so; do not refuse. A step reads only the type side, so nothing a step observes is lost. A producer that wants a string encoding carries it in its own transport.
- **Classes.** Already refused: a `Schema.Class` is a declaration with no representation identity and fails with `Unhashable` (Probe C2). The note's refusal adds nothing new; it should say the refusal exists today.
- **Recursion.** Hashable locally today: a recursive tree projects to `{ _tag: 'Recursive', depth: 0 }` (Probe C2). The note refuses it in v3. That is a fair first profile, but name it as a profile limit, not a soundness limit, and list it in "What would change it".
- **Optional keys.** `optionalKey` and `optional` project differently (the second is a union with `Undefined`), so presence and explicit `undefined` stay distinct, as the note requires.

The two round-trip laws are the right laws. With Effect's document as the form, the first law ("rebuilding preserves acceptance and the first failure") is largely Effect's own guarantee for its revivers. MetaKit tests it for its own reviver and for the profile's narrowing.

## 5. Sizes: what is syntax and what needs the prover

The note's line is in the right place, and it respects row 208 (no size brand, no layout namespace, layout private to a target, no WebAssembly work).

**Syntax.** A value's bound comes from identified checks: the Shape fact's Schema half (`shapeOfSchema`, built under row 219) gives numeric ends, integrality, length by unit and finite value sets. Text bounds convert soundly: at most 3 UTF-8 bytes per UTF-16 unit, 4 per code point. One soundness condition is missing: a bound read from a check identity is only as true as the identity. A fixed-layout host must therefore check every value against the **revived** checks before packing it. The note does require validation before packing; it should say that validation uses the revived checks and never the sender's claimed sizes.

**Tree arithmetic.** Scratch space for intermediates (a 0 to 255 field plus one is 256) is a walk over the lowered tree, as the note says. It is not syntax over Schemas, and it is not the prover.

**The prover.** Only implications ("this guard makes the bound smaller") need it. The note's rules hold: keep the wider bound on `Unknown`, and tie the proof to its exact assumptions.

**The worked layout** spends a byte on eight sign bits for `-0`. `semantics.md` §1 says a `-0` read reads as `0`; only an unwritten field carried through to the next state keeps it. A profile can canonicalize `-0` to `0` at admission, as the bundle profile already does for slots (`semantics.md` §7), and save the byte. Either way the choice belongs to the target, as row 208 C says.

**No new decision row.** Row 208 C already decides that a representation is a target's choice, justified by the Schema's bounds and held by a law. The note's §4 is a good checklist for that law. Put it in row 208's "Owed" as the checklist a first claimant must meet. Schedule nothing, including the "bound vectors now", until one of row 208's triggers fires.

## 6. Plan and stages

Everything the note proposes is stage 1. The note keeps `docs/direction.md`'s order and adds no surface before the W1, W2 and W4 gate. Three corrections:

- **The identity fix is a soundness defect, so it does not wait for a gate.** #768 and #769 go to the soundness loop now, beside item 66 (whose hash regeneration they join). Both must land before W12 item 54 stores lowered output under the executable hash, and before any further golden file or corpus.
- **Version 3 is W4's "Definitions by reference on the wire",** listed under "Later consumers, each needing its own design note and a named user". The note is that design note. The named user is the independent Rust producer in the adapter repository. Say A7 promotes that consumer, rather than adding a step beside it.
- **The order of the new work:** the identity fix (soundness loop, now); then the profile widened into the support report (with W6 step 3's build, since row 248 point 4 makes the rows it reads); then C8, the portable Schema on Effect's document (after the gate, after item 28); then A7, the v3 codec and spec; then W6 step 2's hosts, replaying A7.

**What is missing.** The note does not cite row 215, which decided half its identity fix. It does not mention Effect's `fromRepresentation` and revivers. It does not say that version 3 reopens the Reffect plan's D2 and D3. It also has no rule for which version number moves when. There are five today: codec, hash domain, profile, catalogue and batch. With the catalogue inside the profile, as Section 2 proposes, four remain, and the spec should list which kinds of change move each one.

## Verdicts on the proposed decision rows

### Program: amend

Amend the decision to read: "Extend the canonical bundle to version 3: one node table and one type table, each shared by the existing rule (children first, first structurally equal row); types are Effect's `SchemaRepresentation` documents narrowed by the profile; foreign dependencies as concrete triples; admitted only when its bytes equal the canonical writing of their parse. A published spec with test vectors, and an independent Rust producer, are its named user. It replaces the Reffect plan's D2 and D3: a published grammar is not private structure, and a slot is the smallest portable Schema."

Add to *What would change it*: "a host that cannot share types by reference." Strike the deferral of the type table. Keep *Rejected*, *Breaks* and *Owed*, and lower the estimate by the Schema work moved to Effect.

### Identity: amend

Amend in three parts:

1. The state Schemas a step keeps enter the executable payload, at their places, in placement order. This builds row 215 (M2) and is #768's fix in the soundness loop, with item 66's hash regeneration. It is not a reopening of rows 97, 107 and 140.
2. Field order (#769): the reported failure is the least failing place in place order, and the interface stays order-free (row 215). Write this in `semantics.md` §6 with its three sentences, and make every reader that reports a place follow it. Union member order and check order stay in the interface.
3. A check's identity is a claim: a portable program's meaning is its revived Schema, and the hosted law's reference is the revived Schema.

Replace *What would change it* with: "A measured refusal-path cost of the least-place rule that matters to a workload; then declaration order enters the one projection every hash reads."

### Types: amend

Amend the decision to read: "A portable Schema is Effect's `SchemaRepresentation` document of its type side, narrowed by the profile: its allowed tags, its reviver ids, its limits. MetaKit adds a reviver for `Expr.refine` rules, the `metakit/domain` annotation and a strict-key gate before `fromJson`. Both round-trip laws hold, tested for MetaKit's reviver and the narrowing."

Change *Rejected* to add: "a MetaKit grammar and rebuilder beside Effect's: a second reversible form of the same thing." Transformations export their type side, not a refusal. Classes are already unhashable. Recursion is a limit of the first profile. Lower the estimate to about 500 to 900 lines.

### Host admission: accept with one amendment

Amend: "A host's support report is a profile value, the published profile narrowed. `Language.readiness` checks a program against it. A foreign call is supported where the report lists its exact triple; there is one profile, not an `-ext` variant." Accept the rest as written. That covers moving the value escapes to the artifact entry (row 248 point 6 rests on a codec that refuses `-0` and `NaN` today), the batch law and the decline ceiling.

### Fixed resources: reject as a row

Row 208 C already decides it. Move the note's §4 checklist into row 208's *Owed*, as what a first claimant's layout law must show. Add the one missing condition: values are validated against the revived checks before packing. Schedule nothing now.

## Verdicts on the proposed plan edits

1. **`metakit-PLAN.md` §7: amend.** Replace with: "**[Portable programs](./metakit-portable-DESIGN.md)** (its review: [`portable-design-review.md`](./metakit/probes/portable-design-review.md)). #768 and #769 in the soundness loop now, with item 66's hash regeneration, before item 54 and before any further golden file or corpus. After the W1, W2 and W4 gate: the profile widened into the support report with W6 step 3, then W4 C8, then A7, then W6 step 2's hosts replay A7. No later-stage surface, no WebAssembly gate." Drop "W6 step 3 precedes step 2", which §7 and entry 10 already say.
2. **W4: amend.** Drop the "Executable identity correction" paragraph; it belongs to item 66 and the soundness loop. Keep C8 (on Effect's document) and A7, and word A7 as the promotion of "Definitions by reference on the wire" from "Later consumers", with the adapter's Rust producer as its named user.
3. **W6: amend.** Do not replace the dated 2026-12-13 status line; status notes are appended. Append a dated note with the note's two sentences, changing "Share the artifact value encoding with observed writes" to "Make the artifact value codec carry what row 248 point 6 assumes".
4. **W12 item 9: accept,** reworded: "A support report is a profile value generated from the target's rows, runtime contracts and limits. Each advertised profile is tested against the real capability before execution; an overclaim fails, refusals are counted."
5. **W12 item 54: accept,** with one sentence added: "Not before #768 is fixed: output kept under today's executable hash can be reused across transitions whose state bounds differ."
6. **W12 item 59: reject.** Row 248 point 4 already says the rows live beside their operator family and that a built-in's row and a custom operation's lowering are one shape. The one new clause, agreement with the support report, is in edit 4.
7. **W10: reject.** W10 is the full audit. A fixed-resource claim is a target's law under row 208 C; its checklist goes to row 208's *Owed*.
