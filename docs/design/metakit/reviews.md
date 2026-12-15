# MetaKit plan: the reviews

Part of [the MetaKit plan](../metakit-PLAN.md), which holds the rules, the order and the list of parts. A rule is the plan's §4, a row is a file in [decisions](./decisions/README.md).

Work in this plan is not done because its tests pass. Each kind of work also needs a review of a kind that can find what its own tests cannot. This page names those kinds once, says when each applies, and points to where its rule is written. It carries `AGENTS.md`'s review checklist as one list a reviewer works through (below), with `AGENTS.md` as its source: where the two differ, `AGENTS.md` wins and this page is corrected. It ends with the reviews owed for work already built.

## What every review checks

The questions below are `AGENTS.md`'s ("Reviewing a bout of work", "De-slop", "Tests", "What a delegated judgement aims for"), gathered in one place. A bout review asks all of them of the diff; the other kinds ask the ones in their own column of the table under "The kinds", and every reviewer is given this list with the source, never the author's conclusions.

**Does it do what it says?**
- *Logic and correctness:* trace the real control flow, not the intended one; check every sentence of the commit message, the comments and the docs against the code, negative claims included.
- *Edge cases:* empty, missing, duplicate, already aborted, out of order, called twice, called after dispose; in MetaKit also null, NaN, NUL, a lone surrogate, the ends of the safe range, `-0`, and a value of the wrong type.
- *Tests:* each can fail, shown by a mutation (`AGENTS.md`, "Tests"); none passes for the wrong reason (key order agreeing with position, an old path already invalid, `toBeDefined()` on an always-defined value); no assertion weakened to pass; a claim about focus, layout or the pointer is a browser test.

**Is it the best design?** (judged by "What a delegated judgement aims for", not by the smallest change)
- *Powerful, elegant, flexible:* one idea explains it; no special cases, flags, options nobody passes, or a second way to do the same thing.
- *Synergistic:* it composes with what exists (a rule written once and read by evaluation, SQL, the prover and a form), and does not bolt a parallel mechanism on.
- *Functional and at home in Effect:* values and pure functions, effects at the edge as typed Effects; Effect's Schema, traits, Layers and data types where their meaning is ours, and a stated reason where ours parts from Effect's.
- *The plan's rules:* values never import readers (rule 26); a fact travels with its value (rule 27); checking a definition is a reader (rule 28); a namespace is a module with its own entry (rule 29); a defined thing is named by typed reference, never a string (rule 22).

**Are the types right?** (the **types** kind asks these in full)
- A call site infers with no annotation and no cast; a mistake is a type error on the line it was made, with a message that names it.
- No accidental `any` (`Parameters<>` on an intersection, a circular conditional); no cast that makes a promise nothing enforces; no parameter typed wider than what works.
- Tag branching the checker can see: a union's own `match` or Effect `Match`, never an `if` run or a ternary over a tag (`pnpm tags:check`).
- Absence is an `Option`, not `null` or `undefined`, except at a boundary that speaks it.

**What does it cost?**
- *Performance:* work done once at definition time, not per call; no lookup in a loop, no derivation repeated per row or per render, no listener held longer than its interaction.
- *Bundle and tree-shaking:* a page pays only for what it runs; a raised ceiling names what grew and why it could not travel with its value (§4.4).
- *Type-checking:* instantiations and check time stay flat as programs grow; declarations still emit.

**Is it safe?**
- Untrusted input crosses a validation boundary first; capability and authorization checks cannot be skipped; failures do not leak internals; a cache shared across principals or inputs keys on everything that changes its answer.

**Is it clean?** (De-slop)
- No dead abstraction, unused export, comment that restates the code, doc-comment padding, ceremonial defensiveness, copy-paste test or inflated prose.
- No misunderstood tool (code written from a plausible model of a library instead of its source), quiet fallback, or claim the code does not keep.
- Comments say why, in words (`pnpm comments:check` refuses plan labels in MetaKit source).

**Is it documented?** A public change has its changelog entry, its README and skill reference updated, and every snippet compiled; a document has had its cold reader (`docs/agents/writing-docs.md`).

## The kinds

A workstream step or a W12 item says what review it needs in a line that starts *Reviewed*, written with the names in the first column. That line is a clause of its done-when.

| Name | What it is | When it applies | The rule |
|---|---|---|---|
| **bout** | The builder re-reads the whole diff of a piece of work against the review list (logic, edge cases, synergy, types and DX, comments, tests that can fail, security, performance, design) and the De-slop list, and fixes what it finds in a follow-up commit. | Every piece of work. | `AGENTS.md`, "Reviewing a bout of work" and "De-slop" |
| **mutations** | Each behaviour has a mutation that a test kills, declared beside the tests and run with `pnpm mutate`; a survivor has its reason written. | Every change of behaviour (rule 18). | `AGENTS.md`, "Tests"; `docs/agents/traps-tests-mutation.md` |
| **Jev** | `npx jev-pref review --hunks`, with the README and skill reference the change updates included; commit on approval, at most three rounds. | A change to what a published package exports or promises. Not internal code, tests, examples or documents alone. | `AGENTS.md`, "Jev preference review"; `docs/agents/traps-tooling-ci-npm.md`, "Jev" |
| **types** | A review of what TypeScript sees, in three parts. *Inference:* every call site in the change's examples and tests infers with no annotation and no cast, and the inferred types read as the author would write them (hover them). *Errors:* each likely mistake is a type error on the line of the mistake, with a message that names the problem, held by a negative type test (`@ts-expect-error` that must fire). *Cost:* type-checking stays flat as the program grows, measured with `tsc --extendedDiagnostics` (instantiations, types, check time) on a fixture that scales (twenty machines, a tree ten deep, a long `pipe`), held as a ceiling; no declaration emit fails (TS7056, an inferred type too long to serialize); no accidental `any` from `Parameters<>` on an intersection or a circular conditional. | A change to a public type, a generic signature, a builder or anything an application writes against (the DX bar of `AGENTS.md`: "a call site infers with no annotation and no cast, a mistake is an error on the line it was made"). The cost part also whenever a type grows with the program (a machine tree, a union of arms, a path type). | `AGENTS.md`, "What a delegated judgement aims for" (great types, inference and DX), "Reviewing a bout of work" (types and TypeScript DX); `docs/agents/traps-types.md`; the type budgets of W12 items 39 (f) and 44 (e) and gate G32 |
| **cold reader** | An agent with no context reads only the document, briefed as a reader and not as a reviewer, and what it reports is fixed. A second agent reads it again when the first screen or the first example changed. | Every README, guide, skill reference and design note, before it is called done. | `docs/agents/writing-docs.md`, step 9 and "Briefing the cold reader"; `docs/agents/skill.md` |
| **design review** | An independent review of a design note, a decision row or an API's shape, by the model family that did not write it or by the most capable model. It is given the document and the source, not the author's conclusions, and judges by "What a delegated judgement aims for". | A design note; a row that shapes a published API, a guarantee or a stored format; before code relies on it. | `AGENTS.md`, "Delegating to subagents"; rule 20; §9.1 |
| **reader review** | One answering reader per run, by the family that did not build it, given that reader's source and the reference. The reviewer writes each probe to a file before running it and logs each result; a run that was cut off is no verdict, and its probes are rerun. The date and commit go in the inventory's review column. | Every reader that answers (rule 24), when it is built or its answers change. It finds what the generated test missed; it does not replace that test (row 68). | Rule 20; row 79; §8.0; W1 step 11 |
| **soundness review** | The highest-priority kind (the maintainer, 2026-12-06: "Soundness bugs, especially in the core, are some of the highest-priority things for reviews. They probably deserve their own review passes."). A pass of its own, separate from design, types and style, that asks one question of the core: is there an input on which a claim the code makes is false? The claims are the ones other code trusts without rechecking: the reference evaluator agrees with `semantics.md`; partial evaluation, the judge, the provers, SQL, Drizzle, `Abstract` and policy agree with the evaluator; a footprint never claims a miss it does not prove; a placed, lifted, composed, compiled or replayed step equals the step it stands for; a held value (keyed list, declared set, `Option`) survives every operation and write; a key's laws hold; a refusal comes in the one documented order with its reason. The reviewer writes a probe per claim before running it, then a generated search (seeded, thousands of cases, shapes chosen against the claim: edge values, held values, nesting, partial inputs, refusals inside folds and branches), and reports each counterexample as a High with the input that shows it. It does not report design or style. One area per run (the expression core, the machine core, the readers, footprints and change plans, held values and keys, the compiled path), on another family than the builder's. | The core, before anything relies on it: after any change to the evaluator, a reader, footprints, held values, keys, stepping or Compile; after a review's fixes land (a fresh pass, not a replay of the probe that found the bug); and as a standing pass over each core area at least once per workstream close. Findings are fixed before any other kind of work in the same files, and before new features that rest on the claim. | Rules 20 and 24; W1 step 11; `semantics.md`; the twelve key laws (`metakit-identity-DESIGN.md`) |
| **security review** | An independent review on the most capable model, given the diff, of code where untrusted input crosses a boundary, authority is checked, or a cache is shared. | The wire (a posted Message, a decoded artifact or bundle, an address), authorization (`/policy`, Guard), a resume envelope, a cache key. | `AGENTS.md`, "Delegating to subagents" and "Reviewing a bout of work" (security hardening); rule 13 |
| **close** | The coordinator reads each commit's diff, reruns the deciding check where a report quotes no last lines, and closes on a CI run that finished on the head commit. | Every step and workstream. Every *Reviewed* line includes it without naming it. | §8.0, "A builder's report is a claim" and "A workstream closes on a run that finished"; rule 25 |
| **audit** | W10: three auditors per dimension, one from each family, then merge, fix and audit again until a round finds no High or Medium. | Once, after W11, before the release. | [W10](./workstreams/W10.md) |

Two rules hold for every kind. A review that finds a High is run again after the fixes, by a fresh run and not by replaying the probe that found it (W2's audit). A review's approval, Jev's included, is not the generated test that rule 24 asks for. And a *Reviewed* line that names Jev includes a **types** review without naming it: a change to what a package exports is a change to what TypeScript infers, reports and spends checking, and Jev reads a diff, not the compiler's view of it.

## Where reviews sit in the order

- **Soundness comes first.** A soundness review's findings are fixed before any other work in the same files and before a feature that rests on the claim is built; a known soundness bug in the core outranks every other item in "What is next". After its fixes, a fresh soundness pass on the same area confirms them. The loop runs until it is sound (the maintainer, 2026-12-06: "Keep reviewing and fixing until it's sound"): pass, fix, fresh pass, for each core area, until a fresh pass by a reviewer who did not fix that area finds zero Highs; only then is the area called sound, with the date and commit of that pass recorded here.
- **A design review comes before the code it shapes.** A W12 item starts as a design note and an admission under §4.3; the note is reviewed before the item's code starts.
- **A reader review comes before anything relies on the reader's answer**, as rule 24 orders its test: before the corpus records it, before a change plan trusts it, before a page is built on it.
- **A cold reader comes before a document is called done** and before a step that cites the document as adopted.
- **The close comes before a status note says "done" or "CI green"** (rule 25).
- **W10 comes last**: after W11 and before W8 step 4, the release (§7).

## Owed

Work built without the review its kind needs. It is not counted as done until the review has run and its findings are fixed or recorded. Strike a line when its review finishes, with the date and commit of the review.

- **W12 item 2, footprints** (`270ede715`): a reader review of `Transition.footprint` and `Graph.disjoint`; Jev.
- **W12 item 13, lowering to plain code** (`d94901f61`, `9c0d5684b`, `85fdf237a`): a reader review of `Compile`'s lowered step against `Transition.step`; Jev over `/compile` and `/lowered`. The reader review ran on 2026-12-05 at `7dce6b05d`; its report is [the Compile reader review](./probes/compile-reader-review-2026-12-05.md). It found three Highs:
  - a write of the whole state overflows the stack, so no `Machine.states` arm that changes state runs on a page;
  - a keyed list inside a written value, or under a union, is not held by its key;
  - an input array with holes passes the printed check.

  Its Medium and Low findings are listed there. All six were fixed in `4182e6bff`, each with a case in `lower.test.ts` that failed before its fix, and the review's probes were rerun ([item 13's note](./workstreams/W12/item-13.md), "Fixed"). A fresh reader review after the fixes is owed, as a new run, not a replay of those probes. Jev is still owed.
- **The keyed table** shared by the interpreter and the lowered step (`9e9f6aa05`, `2fee13c6d`): a reader review against the same list held as an array (a duplicate key, a missing key, a write that moves a row); Jev.
- **W12 item 41 (b), the rule 26 migration** (`25d9343c1` to `075cf29cf`, `207b448e3`): an independent review, one area per run (the machine's reader functions, `Fn.run`, `Policy.allow`, `Rows.evaluate`, the split of `expr.ts`), each checking that no answer changed; Jev over the renamed exports.
- **W12 item 41 (f), `loadables()`** (`dfcf4ec9f`): a bout by the other family; Jev.
- **W12 item 42, a keyed list held as a table** (`9e9f6aa05`, `450b39de0`, `41c7ee5bc`, `29b80fee5`, `bd5bb08e6`): a reader review of the evaluator's keyed path and of the prover's verdicts on keyed writes; Jev.
- **W12 item 44, the model as a tree of named states** (`e64d137c0`, `d336dcb2e`, `8863854e5`), with **`Machine.states`** (`4225e7a86`): a design review of the states API, since its tier is judgement; a reader review of the phase readers over a child's states; Jev.
  - The reader review of `Machine.each` ran on 2026-12-06 at `9103deec6` by Gemini 4 Neon ([report](./probes/review-machine-each-2026-12-06.md)): 9 High findings (plus 5 Medium and 3 Low) across 36,116 cases; a fresh reader review is owed after the fixes.
- **W12 item 45 (d), one writer per part of the model** (`b6a572616`): a design review of the rule's shape; Jev.
- **W12 item 50 (a) and (b)** (`f9b87be50`, `5e7204f5a`, `bc9fc0d84`): a reader review of the guard's explanation and of the judge's answer from a known phase; Jev.
- **W12 item 52 (a), `Machine.messages`** (`2d8dc479e`): a security review of decoding an unknown value into a Message; Jev.
- **W12 item 46 (g), `Machine.stepObserved` with values, and item 53, a transition's own Message and record Schemas** (`9f3f43cad`): a reader review of the reported values and of `Machine.applyObserved`'s replay against the step; a security review of decoding a posted body with one arm's Message Schema; Jev.
- **W12 item 38 (g)**, a decoded artifact's carried interfaces checked against the receiver's: a security review of the check, since it decides whether foreign data is accepted.
- **The query identity fix in Remote's `stableStringify`** (`450b5b8c1`): a security review, since two inputs with one identity share a cached answer.
- ~~**A types review of today's public types**~~: ran 2026-12-05 at `645623296`, all five areas below, in [the types review](./probes/types-review-2026-12-05.md). It found two Highs: `to` does not check for extra keys, so a misspelled field compiles and the step writes it into the state or drops it; and a nested machine's declaration fails with TS7056 from five levels deep under TypeScript 7. Its Medium and Low findings are listed there. The line stays owed until those findings are fixed, and a fresh run follows the fixes because the review found Highs. The areas it covered:
  - **`Machine.make({ states: Machine.states(…) })` and child placement (item 44):** inference over the design's Checkout and Cart; the TS7056 failure from nine levels deep (a transition's type repeats each child's whole machine type; it should carry the child's state type); the ten-deep budget held.
  - **`Machine.messages`, `.cases`, `Machine.records` (items 52 (a), 53):** that each case's type is exactly its arm's, with no union narrowing.
  - **The reader functions of the rule 26 migration (item 41 (b)):** `Machine.update(machine, …)`, `Fn.run`, `Rows.evaluate` infer as the methods did.
  - **`Compile.Held<State>` and `keyed('id', rows)` (item 13):** no cast at a page.
  - **`Arr.keyed`, `Keyed` and `KeyedArray` (item 42):** path types over a keyed list.
- **The answering readers of W1 and W3**: a reader review of each of the 26 readers of the inventory's table, one per run; five have one (`Expr.residualize`, `Expr.judge`, `Interpreter.prepare` and the two `Pairs` readers).
- **The Nix note** ([`metakit-nix-DESIGN.md`](../metakit-nix-DESIGN.md), `6137cb94e`) and **the Alchemy note** ([`metakit-alchemy-DESIGN.md`](../metakit-alchemy-DESIGN.md), `b676c3029`): a cold reader each; both skipped it.
- **The arrays guide** (`packages/metakit/docs/arrays-schema-and-arr.md`, `6bd5323ed`): its second cold read, which was skipped.
- **The MetaKit UI design and its six detail pages** ([design](../metakit-ui-DESIGN.md), [change](../metakit-ui-change-DESIGN.md), [effects](../metakit-ui-effects-DESIGN.md), [view core](../metakit-ui-view-core-DESIGN.md), [devtools](../metakit-ui-devtools-DESIGN.md), [streams](../metakit-ui-streams-DESIGN.md), [event sourcing](../metakit-ui-event-sourcing-DESIGN.md)): the cold read ran on 2026-12-06 across all seven pages and its findings were fixed ([cold reads probe](./probes/cold-reads-2026-12-06.md)); the design review ran on 2026-12-06 at `837ba8fce` by Gemini 4 Neon ([design review](./probes/design-review-metakit-ui-2026-12-06.md)) and found 11 Highs (plus 6 Medium and 3 Low); following the revision pass ([revision log](./probes/design-revision-2026-12-06.md)), the second design review ran on 2026-12-06 at `319617eb1` by Gemini 4 Neon ([second design review](./probes/design-review-2-metakit-ui-2026-12-06.md)) and found 8 Highs (plus 5 Medium and 3 Low). The line stays owed until those Highs are resolved and a fresh design review follows.
  - Following the second revision ([second revision log](./probes/design-revision-2-2026-12-06.md)), the third design review ran on 2026-12-06 at `474515e0e` by Gemini 4 Neon ([third design review](./probes/design-review-3-metakit-ui-2026-12-06.md)) and found 5 Highs (plus 5 Medium and 1 Low); verdict: ready for W7 step 2 once the 5 Highs are fixed (no fourth full design review needed).
- **Core review of MetaKit's expression core** (`3552aa87c`): ran on 2026-12-06 by Gemini 4 Neon ([report](./probes/core-review-expr-2026-12-06.md)); found 13 Highs (plus 10 Medium and 5 Low) across 7,927 cases; a fresh review is owed after the fixes.
- **Core review of MetaKit's machine core** (`32698f361`): ran on 2026-12-06 by Gemini 4 Neon ([report](./probes/core-review-machine-2026-12-06.md)); found 10 Highs (plus 5 Medium and 4 Low) across 2,717 cases; a fresh review is owed after the fixes.
- **Soundness pass, expression core (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 15 Highs ([report](./probes/soundness-expr-2026-12-06.md)).
- **Soundness pass, footprints**: 2026-12-06 by Gemini 4 Neon, 7 Highs ([report](./probes/soundness-footprints-2026-12-06.md)); item 3 may start only when Highs are 0 after a fresh pass.
- **Soundness pass, the machine core (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 14 Highs ([report](./probes/soundness-machine-2026-12-06.md)).
- **Soundness pass, the SQL and Drizzle readers (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 15 Highs ([report](./probes/soundness-sql-2026-12-06.md)).
- **Soundness pass, footprints, second (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 4 Highs ([report](./probes/soundness-footprints2-2026-12-06.md)); this is the gate for W12 item 3: it may start only if this pass found 0 Highs.
- **Soundness pass, the provers and Abstract (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 16 Highs ([report](./probes/soundness-prove-2026-12-06.md)).
- **Soundness pass, footprints, third (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 4 Highs ([report](./probes/soundness-footprints3-2026-12-06.md)); this is the gate for W12 item 3: it may start only if this pass found 0 Highs.
- ~~**Cold reader: `docs/guides/optimization.md`**~~ (written 2026-12-06): cold read ran on 2026-12-06 and its findings were fixed ([cold reads probe](./probes/cold-reads-2026-12-06.md#docsguidesoptimizationmd)).
- **Soundness pass, the machine core, second (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 12 Highs ([report](./probes/soundness-machine2-2026-12-06.md)).
- **Soundness pass, the SQL and Drizzle readers, second (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 11 Highs ([report](./probes/soundness-sql2-2026-12-06.md)).
- **Soundness pass, footprints, fourth (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 4 Highs ([report](./probes/soundness-footprints4-2026-12-06.md)); this is the gate for W12 item 3: it may start only if this pass found 0 Highs.
- **Soundness pass, the expression core, third (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 15 Highs ([report](./probes/soundness-expr3-2026-12-06.md)).
- **Soundness pass, the SQL and Drizzle readers, third (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 10 Highs ([report](./probes/soundness-sql3-2026-12-06.md)).
- **Soundness pass, footprints, fifth (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 5 Highs ([report](./probes/soundness-footprints5-2026-12-06.md)); this is the gate for W12 item 3: it may start only if this pass found 0 Highs.
- **Soundness pass, the machine core, third (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 15 Highs ([report](./probes/soundness-machine3-2026-12-06.md)).
- **Soundness pass, the SQL and Drizzle readers, fourth (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 8 Highs ([report](./probes/soundness-sql4-2026-12-06.md)).
- **Soundness pass, footprints, sixth (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 6 Highs ([report](./probes/soundness-footprints6-2026-12-06.md)); this is the gate for W12 item 3: it may start only if this pass found 0 Highs.
- **Soundness pass, the SQL and Drizzle readers, fifth (fresh, after fixes)**: 2026-12-06 by Gemini 4 Neon, 8 Highs ([report](./probes/soundness-sql5-2026-12-06.md)).
- **Soundness pass, footprints, seventh (fresh, after fixes)**: 2026-12-06 by Claude Sonnet 5.5, 1 High ([report](./probes/soundness-footprints7-2026-12-06.md)); this is the gate for W12 item 3: it may start only if this pass found 0 Highs in footprints' own claims (Graph.disjoint, Graph.readsOf, Expr.reads, Transition.footprint).
- **Soundness pass, footprints, eighth (fresh, after fixes)**: 2026-12-06 by Claude Sonnet 5.5, 0 Highs ([report](./probes/soundness-footprints8-2026-12-06.md)); this is the gate for W12 item 3: it may start only if this pass found 0 Highs in footprints' own claims (Graph.disjoint, Graph.readsOf, Expr.reads, Transition.footprint). One Medium: the root given to `readsOf` and `access` is not checked against the expression or path.
- **W12 items 3 and 21, change plans** (`97553cb1e`, `51b7d208b`, `64042fa64`): the design review and the reader review ran on 2026-12-07 at `85a064872` by Claude (independent session) ([report](./probes/review-item3-2026-12-07.md)). They found 1 High: `Preserved(Linear)` over a field whose Schema holds non-integers but is not a number type (latent with `Abstract.facts`, open with any more precise fact source). Design findings: 1 High, 5 Medium and 4 Low. The searches checked 500,451 steps where a plan claimed something, over 67,754 planned pairs, 863 of whose questions went to Z3. A fresh reader review is owed after the fix.
- **Soundness pass, expression core round 4 (fresh, after fixes)**: 2026-12-11 by Claude, 2 Highs ([report](./probes/soundness-expr4-2026-12-11.md)).
- **Soundness pass, the machine core, fourth (fresh, after fixes)**: 2026-12-11 by Claude, 2 Highs ([report](./probes/soundness-machine4-2026-12-11.md)).
- **Soundness pass, the provers and Abstract round 2 (fresh, after fixes)**: 2026-12-11 by Claude, 1 High, report linked ([report](./probes/soundness-prove2-2026-12-11.md)).
- **W12 item 14, cross-family reader and security review** (`59750e746`): 2026-12-11 by Claude, 0 Highs (2 Medium, 3 Low) ([report](./probes/review-item14-2026-12-11.md)).
- **Soundness pass, the SQL and Drizzle readers, round 6 (fresh, after fixes)**: 2026-12-11 by Codex gpt-6.3-astra and Claude, 4 Highs, report linked ([report](./probes/soundness-sql6-2026-12-11.md)).
- **Soundness pass, policy and authorization (first)**: 2026-12-11 by Claude, 1 High, report linked ([report](./probes/soundness-policy-2026-12-11.md)).
- **Soundness pass, Interpreter and Pairs (first)**: 2026-12-11 by Codex gpt-6.3-astra, 21 Highs, [report linked](./probes/soundness-interp-pairs-2026-12-11.md).
- Design review of row 215: 2026-12-12 by Codex gpt-6.3-astra, 8 Highs, [report linked](./probes/design-review-row215-2026-12-12.md). Answered 2026-12-12 in [row 215](./decisions/215.md) ("Answers to the review"): every High and Medium accepted in substance, two of H1's suggestions declined with reasons. A fresh design review of the revised row is owed before W12 item 66 starts.
- Fresh design review of revised row 215: 2026-12-12 by Codex gpt-6.3-astra, 6 Highs, [report linked](./probes/design-review-row215b-2026-12-12.md).
- Soundness pass, kept collections and change plans (fresh, after fixes): 2026-12-12 by Claude, 2 Highs, [report linked](./probes/soundness-kept-change-2026-12-12.md).
- Soundness pass, the compiled path and pass pipeline (fresh, after items A to G): 2026-12-12 by Claude, 5 Highs, [report linked](./probes/soundness-compiled-2026-12-12.md).
- Third fresh design review of revised row 215: 2026-12-12 by Codex gpt-6.3-astra, 5 Highs, [report linked](./probes/design-review-row215c-2026-12-12.md).
- Fourth fresh design review of revised row 215: 2026-12-12 by Codex gpt-6.3-astra, 4 Highs, [report linked](./probes/design-review-row215d-2026-12-12.md).
- Fifth fresh design review of revised row 215: 2026-12-12 by Codex gpt-6.3-astra, 5 Highs, [report linked](./probes/design-review-row215e-2026-12-12.md).
- Fresh design review of row 225 A: 2026-12-12 by Codex gpt-6.3-astra (probes) and Claude (finished), 3 Highs, [report linked](./probes/design-review-row225a-2026-12-12.md).
- **Rows 264 to 266, the Fable review of `#780` to `#783`** (2026-12-15; [report](./probes/fable-rfc-780-783-2026-12-15.md)). The review read the four issues whole and ran nothing; it read rows 76, 82, 91, 94, 95, 199, 207, 216, 238, 254, 258 and 261 whole and the other rows it cites as their index lines, and 176 of the 991 lines of Kyber's design document. Nothing it adds is built. Owed, each before the code it shapes, by the family that did not write the rows (§9.1, point 6):
  - a design review of **row 264 A**, examples on a function's contract, as a section of the contract note (W12 item 64 (b)): whether an example is a `BundleVector` or a one-entry history, and that no hash moves;
  - a design review of **row 264 B**, the helper that lists a relation's dangling references, as an amendment to the relations note (item 62 (j)): what a null reference and a part-held slot answer in each reader;
  - a design review of **row 266 A**, the completeness law of a read trace, inside item 10's design note; then, when it is built, a reader review of the trace and a soundness pass over footprints, before MetaKit UI routes by one;
  - **row 266 C**, a cursor's epoch, decided inside the design review item 60 already owes before any code, with the security question of a client-chosen epoch;
  - a design review and Jev of the one function **row 265 A**'s probe may propose for `Conformance`, only if it proposes one;
  - a cold reader of each page W8 gains (step 1's adoption page as sharpened; step 9 (a) and (b));
  - ~~a design review of **item 12**'s classification, with the design of `#784`'s fix~~ — done 2026-12-15 by Codex at `f4a347024` ([report](./probes/codex-review-item12-vacuity-2026-12-15.md): 2 High, both `#786`, widened; 5 Medium, 1 Low; row 27 amended). Owed from it: a fresh review of `#786`'s fix when built, and of the vacuity mark carried through splits, the solver and W9;
  - a design review of **row 238**'s probe result and its proposal (one function for four laws, `#785`'s check of a migration's commuting arms as its first consumer), before anything is exported;
  - a review of the method of **row 95**'s Kyber probe, when it has run, before a number from it is cited, with the security note on what the extension needs from a deployer.

  A reviewer of any of these is also asked one thing of the rows themselves: whether a part recorded as "held already" rests on a row the Fable review read only as an index line and that row does not say what the review took it to say. A finding there is answered in the row.
