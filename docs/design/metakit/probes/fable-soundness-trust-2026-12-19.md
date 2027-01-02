# Soundness and trust: how far the plan gets, and what it still needs

Reviewer: Fable (Claude, the default model), at the maintainer's request of 2026-12-19 ("use good judgment and not be dumb about it"). Date: 2026-12-19, at `34227066e`.

**What this is.** A judgement of how MetaKit's soundness gets from about 5 out of 10 to as near 10 as is worth reaching, and of how far a user can trust an answer. It tests the coordinator's analysis and its five proposals, says what each costs and catches, and decides. The decisions are [row 294](../decisions/294.md) and [row 295](../decisions/295.md).

**What was read.** `AGENTS.md`; `docs/direction.md`; the plan's map whole (§4, §7, §8, §9); rows 246, 271 (its decision), 272 J, 274, 276 (in part), 280 (parts B, C and the deferred list), 292 and 293 whole; W12 items 70 (its parts), 73 to 77 and W10 whole; `semantics.md` §1 ("What a reader's answer covers") and §2; `inventory.md`'s answering-readers table; `seams.md`'s map; `reviews.md` (the order and the owed list's shape); the open issue list (60 issues), and `#843`, `#852`, `#858`, `#859`, `#862`, `#867`, `#870` and `#880` whole. Nothing was run. The seam map's first rows and the fix-class audit arrived while this was written; §8 says what they changed.

**What was not read.** Rows 267 to 270, 273, 275, 286 and 287 beyond their index lines and the rules they became; items 67 and 69 beyond their titles; the two design reviews of 2026-12-19 beyond their first findings. Where a claim below rests on one of those, it says so.

## 1. The short answer

The coordinator's six gaps are real. Three of its five proposals are right in aim and wrong in form, and the largest gap is one it did not name.

**The gap it did not name.** Rows 292 and 293 remove copies. Every reader will read one absence table, one stage order, and after item 76 one step. That removes the class "two readers disagree". It also removes what has been finding the reference's own defects. `#870` (a step commits a state its Schema refuses) and `#852` (evaluation unwraps an `Option` its Schema does not declare) were found by cross-reader reviews. `#859` was found by a differential law, and its issue says "the reference is the side that is wrong here". Each was found because another reader held an independent copy and disagreed. When every reader reads the kernel's table, a wrong cell in that table is wrong in all of them, and item 74's agreement test passes on it. **After items 73 to 76, agreement shows the readers are consistent. Nothing then shows they are correct.** The plan needs one thing that says what correct is without being the reference.

**The one idea for the rest.** Row 274 already says what a claim is, what evidence is, and that a conclusion has the standing of its weakest premise. Every answer a reader gives has a premise nobody writes down: *this reader agrees with the reference*. Make that premise a claim like any other, with evidence (sampled by rule 24, exhaustive within a scope by item 74, or by construction under item 76), and four of the coordinator's proposals become one record:

- the per-reader soundness statement is that record, printed;
- "prover answers are trusted, not checked" is the record appearing in each answer's trust list (row 274 I), with how the reader is held;
- "a trusted core" is the short list of things that appear in trust lists with nothing beneath them;
- "the surface dilutes the guarantee" is answered because no reader's standing is averaged with another's: each answer says its own.

**Where this gets to.** About 8.5 for the reference, the step and every answer that carries a witness; 7 to 8 for a solver's `True` and for SQL, labelled as what they are. See §6. Ten is not on offer in TypeScript: the link from any model to the code that runs is a test, whatever the model is written in.

## 2. The coordinator's analysis, point by point

| # | Its claim | Verdict |
|---|---|---|
| 1 | No per-reader statement of what an answer claims | **Right.** The parts exist and are scattered: the relation (row 273), the domain (`covers`, `semantics.md` §1), the platform boundary (row 246), the test that holds the reader (`inventory.md`), what an answer trusts (row 274 I, unbuilt). No one place says them per reader in words a user reads |
| 2 | The reference is a single point of trust that nothing checks | **Right, and understated.** Rule 19 (a test per sentence of `semantics.md`) is its only hold, and those tests are examples. Four open defects are the reference's own (`#852`, `#859`, `#867`, `#870`). Rows 292 and 293 make this worse while fixing the other thing (§1) |
| 3 | Bounded-exhaustive agreement is still bounded | **True, and the smallest of the six.** Every soundness defect read for this review has a witness of one field, one null or one adversarial number. The bound matters where an answer depends on depth or length, and item 76 is what answers that: with one generic step, agreement on all terms follows from agreement per operation by induction. What is missing is that the scope is not calibrated against the record, and the induction is not written down (§4.3) |
| 4 | Prover answers are trusted, not checked | **Half right.** A `False` is checked: its witness replays, and row 274 C makes it final. A `True` is unchecked at the moment it is given. But the nine open false proofs (`#834` to `#836`, `#838`, `#840` to `#842`, `#861`, `#862`) are faults of MetaKit's encoding, not of Z3. A proof checker would have passed every one, because the proof of the encoded formula was valid. Row 271 (each lowerer checked against the reference) is the right fix and is decided. What is missing is a check on the user's own claim (§4.4) |
| 5 | Some readers rest on things MetaKit does not control | **Right.** JavaScript's intrinsics are settled (row 246: the boundary is stated, and `lockdown()` is the answer). The SQL engines are not: nothing names which engines and versions the agreement was tested on, and `#855` (a `char(n)` column, an array not based at 1) is a table MetaKit did not declare. Effect's Schema is a third dependency of this kind and the analysis left it out |
| 6 | Nine readers and growing dilute any guarantee | **Right as a risk, wrong as a count.** The number of readers does not weaken a guarantee stated per reader. What weakens it is one sentence ("each reader gives the reference's answer or refuses") said of readers held in very different ways. Rule 33 already stops a new reader answering before its test exists |

Its estimate, 7 to 8 after items 73 to 77, is fair for agreement between readers. It is too high for correctness of the reference, which those items do not touch.

## 3. The coordinator's proposals

### 3.1 A soundness statement per reader: adopt, as data

Right, with one change: it is not a document. A paragraph per reader in `semantics.md` goes stale the way every such paragraph has ("claims the code does not keep", `AGENTS.md`). The statement is a value each answering reader exports, and the documents print it:

- what it answers and under which relation (row 273: Exact, an upper bound, a lower bound);
- the domain the answer is about (`covers`, or the reader's narrower one);
- what it rests on that nothing checked (row 274 I's list: a solver and its encoding, a target's runtime, declared laws);
- **how the reader itself is held**: by construction (an instance of item 76's step), exhaustive within a named scope (item 74), sampled with a seed and a count (rule 24), or not held (then rule 33: it refuses).

The last line is new. The rest is row 274's evidence record applied to the reader. *Cost:* one record per reader (about thirteen), a test that the answering-readers table and `semantics.md`'s table equal the records, and one plain section in `semantics.md` now. A day or two after item 70 part (d) exists; the section is written today. *Catches:* a stated guarantee stronger than its test, which is how `#880` and `#875` lived in readers no rule held (row 292, point 2). *Carried by:* item 70, new part (h). No new item.

### 3.2 A second, independent small reference; later a Lean model: adopt the first in a smaller form, defer the second

**Property laws or a second reference?** Both, in that order, and neither in Lean yet.

*Laws against outside oracles* are the cheap half. A law states what must hold without saying what the answer is: a committed state passes `Schema.is`; a value written and read back is the value; a refusal decides before null; `Opt.match` is Effect's `Option.match` after `Option.fromNullOr`. The oracle is Effect or plain JavaScript, never `evalNode`. `semantics.md` already states most of them as sentences, and rule 19 already owes each a test. Run over item 74's enumerators they hold on every small input and not on an example. `#870` breaks the first law from a start state the enumerator draws (item 74 (a): "from every start state, valid and not"); `#859` breaks it too. *Cost:* one to two days once item 74's enumerators exist, since the laws are rows of the same test with the reference as their only reader.

*Laws do not determine the answer.* `#852` breaks no law that is easy to state: evaluation gave *an* answer where it should have refused. To catch that class something must say which answer is right. That is a second evaluator, and the question is how small it can be and still be worth having. The proportionate form:

- **A specification step, in `test/`, never shipped.** It implements what no other independent implementation covers: the order of evaluation and refusal, null against refusal, reading a held value by its declared form, and a step's stages. It is written from `semantics.md` alone, by a builder told not to open `ops/eval.ts` or `transition*.ts`, in the plainest style there is: no cache, no laziness, no plan compiled ahead, Effect's own `Schema` functions for every Schema question.
- **It borrows each primitive operator's `impl`.** The 47 operators' arithmetic is already checked against two independent implementations, SQLite and PGlite (`conformance.test.ts`), and against the solver's theories. Writing them a third time would triple the cost and catch little.
- **It must not import the kernel's tables** for the concepts it covers. The seam-map test checks this the other way round from every other column: for the spec, importing the kernel is the failure.
- **It joins item 74 as one more reader.** A disagreement is settled three ways: the reference is wrong (a defect), the spec is wrong (fixed), or `semantics.md` did not decide the case (the document is fixed, and that is rule 19 doing its job).

*Cost:* three to five builder-days for about 500 lines, plus triage of what its first run finds, which on the record will be several real defects. Then a standing cost: a change to the kernel's meaning is made in three places, the document, the spec and the reference. That cost is the point, and it is bounded by the kernel staying small (W3 step B5).

*Is this a second evaluator, which rule 8 forbids?* Rule 8 forbids a second evaluator in the product, where two would drift unseen. This one exists to be compared on every small input on every commit, and ships nowhere.

**Lean.** The proposal has two steps and they are not the same kind of thing.

| Lean step | What it would give | Cost | Verdict |
|---|---|---|---|
| A model of the scalar profile (`safe-int-k3@1`), run against the corpus | A second reference for scalars, three-valued logic and refusal order | One to two weeks; a Lean toolchain in CI | **Declined, as row 272 J did.** The defects are not there. SQLite and PGlite already are independent implementations of it |
| The absence table, the hold plan and the stage order as Lean definitions, with the laws as theorems | Proof of the laws over the tables | Three to five weeks, and a Lean model of the Effect Schema fragment the tables read, which would be our belief about Effect and is itself unchecked | **Declined.** The tables are finite. Checking every cell on every small Schema (item 74, with the laws above) is already a proof of a finite statement. Lean adds nothing a finite enumeration lacks, and adds a model of Effect to get wrong |
| Item 76's generic step in Lean, with the theorem "if each operation of a value domain is sound against the concrete one, the step over that domain is sound for every term" | The one statement enumeration cannot reach: all depths | Three to six weeks, after item 76 is built and its domain interface has stopped moving | **Deferred, with a condition.** This is the step worth having. Its paper form is a page of ordinary induction and belongs in item 76's design note now (§4.3) |
| The TypeScript proved against the Lean model | The model's theorems true of the code | Not available at any cost: there is no verified semantics of TypeScript or of Effect to prove against | **Not on offer.** The link from any model to the running code stays a test. This is why a Lean model is a second reference with theorems attached, and why the TypeScript spec gets most of its value at a tenth of the cost |

*Reopens the third step:* item 76 built and its domain interface unchanged through one release; or two defects in the reference whose smallest witness lies outside the nightly scope by depth or length, which would be evidence that small inputs do not predict large ones here. Row 272 J's first condition (item 67 landed) is withdrawn: after item 67 the hold plan is a finite table, and a finite table is established by enumeration.

### 3.3 Prover evidence checked by a small independent checker; unchecked answers ranked "tested": reject both, adopt a different check

*A proof checker* is aimed at the wrong fault. It checks that the solver's proof proves the formula it was given. Every false proof on record came from the formula being the wrong one (`#843`: "the encoding must retain every admitted execution"). Row 280 C already declined a certificate language for a different reason; this is a second one. Row 271 fixes the encoding one lowerer at a time, each held to the reference.

*Ranking a solver's `True` as "tested"* would undo row 274. That row has no single scale ("nothing ranks methods on one scale"), and a `True` demoted to *tested* would be refused by the default the same row sets (`minAssurance: 'proven'`, part H), leaving the prover with no admitted answer. Row 274 I already has the right place: the answer is *proven*, and its trust list names the solver and the encoding. Row 295 adds how that encoding is held to the entry, so a policy can ask for "proven by a reader held exhaustively" where it matters.

*What is worth adding:* **a `True` about every value of a Schema is replayed before it is returned.** The prover enumerates the small values of the claim's own domain (item 74's enumerators, filtered by `covers`, with rule 24's adversarial atoms) and runs the reference on each. A value that fails the goal is the answer: a witness that replays, final under rule 46, with the disagreement reported as a defect of the encoding. Rule 24's test already does exactly this for generated terms in CI. This does it for the user's term at the user's site, with the same function. On the record it would have caught most of the open false proofs where they were given: `#835` (a NaN in a literal: any environment), `#834` (`Some(Infinity)`: an adversarial atom), `#838` (a conditional's null branch: one small state), `#836` (any environment). *Cost:* a bounded number of reference runs per `True`, milliseconds against a solver call; one to two days to build on item 74's enumerators; a design review first, because it changes what the provers return. It establishes nothing (sampled evidence never does); it can only refute.

*Also adopted, from `#858`:* a version that stored evidence is filtered by is tied to the code that can change an answer, so twenty soundness fixes cannot leave `+prove@2` serving proofs from encodings since found wrong. Row 274 E's "a changed checker is filtered" is only as good as that number. §8 says how far this is built and where it is still open.

### 3.4 A named trusted core, everything else advisory or refusing: adopt the name for something else

As proposed it has two faults. "Advisory" is a second standing beside row 274's five, which is the second way to say one thing. And a two-way split is how the rest stops being cared about: a wrong `True` from an "advisory" reader is still a wrong `True` in someone's build.

What the proposal is reaching for is real, and it is two separate things:

- **The base: what every answer rests on with nothing beneath it.** The reference (`evalNode`, `evaluateStep`); Effect's Schema at the pinned version; the JavaScript platform, unmodified (row 246); for a solver's answer, Z3 and the encoding; for SQL, the engine. This list is short, it is written down once, and each entry says what holds it (§5). The aim is that it gets smaller, not that things are sorted into it.
- **The standing a consumer requires.** Rule 45's last sentence and rule 46 already say a consumer states the bracket and the standing it needs, and refuses by name below it. A rewrite, a change plan's *Keep*, a `CHECK` standing in for a runtime check, and an authorization each act on an answer; each names the standing it takes. An answer below it is refused where it is used. That is "advisory" with no new word: an answer nobody is permitted to act on.

No reader is outside the audit. W10's bar applies to every answering reader whatever its standing.

### 3.5 An exit bar: W10 by two model families, no High twice, CI green throughout: already covered, with one addition

W10 as written is stronger than this: three auditors, one per family, one reader per run, repeated on what changed until a round finds no High and no Medium, with a rule that three rounds still finding them means a design problem and not a list. "CI green" is rule 25. A second clean round by the same means would add cost and little evidence.

What W10 lacks is the evidence that does not depend on a reviewer's attention on the day. Added to its soundness line: the spec step and the laws agree with the reference at the nightly scope; every answering reader's record says how it is held, and none says *sampled* where a consumer in the repository acts on its answer; no open issue is a wrong answer from a reader inside its stated domain.

## 4. What is missing from the analysis

1. **Consolidation removes the independent check** (§1). This is the reason for row 294 and rule 1's new sentence.
2. **The first three points on the scale cost nothing new.** About thirty open issues are known wrong answers (`#832` to `#870`). No mechanism raises soundness while they are open, and the soundness lane already owns them. The additions here run beside that lane, on other files, and do not come before it.
3. **The bound becomes an argument only if item 76 states its laws.** A generic step over a value domain makes "every term" follow from "every operation" by induction on the term, but only where each domain's operations are stated as laws against the concrete domain (an interval contains every value it stands for; a solver term has a case for every outcome, row 271) and only where the combinator is one the induction goes through (row 273's variance: `not` is not monotone). Item 76's note owes that argument and the list of positions where it fails. Without it, item 76 removes copies and proves nothing about depth.
4. **The scope is not calibrated.** Item 74 sets its sizes "so the test runs in seconds". The sizes should also be checked against the record: each soundness defect since `#788` with the size of its smallest witness, and the ones outside the nightly scope listed with why. That list is the honest statement of what "bounded" misses, and it is half a day's work.
5. **Effect's Schema is in the base and is not pinned in any claim.** Row 246 found the step's guarantee depends on Effect's parser cache and parse options. An evidence record should name the Effect version among what it trusts, and the enumerated tests are what a version bump is judged by.
6. **A checker's version that does not move** (`#858`) makes stored evidence untrustworthy however good the checker becomes.
7. **Recalling a wrong answer after a release** (a published list of checker versions known faulty, read by the store's filter). Deferred: nothing is released. *Reopens:* W8 step 4.

## 5. What a user needs to trust, and what the documents should say

A user does not need a score. They need three sentences per answer, and the same three in the documents:

1. **What it is about.** Every value the Schema admits in its declared form (`covers`), from a step whose platform was not modified while it ran.
2. **How it was reached.** Run (the reference), found and replayed (a `False` with its witness), proved in an encoding (a solver's `True`), computed again on demand (the Abstract checker), compared on a tested set of engines (SQL), or walked to the end (a finite machine).
3. **What it rests on.** The base entries behind it, and how the reader that gave it is held.

The base, and what holds each entry:

| Entry | Held by | What is left to trust |
|---|---|---|
| The reference: `evalNode`, `evaluateStep` | Rule 19's sentence tests; the laws against outside oracles and the spec step on every small input (item 78); the mutation specs | Inputs past the scope where depth or length matters; a mistake `semantics.md`, the spec and the reference share |
| Effect's Schema | The pinned version; the enumerated tests on every bump; row 246's hardening | Effect's own defects inside the pinned version |
| The JavaScript platform | Row 246: the boundary is stated; `lockdown()` for code that may modify intrinsics | The engine itself |
| Z3 and the encoding, for a solver's `True` | Row 271 (each lowerer held to the reference); item 74 at small scope; the replay of each `True` on its own domain; a version computed from the encoding | A fault with no small witness; Z3's own defects |
| The SQL engine, for lowered SQL | A named matrix of engines and versions run in CI; the columns being the ones MetaKit's lowering declares | Any engine, version, collation or column type outside the matrix: no claim is made |

**SQL gets a different kind of guarantee, and should say so.** The core's claim is "the reference's answer, or a refusal". SQL's claim can only be: *on a table whose columns have the types MetaKit's lowering states, on the engines and versions in the tested matrix, the SQL gave the reference's answer on everything tested, and refuses what it does not lower.* Its standing is *tested* by nature and never *proven*: the engine is not ours, and the agreement is a comparison of two programs. The matrix is data (engine, version, how CI runs it; today SQLite and PGlite 0.5.11), an evidence record names the engine among what it trusts (row 274 I already has "a target's runtime"), and a table MetaKit did not declare is outside the claim until its column types are checked against what the lowering assumes. This is W6 step 3's target contract with one more line, not a new workstream.

## 6. Where each reader ends

These are judgements, not measurements. "Today" counts the open issues. "At the gate" is stage 1's gate with rows 288 to 295 and items 73 to 75, 77 and 78 done and item 76 designed. "After item 76" is with the generic step built, which the plan puts after the gate.

| Reader | Today | At the gate | After item 76 | What an answer rests on at the end |
|---|---|---|---|---|
| Evaluation and the step (the reference) | 6: four own defects open | 8.5 | 9 | The spec and laws on every small input; Effect; the platform |
| A `False` with a witness, from any reader | 8 | 9.5 | 9.5 | Only the reference: it is replayed in the run that reports it |
| The compiled step, the loaded bundle | 4: `#850`, `#851`, `#853`, `#880`, `#887`, `#889` | 7.5: held exhaustively at small scope, still a separate implementation | 9: the reference specialised, not a copy | The reference; the partial evaluator |
| Residualize, judge, `Transition.can` | 5.5: `#869` | 8 | 9 | The reference, which they call |
| The Abstract checker's `True` | 5: `#838` to `#841` | 8: deterministic, computed again on demand, replayed on its own domain | 8.5 | Its transfer functions, each held per operation |
| The Z3 prover's `True` | 3.5: nine false proofs open | 7.5 | 8 | Z3; the encoding (row 271); the replay. Never above 8 without a checked proof of the right formula, which nothing offers |
| Policy checks, `Pairs.commutes`, `Change.plan` | 5 to 6 | 7.5: a *Keep* or a commute inherits its weakest premise, and after row 274 H a sampled law no longer licenses one | 8 | The prover or the linear decider beneath; declared laws, named |
| SQL: SQLite, Postgres, Drizzle | 4.5: `#855`, `#856`, `#863` to `#865`, `#871` | 7 on the matrix, on MetaKit-declared columns | 7.5 | The engine. *Tested*, and labelled so. No claim outside the matrix |
| The artifact decoder, the history codec | 5: `#875`, `#886`, `#890` | 8.5: decoded, then checked; forms only from a Schema (item 75 (a)) | 9 | The reference; the Schema check |
| A finite walk that says *complete* | 7 | 9 | 9 | The reference, re-stepped by the closure check (row 276 E) |

**Overall.** About 8.5 at the gate for what stage 2 builds on: the step, its checks, and any answer with a witness. About 7.5 for a solver's `True` and 7 for SQL, each saying so in its record. The last point and a half is a verified semantics of the language MetaKit is written in, which does not exist.

**Trust** is a different number and can be higher than soundness: a user can trust an answer exactly as far as it says it can be trusted, once every answer says so. That is what rows 294 and 295 buy for little work, and it is the part of this that reaches users first.

## 7. What it costs, and the order

| Part | Row | Carried by | Cost | When |
|---|---|---|---|---|
| The plain section in `semantics.md` | 295 | this change | done | now |
| The base, written down; the SQL matrix as data | 295 | item 70 (h); W6 step 3 | half a day | now, adding no code |
| Laws against outside oracles, on every small input | 294 | item 78 (a) | one to two days | with item 74's first slice |
| The scope calibrated against the record | 294 | item 74 (f) | half a day | with item 74's first slice |
| The spec step | 294 | item 78 (b) | three to five days, then triage | after rows 288 to 291 land, before item 75 (b) moves a concept onto a table, and before item 76 is built |
| The induction and each domain's laws | 294 | item 76's design note | part of a note already owed | with the note |
| A `True` replayed on its own domain | 295 | item 70 (i) | one to two days after a design review | soundness lane, after item 74's enumerators |
| The referee on the kernel, with its two laws (§8) | 294 | item 78 (c) | one day | first |
| Every version key tied to its code (`#858`, `EVALUATION_VERSION`) | 295 | the lane that holds it | one day | first |
| A reader's record, and the tables checked against it | 295 | item 70 (h) | one to two days | after the gate, with item 70 (d) |
| W10's soundness line | 294 | W10 | none until W10 | at W10 |
| Lean, the generic step | 294 | deferred | three to six weeks | on its reopening condition |

Nothing here moves a stage's gate later than rows 292 and 293 already did. The spec step is the only new build of any size, and it runs in the soundness lane on files nothing else holds (`test/spec/`).

## 8. What the seam map and the fix-class audit changed

Two inputs arrived while this was written: the seam map's first three rows (`bb2852284`) and the [fix-class audit](./fix-class-audit-2026-12-19.md) of 61 fix commits (`2bc77d8eb`; its lines on `sameAnswer` and `EVALUATION_VERSION` were read, and `ops/sameAnswer.ts` itself). They confirm §1 and move two things to the front.

**Where trust is weakest is not a reader. It is the two things every reader's evidence passes through.**

1. **The referee.** `sameAnswer` decides whether a reader agreed with the reference in every conformance and law harness. It is `Object.is`, or two zeros, or Effect's `Equal.equals`: not the kernel's equality, and nothing tests it. Every "held" in the answering-readers table is held through it. If it calls two different answers the same, that disagreement has never been seen by any test. This outranks everything in §7, because item 74, the laws and the spec step would all be judged by it. Row 294 H: move it onto the kernel and give it two laws of its own.
2. **The version keys.** `EVALUATION_VERSION` has not moved through four commits that changed evaluation's answers, and it keys stored proofs. A store can serve an answer computed by an evaluator since found wrong. A correct reader then returns a wrong answer from its cache. Row 295 E is widened from the prover's version to every such key.

Both come before anything that counts agreement or reuses a stored answer.

**The coordinator's proposals from the map:**

| Proposal | Verdict |
|---|---|
| Pull item 76 forward now | **Half.** Its note is due now: its condition (item 73's first rows) is met. Of its build, *compiling and loading as specialising the reference* may come before the gate, since that is where four of the copies are and it publishes nothing, if the note shows the specialised step keeps today's lowered form inside the budgets. The provers and SQL as value domains stay after the gate: a rebuild of the readers with the most open defects, while those defects are open, is two moving things at once. And by rule 1's new sentence the specialising waits for the spec step to cover the step's stages: it is exactly the change that removes the last independent copy |
| `#880`'s interim fix designed as what item 76 replaces | **Yes.** The smallest change that makes the loaded step refuse what the reference refuses, written to be deleted |
| `#891` onto one `covers` | **Yes, and row 295 D needs it.** A prover replayed against its own copy of the domain is tested against itself |
| `#890`: derive the wire from the `Why` union | **Yes.** Item 75 (b); no row needed |
| Item 74's first slice at the cells with copies first | **Yes.** Item 74 (d) already names them; the order within it is compiled, loaded, prover |
| Finish the map's other rows before trusting it | **Yes,** and the equality row first, because the referee is in it |
| The own-copy count as a progress number | **As a debt number only.** It falls when a copy moves onto the kernel, which makes the readers more alike and says nothing about whether the kernel is right |
| Say plainly that the map detects by pattern | **Yes.** The guarantee is item 74 with item 75, and item 78 for the kernel itself. Row 294's Seams section says so |

**What the audit says about fixes.** Twenty of 61 fixes were instance-only and two removed a class by construction. That is a statement about process, and item 77's gate and `AGENTS.md`'s "remove the class" own it. It adds one thing here: a number for "how sound" should not count closed issues, since a third of the closures left their class open. §6's "today" column is too kind by that much.

**The order, revised.** (1) The referee and the version keys. (2) The open wrong answers, in the soundness lane as before. (3) Item 74's first slice at the compiled step, the loaded bundle and the prover, with the laws and the calibration as rows of it; the map's remaining rows beside it. (4) The spec step. (5) Item 76's note now, and its specialising half built after (4). (6) The replay of a `True`, after `#891`. (7) The rest after the gate.

## 9. What this review did not establish

- That the spec step can be written in about 500 lines. The estimate is from the kernel's size as `semantics.md` §4 states it, not from a probe. Item 78's first part should stop and report if the stages alone pass 800.
- That the replay of a `True` fits the provers' time budgets on a large state Schema. The count is capped; the design review should ask for the measured cost on W11's builds.
- The per-reader numbers in §6. They are a reading of the issue list and the plan, and will be wrong in places.
- Whether `Conformance.valuesForSchema` enumerates in size order today, which item 74 (b) and the replay both assume.
