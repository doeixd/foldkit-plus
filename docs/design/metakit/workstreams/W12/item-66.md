# W12 item 66: A step keeps its state a value of its Schema

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 66". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-12).** Not started. Added by [row 215](../../decisions/215.md), which decides the question the provers' round-2 soundness pass left.

**Gated on a fifth design review.** Row 215 was revised four times on 2026-12-12, to answer four design reviews:
- [the first review](../../probes/design-review-row215-2026-12-12.md): eight Highs;
- [the second](../../probes/design-review-row215b-2026-12-12.md): six Highs;
- [the third](../../probes/design-review-row215c-2026-12-12.md): five Highs;
- [the fourth](../../probes/design-review-row215d-2026-12-12.md): four Highs (H1 to H4) and three Mediums (M1 to M3).

The first three reviews each found a check that the plan never held, because the plan was built from what writes reach. The third revision builds it the other way, in three steps:
1. take each *owner* (a Schema the step must keep: the bound one, or one it carries);
2. at each *occurrence* (the place that owner applies to in this step, found by binding and selection), list the owner's whole Schema as checks;
3. remove a check only by a discharge that has its own Sound test.

The fourth review kept that, and found where the checks did not model Effect's parser. A filter reads the parsed *view* of its node, which a union projects through the first member that matches. So the fourth revision makes three changes:
- the plan is a tree with the parser's shape (`All`, `First` in member order, `One` for `oneOf`), run on views;
- a split that cannot be shown exact falls back to running the enclosing filtered Schema whole, as a `Tested` entry that keeps its Schema node and so checks decoded form too;
- every discharge needs the same *role* (the active Schema node) and the same view.

The **contract law** says the stage refuses exactly when an independent oracle rejects the final candidate. The oracle is `Schema.is` plus decoded form under the same interpretation, per occurrence. This item tests that law for every reader, bound or raw. A fresh design review of the revision comes before any code ([reviews](../../reviews.md#the-kinds)). No finding is left open for the maintainer.

**What the source does today:**
- A step tests its input and supplied values with `admits` (`transitionStep.ts:83-103`), which reads a field with `in`, and tests nothing it writes.
- A write past a tuple's end spreads the array into an object (`pathStore.ts:115-145`, `loweredStep.ts:22-72`).
- A machine leaves an arm with its own Schema unbound (`machineTypes.ts:247-261`).
- The provers take the Schema argument as both premise and goal.
- `Machine.each`'s folds check nothing, and record no selection. An emit-only child writes nothing.
- An observation is a list of edits with no contract.
- `applyObserved` returns `State`, and its plan is optional.
- `Artifact.decodeBundle` accepts a bundle made under a weaker Schema.
- An `Expr.refine` rule runs with no foreign implementations, and an operation table is named, not identified.
- `Sql.toKeyedUpdate` screens no row rule.

**Probed:**
- the original null-into-`Int` step, the checker's false `True`, and `encodeSync` throwing;
- a leaf check costs 5 to 7 ns beside a 17 µs step;
- the second review's Highs, in `packages/metakit/.rrevise-215c/`;
- the third review's Highs and Mediums, in its own `.rreview-215c/` (`placement.ts`, `replay.ts`, `receipt.ts`, `identities.ts`, `rules.ts`), run again for the third revision;
- the fourth review's Highs and Mediums, in its own `.rreview-215d/` (`projection.ts`, `scope.ts`, `reuse.ts`, `parser.ts`, `replay.ts`, `checks.ts`), run again for the fourth revision.

- *What:* the stage `Written`, after `Writes` in `StepOrder` ([row 220](../../decisions/220.md)), with its own order `WrittenOrder` (`Containers`, `Rows`, `Owners`). Its plan comes from one function, `obligationsOf`, and every reader has a form of the stage. It comes in four parts.
  - **(a) The contract, `obligationsOf` and the stage. This is the reference.**
    - Binding:
      - `Machine.make` binds every arm, and binding an arm to its own Schema returns the same arm;
      - `Transition.lift` with an outer Schema binds;
      - a lift prefixes the child's occurrences and selections;
      - occurrences survive `Machine.states` entry, root replacement and phase rewrites.
    - `obligationsOf(binding, writes, occurrences)` builds each occurrence's whole Schema as a tree with the parser's shape: `All`, `First` in member order, and `One` for `oneOf`. Its leaves are run on their node's view, after the checks they depend on:
      - kind and decoded form;
      - a struct's keys and their presence;
      - a tuple's length and density;
      - list and declaration rules;
      - a union's own filters;
      - `Rule` entries;
      - `Tested` entries, which keep their Schema node.

      A `First` is flattened only where a discriminant literal decides the member. Where a split cannot be shown exact, the enclosing filtered Schema runs whole as one `Tested`. It then marks the entries G discharges. A discharge records the role and the views it relied on. The plan is data, kept apart from `WriteHolds` and from the assumptions, and is exported on the transition's shape.
    - `stepWith` runs `Written` in `WrittenOrder`, and buffers `onWrite` until it passes.
    - Decoded form is defined per Schema node, with `Unknown` and `Any` as opaque leaves. It is tested at every entry, at `Input` and `Supplied`, and on each written subtree.
    - Path reconstruction keeps an array an array, in the step, in deletion and in the lowered `put`.
    - `Expr.refine(build, { foreign })` fixes a rule's evaluator. Its identity is what the implementations resolve to, and a rule without a stable identity runs locally only.
    - `Machine.each`'s folds, direct patches and `steppedField` return `Patched` with exact occurrences:
      - the address before the patch, and the final address;
      - whether the row changed;
      - which child selected it;
      - no-ops and nested patches included.

      An emit-only selection is an occurrence. `Rows` has `Selected` and `All` cases, and never checks a child's Schema under `All`.
    - `Why.Invalid({ origin, at })`, with `origin` one of `Write` and `Selection`, `Path.Segment` paths shared with `Unwritable`, and the total order of row 215 I.
    - Every entry (`Machine.make`'s start, a checkpoint, storage, an authority, replay) decodes, checks the output with the contract oracle, and installs only what passes.
    - Selections include choosing an arm (at `[]`), entering a lifted or composed child, and choosing a row. Emit-only selections under a nested `each` are collected at the guard.
    - A raw lift stepped directly checks its carried Schemas, with no discharge that rests on assumptions.
    - `semantics.md` §6 gains the stage and the contract, with a test per sentence (rule 19).
  - **(b) Reads and lowerings.**
    - Every entry's view reads join footprints, `stateReads` and resume, sibling fields included. A view read is each path the entry reads, plus the whole subtree of each union that path passes through.
    - `Compile`, SQL and bundles reproduce the plan tree and its views, or decline by name.
    - `Transition.refusal` tests decoded form on input and supplied values, and keeps runtime keys out of its answer.
    - `Pairs.commutes` reads a write's own target through its checks. `Pairs.idempotent` keeps validation reads apart from value reads.
    - `Compile` lowers the plan, with discharged entries left out, against the final `s`, and keeps its refusals by name.
    - SQL's routes share one positive final-row screen. A keyed update includes the parent's rules or declines.
    - Both SQL routes test decoded form before specialization and before looking up a stored statement. They decline where a column collapses states the contract tells apart.
    - Each discharge of row 215 G has a generated Sound test with a planted wrong fact.
  - **(c) Bundles, loading and replay.**
    - A bundle states its contract: owners, evaluators, presence, literals and order. Slots carry actual presence.
    - The codec version and the executable hash change, and row 110's golden gains the plan's hash domain.
    - `Interpreter.load` and `Machine.make` re-derive `obligationsOf` from the receiver's binding, and compare the whole contract. A carried contract resolves against a known source or an expected identity. A bytes-only load is marked as declared-only and cannot be bound.
    - An observation is an atomic batch: the contract identity, the restoration plan's hash, the writes mapped to edits (unchanged writes included), the occurrences, and a completeness mark.
    - `stepObserved` returns the edits (which `deltasFromObserved` consumes) and the batch as separate values. An empty restoration plan has a canonical identity.
    - `applyObserved` and the lowered replay check completeness, run `WriteOrder`'s checks per edit, and restore everything. Then they run the whole stage, with a plan derived from the physical edits on the receiving base. They resolve each selected row on that base and follow it through rekeying to its recorded final address, and decline on a missing or ambiguous match. They return a typed failure and install nothing on refusal. Old and partial batches are refused.
    - In the corpus, `{ step: 'refused', reason: 'invalid' }`, with cases that reach it. A null reaching a required target comes from a nullable expression, not a bare literal.
  - **(d) Proofs and conformance.**
    - `Prove.transition(S, t)` proves `t` bound to `S`: the assumptions are the premise, and the whole contract is the goal. `Invalid` and `ensures` are separate goals.
    - The witness is `Invalid` (with `origin`) or `Broken`, kept through the solver's replay, formatting and reproduction.
    - `Abstract.checkTransition` stays `Verdict<never>`. `Prove.machine`'s report stays per arm.
    - A kept proof names the transition, guard and right-hand sides included, with the assumptions, the plan, the evaluators, the prover and the pipeline. It is rechecked after rewrites.
    - The solver keeps declining foreign calls.
    - Goldens, manifests, stale proofs and stored SQL are regenerated or invalidated.
    - `proving-transitions.md` says what a proof now adds.
- *Needs:* row 215's fifth design review, before any part. For (b), compile-passes items C and D, both built (rows 219 and 220). *Tier:* judgement for `obligationsOf`, occurrences, the loader's comparison and the replay batch; ordinary for the rest.
- *Place in the order:* (a) is in the soundness loop, ahead of features. All of the item comes before:
  - item 63's design note fixes an outcome's refusal reasons;
  - items 16 and 46 record a history;
  - W4's next corpus and W6's host;
  - W7's slice.
- *Done when:*
  - **The contract law.** This is the item's main test. It is a generated search over bound transitions and raw lifts, states valid under their assumptions, inputs and supplied values.
    - **What it covers:**
      - targets: bounded, unbounded, nullable, literal-set, refined, `optionalKey`, `optional`, tuple, tuple with a rest part, untagged-union, tagged-union, `oneOf`, filtered-union, keyed-declaration and `Unknown`;
      - a rule that reads through a union whose members declare different fields;
      - a union whose members share a check node;
      - arms under a looser and under a stricter machine;
      - lifts, `compose` and `attach`;
      - `Machine.each` children, nested, rekeying, predicate-selecting and emit-only.
    - **What it checks, for every reader:**
      - the stage refuses as `Invalid` exactly when the oracle rejects the candidate. The oracle is `Schema.is`, and decoded form under the interpretation `Schema.is` accepted through, for each occurrence. It is computed without reading the plan;
      - the occurrences the reader used equal the oracle's occurrences, from the binding and an independent evaluation of each selection;
      - every discharged entry names a discharge whose Sound test passes;
      - the readers that report a first failure report the same one, compared exactly.

      These run with every discharge switched on, so a shortcut that hides an obligation fails the law.

      The readers are `Transition.step`, the prepared interpreter, the lowered step, a bundle's host, replay of the step's batch, and both SQL routes (rows and refusal coverage).
  - **Fourth review, H1, views** (`projection.ts`, `scope.ts`, `reuse.ts`):
    - writing `child.x = 1` onto `{ child: { x: 0, y: 1 } }` under a root rule `child.y > 0` refuses, because the first member's view strips `y`;
    - `Graph.disjoint` of the rule's view reads and that write is false;
    - a filtered struct with a non-enumerable nested required field refuses through its `Tested` fallback;
    - a value accepted by one member and represented only under another refuses.
  - **Fourth review, H2, entries** (`parser.ts`): the `oneOf` start `{ x: 1, y: 0 }` refuses, because its decode `{ x: 1 }` fails the oracle. The same case is refused through a checkpoint, a stored row and replay.
  - **Fourth review, H3, reuse** (`reuse.ts`, `parser.ts`), with the shortcuts on:
    - `[{ n: 0 }]` to `[{ n: 0 }, { n: 7 }]`, reusing the first object, refuses, because the object's role changed;
    - a transition requiring the strict member, selected with no writes on a state accepted only by the loose member, refuses.
  - **Fourth review, H4, replay** (`replay.ts`): the `patchWhere` batch replayed onto the second base refuses before publication, in `Machine.applyObserved` and in the lowered replay.
  - **Fourth review, M1 to M3:**
    - a struct replaced with two invalid siblings reports the first declared one;
    - two failing new rows report the first stored one;
    - a parent rule in `Containers` comes before a deeper `Rows` error;
    - a raw `Path.of` lift requiring `y > 0`, stepped directly, refuses `{ c: { x: 1, y: 0 } }`;
    - a composed arm writing only `c.x` owes its child's `c.y`, with `origin: Selection` at `c`;
    - an empty root arm refuses with `origin: Selection` at `[]`;
    - `Transition.refusal` reports the hidden-field input of `checks.ts` as refused.
  - **Third review, H1, the full child contract** (`placement.ts`'s cases):
    - setting `x = 1` from `(0, 0)` under an arm requiring `y > 0` refuses;
    - under `Machine.each`, rows `(1,0,1), (2,0,0)` with key 1 selected succeed, and with the first row's `y` at 0 refuse;
    - an emit-only child selecting key 1 refuses on the same state, with `origin: Selection`;
    - `Prove.transition(Plain, arm)` answers `False`.
  - **Third review, H2, structure:**
    - on a decoded empty tuple of two optional slots, slot 1 alone refuses, and slots `0, 1` and `1, 0` both give `[7, 7]`;
    - the same holds for deletion, the lowered `put` and replay;
    - `p.x = 1` replayed onto `{}` refuses.
  - **Third review, H3, occurrences** (`receipt.ts`'s cases):
    - a nested child requiring positive `n` and selecting 9 accepts `(3, 4)` and refuses `(3, 0)`;
    - a no-op on 9 is an occurrence;
    - a rekey to occupied 2 refuses as `Evaluation` first;
    - a predicate swap of 9 and 2 checks both rows;
    - the selection law holds on generated patches;
    - a keyed one-row write visits one row, counted.
  - **Third review, H4, replay** (`identities.ts`'s cases): the two children's batches differ by their contract identity, and replaying the strict one onto `(0, 0)` refuses. A partial batch, an unknown identity and an old observation are refused, and nothing is installed.
  - **Third review, H5, loading:** a bundle made under the plain Schema refuses to bind to a receiver requiring `x <= y`. A `'c'` write refuses to bind to `'a' | 'b'`. Two valid bundles swapped between bindings both refuse. A bytes-only load is declared-only.
  - **Third review, M1, evaluators:** the three `local` tables of `rules.ts` give three distinct identities. A rule without a stable identity is refused by `Compile`, the bundle writer and the proof store, and runs in the step.
  - **Third review, M2, decoded form:**
    - a foreign result and an opaque result with a non-enumerable required field refuse as `Invalid`;
    - an input with a hidden required sibling refuses on both SQL routes before any statement;
    - an `Unknown` field is not walked;
    - `optional` and absent-versus-null updates that one column cannot tell apart are declined by SQL.
  - **Third review, M3, order:**
    - failing rows 9 then 2 report the earlier row by its position before the step;
    - two carried sources tied on one write report by placement order;
    - a bad leaf beside a later `Unwritable` gives `Unwritable`, and a refused emit gives `Evaluation`;
    - `dispatch` returns a failed `Result`, and `update` keeps the state;
    - reasons hold no keys and print "root".
  - **Third review, M4, the migration:**
    - `Pairs.idempotent` stays `True` for a constant assignment, and `Pairs.commutes` walks for `add(n, 1)` and `add(n, -1)` under `[0, 2]`;
    - an `Invalid` witness from the solver replays as that refusal, and a `Broken` one as a success;
    - deleting the stage fails rule 24's counted invalid case, and a planted wrong `True` is caught.
  - **Discharges.** Each discharge is killed by a planted wrong fact:
    - unchanged subtree on a changed object, and on the same object in a changed role;
    - unread change where a write below a union changes the read's view;
    - an implication by binding through a check node shared with an inactive member;
    - unread change with an unknown read;
    - an implication by binding that does not hold;
    - Shape over evenness and over presence;
    - a proof of another transition with the same target checks (set 0 against set 1).
  - **Cost.**
    - The cart's keyed one-row write on the reference step stays within 1.1 times its time before the item. The timing covers the whole stage, and row visits are counted.
    - The lowered cart is measured on a route `Compile` supports, or its named decline is measured on its own.
    - The lowered steps are weighed before and after, and the growth is attributed by module.
  - **Close.**
    - Type tests for `Why`, the lowered `Why`, `StepOrder` and `WrittenOrder` exhaustiveness, `Patched`, and `applyObserved`'s result.
    - The changelog entry.
  - **Mutations** (one spec, `test/written-stage.mutations.ts`, run in one `pnpm mutate`):
    - delete the stage;
    - build entries only from reached writes;
    - drop a sibling's local check from a carried occurrence;
    - drop an emit-only occurrence;
    - spread an array on a write past its end;
    - drop a tuple's density check;
    - treat containment as equality for occurrences;
    - check a child under `All`;
    - lose the final address after a rekey;
    - bind replay by its restoration plan alone;
    - validate a loaded plan against itself;
    - name an evaluator by its table's name;
    - drop the decoded-form test at SQL's entry;
    - swap the row order;
    - count a validation read as a value read in `idempotent`;
    - discharge a `Carried` entry as `Bound`;
    - evaluate a rule on the stored value instead of its view;
    - flatten a `First` with no discriminant;
    - drop `oneOf`'s exclusivity;
    - let `Tested` skip decoded form;
    - take decoded form from another member than the accepting one;
    - install a decode's output unchecked;
    - discharge by object identity alone;
    - discharge a replay by the original footprint;
    - drop an arm's selection at `[]`;
    - order siblings other than by declaration.

    Each is killed by a test above, most by the contract law.
- *Reviewed* ([kinds](../../reviews.md)):
  - four design reviews ran on 2026-12-12, and all four are answered. A fifth fresh review, aimed at the plan tree's agreement with Effect's parser and at the role test, comes before code;
  - bout, mutations and Jev;
  - a soundness review of the step after (a);
  - a reader review of the lowered step and SQL after (b);
  - a reader review of the bundle loader and replay after (c).
