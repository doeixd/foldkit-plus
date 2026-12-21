# MetaKit cross-family soundness audit

**W12 item 80(d) · Pairs, Change, Footprint and Kept**

**Verdict — Do not close item 80(d) for these families.** I found paths to an incorrect commutativity verdict, stale incremental results, incorrect evidence identity, and a corrupted maintenance decision through a publicly accessible cache.

The audit was read-only. The inspected workspace was at `492805b45`, with concurrent uncommitted changes, including changes to the reference evaluator, transition machinery and seam inventory. Citations refer to the working-tree source inspected during this audit.

## 1. Executive summary

| Family | Verdict | Principal concern |
|---|---|---|
| `Pairs.*` | **Unsound** | Recorded state admission is absent from the commutativity analysis and evidence identity. |
| `Change.*` | **Unsound at the public boundary** | The planner trusts mutable cached footprints and repeatedly reads caller-controlled inputs. |
| Footprint | **Unsound at the public boundary** | Public results expose mutable objects subsequently consumed as cached proof inputs. |
| `Kept.*` | **Unsound** | Structured-key reorder replay, record distinctness, fold refusal precedence and foreign-operation handling. |

### Findings register

| ID | Severity | Finding | Confidence |
|---|---|---|---|
| H1 | High | Recorded state checks omitted from pair decisions | Source-traced |
| H2 | High | Recorded admission omitted from pair evidence identity | Source-traced |
| H3 | High | Structured-key changes produce incorrectly ordered deltas | Executed isolated source probe |
| H4 | High | Mutable footprint caches can induce false `Keep` | Source-traced |
| H5 | High | Distinct record identity disagrees with stored equality | Executed isolated source probe |
| H6 | High | Incremental reduce omits foreign implementations for row expressions | Source-traced |
| M1 | Medium | `countDistinct` returns refusals in the wrong order | Source-traced |
| M2 | Medium | Reduce loses interleaved refusal precedence | Source-traced |
| M3 | Medium | Duplicate `Added` has incompatible meanings | Source-traced |
| M4 | Medium | Public planning and execution boundaries read mutable inputs repeatedly | Source-traced |
| M5 | Medium | Kept definition identity cannot identify execution environments | Source-traced, conditional on cache use |
| L1 | Low | Pair input targeting traverses different structures when reading and replacing | Source-traced |
| L2 | Low | Seam inventory misses semantic implementations | Source comparison |

**Evidence qualification.** Two findings have executable isolated-source reproductions. The remaining findings follow from the inspected control flow. I could not run the complete package against its installed Effect dependency because the filesystem denied access to that dependency. Consequently, this is a blocking review with reproducible findings, not a completed runtime conformance certification.

All source citations below are relative to `packages/metakit/src/`, unless stated otherwise.

---

## 2. High-severity findings

### H1. Pairs ignores recorded state admission when deciding commutativity

**Class:** Incomplete representation of transition obligations.

**Affected:** `Pairs.commutes`, `Pairs.pairs`, `Pairs.declare`, `Pairs.settle`.

#### Evidence

- `interpreterLoad.ts:220–254,390–405` constructs transitions with `stateSchema: Option.none()`, empty `carried` and executable recorded state checks.
- `transitionAssemble.ts:167–179` composes recorded and live written-state checks.
- `transitionPreserve.ts:48–81,98–131` preserves recorded checks during rebinding and lifting.
- `transitionStep.ts:215–220,269–280` actually executes state admission and written-state checks.
- `transitionCommutes.ts:132–149,185–195,316–353` compares live schemas and carried schemas.
- `transitionCommutes.ts:321–324` constructs its owner list exclusively from `stateSchema` and `carried`.
- `pairs.ts:81–90` omits disjoint pairs decided `True`.

The runtime and the pair reader disagree about which state checks exist.

In particular, two loaded transitions with different recorded checks and no live schemas compare as having the same owners.

#### Minimal counterexample

Consider two loaded transitions over the same structural state type.

| Transition | Recorded state admission | Write |
|---|---|---|
| A | `x` is an integer, `y` is boolean | `x = 1` |
| B | `x` is an integer restricted to zero, `y` is boolean | `y = true` |

Both accept initial state `{ x: 0, y: false }`. Both have constant guards and empty input records.

| Order | Result |
|---|---|
| A → B | A succeeds. B refuses at state admission. Final state is `{ x: 1, y: false }`. |
| B → A | Both succeed. Final state is `{ x: 1, y: true }`. |

The explicit reads do not intersect the other transition's write. The write paths are disjoint. The static owner list is empty for both loaded transitions.

The analyzed path therefore reaches `Verdict.True()` at `transitionCommutes.ts:149`.

Adding an unconditional emission to B also makes the emitted records disagree.

The same representation problem persists when a broad machine schema is rebound onto an arm while preserving its narrower recorded obligations. See `machineTypes.ts:264–294`.

#### Why walking does not repair it

`Pairs.pairs` omits disjoint pairs proven `True`. `Pairs.settle` only walks pairs returned by that function.

See `pairs.ts:88–90,346–376`.

An erroneous disjoint decision can consequently escape both declaration and settlement.

#### Recommendation

**Immediate**

Return `Unknown` whenever either transition carries recorded state admission that the static analyzer cannot fully interpret. Apply this before disjoint-pair elimination.

Add conformance fixtures covering:

- Loaded versus loaded.
- Loaded versus live.
- Rebound loaded arms.
- Loaded arms lifted beneath a nested path.
- A write-only arm paired with an emit-only arm.
- A no-op arm whose admission can change after the other write.

**Item 75**

Make checked state and recorded ownership part of one closed representation. Commutativity should consume the complete ownership representation against which the runtime checks state.

**Item 76**

Use the common step-stage model for determining whether an operation can affect another operation's admission or refusal.

Row 296 alone does not repair this defect.

---

### H2. Pair evidence identity omits recorded admission obligations

**Class:** Executable behavior omitted from content identity.

#### Evidence

- `pairsEvidence.ts:14` identifies the reader as `${PACKAGE_VERSION}+pairs@3`.
- `pairsEvidence.ts:36–65` derives evidence from the machine schema, transition contracts and question.
- `transitionHash.ts:86–89` represents an absent schema as `null`.
- `transitionHash.ts:97–105,152–163` enumerates the checked material used in the executable hash.
- `transitionHash.ts:202–212,227–234` derives the transition contract from that executable hash, live schemas and `ensures`.
- `interpreterLoad.ts:239–254,390–405` stores loaded admission separately.

The public evidence reader currently uses **`+pairs@3`**, not the `+pairs@1` mentioned in the request. The omission remains relevant at the current version.

#### Minimal counterexample

Construct two otherwise identical loaded B transitions from H1.

- B₁ accepts only states with `x = 0`.
- B₂ accepts states with any integer `x`.

Keep the guard, write, emitted records, input shape, machine schema, pair names and walk settings identical.

Their recorded admission differs. The enumerated hash inputs do not.

The pair `(A, B₁)` has an order-dependent outcome. The pair `(A, B₂)` does not have that particular dependence.

Successful hashing of those identical enumerated inputs yields indistinguishable contracts for the omitted distinction.

This exposes a possible reuse of evidence across different execution semantics. I did not execute the complete encoder to establish which loaded definitions successfully reach `Some(EvidenceKey)`.

#### Recommendation

**Immediate**

Make transition fingerprinting refuse recorded obligations it cannot canonically encode. Pair evidence should then naturally return `None`.

Invalidate affected evidence by advancing the reader version when the underlying contract is corrected.

**Item 75**

Hash the complete closed transition-obligation representation, including recorded state, input, supplied-value and placement obligations.

**Item 76**

Derive executable identity from the same stage representation used to execute the step. Review every consumer of `transitionHashes`, beyond Pairs.

---

### H3. `deltasFromObserved` produces the wrong order for structured-key rewrites

**Class:** Batch permutation represented as independent moves against incompatible rank snapshots.

**Affected:** `Kept.deltasFromObserved`, downstream operators, joins, ordered folds and resumable pipelines.

#### Evidence

- `keyedTerms.ts:184–244` turns structured-key changes into removals followed by insertions at original positions.
- `transitionObserve.ts:226–234` selects this observer.
- `keptDelta.ts:377–419` collapses observed keys into a `Set`.
- `keptDelta.ts:421–447` computes each move using the original and final table ranks.
- `keptDelta.ts:124–141` applies each move against the table left by preceding moves.
- `keptDelta.ts:160–181` already contains a working-table-based full diff.

The optimized path loses the distinction between the original rank and the rank after previous moves.

#### Minimal counterexample

Use `Key.by(row => [row.org, row.seq])` and four rows with the same organization.

A single key-changing patch transforms their sequence keys as follows:

| Original position | Before | After |
|---:|---:|---:|
| 0 | 0 | 3 |
| 1 | 1 | 2 |
| 2 | 2 | 0 |
| 3 | 3 | 1 |

Every final key is unique.

The observer emits the removals in original order, followed by insertions. The touched-key set therefore iterates `0, 1, 2, 3`.

The derived moves replay as follows:

| Operation | Resulting order |
|---|---|
| Initial | `[0, 1, 2, 3]` |
| Move 0 to 2 | `[1, 2, 0, 3]` |
| Move 1 to 3 | `[2, 0, 3, 1]` |
| Move 2 to 1 | `[0, 2, 3, 1]` |
| Move 3 to 0 | `[3, 0, 2, 1]` |
| **Expected** | **`[3, 2, 0, 1]`** |

#### Executed reproduction

I extracted the actual delta constructors and `deltasFromObserved` implementation into memory, stripped TypeScript syntax with Node and supplied array-backed implementations of table rank and row access.

The isolated probe enumerated every permutation of two through seven keys.

| Keys | Permutations | Incorrect replays |
|---:|---:|---:|
| 2 | 2 | 0 |
| 3 | 6 | 0 |
| 4 | 24 | 1 |
| 5 | 120 | 18 |
| 6 | 720 | 215 |
| 7 | 5,040 | 2,312 |
| **Total** | **5,912** | **2,546** |

This establishes the rank algorithm's failure independently of the persistent table implementation. The complete `Machine.stepObserved` to `Kept.applyDeltas` integration still needs execution with the package dependencies available.

The existing structured-key fixture at `packages/metakit/test/soundness-footprints2.test.ts:120–157` exercises consecutive removals and observed-write replay. It should be extended through Kept and nontrivial permutations.

#### Recommendation

**Immediate**

Route structured membership changes that can reuse old keys through `diffTables(before, after)`.

Then replace the optimized path with a working-table algorithm that computes ranks as it emits each delta. Preserve the optimized field-only update case.

Required law:

```text
applyDeltas(before, deltasFromObserved(path, before, after, writes))
  ≡ after
```

Compare row order, encoded keys and stored row values.

Include swaps, cycles, disjoint cycles, fixed points, insertion/deletion mixtures and composite keys in both tuple and record form.

This is an independent algorithmic defect. It should be fixed before Row 296 or Items 75–76.

---

### H4. Public mutable footprint caches can produce an incorrect `Keep`

**Class:** Mutable cached proof inputs exposed across an untrusted boundary.

#### Evidence

- `transition.ts:46` publishes `Transition.footprint`.
- `footprint.ts:199–205,250–255` stores and returns the same footprint object.
- `footprint.ts:258–261` builds mutable arrays for writes.
- `footprintWalk.ts:481–503,506–531` similarly caches and returns mutable expression read footprints.
- `footprintRoot.ts:125–127` exposes the cached expression reads.
- `changeStep.ts:105–115` obtains its writes from the cached transition footprint.
- `footprintApart.ts:387–390` treats an empty write set as disjoint.
- `changePlan.ts:69–76` converts that result directly into `Keep`.

The cache's key can be immutable while its cached value remains externally mutable.

#### Minimal counterexample

A JavaScript caller performs these operations:

1. Construct a valid transition assigning `x = 1`.
2. Obtain `Transition.footprint(transition)`.
3. Clear the returned `writes.must` and `writes.may` arrays.
4. Request a change plan for the expression reading `x`.
5. Execute the transition from `{ x: 0 }`.
6. Follow the plan with held value `0`.

The planner can reuse the emptied cached footprint and return `Keep`. `Change.next` then returns `0` instead of `1`.

The same class applies to clearing cached expression reads.

TypeScript `readonly` does not prevent this JavaScript mutation.

#### Recommendation

**Immediate**

Seal the complete cached footprint when constructing it, including nested arrays, places and dynamic segments. Avoid freezing borrowed caller objects. Construct owned immutable descriptors first.

Alternatively, keep the internal cache private and return detached immutable views.

Test mutations at every public route:

- `Transition.footprint`.
- `Graph.footprints`.
- `Graph.readsOf`.
- Nested `Dynamic.Key`, `Dynamic.Region` and order descriptors.
- Footprint evidence retained inside change plans.

**Item 75**

Make footprint proofs consume validated immutable definitions and ownership information. A caller-visible description should never be able to rewrite another reader's proof.

---

### H5. Kept distinct record identity disagrees with stored equality

**Class:** A noncongruent equality relation across incremental operators.

#### Evidence

- `keptMake.ts:247–260` permits a record projection.
- `keptDistinct.ts:56–87` rebuilds a record in runtime enumeration order and serializes it with `JSON.stringify`.
- `keptDistinct.ts:111–121` compares records using their respective enumeration orders.
- `keptDistinct.ts:149–157,172–193,211–218,241–249` uses those strings for identity and multiplicity.
- `storedSame.ts:54–60` compares record fields independently of enumeration order.
- `nodeText.ts:288–291` does the same for language equality.
- `keptOperators.ts:319–337` suppresses map output deltas using `sameStored`.
- `keptPipeline.ts:76–82` stops downstream maintenance when no deltas remain.

#### Counterexample A — Property order

Consider two records:

```js
const a = { a: 1, b: 2 }
const b = { b: 2, a: 1 }
```

Both `sameStored` and the language's record equality consider these records equal.

The extracted distinct implementation produced:

```text
{"a":1,"b":2}
{"b":2,"a":1}
```

Consequently, a record projection supplied through a path can acquire two distinct identities for one semantic value.

A crossing makes this observable as an incremental drift:

1. Two input rows project `a` and `b`.
2. A map outputs their record fields.
3. A distinct stage consumes the mapped records.
4. Update the second row so its projection becomes `a`.
5. The map suppresses the update because the old and new projections are stored-equal.
6. Distinct retains both identities.
7. Fresh evaluation sees only one identity.

The semantics document specifies ordering by the projection's construction order at `packages/metakit/docs/semantics.md:448`. That does not resolve the inconsistency for records whose property insertion order comes from input data.

#### Counterexample B — `__proto__` field loss

The record construction uses a normal object and assignment:

```js
const record = {}
record[name] = part
```

For an own data field named `__proto__`, this can invoke the inherited setter instead of creating the field.

The isolated source probe produced:

| Projected input | Distinct output | Identity |
|---|---|---|
| `{ ["__proto__"]: 1 }` | `{}` | `"{}"` |
| `{ ["__proto__"]: 2 }` | `{}` | `"{}"` |

Two different projected records collapse to the same value.

The probe establishes the behavior of the projection function. Full runtime reachability through every schema declaration still needs a package-level fixture.

#### Recommendation

**Immediate**

- Construct records using safe own-data-property definition.
- Use one canonical record identity independent of runtime property insertion order.
- Separate presentation ordering from equality identity.
- Keep tuple identity positional.
- Add map → distinct → sort and map → distinct → count crossing fixtures.
- Check `constructor`, `prototype`, `__proto__`, missing fields, explicit `undefined`, `null` and decoded Option fields.

**Row 296**

Derive distinct identity from the logical-domain representation. Every stage suppressing an update under equality must preserve all downstream observations.

The fresh distinct evaluator currently shares its projection implementation with the incremental algorithm. Comparing those two alone cannot detect the underlying semantic error.

---

### H6. Incremental reduce evaluates row terms without its foreign implementations

**Class:** Execution context lost between reference evaluation and incremental maintenance.

#### Evidence

- `keptMakeFolds.ts:297–325` accepts and retains an implementations table for custom reduction.
- `keptFolds.ts:70–98,116–119` passes that table to fresh reduction and its row-term evaluation.
- `keptPositions.ts:191–206` supports an explicit foreign table.
- `ops/eval.ts:333–339` defaults the evaluator to `EMPTY_FOREIGN`.
- `keptReduce.ts:74–93,140–151` evaluates `where` and `value` without passing the implementations.
- `keptReduce.ts:94–98,153–172` does pass the implementations when combining values.

The operation combining contributions receives the table. The expressions producing contributions do not.

#### Minimal counterexample

Define:

- A custom commutative addition monoid with identity `0`.
- A foreign unary operation `double`.
- A reduction whose contribution is `double(row.amount)`.
- An implementations table containing both operations.
- One row with `amount = 2`.

The reference reduction can evaluate its contribution and return `4`.

Incremental initialization evaluates `double` with the default empty implementation table and records an unsupported-operation refusal.

The same discrepancy applies when a foreign operation appears in the `where` test.

#### Recommendation

**Immediate**

Pass the same captured execution context through every row evaluation, initialization, update, retraction and rescan.

Add fixtures for a foreign operation in:

- The reduction operation itself.
- Its value expression.
- Its predicate.
- Both predicate and value.
- A bound expression extracted by `Kept.fromExpr`.

**Item 76**

Have the incremental reader consume the same row-evaluation environment contract as the reference fold.

---

## 3. Medium-severity findings

### M1. `countDistinct` changes refusal precedence

**Class:** Two-stage fold implemented as a one-stage scan.

#### Evidence

- `ops/folds.ts:362–380` evaluates all predicates before evaluating any selected value.
- `keptTheDistinct.ts:152–163` evaluates each row's predicate and value together.
- `keptTheDistinct.ts:179–183,195–205,224–248` records errors in one source-ordered refusal table.

#### Minimal counterexample

| Row | Predicate | Value |
|---|---|---|
| 0 | `true` | Refuses with reason A |
| 1 | Refuses with reason B | Unused |

Fresh evaluation returns B during the predicate phase.

Kept initialization returns A because row zero has the earliest stored refusal.

A concrete fixture can use a numeric overflow in the projected value of row zero and an independently failing comparison in row one's predicate.

#### Recommendation

**Immediate:** Maintain separate predicate and value refusal indexes. Consult the predicate index first.

Also remove the copied `canonicalDistinctKey` implementation at `keptTheDistinct.ts:138–150`. The reference implementation already exists at `ops/rows.ts:155–170`.

**Item 76:** Represent evaluation phases explicitly so an incremental fold cannot accidentally change their precedence.

---

### M2. Reduce loses interleaved refusal precedence

**Class:** Refusal order lost when separating contribution evaluation from reduction.

#### Evidence

- `ops/folds.ts:335–357` evaluates predicate, value and combination in source order.
- `keptReduce.ts:74–99` records predicate/value failures separately while turning combination failures into `dirty`.
- `keptReduce.ts:112–126` returns recorded row refusals before replaying a dirty reduction.

#### Minimal counterexample

| Row | Contribution | Combination |
|---|---|---|
| 0 | Valid | Refuses A |
| 1 | Refuses B | Never reached by reference |

Reference evaluation returns A.

Kept records the first combination failure as dirty, continues collecting row failures, and subsequently returns B.

This also matters for operations with checked results and for reductions whose implementation is total only on part of the declared intermediate domain.

#### Recommendation

When reduction requires replay, replay contributions and combinations with their original interleaving. Preserve the first failure across both categories.

Incremental shortcuts need a sufficient guarantee that combination cannot refuse under their assumptions.

---

### M3. Duplicate `Added` has incompatible semantics

**Class:** Public delta algebra accepts an operation whose meaning differs between consumers.

#### Evidence

- `keptDelta.ts:99–116` replaces the row if an `Added` key already exists.
- `keptDelta.ts:248–256` collapses `Added` followed by `Removed` to no deltas.
- `keptPositions.ts:97–104` reports both old and new positions for duplicate adds.
- `keptDistinct.ts:201–205` ignores such an add.
- `keptSum.ts:253–257` ignores it as well.

#### Minimal counterexample

Initial table:

```text
k → { amount: 1 }
```

Apply:

```text
Added(k, { amount: 2 })
Removed(k, { amount: 2 })
```

| Reader | Result |
|---|---|
| Sequential `applyDeltas` | Empty table |
| `composeDeltas` followed by application | Original row remains |
| Incremental sum after the first delta | Can retain `1` while table application holds `2` |

The example uses an invalid insertion under a strict insert-only interpretation. That limits the severity. The public API nevertheless supplies an upsert interpretation in its table reader and an ignore interpretation elsewhere.

#### Recommendation

**Immediate**

Choose one delta algebra. The strongest design is an insertion that requires absence and an update that requires presence, with validation at the batch boundary.

Reject invalid batches consistently before any operator reads them. A validated delta-batch representation would prevent the remaining readers from having to invent behavior for impossible operations.

Extend the same review to missing updates, missing removals, moves with changed row content, incorrect before-images and duplicate normalized keys.

---

### M4. Public Change APIs read caller-controlled objects repeatedly

**Class:** Ingress snapshot failure.

#### Evidence

- `change.ts:109–153` reads `over.values` during tuple detection, enumeration and result construction.
- `change.ts:129–138` calls the fact provider while retaining the original transition reference.
- `change.ts:180–196` captures some options before constructing a deferred Effect.
- `change.ts:246–271` reads `step.before`, `step.held`, `step.rows` and related properties multiple times.
- `changeStep.ts:105–143` constructs a composite assumption set from multiple reads of the transition.
- `pairsWalk.ts:9–14` reads walk settings from the retained options object for each pair.

#### Minimal counterexample

For a region-guarded plan, give `Change.next` an object whose `before` accessor returns:

1. An environment identifying the row actually changed.
2. Another plain environment satisfying required-slice checks.
3. An environment identifying a disjoint key.

The branch deciding `KeepWhile` can observe a different environment from the one whose shape was checked.

A changing `held` accessor similarly allows the guard to evaluate one held value and return another.

The issue is especially important because `Change.next` accepts `before: unknown`, rather than requiring a value issued by a checked transition.

#### Recommendation

**Immediate**

Capture public input objects once into owned data. Validate the captured structure, then evaluate exclusively against it.

Use the same snapshot for:

- Transition and expression selection.
- Plan derivation.
- Fact application.
- Region tests.
- Held value and update application.
- Pair walk settings.

**Row 296 / Item 75**

Use checked state and logical values as the normal execution boundary. Keep hostile-JS tests for plain-object accessors, proxies, non-enumerable data and inherited properties.

---

### M5. Kept definition hashes do not identify execution environments

**Class:** Definition identity used beyond the execution assumptions it covers.

#### Evidence

- `hash.ts:59` defines the current `kept` domain at version 1.
- `keptHash.ts:65–86` hashes the foreign operation descriptor and claims.
- `keptHash.ts:145–150` hashes reduction expressions and the operation reference.
- `keptHash.ts:212–259` derives the definition hash.
- `keptMakeFolds.ts:297–325` supplies implementations and rewrite policy.
- `keptReduce.ts:39–56` derives incremental behavior from those settings.
- `toolingAnalysis.ts:397` and `toolingManifest.ts:392` consume Kept identity.

#### Minimal counterexample

Create two otherwise identical reductions with the same operation descriptor.

- One has an implementation for the declared operation.
- One has an empty implementation table.

The first may produce a value. The second refuses unsupported execution.

The definition hash does not distinguish the implementation tables.

This is acceptable for a portable definition identity if execution environments are identified separately. It is insufficient as a standalone result, evidence or materialized-state cache key.

I found no evidence in the inspected paths that a persistent result cache already reuses such values solely by this hash.

#### Recommendation

Document the scope of `keptFingerprint` explicitly.

For executable evidence or cached materialization, incorporate a stable execution profile, or decline reusable identity where the environment contains unidentified executable closures.

Follow the conservative approach already present at `pairsEvidence.ts:36–41` for foreign implementations and rewrite policies.

---

## 4. Low-severity findings

### L1. Pair input targeting does not traverse the same structure in both directions

**Evidence:** `pairs.ts:131–152,160–178`.

`leavesOf` traverses Effect Options and held lists. `withLeaf` traverses arrays and plain objects.

#### Counterexample

An input contains an Option-wrapped numeric identifier followed by another numeric field.

The sampler enumerates the Option's identifier as the first candidate. The replacement walk skips the Option and can replace the second field instead.

This weakens the probability that generated messages meet the intended state rows. It can also reduce useful coverage for composite and optional keys.

I found no direct false static verdict from this discrepancy.

**Fix:** Represent replacement candidates as captured addresses, with reconstruction appropriate to their storage forms. Use the same traversal to enumerate and replace.

---

### L2. The seam inventory misses implementations relevant to these readers

The existing seam map records important agreements, including use of `sameStored`. Several additional semantic readers are absent.

The omission reduces the likelihood that future changes to the evaluator trigger the necessary cross-family checks.

**Fix:** Extend the appropriate concept rows with explicit consumers, independent implementations, and refusal behavior. Include the crossing fixtures identified in this report.

---

## 5. Seam conformance matrix

References in the inventory column are relative to `packages/metakit/docs/seams.md`.

| Concept | Reference | Observed reader | Inventory | Assessment |
|---|---|---|---|---|
| Stored equality | `storedSame.ts:25–60` | `pairsOutcome.ts:19–36` | Line 85 | Aligned |
| Emission and refused-step bags | `storedSame.ts:71–80` | `pairsOutcome.ts:35–36` | Line 85 | Aligned |
| Suppressing stored row changes | `storedSame.ts:25–60` | `keptDelta.ts:220,437`, `keptOperators.ts:266,337`, `keptGroup.ts:198,217`, `keptSort.ts:174` | Line 85 | Shared implementation |
| Logical record equality | `nodeText.ts:257–291` | `keptDistinct.ts:74–87,111–121` | Equality row, line 25 | **Unrecorded competing identity, H5** |
| Scalar distinct canonicalization | `ops/rows.ts:155–170` | `keptTheDistinct.ts:138–150` | Equality and key rows, lines 25, 29 | **Unrecorded own copy** |
| Predicate/value refusal order | `ops/folds.ts:362–380` | `keptTheDistinct.ts:152–205` | Refusal row, line 27 | **Divergent, M1** |
| Reduction refusal order | `ops/folds.ts:335–357` | `keptReduce.ts:74–126` | Refusal row, line 27 | **Divergent, M2** |
| Foreign row evaluation | `ops/eval.ts:333–339` | `keptFolds.ts:89–98`, `keptReduce.ts:74–89,140–151` | Domain and refusal rows | **Inconsistent context, H6** |
| State admission and written checks | `transitionStep.ts:215–220,269–280` | `transitionCommutes.ts:185–195,316–353` | Step row, lines 23, 50–61 | **Incomplete owner model, H1** |
| Recorded admission identity | `transitionAssemble.ts:167–179` | `transitionHash.ts:152–163`, `pairsEvidence.ts:42–65` | Step/domain rows | **Missing semantic input, H2** |
| Read forms | `ops/eval.ts:139–176,341–346` | `keptPositions.ts:191–206` | Line 26 | Delegates ordinary term reads |
| Join key read forms | `ops/eval.ts:139–176` | `keptJoinState.ts:24–54` | Lines 26, 29 | Partial delegation, local scalar normalization |
| Key identity | Key declaration and structured encoding | `keptKeyOrder.ts:27–64` | Line 29 | Direct annotation extraction warrants explicit coverage |
| Structured membership order | `keyedTerms.ts:184–244` | `keptDelta.ts:377–447` | Key identity row | **Unrecorded ordering disagreement, H3** |
| Read-form-sensitive identity | Schema-aware path reads | `changePlan.ts:113–125`, `changeRules.ts:101–113`, `changeLinear.ts:53–59` | Line 111 acknowledges related risks | Additional consumers requiring review |
| Immutable proof inputs | Ingress snapshot discipline | `footprint.ts:199–255`, `footprintWalk.ts:481–531` | Domain row, line 24 | **Missing cache boundary, H4** |
| Portable numeric values | `nodeText.ts:329–348,413–417` | `keptDistinct.ts:43–53`, `keptGroup.ts:46–69`, `keptSort.ts:51–75` | Lines 143–145 | Additional local decisions beyond listed examples |

The most important inventory change is to distinguish **consuming a shared evaluator** from **independently reconstructing the meaning of a successful evaluation**. A reader may invoke `evalNode` correctly and still change equality, refusal ordering or step admission afterward.

---

## 6. Feature-crossing review

### 6.1 Change and Footprint

| Crossing | Observed behavior | Verdict |
|---|---|---|
| Loaded transition without state schema | `changePlan.ts:62–65` returns `Evaluate` | Conservative |
| Unknown read footprint | `changePlan.ts:77–78` requests evaluation | Conservative |
| Reordering against membership-only reads | `changePlan.ts:95–111`, `changeRules.ts:115–136` | No independent false skip established |
| Dynamic key versus region | `footprintApart.ts:161–168,301–327` | Checks declaration compatibility and substitutes key terms |
| Ordered region versus move | `footprintApart.ts:317–329` | Explicit order-sensitive handling |
| Nested filtered lists | `footprintWalk.ts:235–259,299–330` | Propagates region ordering through nested narrowing |
| Composite-key transfer conservation | `changeRows.ts:169–171` | Conservatively excludes structured keys |
| Row-local fold reading a changed outer value | `changePlan.ts:280–295` | Refuses row-only maintenance |
| Path identity without read forms | `changeLinear.ts:53–59`, `changePlan.ts:113–125` | Residual concern, no independent concrete counterexample established |
| Mutable memoized reads and writes | `footprint.ts:199–255`, `footprintWalk.ts:506–531` | **H4** |

I did not find an exported `Change.follow` in the inspected `change.ts`. The public plan execution function is `Change.next` at `change.ts:246`. That is the execution path assessed here.

The static region and membership rules contain several deliberate conservative fallbacks. I did not establish a separate valid-input false `apart` verdict for those rules during this review. The mutable cache issue is sufficient to invalidate the public skip guarantee.

### 6.2 Pairs and transition composition

| Crossing | Assessment |
|---|---|
| Different live schemas | `transitionCommutes.ts:132–148` contains an explicit cross-owner check. |
| Different recorded checks | **H1 and H2.** The runtime retains obligations absent from the pair reader. |
| `Transition.lift` | `transitionPreserve.ts:48–66,98–131` retains and relocates recorded owners, extending the H1 exposure. |
| `Machine.each` | `machineEach.ts:230–231,260,302–303` retains row and recorded input obligations. Needs direct pair fixtures over these wrapped checks. |
| `Machine.states` | No separate false verdict established. State-dependent placement and variant refusals remain required integration coverage. |
| No-op steps | Refused-step identity still matters when a step changes no state. Include an emit-free and write-free recorded checker in H1 fixtures. |
| Hold and variant failures | `transitionStep.ts:371–424` performs ordered checks. Static pair analysis should derive the corresponding dependencies from the complete stage model. |
| Emission comparison | Bag comparison at `pairsOutcome.ts:35` matches `docs/semantics.md:411`. |
| Refusal identity | `pairs.ts:229–246` records the refused step, including supplied values. This agrees with the documented contract. |
| Redacted values | No independently verified false pair verdict. Include them in the checked-state and stored-equality differential suite. |

### 6.3 Kept collections

| Feature | Assessment |
|---|---|
| Insert/update/delete | Duplicate insertion semantics conflict across readers, M3. |
| Moves | The observed structured-key fast path is incorrect, H3. |
| `composeDeltas` | Duplicate-add composition fails under `applyDelta`'s existing semantics. No independent valid-stream counterexample established for its position barrier. |
| Composite `Key.by` | Structured sort ordering decodes keys before comparison at `keptKeyOrder.ts:27–43`. Observed membership replay remains broken. |
| Distinct | Record-order equality and unsafe field construction, H5. |
| Count distinct | Copied canonicalization and divergent refusal precedence, M1. |
| Sort and top-k | Explicit normalized scalar ordering and source-key tie breaking. Downstream ordering remains exposed to H3 and H5. |
| Group | Uses `sameStored` to suppress unchanged output. Grouped fold outcomes inherit fold-level findings. |
| Join | `keptJoinState.ts:24–54` reads optional fields through path semantics and encodes composite parts. Child fold outcomes inherit H6 and M2. |
| Sum | Uses `BigInt` for integer totals and ordered numeric replay for floating totals. No separate valid-input arithmetic counterexample established. |
| Any/every | `keptFolds.ts:181–190` prioritizes decisive results over refusal, consistent with the reference behavior. |
| Rescan and resume | `keptPipeline.ts:149–211` rebuilds from source entries when unknown. Rebuilding cannot repair an incorrect shared projection or missing execution context. |
| `NaN` and `-0` | Several readers deliberately refuse non-finite projections and normalize negative zero. Stored row equality preserves the distinction. No blanket claim of agreement is warranted without domain-crossing fixtures. |
| Option, Set and Keyed | Ordinary term evaluation delegates to the evaluator. Independent record canonicalization and manual join-key normalization remain additional semantic boundaries. |
| Relation folds | Join construction checks field arity at `keptMake.ts:304–321`. Full differential execution against relation evaluation remains outstanding. |

---

## 7. Cache, version and boundary assessment

### Pair evidence

The evidence design has useful safeguards:

- Both transition contracts participate.
- The machine state schema participates.
- The question distinguishes commutativity from a sampled walk.
- Walk settings include the effective run count.
- Foreign operations and rewrite policies disable reusable evidence.

See `pairsEvidence.ts:30–69`.

The unresolved defect is that the transition contracts themselves omit recorded obligations.

A second concern is that evidence construction accepts externally supplied `Pair` values and options. Those values carry the chosen arms, pair name and verdict used to select walk parameters. The strongest design would derive the evidence key from the same immutable question object used for execution.

### Kept identity

`keptHash.ts:34–57` correctly distinguishes bound and unbound row terms and normalizes binders. Fallback operators explicitly refuse hashing at `keptHash.ts:191–199`.

The remaining concern is the boundary between portable definition identity and execution identity for custom reductions.

### Eager subject versus deferred options

I did not establish an identical reproduction of the previously identified `Prove.fn` H2 issue.

I did find related split-read patterns:

- `Change.plan` captures some options before deferred execution.
- `Change.plans` retains collections and reads them inside the Effect.
- `Pairs.settle` retains options through planning and sampling.
- `keptExecutable` reads nested definitions inside deferred Effects.

The general remedy is one immutable capture of the subject, execution assumptions and reader options at the declared API boundary. Hashing and execution should consume that same capture.

---

## 8. Recommended regression and mutation suite

The existing generated pair and Kept law suites provide useful starting points:

- `packages/metakit/test/pairs-conformance.test.ts`
- `packages/metakit/test/support/generatePairMachines.ts`
- `packages/metakit/test/kept-laws.test.ts`
- `packages/metakit/test/soundness-footprints2.test.ts`

I recommend adding the following fixtures as shared cross-family cases.

| Test | Required assertion | Mutation that must be killed |
|---|---|---|
| Recorded-owner pair | Every static `True` preserves state, emit bag and refused-step bag | Remove a recorded owner from the analysis |
| Recorded-owner hash | Different effective admission produces different identity or `None` | Omit recorded admission from payload |
| Structured rename permutations | Observed deltas replay exactly to the committed keyed table | Compute each move against the original table |
| Footprint mutation | Attempted public mutation cannot change later `apart` or `Change.plan` results | Return an unsealed cached array |
| Map → distinct | Incremental outcome equals fresh evaluation under reordered record fields | Restore runtime-order serialization |
| Special property names | All own projected fields survive distinct construction | Replace safe own-property definition with assignment |
| Foreign reduce | `foldOutcome(initFold(...))` and fresh evaluation agree | Drop the foreign table from row evaluation |
| Count-distinct refusal order | Predicate refusal wins over earlier value refusal | Merge refusal phases |
| Reduce refusal order | First reference failure wins across all stages | Prioritize all row failures over combine failures |
| Delta composition | Sequential application equals composed application over every admitted batch | Restore conflicting insertion behavior |
| Change ingress | One read of each accepted caller input determines the decision | Read `before` again during execution |
| Resume | Rebuilt, maintained and freshly evaluated outcomes agree | Drop a stage's execution assumptions |

### Oracle requirements

For each successful transition:

```text
Change.next(plan, held, before, fresh, rows)
  ≡ reference evaluation over committed state
```

For every disjointness claim:

```text
apart(writes, reads) = True
  ⇒ evaluation before ≡ evaluation after
```

For every positive pair claim:

```text
commutes(A, B) = True
  ⇒ outcome(A, B) ≡ outcome(B, A)
```

For each persistent pipeline:

```text
maintained outcome
  ≡ fresh pipeline evaluation
  ≡ reference expression evaluation, where defined
```

The final comparison is important. Shared implementations between Kept initialization and its fresh evaluator can conceal a semantic defect.

---

## 9. Remediation ownership

| Workstream | Responsibility |
|---|---|
| **Immediate fixes** | Conservative recorded-owner refusal, safe evidence refusal, structured-key delta ordering, immutable footprint caches, safe distinct construction, shared foreign context, refusal precedence and consistent delta admission. |
| **Row 296** | Logical-value congruence, recursive read forms, canonical logical equality, absence normalization, and record identities that compose through downstream operators. |
| **Item 75** | Checked state, complete transition obligations, recorded ownership, immutable validated definitions and the concept inventory. |
| **Item 76** | Common executable step stages, explicit refusal precedence, and shared execution-context interpretation. |
| **Item 80(d)** | Cross-family differential fixtures, adversarial boundary probes, mutation coverage and independent review of the repaired paths. |

I recommend resolving H1–H4 first. They affect positive decisions or incremental state that callers may rely on without further evaluation.

H5–H6 should also block certification. Neither should wait for a complete redesign of the corresponding family.

---

## 10. Executed read-only checks

| Check | Result |
|---|---|
| Working-tree status | Inspected. Existing modifications present across several related families. |
| Revision identification | `492805b45` |
| Project direction and W12 audit scope | Inspected |
| Source inventory | Enumerated the requested families and followed their implementation dependencies. |
| Reference control flow | Inspected evaluator, transition stages, stored equality, logical equality and fold implementations. |
| Seam inventory comparison | Inspected relevant rows and documented exceptions. |
| Structured-key permutation probe | **2,546 incorrect replays across 5,912 permutations**, using extracted source and array-backed table access. |
| Distinct projection probe | Confirmed property-order divergence and `__proto__` field loss in extracted projection code. |
| Canonical distinct implementation comparison | Confirmed matching duplicated function bodies in `ops/rows.ts` and `keptTheDistinct.ts`. |
| Full Node/Effect package execution | Blocked by denied dependency access. |
| Vitest, mutation suite, typecheck and builds | Not executed. |
| Files modified | None by this audit. |
| Commits or pushes | None. |

The installed Node executable at `C:\Program Files\nodejs\node.exe` was available, version `24.13.0`. Loading the package through `tsx` failed because the installed Effect package could not be read. Direct inspection of its `package.json` and distribution entry also returned access denied. The isolated probes therefore used in-memory TypeScript stripping and explicitly limited adapters.

No review document was written into the shared tree.

---

## 11. Final soundness decision

**Reject closure of W12 item 80(d) for the audited families.**

The central cross-family problem is that some readers independently reconstruct execution semantics from partial representations. Recorded admission disappears from positive pair decisions and content identity. Ordered changes are reconstructed without preserving evolving ranks. Stored equality suppresses changes that a downstream distinct reader can still observe.

These are violations of the project's intended agreement between readers.

The immediate fixes should make unsupported positive claims conservative and repair the externally observable maintenance errors. Row 296 and Items 75–76 should then eliminate the duplicated representations that allowed those errors to recur.

A fresh independent review with the complete package running, generated crossing fixtures, and zero outstanding High findings is necessary before this audit can be considered passed.