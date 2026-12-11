# Soundness pass, the provers and Abstract, round 2 (fresh, after fixes)

2026-12-11, by Claude (Opus 5.5), at `59750e746`, read-only. This is a fresh pass after the first pass's fixes ([report](./soundness-prove-2026-12-06.md)), `dd8f1a864` (#755, the prover no longer trusts a relation's cardinality) and `83068e591` (a missing or partial related slot is read as evaluation reads it). The first report was read only for what it found, and none of its probes was replayed. The pass asks one question: is there an input on which a claim the code makes is false? It makes no design or style findings.

Area: `Prove.invariant`, `Prove.transition`, `Prove.fn`, `Prove.machine` (with a kept proof), `Prove.policy`, `Prove.policyImplies`, `Prove.policyConsistent`, `Prove.changeDecider`; `Abstract.checkInvariant`, `Abstract.checkGoal`, `Abstract.checkTransition`, `Abstract.facts` (`decide`, `constant`, and through `Expr.specialize`); `Policy.checkImplication`, `Policy.checkConsistent`.

The probes are in `packages/metakit/.rsound-prove2/` (uncommitted). Each was written before it was run, with `npx tsx` from `packages/metakit`, one at a time.

## Highs

### H1. A conditional whose condition can be neither true nor false makes the checker's whole state contradictory, so every goal is proved

**Claims broken.** Each of these is broken by one cause:

- `Abstract.checkInvariant`, `checkGoal`, `checkTransition` and `facts.decide` answer `True` only where the goal evaluates to true on every allowed environment (`abstract/check.ts`).
- `Prove.invariant`, `Prove.transition` and `Prove.machine` answer `True` only where the claim holds. They return Tier 3's `True` without asking the solver.
- `Policy.checkConsistent` and `Prove.policyConsistent` answer `False` ("dead") only for a rule no environment satisfies.
- `Policy.checkImplication` and `Prove.policyImplies` answer `True` only where `from` allowing implies `to` allowing.
- `Expr.specialize` with `Abstract.facts` evaluates as the original term does.

**Minimal counterexamples.** The first uses no literal null and no stated assumption (`p07-bottom-natural.ts`):

```ts
const U = Schema.Struct({ x: Schema.Int, bn: Schema.NullOr(Schema.Boolean) })
const u = Path.from(U)
const goal = Expr.when(Opt.isNone(u.bn), {
  then: Ord.gt(Num.mul(Expr.when(u.bn, { then: 2, else: 3 }), u.x), 5),
  else: true,
})
Expr.evalResult(goal, { x: 0, bn: null })        // success(null)
Abstract.checkInvariant(U, goal)                  // True (concrete)
Prove.invariant(U, goal)                          // True (concrete)
Abstract.facts(U).decide(goal.node)               // True
Expr.specialize(goal, {}, { facts })              // (if isNull(bn) then null else true): the facts said true
```

The most common form is `Num.abs` (an `If` on `n < 0`) of a field that a guard has shown to be null (`p11-fn-machine.ts`):

```ts
const State = Schema.Struct({ n: Schema.NullOr(Schema.Int), c: Schema.Int })
const reset = Transition.make({
  state: State, input: Schema.Undefined,
  when: ({ state }) => Opt.isNone(state.n),
  apply: ({ state }) => [Transition.set(state.c, Num.add(Num.abs(state.n), 1))],
})
Transition.step(reset, { n: null, c: 0 }, undefined)  // success({ n: null, c: null }), which Schema.is(State) rejects
Prove.transition(State, reset)                         // True (zone)
Prove.machine(Machine.make({ state: State, transitions: { reset } }))
// ok: true, reset proved, and with an EvidenceStore the proof is kept
```

A literal null condition gives the same, and there `false` itself is proved (`p06-bottom-interval.ts`):

```ts
const S = Schema.Struct({ x: Schema.Int })
const t = Num.sub(7, Expr.when(null, { then: 2, else: $.x }))
Abstract.checkInvariant(S, Bool.and(Eq.is(t, t), false))  // True, where evaluation gives false
Abstract.checkInvariant(S, Ord.lt(t, -1e9))               // True; Prove.invariant True; evaluation null

// A rule that allows every admin:
Admin: Bool.or(Eq.is(principal.role, 'admin'), Ord.lt(t, 0))
Policy.allow(pol, Admin, { row: { x: 0 }, principal: { role: 'admin' } })  // true
Policy.checkConsistent(pol, Admin)       // False (dead)
Prove.policyConsistent(pol, Admin)       // False (dead)
Policy.checkImplication(pol, Admin, Never)  // True, where Never is Expr.lit(false)
Prove.policyImplies(pol, Admin, Never)      // True
```

The generated searches found the same cause through the condition `eq.among(fb, [null])`, which is null on every value, and through `abs` or `div` of a field a guard had shown to be null. The guard is `isNull(n)` or `b && isNull(n)`. This happened in `checkTransition`, `checkGoal` and, once, in `Prove.transition` (`p02-generated.ts` seeds 1 and 3; `p10-transitions.ts` seeds 1 and 2).

**Cause.**

1. `src/abstract/state.ts:331-364` (`evalInterval` on an `If`) case-splits the condition into `taken.assume(cond)` and `skipped.refute(cond)`. Where neither branch propagates, it joins two `Interval.bottom`s. The branches fail to propagate when the condition is a literal null, or a predicate over a value the state knows is null. In those cases `assume` and `refute` both call `markBottom` (`src/abstract/facts.ts:17-19` and `37-39`; `markValued` at `facts.ts:76` and `79`). The empty interval means "the condition is null, so the `If` is null". The checker reads it as "unreachable".
2. `propagate` (`src/abstract/entail.ts:180-185`) tightens every term variable to its `evalInterval`. An empty interval makes the zone inconsistent, and `entails` then returns `proved('zone')` for any goal (`entail.ts:207`, `if (!this.propagate()) return proved('zone')`). `Policy.checkConsistent` reads the same failed `propagate()` as "dead" (`src/policyChecks.ts:90-91`). `Abstract.facts` builds its state per goal term (`factSource.ts:127-130`), so `decide` proves both a goal and its negation (`p06`, case 3).
3. `decide` on an `If` (`entail.ts:261-277`) checks `hasValue(cond)` before splitting. `evalInterval` does not.

**Fix.** An `If` whose condition can be null has a third case, the null one, in which the `If` is null. In `evalInterval`, return `Interval.top` (unknown) wherever a branch does not propagate because of what the condition is, not because of the hypotheses. Above all, never let a term's empty interval mark the state contradictory. The `termNodes` loop in `propagate` should tighten a term only when `hasValue(term)` and its interval is not empty, because an empty interval of a term that may be null says the term is null, not that the state is unreachable. Add these as mutation-killed tests:

- the `Opt.isNone(bn)` and `Num.abs(state.n)` cases above;
- `Bool.and(Eq.is(t, t), false)` over a null literal condition, which must not be `True`;
- the policy rule that admins satisfy, which must not be dead.

**Fixed in** `504f98575`, with a follow-up commit (below). An interval is of a term's values where it has one, so an empty one is exact for an `If` that is always null, and for a `Match` no case of which is taken (a second source of the same contradiction, found while testing the fix). `propagate` now skips a term's empty interval, and an operand's in a sum or difference, as a term with no value, never an unreachable state. The first commit also made `evalInterval` give such an `If` no bound (`Interval.top`), as recommended above; no input told it apart from the `propagate` guard, which covers every source, so the follow-up removed it. `propagate` still tightens a term that may be null by its non-empty interval: the term's variable then stands for no value, and any value in that interval is one it may take, as for a term that may be refused. `test/soundness-prove2.test.ts` holds each minimal input above through every listed reader (`checkInvariant`, `checkTransition`, `facts.decide` both ways, `Expr.specialize` with facts, `Prove.invariant`, `Prove.transition`, `Prove.machine`, both policy checks and both policy provers). The shape is row 78's `nullCondition`, drawn from its own stream by `goal-conformance.test.ts` (`checkInvariant`, `checkGoal`) and by `policy-conformance.test.ts` (a fourth rule, `Nulls`, for `checkConsistent`, `checkImplication`, `Prove.policyImplies` and `Prove.policyAllConsistent`). After the fix, the probes `p02` (seeds 1 and 2, 3,000 terms) and `p10` (seed 1) found nothing.

## Medium

### M1. `Abstract.checkInvariant`, `facts.decide` and `Expr.specialize` with facts overflow the stack on modest terms

They throw `RangeError: Maximum call stack size exceeded` instead of returning a verdict. The recursion is between `decide` (`src/abstract/entail.ts:242`), a predicate row's `decide` (`entail.ts:313`) and `state.ts:447`, through nested `If`s inside `Match` arms. This was hit 1 to 2 times per 1,500 generated terms; seed 1 has two cases. One is:

```
(match tag { "a" => 1000000, "b" => coalesce(lo, -1.5 - ip), _ => num.rem(fb, (if hi >= 3 then hi else 3), "refuse") }
  < (if ((if (b || bn) then in else (if (1 < 0) then -1 else 1 * 1)) < 0) then -(…) else (…) * 1))
```

It is over the refined Schema of `p02-generated.ts`. On its own the term does not overflow over a smaller Schema (`p08-stack.ts`), so the depth grows with the Schema's state. No wrong verdict comes from it. It is a crash where a verdict is claimed.

**Fixed in** `504f98575`. The cycle: an `If`'s condition `b || x` is decided by refuting `b` in a clone and asking `entails` there, whose `propagate` bounds the conditional's terms and so decides the same condition again. The `If` is now marked while its condition is decided, as it already was while split, and inside that it reads as both branches joined. `test/soundness-prove2.test.ts` holds the second term of the report over `p02`'s Schema.

## Observations (not counted)

- **The stored-proof keys of `Prove.fn` and `Prove.machine` do not name the evaluator's version.** `prove/fn.ts:58-61` and `prove/machine.ts:137-141` key a proof by the contract hash, the solver, `PROVER` and `timeoutMs`. `Prove.changeDecider` also adds `evaluation: EVALUATION_VERSION` (`prove/change.ts:55`). A change to evaluation that bumps `EVALUATION_VERSION` without bumping `prove@1` or the package version would serve an old `Prove.fn` or `Prove.machine` proof. No input under the present code shows this, so it is not counted as a High. **Fixed in** `504f98575`: `proofKey` (`prove/evidence.ts`) adds `evaluation: EVALUATION_VERSION` to every kept proof's key, so `Prove.fn`, `Prove.machine` and `Prove.changeDecider` share the one rule; `test/soundness-prove2.test.ts` shows a proof kept without it, or under another version, is not served.
- **`Transition.step` stores the null.** In the counterexamples of H1, the step itself succeeded and stored `null` into a `Schema.Int` field. That is the machine core's area, not this pass's. It is why the provers' wrong `True` has a visible effect. **Checked, not a defect:** `docs/semantics.md` §6 says what a step checks, and the state's Schema is not among them. Step 5's `Unwritable` is structural only (a variant's field, a tag written alone, a write inside an `Option` or under a field holding no value), and a bundle's host follows the same steps with no Schema. That the state stays a value of its Schema is what `Prove.transition` and `Prove.machine` prove, which is why H1 mattered; the first pass's `soundness-prove.test.ts` already holds a step writing a null into an `Int` field (`Num.div` with `onZero: 'null'`). Making a step refuse a state its Schema rejects would change the step's semantics for every reader (`Compile`, bundles, SQL, `Machine.each`), and is a design question, not this fix.

## What held, and over how many cases

- **The change decider** (`p01-decider.ts`, 5 questions).
  - `x` against `x + 0`, and `x` against `x * 1`, are `True`. They are sound: a read gives `0` for a stored `-0`, so the outcomes agree.
  - `s` against `s ++ ""` with a lone surrogate is `Unknown`, where the outcomes differ, so it is sound.
  - `Change.plan` through the decider did not plan a `Keep` over a state with text.
  - A proof kept under `EvidenceStore.layerMemory` was served for the same question.
  - The proof's key holds the claim's fingerprint, which covers each path's Schema interface. It also holds the Schemas of `state`, `input` and `supplied`, and the evaluator's version. No claim was found that shares a key with a claim it does not prove.
- **Related rows after `dd8f1a864` and `83068e591`** (read, not probed again). Every fold over a related slot now has a free absent flag and a free refused flag, so no goal that evaluates it on every path is `True`. A `where` body that refuses on a related row is covered by the same refused flag.
- **The generated search over invariants, facts and policy** (`p02-generated.ts`, abstract mode, seeds 1 to 4). It covered 5,488 terms over 2,523,360 (term, environment) pairs. The grammar includes:
  - `Num` (add, sub, mul, neg, abs, min, max, clamp, div and rem with every rounding mode and `onZero`, round, toInt);
  - `Ord`, `Eq.is`, `equals`, `among`, `in`, Kleene `Bool`;
  - `Str` (len, concat, case, trim, startsWith, endsWith, contains, lt);
  - `Opt`, `If`, `matchOrElse` over a nullable tag;
  - the folds any, every, count, sum, min and max over plain, bounded and record lists.

  The Schema had refined bounds, a cross-field rule `lo <= hi`, a nullable field, an `Option` field, a missing optional key, a finite number and a length-bounded string. The environments held the safe-integer ends, -0, 2^31, 1e300, 5e-324, NUL, lone surrogates, U+FFFD, astral text and empty lists. The checks were:
  - `checkInvariant` and `facts.decide`: `True` holds on every environment, and `False` evaluates to false on every environment, which is the strong reading of `check.ts`;
  - `facts.constant` equals evaluation;
  - `facts` with a random `assume`, held against the environments where the assumption is true;
  - `Expr.specialize` with facts evaluates as the term does;
  - `Policy.checkImplication` and `Policy.checkConsistent` against `Policy.allow`.

  Across those cases: 126 `True`, 353 `False` and 127 `True` under an assumption; 154 constants; 468 implications proved and 394 rules called dead. Every counterexample traced to H1, and the strong `False` reading held throughout.
- **The same search in prover mode** (seeds 11 and 12, 1,200 terms, 551,880 pairs, 280 solver calls). `Prove.invariant` gave 4 `True`, 134 `False` and 71 `Unknown`. `Prove.policyImplies` gave 16 `True` and 25 `False`. `Prove.policyConsistent` gave 39 reachable and 15 dead. Every `False` carried a witness, no `True` failed and no dead rule was allowed.
- **Near-true claims left to Z3** (`p09-z3-claims.ts`, 56 claims, each over 3,000 Schema-valid environments). They covered:
  - rounding and division identities for all five modes;
  - the sign and range of `rem`;
  - overflow at the safe-integer ends;
  - `abs`, `clamp`, `x + 1 > x`;
  - three-valued `b || !b`;
  - `Option`;
  - text lengths with surrogates;
  - bounded-list sums, `min`, `max`, `every` and `any`, and empty lists;
  - finite reals with rounding (`(f + 0.1) - 0.1 == f`).

  Each `True` held, and each `False` carried a witness, including the overflow cases that evaluation refuses as `unsafe-integer`.
- **The transitions search** (`p10-transitions.ts`, seeds 1 and 2). It drew 1,000 random transitions, stepped 500,000 times, and made 160 `Prove.transition` calls. The guards and writes were random, into a bounded, an unbounded, a nullable and a boolean field, with an optional random `ensures`. It checked that `checkTransition`, `checkGoal` and `Prove.transition` never answer `True` where a step leaves a state the Schema rejects or breaks `ensures`. The searches gave 669 `checkTransition` and 222 `checkGoal` `True`s, and 92 `Prove.transition` `True`s. Every failure traced to H1. Every solver `False` carried a witness.
- **`Prove.fn`** on the H1 shape (`p11-fn-machine.ts`) answered `False` with a witness. It does not take Tier 3's `True` on that shape.
