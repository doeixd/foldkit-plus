# MetaKit: the project's aims against the plan

Audited 2026-11-28 against `docs/design/metakit-PLAN.md` at `617b4144a`. The question: does the plan hold what the project says it is ultimately for? An aim is a statement of where the project ends up, found in `docs/direction.md`, the posts in `docs/blog/`, `packages/metakit/docs/`, and the vision issues. Each aim below has its thread: where it is stated, how it changed (a later statement wins), what MetaKit (stage 1) must provide for it, and where the plan holds that.

Two things are left to others and not repeated here: the kernel (one primitive, the expression, with the transition built from it and the verdict given back) and the layers built on its public API (plan §5.0, rule 23, W3 steps B1–B5), and the issue-by-issue audit (`metakit-ISSUES.md`, plan W12 items 1–12).

**Verdicts.** *Held*: a step with a measurable "done when" carries it. *Held weakly*: a step names it, but with no measure, in the wrong order, or allowed to end as a decline where a later statement makes it central. *Missing*: no step. *Contradicted*: a plan sentence says the opposite.

**What was read.** `docs/direction.md` whole; `docs/blog/2026-11-28-beyond-components.md` and `2026-11-26-introducing-metakit.md` whole; `packages/metakit/docs/why-metakit.md` and `resumability-and-queries.md` whole; the plan and `metakit-ISSUES.md` whole; issues `#607`, `#608`, `#635`, `#636`, `#637`, `#643`, `#644` whole (body and comments); `#597`, `#598` and `#612` whole by three research agents, each reporting every aim, gate and non-goal with its place; `#579`, `#645`, `#649` by their acceptance lists. `docs/design/README.md` was read to line 159 and the reactivity, renderer-independence and async-semantics notes only by their headings: they predate MetaKit and do not name it (a search for "metakit" in them finds nothing). Code was read only where a verdict rests on what exists; each such place is cited. Nothing was run.

## Summary

| # | Aim | Verdict | Where the plan holds it now |
|---|---|---|---|
| 1 | One rule, many readers that agree or refuse | Held | §1, rule 1, W1, W10 |
| 2 | A definition is named by its content | Held; resume across deploys was weak | §5.1, W4; W7 step 2 (added) |
| 3 | Checked transitions: no impossible state, proofs, "more correct than Effect UI" | Held weakly | §5.2, W5 step 5, W12 items 4–5; start state and generated scenarios added (W5 step 5, W12 item 16, row 38) |
| 4 | "Faster than Solid": skip work a dependency graph would do | Held weakly, one sentence contradicted | W12 item 3 (gates added), W7 step 3 (Solid, counts, small page added), row 35 |
| 5 | Derived values maintained from a change, under a law | Held; structured results were weak | W12 item 1 (extended) |
| 6 | Abstractions compile away: a counter ships no engine | Missing | W12 item 13 (added), row 36 |
| 7 | Resume instead of hydrating: ship only what reachable transitions read, under 20 kB and 200 ms | Held weakly | W12 item 14, W3 step 8, W7 step 3 (added), row 37 |
| 8 | Code is split by Message | Held weakly | rule 14; W12 item 14 (added) |
| 9 | Sync: conflict policy decided from declarations | Held weakly | W12 item 15 (added), row 39 |
| 10 | Predict, branch and replay give the same answer | Held | rule 1, §1 ("no clock"), row 25 (evidence added) |
| 11 | Data: what a write affects is computed from footprints | Held weakly | W12 items 2–3 (consumer named) |
| 12 | One rule wherever it runs; who may do what from the same rule | Held | W4, W6, `/policy`, rule 5 |
| 13 | One view on several renderers | Held weakly | rule 8, W5 step 2 (tied to stage 2), row 40 |
| 14 | TypeScript that infers | Held | rule 22, W3 steps 8–10, W10 |
| 15 | Ordinary TypeScript stays an easy, honest fallback | Held weakly | W11 step 1, W10 soundness (added) |
| 16 | Simple at the bottom | Held | T-ceremony, W3 step 8, W5 step 1, W11 |
| 17 | Tools that say why | Held | W9, W12 items 9–10 |
| 18 | Each stage is sound before the next is built on it | Held weakly (order) | §7, W7 "needs" (corrected) |

## 1. One rule, many readers that agree or refuse

- **Stated.** `why-metakit.md:5-7`; `introducing-metakit.md:13-15`; `direction.md:9`; `#598` body ("one declaration, several interpretations"); `beyond-components.md:98` ("match the reference evaluator, or refuse and name why").
- **Evolved.** `#598` (2026-11-20) counts consumers, not interpreters: a form, a constraint and an agent's schema must read the declaration too.
- **MetaKit provides.** All of it.
- **Plan.** §1 end state 1, rules 1–6, W1 (done), W2 (done), W10's generated agreement across every reader. **Held.**

## 2. A definition is named by its content

- **Stated.** `#579` body; `direction.md:38` ("an unchanged definition is never re-proved or recompiled; a resumed page knows whether its code is still the code it was rendered with"); `#612` body §7 (a manifest "with build and schema checks before executing any chunk").
- **MetaKit provides.** Hashes, a manifest, evidence keys.
- **Plan.** §5.1, W4 steps C1–C7 with two consumers. **Held.** The second half of the `direction.md` sentence, a resumed page checking its code, sat under W4's "later consumers" as "belongs to W7", and no W7 step took it. **Closed:** W7 step 2 now puts the machine's hash in the resume envelope.

## 3. Checked transitions: no impossible state, proofs

- **Stated.** `direction.md:10`, `:33`, `:121`; `beyond-components.md:25` ("more correct than Effect UI"), `:48-84` (typestate, parallel regions, one atomic `sequence`), `:118-133` (invariants: "if *I* holds at startup and every guarded transition preserves it, no committed state can break it"), `:306` ("deriving statecharts, dependency graphs, and model-based tests").
- **Evolved.** `#612` body §10 said only "named domain phases can produce runnable statecharts". Its comment of 2026-11-28 15:05 made the whole application a typestate machine with a composition algebra, an evidence ladder, and "scenario generation from bounded reachable traces".
- **MetaKit provides.** Phases, the `replace` write, typestate on `Transition`, the transition algebra, the prover.
- **Plan.** §5.2 and W5 step 5 (phases, measurable), W12 item 4 (algebra), item 5 (typestate). Two parts had no home:
  - **A machine has no start.** `Machine.make` takes `{ state, transitions }`; a search of `machine.ts` and `prove/machine.ts` for an initial state finds none, and `Prove.machine` proves the step. So "holds at startup" is nobody's obligation, and W5 step 5's reachability check ("a phase no edge enters") has nothing to be reachable from. **Closed:** W5 step 5 stage 2 and §9.3 row 38.
  - **Generated scenarios.** Entity has `Walk` and `Scenario`; nothing generates message sequences from a MetaKit machine's own edges. **Closed:** W12 item 16.
- **Verdict.** Held weakly, now held.

## 4. "Faster than Solid": skip work a dependency graph would do

- **Stated.** `direction.md:10` ("best in its class"), `:148-150` (drawing was under half of a slow frame, so the grain must reach derived values), `:154-161` (what a fair claim needs), `:323` (open: what "best in class" is measured against).
- **Evolved.** `#612` 2026-11-28 15:41: "best-in-class is an aspiration, not a current measured property", with a comparison list that includes Solid, Svelte and Qwik. `#612` 2026-11-28 19:29: semantic invalidation, with gates A–E (a preservation MVP; "preserved derivations execute zero times in an instrumented fixture"; a conditional dependency still sees later updates; a benchmark with an unprofitable workload and idiomatic optimized Solid). `beyond-components.md:25` then names the goal: "faster than Solid and more correct than Effect UI", and `:137-177` rests the speed half on one mechanism: a proof that a transition leaves a derived value unchanged, so it is neither invalidated nor re-run ("compiler-proven preservation is next"). `:339` sets the benchmark: idiomatic Effect UI and Solid, 1,000 to 100,000 rows, counts reported.
- **MetaKit provides.** The classification of a write against a derived value (preserved, delta, recompute, unknown), with evidence; refinement-directed folding; fusion of a pure sequence.
- **Plan.** W12 item 3 lists the classification, and W12's "done when" lets every item end as "a recorded decline". W12 closes with "Item 1 is the only one `docs/direction.md` makes a gate for stage 2". W7 step 3 measures against Effect UI only; the word Solid is not in the plan; the count test of `direction.md:159` and the small-page fixed cost of `:160` are not in W7's list.
- **Verdict.** Held weakly, and W12's closing sentence is **contradicted** by the later post, which makes item 3 the basis of the speed claim. **Closed:** W12 item 3 has `#612`'s gates A and D as its "done when"; W12's closing sentence names what gates what; W7 step 3 adds Solid, the count gate and the small page; §9.3 row 35 keeps open what is still open (which fixtures, and which gate blocks a release).

## 5. Derived values maintained from a change, under a law

- **Stated.** `direction.md:36`, `:109` (the fourth thing the successor needs), `:124`; `#635` body (the law `maintain(D(M), delta) = D(apply(M, delta))`; "no claim of O(1) whole interaction from O(1) aggregate maintenance"); `beyond-components.md:181-199` (a strategy per operation and derived value, and "a compiler chooses among preservation, deltas, reactivity, and plain recomputation").
- **Evolved.** `#636` (2026-11-24) adds structured results: a filtered, mapped or sorted list with keyed output deltas (insert, remove, move, per-field patch), and warns that reconciling after a full computation "is not IVM". `#635`'s comment of 2026-11-26 adds a cost-based choice (inline, lazy, memoized, indexed, incremental) and that auxiliary state enters the equivalence test. `#612` 19:29 gate C: generated, "not a hand-authored duplicate aggregate".
- **Plan.** W12 item 1 has the law, the algebra, a fallback, a cost model, the differential test and two consumers. It spoke of aggregates only. **Closed:** item 1 now names structured results, auxiliary state and gate C. **Held.**

## 6. Abstractions compile away

- **Stated.** `#635` body ("Optional lowering pipeline": resolve mounts, analyze footprints, specialize, choose materializations, partition, emit; "reference interpreter works without source transforms"). `#649` §7 ("compile abstractions away where appropriate"). `#612` 2026-11-28 15:41: staged lowering where each pass declares its input and output profile and what it preserves, the reference interpreter is the oracle, observational equivalence is tested per pass, and "production ships no inspector, solver or unused AST". `beyond-components.md:201-218`: "paths become property lookups, transitions become plain functions… A counter never ships a math engine."
- **MetaKit provides.** At least the contract: what a lowering pass must declare, and the harness that holds a lowered step to `evaluateStep`. Whether the passes themselves are MetaKit's or MetaKit UI's is not settled by any source (`#612` 15:41 leaves "a single IR or several" open; `#635` says "prefer incremental work in those owners over a separate compiler framework").
- **Plan.** `Interpreter.prepare` exists (`interpreter.ts:660`) and W6 step 1 benchmarks it. W12 item 9 is a composed lowering with provenance, for `#649`'s support reports. No step holds a transition lowered to plain code, a pass contract, or the per-pass equivalence test. §1's "not a compiler you must run" and §3.2's "no source transform" do not contradict the aim: every source keeps the lowering optional and over data, not source.
- **Verdict.** **Missing. Closed:** W12 item 13, §9.3 row 36.

## 7. Resume instead of hydrating

- **Stated.** `#607` body (the live frontier: reachable Messages, their write set, the reads that must ship); `#608`; `direction.md:35` ("the server sends only the state that reachable transitions can read"), `:123` (54.6 kB against 20 kB; 1.4–1.5 s against 200 ms), `:277` (unknown: whether the bars can be met at all); `why-metakit.md:39`, `:174-196`.
- **Evolved.** `#607`'s comment: two sets, "the paths needed to present the current Surface, and the paths/code needed to finish each reachable interaction locally"; a guard, a command outcome or a newly mounted slot adds a dependency the first HTML never showed. `#612` body §7: "a conservative fixed point over reachable messages", including command outcomes and parent reactions; "never embed a private operand in a residual, manifest, attribute, trace, or client chunk". `#636`: a projection is closed under a message family, or the slice is widened. `beyond-components.md:259-267`: "only the state this user may see"; typestate defers later stages until reachable; "clearing those budgets on a real page is an early gate for MetaKit UI".
- **MetaKit provides.** `Graph.analyze`, `pruneStatic` and `resumePaths` exist (`resumability-and-queries.md`). Missing from the package and from the plan: the fixed point over reachable Messages (through emitted records and phases), the slice per reachable transition, and its intersection with a policy.
- **A stage-1 fact behind the missed gate.** `metakit-unification-LEDGER.md:481`: of the 54.6 kB, the binder is 4.18 kB and "the 50.4 kB shared chunk is `effect/Schema` + `metakit`". So the bar is missed by what one step costs to load, which is MetaKit's to answer, and the plan's byte budgets (W3 step 8) are set "from measurements" with no tie to that bar.
- **Plan.** §5.2 lists reachability by phase as something the successor "gains"; W7 step 2 says "a cold resume"; W7 step 1 reads "the LEDGER's missed gates".
- **Verdict.** Held weakly. **Closed:** W12 item 14 (the reachable slice), W3 step 8 (the cold-step floor against the bar), W7 step 3 (the two bars named), §9.3 row 37.

## 8. Code is split by Message

- **Stated.** `#608` ("you can code-split on the Messages"); `#607` §3; `direction.md:60`; `#607`'s later comment (each arm: "typed payload, reads, possible writes, reachable outcomes/commands and affected derivation/binding closure").
- **MetaKit provides.** One module per operator (rule 14, held by a build test) and, per transition, the closure of what it needs.
- **Plan.** Rule 14 and §3.2 ("script is cut only where declarations name a dynamic import"). The per-transition closure had no step. **Closed** inside W12 item 14. Held weakly, now held.

## 9. Sync: conflict policy decided from declarations

- **Stated.** `#612` body §8 ("enable offline writes only for operations with a declared conflict policy"); `direction.md:244` ("whether two edits commute is decided from their declarations; an undecided pair is owed a test"); `beyond-components.md:241-253` (invariant confluence: operations that commute, that apply optimistically, that reconcile without coordination, or that need one authority; two reservations for the last item "look valid locally and break non-negative inventory together").
- **MetaKit provides.** `Transition.commutes` and `/pairs` exist (`pairs.ts:5-10`, `:77-101`). Commuting is not the post's question: two steps can commute and still break an invariant together. `pairs.ts` does not read the machine's invariant.
- **Plan.** W12 item 4 mentions `Transition.commutes`; W4's later consumers cover hashes in a journal. No step holds the classification.
- **Verdict.** Held weakly. **Closed:** W12 item 15, §9.3 row 39.

## 10. Predict, branch and replay give the same answer

- **Stated.** `direction.md:242`, `:245`, `:256`; `#612` 2026-11-23 14:15 ("time, randomness and external results enter as recorded inputs"); `#636` (prediction is the same pure transition; "speculative folds never execute commands").
- **MetaKit provides.** A step that is a pure function of its inputs, emitting records and running nothing.
- **Plan.** Rule 1, §1 ("no … clock inside an operation"), `emits` as data. **Held.** The one open threat is §9.3 row 25 (does an expression read a clock); the row did not cite this aim. **Closed:** the evidence is added to row 25, which stays open.

## 11. Data: what a write affects is computed from footprints

- **Stated.** `direction.md:240-241` (independent reads from `/graph/readiness`; `reaches(write, query)` from declared footprints, "exists and is unused"), `:252-258`; `beyond-components.md:220-239`. `#581`'s audit comment: `reaches` "has one caller, and it is a diagnostic".
- **MetaKit provides.** Footprints, and the same classification as aim 4 where the derived value is a query over rows.
- **Plan.** W12 items 2 and 3; `queryReadiness` exists. Neither item named the data plane as a consumer. **Closed:** item 3 names it. Held weakly, now held; the rest is Remote's (stage 3).

## 12. One rule wherever it runs; who may do what from the same rule

- **Stated.** `direction.md:37`, `:249`; `beyond-components.md:269-282`; `why-metakit.md:144-146`.
- **Plan.** W4 (profiles, corpus), W6 (Reffect), `/policy`, rule 5, §3.2 ("proofs of a rule on data never assume a guard about who is asking"). **Held.**

## 13. One view on several renderers

- **Stated.** `#637` body; `direction.md:165-228`; `beyond-components.md:284-296`.
- **MetaKit provides.** `#637`: "reuse MetaKit signatures, schemas, expression traversal and laws as available"; scoped registries, not a global one; and its open decision 2, "how much of lowering can be represented using current MetaKit algebra APIs vs. a thin view-specific structural IR".
- **Plan.** Rule 8 (a language of another shape has its own representation and shares contracts), rule 9 and P12 (no global registry), W5 step 2 (a language that is not expression-shaped: "a route or configuration grammar"), §7 (nothing in `#637` before W1, W2, W4). W5 step 2's choice was not tied to what stage 2 needs, and `#637`'s open decision was in no register row.
- **Verdict.** Held weakly. **Closed:** W5 step 2 names the successor's route language (`direction.md:250`: it needs its own router) as the candidate; §9.3 row 40.

## 14. TypeScript that infers

- **Stated.** `direction.md:10`, `:128`; `#612` 15:05 (a transition's six type parameters "inferred, never six explicit arguments"); `beyond-components.md:330` (inference speed is a named risk).
- **Plan.** Rule 22, W3 steps 8–10, W10's inference dimension, W12 item 5. **Held.**

## 15. Ordinary TypeScript stays an easy, honest fallback

- **Stated.** `direction.md:278` (31 of 39 Messages declared; the rest need "an easy, honest fallback (a callback with a conservative footprint), not a cliff"); `#612` body §3 (an opaque update is "a first-class arm with a whole-input default footprint"; a user-narrowed footprint is "trusted metadata", distinct from derived evidence); `#612` 15:41 ("unknown/opaque information must remain unknown, not be interpreted as an empty footprint"); `#643` ("diagnostics report precisely what optimization/portability is lost").
- **MetaKit provides.** `Expr.opaque` and `Transition.opaque` exist (`transition.ts:49`, `:757`: "an opaque term reads anything").
- **Plan.** §9.3 row 32 asks whether `Opaque` is a kernel node. No step builds a mixed machine, checks every analysis widens for it, or reports what was lost.
- **Verdict.** Held weakly. **Closed:** a ninth build in W11 step 1 and a row in W10's soundness method.

## 16. Simple at the bottom

- **Stated.** `#649` ("the simplest MetaKit language is genuinely simple"); `#612` body §1 ("a small local app should need a model, messages, an update, and a view"; "keep the local synchronous transition evaluator callable without starting an Effect runtime"); `direction.md:279`.
- **Plan.** §1, T-ceremony, W3 step 8, W5 step 1, W11, rule 11. **Held.**

## 17. Tools that say why

- **Stated.** `beyond-components.md:298-308`; `#646`; `#612` body §4.1 (reverse inspection from a target to its inputs).
- **Plan.** W9, W12 items 9 and 10. **Held** (the tooling beyond the index waits for a consumer, by `#646`'s own order).

## 18. Each stage is sound before the next is built on it

- **Stated.** `direction.md:13`, `:102-109`, `:299-308`; `beyond-components.md:334-340`.
- **Plan.** §7 and W7. W7 "needs W1", and its slice (step 2) asks for phases and an incrementally maintained subtotal, which are W5 step 5 and W12 item 1, and those need W2 to W4. `direction.md:304` agrees with the first half only: "the plan can be written at once".
- **Verdict.** Held weakly: the order was stated two ways. **Closed:** W7's "needs" and §7 split step 1 (after W1) from the slice.

## Plan sentences checked against the aims

- **Contradicted, fixed:** W12's "Item 1 is the only one `docs/direction.md` makes a gate for stage 2" (aim 4).
- **Not contradicted:** §1 "not … a compiler you must run" and §3.2 "no source transform" (aim 6: lowering is optional and reads data); §5.2 "history states, parallel regions … not built until an example needs one" (the post's parallel regions are `Machine.compose`, which exists); §7 "nothing in `#637`" before W1, W2, W4.
- **To probe, not claimed:** `pairs.ts:73` leaves out "a pair on disjoint state: it commutes by construction", where `#612` 19:29 says never to infer commutativity from disjoint writes alone. Whether "disjoint" there counts reads was not read; W12 item 15 asks.

## Not examined

The design notes for Remote, Sync, SSR and the renderer written before MetaKit (they state aims for those packages, which are stage 3); `#646`, `#647`, `#648` beyond what `metakit-ISSUES.md` records; whether any aim above is already half-built in `packages/successor` or `packages/ssr`.
