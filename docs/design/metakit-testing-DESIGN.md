# Testing a machine: matchers that say why, and claims as tests

**Status:** Design note for [row 287](./metakit/decisions/287.md) parts B and C, with D in brief (W9 step 5). Written 2026-12-19 from the source and from probes run that day on the 2×2 tic-tac-toe and booking examples. **Revised the same day** after the other-family design review ([report](./metakit/probes/design-review-testing-2026-12-19.md): adopt with changes; H1 to H5, M1 to M6, L1 to L3) and the friction the testing guide's author met (`packages/metakit/docs/testing.md`, part A). Every finding was checked against the source, two by probe; the dispositions are in section 12, the friction's in section 11. Still owed before code: Jev on the API and the reviews of section 8. B builds after this revision is accepted; C after the W1, W2 and W4 gate.

**Governing rows and rules:** rows 55 (members named by the member), 69 and 276 (the walk and its *complete* answer), 210 (mutants, the CLI), 253 and 263 (redaction, the tooling entries), 274 (claims and evidence), 277 (the captured graph; one walk, not two), 286 (what the 2×2 example showed). Plan rules 2, 3, 22, 23, 24, 26, 29, 33, 46.

**Four principles the review held the note to, and which every section below keeps:**

1. **No matcher passes on `Unknown`,** under `.not` or otherwise, and a failed `Effect` fails the test whatever the matcher's polarity.
2. **`never` and `reaches` agree on nullable fields:** a term that evaluates to `null` did not hold, for both.
3. **Every reader that answers a claim reads the same claim, or refuses it by name.** A reader that cannot read part of a claim (a depth bound, narrowed inputs) says so in the answer and gives no evidence.
4. **Redaction fails closed on every printed path.** A printer that cannot show a value is safe prints that it withheld it.

---

## The problem

You wrote a machine: named states (*phases*, such as `Playing`, `Won`, `Drawn`), and the *transitions* (also called *arms*, such as `Play`) that move between them, each a guard and a list of writes built from MetaKit expressions. Now you want to know whether you wrote the rules you meant. Three questions come up in every example in this repository:

1. Does this particular sequence of moves do what I expect?
2. Is there any sequence that reaches a state I never want (a draw on a 2×2 board), or breaks a rule I always want (a won game has a winner)?
3. Can the machine get somewhere at all (can X win), and how fast?

MetaKit already answers all three, in four namespaces:

- A **history** (`@doeixd/metakit/history`) is a run written as data: a start state and a list of messages, each with what you expect (`History.author(machine, start).send(arm, input, Expect.refused('Guard'))`). `History.verify` replays it through the reference evaluator and returns a `Verification`; `History.passed(verification)` is its verdict.
- A **walk** (`@doeixd/metakit/temporal`) visits the states a machine can reach, breadth first, from its start, trying every input it can enumerate. `Temporal.explore(machine, { invariants })` returns `Defect` with the shortest run that breaks an invariant (that run is the **witness**), `StartDefect` if a start already breaks one, or `Unknown` with counts when it found nothing. `Temporal.reach(machine, target)` returns the shortest run to a state where `target` holds (`Reached`) or `Unreached`. `generate` writes suites of runs and `shrink` shortens a failing one.
- A **proof** (`@doeixd/metakit/prove`) shows a step keeps a rule from every state the state's Schema admits: `Prove.machine` returns a report with one entry per arm, `Prove.transition` a `Verdict` that is `True`, `False` with a witness, or `Unknown`.
- A **mutant** (`@doeixd/metakit/conformance`) is a copy of a machine with one rule changed (`Conformance.mutantsOfMachine`); a test suite is measured by how many mutants it notices.

Two things are missing, and row 287 counted their cost. First, a failed check prints nothing useful: a history is held with `expect(History.passed(run)).toBe(true)`, which fails as "expected false to be true", the message CI gave for the tic-tac-toe failure on 2026-12-19, although the result knew the step, the refusal and what was expected. Second, there is no one place to say what a machine must do: eleven example test files drive `Machine.dispatch` in loops, `Temporal.reach` appears in no test, and the 2×2 example's author hand-wrote a walk `Temporal.explore` already did.

This note decides the two pieces that close the gap: **matchers** (part B), which make a failing check print why from the result it already holds, and **claims** (part C), one declaration of what a machine must do, each statement a test case answered by whichever existing reader can answer it.

## Decisions in brief

1. **A matcher prints a result and asserts the result's own verdict; it never judges again,** and it never passes on `Unknown`. Its `pass` is one read of a verdict the result's namespace defines. `.not` is allowed only where every non-passing verdict makes the negated sentence true, which rules it out everywhere a result can be `Unknown`; a negative assertion has its own matcher (`toBeRefuted`, `toDiffer`, `toFindDefect`). A failed `Effect` rejects the matcher's promise, so `.not` cannot turn it into a pass.
2. **Matchers in B:** `toPass` and `toDiffer` (a history), `toReach` (a reach), `toBeProved` and `toBeRefuted` (a proof), `toFindDefect` (a walk). `toFindNoDefect` waits for row 276 to give a bounded walk that found nothing an answer of its own, distinct from `Unknown`. Part C adds `toHold` and `toBeRefuted` for a claim's answer. Each takes the result or an `Effect` producing it.
3. **Printers belong to the result's own namespace** (`History.pretty`, `Temporal.pretty`, `Prove.pretty`, after Effect's `Cause.pretty`) and **take the machine**, through whose Schemas they redact; given no machine, they print the structure of a failure (step, arm, outcome kind, refusal kind, the predicate's text) and withhold every runtime value. The `format()` closures on six reports move onto them at the gate.
4. **History's result gains what the judge saw, at the gate, not in B:** the history checked, the actual refusal on an outcome mismatch, the predicate and its outcome, and the values at a differing place, each scrubbed through the machine's Schema when `verify` records it.
5. **The matchers live in a new test-only entry, `@doeixd/metakit/vitest`,** the only MetaKit module that imports Vitest. Installing is one line in a setup file: `expect.extend(matchers)`.
6. **A claim is a value made by `Claim.about(machine, builders => ({ name: claim, … }))`.** Values in `@doeixd/metakit/claim` (browser-safe, importable by the tooling); the reader `Claim.check` in `@doeixd/metakit/claim/check`. Four kinds: `always(term)`, `never(term)`, `reaches(term, { within })`, `run(history)`. `never` and `reaches` both read a term as holding only where it is `true`. Each claim is row 274's claim value.
7. **Each claim is answered by the readers that can read it, cheapest first, until the answer is final or meets what the claim requires.** A reader that cannot read part of the claim refuses by name. The standing comes from row 274's combiner. `Unknown` fails. A test passes on `Tested` or better by default; `{ requires: Claim.established }` asks for a proof or a complete walk.
8. **`describeClaims('tic-tac-toe 2×2', claims)`** registers one `describe` per declaration and one `it` per claim, each runnable alone.
9. **Results name members by the member, and every taker takes the arm.** Lists of tags, indexes or phase names in in-process results become arms, predicates and phases; tags stay in printed text and in stored or sent data. `Temporal.WalkObligation` keeps its strings (it describes protocols that have no arms, and crosses `structuredClone`).
10. **Stage and order.** All stage 1 (W9). B (matchers and structure-only printers) before the gate; History's fields, `toFindNoDefect`, the typed results and C after it; C also after item 70.

---

## 1. What a result carries today (probed)

Each finding below was read in the source and confirmed by running it on 2026-12-19 (probes listed in section 10).

| Result | Its verdict | What it carries for a reader | What a printer cannot get from it |
|---|---|---|---|
| `History.Verification` | `History.passed(v)`: identity `Pinned` or `Unpinned`, run `Agreed`, fidelity `full` (`historyWitness.ts:42`) | `run`: `Agreed`, `Partial`, `Differs { entry, fields }`, `Unsupported`, `Missing`, `Exceeded`, `Failed`; `identity` | The history it checked (only `verified`, present on success, holds it). In `Difference`: `OutcomeKind` says `'Refused'` but not why; `Predicate` and `Invariant` give an index, not the expression or its outcome; `State` gives the place, not the two values |
| `Temporal.ExploreResult` | `_tag`: `Defect`, `StartDefect`, `Unknown` | `Defect.witness`: a `History.Witness` with the start, each step's message and outcome, and the claim it breaks. `stats`: counts, `exhausted`, `exhaustiveInputs`, inputs per arm (with any `arbitraryError`), dead ends with their full runs, phase coverage | The machine (so no Schema to redact or format with). `StartDefect` names the invariant by its index. `Unknown` does not say whether the walk was cut, sampled, or never stepped at all |
| `Temporal.ReachResult` | `_tag`: `Reached`, `Unreached` | `Reached { history, state, depth, stats }`; `Unreached { stats }` | The machine |
| `Proof` (`Verdict<Readonly<Record<string, unknown>>>`, `prove/solve.ts:54`) | `_tag`: `True`, `False`, `Unknown` | `False`'s witness is a flat map from path to value; `Unknown`'s reason; `True`'s evidence (tier, solver, assumptions, `vacuous`) | The Schemas the witness's paths belong to |
| `Prove.MachineProofReport` | `ok`, which is `true` with undecided arms under `strict: false` or `allowUnknown`, and ignores `startChecked` and the walk obligations (`prove/machine.ts:162-168`) | per arm: status, verdict, a `WitnessReport` (before, input, after, violated, reproducer), pinned, reused; walk obligations; `format()` | Its `format()` prints witnesses and the reproducer with raw `JSON.stringify` (`prove/machine.ts:69-73`, `prove/witness.ts:335`) |

What the probes showed:

- **The walk finds a broken rule in a mutated machine.** On a 2×2 machine whose win rule forgets the columns and diagonals, `Temporal.explore` with the invariant "the phase is not `Drawn`" returns `Defect` with a 4-step witness from the start, after 29 states and 72 steps with every input enumerated. On the real 2×2 machine it returns `Unknown` after 29 states, 116 steps, depth 3, `exhausted`, `exhaustiveInputs` (row 286 B's numbers, reproduced).
- **A walk stops at the first defect of any kind.** Of the 512 mutants `mutantsOfMachine` makes of the 2×2 machine (the cap; 17 more skipped), 198 give `Defect`, every one a `StateInvariant` defect found before the "never Drawn" invariant is evaluated; 314 give `Unknown`.
- **The prover establishes "never Drawn" on the real 2×2 machine.** `Prove.transition` over the state Schema narrowed by the term answered `True` (z3) for `Play`. The walk can say only `Unknown` until row 276's *complete* answer is built.
- **A history failure has the step but not the values** (three booking mutants: a refusal mismatch with both reasons, an outcome mismatch with no reason, a failed predicate with only its index).
- **Phase coverage already holds phase references** (`coverage.uncovered[0].to === phase.Drawn`); its `message` is the tag `'Play'`.
- **`never` written as `Bool.not(term)` and `reaches(term)` disagree on null** (review H3, probed). On a machine whose state has `score: Schema.NullOr(Schema.Number)`, starting at `null`, the invariant `s => Bool.not(Ord.gt(s.score, 5))` gives `StartDefect` (`Ord.gt(null, 5)` is `null`, `Bool.not(null)` is `null`, and the walk counts `null` as failing), while `reach(s => Ord.gt(s.score, 5))` gives `Unreached` with the walk exhausted. Both "never score > 5" and "score > 5 is reachable" come out false. The review's own example used `Eq.is`, which the probe shows is not affected (`Eq.is(null, 'O')` is `false`, and the walk answered `Unknown`); the class is real for every null-strict operator.
- **Under `.not`, a matcher that returns `{ pass: false }` passes** (review H2, probed under Vitest 5.1.2): a matcher reporting a failed `Effect` that way would let `.not.toBeProved()` pass when z3 is missing.

---

## 2. Part B: a failing check prints why

### 2.1 The rule: print, and assert the result's own verdict

A matcher is a function Vitest calls with the value under test; it returns whether the assertion passed and a message for when it did not. Every matcher here keeps three rules.

- **Its `pass` is one read of a verdict the result's namespace defines.** It never re-runs a check, re-evaluates a predicate or compares states itself. If a matcher and the result could disagree, there would be two judges, and the second would be untested where the first is held by rule 24.
- **It never passes on `Unknown`** (rule 2). A matcher whose subject can be `Unknown` passes only on the verdict it names, and `.not` is refused on it, because the negated sentence ("is not proved") would pass on `Unknown`. A negative assertion is a matcher of its own that passes only on its own verdict (`toBeRefuted` passes on `False`, never on `Unknown`).
- **A failed `Effect` rejects.** Handed an `Effect`, the matcher runs it; if it fails or dies, the matcher throws with `Cause.pretty` of the failure rather than returning `{ pass: false }`, which `.not` would invert (probed, section 1).

### 2.2 The matchers

| Matcher | Takes | Passes when | `.not` | Prints on failure |
|---|---|---|---|---|
| `toPass(machine?)` | `History.Verification` or an `Effect` of one | `History.passed(v)` | refused: `Exceeded`, `Drifted` and the rest are `Unknown`, not "did not pass" | `History.pretty` (2.3) |
| `toDiffer(machine?)` | the same | `run._tag` is `Differs` (the replay is the counterexample) | refused | the run, or why it did not differ |
| `toReach(machine?)` | `Temporal.ReachResult` or an `Effect` | `_tag` is `Reached` | refused: a bounded `Unreached` says nothing about whether the machine can get there | the counts and the bound that stopped the walk |
| `toFindDefect(machine?)` | `Temporal.ExploreResult` or an `Effect` | `_tag` is `Defect` or `StartDefect` | refused | the counts and what cut the walk |
| `toBeProved(machine?)` | a `Proof`, a `MachineProofReport`, or an `Effect` of either | a `Proof`: `True` and not `vacuous`; a report: every entry's status is `proved` and `startChecked` | refused | the reason, the vacuity, or `Prove.pretty` of the witness |
| `toBeRefuted(machine?)` | the same | a `Proof`: `False`; a report: some entry `refuted` | refused | what it was instead |
| `toFindNoDefect(machine?)` | `Temporal.ExploreResult` | the walk's own answer is *complete* or *bounded with no defect* (row 276's split) | refused | the witness and the walk |
| `toHold()`, `toBeRefuted()` (part C) | a claim's `Answer` or `Claim.check(claim)` | `answer.holds`; standing `Refuted` | refused | `Claim.pretty(answer)` |

Choices the review changed (section 12):

- **`toBeProved` on a report reads its entries, not `report.ok`.** `ok` is a gate a caller configures (`strict: false`, `allowUnknown`) and is `true` with undecided arms; a matcher named "proved" that passes on undecided arms would pass on `Unknown`. The entries' own statuses are the report's verdicts per arm, so reading them judges nothing new. A caller who wants the gate asserts `report.ok` with `Prove.pretty` as the message.
- **A vacuous `True` fails `toBeProved`,** with the message "true because no step can commit: the Schemas, the guard and the writes contradict". `verdict.ts` says a reader reports it apart from a proof; the matcher is such a reader, and `vacuous` is part of the verdict, not a second judgement.
- **`toFindNoDefect` is not in B.** Today a walk that found nothing returns `Unknown`, whether it walked the whole space, was cut by a bound, sampled an infinite input, or took no step because an input's `Arbitrary` threw (`arbitraryError`). Passing on that `Unknown` breaks principle 1. Row 276 A already requires the answer to say which condition failed; this note asks row 276's design review to make *bounded with no defect* (steps were taken, every active arm drew at least one input, no `arbitraryError`) a variant of its own, sampled evidence with its coverage, and leave `Unknown` for the inconclusive. `toFindNoDefect` passes on that variant and on *complete*; `toBeComplete` on *complete* alone. Until then B offers `toFindDefect` (for "this wrong machine is caught") and `Temporal.pretty`.
- **`toPass` refuses `.not`;** a history expected to fail uses `toDiffer`.

The `machine` argument is optional and typed as the result's machine. With it the matcher prints values through the machine's Schemas; without it, it prints structure and withholds values (2.4). Named `T` in Vitest's `Matchers<R, T>`, the return type is `Promise<void>` when `T` is an `Effect` and `R` otherwise (checked under Vitest 5.1.2; another declaration of `Matchers`' type parameters is the compile error TS2428). An `Effect` with requirements does not type-check.

```ts
// test setup file, listed in vitest.config's setupFiles and in the tsconfig
import { expect } from 'vitest'
import { matchers } from '@doeixd/metakit/vitest'
expect.extend(matchers)
```

```ts
await expect(History.verify(BookingMachine, bookingHappyHistory, History.runner, { budget })).toPass(BookingMachine)
await expect(Temporal.explore(RowsOnly, { invariants: [neverDrawn] })).toFindDefect(RowsOnly)
```

### 2.3 What they print

These texts come from a prototype printer run on the real fixtures (section 10), with the machine given. Lines marked *gate* print only once History's result carries the value (section 2.5).

**The 2×2 claim "never Drawn" made false.** The machine's win rule is cut to the two rows (the columns and diagonals forgotten). Once `toFindNoDefect` exists (or today, as the failure of C's claim, 3.5), `Temporal.explore(RowsOnly, { invariants: [neverDrawn] })` fails with:

```text
Temporal.explore found a defect: a run of 4 steps from the machine's start breaks an invariant.

  invariant  !(phase == "Drawn")

  start      {"board":["empty","empty","empty","empty"],"turn":"X","winner":"none","phase":"Playing"}
  step 1     Play {"cell":0}   admitted   board := ["X","empty","empty","empty"]; turn := "O"
  step 2     Play {"cell":1}   admitted   board := ["X","O","empty","empty"]; turn := "X"
  step 3     Play {"cell":2}   admitted   board := ["X","O","X","empty"]; turn := "O"
  step 4     Play {"cell":3}   admitted   phase := "Drawn"; board := ["X","O","X","O"]; turn := "X"
             the invariant is false after step 4

  The walk is breadth first, so no shorter run among the inputs it tried breaks the invariant.
  It visited 29 states and evaluated 72 steps (seed 1); every input of Play was enumerated.
```

Without the machine, each value is replaced by `(withheld: pass the machine to print values)` and the lines keep the arm, the outcome kind and the written paths (`board :=`, `turn :=`). The walk's `stats` are summarized, never dumped: counts, what cut the walk, inputs per arm as "enumerated" or "N drawn", the number of dead ends and the first one's run only, and phase coverage as "2 of 3 declared phase edges taken; not taken: Playing → Drawn" (the guide's author found raw `stats` too large to print: every dead end carries its whole run).

**A failing history step.** The booking happy history against a mutant that drops `ReserveSlot`'s write to `revision`:

```text
History.verify: the history did not pass. Step 1 of 2 differs.

  step 1     ReserveSlot {"startDay":"2026-06-05","endDay":"2026-06-09"}
  expected   admitted, where (1) next.revision == 1
  actual     admitted, but (1) is false                                   (gate)
  step 2     not run
```

The predicate prints through `Expr.show` and its outcome is one of false, null or the refusal; the values it read (`next.revision is 0`) are not printed, because neither `Verification` nor any field proposed here carries them, and re-evaluating them would make the printer a judge (review M2). Carrying the predicate's scrubbed read paths is the gate's design question (2.5). Against a mutant whose guard is `true`, the conflict history prints `expected refused by Guard` and `actual refused by Invalid: the write to secondaryStart leaves a state the Schema refuses`. A run that neither passed nor differed prints its reason in one line (`Exceeded: the steps budget (100) ran out at step 7`, `Drifted: ReserveSlot's hash is not the one the history pinned`). A raw step (`sendRaw`) prints `raw message (not printed)`: its payload is undecoded JSON, where a secret is a plain string (review H1).

Dates print as the wire codec writes them (`"2026-06-05"`) because the printer encodes through the machine's Schemas; without the machine they are withheld, not printed as day numbers.

### 2.4 Printers: where they live, and redaction that fails closed

`History.pretty(machine, verification)`, `Temporal.pretty(machine, result)` and `Prove.pretty(machine, proofOrReport)` are pure functions in reader modules of their namespaces (`historyPretty.ts`, `temporalPretty.ts`, `provePretty.ts`; rule 26). The machine argument may be omitted, and then the printer prints structure only. `Temporal.pretty` prints a witness with `History.pretty`'s step printer. `metakit verify` prints a refuted claim with the same functions.

**Redaction fails closed, on every path.** The first draft argued that every secret a history holds is a runtime `Redacted` value, so Effect's `Formatter.format` would hide it with no Schema. The review showed four paths where that is false, each confirmed in the source: `History.author` never calls `History.schema` and `History.verify` drops a failed codec silently (`historyVerify.ts:168-169`), so a history exists for a machine whose secrets are not wrapped; a raw command's payload is undecoded JSON (`historyTypes.ts:88-92`); `MachineProofReport.format()` prints witnesses and the reproducer with raw `JSON.stringify`, which row 263 H1 built `scrubWitnessReport` and `scrubFlatWitness` (`toolingVerifyWitness.ts:73,103`) to prevent; and a value derived from a secret (its length, a comparison's refusal detail) is a plain value, which is why `guardExplainRedact.ts` withholds derived values. So:

- A printer encodes a value only through the machine's own codecs: History's wire codecs for states, inputs and emitted records (`History.encodeValue`'s path), `scrubWitnessReport` and `scrubFlatWitness` for a prover's witness. If the codec for that value cannot be built (`HistorySchemaError`: `unwrapped-redacted`, `secret-flow`, …), the printer withholds the value and says why.
- Without the machine, no runtime value is printed.
- A raw command's payload is never printed.
- `Prove.pretty` never forwards `report.format()` or a raw reproducer; it rebuilds the reproducer from the scrubbed witness, as `toolingVerify` does.
- Effect's `Formatter.format` is used only on values the codec has already produced, as layout.

There are four other value sanitizers in `src` answering "print this without a secret" (`toolingFormat.ts`'s `sanitizeForJson` with its own marker, `mutantKinds.ts`'s `scrubRedacted` with a different one, `redactedJson.ts`, `guardExplainRedact.ts`). The printers add none: they call the Schema-driven ones, and rule 32's census lists the structural two with the question each alone answers.

**The `format()` closures.** Six reports print themselves through a closure on the value: `MachineProofReport`, the diagnosis report, the mutant report, `CalibrationReport` (`mutantKinds.ts:274`), the pairs report, and `PhaseTable` (`machinePhaseGraph.ts:386`). Besides about 50 test calls, `packages/plus/src/laws.ts:45-48,166` recognizes an obligation report by `typeof value.format === 'function'` and prints it, and `examples/metakit/src/demo.ts` and `packages/successor/test/todoProof.test.ts` call them. At the gate each closure becomes its namespace's `pretty`, with those callers moved in the same change (`laws.ts` calls `Temporal.pretty`); until then the closures stay as they are and the matchers do not call them.

### 2.5 What History's result gains, at the gate

| Field | Today | Gains |
|---|---|---|
| `Verification.history` | only on success, inside `verified` | the history checked, always |
| `Difference.OutcomeKind` | `expected`, `actual` | the actual refusal's reason (`WhyWire`, already scrubbed for the wire) |
| `Difference.Predicate`, `Invariant` | `index` | the predicate (the expression) and its outcome: false, null, or the refusal's kind |
| `Difference.State` | `place` | the expected and actual values at the place, encoded through the state codec when `verify` records them, and withheld (with the reason) where the codec cannot be built |

The review answered the first draft's open question: these go to the gate, not to B. They widen `/history`'s published types, and the values they carry cross the secret boundary above, so they are designed and reviewed with it. Whether a failed predicate also carries the values it read (its read paths, scrubbed as `guardExplainRedact` scrubs derived values) is that design's question. Each field holds what `verify` already computed; nothing new is evaluated. `index` goes at the same time (rule 22).

### 2.6 Where the matchers live

**A new entry, `@doeixd/metakit/vitest`.** It exports `matchers` (declared with an explicit interface type, so `pnpm namespaces:check`, which rejects an exported untyped object literal, passes) and, with part C, `describeClaims`; its declaration file holds the `declare module 'vitest'` augmentation. It imports `vitest` at run time and is the only MetaKit module that does. The package changes with it: `vitest` an optional peer dependency (as `vite` and `z3-solver` are) and a dev dependency; `vitest` added to `tsdown.config.ts`'s `neverBundle`; `entry-closures.test.ts` gains rows for `./vitest` and `./claim/check` (no SQL, Drizzle, store checker, Vite or `node:*`; `vitest` external), adds both to the `z3-solver` dynamic-import-only assertion, and every other entry excludes `vitest`.

It is a Vitest binding only. The first draft said Jest could use the same matchers; the entry imports Vitest, so a Jest project would fail to load it. A Jest binding, if someone asks, is an entry of its own over the same printers.

Rejected: `@doeixd/metakit/tooling` (row 263 keeps it free of `temporal*`, `prove*` and `node:*`); `@doeixd/metakit/tooling/verify` (the CLI's library would carry Vitest's types); a side-effect setup import (a module-level installer, which rule 23 forbids, and an exception to `"sideEffects": false`).

### 2.7 Alternatives weighed for part B

- **Snapshot the result.** Long, unstable across seeds and bounds, and shows no verdict.
- **Throw from `History.verify` on failure.** A data-dependent failure is a value (rule 11).
- **A matcher that evaluates the predicate itself to print its value.** A second judge; the value, if wanted, is carried by the result (2.5).
- **`toBeProved` reading `report.ok`.** Passes on undecided arms (2.2).
- **`toFindNoDefect` passing on `Unknown` now, with a warning.** Breaks principle 1; the variant it needs is row 276's to add.

---

## 3. Part C: claims about a machine, each a test

### 3.1 One declaration

```ts
import { Bool, Eq, Expr } from '@doeixd/metakit'
import * as Claim from '@doeixd/metakit/claim'
import * as Machine from '@doeixd/metakit/machine'
import { Mark, phase, TicTacToe2x2Machine as Game } from '../src/tictactoe2x2/index.js'

export const gameClaims = Claim.about(Game, ({ always, never, reaches }) => ({
  'no game is drawn': never(Machine.inPhase(phase.Drawn)),
  'O never wins': never(s => Eq.is(s.winner, Mark.O)),
  'a won game has a winner': always(s =>
    Expr.implies(Machine.inPhase(phase.Won)(s), Bool.not(Eq.is(s.winner, 'none'))),
  ),
  'X can win in three moves': reaches(Machine.inPhase(phase.Won), { within: 3 }),
}))
```

`Claim.about(machine, builders => record)` takes the machine and a function that receives four constructors bound to its state type, so a term builder `s => …` gets its type with no annotation. The machine must have a start, or every claim must say `from`; otherwise `about` throws at definition time (rule 11). The machine's start is the default, so the author never writes `Option.getOrThrow(Game.start)`.

It returns a `ClaimSet`: `claims`, the caller's record with each claim carrying its key as `name` (as `Machine.make` does for arms, row 55), so `gameClaims.claims['no game is drawn']` is typed and a misspelled key is an error on its line; and `assumed`, the claims every walk checks anyway (3.5), kept apart so they never collide with or widen the caller's keys.

A type sketch of this signature was compiled against the real fixtures with `pnpm typecheck:fast` (section 10): the state type of `s` is inferred; a misspelled field, a misspelled key and another machine's history passed to `run` are each an error on their line; `answer.claim` has the claim's type; and the matcher's return type follows the `Effect` or the value.

### 3.2 Four kinds, and what each means

| Constructor | Means | Quantifier (row 274 A) | Reads the term as |
|---|---|---|---|
| `always(term, options?)` | the term holds in every reachable state | for all reachable states | holds only where `true` |
| `never(term, options?)` | the term holds in no reachable state | for all | holds only where `true`; so `null` means "did not hold" and keeps `never` |
| `reaches(term, options?)` | some run reaches a state where the term holds, within `within` steps if given | there exists | holds only where `true` |
| `run(history)` | this run, replayed, does what each step expects | this one run | the history's own expectations |

**`never(term)` is `always(Bool.not(isTrue(term)))`, not `always(Bool.not(term))`** (review H3, probed in section 1). `isTrue` maps `true` to `true`, `false` and `null` to `false`, and lets a refusal through, so a refusal still decides before null (rule 3) and fails the claim. It is the helper `Machine.phases` already uses for its guards (`machinePhases.ts:120-131`), exported once from where it lives. With it, `never(P)` and `reaches(P)` are exact duals on `true`, `false` and `null`, matching the walk's target test (`hit === true`) and the prover's `holdsOf` (`value === true`). `always(term)` keeps the walk's reading (`null` fails), which is what an author writing `always` means.

Options are the claim's **assumptions**, part of its key (row 274 A): `from` (the starts; default the machine's start), `inputs` (narrowed input Schemas per arm, built with `Temporal.narrow`), and `within` (a depth). Budgets are not assumptions; they belong to the run (3.6) and are recorded in the evidence's coverage.

`run(history)` takes what `History.verify` takes (`History<M> | Decoded<M> | AuthoredFor<M>`), so a recorded or generated run can be a regression claim. A step whose expectation is a bare `Expect.admitted()` checks only that the step was admitted; the guide's author found such runs let mutants survive. The answer counts these steps and the annotation shows the count (`2 of 2 steps check only acceptance`); D's mutant report names what survives. A predicate is not required: an acceptance-only step is a fair way to set up a later step.

Step claims ("a won game takes no move") are the fifth kind and are deferred: the walk takes no step predicate from a caller. They reopen when a build needs one an arm's `ensures` cannot carry. Claims about a transition contract stay with W12 item 64 (the review agreed).

### 3.3 A claim is a term, and it is row 274's claim

Each term is an ordinary MetaKit expression over the state, built from core operators. Phases are named by reference: `Machine.inPhase(phase.Drawn)` returns the state predicate "the phase field holds `Drawn`". It needs the field's path, which `Machine.phases` knows when it makes the references; `Machine.states` makes its references through `refOf(name)` (`machineMakeStates.ts:180`), which must be handed the path too, inside `state-tree-budget.test.ts`'s ceilings. `inPhase` is also what an `explore` invariant and a Schema's `Expr.refine` take.

A claim is row 274 A's value: its key hashes the machine's definition hash, **the identities of the foreign implementations the machine's arms call** (the first draft left these out; a claim's truth depends on them, review M6), the reference's version, the term, the assumptions, the domain and the quantifier. Item 70 builds the value and its key; part C builds on it. `metakit obligations` and `verify` report these same claims (row 274 F replaces `ObligationClaim.claim: string` with the value).

**Which other readers read a claim.** The first draft said SQL reads every claim; it does not (review H4). `Sql.toCheck` takes a Schema, not an expression, and a `CHECK` constraint holds of every stored row, so it cannot say "from these starts", "with these inputs" or "within two steps". So: an `always` or `never` claim **with no `from`, `inputs` or `within`** is also a row predicate, and `Sql.toWhere` lowers its term to the `WHERE` clause that finds rows breaking it; every other claim is not offered to SQL, and the tooling's report says so by name. SQL finds stored rows that break a claim; it never answers the claim.

### 3.4 Which reader answers, and in what order

Each claim is asked of the readers that can read the whole of it, cheapest first, and asking stops when the answer is *final* (a refutation that replays, or establishing evidence whose coverage contains the claim's domain) or meets the claim's requirement. A reader that cannot read part of a claim is not asked; the answer lists it with the reason ("the prover does not read `within`").

| Kind | Reader | Reads | Refuses by name | Its answer becomes (row 274 C) |
|---|---|---|---|---|
| `always`, `never` | 1. the walk, `Temporal.explore` with the claim's term as its one invariant | everything: starts, narrowed inputs, `within` as `maxDepth` | — | `Defect` breaking this term, or `StartDefect`: **Refuted** (produced by the reference in this run, rule 46). *Complete* (row 276): **Established**, exhaustive. *Bounded with no defect* (row 276's split, 2.2): **Tested**, with its coverage. `Unknown` (inconclusive: no step, an `arbitraryError`, an arm with no input drawn, a refused arm): **Unknown**. A `Defect` of another claim: **Unknown** (3.5) |
| | 2. the prover, `Prove.machine(machine, { invariants: [term] })` | starts given as the machine's start or a start Schema (base case: the term at the start, or `Prove.invariant(startSchema, term)`) | `within` (a bounded claim is not an inductive one), `inputs` narrowing, client mode | every arm proved, the base case true, nothing vacuous: **Established**, through row 274 D's rule 4. An arm refuted: `Temporal.diagnose` classifies it; `Defect` (a reachable, replayed witness the walk missed) makes the claim **Refuted** (rule 46); `NotInductive` adds no evidence and is reported as "not inductive: the term needs a stronger invariant". `Unknown`: no evidence |
| `reaches` | the walk, `Temporal.reach` with `maxDepth` set to `within` | everything | — | `Reached`: **Established** (a witness serves an existential, row 274 D rule 2). `Unreached` and *complete*: **Refuted**, once row 274 C is amended (below). `Unreached` otherwise: **Unknown** |
| `run` | `History.verify` with the reference runner | the history | — | passed: **Established** by replay for that run. `Differs`: **Refuted**. `Exceeded`, `Unsupported`, `Missing`, `Failed`, `Drifted`, `Partial`: **Unknown**, with the reason |

**The prover's `invariants` option, specified** (review H4, each point confirmed in the source):

- The invariants are hashed into the proof's subject. `throughStore` keys a proof on the arm's contract, the state Schema, the front, the timeout and the facts (`prove/machine.ts:138-147`); without the invariants in that key, a proof kept for the machine with no invariant would be reused as `True [reused]` for any term.
- Each term is a dedicated inductive goal: assumed of the state before the step, asserted of the state after, checked at the starts, with non-vacuity asked at the starts only. It is not passed as `Prove.assume`, which would record it as a declared assumption.
- Tier 3 does not stop early when the arm has no `ensures` but invariants are given (`prove/transition.ts:402`); the row-by-row check reads the invariants as well as the Schema's refinements (`:528-534`); and `witnessReport` names the broken invariant in `violated` (`prove/witness.ts:326-334` reads only the Schema's refinements today).
- Claims are proved one at a time, so two claims that are inductive only together are each "not inductive". Proving a claim set together is row 276 H's promotion loop, not this option.

**`reaches` refuted by exhaustion needs row 274 C amended** (review M6). Row 274 C defines *Refuted* as a replayed counterexample. For an existential claim the counterexample is the absence of any run, which only exhaustive or proved evidence shows. Until item 70's combiner admits that (an amendment owed to row 274, raised in section 9), a complete `Unreached` answers **Unknown** with the note "no run reaches it in the complete walk; this refutes the claim once row 274 C admits exhaustive refutation of an existential".

The prover is asked only when the claim requires `Established` and the walk's answer is not final. `Claim.established` and `Claim.tested` are values (rule 22).

### 3.5 What an answer says

`Claim.check(claim, options?)` returns an `Effect` of an `Answer`: the claim (by reference), its standing, `holds`, and each piece of evidence with its method, reader and version, and coverage or artifact; the readers not asked, with why; and, for `run` claims, the count of acceptance-only steps. `Claim.pretty(answer)` prints it through the machine's Schemas (the claim carries the machine), failing closed as 2.4 says. A passing `it` is annotated with one line through Vitest's `context.annotate`, which returns a promise and is awaited:

```text
✓ no game is drawn            tested: a walk of 29 states, every input of Play enumerated, nothing cut
✓ no game is drawn            established: proved by z3 for every state the Schema admits (Play)
✗ no game is drawn            refuted: a run of 4 steps from the start reaches Drawn
```

**`Unknown` fails the test, by name,** saying what stopped each reader: a bound, a sampled input with no draw, an `arbitraryError`, a refused part of the claim, a timeout, or a walk that stopped at **another claim's defect** (`the walk stopped at a write the state Schema refuses; see "the state Schema holds"`). An `Unknown` is never printed as "holds".

**A cut walk is `Tested`, and says it was cut.** The 3×3 game's complete walk takes about 63 seconds and 48,600 steps (the guide's author's measurement); the walk's default bounds (500 states, 5,000 steps) cut it. A cut walk that took steps, drew an input for every active arm and found no defect is *bounded with no defect*: **Tested**, annotated `tested: cut by maxStates (500 states, of more); inputs of Play enumerated`. Such a claim passes by default and never reads as complete. An author who wants the 3×3 claim *established* asks for it, and gets the prover where it can read the claim, or a complete walk by raising `bounds` for that declaration (and accepting its time).

**The assumed claims.** Every walk checks the state Schema's refinements and every arm's `ensures`. `Claim.about` adds them as claims of origin *assumed* (row 274 G), in the set's `assumed` field: `the state Schema holds`, and one `keeps its ensures` per arm (named by the arm). They are cases of `describeClaims` like the others, and each can run alone: run alone, it takes its own walk with no invariant; inside one `describeClaims` run, walks with the same machine, starts, inputs and bounds are shared, so the assumed claims usually cost nothing more. A declaration of `run` claims only still has them, at the cost of one walk: they are claims about the machine whatever else is declared.

**One walk per claim.** `explore` stops at the first defect, so claims with different terms take a walk each. The review agreed not to add a shared-walk mode to `explore` before row 277 B's captured graph, which makes every claim a reading of one graph.

### 3.6 Running claims in a test

```ts
import { describeClaims } from '@doeixd/metakit/vitest'
import { gameClaims } from './tictactoe2x2.claims.js'

describeClaims('tic-tac-toe 2×2', gameClaims)
```

`describeClaims(name, set, options?)` calls `describe(name, …)` and one `it` per claim, named by its key, the assumed claims after. Each `it` runs `Claim.check` (the test writes no `Effect.runPromise`), fails with `Claim.pretty(answer)` when `holds` is false, and annotates on success. It needs no setup file. Its options, which are also `Claim.check`'s, belong to the run, not the claims:

- `bounds`, for the walks (the walk's defaults otherwise);
- `historyBudget`, for `run` claims, defaulting to `metakit verify`'s (10,000 steps);
- `timeoutMs`, for the prover per arm (default 10,000, the prover's);
- `layer`, for an `Effect` that needs services.

Each `it`'s Vitest timeout is set from them (the prover's time per arm times the arms, plus the walk's), so a slow proof ends as an `Unknown` with "the prover timed out", printed by `Claim.pretty`, rather than as Vitest's bare timeout after its default five seconds.

`@doeixd/metakit/claim` and `/claim/check` import no Vitest; another runner calls `Claim.check` and `Claim.pretty`.

### 3.7 The 2×2 test, rewritten (proposed; types sketched, not built)

```ts
import { Effect, Option } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr } from '@doeixd/metakit'
import * as Claim from '@doeixd/metakit/claim'
import * as Machine from '@doeixd/metakit/machine'
import * as Temporal from '@doeixd/metakit/temporal'
import { describeClaims } from '@doeixd/metakit/vitest'
import { Mark, phase, TicTacToe2x2Machine as Game } from '../src/tictactoe2x2/index.js'

const marks = <Env>(board: Expr.Expr<Env, ReadonlyArray<string>>) =>
  Arr.count(board, cell => Bool.not(Eq.is(cell, Mark.Empty)))

describeClaims(
  'tic-tac-toe 2×2',
  Claim.about(Game, ({ always, never, reaches }) => ({
    'no game is drawn': never(Machine.inPhase(phase.Drawn), { requires: Claim.established }),
    'O never wins': never(s => Eq.is(s.winner, Mark.O)),
    'every won game ends on the third move': always(s =>
      Expr.implies(Machine.inPhase(phase.Won)(s), Eq.is(marks(s.board), 3)),
    ),
    'nobody has won after two moves': never(s => Bool.not(Eq.is(s.winner, 'none')), { within: 2 }),
    'X can win in three moves': reaches(Machine.inPhase(phase.Won), { within: 3 }),
  })),
)

describe('tic-tac-toe 2×2: the walk', () => {
  it('visits 29 states and never takes the declared edge into Drawn', async () => {
    const { stats } = await Effect.runPromise(Temporal.explore(Game))
    expect(stats.statesVisited).toBe(29)
    expect(Option.getOrThrow(stats.phaseCoverage).uncovered).toEqual([
      { phase: phase.Playing, arm: Game.transitions.Play, to: phase.Drawn },
    ])
  })
})
```

- **Moved to claims:** the hand walk's "X wins on the third move" and "no node is Drawn", and "holds the state rules at every node" (an assumed claim). `no game is drawn` asks for `Established` and gets it from the prover today (the prover reads it: no `within`, the machine's start) and from the complete walk once row 276 lands. `nobody has won after two moves` has `within`, so the prover is not asked and the walk answers.
- **Kept:** `gameTree`'s counts (row 286 D rewrites it on row 277 B's graph); "refuses every move on a finished game" stays a loop until step claims exist, with a comment saying so; `Machine.reachability` reporting `Drawn` reachable (row 286 A).
- **The coverage assertion compares references.** `arm` in place of `message` depends on row 277 A's declared graph holding arms (section 6).

### 3.8 The booking test's histories, rewritten (proposed)

```ts
describeClaims(
  'booking: runs',
  Claim.about(BookingMachine, ({ run }) => ({
    'a booking, then a reschedule': run(bookingHappyHistory),
    'an overlapping booking and a reversed interval are refused': run(bookingConflictHistory),
  })),
)

it('meets the two contracts it was written against', async () => {
  await expect(History.verifyContract(ReserveSlotContract, ReserveSlot, reserveSlotContractHistory)).toPass(BookingMachine)
  await expect(History.verifyContract(RescheduleSlotContract, RescheduleSlot, rescheduleSlotContractHistory)).toPass(BookingMachine)
})
```

The machine histories become `run` claims; the contract histories stay assertions until item 64 (`History.verifyContract` without `budget` assumes section 11's default). The `affordances` lines become `toContain(BookingMachine.transitions.ReserveSlot)` with section 6.

### 3.9 Alternatives weighed for part C

- **A new walker or assertion language beside `Temporal` and `History`** (row 287; row 277's rejection of `Temporal.graph`).
- **Each claim a separate exported constant.** Repeats the machine and gives no place for the assumed claims.
- **An exported boolean read as a claim by convention** (row 276's rejection).
- **`describeClaims` taking `describe` and `it` as arguments.** Saves no dependency the entry exists to avoid.
- **Running the prover by default.** Seconds per claim for evidence most tests do not ask for.
- **Passing on `Unknown` with a warning.** Principle 1.
- **`never(term)` as `always(Bool.not(term))`.** Disagrees with `reaches` on `null` (section 1).
- **Assumed claims mixed into the caller's record.** Widens `keyof` and can collide with the caller's names.
- **The prover answering a bounded claim by proving the unbounded one.** It would answer a different claim (principle 3).

---

## 4. Part D, in brief: mutants from terms

The project's mutation specs find their target by exact text; a refactor breaks them (twelve went stale on 2026-12-19). Where the code under test is a MetaKit definition, the mutation can be made from the definition.

- **What a term-mutant spec names.** The definition by typed reference (the arm, or a rule of a policy), the kinds, a location inside the term, and what must kill it: a claim set or histories. A renamed arm is a compile error, not a stale anchor. A location is a `nodePath` of numbers today; naming it by reference is D's review's question.
- **Each case of a `choose` is a location.** Mutants of a `choose` arm today change the combined guard, not one case (the guide's author's finding), so a mutant cannot say "the `Drawn` case's condition". D's spec addresses a case; this joins row 286 E's question of whether a case has a name.
- **A spread sample, not the first N.** `maxMutants` keeps the first N in generation order, all from `Play`'s guard on the 2×2 machine (filed by the guide's author). The cap draws across arms, locations and kinds in turn.
- **How it composes.** `Conformance.checkMachineMutants` verifies histories against each mutant; D adds claims as killers (a mutant is killed by a claim whose answer is `Refuted` on it), named by reference. The mutants run in the test process; `pnpm mutate --check` lists them with the text specs and suggests where a moved text anchor went. `/claim` and `/claim/check` must not import `/conformance`, so `checkMachineMutants` can import them without a cycle.
- **Evidence it would pay.** "Never Drawn" with the Schema's own rules kills 198 of 512 mutants of the 2×2 machine (all through the Schema) and lets 314 survive.

---

## 5. Where it lives and what it imports

| Entry | Holds | May import | Must not import |
|---|---|---|---|
| `@doeixd/metakit/history` | `History.pretty` (reader module); at the gate, the `Verification` fields | as today | as today |
| `@doeixd/metakit/temporal` | `Temporal.pretty` | `/history`'s printer | as today |
| `@doeixd/metakit/prove` | `Prove.pretty`; `Prove.machine`'s `invariants` option | `toolingVerifyWitness`'s scrubbers, moved to a leaf module both import | as today |
| `@doeixd/metakit/machine` | `Machine.inPhase` (a helper), the exported `isTrue` | as today | readers |
| `@doeixd/metakit/claim` (new, browser-safe) | `Claim.about`, the four constructors, `Claim.established`, `Claim.tested`, the claim and `ClaimSet` types | values only (rule 26) | any reader, `vitest`, `/conformance` |
| `@doeixd/metakit/claim/check` (new) | `Claim.check`, `Claim.pretty`, the `Answer` type | `/claim`, `/history`, `/temporal`, `/prove` (z3 dynamic only), item 70's combiner | `vitest`, SQL, Drizzle, `node:*`, `/conformance` |
| `@doeixd/metakit/vitest` (new, test-only) | `matchers`, `describeClaims`, the augmentation | `vitest`, `/claim/check`, the printers | SQL, Drizzle, `node:*` |

The review found the first draft's single `/claim` entry wrong for its own purpose: a user writing a claims manifest for the browser-safe tooling may import only public entries (rule 23), and an entry holding `Claim.check` drags the walk, `effect/Arbitrary` and the prover into it. So the values and the reader are two entries. Inside them, the value module is `claimMake.ts` (role `value`) and `claim.ts` is a thin entry re-exporting it, since `import-graph.test.ts:285` requires an entry to declare nothing of its own; likewise `claimCheck.ts` and `claimCheckEntry.ts`.

**Costs (plan §4.3).** Estimated, measured at build: `/claim` a few kilobytes minified (constructors over existing terms; no reader), with a use fixture holding it to its modules; `/claim/check` and `/vitest` are test and tooling entries, held by `entry-closures.test.ts` rather than a page budget. Type cost: `Claim.about`'s mapped return type and the matchers' conditional return type are measured on a representative file against the 10% bound, and `Phase` gaining its path is measured against `state-tree-budget.test.ts`'s ceilings (28,200 instantiations; a 6,800-character declaration).

---

## 6. Typed results, and arms at every taker

Rule 22: a thing is named by a string once, where it is defined; elsewhere by the value. Strings remain at a definition, on the wire and in text for people.

**Every taker takes the arm, and a bare transition is a compile error.** The guide's author passed the original transition (`Play`) where an arm (`Game.transitions.Play`) was wanted, to `History.author(...).send` and to `explore`'s `arms`; it compiled and threw at run time (filed). An arm is the transition with `name` set (row 55), and the takers' parameter types accept the transition's structural type. Every taker (`send`, `arms`, `pin`, `allowUnknown`, `Machine.intent`, `Pairs.walkPair`, `mutantsOfMachine`'s `arms`, and the claims' `from`/`inputs` where they name arms) requires the arm type with its literal `name`, so the mistake is an error on its line; a type test holds each.

**Results that code reads.** Found by searching `examples/metakit/test`, `packages/metakit/test` and the packages; the review corrected several counts.

| Result | Field today | Becomes | Callers that change |
|---|---|---|---|
| `Temporal.EdgeCoverage` | `message: Tag` | `arm` | phase-coverage tests, the 2×2 test; **depends on row 277 A**, since `PhaseCoverage.children` is built from `Machine.phaseTable`, whose rows hold `message: Tag` (`machinePhaseGraph.ts:430`) |
| `Temporal.ExploreResult.StartDefect` | `invariantIndex` | `invariant` (the predicate passed) | `temporal-scenarios.test.ts:584` |
| `Temporal.ExploreResult.Defect` | the witness's claim | gains `violated` (the arm, the predicate or the state Schema); the witness keeps the tag | none |
| `Temporal.ArmInputSummary` | `tag` | `arm` | input-coverage tests |
| `History.Difference.Predicate`, `Invariant` | `index` | the predicate (2.5) | history tests |
| `Prove.MachineProofEntry` | `tag` | `arm` | prove tests, `toolingVerify`, `dogfood-treasury.test.ts:1093`, `dogfood-opaque.test.ts:587`, `machine-conformance`, `machine-states-choose-mixed`, `prove-optional-null-write`, `prove.test.ts`; **and `Temporal.diagnose`'s input type `ProofReportInput` (`temporalDiagnose.ts:36`) with six sites in `temporal-shrink-diagnose.test.ts`** |
| `Machine.affordances` | `available`, `disabled`, `pending` as tags | arms | 15 test files across `examples/metakit/test` and `packages/metakit/test`, `examples/metakit/src/demo.ts:113,118`, and four mutation specs. **Not `packages/agent`**, which calls `Transition.can` (the first draft was wrong) |
| `Prove.PolicyConsistencyReport.unreachable` | rule names | the rules | `booking.test.ts:138`, `dogfood-invoice.test.ts:335,373`, `policy-soundness-review.test.ts:440` |
| `Conformance.MutantLocation.MachineArm.arm`, `MutantKiller.Proof.arm`, `MutantKiller.History.index` | tag, tag, index | arm, arm, the history or claim | part D |
| `Machine.Reachability`, `EdgeCoverage.phase`, `.to` | phase references already | unchanged | tests comparing `.name` (`dogfood-workflow.test.ts:78`, `tictactoe2x2.test.ts:72`) compare the references |

**Kept as strings:** `Temporal.WalkObligation.name`, `of` and `over`. The first draft proposed a pair of arms; the review showed why not, and the source agrees: `WalkObligation` describes protocols with no MetaKit arms (row 55 kept `of` and `over` as strings for Remote's protocols), `packages/sync/src/convergence.ts` and `pairs.ts` use it, and `Temporal.Evidence` holding it is kept plain data so it crosses `structuredClone` (`temporalReport.ts:33,169`); an arm holds Schemas and functions. Records keyed by the definition's own keys also stay (`report.verdicts.fullRefund`). `Machine.phaseOf` is deferred (the review: narrow use that row 276 C's dead-end classification replaces).

This reopens row 55's "Reports stay keyed by tag" for in-process lists and fields read by code; what row 55 got right stays (printed text, histories, evidence records, protocols). The `Temporal` changes join rows 276 and 277's one review and build of the same types.

---

## 7. What it breaks, moves and costs; build order and size (revised)

**Breaks.** B: nothing (a new entry, new printers). At the gate: History's fields; the six `format()` closures and their callers, `packages/plus/src/laws.ts` among them; section 6's fields (about 40 test files counted by the review, `demo.ts`, four mutation specs, `ProofReportInput`); arm types at every taker. C: nothing existing.

**Build order:**

1. **B, before the gate** (after this revision is accepted, and Jev): `History.pretty`, `Temporal.pretty`, `Prove.pretty` with fail-closed redaction, structure-only without the machine; `toPass`, `toDiffer`, `toReach`, `toFindDefect`, `toBeProved`, `toBeRefuted`; the `/vitest` entry and its package changes. Golden-text tests on the 2×2 and booking fixtures, the redaction probes of section 8, and a mutation spec.
2. **With rows 276 and 277's build, after the gate:** the *bounded with no defect* variant and `toFindNoDefect`, `toBeComplete`; section 6's `Temporal` changes; `EdgeCoverage.arm` after row 277 A.
3. **At the gate, in History's lane:** the `Verification` fields of 2.5 with their redaction design; the `format()` closures onto `pretty`; the arm types at every taker; section 11's History defaults.
4. **C, after the gate, item 70 and item 16's reader review:** `/claim`, `/claim/check`, `Prove.machine`'s `invariants` option, `Machine.inPhase` and `isTrue`, `describeClaims`; row 274 C's amendment for existential refutation first.
5. **D's design review after B.**

**Size.** B: two bouts (unchanged; the History fields left it, fail-closed redaction and two more matchers came in). Section 6 and `toFindNoDefect`: about ten source files and forty test files, in rows 276 and 277's build. History's gate work: one bout. C: four bouts, up from three, because `Prove.machine`'s `invariants` option touches the proof key, Tier 3, the row-by-row check and `witnessReport`.

**Stage.** All stage 1 (W9). `docs/direction.md`'s "The order" governs later-stage work and does not by itself hold any of this back; the plan's §7 rule ("Do not start new surface … until W1, W2 and W4 are done") holds C and the gate items. B is admitted before it because its matchers produce no answer and widen no existing entry's types: it adds one test-only entry and printers.

---

## 8. Reviews owed

- **Jev** on `/vitest`, `/claim`, `/claim/check`, the printers, and, at the gate, History's fields and section 6, split by file.
- **A security review of the printers before B merges:** a machine with a `Schema.Redacted` field in its state, an input and an emitted record, and one whose Schema fails `History.schema`; each in a failing history, a raw command, a walk's witness, a prover witness and a report. Nothing secret prints; every withheld value says so.
- **A types review:** `Claim.about`'s inference, the matchers' declarations (`Proof` accepted, a judge's `Verdict<Refusal>` refused by `toBeProved`), arm types at every taker; rule 39's table rows for each result and its `Effect` into its matcher with no annotation, under `exactOptionalPropertyTypes`.
- **Mutations** (rule 18): each `pass` flipped, `.not` allowed where refused, an `Effect` failure returned as `{ pass: false }`, `report.ok` read in place of the entries, a vacuous `True` passed, a value printed without the codec; for `Claim.check`: `never` built with `Bool.not` alone (killed by the nullable fixture of section 1), the reader order swapped, another claim's `Defect` read as `Refuted`, a complete `Unreached` read as `Refuted` before row 274 C's amendment, `Unknown` passed, the prover asked a claim with `within`, the invariants left out of the proof key.
- **A design review of row 276's split** (bounded with no defect apart from `Unknown`), which this note asks of that row.

---

## 9. Open questions

**Decided since the first draft** (the review's answers, each checked):

1. History's fields go to the gate, not B (2.5).
2. `toFindNoDefect` stays the name and waits for row 276's split; `toBeComplete` is added with it; no flag on one matcher (2.2).
3. No shared-walk mode on `explore` before row 277 B (3.5).
4. The prover's `invariants` option differs from narrowing the Schema in the ways listed in 3.4, which the build must cover.
5. `Machine.inPhase` is exported; `Machine.phaseOf` is deferred (section 6).
6. `affordances` returns arms; its premise about `packages/agent` was false (section 6).
7. `Claim.about` does not take a transition contract; that stays with item 64 (3.2).

**Still open, for the maintainer or a later row:**

1. **Row 274 C's amendment:** may exhaustive or proved evidence refute an existential claim (3.4)? Owed to item 70's note; `reaches` reports `Unknown` until it is decided.
2. **Row 276's split:** a *bounded with no defect* answer apart from `Unknown` (2.2). Owed to row 276's design review.
3. **`History.verify`'s budget default** (section 11, item 4): the maintainer made the budget required; this note proposes a finite default.
4. **Whether a failed predicate carries its read values** (2.5), designed with History's gate fields.

---

## 10. Findings on the way, and what this note rests on

**Findings** (each for its lane, not built here):

- **`Temporal.generate` accepts `invariants` and never checks them** (`GenerateOptions` extends `ExploreOptions`; `generate` runs the walk with `stopOnDefect: false`, `temporalGenerate.ts:86`). A W9 issue.
- **Four sanitizers answer "print this without a secret"** with two markers (2.4). A rule 32 census entry.
- **`MachineProofReport.format()` prints unscrubbed witnesses and reproducers** (`prove/machine.ts:69-73`, `prove/witness.ts:335`), the leak row 263 H1 closed for the tooling and not for the report's own text. A finding for the soundness lane (it is a printed path today).
- **`History.verify` drops a failed state codec silently** (`historyVerify.ts:168-169`) and `History.author` never checks `History.schema`. A History issue: a history for a machine that fails `History.schema` should be refused where it is made.
- **The 2×2 claim "never Drawn" is provable today** (section 1).

**Probes** (throwaway Vitest files under `packages/metakit/test`, named `zz-probe-testing-*.test.ts`, run with `npx vitest run <file>` from the repository root on 2026-12-19, and deleted):

- `explore` and `reach` on the 2×2 machine; `EdgeCoverage` phases identical to the references.
- `explore` with "never Drawn" on 512 mutants of the 2×2 machine: 198 `StateInvariant` defects, 314 `Unknown`.
- The rows-only 2×2 machine: `Defect` on "never Drawn"; `Prove.machine` and `Prove.transition` on the real machine.
- `History.verify` of the booking histories against the booking mutants.
- A prototype printer and two matchers on the two fixtures (the texts of 2.3).
- A type sketch of `Claim.about`, `Claim.check` and `toHold`, compiled with `pnpm typecheck:fast packages/metakit`.
- `Formatter.format` and `Schema.toFormatter` on a `Redacted` field.
- **For the review:** a nullable-field machine, where `Bool.not(Eq.is(winner, 'O'))` gave `Unknown` (not the review's predicted `StartDefect`) and `Bool.not(Ord.gt(score, 5))` gave `StartDefect` while `reach(Ord.gt(score, 5))` gave a complete `Unreached`; and a Vitest matcher returning `{ pass: false }`, which passes under `.not`.

**Read:** the files listed in the first draft, and for the review `historyAuthor.ts`, `historyVerify.ts:160-172`, `historyTypes.ts:88-102`, `prove/machine.ts:23-170`, `prove/witness.ts:268-337`, `prove/transition.ts:398-404`, `prove/solve.ts:54`, `verdict.ts:30-42`, `ops/bool.ts:45-57`, `temporalBfs.ts:318-588`, `temporalInputs.ts:370-392`, `temporalDiagnose.ts:36-60`, `machinePhases.ts:118-132`, `machineMakeStates.ts:180-190`, `machinePhaseGraph.ts:386,425-432`, `sql.ts:95-130`, `toolingVerifyWitness.ts:73-144`, `temporalReport.ts:33,169`, `mutantKinds.ts:229,274`, `packages/plus/src/laws.ts:45-48,166`, `scripts/namespaces-check.mjs:160-168`, `tsdown.config.ts:15`, `import-graph.test.ts:280-287`, Vitest 5.1.2's `TestContext.annotate` type. Searched: users of `WalkObligation` (metakit, `packages/sync`), callers of `affordances(` (15 test files; none in `packages/agent`).

---

## 11. The guide author's friction, decided

From writing `packages/metakit/docs/testing.md` (part A):

| # | Friction | Decision | Where |
|---|---|---|---|
| 1 | Passing the original transition where an arm is wanted compiles and throws (filed) | Every taker requires the arm type; a bare transition is a compile error, held by a type test per taker | §6, at the gate |
| 2 | `expect(History.passed(run)).toBe(true)` gives no reason | `toPass` and `History.pretty` | §2 |
| 3 | `machine.start` is an `Option`, so every author call is `History.author(M, Option.getOrThrow(M.start))` | `Claim.about` defaults to the machine's start. `History.author(machine, start?)` takes the start as optional, defaulting to the machine's, and throws at definition time when there is none (rule 11) | §3.1; History, at the gate |
| 4 | `verify` demands a budget even for a 4-step history | `History.verify`'s budget becomes optional with a finite default (`metakit verify`'s: 10,000 steps), recorded in the result so the answer still says what bounded it. The finiteness the maintainer required is kept; the ceremony goes. Marked for the maintainer, since he made it required | §9; History, at the gate |
| 5 | `Effect.runPromise` everywhere; `explore`'s `stats` too big to print | Matchers and `describeClaims` take `Effect`s; `Temporal.pretty` summarizes `stats` (counts, cut, first dead end only, coverage as a fraction) | §2.2, §2.3 |
| 6 | A bare `Expect.admitted()` checks only acceptance and lets mutants survive | No predicate required; the claim answer counts acceptance-only steps and the annotation shows them; `toPass` does not warn (a matcher only prints its verdict); D's survivors name the gap | §3.2 |
| 7 | `maxMutants` keeps the first N in generation order (filed) | The cap draws across arms, locations and kinds in turn | §4 |
| 8 | A complete walk of the 3×3 game takes about 63 s (48,600 steps) | `Claim.about` uses the walk's default bounds; a cut walk is *Tested* and says it was cut; *Established* comes from the prover or from bounds the author raises for that declaration; `describeClaims` sets each `it`'s timeout from the run's options | §3.5, §3.6 |
| 9 | Mutants of a `choose` arm change the combined guard, not one case | D's spec addresses one case of a `choose`; joins row 286 E's question of naming cases | §4 |

---

## 12. Disposition of the design review

Review: [`design-review-testing-2026-12-19.md`](./metakit/probes/design-review-testing-2026-12-19.md). Fourteen findings, all accepted: H3 with its example corrected (the probe refutes the `Eq.is` case and confirms the class), L3 in part; none rejected.

| Finding | Verdict | Evidence | Section changed |
|---|---|---|---|
| **H1** redaction argument fails on four paths | Accepted | `historyAuthor.ts` has no `History.schema` call; `historyVerify.ts:168-169` drops a failed codec; `historyTypes.ts:88-92` `RawCommand` is `unknown`; `prove/machine.ts:69-73` and `prove/witness.ts:335` print raw; `toolingVerifyWitness.ts:73,103` scrubbers exist | Principles; 2.3, 2.4, 2.5; §8; §10 |
| **H2** `Unknown` passes in four places; `.not` and Effect failure trap | Accepted | `prove/machine.ts:162-168` (`ok` with undecided arms); `verdict.ts:36-41` (`vacuous`); probe: `{ pass: false }` passes under `.not`; `temporalBfs.ts:588` (`exhausted` from caps only) | Principles; 2.1, 2.2 (`.not` refused, `toBeProved` reads entries, vacuous fails, `toFindNoDefect` deferred); 3.4, 3.5 |
| **H3** `never` via `Bool.not` breaks on null and contradicts `reaches` | Accepted, example corrected | `ops/bool.ts:52` (`nulls: 'strict'`); `temporalBfs.ts:325` (null fails); `:359,520` (`hit === true`); probe: `Ord.gt` on a null field gives `StartDefect` for never and complete `Unreached` for reaches; the review's `Eq.is` example does not, since `Eq.is(null, 'O')` is `false` | §1; 3.2 (`never` = `always(not(isTrue))`); §5 |
| **H4** walk, prover and SQL do not read a claim the same way | Accepted | `sql.ts` `toCheck` takes a Schema, `toWhere` an `Expr`; `prove/machine.ts:138-147` key lacks invariants; `prove/transition.ts:402,528-534`; `prove/witness.ts:326-334`; `temporalDiagnose.ts:56` `Defect` variant | Principles; 3.3 (SQL eligibility), 3.4 (per-reader reads/refuses table, `invariants` spec, `Defect` → Refuted) |
| **H5** `WalkObligation.name` to arms breaks protocols and `structuredClone`; `format()` census short | Accepted | `packages/sync/src/convergence.ts`, `pairs.ts` use it; `temporalReport.ts:33,169`; `mutantKinds.ts:274`, `machinePhaseGraph.ts:386`; `packages/plus/src/laws.ts:45-48,166` | §6 (kept as strings), 2.4 (six closures and their callers) |
| **M1** `Proof` carries a flat witness, not a `WitnessReport` | Accepted | `prove/solve.ts:54` | §1, 2.2, §8 (types review on `Verdict<Refusal>`) |
| **M2** `{ predicate, value }` cannot print `next.revision is 0` | Accepted | `Verification` holds no post state | 2.3 (prints the outcome only), 2.5, §9 |
| **M3** entry, bundler and guard details | Accepted | `namespaces-check.mjs:164`; `tsdown.config.ts:15`; `import-graph.test.ts:285`; `entry-closures.test.ts:113-130,211` | 2.6 (Jest claim dropped, package changes), §5 (`/claim` split, `claimMake.ts`) |
| **M4** typed-result blast radius undercounted | Accepted | no `affordances` in `packages/agent/src`; 15 test files call it; `temporalDiagnose.ts:36` `ProofReportInput.tag`; `machinePhaseGraph.ts:430` | §6 |
| **M5** assumed claims underspecified | Accepted | design | 3.1 (`ClaimSet` with `assumed`), 3.5 (standalone, shared walks, run-only sets) |
| **M6** foreign identities; existential refutation not in row 274 C | Accepted | row 274 A lists implementation identities; row 274 C defines Refuted as a replayed counterexample | 3.3, 3.4, §9 (amendment owed) |
| **L1** run options, async `annotate`, timeouts | Accepted | Vitest 5.1.2 `annotate` returns `Promise<TestAnnotation>`; prover default 10 s against Vitest's 5 s | 3.5, 3.6 |
| **L2** `refOf` and the state-tree budget; `run` too narrow | Accepted | `machineMakeStates.ts:180,189` | 3.2, 3.3, §5 |
| **L3** §4.3 costs; "five matchers"; `/claim` must not import `/conformance` | Accepted in part | the costs are estimates to be measured, not measured here | §4, §5, §7 |
