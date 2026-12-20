# W12 item 74: Agreement on every small input

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 74". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-20).** First slice (d) built, with (a) to (c) and (f) for its two rows (below). Decided in [row 292](../../decisions/292.md) C; amends rule 24.

**The claim.** Within a stated small scope, every reader in a row of the seam map (item 73) gives the reference's answer, or a refusal its cell names, on every input: not on a sample. A defect inside the scope cannot survive CI.

**Why.** Rule 24's generated tests sample adversarial values, and a corner they do not draw survives. The day's defects lived in small cases: one optional field, one null, one step that changes nothing. Row 274 H holds the sampled law back from being the default until an exhaustive establishing method exists; this is that method for what it covers.

## The parts

- **(a) The enumerators.** Every Schema up to a small size: each field kind, each absence form (`optionalKey`, `optional`, `NullOr`, `UndefinedOr`, `Option`, and their pairs), nesting to two levels, one union, one list, one record. Every value each Schema admits up to a small size, with rule 24's adversarial atoms (null, NaN, `-0`, a NUL, the safe-range ends) and the shapes row 292 names (an undeclared key, an Effect `Option` where none is declared), the out-of-domain ones asserted refused or excluded by `covers`. Every term up to a small depth over those values. For steps: every write of a small machine, from every start state the enumerator gives, valid and not. Values come from the Schema (`Conformance.valuesForSchema`, W12 item 29), not from hand-written lists.
- **(b) The comparison.** Each reader of the row answers each case; its answer must equal the reference's (evaluation; `Transition.step`), or be a refusal by the name its seam-map cell gives. A disagreement prints the smallest case (the enumerator's order is by size).
- **(c) Two scopes.** A CI scope that runs in seconds and a nightly scope one size larger; both are recorded with the result, and the result says *complete within scope* (row 276 A's conditions), never a bare pass.
- **(d) First slice:** absence and the step's stages, over the reference step, the compiled step, the loaded bundle, both provers and SQLite. It lands after rows 288, 289 and 291 and before row 290 and item 67 phase 4, so those builds are measured by it; its first run is expected to find `#880`'s cases.
- **(e) Then each further seam-map row** as it is added.
- **(f) The scope is calibrated against the record** ([row 294](../../decisions/294.md) D; added 2026-12-19). Each soundness defect from `#788` on is listed with the size of its smallest witness in the enumerators' terms; one the nightly scope does not contain is listed with why, and that list is what the documents say the bound misses. A new defect is sized when its shape is added (rule 42).
- **(g) What compares, and what else is compared** (row 294 B, C and H; [item 78](./item-78.md)). The comparison's referee is `sameAnswer` once item 78 (c) has moved it onto the kernel and given it its laws; no agreement is counted before that. Item 78's laws are rows of this test whose only reader is the reference, and its specification step is one more reader of the rows it covers. Within (d), the cells the seam map lists as copies come first: the compiled step, the loaded bundle, the Z3 prover.

## The first slice, as built (2026-12-20)

`packages/metakit/test/small-agreement.test.ts`, over `test/support/smallMachines.ts` and `enumerateForSchema` (`src/conformanceEnumerate.ts`).

- **The enumerator.** `valuesForSchema` was probed first: it is neither in size order nor exhaustive (its examples, then seeded `Arbitrary` draws, then one adversarial atom injected at one position at a time, so no two positions vary together). `enumerateForSchema` is its exhaustive sibling beside it: every value up to a size, in size order, over the same leaf atoms (`leafCandidates`, shared with the injections). A value's size counts each position holding an atom other than its first, each optional key left out, each union member other than the first, each `Option` holding a value, each list element and record entry, and each value given outside the Schema (a null, an undefined, an Effect `Option` where none is declared, a value of another kind, an undeclared key, a required key left out).
- **The machines.** Field kinds `Int`, `String`, `Boolean` (size 1) and `Union(Int, String)`, `Array(Int)`, `Record(String, Int)` (size 2); every absence form and every pair of two different forms around them (`optionalKey`, `optional`, `NullOr`, `UndefinedOr`, `Option`, the outer one a key's or a value's form, the inner one a value's); the field at the top or in a record `p` held in each form (`Struct`, `optionalKey`, `optional`, `NullOr`, `UndefinedOr`, `Option`). Each writes its place a null, a literal, the input's `v: NullOr(field)`, itself (a step that changes nothing), and a literal under `when isNone`; a nested one also writes `p := null`.
- **What is compared.** Every reader against `Transition.step` through `sameAnswer` (values) or `Why` by kind and place (refusals). The compiled step is printed and imported as a page imports it, handed each start in its held form (`plainLiteral`); the loaded bundle as written and as received as JSON; each `True` of `Abstract.checkTransition` and `Prove.transition` is replayed on every run inside `covers`; SQLite on the machines whose place holds a scalar, `p.a` in column `p_a`. Two laws whose only reader is the reference, with `Schema.is` as oracle (item 78 (a)): a committed state passes its Schema, and a start or input its Schema refuses is refused at its own stage. A start of no type the step takes (not a record) is counted and not run: no caller can pass it.
- **The referee.** `sameAnswer` as item 78 (c) left it (`1b830ef50`): the kernel's equality, an answer's runtime form kept apart.

| Scope | State Schemas | Starts and inputs | Steps | Runs | Time (one machine, 2026-12-20) | Result |
| --- | --- | --- | --- | --- | --- | --- |
| CI | size ≤ 3 | size ≤ 1 | 474 | 29,661 | 24–33 s | complete within scope; one class found (`#909`, 219 rows) |
| Nightly (`METAKIT_SCOPE=nightly`) | size ≤ 4 | size ≤ 2 | 1,170 | 130,541 | 69–74 s | complete within scope; green, `#909` the only class |

Mutations (`test/small-agreement.mutations.ts`), one per reader breaking its use of the kernel: the compiled step's `StepOrder`, the checker's `absentWrite`, the prover's `nullWrite`, SQL's parent presence (`mayHoldNoValue` in `parentRefusal`), and the reference's `heldAbsence`. The loaded bundle's is owed until row 290 lands, since its use of the kernel is moving in uncommitted code. The enumerator's own test is `test/enumerate-values.test.ts`, with its mutations.

CI runs the nightly scope as a scheduled job: a `schedule:` trigger in `.github/workflows/ci.yml` running `METAKIT_SCOPE=nightly pnpm vitest run packages/metakit/test/small-agreement.test.ts --project unit`. `#880`'s cases are a known entry that need not reproduce: row 290's fix is in the shared tree, and on it the loaded bundle agrees on every run of both scopes.

### Calibration against the record (f)

The soundness defects from `#788` on in the slice's two rows, with the smallest witness in the enumerators' terms (Schema size + start or input size).

| Defect | Smallest witness | In scope |
| --- | --- | --- |
| `#870` a step commits a state its Schema refuses after a null onto a required key the start lacks | `{ a: Int }`, `a := null`, from `{}` (1 + 1) | CI (the State law) |
| `#792` a null onto an `UndefinedOr` or optional place stored as null | `{ a: UndefinedOr(Int) }`, `a := null`, from `{ a: undefined }` (2 + 1) | CI, as a step; as `Rec.with`, a term (missed below) |
| `#880` loaded step: a null of the input onto `Int`; a start the Schema refuses | `{ a: Int }`, `a := input.v`, `v: null` (1 + 1); `{ a: Int }` from `{ a: 1e-200 }` (1 + 1) | CI |
| `#814` a null into required `UndefinedOr` and `optionalKey` storage | `{ a: optionalKey(Int) }`, `a := null` (2 + 0) | CI, as a step |
| `#815` a write beneath a null parent | `{ p: NullOr({ a: Int }) }`, `p.a := 1`, from `{ p: null }` (3 + 1) | CI |
| `#793` an admitted `Option.none` reads as present | `{ a: Option(Int) }`, `when isNone(a)`, from `{ a: none }` (2 + 0) | CI |
| `#852` an Effect `Option` read where the Schema declares none | `{ a: Int }` from `{ a: Some(0) }` (1 + 1) | CI for a declared kind; missed for `Unknown` |
| `#909` SQL leaves unwritten what the reference commits | `{ a: optionalKey(Int) }`, `a := null`, from `{ a: 0 }` (2 + 0) | CI (found here) |

Missed by both scopes, and why (what the bound does not reach):

- `#880`'s literal case (`t` outside `Literals(a, b)`): no literal-set kind in the grammar.
- `#892` (`omitsNull` against `absentWrite`, an `Option` nested in a union with an optional key): absence forms wrap a whole kind, never one member of a union.
- `#838` (a nullable conditional written into a field that refuses null) and `#792` as `Rec.with`: the slice writes literals, reads and nulls; it enumerates no terms.
- `#841` (a nested write under a `Row | Option<Row>` parent): no parent is a union of forms.
- `#850`, `#861` (an Effect `Some` with an extra own key or a value getter): the outside atoms hold no accessor and no `Option` with an extra key.
- `#852` for `Schema.Unknown` / `Any`: no such kind.
- `#862` (the prover proves a step `Invalid` at a field it does not write): every state holds one field.

**Done when** every row of the seam map has its bounded-exhaustive test green in CI at the CI scope, each with a mutation per reader (break the reader's use of the kernel) that turns it red, and the nightly scope has run green once.

**Seams** (rule 47). The enumerators are a second reading of each Schema; they draw through `valuesForSchema`, so a Schema the enumerator misreads is a defect in item 29's reader, not a second copy. The scope's sizes are the only knobs, and a change to them is recorded with the result.
