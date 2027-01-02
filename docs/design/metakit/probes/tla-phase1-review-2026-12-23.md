# Phase 1 TLA+ binding review, 2026-12-23

**Keep Phase 1 out of W10's soundness criteria pending changes.** The evidence
cache comparison loses two version misses. The step comparison checks the
winning stage but cannot detect a wrong committed value. The journal groups
states with different enabled actions.

This fresh Codex review at `46fe2587e` covers the three
[item 81](../workstreams/W12/item-81.md) bindings against
[Bridge A](../../metakit-tla-verification-DESIGN.md#pillar-3--authoritative-acceptance-contract--anti-drift-bridges).
The reviewer worked on history and artifact codecs, and authored none of the
three models or bindings. The findings concern what the checks can detect.
They establish no new defect in a runtime operation.

## Reproducing the observations

From the repository root, use Node with `--import tsx --input-type=module`
and the exported `stateGraph` in
[`packages/metakit/test/tla/stateGraph.ts`](../../../../packages/metakit/test/tla/stateGraph.ts).
Call it once per model name below, without a config override. The helper uses
the checked-in configurations, seed 1 and one worker. Count `initial`,
distinct record values across both endpoints of `steps`, and all steps
including self-loops. Compare records by value, converting integer values to
numbers at these bounds and pairing each TLC function's domain and range by
index as in `pairsOf` in the journal test.

| Model | Initial states | Distinct states | Steps |
| --- | ---: | ---: | ---: |
| StepStages | 128 | 256 | 128 |
| EvidenceCache | 1 | 86 | 224 |
| JournalLifecycle | 1 | 4,100 | 24,434 |

These are local TLC observations. I read the TypeScript tests and mutation
specs. I did not rerun the TypeScript bindings, mutants, proofs or CI for
this review. All source references below are relative to `packages/metakit/`.

## High priority

### H1. EvidenceCache loses version misses

Filter `RunPending` steps for a source with `pendingSubjectKey = "xGe0"`,
`cacheXGe0 = "true"` and `pendingVersion != cacheXGe0Ver`. Two match.
Both requests use version 2, both cached proofs use version 1 and both
successors store version 2. The hit condition in `test/tla/EvidenceCache.tla`
lines 65–78 requires equal versions.

In `test/tla-conformance.test.ts` lines 321–330 and 347–398, `cacheStateOf`
drops the versions and the test infers reuse from the presence of a proof.
Both misses collapse into a case scored as reuse. The harness visits 12
projected states. It explicitly excludes 22 `VersionBump` and 30
`LiveRefutation` steps. The model enables `QueryUnrestricted` only after
cache poisoning (lines 88–93), so it contributes zero steps. The test
supplies its own expected answer for that query.

Keep the versions in the comparison and have the model report hit or miss.
Exercise a stale entry through the store and check its replacement. Enable
an ordinary unrestricted query in the model. Distinguish model-only actions
from public operations and account for their effects on subsequent calls.

### H2. StepStages compares only outcome tags

Group steps by `to.concreteOutcome`. The counts in stage order are 64
Input, 32 Supplied, 16 State, 8 Guard, 4 Evaluation, 2 Unwritable, 1 Invalid
and 1 Commit. All eight classes occur. The concrete and symbolic definitions
in `test/tla/StepStages.tla` lines 34–51 repeat the same decision tree.

In `test/tla-conformance.test.ts` lines 98–112 and 149–159, extraction ignores
the source and action, skips pending or non-string outcomes and treats every
non-true flag as false. The test compares the winning tag. On the commit
case the first write should change `parent.x` from 1 to 0. Leaving it at 1
would still give the tag `Commit`.

Check the exact set of source/action pairs and reject malformed observations.
Compare the committed state and refusal reason, occurrence and path. Include
missing versus explicitly supplied `undefined`, no-ops and emissions in the
bounded fixtures. Plant a wrong-write mutant that preserves the winning tag.

## Medium priority

### M1. Reading evidence does not establish reuse

`watchedStore` in `test/tla-conformance.test.ts` lines 251–274 records reuse
on any successful store lookup. A prover that read a proof and recomputed
the same verdict could pass. Observe the reuse decision or count executions
of the proof after lookup (`src/prove/evidence.ts` lines 159–172). Check
that a read followed by recomputation fails the comparison.

### M2. JournalLifecycle merges states with different actions

Group source records by `keyOf` in `test/tla-conformance-journal.test.ts`
lines 274–287, then count distinct `tampered` values in each group. Of
1,849 keys, 42 contain both values. One example has a single empty
checkpoint starting at 1, revision and floor 1, no held snapshot and a
remembered state. Only the untampered state enables `Hold` and the first
segment replacements (`test/tla/JournalLifecycle.tla` lines 179–185 and
215–233). The test unions the edges and replays the first world for each
key (lines 303–319). I found no conflicting projected targets for the same
key and action in this graph.

Keep `tampered` in the traversal key and compare enabled actions before
merging states. The test also maps fold, continuity and conflict errors and
negative answers to `no` (lines 151–185). Distinguish these results and
assert coverage by action and observation, beyond the action-name check
at line 289.

## Next check

Repair the bindings and pair each changed observation with a TypeScript
mutation. Repeat this review against the full bounded outcome sets before
admitting Phase 1 to W10. Item 81 also requires cold-cache checks on Windows
and Linux CI, all manifest obligations proved and all designated mutants
killed with no invalid mutants. This review does not assess Phase 2's
independent temporal oracle or the production import guards.
