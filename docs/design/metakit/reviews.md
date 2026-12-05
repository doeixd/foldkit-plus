# MetaKit plan: the reviews

Part of [the MetaKit plan](../metakit-PLAN.md), which holds the rules, the order and the list of parts. A rule is the plan's §4, a row is a file in [decisions](./decisions/README.md).

Work in this plan is not done because its tests pass. Each kind of work also needs a review of a kind that can find what its own tests cannot. This page names those kinds once, says when each applies, and points to where its rule is written; it copies none of them. It ends with the reviews owed for work already built.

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
| **security review** | An independent review on the most capable model, given the diff, of code where untrusted input crosses a boundary, authority is checked, or a cache is shared. | The wire (a posted Message, a decoded artifact or bundle, an address), authorization (`/policy`, Guard), a resume envelope, a cache key. | `AGENTS.md`, "Delegating to subagents" and "Reviewing a bout of work" (security hardening); rule 13 |
| **close** | The coordinator reads each commit's diff, reruns the deciding check where a report quotes no last lines, and closes on a CI run that finished on the head commit. | Every step and workstream. Every *Reviewed* line includes it without naming it. | §8.0, "A builder's report is a claim" and "A workstream closes on a run that finished"; rule 25 |
| **audit** | W10: three auditors per dimension, one from each family, then merge, fix and audit again until a round finds no High or Medium. | Once, after W11, before the release. | [W10](./workstreams/W10.md) |

Two rules hold for every kind. A review that finds a High is run again after the fixes, by a fresh run and not by replaying the probe that found it (W2's audit). A review's approval, Jev's included, is not the generated test that rule 24 asks for. And a *Reviewed* line that names Jev includes a **types** review without naming it: a change to what a package exports is a change to what TypeScript infers, reports and spends checking, and Jev reads a diff, not the compiler's view of it.

## Where reviews sit in the order

- **A design review comes before the code it shapes.** A W12 item starts as a design note and an admission under §4.3; the note is reviewed before the item's code starts.
- **A reader review comes before anything relies on the reader's answer**, as rule 24 orders its test: before the corpus records it, before a change plan trusts it, before a page is built on it.
- **A cold reader comes before a document is called done** and before a step that cites the document as adopted.
- **The close comes before a status note says "done" or "CI green"** (rule 25).
- **W10 comes last**: after W11 and before W8 step 4, the release (§7).

## Owed

Work built without the review its kind needs. It is not counted as done until the review has run and its findings are fixed or recorded. Strike a line when its review finishes, with the date and commit of the review.

- **W12 item 2, footprints** (`270ede715`): a reader review of `Transition.footprint` and `Graph.disjoint`; Jev.
- **W12 item 13, lowering to plain code** (`d94901f61`, `9c0d5684b`, `85fdf237a`): a reader review of `Compile`'s lowered step against `Transition.step`; Jev over `/compile` and `/lowered`.
- **The keyed table** shared by the interpreter and the lowered step (`9e9f6aa05`, `2fee13c6d`): a reader review against the same list held as an array (a duplicate key, a missing key, a write that moves a row); Jev.
- **W12 item 41 (b), the rule 26 migration** (`25d9343c1` to `075cf29cf`, `207b448e3`): an independent review, one area per run (the machine's reader functions, `Fn.run`, `Policy.allow`, `Rows.evaluate`, the split of `expr.ts`), each checking that no answer changed; Jev over the renamed exports.
- **W12 item 41 (f), `loadables()`** (`dfcf4ec9f`): a bout by the other family; Jev.
- **W12 item 42, a keyed list held as a table** (`9e9f6aa05`, `450b39de0`, `41c7ee5bc`, `29b80fee5`, `bd5bb08e6`): a reader review of the evaluator's keyed path and of the prover's verdicts on keyed writes; Jev.
- **W12 item 44, the model as a tree of named states** (`e64d137c0`, `d336dcb2e`, `8863854e5`), with **`Machine.states`** (`4225e7a86`): a design review of the states API, since its tier is judgement; a reader review of the phase readers over a child's states; Jev.
- **W12 item 45 (d), one writer per part of the model** (`b6a572616`): a design review of the rule's shape; Jev.
- **W12 item 50 (a) and (b)** (`f9b87be50`, `5e7204f5a`, `bc9fc0d84`): a reader review of the guard's explanation and of the judge's answer from a known phase; Jev.
- **W12 item 52 (a), `Machine.messages`** (`2d8dc479e`): a security review of decoding an unknown value into a Message; Jev.
- **W12 item 46 (g), `Machine.stepObserved` with values, and item 53, a transition's own Message and record Schemas** (`9f3f43cad`): a reader review of the reported values and of `Machine.applyObserved`'s replay against the step; a security review of decoding a posted body with one arm's Message Schema; Jev.
- **W12 item 38 (g)**, a decoded artifact's carried interfaces checked against the receiver's: a security review of the check, since it decides whether foreign data is accepted.
- **The query identity fix in Remote's `stableStringify`** (`450b5b8c1`): a security review, since two inputs with one identity share a cached answer.
- **A types review of today's public types**, one area per run:
  - **`Machine.make({ states: Machine.states(…) })` and child placement (item 44):** inference over the design's Checkout and Cart; the TS7056 failure from nine levels deep (a transition's type repeats each child's whole machine type; it should carry the child's state type); the ten-deep budget held.
  - **`Machine.messages`, `.cases`, `Machine.records` (items 52 (a), 53):** that each case's type is exactly its arm's, with no union narrowing.
  - **The reader functions of the rule 26 migration (item 41 (b)):** `Machine.update(machine, …)`, `Fn.run`, `Rows.evaluate` infer as the methods did.
  - **`Compile.Held<State>` and `keyed('id', rows)` (item 13):** no cast at a page.
  - **`Arr.keyed`, `Keyed` and `KeyedArray` (item 42):** path types over a keyed list.
- **The answering readers of W1 and W3**: a reader review of each of the 25 rows of the inventory's table but `Pairs`, one per run.
- **The Nix note** ([`metakit-nix-DESIGN.md`](../metakit-nix-DESIGN.md), `6137cb94e`) and **the Alchemy note** ([`metakit-alchemy-DESIGN.md`](../metakit-alchemy-DESIGN.md), `b676c3029`): a cold reader each; both skipped it.
- **The arrays guide** (`packages/metakit/docs/arrays-schema-and-arr.md`, `6bd5323ed`): its second cold read, which was skipped.
- **The MetaKit UI design and its four detail pages** ([design](../metakit-ui-DESIGN.md), [change](../metakit-ui-change-DESIGN.md), [effects](../metakit-ui-effects-DESIGN.md), [view core](../metakit-ui-view-core-DESIGN.md), [devtools](../metakit-ui-devtools-DESIGN.md)): a cold reader each (W7 step 1), none run; and a design review of the five before W7's slice builds views.
