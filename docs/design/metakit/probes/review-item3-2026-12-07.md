# Review: change plans (W12 items 3 and 21)

A design review and a reader (soundness) review of `@doeixd/metakit/change`, run on 2026-12-07 at `85a064872` by Claude (independent session), which did not build it. Read: [item 3](../workstreams/W12/item-03.md) and [item 21](../workstreams/W12/item-21.md) with rows 197 and 198; `src/change.ts`, `changePlan.ts`, `changeRules.ts`, `changeRows.ts`, `changeShift.ts`, `changeLinear.ts`, `changeShape.ts`, `prove/change.ts`, `prove/evidence.ts`, the `Membership` place in `footprintWalk.ts` and `place.ts`; the tests `item3*.ts` and `item21*.ts`; [the MetaKit UI change page](../../metakit-ui-change-DESIGN.md). No source or test was changed. Every probe was written to `packages/metakit/.rreview-item3/` (untracked) before it ran, one at a time, with `npx tsx` from the package.

## Soundness Highs

### High 1: `Preserved(Linear)` over a field whose Schema holds non-integers but is not a number type

**The claim.** `byRules` answers `Preserved` by `Linear` when the value and its substitution have one linear form, `exact` holds of both sides and the facts show every part in the safe range. Item 3 says the rule is sound "under exact arithmetic only".

**Where it breaks.** `exact` (`changeLinear.ts`) takes a path as exact unless its Schema is a number type: `Path: ({ ast }) => Option.exists(ast, read => !numericAst(read) || integralAst(read))`. A union of float literals (`Schema.Literals([0.1, 0.2, 0.3])`), a `Schema.Enum` of fractions, `Schema.Literal(0.1)`, `Schema.Unknown` and `Schema.Any` are not `SchemaAST.isNumber`, so `exact` holds of them. `formOf` reads any unbound path as a linear term whatever its type. So `(p + q) - q` and its substitution under `q := r` both have the form `1·p`. The plan then depends only on the facts declining to bound these fields.

**Minimal input** (`.rreview-item3/q08-exact-facts.ts`):

```ts
const Tenth = Schema.Literals([0.1, 0.2, 0.3])
const State = Schema.Struct({ p: Tenth, q: Tenth })
const Input = Schema.Struct({ r: Tenth })
const SetQ = Transition.make({ state: State, input: Input,
  apply: ({ state, input }) => [Transition.set(state.q, input.r)] })
// facts: a source that decides a condition by evaluating it on all 27 environments the
// Schemas admit: True where it holds on every one, False where on none, else Unknown.
Change.plan(SetQ, Num.sub(Num.add($.p, $.q), $.q), { facts: exhaustive })
// => Preserved(Linear)
// state { p: 0.1, q: 0.1 }, input { r: 0.2 }: held 0.1, after the step 0.10000000000000003;
// Change.follow returns 0.1. 12 of the 27 admitted steps leave a stale value.
```

These facts are as sound as facts can be: each answer is checked on every environment the Schemas admit. Today's `Abstract.facts` does not bound these fields: probes q04 to q07 and q09 tried literals, an enum, `Unknown`, a branded number and a guard that bounds each field, and all gave `Recompute`. So the hole is latent with the facts the package ships. It opens for any more precise fact source a caller hands in, and for `Abstract.facts` once it learns literal ranges. A plan must be sound for every sound fact source, not only for today's imprecise one. The decider path is safe here, because Z3 reads the literals as reals and found the witness (q05). `Shift` and `Rows` are safe because they require `integral`, which asks for an `Int` check.

**Fix.** Make `exact` positive evidence. A path is exact only where every value its Schema admits that is a number is an integer, read through unions and suspends: an `Int` check, or a literal whose value is an integer. `Unknown`, `Any`, declarations and non-integer literals are not exact. Non-number paths (text, booleans, records) stay exact for `eq.is`, judged by the same walk rather than by "not a number type". In `linear()`, also require `integral` of every read in `subterms(before)` and `subterms(after)`, as `Shift` already does. Add q08 as a case in `item3.test.ts` with its exhaustive fact source, and add a float-literal field to the soundness property's State.

No other claim failed (see "What held").

## Design findings

High
- **D1. The plan's seven tags mix what a runtime does with why, and disagree with the MetaKit UI change page.** A runtime acts in four ways: keep (`Unaffected`, `Preserved`, `NeverAdmitted`), keep while `stable` (`Conditional`), update from the change (`Delta`, `Shift`) and evaluate (`Recompute`). The UI page (§"A change plan") has four answers and treats conditional as "a delta whose rule may answer no change". Item 3 makes it a fifth answer. Item 21 adds `Shift` and `NeverAdmitted` as more peers. Two of these are separate updates where one would do: `Shift` and `Delta` are both "the value after is a function of the value before and the step's change". `NeverAdmitted` is a fact about a transition that is copied into every pair. Recommended: `Plan = { action, evidence }`, with action one of `Keep`, `KeepWhile(stable)`, `Update(Rows | Term)` or `Evaluate(reason)`, and evidence the receipt and its kind. Never admitted moves onto the transition's row in the report. The commit program then reads `action` and never the evidence. This breaks `Plan.$match` callers and the `item3`/`item21` tests (about 40 sites), and shrinks `follow`.

Medium
- **D2. `follow` is not the runtime contract.** It evaluates on `Delta` and `Shift`, which is correct but does not use the plan. It takes no environment, so it cannot apply a `Shift`, which is a second function (`Change.shift`). A runtime must still branch on the tags itself. Recommended: one `Change.next(plan, { held, before, evaluate, rows? })` that applies every action (with D1, four branches) and is the function the commit program calls.
- **D3. `budget` does not bound the solver.** The admission question is asked outside the budget: with `budget: 0`, twenty guarded transitions asked the decider 20 times, and `report.pairs.decider` read 0 (q10). Each question may run for its whole timeout (10 s by default). Item 21's "What bounds it" intends a bound on the solver's work. Recommended: count questions (admission included), or milliseconds, and report admission questions per transition.
- **D4. No plan of a member against another member's change.** The UI page plans a member that reads another member "against the earlier member's change, not against the transition's raw write". `Change.plans` takes expressions over the state only, so a dependent member is planned on its inlined definition, and `Parts` sharing recovers only part of this. Recommended: plan over the members' dependency graph. An upstream `Keep` makes its reads unwritten for the dependents. An upstream `Update(Term)` is substituted as the dependent's change. This is the composition item 24's kept collections need.
- **D5. Two predicates for one domain.** `exact` and `integral` both decide "integer arithmetic", by different tests, and High 1 sits in the gap between them. Recommended: one predicate, positive evidence from the Schema (proposed row A), read by Linear, Shift, Rows and the decider's gate.
- **D6. The types forget the value.** `Plan` is not generic in the value's type. `plans` erases each value to `Expr<State, unknown>`, so `follow<A>(plan, held: A, …)` ties `A` to nothing and a runtime must restate each type. Recommended: take `values` as a record or tuple and return plans mapped over it (`Planned<T, Expr<State, A>>` per entry).

Low
- **D7.** The stored proof key omits the `supplied` Schema, which a question will read once the lowering accepts `supplied` (today it is refused: q02). The key includes `timeoutMs`, which a `True` does not depend on. The `prove@1` part of the prover's version is a hand-kept constant that must move with the evaluator's semantics.
- **D8.** The decider never sees `supplied`, so a transition that reads the time is never decided, and the reason it reports (`expected a number, got other`) does not name the cause (q02).
- **D9.** `Membership` carries the list's key fields, but everything that reads it (a count, `isEmpty`, a fold whose body ignores its element) depends only on how many rows there are. A key rename meets it for nothing. The answers are conservative, and the name over-promises.
- **D10.** `Delta` is claimed when a write replaces the whole list (`lines := other`), where the keeper must diff every row. That is no cheaper than evaluating. Without a cost, the commit program cannot tell this case from a one-row patch.

What composes well: footprints decide first, with no term read. Facts are handed in as item 20's `FactSource`, with receipts in item 20's shape. `Delta` is exactly what `Kept.fromExpr` keeps: every `Delta` in the searches had a keeper that agreed. Values and transitions are named by reference (rule 22). The classifier imports no solver or SQL, and a decider is handed in.

## Recommended decisions (proposed rows)

- **A. What "exact" means.** A term is over exact arithmetic only where every number it can read is an integer by its Schema: an `Int` check, or integer literals, through unions and suspends. A Schema that is not a number type is not evidence: `Unknown`, `Any`, declarations and fractional literals are not exact. One predicate, read by Linear, Shift, Rows and the decider's gate. Rejected: "not a number type is exact", which High 1 refutes.
- **B. A plan is an action and its evidence.** Actions: `Keep`, `KeepWhile(stable)`, `Update(Rows | Term)`, `Evaluate(reason)`. Evidence: the receipt and its kind (footprints, linear, permutation, rows, parts, decided, monotone). Never admitted belongs to the transition, not the pair. This settles the UI page's four answers against item 3's seven.
- **C. One function applies a plan.** `Change.next(plan, { held, before, evaluate, rows? })` replaces `follow` and `shift`, and is what the commit program calls.
- **D. The budget bounds the solver.** It counts decider questions, admission included, and may also give a time; the report names admission questions per transition.
- **E. A stored proof's key is its question.** The claim's hash, the Schema of every environment slice the claim may read (`state`, `input`, `supplied`), the solver's and prover's identities, and the evaluator's semantics version. Not the timeout.
- **F. (open, MetaKit UI)** Plans over the members' dependency graph: a member is planned against its upstream members' actions, not their inlined definitions.

## What held, and the case counts

- **Generated search g01** (`g01-search.ts`). Shapes the builder's property does not draw: nullable fields and amounts, a nested record transfer and a whole-record swap, a field swap, negation, nullable row fields, `min`, `max`, `every`, `keep` and `isEmpty` folds, sums at ±(2^53−1), transfers that also negate a second field, a fee transfer, and a guard that holds both keys without saying they are apart. 29 write groups under 6 guards plus 60 pairs (234 transitions) against 117 terms (27 named, 90 generated to depth 2), on 28 states, planned with `Change.plans` and `Abstract.facts`.
  - Seed 321: 224,723 steps where a plan claimed something, 0 failures (197,980 `Unaffected`, 4,617 `Preserved`, 1,582 `Conditional`, 16,364 `Delta`, 4,180 `Shift`; 1,653 plans `NeverAdmitted`, no step admitted).
  - Seed 20261207: 217,282 steps, 0 failures.
- **Generated search g02** (`g02-search-decider.ts`): g01 with Z3 as the decider, on 194 transitions × 67 terms × 16 states. 863 decider questions, 52 plans `Preserved(Decided)`, 511 `NeverAdmitted`; 58,446 steps checked, 0 failures.
- **Probes:**
  - q01: `-0` through a decided `If` arm. Held: evaluation reads `-0` as `0`.
  - q02: `supplied` in the guard or a write. Conservative (`Undecided`).
  - q04 to q07 and q09: non-integer Schemas with the shipped facts. All `Recompute`.
  - q08: exhaustive facts. **High 1**.
  - q10: the budget and admission. D3.
  - q11: proof-key collisions across a bound, `Int` against `Finite`, custom checks, `isMultipleOf` and an annotation. Kept apart wherever the meaning differs.
  - q12: `Delta` under whole-list replacement, a filtered copy, a swap of two lists, a patch to keys, and a removal, for 8 folds. All agreed with evaluation.
- **Total:** 500,451 steps where a plan claimed something, plus 162 in q08 and 160 in q12, over 67,754 planned pairs. One High.
- **Held by reading:**
  - The safe range in the Z3 encoding (`unsafe` in `lowerContext.ts`, every arithmetic op).
  - Bounded list positions only (`elementsOf` refuses an unbounded fold, and `changeDecider` passes no `perRow`).
  - `Node.key` keeps a bound read out of scope apart by binder.
  - `keptByKeys` refuses a patch that sets the key, a `where` that is not a disjunction of key tests, and keys not held or not shown apart.
  - The threshold rule's identity-side check refuses `x := d - x`.
