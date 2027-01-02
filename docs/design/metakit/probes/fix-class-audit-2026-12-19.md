# Fix-class audit, 2026-12-18 to 2026-12-19

A review of every `fix` commit on `ui-polish` since 2026-12-18 00:00, measured against `AGENTS.md` "Fixing a finding" ("Remove the class, not the instance"), the MetaKit plan's rules 24, 32, 42, 43 and 47, and rows 292 and 293. Review only: no code was changed.

Source list: `git log --since=2026-12-18 --format='%h %s' | grep -E '^[0-9a-f]+ fix'`, 61 commits. Each was read with `git show --stat`; the issues it cites were read with `gh issue view <n> --comments` (all of #850, #852, #853, #855 to #859, #861, #863 to #867, #869, #871, #873 to #877 and #881 are still open; only #855 and #865 have comments).

## How to read this

- **Removal kind**: **C** construction (a type makes the bad state unrepresentable); **K** one shared answer (a kernel, table or pipeline every reader reads); **G** a guard over the whole class (generated test, census, seam-map cell); **I** the instance only; **S** a slip or process fault (no class claim needed, or the class is the process).
- **Verdict**: *complete* (my searches found no sibling), *partial* (a kernel or guard landed but a sibling it covers remains), *instance* (one site fixed, the class left).
- "Candidate" marks a sibling found by search whose fault I did not reproduce with a probe; each needs one before it is fixed (rule 42).

**Tally:** 14 class-complete, 17 partial, 20 instance-only, 10 slips. Many instance-only commits are links in a chain that completed or nearly completed a class over several commits (the #853 M4 chain, SS-T1, #869); the follow-ups below are per class.

## The searches

All run from `packages/metakit/src`.

1. Path nodes built without forms: `grep -rn "Node\.Path(\|\bPath({" --include=*.ts .` (112 sites), then the Schema-carrying ones `| grep "ast: Option.some\|ast: path.ast\|ast: list.ast\|, ast }\|ast,$" | grep -v forms` (19), then each multi-line constructor read for a `forms` field.
2. Option recognisers: `grep -rn "_tag === 'Some'\|_tag === 'None'\|'_id' in\|_id === 'Option'\|Option\.isOption(" --include=*.ts . | grep -v "loweredOption.ts\|effectOptions.ts"` (37 files); compared with what `test/absence-boundary.test.ts` counts (`asks = ['Option.isOption', 'SchemaAST.isOptional']`).
3. Equality outside the kernel: `grep -rn "Equal\.equals(" --include=*.ts . | grep -v nodeText.ts`; a ratchet in tests: `grep -rln "Equal\.equals" test/*.test.ts | xargs grep -l readFileSync` (only `expr-traits.test.ts`, which is not a census).
4. Recursive value walkers with no cycle guard: every `const f = (value: unknown…)` whose next 30 lines call `f(` again and name no `seen|inside|WeakSet|depth|stack|visited`.
5. Schema identity: `grep -rnE "[aA]st(\.value)? === [a-zA-Z.]*[aA]st\b|\.ast === |ast !== [a-zA-Z.]*[aA]st\b"`.
6. Env intersections: `grep -rn "UnionToIntersection<\|unknown extends [A-Z][a-zA-Z]* ?" --include=*.ts . | grep -v ops/core.ts`.
7. Reader versions: `grep -rnE "version: ['\"]?[0-9]|VERSION = |Version = ['\"]|@[0-9]+'"`, then `git log -- src/evaluationVersion.ts`.
8. Owners across readers: `grep -rn "owner\|carried\|eachRow\|keptRow" abstract/*.ts prove/transition.ts` (no hits) and `grep -rln "keptRow\|keeps.owners\|withStateSchema"`.
9. Reflexivity by place key: `grep -n "Node.key(.*) === Node.key" abstract/*.ts prove/*.ts`.
10. SQL text outside the exact funnel: `grep -rn "LIKE\|GLOB\|instr(\|strpos\|ORDER BY…" sql*.ts`, `grep -rn "json_each\|json_extract"`.
11. Depth limits outside SQL: `grep -rln "MAX_TERM_DEPTH\|termDepth\|tooDeep"` (only `sqlDepth.ts`, `sqlPipeline.ts`, `drizzle.ts`).
12. Rules gate: `grep -n '"rules"' package.json` (none); no `.husky` hook.

## The table

| Commit | Issue | Class | Instances found / missed | Kind | Stronger option | Remains |
| --- | --- | --- | --- | --- | --- | --- |
| e0ee3100c | item 69 ph0 | Census raised to pass CI (rule 43) | Both raises of dcbfa51f1, a4376b871 read site by site | G | Rules gate before commit (item 77) | 8a1c63132 put one copy back as listed debt |
| e4dfce58e | #850 | Option recognised many ways (rule 32) | Five compiled recognisers onto `loweredOption`. Missed: `journalRedactNormalize.ts:118` `isPlainSome` (accepts extra own keys; `plainOption` requires exactly two) | K, partial | Census counting raw `_tag === 'Some'` spellings; held-forms table (item 75 b) | ~40 host `Option.isOption` reads listed as debt |
| 1551d8997 | #853 L1 | Screen reads the Option object, not what it holds | One operator screen | I | One numeric/NUL screen at the read (`heldOf`) every operator takes | 979e0f3bb found more |
| 8a1c63132 | item 69 ph0 | Repair crossed base-boundary | Two imports | S | Gate (item 77) | `operationDerived.isAdmittedValue` keeps its own walk |
| 3a71790bd | #857 | True under unsatisfiable facts unmarked | One funnel `underFacts`; checker routed | K, complete | — | — |
| cec9f8f15 | #858 | Kept answers keyed by a version that does not move with code | Prover version held to a hash of `prove/`, `abstract/`. Missed: `evaluationVersion.ts:7` `EVALUATION_VERSION = 1`, unchanged since feae79991 (2026-12-14) though 137228bd3, 1e0399f07, b2fa35c1c, e481298b8 each change answers; it keys `proofKey.ts:9` and `artifactTarget.ts:145,156`. Pass versions in `compileJsPipeline.ts:38,48,73,98,122` and `'metakit/lowered@1'` (`:186`) set by hand | G, partial | Version computed from the code hash, not set by hand | Evaluation and lowering keys stale now |
| d14f45449 | #853 M2 | Type admits an Effect Option the compiled step refuses | `copyGuide` by host prototypes | K, complete within Compile | — | Printed module refuses (typed `unknown`, documented) |
| 979e0f3bb | #853 L1 | Same as 1551d8997 | `loweredStructured` screens | I | As 1551d8997 | — |
| 5e547fd2d | #855, #856 | Column compares otherwise than evaluation | `sqlExact` funnel; shapes table. Candidate: `sqlKeyed.ts:199` `orderBy: ORDER BY ${names}` uncollated on a Postgres text key | K+G, partial | SQL dialects as seam-map columns with item 74 | Candidate above |
| 7a7ce5d94 | #859 | Fact taken only when two Schemas are one object | `nodeListAst`, `elementAst`, `byKey`, `Rec` joins | K, complete for joins | — | Identity refusals in migrations (row "types vs runtime") |
| e899df694 | — | Commit that did not typecheck | — | S | Gate | — |
| 1e994281b | #855 | Regression of 5e547fd2d (index lost) | — | I | — | — |
| 137228bd3 | #853 M4 | Caller's value read more than once (rule 35) | `readOnce` for eval, residualize, Compile.expr | K, partial | — | Needed 1274ea778, 3ef298962, 3f691e825, e481298b8 |
| 59be85765 | #859 | Join in a leaf | — | K, complete | — | — |
| 49b91a4f7 | #863 | CHECK admits what `Schema.is` refuses (rule 40) | One stored-form walk | K, complete | — | — |
| b95ff8889 | #864 | Text canonical on one path only | `Arr.at` on SQLite. Candidate: `sqlHas.ts:55` compares a `json_each` element with a bound needle | I | Text canonicalisation as one SQL function every element read uses | CHECK compares decoded (stated) |
| 8cd709191 | #790 etc. | A write of null stored per reader | `absentWriteOf` for Path.set, Arr.with, Rec.pick/with/merge | K, partial | Absence descriptor on every write (item 75 a) | `rec.make` (#792), loaded step (row 290) |
| 940bd9cb8 | #855 | Postgres column type compares otherwise | Drizzle uuid/enum, join collation | K, partial | — | `Sql.*` uuid/enum: a sentence in `targets.md`, not a refusal |
| bf50c2a19 | — | Intrinsic called on a step's data | Guard `check-builtins.test.ts` existed | S | Gate | — |
| 14b181158 | #865 | Data-dependent limit met as a crash | SQL pipeline entry, both renderers. Missed: no depth limit in evaluation, residualize, Abstract, Z3 lowering, compile (search 11) | K, partial | One depth bound checked where a term is built | Candidate in non-SQL readers |
| 92aa5f77e | — | Base-boundary, export census | — | S | Gate | — |
| 136e5119a | — | Another session's hunk committed | — | S | Gate in temp-index recipe (row 293 F) | — |
| 1274ea778 | #853 M4 | Follow-up: identity contract | — | I | — | — |
| 3ef298962 | #853 M4 | Follow-up: lazy root | — | I | — | — |
| 3f691e825 | #853 M4 | Follow-up: lazy list | Introduced #867 | I | — | — |
| d966fae30 | — | Escaped newline staged as a break | — | S | — | — |
| b2fa35c1c | #851, #789, #788 | Equality answered twice | `nodeText.same` and its lowered mirror, held by `equality-kernel.test.ts`. Missed: `ops/sameAnswer.ts:8` (the harness: `conformance.ts`, `conformanceLowerings.ts`, `mutantEquivalence.ts`, `lawEquations.ts`, `propertyChecks.ts`, `foldChecks.ts`), `ops/traits.ts:24` (Key equivalence via `key.ts:55`), `keptDelta.ts:154`, `keptGroup.ts:29`, `keptOperators.ts:50`, `keptSort.ts:26`, `pairsOutcome.ts:39` | K+G, partial | Rule 32 ratchet on equality in `src` (none found, search 3) | Listed sites |
| 1c3054751 | #803, #804 | `withEach` copied | All three copies onto `nodeTree.withEach` | K, complete | — | — |
| 04eef7359 | #866 | SS-T1 env deferral; SS-M1; SS-R1 | Expr.match family | I (T1), K (M1) | — | Rest of T1 in next commits |
| 1649aea97 | #805 | Compiled find returned the stored element | — | I | Item 76 | — |
| 51e83bb8b | SS-T1 | Env intersected by a conditional | Fn, emit, pruneStatic, Kit; policyMake, kitTypes routed. Missed: private `UnionToIntersection` in `compileStep.ts:44` (used `:62`), `machineRun.ts:24` (`:44`), `machineMakeStateShapeTypes.ts:169` (`:294`), `unionDiscriminant.ts:22` | K, partial | A type-census shape for it | Listed copies |
| 1aedcf633 | SS-T1 | EnvOfAll fold | — | K, complete | — | — |
| 5b3de98f6 | #794 | Residual drops the Schema a call reads off its operand node | Residualize only; judge missed (669f95d0a), reach narrow (4575ada0c) | I | Node carries its type (item 69 ph 6) | — |
| 9a384cc66 | — | Test expectation after b2fa35c1c | — | S | — | — |
| dc6a6357e | — | Test held a copy of a version | — | I | — | Other literals in tests (`lowering-store-core.test.ts:207,233,253`) |
| 1e0399f07 | #852, #793 | A read's form decided by runtime shape | Path carries `forms`; `heldRead` | K, partial | `forms` required (item 75 a); `formAt` drops its `'storage'` default (`heldRead.ts`, `forms?.[at] ?? 'storage'`) | See the forms class below |
| 928be788d | — | Base-boundary | — | S | Gate | — |
| e481298b8 | #867 | Walk not cycle- or accessor-safe | Both equality screens. Candidates: `nodeKey.ts:52` `litKey`, `keyRow.ts:54` `keyText` (also reads `record[key]` directly), `loweredObservedTable.ts:199` `canonicalKey`, `writeHoldRun.ts:112` `plainHeld`, `artifactResult.ts:38` `valueFits` | K, partial | "Holds itself" and "accessor" shapes drawn through every reader (rule 24 table, item 74) | Candidates |
| 72faaf23c | #852 | Rewriter drops forms | prefix, lift; "left to item 69 phase 6's census" (no such census exists) | I | Construction | ~20 rewriters |
| 510e7cac1 | #852 | Forms joined wrongly | `formsJoined` for compose, prefix, rulesOf, Expr.lift | K, partial | — | As above |
| 669f95d0a | 5b3de98f6 | Judge twin of residualize | `keptOperand` copies `keepReadOperand` (`ops/judge.ts:111`, `ops/residualize.ts:79`), and the two predicates differ (the judge adds `judged.some(isLeftover)`) | I | One predicate; item 76 | — |
| cb718e2cc | rule 37 | Goal read rebuilt without forms | `rerooted` for checkGoal, Prove goals, patch search. Missed: `abstract/afterWrites.ts:99`, `abstract/stepCheck.ts:281` | K, partial | Construction | Listed |
| 0c0c4cb49 | #869 H1 | Partial fold with its own loops | Onto `folds.ts` | K, complete | — | — |
| 0c14b5eb0 | #869 H2 | `isWhole` not cycle-safe | One walker | I | As e481298b8 | — |
| 9e34871bc | #869 H3, L1 | Fold source read without forms or the walk | partialRows, machineEachFold | I | Construction | — |
| 91b4c543b | #869 H4 | Same term by place key, not forms | `readsAlike` for residualize, judge. Candidates: `abstract/opsDecide.ts:43,161`, `abstract/opsRows.ts:52`, `abstract/lists.ts:52`, `prove/text.ts:213` fold reflexivity by `Node.key` | K, partial | Key carries forms where reflexivity is concluded | Candidates |
| dbab737be | #861, #862, #793 | Answer domain stated per prover | `domainOf` | K, complete | — | — |
| bcd4b5dba | #873 | Machine Schema not held at the step | One binding for six entries. Missed: SQL door (6ce72cb85); candidates: `abstract/` and `prove/transition.ts` read no `carried` (search 8) | K, partial | Checked-state type (item 75 a) | Candidates; loaded step (row 290) |
| 79d554496 | #874 | Any-overload admits bad chains | Tuple-typed chain | C | — | Runtime refuses by AST identity (`migrationMake.ts:430,463,466`, `migrationMachine.ts:295,298`), candidate |
| 4575ada0c | #869 H5 | Same as 5b3de98f6 | Reach widened | I | Item 69 ph 6 | — |
| cf1f67acb | — | Checker keyed literals its own way | Onto `textIdentity`, held to `same` | K+G, complete | — | — |
| b6fdbc863 | #875 | Decoded forms unchecked | Decoder, bundle, `matchTags`. Missed: `historyReplay.ts:246-254` `snapshotNode` rebuilds a Path without `forms`; `interpreterLoad.ts:77` builds every loaded Path with no forms and no Schema | G, partial | Forms derived on decode, never carried (C) | Listed |
| 03c011a9a | #871 | Door types narrower than builders | Five SQL doors, keyed, migration; type census exists | K, complete (interim) | Item 69 step 4 `X extends Top` | — |
| 5a1460a84 | #876 | Each child's Schema not held at its row | Interim per-row check | I | Keyed-row owner place (item 69 step 4) | Interim |
| 46d31ea9d | — | Base-boundary | — | S | Gate | — |
| 00c7e7ee9 | — | HEAD did not compile | — | S | Gate | — |
| 2317994d3 | — | Type error only CI saw | Two callers | I | Cause is #877 | — |
| b551394d1 | #877 | Fast typecheck blind to dependents | Script fixed; no test or probe committed | K, partial | A test that a source-only type change is seen downstream | Untested |
| 6ce72cb85 | #873 | SQL door ignored the carried owner | — | I | Seam map | — |
| f2856dde6 | — | No-op rewrite returns a new term | `Call`, `If`. Missed: `nodePaths.ts:78` `Match` and `:85` `Rows` arms rebuild unconditionally | I | One rule for every arm | Listed |
| c67b47008 | #881 | Inherited option silently ignored | `invariants` on generate, reach; diagnose reads it | C+runtime refusal, complete for `invariants` | A guard over every inherited option of `ExploreOptions` | Other inherited fields unaudited |

## Follow-ups by class, ranked by how likely the class recurs

### 1. Work reaching `main` that breaks a guard or does not compile (11 commits)

Commits: e899df694, 136e5119a, 00c7e7ee9, 92aa5f77e, 928be788d, 46d31ea9d, bf50c2a19, d966fae30, 8a1c63132, 2317994d3, b551394d1. Every one was a check that existed (base-boundary, `check-builtins`, file size, census, `tsc`) and was not run before the commit. It recurs daily.

Work: build `pnpm rules` (no `rules` script exists in `package.json`) with the pre-commit hook, the gate inside the temporary-index recipe before `commit-tree`, and the CI job (row 293 E, F). Add the missing proof for b551394d1: a test or probe that a source-only type change in `packages/metakit` is seen by `typecheck:fast packages/entity`. **Owner: W12 item 77.**

### 2. A path's read forms lost when a path is rebuilt (rule 37; 8 commits)

Commits: 1e0399f07, 72faaf23c, 510e7cac1, cb718e2cc, 9e34871bc, b6fdbc863, 91b4c543b, f2856dde6. Each fixed the rewriters its finding touched; 72faaf23c deferred the rest to "item 69 phase 6's census", which does not exist (phase 6 is the node-carries-its-type design).

Why it recurs: `PathNode.forms` is optional (`nodeTree.ts:72`) and `formAt` reads a missing form as `'storage'`, so every new `Node.Path({...})` that omits it compiles and reads by runtime shape. Sites that rebuild a Schema-carrying path without `forms` (search 1): `machineEachRewrite.ts:51,59`, `policyMake.ts:190,274`, `relationScope.ts:82`, `sqlStatements.ts:1472`, `sqlKeyed.ts:398`, `keyedRegion.ts:427,499`, `prove/patchRows.ts:32,38,168`, `changeRows.ts:218`, `transitionLift.ts:212`, `fnSubstitute.ts:76`, `migrationAst.ts:274`, `relation.ts:344`, `footprintWrites.ts:140`, `abstract/afterWrites.ts:99`, `abstract/stepCheck.ts:281`; spreads that lengthen `segments` but keep the old `forms` (so the last position falls back to storage): `keyedTerms.ts:39`, `transitionWay.ts:75`, `keyedRegion.ts:427`. Decoders: `historyReplay.ts:246-254` (`snapshotNode`) and `interpreterLoad.ts:77`. Reflexivity by `Node.key`, which ignores forms: `abstract/opsDecide.ts:43,161`, `abstract/opsRows.ts:52`, `abstract/lists.ts:52`, `prove/text.ts:213`.

Work: make `forms` required and derivable only from a Schema or a decode-and-check (row 293 A, third bullet). Give one constructor for each way to derive a path (append segments, prefix, reroot, rebind) and remove the storage default. Until then, add a ratchet that lists every `Node.Path({` site without `forms` and fails when the list grows. Probe the decoder and reflexivity candidates first (rule 42). **Owner: W12 item 75 (a), with item 69 phase 6. The ratchet is the "read forms" row of item 73.**

### 3. Partial readers (residualize, the lean judge, the compiled reader) drift from evaluation (8 commits)

Commits: 5b3de98f6, 669f95d0a, 4575ada0c, 0c0c4cb49, 0c14b5eb0, 9e34871bc, 91b4c543b, 1649aea97. Each fix was found by a differential test or review after the other reader had moved. `keepReadOperand` (`ops/residualize.ts:79`) and `keptOperand` (`ops/judge.ts:111`) state one rule twice and already differ (`judged.some(isLeftover)`).

Work, now: merge the two predicates into one exported from `ops/eval.ts` beside `readsArgNodes`, and run item 74's small-input agreement over residualize, the judge and `Compile.expr` against evaluation. Later: item 76's one pipeline, which leaves the judge and residualize nothing to copy. **Owner: W12 items 74 and 76.**

### 4. Kept answers keyed by a version set by hand (2 commits; silent when it recurs)

Commits: cec9f8f15, dc6a6357e. `EVALUATION_VERSION` (`evaluationVersion.ts:7`) is still 1, last touched in feae79991 on 2026-12-14. Since then, four commits state in their messages that evaluation's answers change: 137228bd3, 1e0399f07, b2fa35c1c and e481298b8. It keys stored proofs (`proofKey.ts:9`) and `Target.identity` (`artifactTarget.ts:145,156`), so a store can still serve outcomes from the old evaluator. That is #858's fault, for evaluation. The lowered contract `metakit/lowered@1` and the pass versions in `compileJsPipeline.ts` are also set by hand, through #850, #853 and #876.

Work: bump `EVALUATION_VERSION` now. Extend `prover-version.test.ts`'s code hash to the evaluator's modules (`ops/`, `node*.ts`, `readOnce.ts`, `copyWalk.ts`, `heldRead.ts`, `absence*.ts`) and the lowered runtime (`lowered*.ts`). Better still, derive each version from that hash so no one has to remember to bump it. **Owner: W12 item 77 (a gate check), with a row of item 73 for "kept answers".**

### 5. An Effect Option recognised or opened outside the kernel (7 commits)

Commits: e4dfce58e, 1551d8997, 979e0f3bb, d14f45449, e0ee3100c, 8a1c63132, 1e0399f07. The absence census counts `Option.isOption` but not a raw `_tag === 'Some'` test. `journalRedactNormalize.ts:118` (`isPlainSome`) accepts a plain Some with extra own keys, which `loweredOption.plainOption` refuses. The screens for non-finite numbers and NUL were moved one operator at a time (1551d8997, 979e0f3bb).

Work: add the raw `_tag` spellings to `absence-boundary.test.ts`'s asks. Move `isPlainSome` onto `plainOption`, or record why the journal reads a different form. Put the non-finite/NUL screen at the read (`heldOf`) so no operator screens on its own. Build the held-forms table of item 67 phase 3 as data (row 293 B). **Owner: W12 item 75 (b), and the "absence and held forms" row of item 73.**

### 6. Equality answered outside the kernel (3 commits)

Commits: b2fa35c1c, cf1f67acb, 9a384cc66. `ops/sameAnswer.ts:8` is the equality the conformance and law harnesses use to decide whether a reader agrees with the reference. It is `Object.is || (0,0) || Equal.equals`, not `nodeText.same`, so the harness that holds readers to the kernel uses a different meaning of equal. `ops/traits.ts:24` is Key's equivalence. The four `kept*` modules each define `sameRow`/`sameValue`. Search 3 found no rule-32 ratchet for equality in `test/`, although row 292 counts equality among the concepts that have one.

Work: add the ratchet (every `Equal.equals(` and value `Object.is(` in `src`, each with the question it answers). Move `sameAnswer` and `traits.sameValue` onto the kernel. Write a decision row for the `kept*` comparisons, which are stored-identity questions rather than logical equality, so they are named as a second question. **Owner: the equality row of W12 item 73; rule 32.**

### 7. A step's stages or owner Schema not held by every door (5 commits)

Commits: bcd4b5dba, 5a1460a84, 6ce72cb85, 8cd709191, d14f45449. The SQL door missed the carried owner until 6ce72cb85. Search 8 found no reading of `carried` in `abstract/` or `prove/transition.ts` (`Prove.implements` declines carried owners; `prove/witness.ts:298` drops them on purpose). Candidate: `Prove.transition` and the checker may answer True for a machine arm whose write the carried machine Schema refuses. The loaded step (`interpreterLoad.ts`) carries no owners (row 290).

Work: probe `Prove.transition` and `Abstract.checkTransition` on #873's arm. Then add a "step stages and owners" row to the seam map with a cell for each door. Build the checked-state type (row 293 A, first bullet), and replace the interim per-row check of 5a1460a84 with a keyed-row owner place. **Owner: W12 item 75 (a), item 73, rows 290 and 291, and item 69 step 4.**

### 8. Value walkers that are not safe on a cycle or an accessor (3 commits plus the #853 chain)

Commits: e481298b8, 0c14b5eb0, and the chain 137228bd3, 1274ea778, 3ef298962, 3f691e825. Search 4 found recursive walkers with no cycle guard: `nodeKey.ts:52` (`litKey`), `keyRow.ts:54` (`keyText`, which also reads `record[key]` directly and so runs a getter), `loweredObservedTable.ts:199` (`canonicalKey`), `writeHoldRun.ts:112` (`plainHeld`) and `artifactResult.ts:38` (`valueFits`). Whether an unscreened value can reach each of them is not shown.

Work: draw "holds itself" and "accessor" values through every reader that takes caller data, from rule 24's shared table, and through item 74's small-input scope. Fix each walker the probe reaches, or route it through `copyWalk`. **Owner: W12 item 74 and the rule 24 table.**

### 9. A type that accepts what the runtime refuses or ignores (5 commits)

Commits: 03c011a9a, 79d554496, c67b47008, d14f45449, 2317994d3. Candidate: `Migration.chain` and `Migration.machine` refuse by Schema object identity (`migrationMake.ts:430,463,466`, `migrationMachine.ts:295,298`). Two separately built but equal Schemas pass the types and are then refused at runtime, which is the identity fault 7a7ce5d94 removed from joins. #881 named the class "an option inherited by a sibling API that does not read it", but only `invariants` was checked.

Work: probe the migration identity check and decide it with the join's Schema comparison (`schemaJoin.ts`). Add a type-census shape for an inherited option that the receiving API does not read, and audit every `ExploreOptions` field against `generate` and `reach`. **Owner: W12 item 69 steps 4 and 5 (the type census, rule 39) and item 75 (a).**

### 10. Environment types that defer on a generic (4 commits)

Commits: 04eef7359, 51e83bb8b, 1aedcf633, 928be788d. Private copies of `UnionToIntersection` remain in `compileStep.ts:44`, `machineRun.ts:24`, `machineMakeStateShapeTypes.ts:169` and `unionDiscriminant.ts:22`. The two `NeededSupplied` intersections (`compileStep.ts:62`, `machineRun.ts:44`) fold over a generic union of transitions in the same way.

Work: route them onto the core helper and add the deferral shape (a generic input whose intersection stays unresolved) to `type-composition-census.test.ts`'s shapes. **Owner: item 69 (rule 39) through item 77's gate.**

### 11. SQL readers that answer otherwise than evaluation (7 commits)

Commits: 5e547fd2d, 1e994281b, 940bd9cb8, 49b91a4f7, b95ff8889, 14b181158, and SS-R1 of 04eef7359. Each named its class and added shapes to the shared table, which is good practice. Candidates still open:

- `sqlKeyed.ts:199`: the keyed table's published `orderBy` sorts Postgres text keys by the database collation.
- `sqlHas.ts:55`: a `json_each` element holding a lone surrogate is compared with a bound needle.
- `Sql.*` uuid and enum columns are outside the column contract only by a sentence in `targets.md`.
- The term-depth limit exists only in the SQL pipeline. Evaluation, residualize, the checker, the Z3 lowering and the compiler recurse with no bound (search 11).

Work: add SQLite, Postgres and Drizzle as columns of the seam map with item 74 cells. Make the term-depth bound one constant, checked where a term is built and read by every reader. **Owner: W12 items 73 and 74.**

### 12. A no-op rewrite that returns a new term (1 commit)

Commit: f2856dde6. In `nodePaths.ts`, the `Match` arm (`:78`) and the `Rows` arm (`:85`) of `rewriteReads` still rebuild their node unconditionally, so a refusal under a `Match` names a copy of the author's node rather than the node itself.

Work: return the node unchanged when no child changed, in every arm, and add one test per arm to `sql-refusal-node`. **Owner: the "refusal" row of W12 item 73.**

## What this says about the rules

- Rule 42's "name the class" was followed: most commits name one. Rule 36's sibling search was not: the forms class, the equality kernel and the version key each left siblings that a single `grep` finds.
- Three of the twelve classes have no guard at all: path forms, equality in `src`, and reader versions outside the prover. Two have a guard that cannot see the fault's spelling: the absence census misses raw `_tag` tests, and the type census has no deferral shape. Rule 32's ratchets exist for fewer concepts than row 292 says.
- No fix used construction except 79d554496 and c67b47008. The three biggest classes (path forms, held reads, step owners) are the ones row 293 A names for construction, so item 75 (a) is the piece that would have stopped most of the day's commits.
