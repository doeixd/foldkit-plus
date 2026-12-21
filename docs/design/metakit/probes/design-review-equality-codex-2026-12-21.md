# Design review: equality (Codex)

- Reviewer: Codex gpt-6.3-astra
- Date: 2026-12-21
- Note reviewed: docs/design/metakit-equality-congruence-DESIGN.md
- HEAD at review: 727f2237d

---

# MetaKit equality congruence — independent review

**Verdict: Adopt with changes.** The proposed boundary is the right architectural decision. I would approve it for row 296 after resolving the High findings below. I would not approve the implementation plan as currently written.

I reviewed [issue #904](https://github.com/doeixd/foldkit-plus/issues/904) and its comment, the design, semantics, decision rows, seam map, status report, law tests and source. I also ran read-only, in-memory probes against the current source at `638a6184f`. No files were changed.

## Findings

### High

**H1. Operators construct storage forms as well as consume them.**

The proposal removes the shallow reads but misses several producers that introduce storage into otherwise logical terms.

| Producer | Current behavior |
|---|---|
| `ops/rec.ts:79–105` | `rec.make` runs field hold plans and constructs Effect Options |
| `ops/arrOps.ts:122–136` | `arr.append` constructs Options and runs the element's write plan |
| `ops/arrIndex.ts:56–78` | `arr.with` applies a stored element plan |
| `ops/folds.ts:254–297` | Patch reconstructs Options, Sets and keyed lists |
| `ops/partialRows.ts:227–241` | Partial evaluation rebuilds held lists and unwraps results |
| `compileNode.ts:340–436` | Compiled record and list construction carries corresponding storage behavior |

I confirmed that evaluating `Rec.make` with an Option field returns an Effect `Some` inside the result.

There is a deeper problem. `writeHolds.ts:859–876` attaches a non-enumerable hold descriptor to a field tuple. I reproduced two descriptors that `same` equates, while `rec.make` produces a Set from one and an array from the other. This independently violates congruence.

**Required change:** Record construction, append, replacement and patch must produce logical values. Move storage reconstruction to the destination's write plan. Remove executable storage metadata from logical operands. Give every construction API the corresponding logical result type, including `Rec.make`, currently returning `S['Type']` at `ops/rec.ts:273–279`.

This also requires revising the explicit `Transition.replace` semantics at `semantics.md:409`.

**H2. The keyed-list protocol does not yet establish congruence.**

The design handles duplicate keys, but keyed operations have other ways to refuse that arrays do not.

I reproduced the following with `Node.apply`.

| Operation | Held list | Equivalent array |
|---|---|---|
| `arr.append(list, 1)` | `ill-typed` | Appends `1` |
| `arr.append(list, null)` | `ill-typed` | Appends `null` |
| `arr.append(list, duplicateRow)` | `duplicate-key` | Appends the row |
| `rec.make(emptyList)` | `ill-typed` | `{}` |

Evidence in `keyedList.ts:257–262`, `ops/arrOps.ts:94–136`, `ops/rec.ts:60–89` and `pathStore.ts:43–89`.

The last case is particularly important because `rec.make` is explicitly included in the third known failure group at `small-agreement-equality.test.ts:44–50`. The proposed operator list omits it.

A logical list operation must give the array result whenever the index cannot represent that result, for **every** representation-specific failure. The index is an optimization whose presence cannot change the answer.

The reverse crossing also matters. I confirmed that the current write plan for a plain array passes a `Keyed` through unchanged, producing a value the destination Schema rejects (`writeHolds.ts:480–488`). A keyed result written to a plain array must be materialized as rows.

**H3. Congruence still fails on entirely logical values.**

The claim that removing storage establishes congruence by construction is too strong.

Two independent probes reproduced this without Sets, Options or keyed lists.

| Equal inputs | Distinguishing operation |
|---|---|
| Lone surrogate `"\uD800"` and `"\uFFFD"` | `rec.get({ "\uFFFD": 4 }, key)` returns `null` and `4` |
| `{}` and an object with a non-enumerable own `x: 2` | `rec.get(record, "x")` returns `null` and `2` |

The kernel normalizes text and compares enumerable record keys (`nodeText.ts:257–291`). `rec.get` uses the original string and `Object.hasOwn` (`ops/recGet.ts:36–40`). The literal validator admits non-enumerable data properties (`ops/core.ts:165–187`).

Define the logical record domain precisely. Record field names, selector operands, descriptor construction and equality need a consistent treatment of text. Non-enumerable data must either be excluded from logical records or made invisible to every record operator.

The existing referee's pool cannot discover the first example because it lacks the corresponding record (`same-answer-laws.test.ts:82–101`).

**H4. Untagged unions can admit values whose logical reading is ambiguous.**

I verified both examples with the actual `covers` implementation.

- `Union([Struct({ a: optionalKey(Int) }), Struct({ b: optionalKey(Int) })])` admits `{}`. The proposed logical reading could produce `{ a: null }` or `{ b: null }`.
- `Union([Option(Int), Struct({ _tag: Literal("Some"), value: Int })])` admits both `Option.some(1)` and the ordinary record. `compileHeld.plainLiteral` converts both to the identical plain object.

The second case loses information before the compiled reader can choose its plan.

Evidence in `abstract/replay.ts:191–230`, `wholeCheck.ts:319–325`, `compileHeld.ts:47–77` and `pathSchema.ts:105–112`.

`semantics.md:61` explicitly counts an evaluation refusal on a covered value against a goal. Consequently, the design's assertion that `covers` remains unchanged (`DESIGN.md:175–177`) needs qualification.

Use a shared plan where members agree, a discriminator where one exists, and named refusal where ambiguity remains. Require the abstract checker and prover to establish readability before claiming a fact. A backend whose encoding erases a necessary distinction must refuse that lowering.

**H5. Removing `oneForm` requires an independent logical-domain check first.**

The existing laws provide useful regression evidence, but they do not yet establish the proposed replacement guarantee.

- `smallEquality.ts:140` and `324` skip the contents of held lists.
- `smallEquality.ts:323–332` silently accepts arbitrary class instances despite the documented law.
- `smallEquality.ts:150–184` generates pairs by finding forms the implementation is about to remove. Those cases disappear automatically once the read changes.
- `smallEquality.ts:351–353,409–417,485` allows failures or refusals to escape several assertions.
- `smallEquality.ts:83–86` exercises only the reference and compiled expression readers.
- `small-agreement-equality.mutations.ts:9–32` currently contains two mutations, while the design specifies five.

The oracle should independently compute expected logical values from the enumerated stored fixtures. It must inspect keyed rows, distinguish an intentional plain Option-shaped record from an encoded Option by its declared place, and require every expected successful read to succeed.

This follows row 294 A, B and H (`decisions/294.md:13–15,25`). Otherwise moving the referee onto the shared kernel can hide a common defect.

### Medium

**M1. The deep read has a real asymptotic performance risk.**

The claim at `DESIGN.md:39` that conversion rides on an existing walk holds for ordinary records in some evaluation modes. It does not hold for indexed lists.

`readOnce.ts:7–18,80–86` deliberately avoids walking keyed rows and preserves lazy row reads. `ops/folds.ts:95–100` uses a pinned lookup. `writeHolds.ts:410–428` can process only changed rows.

I measured the current keyed count against a separate eager mapping of rows containing an integer and an Effect Option.

| Rows | Current count | Eager row conversion alone |
|---:|---:|---:|
| 1,000 | 4.0 µs | 13.2 µs |
| 100,000 | 2.8 µs | 2,740 µs |

These are local median timings from an illustrative in-memory probe. The second column of measurements models eager conversion, and does not measure a proposed implementation.

Preserve logical semantics through a **lazy list protocol**. Count and emptiness use size, indexed access converts one row, a pinned fold converts the selected row, and whole-list consumers materialize converted rows when necessary. Retain structural sharing across writes.

Carrying the plan on the node saves plan derivation. It cannot repair an O(n) traversal introduced into an O(1) count or an O(log n) lookup.

**M2. Set deduplication and stored round trips require an explicit decision.**

`Sets.of` accepts composite element Schemas (`ops/set.ts:31–36`). The canonicalizer has a separate structural equality (`nodeOrder.ts:93–150`), and stored sets preserve membership and multiplicity under `sameStored` (`storedSame.ts:41–44,71–87`).

I confirmed that a covered set of records with an optional integer can contain both `{}` and `{ a: undefined }`. Its current logical list contains two members. After the proposed conversion both become `{ a: null }`, so logical deduplication produces one.

That is the right logical set answer. It changes cardinality and may lose stored information when written back.

`semantics.md:67–69` must describe this canonicalization precisely. Convert members before sorting and deduplicating. Preserve an existing stored representation on a genuine no-op, and specify when writing a canonical set intentionally loses distinctions. Test composite elements and nested sets.

Also review `keptDistinct.ts:60–87`. Its JSON key depends on record enumeration order, while equality ignores that order.

**M3. The proposal understates the effects on other equality consumers.**

`Eq.equivalence` accepts Option and struct Schemas but directly calls `same` on its arguments (`ops/traits.ts:23–24,103–146,282–286`). These arguments are stored values of the Schema. The derived equivalence must read them through that Schema's plan before comparing them.

`hostBatch.ts:514–519` uses `sameAnswer` for state, emitted records and writes. Classify each payload by its contract. A stored-state comparison must remain capable of detecting a lost storage change.

Keep `sameStored` for commutativity, change detection and incremental maintenance. The fourth law should be qualified by **the same Schema, the same place and successful reads**.

**M4. Path identity, hashes and compatibility need their own migration section.**

I reproduced paths to the same segment with different optional record fields that share both `Node.key` and the current read forms. Under the proposal they return different logical records.

`ops/kind.ts:77–88` compares only shallow forms. `ops/residualize.ts:92–95` uses that comparison to decide whether terms are interchangeable. It must compare the semantic read plans, including failure behavior.

Distinguish three identities:

- Row key encoding and hashing can remain stable for the admitted key domain (`semantics.md:380–386`).
- Definition hashes already include the serialized read and forms (`semantics.md:247–251`). Reuse that information where sufficient. Any new semantic input must participate in identity and decoder validation.
- Stored evaluation and lowering evidence must be invalidated under row 295 E (`decisions/295.md:17`), including evaluator and applicable pass/runtime versions.

The current evaluator version is 7 (`evaluationVersion.ts:7`), and the lowered runtime contract is `metakit/lowered@2` (`compileJsPipeline.ts:185–187`).

Most importantly, `semantics.md:103–105` explicitly prohibits incompatible changes to existing core operator semantics under the same ID. The keyed-append change requires either new operator identities or an explicit amendment of that policy with an artifact compatibility boundary. Recapturing golden answers alone is insufficient.

**M5. SQL and the prover need narrower claims and agreement tests.**

The underlying logical direction fits both targets. The statement that nothing breaks (`DESIGN.md:95`) goes beyond the evidence.

SQL restricts membership to literal arrays (`sqlOperators.ts:165–166,203–206`). The prover uses extensional set equality (`prove/lowerTerms.ts:119–121`), excludes keyed append from a count rewrite (`prove/lowerNode.ts:90–100`), and explicitly derives a duplicate-key premise from writes (`prove/transition.ts:565–590`).

Keep these restrictions until agreement is demonstrated. Check duplicate-producing terms in guards separately from writes, canonical composite sets, ambiguous union reads, and replacement values. An unsupported composite must continue to give a named refusal or `Unknown`.

### Low

**L1. The seam inventory is stale.** The current map already records the three operator copies (`seams.md:26,109`), and #896 and #897 have progressed since the design's baseline (`status-2026-12-20.md:7–16`). Refresh the before/after cells. Add the construction operators, declaration-derived equivalence, kept distinct, foreign argument validation and read-plan identity.

**L2. The logical type needs a more precise definition.** `heldForms.ts:150–166,442–456` includes conversions of timestamps, durations, decimals and HashSets. The proposed logical domain retains some of these objects. Specify which conversions belong to expression evaluation and which belong to target-specific scalar lowering. A recursive TypeScript mapped type must preserve these atomic types, tuples, brands and optional-key semantics.

## Does the design remove the nine known failures?

I reproduced both incorrect whole-record comparisons from the issue, on a `covers`-admitted state, in the reference and compiled readers.

| Known failure group | Count | Assessment |
|---|---:|---|
| `rec.get` distinguishes Option forms | 1 | Resolved by correct deep conversion and kernel restriction |
| `eq.in`, `eq.among` reject held lists | 1 | Resolved by the list protocol |
| Other operators distinguish held lists | 1 | **Incomplete.** Includes `rec.make` and non-duplicate append failures |
| Whole read contains a Set | 2 | Resolved by deep conversion in both readers |
| Whole record differs from its logical fields | 2 | Resolved by deep conversion |
| Whole record equals a plain Some-shaped literal | 2 | Resolved by deep conversion and removal of Option guessing |

**Eight groups are addressed directly. The ninth needs H2.** These are nine known case predicates, each potentially covering multiple disagreements (`small-agreement-equality.test.ts:23–88`).

This is a design assessment. There is no implemented fix to run green. The existing harness deliberately requires each known predicate to reproduce (`smallAgreement.ts:199–208`).

## Answers to the five open questions

1. **Absent fields:** Materialize every declared field as `null` when absent. Preserve exact own-key equality for logical records. Thus a declared optional `a` read from `{}` equals `{ a: null }` and differs from `{}`. Keep missing keys in a partial environment distinct from known absence. Preserve storage distinctions on write-back. A writer accepting an incomplete logical record must explicitly canonicalize it or refuse it.

2. **No Schema:** Preserve storage semantics for schema-free storage APIs such as raw `Path.get`. At expression ingress, permit one explicit schema-free logical conversion of genuine Effect Options and Sets, recursively. Plain tagged records remain records. Amend rule 30 and row 267 B/G accordingly. A compiled reader that cannot distinguish the representations must refuse the affected lowering.

3. **Cost:** Require lazy indexed reads and definition-time plan derivation. Measure count, indexed access, pinned lookup, append, replacement, whole-record equality and nested sets at several sizes, including 100,000 rows. Retain the existing performance gates.

4. **Duplicate keys in guards:** Yes, a term constructing a list with duplicate keys should answer. Enforce uniqueness when storing into a keyed destination. A subsequent operation cannot assume uniqueness merely because the original list had a key declaration. Test guards, emits, intermediate lists, writes and refusal precedence.

5. **Ambiguous unions:** Yes, covered examples exist, including the two verified in H4. Decide by a common plan or unambiguous member selection. Where neither is available, refuse explicitly and prevent a proof of unconditional readability.

## Decision against the alternatives

The boundary proposal is superior to all three alternatives.

- **A — operators read every form:** Operators lack the Schema needed to distinguish ordinary records from encoded Options. Retain its uniform list protocol.
- **B — representation-sensitive equality:** This exposes implementation details to expressions and undermines row 143's logical list model.
- **C — two expression equalities:** This preserves the original substitution defect. Stored-exact equality already has a legitimate, separate purpose.

The stronger decision for row 296 is that **every expression consumes and produces logical values, every storage crossing belongs to the Schema-derived plan, and every representation optimization preserves observable answers and refusals**.

That closes the class of defects more completely than the current read-focused proposal. The implementation will be larger than the note's estimate of twenty files and 800 lines, particularly around constructors, indexed updates, compiled lowering and evidence compatibility. The additional scope is justified by the guarantees being claimed.
