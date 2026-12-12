# W12 item 66: A step keeps its state a value of its Schema

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 66". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-12).** Not started. Added by [row 215](../../decisions/215.md), which decides the question the provers' round-2 soundness pass left.

**Gated on a third design review.** Row 215 was revised twice on 2026-12-12:
- first to answer [its design review](../../probes/design-review-row215-2026-12-12.md), which found eight Highs and four Mediums;
- then to answer [the fresh review](../../probes/design-review-row215b-2026-12-12.md), which found six Highs (H1 to H6) and five Mediums (M1 to M5).

The second revision makes the plan one ordered *obligation plan*. Each entry names its owner (the bound Schema, or a carried plan), its scope (a place and the form read there), and its reach (the writes that reach it). The *assumptions* a step may use are kept apart from it. A fresh design review of this revision comes before any code ([reviews](../../reviews.md#the-kinds)). No finding is left open for the maintainer.

**What the source does today:**
- A step tests its input and supplied values with `admits`, over a `Check` read once from their Schemas (`transitionStep.ts:83-103`, `checkOf.ts`), and tests nothing of what it writes.
- `admits` reads a field with `in`, so it accepts a non-enumerable or inherited field, and a write stores such an object by reference.
- `Compile` lowers that check (`compileCheck.ts`).
- A bundle's write states its slot's kind, and a nullability inherited from its ancestors.
- A refined struct's check is a `Schema.is` closure. A keyed list with a declaration filter is a `Tested` over the list's Schema, run on the held table.
- An `Expr.refine` rule's filter runs with no foreign implementations, while the step runs terms with the caller's.
- A machine leaves an arm that has its own Schema unbound (`machineTypes.ts:247-261`), and the provers read the Schema argument as both premise and goal.
- `Machine.each` writes rows through patch folds that never run the child's checks. The folds switch over `WriteOrder`.
- `Sql.toKeyedUpdate` screens no row rule.
- `applyObserved` without a plan revives a value against its prior.

**Probed** (in `packages/metakit/.rrevise-215c/`, not committed):
- a step stores null in an `Int` field, the checker then answers `True` to a goal that is false on that state, and `Schema.encodeSync` throws on it;
- a leaf check costs 7 ns beside a 17 µs step;
- the reviews' probes reproduce every High on the current source:
  - `h1.ts`: an arm under `y > 0` in a looser machine;
  - `h2h3.ts`: a non-enumerable field, a union filter and a keyed declaration filter;
  - `h4.ts`: a rule's evaluator;
  - `m1m3.ts`: presence and same-target commutation.

- *What:* the stage `Written` that row 215 B describes, after `Writes` in `StepOrder` ([row 220](../../decisions/220.md)), with its own order `WrittenOrder` (`Targets`, `Rows`, `Ancestors`), and every reader's form of it. It comes in four parts, in the review's order.
  - **(a) Bind and check the writes. This is the reference.**
    - `assemble` derives the required `obligations` plan from the bound Schema, the writes and any carried plans (row 215 C). Each entry has an owner, a scope with its form, a reach and a check. The plan is data, apart from `WriteHolds`, and is exported on the transition's shape.
    - The bound transition keeps its assumptions apart from its obligations (A).
    - `Machine.make` binds every arm, also one with its own Schema. Binding an arm to the Schema it already has returns the same arm. `Transition.lift` with an outer Schema keeps the child's shifted plan as `Carried`.
    - `stepWith` runs `Written` in `WrittenOrder` and buffers `onWrite` until the step succeeds.
    - The `Input` and `Supplied` stages and the `Stored` entries test decoded form (F).
    - `checkOf` splits checks by owner and form (D):
      - a refine rule becomes a `Rule` node;
      - a union's own filters become entries of the union;
      - a keyed list's checks fall onto rows, the row array and the held table.
    - `Expr.refine` takes `{ foreign }`, fixes the rule's evaluator, and refuses a call it was not given an implementation for (E).
    - `Why.Invalid({ target, at })` is added, with `Path.Segment` paths shared with `Unwritable`, and the order and places of row 215 I.
    - `Machine.make` keeps the decoded start.
    - `Machine.each`'s folds and direct patches return a `Patched` receipt of the addressed and changed rows, and check nothing. The `Rows` stage checks both owners' entries on the addressed rows (H).
    - `semantics.md` §6 gains the stage, with a test per sentence (rule 19).
  - **(b) Carry the plan's reads and lowerings.**
    - The plan's reads join `Transition.footprint`, the pair reader's `stateReads` and resume's collection. A write's own target counts as a read of its check. `Pairs.commutes` walks where a write meets a check's reads, and its laws are checked again.
    - `Compile` lowers the stage against the final `s`. It refuses a keyed list, a `Tested`, a check on a form it cannot read, and set writes, by name.
    - `lowerUpdate` and `Sql.toKeyedUpdate` share one final-row screen: simultaneous substitution, each check `IS TRUE`, unsafe terms under `CASE`. The screen declines by name a `Rule` without a SQL lowering, and a null written to an `optional` field.
    - A lowering leaves an entry out only by a discharge of row 215 G, each discharge with a generated Sound test. The untouched-rule discharge applies to `Bound` entries only.
  - **(c) Carry portable identities and loaders.**
    - The bundle's write contract holds:
      - the target's `Stored` check, with its presence rule;
      - the variant the write selects;
      - the ordered entries it reaches, each with its owner, scope and reach, evaluated with fresh node results.

      Slots for places that allow absence carry actual presence.
    - A new codec version, and an executable hash over the ordered plan and each rule's evaluator. Row 110's golden gains the plan's hash domain.
    - `Interpreter.load` restores the plan, and `bundleDecode` validates it.
    - `applyObserved` and the lowered replay require the recorded Schema's restoration plan, check the observation's plan hash, run the reached entries, and refuse what they cannot restore.
    - In the corpus, `{ step: 'refused', reason: 'invalid' }`, with cases that reach it (rows 103 and 110).
  - **(d) Update proofs and conformance.**
    - `Prove.transition(S, t)`, `Abstract.checkTransition(S, t)` and `Prove.machine` prove the binding: the assumption is the bound Schema, and the goals are all the obligations. Every fact read from a Schema is read from the assumptions only.
    - The witness is `Invalid` or `Broken`. It carries the supplied values and keeps its variant through the solver's replay, formatting and reproduction.
    - A kept proof discharges only under the hashes of the bound plan and its assumptions, under its own proof key, and `Prove.transition` reads the proof store.
    - Rule 24's test has a reachable failure: a generated invalid case with counted refusals, a planted wrong `True`, and on every success an independent `Schema.is` and `ensures`.
    - Goldens, manifests, stale proofs and stored SQL are regenerated or invalidated.
    - `proving-transitions.md` says what a proof now adds.
- *Needs:* row 215's third design review, before any part. Nothing else for (a). For (b), compile-passes items C and D, both built (rows 219 and 220). *Tier:* judgement for the refusal's shape, the binding of arms, the patch receipt and the bundle's contract; ordinary for the rest.
- *Place in the order:* (a) is in the soundness loop, ahead of features. All of the item comes before:
  - item 63's design note fixes an outcome's refusal reasons;
  - items 16 and 46 record a history;
  - W4's next corpus and W6's host;
  - W7's slice.
- *Done when:*
  - **The search.** It runs over generated transitions and Schema-valid states. It is the transitions search of the round-2 pass, with these targets: a bounded, an unbounded, a nullable, a literal-set, a refined, an `optionalKey`, an `optional`, an untagged-union, a tagged-union, a filtered-union and a keyed-declaration target. It also covers arms bound under a looser and a stricter machine.
    - Every step that succeeds gives a state that `Schema.is` accepts, under the bound Schema and under every carried one.
    - Every step that refuses as `Invalid` is one whose unchecked result breaks one of them.
  - **Two writes together.** Two writes that together keep a cross-field rule succeed, and either alone refuses, naming the rule's place. The test uses equality, from `(0, 0)` to `(1, 1)`.
  - **H1, assumptions and obligations.**
    - An arm built over two plain integers, placed in a machine that requires `lo <= hi`, refuses `{ lo: 2 }` over `(0, 1)` by `Machine.dispatch`.
    - An arm built under `y > 0`, placed in a machine over two plain integers, refuses writing `x = 1` from `(0, 0)` at the root. So do `Compile`'s step and a bundle's host, with the untouched-rule discharge on.
    - `Prove.transition(Plain, arm)` and `Abstract.checkTransition(Plain, arm)` answer `False` with the witness `(0, 0)`. A proof of `Prove.transition(Strict, arm)` discharges nothing in the plain machine.
    - A carried entry is checked on an addressed no-op.
    - A child placed by `compose` and by `attach` under a parent that requires a positive integer refuses writing 0. A child's stricter check still refuses under a looser parent.
    - Binding an arm to its own Schema returns the same arm.
  - **H2, decoded form.**
    - Setting `p` from an input whose `y` is non-enumerable, or inherited, refuses as `Input`. In the reference and in `Compile`, the two-step sequence never gives `{ p: { x: 2 } }`.
    - A foreign or opaque result not in decoded form, written to a target, refuses as `Invalid`.
    - A no-op write keeps the state's identity.
    - `Machine.make` given a start with a non-enumerable or inherited required key keeps the decoded value.
  - **H3, owners and forms.**
    - A filter on a tagged union rejecting `x = 2` refuses `x = 2` written into member `A`, with the tag unchanged.
    - On a keyed list with a declaration filter on `size`, and on one with a list-length filter, `admits` agrees with `Schema.is` for one row and for two.
    - In a union of two records (both integers below 5; both above 5), `x = 8` over `(1, 2)` refuses, and `(8, 9)` succeeds. A tagged member's shared field is checked against the held member.
    - Null written over a present `optionalKey(Int)` refuses, and null onto an absent key succeeds.
  - **H4, a rule's evaluator.** A rule that accepts 0 and otherwise calls an operation is refused by `Expr.refine` without an implementation. With `{ foreign }` given at definition, `Schema.is` and the step agree on 1. A different table passed to `Transition.step` does not change the answer.
  - **H5, rows at outer `Written`.**
    - A plain child under a list that requires positive `n`, and a strict child under a plain list, each writing `n = 0`, both refuse with `at` qualified by the row's key. This holds through `patchFold`, `eachPatchFold`, a direct patch and `steppedField`.
    - The same invalid edit beside an overflowing emit refuses as `Evaluation`, and beside a rekey to an occupied key refuses as a duplicate key.
    - `patchWhere` with a true predicate over `(1,0),(8,2)`, under `y < 5`, refuses, on a keyed list and on a plain array.
    - A keyed one-row write visits one row, counted.
    - The receipt law holds on generated patches.
  - **H6, replay.** A nullable keyed list set to null, then written, replays through JSON to a held table with the plan, and refuses without one. An observation whose plan hash differs refuses. An observed write that fails the plan is not installed. Replaying the first of two writes onto another base is checked.
  - **Discharges.** Each discharge of row 215 G has a Sound test that a planted wrong fact fails. These cases keep their checks:
    - Shape over an evenness refinement;
    - disjointness over the first review's union counterexample;
    - disjointness over a `Carried` entry (H1's probe);
    - a proof under other assumptions, or of another plan.
  - **Reads and pairs.**
    - `Pairs.commutes` answers *walk* for `x = 2` and `y = 1` under `x <= y`, and for `add(n, 1)` and `add(n, -1)` under `n` in `[0, 2]` (M3).
    - `Transition.footprint`'s reads and the resume plan of a page that writes only `x` include `y`.
    - A page whose check reads are private declines to run the step locally.
  - **The bundle and SQL.**
    - The string target and the `'a' | 'b'` target give different bundles and different executable hashes. The host gives `invalid` on `'c'` written to the second.
    - A required integer under a nullable record does not take null.
    - The plain and refined pair have different executable hashes.
    - Under `Schema.optional(Schema.Int)`, the host tells `{}` from `{ x: undefined }` when null is written. SQL declines that write by name (M1).
    - `bundleDecode` refuses a plan whose scope or reach names nothing, or whose order is not the plan's.
    - `Interpreter.load` of a bundle refuses what the reference refuses.
    - `Sql.toKeyedUpdate` with the structured key `(1, 2)` and `qty <= cap` writes no row for `qty = 5, cap = 3`.
    - A check that answers null blocks the row on both routes.
  - **Witnesses (M4).**
    - A step that writes 0 while promising `next.x = 1` gives a `Broken` witness that replays as a success.
    - A solver's `Invalid` counterexample replays as that refusal, not as `Unknown`, and keeps its variant through formatting and the reproducer. `Prove.machine`'s report keeps each arm's variant.
    - Deleting the stage fails rule 24's test through its generated invalid case. A planted wrong `True` is caught.
  - **Order (M2).**
    - Refusals come in the order of row 215 I. The cases: a bad leaf beside a later `Unwritable` target, a refused emit, a failing parent, and two failing ancestors of equal depth, ordered by first reaching write and then by owner.
    - The reason text holds no key and prints "root" for `[]`.
    - `Transition.step` returns a failed `Result`, and `Machine.update` keeps the state it was given.
    - `onWrite` is not called for a step that refuses at `Written`.
  - **Readers agree.** These readers give the same outcome on these cases:
    - `Transition.step`;
    - the prepared interpreter;
    - the lowered step;
    - `Machine.each` over a row machine;
    - a lifted transition;
    - a bundle's host;
    - replay;
    - both SQL routes.

    Each reader that observes the first refusal gives the same one. SQL gives equal rows and refusal coverage.
  - **The corpus.** A bundle's host gives `invalid` on a null written to a non-null slot and on a text outside its literals, and the corpus counts that outcome as a shape reached more than zero times.
  - **Cost.**
    - On the keyed cart of 100,000 rows, a one-row write stays within 1.1 times its time before the item. The timing covers the whole stage: walking the plan, the decoded-form test, rule evaluation, resolving the receipt's rows, nested holds and building the refusal. Row visits are counted.
    - The counter's and the cart's lowered steps are weighed before and after, and the growth is attributed by module.
  - **Close.**
    - Type tests show that an exhaustive match on `Why` and on the lowered `Why` must handle `Invalid`.
    - Type tests show that every reader's switch over `StepOrder` handles `Written`, and every reader's switch over `WrittenOrder` handles each of its parts.
    - The changelog entry.
  - **Mutations** (one spec, `test/written-stage.mutations.ts`, run in one `pnpm mutate`):
    - delete the stage;
    - treat a `Carried` entry as an assumption;
    - drop the decoded-form test;
    - resolve a union filter by tag;
    - run a declaration filter on the row array;
    - evaluate a rule with the step's foreign table;
    - check rows inside the fold;
    - drop one key from a receipt;
    - address one row under a predicate selection;
    - trust a replay on its base;
    - read presence by value;
    - skip a write's own target in `stateReads`;
    - swap the tie break of equal-depth ancestors.

    Each is killed by a test above.
- *Reviewed* ([kinds](../../reviews.md)):
  - row 215's design review and its fresh review ran on 2026-12-12, and both are answered. A third fresh design review comes before code;
  - bout, mutations and Jev;
  - a soundness review of the step after (a);
  - a reader review of the lowered step and of SQL's screens after (b);
  - a reader review of the bundle host, the loader and replay after (c).
