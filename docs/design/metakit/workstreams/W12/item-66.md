# W12 item 66: A step keeps its state a value of its Schema

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 66". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-12).** Not started. Added by [row 215](../../decisions/215.md), which decides the question the provers' round-2 soundness pass left.

**Gated on a fourth design review.** Row 215 was revised three times on 2026-12-12, to answer three design reviews:
- [the first review](../../probes/design-review-row215-2026-12-12.md): eight Highs;
- [the second](../../probes/design-review-row215b-2026-12-12.md): six Highs;
- [the third](../../probes/design-review-row215c-2026-12-12.md): five Highs (H1 to H5) and four Mediums (M1 to M4).

Each review found a check that the plan never held, because the plan was built from what writes reach. The third revision builds it the other way, in three steps:
1. take each *owner* (a Schema the step must keep: the bound one, or one it carries);
2. at each *occurrence* (the place that owner applies to in this step, found by binding and selection), list the owner's whole Schema as local checks;
3. remove a check only by a discharge that has its own Sound test.

The **contract law** says the stage refuses exactly when an independent oracle (`Schema.is` plus decoded form, per occurrence) rejects the final candidate. This item tests that law for every reader. A fresh design review of the revision comes before any code ([reviews](../../reviews.md#the-kinds)). No finding is left open for the maintainer.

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
- the third review's Highs and Mediums, in its own `.rreview-215c/` (`placement.ts`, `replay.ts`, `receipt.ts`, `identities.ts`, `rules.ts`), run again for this revision.

- *What:* the stage `Written`, after `Writes` in `StepOrder` ([row 220](../../decisions/220.md)), with its own order `WrittenOrder` (`Containers`, `Rows`, `Owners`). Its plan comes from one function, `obligationsOf`, and every reader has a form of the stage. It comes in four parts.
  - **(a) The contract, `obligationsOf` and the stage. This is the reference.**
    - Binding:
      - `Machine.make` binds every arm, and binding an arm to its own Schema returns the same arm;
      - `Transition.lift` with an outer Schema binds;
      - a lift prefixes the child's occurrences and selections;
      - occurrences survive `Machine.states` entry, root replacement and phase rewrites.
    - `obligationsOf(binding, writes, occurrences)` lists each occurrence's whole Schema as local checks, one per node:
      - kind and decoded form;
      - a struct's keys and their presence;
      - a tuple's length and density;
      - list and declaration rules;
      - a union's membership and its own filters;
      - `Rule` and `Tested` entries.

      It then marks the entries G discharges. The plan is data, kept apart from `WriteHolds` and from the assumptions, and is exported on the transition's shape.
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
    - `Machine.make` keeps the decoded start.
    - `semantics.md` §6 gains the stage and the contract, with a test per sentence (rule 19).
  - **(b) Reads and lowerings.**
    - Every entry's reads join footprints, `stateReads` and resume, sibling fields included.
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
    - `applyObserved` and the lowered replay check completeness, run `WriteOrder`'s checks per edit, restore everything, and run the whole stage. They return a typed failure and install nothing on refusal. Old and partial batches are refused.
    - In the corpus, `{ step: 'refused', reason: 'invalid' }`, with cases that reach it. A null reaching a required target comes from a nullable expression, not a bare literal.
  - **(d) Proofs and conformance.**
    - `Prove.transition(S, t)` proves `t` bound to `S`: the assumptions are the premise, and the whole contract is the goal. `Invalid` and `ensures` are separate goals.
    - The witness is `Invalid` (with `origin`) or `Broken`, kept through the solver's replay, formatting and reproduction.
    - `Abstract.checkTransition` stays `Verdict<never>`. `Prove.machine`'s report stays per arm.
    - A kept proof names the transition, guard and right-hand sides included, with the assumptions, the plan, the evaluators, the prover and the pipeline. It is rechecked after rewrites.
    - The solver keeps declining foreign calls.
    - Goldens, manifests, stale proofs and stored SQL are regenerated or invalidated.
    - `proving-transitions.md` says what a proof now adds.
- *Needs:* row 215's fourth design review, before any part. For (b), compile-passes items C and D, both built (rows 219 and 220). *Tier:* judgement for `obligationsOf`, occurrences, the loader's comparison and the replay batch; ordinary for the rest.
- *Place in the order:* (a) is in the soundness loop, ahead of features. All of the item comes before:
  - item 63's design note fixes an outcome's refusal reasons;
  - items 16 and 46 record a history;
  - W4's next corpus and W6's host;
  - W7's slice.
- *Done when:*
  - **The contract law.** This is the item's main test. It is a generated search over bound transitions, states valid under their assumptions, inputs and supplied values.
    - **What it covers:**
      - targets: bounded, unbounded, nullable, literal-set, refined, `optionalKey`, `optional`, tuple, untagged-union, tagged-union, filtered-union, keyed-declaration and `Unknown`;
      - arms under a looser and under a stricter machine;
      - lifts, `compose` and `attach`;
      - `Machine.each` children, nested, rekeying, predicate-selecting and emit-only.
    - **What it checks, for every reader:**
      - the stage refuses as `Invalid` exactly when the oracle rejects the candidate. The oracle is `Schema.is` and decoded form for each occurrence, computed without reading the plan;
      - the occurrences the reader used equal the oracle's occurrences, from the binding and an independent evaluation of each selection;
      - every discharged entry names a discharge whose Sound test passes.

      The readers are `Transition.step`, the prepared interpreter, the lowered step, a bundle's host, replay of the step's batch, and both SQL routes (rows and refusal coverage).
  - **H1, the full child contract** (`placement.ts`'s cases):
    - setting `x = 1` from `(0, 0)` under an arm requiring `y > 0` refuses;
    - under `Machine.each`, rows `(1,0,1), (2,0,0)` with key 1 selected succeed, and with the first row's `y` at 0 refuse;
    - an emit-only child selecting key 1 refuses on the same state, with `origin: Selection`;
    - `Prove.transition(Plain, arm)` answers `False`.
  - **H2, structure:**
    - on a decoded empty tuple of two optional slots, slot 1 alone refuses, and slots `0, 1` and `1, 0` both give `[7, 7]`;
    - the same holds for deletion, the lowered `put` and replay;
    - `p.x = 1` replayed onto `{}` refuses.
  - **H3, occurrences** (`receipt.ts`'s cases):
    - a nested child requiring positive `n` and selecting 9 accepts `(3, 4)` and refuses `(3, 0)`;
    - a no-op on 9 is an occurrence;
    - a rekey to occupied 2 refuses as `Evaluation` first;
    - a predicate swap of 9 and 2 checks both rows;
    - the selection law holds on generated patches;
    - a keyed one-row write visits one row, counted.
  - **H4, replay** (`identities.ts`'s cases): the two children's batches differ by their contract identity, and replaying the strict one onto `(0, 0)` refuses. A partial batch, an unknown identity and an old observation are refused, and nothing is installed.
  - **H5, loading:** a bundle made under the plain Schema refuses to bind to a receiver requiring `x <= y`. A `'c'` write refuses to bind to `'a' | 'b'`. Two valid bundles swapped between bindings both refuse. A bytes-only load is declared-only.
  - **M1, evaluators:** the three `local` tables of `rules.ts` give three distinct identities. A rule without a stable identity is refused by `Compile`, the bundle writer and the proof store, and runs in the step.
  - **M2, decoded form:**
    - a foreign result and an opaque result with a non-enumerable required field refuse as `Invalid`;
    - an input with a hidden required sibling refuses on both SQL routes before any statement;
    - an `Unknown` field is not walked;
    - `optional` and absent-versus-null updates that one column cannot tell apart are declined by SQL.
  - **M3, order:**
    - failing rows 9 then 2 report the earlier row by its position before the step;
    - two carried sources tied on one write report by placement order;
    - a bad leaf beside a later `Unwritable` gives `Unwritable`, and a refused emit gives `Evaluation`;
    - `dispatch` returns a failed `Result`, and `update` keeps the state;
    - reasons hold no keys and print "root".
  - **M4, the migration:**
    - `Pairs.idempotent` stays `True` for a constant assignment, and `Pairs.commutes` walks for `add(n, 1)` and `add(n, -1)` under `[0, 2]`;
    - an `Invalid` witness from the solver replays as that refusal, and a `Broken` one as a success;
    - deleting the stage fails rule 24's counted invalid case, and a planted wrong `True` is caught.
  - **Discharges.** Each discharge is killed by a planted wrong fact:
    - unchanged subtree on a changed object;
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
    - discharge a `Carried` entry as `Bound`.

    Each is killed by a test above, most by the contract law.
- *Reviewed* ([kinds](../../reviews.md)):
  - three design reviews ran on 2026-12-12, and all three are answered. A fourth fresh review, aimed at the contract law, comes before code;
  - bout, mutations and Jev;
  - a soundness review of the step after (a);
  - a reader review of the lowered step and SQL after (b);
  - a reader review of the bundle loader and replay after (c).
