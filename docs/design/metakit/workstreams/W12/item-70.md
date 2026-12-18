# W12 item 70: What a derived thing guarantees, and what justifies relying on it

An item of [workstream W12](../W12.md) of [the MetaKit plan](../../../metakit-PLAN.md), cited as "W12 item 70". The workstream's needs and its closing done-when are in its index.

**Status (2026-12-18).** Not started. Added by the Fable review of `#844` ([report](../../probes/fable-rfc-844-2026-12-18.md)); decided in [row 273](../../decisions/273.md) (the relation) and [row 274](../../decisions/274.md) (the claim and its evidence). Both rows owe a design review before any code. Nothing was built.

**The claim.** One expression gives a form hint, a database constraint, a solver answer and a maintained value, and each of those owes its consumer something different. Two values say what: the *relation* a derived thing has to its source (a direction, Exact, Over or Under, and a named observation), and the *claim* a piece of evidence is about (a subject, a relation, assumptions and a domain, under a content key). Rules 45 and 46 are the parts every reader keeps.

**Why an item of its own.** The relation is read by item 9's pipeline and report, the law of item 61 (f), `Expr.rulesOf`, `Sql.toCheck` and W9's edges. The claim is read by the provers, item 16's walk, item 54's store and W9's obligations. No one of those owns either value, and each spells its own today (row 273 F lists six directions; row 274's *Why* lists four taxonomies of method).

## The parts

- **(a) The design note** (`docs/design/metakit-claims-DESIGN.md`), now. It writes rows 273 and 274 out on the account fixture (row 272 A): the invariant `0 <= reserved && reserved <= balance` read as a form's rules, a `CHECK`, a proof and a kept available balance, with the relation each one has and the claim each piece of evidence is about; the composition table with variance; the five transfer rules with the code that performs each today; and the count of modules each row moves. Then the two design reviews, the types review and the security review the rows name.
- **(b) One law, counted** (with item 61 (f), whose probe found the function; row 273 E, row 272 D). The comparison of the one law function is a relation, `Law.sound` is its Over case, and its result is a counted value: zero checks is not a pass, and neither is a class row 210 C says must be reached and was not. The proposal item 61 (f) holds for `Conformance` takes this before its own design review, so the function is reviewed once.
- **(c) The relation on artifacts** (row 273 D and F), after the gate. The census test first, listing the six sites; then each site moved onto the one type or listed with the question it alone answers.
- **(d) The claim key and the evidence record** (row 274 A, B, E and F), after the gate: `evidence@3`, obligations merged by claim key, the method union, the five transfer rules as *derived* evidence with their generated tests.
- **(e) Combining the prover's tiers** (row 274 C; row 271 E), in the soundness lane with row 271's build. It changes an answer and no surface, so it does not wait for the gate.
- **(f) One translation validated** (row 272 F), after item 65's reader review and row 271's build: the equivalence reader asked of a rewrite's input and output, its answer evidence about that pair. The first rewrites are constant folding and branch simplification; reassociation is the negative case, since `(a + b) + c` and `a + (b + c)` refuse on different inputs in the safe range; `x * 0` to `0` is the other, where `x` may be null or refuse.

- **(g) `verified` admits established evidence by default** (added 2026-12-18 from `#848`'s review; row 274 H, row 279 D), in the soundness lane after row 274's design review, since it changes an answer. `EvidenceAssurance` and its numeric rank (`ops/lawsForeign.ts:14-19`) join the method union and lose the rank. `RewritePolicy.verified(evidence)` stops admitting `tested` by default; a policy that accepts sampled evidence is chosen by name. First the note finds what produces `proven` for a custom operation today; if nothing does, a derived operation's law proved from its body comes first. *Done when:* a kept fold over a custom operation with only sampled laws rescans, and updates under the named sampled policy or a proved law; `Transition.commutes` answers `Unknown` with its walk obligation in the first case; a census finds no comparison of assurances by number; the changelog says how to keep today's behaviour.

## Done when

- The note exists, its reviews have run and their findings are answered in rows 273 and 274.
- A necessary condition passed to an enforcing API fails to compile on that line, in a type test with an inline literal input, and a decoded artifact with the wrong relation is refused by name.
- The composition table is a test: each cell, each variance, and a pipeline of Over then Under that is refused naming the pass that lost the relation.
- The census of directions holds the six sites and fails on a planted seventh (rule 32).
- `Law.same` over a pass that declines every case does not succeed (the probe of 2026-12-18 shows it does today).
- For one claim, a replayed counterexample beside a `True` answers refuted and reports the disagreement; `#824` is the first case.
- (Added 2026-12-18, `#849`; row 274 D rule 6 and part I, row 273 G.) The transfer rules are six, the sixth a method on its premises (the fold on parts). Every piece of evidence lists what it trusts and derived evidence the union of its premises' lists; evidence from a deterministic tier is rechecked by running the tier. A clean `verify` (an empty store, a stated policy) gives the warm run's conclusions after each of: an edit, a removal, a renamed binding, an assumption changed under the same name, a changed null encoding, a restored stale store and an interrupted write; a difference never licenses the stronger conclusion. A proof over quantities 1 to 100 serves 1 to 20 and not 1 to 200; a witness serves a narrower domain only if it lies in it. `Prove.implements` names the direction of each guard obligation, and an implementation more permissive than the one it replaces passes availability and fails the policy's direction, by a test.
- Each of the six transfer rules has a generated test, and a conclusion prints its premises.
- Stale evidence is not found after a change to a premise, and is found after a rename and after an edit to a doc comment.
- Mutations for each of the above, in one spec per part.

*Needs:* rows 273 and 274's design reviews before (b) to (f). The W1, W2 and W4 gate for (b), (c), (d) and (f). The soundness lane (§8 entry 2) for (e), whose files it holds. Item 65's reader review and row 271's build for (f). *Tier:* judgement for the note and the types; ordinary for the moves.

*Reviewed* ([kinds](../../reviews.md)): the reviews rows 273 and 274 name; bout, mutations and Jev on each part with a published signature; a reader review of the one law once it holds every law the four hold today.
