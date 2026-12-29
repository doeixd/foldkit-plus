# W12 item 74: Agreement on every small input

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 74". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-29).** In progress. The learning law (h) is built (`841f4ca4c`). First slice (d) built, with (a) to (c) and (f) for its two rows; (e) built for three more rows (a value's read forms, refusal and its order, numeric and text portability), with (f) for them (below). Equality waits on `#904`; key identity and redaction remain. Decided in [row 292](../../decisions/292.md) C; amends rule 24.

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

## (e) Three more rows, as built (2026-12-20)

A value's read forms, refusal and its order, and numeric and text portability. The harness the first slice had inline is shared (`test/support/smallAgreement.ts`: the answer, the referee's verdict, known entries, the report); the term readers are `test/support/termAgreement.ts`, the term enumerators `test/support/smallTerms.ts`, the step machines of the two rows that reach a step `refusalSteps` and `portableSteps` in `test/support/smallMachines.ts`. Each term row is its own file, so CI runs them side by side: `small-agreement-read-forms-<part>.test.ts` (one file each for the evaluators, the provers and the databases, `test/support/readFormsSweep.ts`), `small-agreement-refusal.test.ts`, `small-agreement-portability.test.ts`; the step halves are two more tests in `small-agreement.test.ts`. The nightly job (`.github/workflows/nightly.yml`) runs them all.

- **What is enumerated.** *Read forms:* a field of every kind (the slice's, with `Unknown` and a record with no required field, the two a `'value'` read meets, and a keyed list) in every absence form and pair, at the top or in a record `p` held in each form, read by the path its Schema gives (`'option'`, `'value'`, `'exact'`) and by a path that carries none (`'storage'`), bare, under `null.isNull`, `null.coalesce`, `eq.is` and `arr.count`. *Refusal order:* calls of two operands each of which may refuse for a reason of its own (`unsafe-integer` past the safe range, `non-finite` from NaN or an infinity, `unportable` from a NUL, `unmatched` from a `Match` with no fallback, `ill-typed` from an environment outside the Schema), under `num.add`, `ord.lt`, `eq.is`, `str.concat`, `bool.and`, `bool.or`, `null.coalesce` and `If`; as steps, two writes refused by one input, a guard and a write computing the same refused sum, and a write the written check refuses listed before one whose value is refused. *Portability:* the atoms `leafCandidates` gives (NaN, `-0`, the infinities, the safe-range ends and past them, a NUL, a lone surrogate) at a field, a literal, an `Option`'s value, a list's element and a record's entry, bare and under arithmetic, order, equality (`eq.is`, `eq.in`, `eq.among`), `str.len`, `str.concat` and a `Match`; as steps, in the start, the input, a written value and a guard. `failed`, `unsupported` from a foreign call, `duplicate-key` and `ambiguous` are not enumerated: no term of the grammar raises them (a foreign operation, a keyed write, a kept view), and `unsupported` at a read is the read-forms row's.
- **The term readers.** The loaded term (`Interpreter.prepare`) as built and as received as JSON; `Compile.expr` handed the held form; `Expr.residualize` and `Expr.judge` with nothing, the first field and everything known; `Abstract.checkInvariant` and `Prove.invariant` of a boolean term and of "the term has a value" (which a refusal anywhere in the domain makes false), every `True` replayed at each environment in the domain and every `False` at its witness; SQLite and Postgres (`toValue`, and `toWhere` of a boolean) on a table of the environments whose fields a column gives back as written (a STRICT SQLite table, typed Postgres columns), a refusal being NULL or an error. Outside the domain of an answer a reader is held only where evaluation refuses the value at the read (`at: 'path'`), as `semantics.md` ("What a reader's answer covers") says.
- **Scopes.** CI: read forms Schemas up to size 3, refusal terms up to 3 calls, environments up to size 1, the solver 100 ms a goal. Nightly: read forms size 4, refusal terms 4 calls, environments size 2, the solver 2 s. The solver's time per goal was most of a sweep's; at 100 ms it answers what it answers at 300 ms (164 against 165 replays on the refusal row) in half the time.

| Row | Scope | Definitions | Runs | Time (one machine, files side by side) | Result |
| --- | --- | --- | --- | --- | --- |
| Read forms | CI | 688 | 9,907 | 23–50 s | complete within scope; #913, #914, #896 known |
| Read forms | nightly | 1,843 | 37,236 | 47–54 s | complete within scope; the same three, green |
| Refusal order, terms | CI | 253 | 8,602 | 13–20 s | complete within scope; green |
| Refusal order, terms | nightly | 271 | 80,758 | 73 s | complete within scope; green |
| Portability, terms | CI | 231 | 967 | 13–19 s | complete within scope; green |
| Portability, terms | nightly | 165 (before `eq.in`, `eq.among`) | 1,164 | 10 s | complete within scope; green |
| Refusal order, steps | CI / nightly | 3 | 1,260 / 7,740 | 0.5 s / 2 s | complete within scope; green |
| Portability, steps | CI / nightly | 11 | 2,100 / 2,100 | 1 s / 1 s | complete within scope; green |

Answers per reader at the CI scope (declines by name in brackets): read forms: loaded 3,754 and 2,010 received (326), `Compile.expr` 1,891 (397), residualize 11,024, judge 2,696 (3,127), Abstract 2,265, Prove 2,703, SQLite and Postgres 2,384 each (266); portability: loaded 464 and 428 received (36), `Compile.expr` 385 (31), residualize 1,392, judge 553 (209), Abstract 231 (171), Prove 299 (103), SQLite 474, Postgres 488 (86 each); refusal order: loaded 3,230 each (63), `Compile.expr` 3,230 (63), residualize 12,903, judge 3,179 (1,921), Abstract 170 (343), Prove 243 (270), SQLite 2,775, Postgres 2,960 (168 each); as steps, `Compile.transition` 1,070, the loaded bundle 418 each (the step with a checked `b` declined: a slot carries no check), each prover's one `True` replayed.

**Findings, by class** (each a known entry that must keep reproducing):

- `#913` (new): `covers` admits an Effect `Option` at an `Unknown` place, which the `'value'` read refuses; `Compile.expr` answers there, and both provers prove "`null.isNull(a)` has a value" over it. 140 runs over 20 definitions at the CI scope (70 compiled, 35 each prover).
- `#914` (new): the prover's `False` witness drops a present record that holds no field, so it replays as the key left out. 4 definitions at CI, 26 at nightly (nested `p`, `p.a`).
- `#896` (comment): SQL lowers `null.isNull` of a path with no Schema as a column of its own name; a record has none, so both databases raise an error where evaluation answers. 148 runs over 7 definitions at CI.

Refusal order and portability agree on every input of both scopes. The rows' *own copy* cells (#898, #899) are copies held to the kernel here, not found wrong.

### Calibration of (e) against the record (f)

| Defect | Smallest witness | In scope |
| --- | --- | --- |
| `#852` an Effect `Option` read where the Schema declares none | `{ a: Struct({ b?: Int }) }`, `a`, at `{ a: Some({}) }` (2 + 1) | CI; for `Unknown` it is `#913`, found here |
| `#793` an admitted `none` reads as present | `{ a: Option(Int) }`, `null.isNull(a)`, at `{ a: none }` (2 + 0) | CI |
| `#817` a path with no Schema reads an `Option` as itself or its payload | `{ a: Option(Int) }`, `storage a`, at `{ a: Some(0) }` (2 + 1) | CI |
| `#907` a residual's refusal names `eq.is` for `eq.in` | `{ v: Number }`, `v in [0]`, at `{ v: NaN }` (1 + 1) | CI; its fix taken back is killed (mutations below) |
| `#819`, `#853` L1 a NUL inside an `Option` passes the compiled equality screen | `{ v: Option(String) }`, `v = ""`, at `{ v: Some("a\0b") }` (2 + 2) | nightly |
| `#823` the prover says `Arr.has` cannot refuse over a list that may hold an infinity | `{ v: Array(Number) }`, "`has(v, 0)` has a value", at `{ v: [Infinity] }` (2 + 2) | nightly |
| `#834` the prover says an optional number is finite | `{ v: Option(Number) }`, "`v + 0` has a value", at `{ v: Some(Infinity) }` (2 + 2) | nightly |

Missed by both scopes, and why:

- `#869` H1 and H3 (a fold's refusal order, a fold source read without its forms), `#805`: the grammar has no fold.
- `#869` H4 (`Node.key` ignores forms, `coalesce(raw, typed)`): no term mixes a typed and a storage read of one place.
- `#875` (decoded forms unchecked): the received reader decodes what the encoder wrote; no tampered artifact is enumerated.
- `#835` (equality of list literals holding NaN): a literal holds one atom, never a list of them.
- `#850`, `#861`: no outside atom is a `Some` with an extra key or a getter (as the slice).
- `#856` (`-0` from an untyped SQLite column): the referee reads `-0` as `0` (`semantics.md`, "Equality"), so a reader giving `-0` for `0` agrees by definition.
- `#864` (SQL's `Arr.at` over a text list and a lone surrogate): no SQL table holds a list column.
- `#866` SS-M1 and SS-R1 (a NUL `Match` label, `Str.len(Rec.get(…))`'s reason): `Match` labels are fixed, and no record holds text.
- `#802`, `#862` (a null divisor in a step, `Invalid` at an unwritten field): no step computes a division, and no step leaves a field it does not write invalid.

### Mutations of (e)

`test/small-agreement-terms.mutations.ts`, one per reader per row, breaking its use of the row's kernel or its own copy, each run against that row's file alone. Killed (22 of 26): read forms by evaluation (the leaf read by shape), `Compile.expr` (no `Option` opened), the loaded term (a path read without its forms), residualize and the judge (a path looked up without its forms), the abstract checker (a field that may hold no value read as always holding one), SQL (a nested place read from a column its path does not name); refusal order by evaluation (`applying` passes on the last refused operand), `Compile.expr` (null before the operands' screen), the loaded `If` (a refused condition read as ill-typed), residualize and the judge (null beside an operand that may refuse), SQL (`null.coalesce` passes a refused operand by), the abstract checker (every number finite); portability by evaluation (`eq.is` and `num.add` unscreened), `Compile.expr` (arithmetic over NaN), the loaded `Match` (a NUL subject looked up), residualize (every read portable), the abstract checker (every number finite), SQL (a NUL text literal written); and the calibration mutation, `#907`'s fix taken back.

Survive, each with its reason in the spec and owed: the prover's two (read forms, portability), since Z3 answers none of these goals within the CI scope's 100 ms a goal (a probe: Unknown at 100 ms, `False` with the right witness at 2 s), so every prover answer at CI is Tier 3's; the prover's step check of `Invalid` (refusal as steps), which no step of the row reaches before the prover answers otherwise; and the judge's portable-read and cannot-refuse tests, which no term of the portability row reaches (residualize's twin is killed). A kill for each at the nightly scope's 2 s, or a term that reaches the judge's rewrite, is owed.

**(h) Learning more never reverses an answer** (2026-12-23, [row 319](../../decisions/319.md) E). For the readers that answer from part of a value (`Expr.judge`, `Expr.residualize`, `can`), over this item's enumerators: take a state with places not known yet, and the same state with some of them filled, both parts of one value `covers` admits and any facts given hold for. The options are the same in both calls.

- A `True` never becomes a `False`, nor a `False` a `True`. A refusal decided early stays that refusal.
- Reducing a term by the first part and then by the rest gives what reducing by both at once gives, compared by evaluating the two on every completion in scope.
- A decided answer that becomes `Unknown` when more is known is a loss. The test lists each with its reason and fails on one that is not listed. One is known (run 2026-12-23): with the fact `x < y`, `Expr.judge` of `every(rows, x < y)` is `True` from the rows alone, `Unknown` once `x` is known too, and `True` once all is. Inside a list's body `ops/judge.ts` and `ops/residualize.ts` ask the facts only about the term with `x` filled in, and no longer about the term as written. Outside a list the same term stays `True`.

The first clause follows from agreement on every completion, which `keyed-judge.test.ts` and others hold for the shapes they draw. It is worth its own test because it needs no reference: it compares two answers of one reader, so it reaches states too large to complete in every way. Each reader has a mutation that turns it red. The test counts the pairs where the first answer was decided, and fails on none.

**Built (2026-12-25).** `test/learning-more.test.ts`, with `test/learning-more.mutations.ts` (one mutation a reader, each taking a place not known yet as known). The values are the term families of (e) (read forms and refusal order up to size 2, portability whole; environments of size 1) and, for `can`, the guarded steps of `smallSteps(2)`, `refusalSteps` and `portableSteps`. A part leaves out record keys and list positions, at any depth, but only the first three of one record or list. About 34,000 decided pairs each for `judge` and `residualize`, with and without facts, and 2,200 for `can`, in about 17 s. No answer reversed. Two reductions gave what one gave on every pair. The one loss is the one above, with facts, in both readers; it needs a rule between two places, which no enumerated Schema declares, so it is a case of its own. Not reached: an absent key known as absent (only `null`, which is outside `covers`, says so), custom operations, folds, and facts beyond what a family's Schema declares.

**Done when** every row of the seam map has its bounded-exhaustive test green in CI at the CI scope, each with a mutation per reader (break the reader's use of the kernel) that turns it red, and the nightly scope has run green once.

**Seams** (rule 47). The enumerators are a second reading of each Schema; they draw through `valuesForSchema`, so a Schema the enumerator misreads is a defect in item 29's reader, not a second copy. The scope's sizes are the only knobs, and a change to them is recorded with the result.
