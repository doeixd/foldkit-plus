# W12 item 66: A step keeps its state a value of its Schema

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 66". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-12).** Not started. Added by [row 215](../../decisions/215.md), which decides the question the provers' round-2 soundness pass left.

**Gated on a fresh design review.** Row 215 was revised on 2026-12-12 to answer [its design review](../../probes/design-review-row215-2026-12-12.md), which found eight Highs (H1 to H8) and four Mediums. A fresh design review of the revised row comes before any code ([reviews](../../reviews.md#the-kinds)). No finding is left open for the maintainer.

**What the source does today:**
- A step tests its input and supplied values with `admits`, over a `Check` read once from their Schemas (`transitionStep.ts:83-103`, `checkOf.ts`), and tests nothing of what it writes.
- `Compile` lowers that check (`compileCheck.ts`).
- A bundle's write states its slot's kind, and a nullability inherited from its ancestors.
- A refined struct's check is a `Schema.is` closure.
- A machine leaves an arm that has its own Schema unbound (`machineTypes.ts:247-261`).
- `Machine.each` writes rows through patch folds that never run the child's checks.
- `Sql.toKeyedUpdate` screens no row rule.

**Probed:**
- a step stores null in an `Int` field, the checker then answers `True` to a goal that is false on that state, and `Schema.encodeSync` throws on it;
- a leaf check costs 7 ns beside a 17 µs step;
- the review's probes reproduce every High on the current source.

- *What:* the stage `Written` that row 215 B describes, after `Writes` in `StepOrder` ([row 220](../../decisions/220.md)), and every reader's form of it. It comes in four parts, in the review's order.
  - **(a) Bind and check the writes. This is the reference.**
    - `assemble` derives the required plan `checks` from the bound Schema and the writes (row 215 C). The plan is data, apart from `WriteHolds`.
    - `Machine.make` binds every arm, also one with its own Schema, to the conjunction of the machine's plan and the arm's (A). `Transition.lift` with an outer Schema keeps the child's shifted plan.
    - `stepWith` runs `Written`. It checks the stored result at each target, presence included, then the ancestor entries, the unions a write can move included (B). It buffers `onWrite` until the step succeeds.
    - `Why.Invalid({ target, at })` is added, with the order and places of row 215 I.
    - `checkOf` reads an `Expr.refine` rule as its term, and its keyed-list fallback tests the table's rows (D).
    - `Machine.make` keeps the decoded start (F).
    - `Machine.each` runs the child's plan on the changed rows in `patchFold`, in `eachPatchFold` and in the direct patches (H).
    - `semantics.md` §6 gains the stage, with a test per sentence (rule 19).
  - **(b) Carry the plan's reads and lowerings.**
    - The plan's reads join `Transition.footprint`, the pair reader's `stateReads` and resume's collection. `Pairs.commutes` walks where a write meets a check's reads, and its laws are checked again.
    - `Compile` lowers the stage against the final `s`, and refuses a keyed list, a `Tested` and set writes by name.
    - `lowerUpdate` and `Sql.toKeyedUpdate` share one final-row screen: simultaneous substitution, each check `IS TRUE`, unsafe terms under `CASE`.
    - A lowering leaves a check out only by a discharge of row 215 G, each discharge with a generated Sound test.
  - **(c) Carry portable identities and loaders.**
    - The bundle's write contract: the target's own storage check, the variant it selects, and ordered rule roots with their scope, evaluated with fresh node results.
    - A new codec version, and an executable hash over the ordered plan.
    - `Interpreter.load` restores the plan.
    - `applyObserved` and the lowered replay trust an observation only on its exact base.
    - In the corpus, `{ step: 'refused', reason: 'invalid' }`, with cases that reach it (rows 103 and 110).
  - **(d) Update proofs and conformance.**
    - The witness is `Invalid` or `Broken` and carries the supplied values, and the replay keeps an `Invalid` run.
    - A kept proof discharges only the bound plan's hash, under its own proof key, and `Prove.transition` reads the proof store.
    - Rule 24's test checks "no admitted state gives `Invalid`" and an independent `Schema.is` on every success.
    - Goldens, manifests, stale proofs and stored SQL are regenerated or invalidated.
    - `proving-transitions.md` says what a proof now adds.
- *Needs:* row 215's fresh design review, before any part. Nothing else for (a). For (b), compile-passes items C and D, both built (rows 219 and 220). *Tier:* judgement for the refusal's shape, the binding of arms and the bundle's contract; ordinary for the rest.
- *Place in the order:* (a) is in the soundness loop, ahead of features. All of the item comes before:
  - item 63's design note fixes an outcome's refusal reasons;
  - items 16 and 46 record a history;
  - W4's next corpus and W6's host;
  - W7's slice.
- *Done when:*
  - **The search.** It runs over generated transitions and Schema-valid states: the transitions search of the round-2 pass, with a bounded, an unbounded, a nullable, a literal-set, a refined, an `optionalKey`, an untagged-union and a tagged-union target. Every step that succeeds gives a state `Schema.is` accepts. Every step that refuses as `Invalid` is one whose unchecked result `Schema.is` rejects.
  - **Two writes together.** Two writes that together keep a cross-field rule succeed, and either alone refuses, naming the rule's place. The test uses equality, from `(0, 0)` to `(1, 1)`.
  - **H1, binding.**
    - An arm built over two plain integers, placed in a machine that requires `lo <= hi`, refuses `{ lo: 2 }` over `(0, 1)` by `Machine.dispatch`.
    - A child placed by `compose` and by `attach` under a parent that requires a positive integer refuses writing 0.
    - A child's stricter check still refuses under a looser parent.
  - **H2, unions and presence.**
    - In a union of two records (both integers below 5; both above 5), `x = 8` over `(1, 2)` refuses, and `(8, 9)` succeeds.
    - A tagged member's shared field is checked against the held member.
    - Null written over a present `optionalKey(Int)` refuses, and null onto an absent key succeeds.
    - `Machine.make` given a start with a non-enumerable or inherited required key keeps the decoded value, and the first write keeps that key.
  - **H3, `Machine.each`.**
    - A child's check and a stricter child rule refuse through both patch folds and through a direct patch, with `at` qualified by the row's key.
    - On a keyed list with a whole-list length filter, `admits` agrees with `Schema.is`.
    - A keyed one-row write visits one row, counted.
  - **H4, discharges.** Each discharge of row 215 G has a Sound test that a planted wrong fact fails. These cases keep their checks:
    - Shape over an evenness refinement;
    - disjointness over the review's union counterexample;
    - a proof against a looser Schema, or of another plan.
  - **H5, reads.**
    - `Pairs.commutes` answers *walk* for `x = 2` and `y = 1` under `x <= y`.
    - `Transition.footprint`'s reads and the resume plan of a page that writes only `x` include `y`.
    - A page whose check reads are private declines to run the step locally.
  - **H6, the bundle.**
    - The string target and the `'a' | 'b'` target give different bundles and different executable hashes. The host gives `invalid` on `'c'` written to the second.
    - A required integer under a nullable record does not take null.
    - The plain and refined pair have different executable hashes.
    - `Interpreter.load` of a bundle refuses what the reference refuses.
  - **H7, SQL.**
    - `Sql.toKeyedUpdate` with the structured key `(1, 2)` and `qty <= cap` writes no row for `qty = 5, cap = 3`.
    - A check that answers null blocks the row on both routes.
  - **H8, witnesses.**
    - A step that writes 0 while promising `next.x = 1` gives a `Broken` witness that replays as a success.
    - A solver's `Invalid` counterexample replays as that refusal, not as `Unknown`.
    - Deleting the stage fails rule 24's test.
  - **M2 and M3, order and replay.**
    - Refusals come in the order of row 215 I: a bad leaf beside a later `Unwritable` target, a refused emit, and a failing parent.
    - `onWrite` is not called for a step that refuses at `Written`.
    - Replaying the first of two writes onto another base is checked when it is installed.
  - **Readers agree.** `Transition.step`, the prepared interpreter, the lowered step, `Machine.each` over a row machine, a lifted transition and both SQL routes give the same outcome on these cases. Each reader that observes the first refusal gives the same one. SQL gives equal rows and refusal coverage.
  - **The corpus.** A bundle's host gives `invalid` on a null written to a non-null slot and on a text outside its literals, and the corpus counts that outcome as a shape reached more than zero times.
  - **Cost.**
    - On the keyed cart of 100,000 rows, a one-row write stays within 1.1 times its time before the item, timing the whole stage: walking the plan, evaluating rules, selecting rows and building the refusal.
    - The counter's and the cart's lowered steps are weighed before and after, and the growth is attributed by module.
  - **Close.** Type tests show that an exhaustive match on `Why` and on the lowered `Why` must handle `Invalid`, and that every reader's switch over `StepOrder` handles `Written`. A mutation spec. The changelog entry.
- *Reviewed* ([kinds](../../reviews.md)):
  - row 215's design review ran on 2026-12-12 and is answered; a fresh design review of the revised row comes before code;
  - bout, mutations and Jev;
  - a soundness review of the step after (a);
  - a reader review of the lowered step and of SQL's screens after (b);
  - a reader review of the bundle host and loader after (c).
