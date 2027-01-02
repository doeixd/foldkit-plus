# MetaKit issues against the plan

Audited 2026-11-28 against `docs/design/metakit-PLAN.md`: every GitHub issue about MetaKit (open and closed, found by the search `metakit` and by title words `Expr`, `Fn`, derived, Language, Prove, residualize, semantics.md, successor, Effect UI, plus every `#NNN` the plan cites), with its body and every comment read in order, the latest comment winning. 90 issues, each given one verdict. **Counts:** 26 done (closed, the work verifiably landed); 23 done but still open (the plan's §8 status tables name a commit for the fix, every named commit exists; the coordinator closes them); 6 covered (`#644`, `#658`, `#659`, `#660`, `#675`, `#682`); 14 partly covered (`#579`, `#597`, `#598`, `#601`, `#612`, `#635`, `#645`, `#646`, `#647`, `#648`, `#649`, `#671`, `#680`, `#681`); 1 not covered (`#673`, the plan's own tracking issue); 20 out of scope for MetaKit (Entity, Remote, Guard, Surface, mixins, or the successor runtime). The gaps found are now in the plan: ledger rows K25–K28, T18, T19; W3 steps 10 and 11; W5 step 6; W8 step 1 (a demo); W9 step 4; the new workstream W12; decisions 25–29 in §9.3; and §10 rows for `#673`, the defect issues and the remainders. The verdict column is the finding before those additions; the plan column says where each ask now lives. This audit read issues, not code, except to confirm that named commits and exports exist; the plan's own "Read" and "Probed" statuses are not re-verified here. Posted comments dated 2026-11-28 15:05 to 11-29 01:36 on `#612` postdate the plan's first writing; W12 is where their stage-1 asks go.

Verdict key: **done** (closed, work landed); **done, open** (fix landed per the plan's commits, issue still open); **covered**; **partly**; **not covered**; **out of scope**.

## Umbrellas, RFCs and roadmaps

| Issue | Title | State | Verdict | Plan reference | Notes |
|---|---|---|---|---|---|
| #598 | MetaKit: algebraic language foundation | open | partly | §1, §3.2, §4, §10 ("close last"), W8 step 4 | Added: W3 step 11 (acyclic import graph as the extraction gate), W12 items 11 (migration as a transition) and 12 (the 11-20 abstract-interpretation proposals; `abstract/zone.ts` already exists), §9.3 row 27. Meta-Foldkit/TEA proof is stage 2. |
| #597 | RFC: composable operation algebras | open | partly | W5 step 4, W3 step 2, row 3, T7, T8, row 21 | Added: W5 step 6 (two languages sharing a derived operation; a non-commutative implementation blocks a rewrite). A "forbidden reads" profile check is W4 A2 / W3 `readiness`. Trait DSL and `Algebra.make` were dropped by its own comments. |
| #645 | Roadmap: portable semantic artifacts | open | partly | K7, K8, K16–K18, W4 A and C, W5 step 3, W6 step 1, W8 steps 1–2, §2.3, §10 | Acceptance 4 (declaration emit of composed languages) had no step: W3 step 10. |
| #646 | RFC: semantic developer tooling | open | partly | T15, T16, W4 C5, W9 | W9 held T15, a CLI and "the rest later". Added W9 step 4: incremental invalidation, source extraction without executing modules, SARIF and exit policy, an extension registry, the DevTools protocol, provenance; §9.3 row 29. P0 landed (`SemanticIndex`, `semanticDiff`). |
| #647 | RFC: DSL authoring toolkit | open | partly | W3 steps 2–3, W5, row 4, T14 | `dual`, `grammar`, `testLanguage`, derived operations landed. Added W12 items 7 and 8: hygienic sharing (`Expr.let`), `Syntax.fromSchema`, generator authoring, interpreter visitors, shrinking, more example languages. |
| #648 | MetaKit kernel audit | open | partly | §2.3, §10, T1–T13, rows 21–23 | P0 #1–#3, #4 (binders), #5, #7 landed and are covered. #4's sharing (scope-keyed memo, no hoisting out of untaken branches) is W12 item 7 and its binder-name collisions W3 B3(b); #5's structured values W12 item 17; #6 is K5/K6, the `semantics.md` test and W12 item 18 (derived short circuit); #8 is W3/W4 profile; #9's traces W12 item 10; P0 #2's `build`/`fromNode` escape hatches W3 B1; the 2026-11-27 cross-project fixtures W12 item 19; #7 built by decision 2. Its comment names `Expr.foreignEvidence`, which decision 21 removed; the comment is stale. |
| #649 | RFC: elegant language toolkit | open | partly | W3 steps 1–2, W4, W5, W6, W8 step 2, §10 | No comments. Boxes 5 (support reports) and 6 (one composed lowering with provenance) had no step: W12 item 9. Box 11's demo or playground added to W8 step 1. |
| #680 | RFC: MetaKit's irreducible core | open | partly | §5.0 (four formation rules; one binder, three mechanisms), §4.3 (classes), W3 B3(b), B5, B6, W12 item 7, rows 31, 41–43, §10 | Filed after the audit (2026-11-29), no comments. Already held: derived operations (row 2), `Language` (row 3), evidence apart from claims (rule 4, §5.1), the admission test (§4.3), structured values and short circuit (W12 items 17, 18), the three languages (W5), the Reffect adapter (W6). Added: the calculus as tested sentences and a derivation catalog (B6), one binding model (row 41, open), sharing by node identity decided from a probe (row 42), sharing on the wire (row 43, open). Declined: a transition as a derived contract, a `Let` or named-call node. |
| #681 | RFC: AURA-inspired MetaKit execution | open | partly | K29, W12 items 3, 7, 13, 20, rows 46–49, W4 (journal hash), W7 step 1, W10 soundness, §7, §10 | Filed after the audit (2026-11-29), no comments. Asks that work be proved unnecessary before a program runs: specialise at build, share, maintain incrementally, and only then consider a graph-reduction target. Already held: sharing by node identity (row 42), delta maintenance, footprints and impact (W12 items 1–3), lowering with an equivalence harness (item 13), the reachable slice (item 14), merge under an invariant (item 15), evidence-gated rewrites (row 21), content-keyed prepared output (§5.1, W4 C6), e-graphs held until after W10 (item 19). Added: K29 (a declared claim decides `Transition.commutes`, `idempotent`, the checker's bounds and a `reduce`'s reordering with no evidence; probed) and row 46; specialising under Schema facts with a receipt (item 20, row 47; probed: `judge` is `Unknown` where the checker is `True`); an element-free part of a fold read once (item 7; probed: 1,000 calls for 1,000 rows); example D as a case of item 3. Stage 2's: demand roots, the scheduler, parallel plans. Declined: authored rewrite rules (row 48), an interaction-net target (row 49, from AURA's source), a public usage analysis, linear resource checks. |
| #682 | Transition.commutes, idempotent, the checker and reduce trust declared claims | open | covered | K29, §9.3 row 46 | Found by the #681 review; fix decided in row 46. |
| #579 | Content-addressed definitions | open | partly | §5.1, W4 C1–C7, K16–K18, T16, §10 | WP3, WP4's `diff` and WP5 covered. WP1, WP2 and the rest of WP4 (shared facts, Block composition, graph queries) are excluded by §10 on purpose; they belong to stage 2. |
| #601 | A standard library for expressions | open | partly | §3.1, §3.2, §4.3, the operator tables | Integer, decimal, money, dates, ordered enums, text, numbers, conditionals, aggregates all exist in `packages/metakit/src`. `today`/`now` does not, and the plan did not say whether it should: §9.3 row 25. Time of day was deferred by the issue. |
| #673 | MetaKit: the plan, the direction, and W0 | open | not covered | now §10 | The plan's own tracking issue was cited nowhere. §10 row added: closes when W0's done-when holds and the rename is in. |
| #644 | Spike: rebase Plus on Effect UI via a MetaKit adapter | open | covered | §9.2 (successor is its own runtime), §9.3 row 14, §10 | The plan says to close it or narrow it; the maintainer's to post. |
| #612 | RFC: Foldkit successor | open | partly | §5.1, §5.2, W7, W5 step 5, rows 12–16, 18, §10 | Stage 2 RFC. Its stage-1 asks: phases (§5.2), `replace` write (§5.2), content identity (§5.1) covered. Not held, now W12: footprints (item 2), semantic impact and net-zero fusion (3), a transition algebra with overlap rejection at construction (4), typestate on `Transition` (5), lawful focus (6), traces (10), incremental maintenance with laws (1; also `docs/direction.md`'s fourth need). Runtime asks are stage 2. |
| #635 | Spike: TEA lowering, named derivations, specialization | open | partly | W7 step 2, §10, `#614` landed | Stage 2 spike; its MetaKit part is incremental maintenance with laws, W12 item 1 (it gave the law `maintain(D(M), delta) = D(apply(M, delta))`). |

## Out of scope for MetaKit

| Issue | Title | State | Verdict | Why |
|---|---|---|---|---|
| #600 | Domain modelling rough edges and solver pass | open | out of scope | Mostly `foldkit-entity` and Remote (`Laws`, `Walk`, `Scenario`); predates MetaKit. Its prover items landed (`prove/*`, hashes it names all exist). The plan's §11 reads it as referenced. |
| #607 | Path-tracked VDOM-less resumability | open | out of scope | Stage 2; W7 step 1 reads it whole. |
| #636 | Context-polymorphic projections, speculation | open | out of scope | Stage 2; lawful focus is a MetaKit question (W12 item 6), speculation is runtime. |
| #637 | Capability-defined view vocabularies | open | out of scope | Stage 2 and 3; its MetaKit part is no global registry (rule 9, P12). |
| #643 | Benchmark the successor against Effect UI | open | out of scope | Stage 2 benchmark; W7 step 3. Its Story/Scene test DSL and data-fetching benchmark are not in W7 step 3: noted for that step's design note. |
| #580 | Remote incremental view maintenance | open | out of scope | Remote. W12 item 1 is the MetaKit half. |
| #581 | Application-wide semantic propagation | open | out of scope | Cross-package, stage 2; its MetaKit link is #579. `docs/direction.md` says it was not read. |
| #606 | Declarative dependent queries (Surface/Remote) | open | out of scope | No MetaKit ask. |
| #679 | Render-independent resource demand graphs | open | out of scope | Stage 2; asks MetaKit only to reuse Expr, Path and Fn. Filed after the plan. |
| #480 | Solid 2.0 async guarantees DSL | open | out of scope | Remote and Surface; its own last comment says it can close when #610 merges, which the plan records as done. The coordinator can close it. |
| #634 | mixins capabilities | open | out of scope | mixins. |
| #376 | Fine-grained renderer on Solid 2.0 | open | out of scope | Parked; tracks upstream issues. |
| #148 | Platform-independent view layer | open | out of scope | Parked; redirected to #637. |
| #149 | GPUI as first native renderer | open | out of scope | Parked; reopens with a Reffect native proof (W6 step 2). |
| #477 | Trace declared writes through query impact | closed | out of scope | Remote; backed by `remote/src/impact.ts`. |
| #478 | Pipeable Expr/Predicate algebra | closed | out of scope | `foldkit-entity`, pre-MetaKit; narrowed and merged in #503. |
| #479 | Type-level semantic contracts for Expr, Fn | closed | out of scope | `foldkit-entity`, narrowed to phase 1; merged. |
| #482 | Temporal laws for Remote/Effect machines | closed | out of scope | Remote; `remote/test/temporal.test.ts`. |
| #570 | Guard row rule reading another row | closed | out of scope | Guard; `reachingRules` in `guard/src`. |
| #611 | `may` answers over the full row | closed | out of scope | Guard, found in MetaKit's review; `guard/src/may.ts`. |

## Defect issues from the ledger (filed 2026-11-28)

"Done, open" means the plan's §8 status table names a commit for the fix and that commit exists; no comment on the issue says so yet.

| Issue | Ledger | Title | State | Verdict | Plan reference |
|---|---|---|---|---|---|
| #650 | K1 | judge and residualize answer true where evaluation refuses NUL in a list | open | done, open | W1, `dc269bb6e` |
| #651 | K2 | Transition.can ignores rewritePolicy | open | done, open | W1, `9a1a23b98` |
| #652 | K3 | a write under a null parent invents a partial struct | open | done, open | W1, `ed7ae2f2f` |
| #653 | K4 | Refused carries one string for five failures | open | done, open | W1, row 20, `b9ff762a4` |
| #654 | K5 | semantics.md says coalesce propagates refusals | open | done, open | W1, `a00e0ab72` |
| #655 | K6 | semantics.md overstates NUL and NaN refusals | open | done, open | W1, row 19, `84c3326c9` |
| #656 | K7 | encodeExpr and decodeExpr accept different sets | open | done, open | W1, `9344cb2e4` (K26 sibling added) |
| #657 | K8 | two definitions share a fingerprint ($r0) | open | done, open | W1, `9344cb2e4` |
| #658 | K16 | fingerprint does not cover the Schema | open | covered | §5.1, W4 C2 |
| #659 | K17 | derived body not in callers' fingerprint | open | covered | §5.1, W4 C3 |
| #660 | K18 | second private fingerprint in tooling.ts | open | covered | W4 C1 |
| #661 | T1 | expandDerived drops refusals | open | done, open | W2, row 22, `8609e4569` |
| #662 | T2 | symbolic Fn call drops every contract | open | done, open | W2, row 21, `8609e4569` |
| #663 | T4 | Machine.each without implementations | open | done, open | W2, row 23, `b0913249b` |
| #664 | T5 | derived runs inner ops from definition-time table | open | done, open | W2, `08a1207f5` |
| #665 | T6 | Language.implement ignores derived implementation | open | done, open | W2, `50f20042d`; row 3 changes it again |
| #666 | T7 | total claim checked by nothing | open | done, open | W2, `50f20042d` |
| #667 | T8 | rewrites fire on unchecked claims | open | done, open | W2, row 21, `8609e4569` |
| #668 | T9 | later allowlist widens an earlier one | open | done, open | W2, `08a1207f5` |
| #669 | T11 | compose and restrict drop lowerings | open | done, open | W2, `08a1207f5` |
| #670 | T12 | Inspect.fn misreports | open | done, open | W2, `50f20042d` |
| #671 | Low | Low entries (tracking) | open | partly | K9–K15 fixed (`a22d54725`); its three later comments added K25–K28, T18, T19 to the ledger (they were not there); T13 fixed; T14–T17 are W3, W4, W6 |
| #672 | K19 | checkInvariant refutes while ignoring a fold | open | done, open | W1, `5be76101b` |
| #674 | K20 | SQL returns unsafe integer of fractional arithmetic | open | done, open | W1, `3043ede5d` |
| #675 | K21 | a refused value becomes NULL in a SQL write | open | covered | W6 (not yet fixed) |
| #676 | K22 | prepared interpreter: -0 and BigInt Match | open | done, open | W2, `f9c5a5069` |
| #677 | K23 | judge counts a partial Record as whole | open | done, open | W2, `f9c5a5069` |
| #678 | K24 | SQL answers where evaluation refuses | open | done, open | W2, row 24/24a, `7b3960fca` |

## Closed MetaKit issues

| Issue | Title | Verdict | Evidence |
|---|---|---|---|
| #613 | derive a typed intent reference from a transition | done | `0eff81120`; `Machine.intent` in `can.ts` |
| #614 | expose observed write deltas | done | `5a1a26965` |
| #615 | wildcard lookup in the dependency trie | done | closing comment names a commit; exists |
| #616 | path minimization discards a wildcard | done | same |
| #617 | bound parameters vs readiness to render SQL | done | same |
| #618 | SQLite binds aggregate parameters out of order | done | same |
| #619 | one opaque computation per step after lifting | done | same |
| #620 | reserve `_tag` in Transition.emit | done | same |
| #621 | code-point ordering on SQLite collation | done | same |
| #622 | widen PostgreSQL integers before negation | done | same |
| #623 | updateDelta rounding | done | same |
| #624 | symbolic deltas zero for a missing contribution | done | same |
| #625 | SQL sum range explicit | done | same |
| #626 | verify a composed Todo commit | done | `c7fa7f3b9`; stage-2 follow-up in its last comment is not MetaKit |
| #627 | solver through a scoped Layer | done | `a57d7a92b`, `69997cdb5` |
| #628 | reject writes to input and supplied paths | done | closing comment names a commit; exists |
| #629 | typed event-sourced Machines | done | `56672c30c`, `bfd905329` (successor runtime) |
| #630 | path get/set for Option accessors | done | closing comment commit exists |
| #631 | graph declaration order without scanning | done | same |
| #632 | retain counterexample across walks | done | same |
| #633 | temporal pair obligations | done | same |
| #638 | nested list folds | done | evaluation, `reads`, `residualize`, `Fn` and artifact; SQL, checker and prover refuse by name (acceptance allows it), recorded 2026-11-28 with `01009ed5b`; found #672 |
| #639 | carry title and description annotations | done | resolved in #610; docs say annotate before `Expr.refine` |
| #640 | export an Expr across modules (TS2883) | done | `5a4ec42f4`; `examples/metakit/test/exportExprRules.ts` |
| #641 | refinement under optional or NullOr dropped | done | `5a4ec42f4`, lifted; a member of a wider union is still not read (stated in the comment) |
| #642 | generic Schema helper needs Top and ConstraintDecoder | done | `5a4ec42f4`, `SchemaOf`, `generic-schema-helpers.md` |

## Issues that matched only on words

Foldkit Plus issues that mention "derived", "language" or "successor" without being about MetaKit: #42, #44, #57, #59, #60, #69, #136, #138, #182, #183, #188, #200, #205, #209, #215, #216, #226, #229, #231, #232, #233, #242, #251, #256, #265, #267, #303, #337, #345, #368, #372, #377, #388, #400, #416, #421, #431, #444, #558, #574. All out of scope; `#251` (typed references over strings) is the origin of rule 22 and is already cited. They are not counted above.

## What this audit did not check

Closed-issue fixes were confirmed by commit existence and, for a few, by reading the named file, not by running tests. "Covered" means a plan row, step or decision names the ask; it does not mean the step is built. The 23 "done, open" fixes rest on the plan's own status tables.
