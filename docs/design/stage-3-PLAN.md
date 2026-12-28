# Stage 3: Foldkit Plus redesigned as MetaKit's — the plan

**Status:** written 2026-12-28. This is the workstream plan for stage 3 of [the direction](../direction.md). `docs/direction.md`, "Stage 3", holds the ends, the hardening bar and the gate; this plan turns them into the workstream, the per-package design pass, the review protocol and the tracking. It is a plan: nothing here is built, and it changes no part of the MetaKit plan's order for stages 1 and 2.

The MetaKit plan's [W7](./metakit/workstreams/W7.md) says the rest of stage 2 and stage 3 are outside that plan. This is stage 3's plan; the MetaKit plan links here and remains the authority for stage 1 and the transition into stage 2.

## 1. What stage 3 is, and when it starts

Stage 3 ends when Foldkit Plus is MetaKit's:

- every package is **MetaKit-native**, standing on no upstream Foldkit and redesigned on MetaKit's terms where that is the better design, not merely rebased;
- every redesigned package is **better and hardened** by `AGENTS.md`'s measures and the hardening checklist in [the direction](../direction.md#stage-3-foldkit-plus-on-the-successor), with a design note, decision rows, an audit record and the reviews it needs;
- the packages are **one published family** under the main MetaKit package, with the naming decision recorded before the first package moves;
- the website and the agent skill lead with MetaKit, Foldkit Plus is retired with a release note mapping old imports, and the stage 3 exit checks hold.

**The gate is unchanged** (`docs/direction.md`, "The order, and what gates each stage"): stage 3 starts when two representative applications run on the successor, and ends when every supported route has an owner, telemetry and a recovery path (`#612` P6) and every package has met the bar above.

**What may run now.** Under `docs/direction.md:363`, work on a later stage before its gate is allowed as research, a design note or a probe, and not as public surface the earlier stage would have to carry. So the inventory, prior-art research, problem statements and draft design notes may start now. Code, republishing and any public surface wait for the gate. A design note for a view-layer package may be drafted early, but its final shape cannot be accepted until the successor's Surface and commit protocol are settled; the gate says why ("Why not sooner").

Every package gets a **design pass**, including the packages that import no upstream Foldkit: some will need a full redesign, some only a confirmation that their design is still right on MetaKit/MetaKit UI, and some may be thinned, merged or retired. "No rebase needed" is not a design pass.

## 2. Workstreams

Work is ordered in five phases. Each entry is a step in this plan; a package's work moves through them one package at a time, inside a slice.

- **S0 — Inventory and triage (starts now; no code).** Build and maintain `docs/design/stage-3-INVENTORY.md`: every package under `packages/`, its purpose in one sentence, its public entries, its direct upstream-Foldkit and internal `foldkit-*` dependencies, its MetaKit/MetaKit UI dependencies, its known consumers (examples, packages), its open issues and traps, and its classification. The generated half comes from `package.json`, imports and exports; the judgements are written by hand. Every package is classified before it is touched: **confirm** (design pass needed; likely stays), **redesign** (full design pass with a note), **merge/thin**, **retire**, or **defer** (with the reason). A package's classification can change only with a note in the inventory. Create the package's **audit record** at triage from [`stage-3/README.md`](./stage-3/README.md), and link it from the inventory.
- **S1 — Prior art and problem statement (per package, before design).** Research what the package is for and what already exists in the field and in this repository's history: comparable libraries and systems, papers or specifications where they apply, previous designs in issues and older plans, what upstream Foldkit and Effect UI did, and what the package's own users actually do. Record sources and what was learned, not memory; probe where a claim can be probed. Write the problem statement: who it is for, what they need to do, what must be true of a good answer, what the current package does and fails to do. A design note that does not name its prior art and rejected alternatives is not ready for review.
- **S2 — Design note and alternatives.** One note per package marked redesign (and a short confirmation note or decision row for packages marked confirm where the inventory asks). The note follows the template in §3. It states at least one alternative design considered and why it was rejected, the proposed model, the MetaKit and MetaKit UI integration map, the seams, the hardening and security plan, the compatibility plan, the decision log and open questions. A decision that shapes a public API, a guarantee, a stored format, a package boundary, a performance promise, a retired capability or a compatibility break gets its numbered decision row before code and its design review where §9.1 requires one, as in the MetaKit plan (§9.1 point 6). Each row is linked from the package's audit record; the record also lists smaller local decisions with their reasons so an auditor sees why, not only what.
- **S3 — Cross-model design review.** Every redesign note takes a design review by a model family that did not write it (the `design review` kind in [`metakit/reviews.md`](./metakit/reviews.md)), briefed with the note's prior art, the source it names and the review questions in §4 — not with the author's conclusions. The review checks elegance, capability, flexibility, synergy and integration as hard as it checks correctness. Findings are answered in the note, and the package's audit record logs every finding with its fate (fixed and confirmed by a fresh run, or recorded with the reason it stands); a High finding is confirmed by a fresh run after the fixes. A package does not proceed to code until its design is accepted.
- **S4 — Hardening, readers and the remaining reviews.** Build against the accepted design; close open issues, known traps and workarounds or design them away; make every README and skill claim a test; put untrusted input through a Schema boundary first; make capability and authorization checks unskippable; hold readers to MetaKit's reference with generated tests; add mutation specs, browser tests for focus/layout/pointer claims, and a page budget that passes the page-composition requirements; run the types, security, Jev, cold-reader and reader reviews §4 names where each applies. A package is rebuilt cold from its documents when its documents are its onboarding, as W11's builds do for MetaKit. Each step updates the package's audit record with what changed, the verification evidence and decisions taken along the way.
- **S5 — Slice build, coexistence and cutover.** The unit is a slice, not a package (`docs/direction.md`, "The unit is a slice, not a package"): one real example at a time, with every package that example uses. The first slice is a billing or inventory example on a real SQL target; then the offline registry, the 100,000-row grid, a server-rendered route, the rich text editor, and the CMS and builder. Inside a slice the dependency order holds: packages with no upstream Foldkit dependency first (confirmed or redesigned), then the data plane (`remote`, `sync`, `surface`, `ssr`, `bundle`), then the view layer (`primitives`, `mixins`, `mixins-ui`, the recipes). Coexistence follows `#612` §9: both runtimes can sit behind a routing boundary; a screen moves without converting unrelated services; an old handler can stay an ordinary callback inside a compatibility Block; each package is classified compatible, bridged, versioned or retired from an inventory of its real consumers before it is touched. A package is thinned or retired only after its slice shows the same behaviour, and as a release decision.
- **S6 — One published family, website and skill.** When the first package moves, record the naming decision: subpaths of one package or a scope of packages released together, in place of today's `foldkit-*` names; one import root with an entry per package (rule 29). Republish each package after its slice passes. Move `examples/site` and the agent skill to lead with MetaKit and MetaKit UI, with the former Foldkit Plus packages as MetaKit's submodules; keep row 201's claims rules. Retire the Foldkit Plus name with a release note mapping every old import to its new one.
- **S7 — Close.** Stage 3's exit review: every package's inventory line is complete and its fate recorded; every package's audit record is complete, with every decision row linked, every review finding closed or recorded, and every deviation from the accepted design accounted for; every redesign note is accepted and linked; every required review has run and its findings are closed or recorded; the gate's four conditions hold; no package imports upstream Foldkit; every supported route has an owner, telemetry and a recovery path. The review of the stage is the coordinator's, with the three-family method of W10's audit applied to the packages as they then stand.

## 3. The per-package design pass

A redesign note has these sections. The order is the order of thinking: purpose and prior art first, API last.

1. **Purpose and problem.** What the package is for, who uses it, what they must be able to do, and what a good answer must satisfy. Not a description of today's API.
2. **Prior art and alternatives.** What exists elsewhere and in this repository's history, with sources and what was learned; at least one alternative design considered and why it was rejected. What was probed and what remains a belief.
3. **Current state and evidence.** Consumers, public entries, tests, size and page cost, open issues, traps, known workarounds, and what the current design gets wrong or makes awkward. The inventory carries the generated facts; the note carries the judgement.
4. **Proposed design.** The model, vocabulary and invariants; what one idea explains the package; the public surface and what is deliberately not public; types, inference and errors at the call site; how a user writes the smallest real thing and what happens.
5. **MetaKit core integration.** Which parts become MetaKit values and existing readers: expressions, `Fn`/`Operation.derived`, policies and guards, machines and named states, derived members, roots and tables, relations, SQL lowering, `History`/journal, storage contracts and migrations. What MetaKit already owns and the package should call rather than copy; what the package adds; every seam-map cell the design creates or changes, with the test that holds it (rule 47).
6. **MetaKit UI integration.** For anything with views, effects, routing, storage or streams: which parts use MetaKit UI's capability vocabulary, `Ui` tags, roots, effects, resume envelope, storage spaces, streams and devtools; what it needs from MetaKit UI that does not exist yet, recorded as a need for pillar 2's plan rather than worked around privately.
7. **Hardening and security.** Untrusted-input boundaries, capability/authorization checks, shared caches, redaction, resource bounds and refusal reasons; what becomes testable that could not be before; open issues/traps closed or designed away; page budget and the use fixture with modules named; what leaves the page.
8. **Compatibility and cutover.** Which slice moves it; old/new coexistence; compatibility classification; what breaks and the migration note; what is deleted.
9. **Decision log.** Every choice an auditor would question, grouped: the numbered decision rows the note relies on or asks for (question, decision, rejected alternatives, evidence, what would reopen it), and the smaller local choices with their reason and where in the design they live. This is the note's copy of the list; the package's audit record is the maintained single place and links each row.
10. **Open questions and decision rows.** Questions for §9.1, rows to record, and what would reopen a settled choice.

A package marked **confirm** gets a shorter pass with the same headings 1, 5, 6 and 8 answered, recorded in the inventory; it may end as "redesign needed" and move to a full note.

## 4. Reviews: what every design pass is held to

Every redesign uses the review kinds in [`metakit/reviews.md`](./metakit/reviews.md); this section says what the stage 3 design review additionally asks.

- **The design review** is by a model family that did not write the note, given the note, its prior-art sources, the source it names and these questions, not the author's conclusions. It returns a verdict (adopt / adopt with changes / rework) and High/Medium/Low findings.
  1. *Framing and prior art:* is this the right problem, and is the prior art complete enough to judge? What does another field or library do better? What did the note miss?
  2. *Elegance:* does one idea explain the package? Where are the special cases, flags, second ways to do the same thing, or concepts that could disappear?
  3. *Capability:* what can a user do now that they could not before, and what is still impossible or awkward? Propose the missing capability through the existing core rather than a new one.
  4. *Flexibility and composition:* does it bend to uses nobody wrote yet, and compose with MetaKit, MetaKit UI, Effect and the other packages without adapters? Where does a caller have to annotate, cast or work around it?
  5. *Synergy and seams:* could MetaKit core or MetaKit UI own this instead? Is any concept implemented twice, or any obligation dropped through a transform? Check the *Seams* section against the seam map (rule 47).
  6. *Types, DX, security and cost:* inference at the call site, errors at the line of the mistake, a hostile-input boundary, bounds, and what it adds to a page.
  7. *Hardening:* which open issues, traps, edge cases and failure modes does the new design still leave, and what test or census will catch a recurrence (rule 42)?
- **Other kinds as they apply:** a **types review** for every public type or builder; a **security review** where the package touches the wire, authority, identity, caching, secrets or storage; **reader reviews** of each answering reader the package adds; a **Jev** review of its published API and skill reference; a **cold reader** of every README, guide and change; and **cold build** where the documents are how a user or agent first meets the package. The package's `Reviewed` line in its design note, audit record and inventory names each kind, its date and commit, as a workstream step does.
- **Findings and fates are part of the record.** The audit record's review log carries every kind, reviewer family, date, commit and verdict, and each High and Medium finding with what happened to it; a review that found a High names the fresh confirming run. A design review's report is linked from the record, not summarised only by the author.
- **Owed reviews** are recorded in [`metakit/reviews.md`](./metakit/reviews.md) under stage 3, in the inventory's review column and in the package's audit record. The coordinator closes each review; an unreviewed design is not "accepted" because its tests pass or a summary was read.
- **Confirm passes** take the same design review, shortened to the headings the inventory names; a confirm that finds a missing redesign becomes a redesign.

## 5. Tracking

**The inventory** (`docs/design/stage-3-INVENTORY.md`) is the one register. It starts from the package list generated from `packages/` (51 package directories on 2026-12-28; the direction's 2026-11-28 census counted 50 packages and 28 importing upstream Foldkit) and adds, per package:

| Field | Values |
| --- | --- |
| Package and purpose | name; one sentence |
| Dependencies | direct upstream `foldkit`? internal `foldkit-*` packages; `@doeixd/metakit*` entries |
| Consumers | examples and packages that import it |
| Known debt | open issues, traps, workarounds, missing hardening |
| Classification | confirm / redesign / merge-thin / retire / defer, with reason |
| Design | note path, status: not started / drafting / reviewed / accepted |
| Decisions | numbered row numbers; count of local decisions; open rows |
| Audit record | path (`docs/design/stage-3/<package>.md`) and status |
| Reviews | design, types, security, reader, Jev, cold reader — each with date, commit and finding count, and the review log in the audit record |
| Slice and build | slice name; build status; page budget; publication status |

Status vocabulary for a package: **Not assessed** → **Triaged** → **Design drafting** → **Design review owed** → **Design accepted** → **Built** → **Hardened** → **Published**, with **Retired** as an end for a package that leaves. The inventory's state is updated by the coordinator when a review runs or a slice lands, and the package's design note and audit record are linked the day they are created.

**The audit records** live in `docs/design/stage-3/<package>.md`, one per package, from the template in [`stage-3/README.md`](./stage-3/README.md). The record is the trail an auditor reads without reconstructing the package from its diff: the audit summary, pointers (design note, decision rows, reviews, slice, commits), the decision log (numbered rows with question, decision, alternatives rejected, evidence and what would change it, plus local decisions and their reasons), the **what changed** checklist (public surface old-to-new, behaviour and semantics, stored formats and migrations, deletions, MetaKit/MetaKit UI integration map, cost before/after, compatibility and cutover), the implementation map, verification evidence, the review log with each High and Medium finding's fate, deviations from the accepted design with who approved them, and open questions/risks. It is created at triage, maintained by the author through S2–S6, and checked by the coordinator before any package status changes; a missing or stale record blocks the status move. Optimisations and micro-decisions still live in the package notes; the record keeps the decisions, evidence and review trail an auditor needs.

**The plan's status:** a short table in this file records, per slice, which packages are in which of the steps S0–S7, with the date of the last update. Only the state and the links live here and in the inventory; the record carries the decisions and change detail.

## 6. First work (allowed before the gate)

1. **S0 inventory and triage.** Generate the package facts, write the classifications and reasons, create each package's audit record from [`stage-3/README.md`](./stage-3/README.md), and link the packages whose existing design notes or issues (`docs/design/`, `docs/agents/traps-*.md`) already say what is wrong.
2. **S1/S2 research for the first slice and likely large redesigns.** Prior art and problem statements for the packages the first real-SQL slice uses and for the likely large redesigns (`remote`, `sync`, `guard`, `form`, `entity`, the view kit), without fixing public shape ahead of the successor's Surface where the shape depends on it.
3. **A design review for each of those notes**, when their author has finished them, with the §4 questions and the other-family rule.

No code, package rewrite, republishing or public surface from any of this until the stage 3 gate opens. The MetaKit plan's soundness sequence and stage 2's slice are not delayed by design notes or probes from this plan.

## 7. Done when

- Every package in the inventory has a classification, a fate, a design pass (full note or confirm pass) and a complete audit record.
- Every package's audit record lists its decision rows and local decisions with reasons, its public-surface and behaviour changes, its implementation map, its verification evidence, every review finding and its fate, and any deviation from the accepted design with its approval.
- Every redesign note has been accepted after its design review, with its findings closed; every required reader, types, security, Jev and cold-read review is recorded in the inventory, `reviews.md` and the package's audit record.
- Every package in a released slice is built, hardened, republished under the one MetaKit family, and its old import path maps to its new one; no package imports upstream Foldkit.
- The direction's stage 3 ends hold: one published family, the website and skill lead with MetaKit, Foldkit Plus retires with its import map, and every supported route has an owner, telemetry and a recovery path.
