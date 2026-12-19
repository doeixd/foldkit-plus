# Testing a machine: matchers that say why, and claims as tests

**Status:** Design note for [row 287](./metakit/decisions/287.md) parts B and C, with D in brief (W9 step 5). Written 2026-12-19 from the source and from probes run that day on the 2×2 tic-tac-toe and booking examples. Owed before code: a design review by the other model family, then Jev on the API (section 8). B builds after that review; C after the review and the W1, W2 and W4 gate.

**Governing rows and rules:** rows 55 (members named by the member), 69 and 276 (the walk and its *complete* answer), 210 (mutants, the CLI), 263 (the tooling entries), 274 (claims and evidence), 277 (the captured graph; one walk, not two), 286 (what the 2×2 example showed). Plan rules 2, 22, 23, 24, 26, 29, 33, 46.

---

## The problem

You wrote a machine: named states (*phases*, such as `Playing`, `Won`, `Drawn`), and the *transitions* (also called *arms*, such as `Play`) that move between them, each a guard and a list of writes built from MetaKit expressions. Now you want to know whether you wrote the rules you meant. Three questions come up in every example in this repository:

1. Does this particular sequence of moves do what I expect?
2. Is there any sequence that reaches a state I never want (a draw on a 2×2 board), or breaks a rule I always want (a won game has a winner)?
3. Can the machine get somewhere at all (can X win), and how fast?

MetaKit already answers all three, in four namespaces:

- A **history** (`@doeixd/metakit/history`) is a run written as data: a start state and a list of messages, each with what you expect (`History.author(machine, start).send(arm, input, Expect.refused('Guard'))`). `History.verify` replays it through the reference evaluator and returns a `Verification`; `History.passed(verification)` is its verdict.
- A **walk** (`@doeixd/metakit/temporal`) visits the states a machine can reach, breadth first, from its start, trying every input it can enumerate. `Temporal.explore(machine, { invariants })` returns `Defect` with the shortest run that breaks an invariant (that run is the **witness**), `StartDefect` if a start already breaks one, or `Unknown` with counts when it found nothing. `Temporal.reach(machine, target)` returns the shortest run to a state where `target` holds (`Reached`) or `Unreached`. `generate` writes suites of runs and `shrink` shortens a failing one.
- A **proof** (`@doeixd/metakit/prove`) shows a step keeps a rule from every state the state's Schema admits: `Prove.machine` returns a report whose `ok` is its verdict, `Prove.transition` a `Verdict` that is `True`, `False` with a witness, or `Unknown`.
- A **mutant** (`@doeixd/metakit/conformance`) is a copy of a machine with one rule changed (`Conformance.mutantsOfMachine`); a test suite is measured by how many mutants it notices.

Two things are missing, and row 287 counted their cost. First, a failed check prints nothing useful: a history is held with `expect(History.passed(run)).toBe(true)`, which fails as "expected false to be true", the message CI gave for the tic-tac-toe failure on 2026-12-19, although the result knew the step, the refusal and what was expected. Second, there is no one place to say what a machine must do: eleven example test files drive `Machine.dispatch` in loops, `Temporal.reach` appears in no test, and the 2×2 example's author hand-wrote a walk `Temporal.explore` already did.

This note decides the two pieces that close the gap: **matchers** (part B), which make a failing check print why from the result it already holds, and **claims** (part C), one declaration of what a machine must do, each statement a test case answered by whichever existing reader can answer it.

## Decisions in brief

1. **A matcher prints a result and asserts the result's own verdict; it never judges again.** Its `pass` is one read of a field or function the result's namespace already defines (`History.passed`, a `_tag`, `Verdict.isTrue`, `report.ok`, a claim answer's `holds`). Everything else it does is printing.
2. **Four matchers in B, named for what they assert:** `toPass` (a history), `toFindNoDefect` (a walk), `toReach` (a reach, with `.not` refused) and `toBeProved` (a proof); part C adds `toHold` and `toBeRefuted` (a claim's answer). Each takes the result or an `Effect` producing it, so a test needs no `Effect.runPromise`.
3. **Printers belong to the result's own namespace** (`History.pretty`, `Temporal.pretty`, `Prove.pretty`, named after Effect's `Cause.pretty`), format values with Effect's `Formatter` (which hides a `Redacted` value), and are what the CLI, the matchers and the claim answers all print. The `format()` closures on today's reports move onto them.
4. **History's result gains what the judge saw:** `Verification.history` (the history it checked) and, on each `Difference`, the actual value (the refusal's reason on an outcome mismatch, the predicate and its value on a failed predicate, the expected and actual value at a differing place). Without them the best a printer can say is "predicate 1 is not true".
5. **The matchers live in a new test-only entry, `@doeixd/metakit/vitest`,** which exports a plain `matchers` object and `describeClaims`, carries the `declare module 'vitest'` types, and is the only module of MetaKit that imports Vitest. Installing is one line in a setup file: `expect.extend(matchers)`.
6. **A claim is a value made by `Claim.about(machine, builders => ({ name: claim, … }))`** in a new entry `@doeixd/metakit/claim`. Four kinds: `always(term)`, `never(term)`, `reaches(term, { within })`, `run(history)`. Each claim's term is a MetaKit expression over the state, so the walk, the prover and SQL read the same claim. The record key names it, and the returned claim carries the key as `name`, as `Machine.make` does for arms (row 55). It is row 274's claim value, not a second one.
7. **Each claim is answered by the cheapest reader that can, in order, until the answer meets what the claim requires or is final**: the walk, then the prover, for `always` and `never`; the walk for `reaches`; `History.verify` for `run`. The answer is row 274's standing (`Refuted`, `Established`, `Tested`, `Unknown`) with each piece of evidence and the reader that gave it. A test passes on `Tested` or better by default; `{ requires: Claim.established }` asks for a proof or a complete walk.
8. **`describeClaims('tic-tac-toe 2×2', claims)` registers one `describe` per declaration and one `it` per claim,** runs each check itself, and annotates each passing case with how it was answered. `@doeixd/metakit/claim` has no Vitest import; anything that can run an `Effect` can run `Claim.check`.
9. **Results name members by the member.** Where a result value that code reads holds a list of tags, indexes or phase names, it holds the arm, the predicate or the phase instead (rule 22); tags stay in printed text and in stored or sent data (histories, evidence records). This reopens row 55's "reports stay keyed by tag" for in-process results, and changes `Temporal`'s result types once, together with rows 276 and 277's change to the same types.
10. **Stage and order.** All of this is stage 1 (MetaKit, W9). B adds no meaning and builds after its design review. C is new public surface and waits for the W1, W2 and W4 gate (plan §7) and for item 70's claim value, which it uses. D's own design review follows B.

---

## 1. What a result carries today (probed)

Each finding below was read in the source and confirmed by running it on 2026-12-19 (probes listed in section 10).

| Result | Its verdict | What it carries for a reader | What a printer cannot get from it |
|---|---|---|---|
| `History.Verification` | `History.passed(v)`: identity `Pinned` or `Unpinned`, run `Agreed`, fidelity `full` (`historyWitness.ts:42`) | `run`: `Agreed`, `Partial`, `Differs { entry, fields }`, `Unsupported`, `Missing`, `Exceeded`, `Failed`; `identity` (pinned hashes against running ones) | The history it checked (only `verified`, present on success, holds it), so not the failing step's message or the expectation. In `Difference`: `OutcomeKind` says `'Refused'` but not why; `Predicate` and `Invariant` give an index, not the expression or its value; `State` gives the place, not the two values |
| `Temporal.ExploreResult` | `_tag`: `Defect`, `StartDefect`, `Unknown` | `Defect.witness`: a `History.Witness` with the start, each step's message and outcome (writes and emitted records), and the claim it breaks (`StateInvariant` with its place, `Ensures` with the arm's tag, `Predicate` with the expression). `stats`: states visited, steps evaluated, depth, `exhausted`, `exhaustiveInputs`, inputs per arm, dead ends with their runs, phase coverage | The machine (so no Schema to format with). `StartDefect` names the invariant by its index in the caller's array |
| `Temporal.ReachResult` | `_tag`: `Reached`, `Unreached` | `Reached { history, state, depth, stats }`; `Unreached { stats }` | Nothing missing for printing |
| `Verdict` (`Proof`) | `_tag`: `True`, `False`, `Unknown` | `False`'s witness (`WitnessReport`: before, input, after, violated, a reproducer); `Unknown`'s reason; `True`'s tier and solver | Nothing missing |
| `Prove.MachineProofReport` | `ok` | per arm: status, verdict, witness, pinned, reused; walk obligations; `format()` | Its entries are keyed by tag |

What the probes showed:

- **The walk finds a broken rule in a mutated machine and prints well from the witness alone.** On a 2×2 machine whose win rule forgets the columns and diagonals (only the two rows win), `Temporal.explore` with the invariant "the phase is not `Drawn`" returns `Defect` with a 4-step witness from the machine's start, after visiting 29 states and evaluating 72 steps with every input enumerated. On the real 2×2 machine the same call returns `Unknown` after 29 states, 116 steps, depth 3, `exhausted: true`, `exhaustiveInputs: true` (row 286 B's numbers, reproduced).
- **A walk stops at the first defect of any kind.** Of the 512 mutants `mutantsOfMachine` makes of the 2×2 machine (the cap; 17 more skipped), 198 give `Defect` and every one of them is a `StateInvariant` defect (a write the state Schema refuses), found before the "never Drawn" invariant is evaluated; 314 give `Unknown`. So a claim's walk can stop on a different claim's defect, and the claim front door must say so rather than call it a refutation of the claim asked (section 4.5).
- **The prover establishes "never Drawn" on the real 2×2 machine.** `Prove.transition` over the state Schema narrowed by "the phase is not `Drawn`" answered `True` (z3) for `Play`: on a 2×2 board the mover's second mark always shares a line with the first, so no step can enter `Drawn`. The walk, by contrast, can say only `Unknown` until row 276's *complete* answer is built. Which reader answers a claim matters.
- **A history failure has the step but not the values.** Against three mutants of the booking machine the failures were `Differs` at entry 0 with `Refusal { expected: Guard, actual: Invalid at secondaryStart }`, `OutcomeKind { expected: Admitted, actual: Refused }` (no reason), and `Predicate { index: 0 }` (no value: `next.revision` was 0, expected 1).
- **Phase coverage already holds phase references.** `EdgeCoverage.phase` and `.to` are the very objects `Machine.phases` returned (`coverage.uncovered[0].to === phase.Drawn` is `true`); the 2×2 test compares their `.name` strings anyway. Its `message` field is the tag `'Play'`, not the arm.

---

## 2. Part B: a failing check prints why

### 2.1 The rule: print, and assert the result's own verdict

A matcher is a function Vitest calls with the value under test; it returns whether the assertion passed and a message for when it did not. The rule for every matcher here: its `pass` is exactly one read of the verdict the result's own namespace defines, and it does nothing else that could disagree with the reader that produced the result. It never re-runs a check, re-evaluates a predicate, compares states itself, or decides that a `Partial` run is good enough. If a matcher and the result could disagree, there would be two judges, and the second would be untested where the first is held by rule 24.

What a matcher may do beyond that read: run the `Effect` it was handed (that produces the result; it judges nothing), and print. A printer reads only what the result carries; where the result lacks something a reader needs, the result gains it (2.5), the printer does not recompute it.

### 2.2 The matchers

| Matcher | Takes | Passes when | `.not` | Prints on failure |
|---|---|---|---|---|
| `toPass()` | `History.Verification`, or an `Effect` of one | `History.passed(v)` | allowed: "did not pass" is true of every other run | `History.pretty(v)`: the step, the message, what was expected, what happened (2.3) |
| `toFindNoDefect()` | `Temporal.ExploreResult`, or an `Effect` | `_tag` is `Unknown` (and, once row 276 lands, its *complete* variant) | allowed | `Temporal.pretty(r)`: the witness run, the claim it breaks, the walk's counts |
| `toReach()` | `Temporal.ReachResult`, or an `Effect` | `_tag` is `Reached` | **refused**, with a message pointing to `explore` with an invariant or to `Claim.never`: an `Unreached` from a bounded walk says nothing about whether the machine can get there | on `Unreached`: the counts and the bound that stopped the walk |
| `toBeProved()` | `Verdict` (a `Proof`), `MachineProofReport`, or an `Effect` of either | `Verdict.isTrue(v)`; for a report, `report.ok` | allowed: "is not proved" is true of `False` and `Unknown` alike | the witness (before, input, after, what it violated, the reproducer) or the `Unknown` reason; for a report, `Prove.pretty(report)` |
| `toHold()` (part C) | a claim's `Answer`, or `Claim.check(claim)` | `answer.holds` (2.4 of part C) | **refused**: use `toBeRefuted`, since `Unknown` also "does not hold" | `Claim.pretty(answer)` |
| `toBeRefuted()` (part C) | the same | the answer's standing is `Refuted` | refused | the answer, including what was found instead |

Names were chosen for what each sentence asserts, read aloud. `toHold` was the brief's word for a walk, and it is rejected there: a walk that found nothing returns `Unknown` (rule 2), and "the invariant holds" would claim more than the walk showed. The claim answer earns `toHold` because the claim states what it requires and the answer says whether that was met.

A matcher handed an `Effect` runs it with `Effect.runPromise` and is asynchronous, so the call is awaited. Its type says so: the return type is `Promise<void>` when the value is an `Effect` and Vitest's own `R` otherwise (checked under Vitest 5.1.2, whose `Matchers` interface is `Matchers<R extends void | Promise<void>, T>`; a declaration with other type parameters is the compile error TS2428). An `Effect` with requirements does not type-check: provide its layer first. If the `Effect` fails, the matcher fails with `Cause.pretty` of the failure.

```ts
// test setup file, listed in vitest.config's setupFiles and in the tsconfig
import { expect } from 'vitest'
import { matchers } from '@doeixd/metakit/vitest'
expect.extend(matchers)
```

```ts
// in a test; RowsOnly is the mutated 2×2 machine of 2.3
const neverDrawn = (s: PathAccessor<State, State>) => Bool.not(Eq.is(s.phase, phase.Drawn.name))

await expect(History.verify(BookingMachine, bookingHappyHistory, History.runner, { budget })).toPass()
await expect(Temporal.explore(RowsOnly, { invariants: [neverDrawn] })).toFindNoDefect()
```

(With `Machine.inPhase` of section 6 the invariant is `s => Bool.not(Machine.inPhase(phase.Drawn)(s))`.)

### 2.3 What they print

These texts come from a prototype printer run on the real fixtures (section 10). Lines marked *needs 2.5* print only once History's result carries the value; the prototype printed the line before it.

**The 2×2 claim "never Drawn" made false.** The machine is the 2×2 machine with its win rule cut to the two rows, a believable slip (the columns and diagonals forgotten). `await expect(Temporal.explore(RowsOnly, { invariants: [neverDrawn] })).toFindNoDefect()` fails with:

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

Each step prints the message, whether it was admitted, and what it wrote, read from the witness's recorded outcome; the printer applies nothing. The invariant prints through `Expr.show`, which exists. The last two lines read `stats`. When the defect is the state Schema's rather than an invariant, the invariant line reads `the state Schema (a write at <place> leaves a state it refuses)`; for an arm's `ensures`, `the ensures of Play`.

**A failing history step.** The booking example's happy history, verified against a mutant that drops `ReserveSlot`'s write to `revision`:

```text
History.verify: the history did not pass. Step 1 of 2 differs.

  step 1     ReserveSlot {"startDay":20609,"endDay":20613}
  expected   admitted, where (1) next.revision == 1
  actual     admitted, but (1) is false: next.revision is 0          (needs 2.5)
  step 2     not run
```

Against a mutant whose `ReserveSlot` guard is `true`, the conflict history:

```text
History.verify: the history did not pass. Step 1 of 2 differs.

  step 1     ReserveSlot {"startDay":20608,"endDay":20612}
  expected   refused by Guard
  actual     refused by Invalid: the write to secondaryStart leaves a state the Schema refuses
```

Against a mutant whose guard is `false`, the happy history: `expected admitted …`, `actual refused by Guard` (*needs 2.5*: today the result says only "refused"). A run that did not differ but did not pass either prints its own reason in one line: `Exceeded: the steps budget (100) ran out at step 7`, `Drifted: ReserveSlot's hash is not the one the history pinned`, `Partial: 3 steps compared at state-only fidelity, which passed does not accept`.

The day numbers (`20609`) are how `CalendarDay` holds a date in memory. B's printers format without the machine's Schema (2.4), so they print what memory holds; part C's answers carry the machine and format through the arm's input Schema, which prints a date wherever the domain type gives Effect a formatter (`Schema.overrideToFormatter`).

### 2.4 Printers belong to their results, and format with Effect

`History.pretty(verification)`, `Temporal.pretty(result)` and `Prove.pretty(proofOrReport)` are pure functions in the namespaces whose results they print, in reader modules (`historyPretty.ts`, `temporalPretty.ts`, rule 26). `Temporal.pretty` prints a witness with `History.pretty`'s step printer, so a run is printed one way wherever it appears. The CLI's `metakit verify` prints a refuted claim with the same functions (`toolingFormat.ts` may import `/history`; it may not import `/temporal`, so the walk's counts are printed by `toolingVerify`, which may). The matchers are those printers plus one read each.

The name follows Effect's `Cause.pretty`. Today four reports print themselves through a `format()` closure on the value (`MachineProofReport`, the diagnosis report, the mutant and pairs reports; 49 calls in tests). Rule 26 already removes methods that run a value, and two ways to print one report would drift, so those closures become the namespace's `pretty` in the same change, after the gate (they are public). Until then `Prove.pretty(report)` is `report.format()`.

**Values are formatted by Effect.** A printer formats a value with `Formatter.format` from `effect`, which prints a `Redacted` value as `<redacted>`, an `Option` as `some(…)` and a `Date` readably (probed under Effect 4.2.0). Where the machine is in hand (part C), it formats with `Schema.toFormatter` of the state, input or emitted record's Schema, which also prints `<redacted>` and honours a domain type's own formatter. Failure text goes into CI logs, so this is a security property, not a style: a history can only be built for a machine whose Schema passes `History.schema`, which refuses a secret not wrapped in `Redacted` (`unwrapped-redacted`, `secret-flow`), so every secret a history or a witness holds is a runtime `Redacted` value and `Formatter.format` hides it without the Schema. The security review checks that argument (section 8).

There are four other value sanitizers in `src` that answer the same question ("print this without a secret"): `toolingFormat.ts`'s `sanitizeForJson` and its own `REDACTED_MARKER`, `mutantKinds.ts`'s `scrubRedacted` (which prints a different marker, `'<redacted>'` as a string), `redactedJson.ts` (Schema-driven, for stored witnesses), and `guardExplainRedact.ts`. Rule 32's ratchet applies: the printers add no sixth, and the census lists the others with the question each alone answers (the Schema-driven ones answer "encode for storage", which is a different question from "print for a person").

### 2.5 Two things History's result gains

| Field | Today | Gains | Why the printer cannot do without it |
|---|---|---|---|
| `Verification.history` | only on success, inside `verified` | the history checked, always | to print the failing step's message and expectation from a `Differs` |
| `Difference.OutcomeKind` | `expected`, `actual` as `'Admitted' \| 'Refused'` | `actualWhy: Option<WhyWire>` | "refused by Guard" instead of "refused" |
| `Difference.Predicate`, `Invariant` | `index` | `predicate` (the expression) and `value` (what it evaluated to: false, null or the refusal) | "(1) is false: next.revision is 0"; the value of `next.revision` comes from the evaluated environment the judge already built |
| `Difference.State` | `place` | `expected`, `actual` (the two values at the place) | the two values a reader wants to compare |

Each holds what `verify` already computed when it judged; nothing new is evaluated. The values are held as the judge saw them and printed through the formatter of 2.4; when a history is encoded, they are not part of the history and are not stored. `index` stays beside `predicate` only until the gate's breaking changes, where it goes (rule 22: name the predicate by the value).

### 2.6 Where the matchers live

**Decided: a new entry, `@doeixd/metakit/vitest`.** It exports `matchers` (a plain object whose functions follow the `{ pass, message }` contract Vitest and Jest share) and, with part C, `describeClaims`. Its declaration file holds the `declare module 'vitest'` augmentation. It is the only MetaKit module that imports `vitest` (for `describe`, `it`, `expect` in `describeClaims`); `vitest` becomes an optional peer dependency, as `vite` and `z3-solver` are. `entry-closures.test.ts` gains a row: no SQL, Drizzle, store checker, Vite or `node:*`; `z3-solver` only as the dynamic import `/prove` already uses; and every other entry's row excludes `vitest`.

Weighed and rejected:

- **`@doeixd/metakit/tooling`.** Row 263 keeps it browser-safe and free of `temporal*`, `prove*` and `node:*` (`entry-closures.test.ts:113-120`); the matchers print walks and proofs, so they would break that row.
- **`@doeixd/metakit/tooling/verify`.** Its closure allows the walk and the prover, but it is the CLI's library. Putting Vitest's types into its declarations would make every program that imports it resolve `vitest`, and a program without Vitest would meet an augmentation of a module it cannot find (not probed; the types review confirms).
- **A `/test` entry holding both the claims and the matchers.** The claims are runner-free (part C) and are read by the tooling; tying them to Vitest's types would make `metakit verify` depend on Vitest. So the claims get `/claim` and the Vitest binding gets `/vitest`.
- **A side-effect import (`import '@doeixd/metakit/vitest/setup'`) that installs the matchers.** It saves one line and is a module-level installer, which rule 23 forbids, and it would need an exception to `"sideEffects": false`.

The printers are not in `/vitest`; they are in their namespaces (2.4), so a Jest user, the CLI and a page get the same text.

### 2.7 Alternatives weighed for part B

- **Snapshot the result** (`expect(result).toMatchSnapshot()`). It prints a diff of the whole value, which is long, unstable across seeds and bounds, and shows no verdict.
- **Throw from `History.verify` on failure.** It changes a total function into a failing one and makes "did not pass" an exception where it is a value (rule 11: a data-dependent failure is a value).
- **A matcher that evaluates the predicate itself to print its value.** It would be a second judge that can disagree with the first; 2.5 carries the value instead.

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

`Claim.about(machine, builders => record)` takes the machine and a function that receives four constructors bound to that machine's state type, and returns the record of claims. The callback is how a term builder `s => …` gets its state type with no annotation: a constructor standing alone cannot know which machine's state `s` is. Each key is the claim's name, written once where it is defined, and the returned record holds each claim with that key as `name`, as `Machine.make` returns each arm with its tag (row 55). So the claim is referred to as `gameClaims['no game is drawn']`, a misspelled key is a compile error on its line, and the key is the test's name.

A type sketch of this signature was compiled against the real fixtures with `pnpm typecheck:fast` (section 10): the state type of `s` is inferred inside each constructor; a misspelled state field (`s.winnr`), a misspelled claim key, and a history of another machine passed to `run` are each an error on their line; `answer.claim` has the type of the claim checked; and `expect(Claim.check(claim)).toHold()` types as `Promise<void>` while `expect(answer).toHold()` types as `void`.

### 3.2 Four kinds, and what each means

| Constructor | Means | Quantifier (row 274 A) | Term |
|---|---|---|---|
| `always(term, options?)` | the term is true in every state reachable from the starts | for all reachable states | a state predicate |
| `never(term, options?)` | the term is false in every reachable state; it builds `always` of the negation | for all | a state predicate |
| `reaches(term, options?)` | some run from a start reaches a state where the term is true, within `within` steps if given | there exists | a state predicate |
| `run(history)` | this run, replayed, does what each step expects | this one run | an authored history of the same machine |

Options are the claim's **assumptions**, which change what is claimed and so are part of its key (row 274 A): `from` (the starts; default the machine's start), `inputs` (narrowed input Schemas per arm, built with `Temporal.narrow`), and `within` (a depth: "never within 2 steps" is a narrower claim than "never"). The walk's budgets (`maxStates`, `maxSteps`, `maxInputsPerArm`) are **not** claim options: they limit how much a reader may do, so they belong to the run (`describeClaims(…, { bounds })`) and are recorded in the evidence's coverage, as row 274's review required (H4: budgets are not assumptions).

`never` is a constructor and not a second idea: it builds the same `always` claim over the negated term, and its name and the printed answer read the way the author wrote it. A claim about steps rather than states ("a won game takes no move", "a transfer keeps the total") is the fifth kind and is deferred: the walk checks an arm's `ensures` but takes no step predicate from a caller, so it would need a new option on `explore`. It reopens when a build needs one that an arm's `ensures` cannot carry.

### 3.3 A claim is a term, and it is row 274's claim

Each term is an ordinary MetaKit expression over the state, built from core operators (`explore` and `reach` refuse anything else at definition time). So the same value is read by the walk (as an invariant or a target), by the prover (as a goal), and, where the state is stored as a row, by `Sql.toCheck` as a `CHECK` constraint. A claim as a plain function over values (`s => s.phase !== 'Drawn'`) is rejected for that reason (row 287).

Phases and arms are named by reference. `Machine.inPhase(phase.Drawn)` is a helper (plan §4.3's lowest class: it builds existing terms) that returns the state predicate "the phase field holds `Drawn`". It needs the phase field's path, which `Machine.phases` knows when it makes the references, so a phase reference carries its path and `inPhase` needs no machine (section 6). It is also what `explore`'s invariants and a state Schema's `Expr.refine` take, so the 2×2 example's `Eq.is($.phase, phase.Won.name)` becomes `Machine.inPhase(phase.Won)`.

A claim is the value row 274 A defines: its key hashes the machine's definition hash, the reference's version, the term, the assumptions, the domain and the quantifier, and its name and documentation are outside the key. `Claim.about` is where such values are declared for a machine; item 70 builds the value and its key, and part C builds on it rather than beside it. One consequence: `metakit obligations` and `metakit verify` report these same claims (row 274 F already replaces `ObligationClaim.claim: string` with the claim value), so a claim declared for a test is also a line of the CLI's report, with the same answer.

### 3.4 Which reader answers, and in what order

Each claim is asked of the readers that can answer it, cheapest first, and asking stops when the answer is *final* (a refutation that replays, or establishing evidence whose coverage contains the claim's domain) or meets what the claim requires.

| Kind | Reader, in order | What each answer becomes (row 274 C) |
|---|---|---|
| `always`, `never` | 1. the walk, `Temporal.explore` with the claim's term as its one invariant | `Defect` breaking this term: **Refuted** (the witness was produced by the reference in this run, rule 46). `StartDefect`: **Refuted**. *Complete* (row 276 A, once built): **Established** by exhaustive evidence, scoped to the starts and input domains. `Unknown`: **Tested**, with the counts as coverage. A `Defect` of another claim: see 3.5 |
| | 2. the prover, `Prove.machine(machine, { invariants: [term] })`, asked only when the walk's answer is not final and the claim requires `Established` | every arm proved and the term true at every start: **Established** by proof, through row 274 D's rule 4, *sequence* (holds at the starts, kept by every arm). An arm refuted: not a refutation of this claim, since its `before` may be unreachable; it is reported with `Temporal.diagnose`'s label (unreachable in the complete model, or not found within these bounds; row 276 D) and the standing stays the walk's. `Unknown`: no evidence |
| `reaches` | the walk, `Temporal.reach` with `maxDepth` set to `within` | `Reached`: **Established** (a witness serves an existential claim, row 274 D rule 2). `Unreached` and *complete*: **Refuted** by exhaustive evidence. `Unreached` otherwise: **Unknown**, because a bounded search that found nothing says nothing about a "there exists" |
| `run` | `History.verify` with the reference runner | `History.passed`: **Established** by replay, for that one run. `Differs`: **Refuted** (the replay is the counterexample). `Exceeded`, `Unsupported`, `Missing`, `Failed`, `Drifted`, `Partial`: **Unknown**, with the run's reason |

The mapping from a reader's result to a standing is not written in `Claim.check`: it is row 274 C's one combining function (item 70), which is where all evidence for one claim meets. `Claim.check` calls the readers and hands what they return to that function. That is why C waits for item 70, and why C adds no answering reader: every `Established` it reports rests on a reader rule 24 already holds (the prover's `True`, row 276's *complete* with its closure check, replay through the reference), and `Claim.check`'s own work (choosing readers, building `never` and `inPhase` terms) is held by tests that plant each wrong choice (section 8).

`Prove.machine` gains an `invariants` option, spelled as `explore`'s is, for its goal. The 2×2 probe used `Prove.transition` over the state Schema narrowed by the term, because that option does not exist; the option checks the term as a postcondition of each step with the term assumed before it, and never by narrowing the machine's Schema, which row 276 H forbids (a Schema holding the term would make the falsifying write refuse, and the claim would pass).

The prover is not asked by default because a default test should be fast and a sampled answer (`Tested`) is what an ordinary test gives today. A claim that must be more than tested says so:

```ts
'no game is drawn': never(Machine.inPhase(phase.Drawn), { requires: Claim.established }),
```

`Claim.established` and `Claim.tested` are values, not strings (rule 22; row 274 H's "a method value, not a string").

### 3.5 What an answer says

`Claim.check(claim)` returns an `Effect` of an `Answer`: the claim (by reference), its standing, `holds` (whether the standing meets the claim's requirement), and each piece of evidence with its method, the reader and version that gave it, and its coverage (bounds, states visited, whether every input was enumerated, seed) or its artifact (the witness run, the proof's tier and solver). `Claim.pretty(answer)` prints it; a failing `it` prints it in full; a passing `it` is annotated with one line through Vitest's test annotations (Vitest 5 exports their type, `TestAnnotationArtifact`; the call itself is checked when it is built):

```text
✓ no game is drawn            tested: a walk of 29 states, every input of Play enumerated (not complete: row 276)
✓ no game is drawn            established: proved by z3 for every state the Schema admits (Play)
✗ no game is drawn            refuted: a run of 4 steps from the start reaches Drawn
```

For the rows-only machine the failure body is the walk text of 2.3, headed `Claim "no game is drawn" is refuted` and ending `answered by the walk; the run was replayed through the reference in this run`. It is printed through the machine's Schemas (3.3 has the machine), so values format as their Schema formats them.

**`Unknown` fails the test, by name.** The answer says what stopped each reader, in row 276 A's terms: a bound that cut the walk (`stopped by maxStates: 500`), inputs that were sampled (`Play: 12 of an infinite domain`), a reader that refused (`the prover does not read str.matches`), a timeout, or a walk that stopped at **another claim's defect** (`the walk stopped at a write the state Schema refuses; see "the state Schema holds"`). That last case is common (the 198 mutants of section 1) and is not a refutation of the claim asked, so it is `Unknown`, and the claim it actually broke fails in its own case. An `Unknown` never passes and is never printed as "holds" (rule 2).

**The claims every walk checks anyway are cases too.** Every walk checks the state Schema's refinements and every arm's `ensures` (they are the `StateInvariant` and `Ensures` defects). `Claim.about` adds them as claims whose origin is *assumed* (row 274 G): `the state Schema holds` and `Play keeps its ensures`. Their answers come from the walks the other claims ran, so they cost nothing extra.

**One walk per claim, for now.** `explore` stops at the first defect, so a walk shared by several invariants could answer only one of them. `Claim.check` runs one walk per `always` or `never` claim (the 2×2 machine's walk takes milliseconds). When row 277 B's captured graph lands, one walk captures the graph and each claim is read from it, with the closure check of row 277 E as its evidence; the claim API does not change.

### 3.6 Running claims in a test

```ts
import { describeClaims } from '@doeixd/metakit/vitest'
import { gameClaims } from './tictactoe2x2.claims.js'

describeClaims('tic-tac-toe 2×2', gameClaims)
```

`describeClaims(name, claims, options?)` calls `describe(name, …)` and, inside it, one `it` per claim, named by the claim's key. Each `it` runs `Claim.check` with `Effect.runPromise` (the test writes none), fails with `Claim.pretty(answer)` when `answer.holds` is false, and annotates on success. It needs no setup file: it does not use the installed matchers, it fails directly. Its options are the run's, not the claims': `bounds` for the walks, `timeoutMs` for the prover, and `layer` for an `Effect` that needs services (foreign operations, a solver layer).

`@doeixd/metakit/claim` imports no Vitest, so the library depends on Vitest at run time only in `/vitest`. Another runner calls `Claim.check` and `Claim.pretty` itself; the matchers' `{ pass, message }` objects also work with Jest's `expect.extend`.

### 3.7 The 2×2 test, rewritten (proposed; types sketched, not built)

```ts
import { Effect, Option } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Bool, Eq, Expr } from '@doeixd/metakit'
import * as Claim from '@doeixd/metakit/claim'
import * as Machine from '@doeixd/metakit/machine'
import * as Temporal from '@doeixd/metakit/temporal'
import { describeClaims } from '@doeixd/metakit/vitest'
import { gameTree, Mark, phase, TicTacToe2x2Machine as Game } from '../src/tictactoe2x2/index.js'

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

What moved, and what stayed:

- **Moved to claims:** "ends every game on the third move with X winning" and "no node is Drawn" (the hand walk's assertions over `gameTree`'s leaves) become three claims the walk answers without the hand walk; "holds the state rules at every node" is the assumed claim `the state Schema holds`, added by `Claim.about`; `Machine.reachability` reporting `Drawn` reachable stays a one-line assertion where the guide teaches the difference (row 286 A).
- **`no game is drawn` asks for `Established`,** and gets it from the prover today (section 1) and from the complete walk once row 276 lands; it is the claim the 2×2 machine exists to show.
- **Kept as they are:** the counts of `gameTree` (41 nodes, 24 games) test the example's own published function, which row 286 D rewrites to unfold row 277 B's captured graph; "refuses every move on a finished game" stays a loop until step claims exist (3.2), and says so in a comment.
- **The coverage assertion compares references.** Phase references are already in the result (section 1); the arm replaces the tag `'Play'` (section 6). `Machine.phaseOf(Game, end.state)` replaces `end.state.phase` where the dead ends are checked, until row 276 C classifies a won game as finished.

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
  const budget = { steps: 100, evaluations: 10_000 }
  await expect(History.verifyContract(ReserveSlotContract, ReserveSlot, reserveSlotContractHistory, { budget })).toPass()
  await expect(History.verifyContract(RescheduleSlotContract, RescheduleSlot, rescheduleSlotContractHistory, { budget })).toPass()
})
```

The two machine histories become `run` claims, so they are also lines of `metakit verify`'s report. The two contract histories are about one transition and its contract, not a machine, so they stay assertions, now with `toPass` and a readable failure; claims about a contract wait for W12 item 64. The `affordances` lines (`expect(aff.pending).toContain('ReserveSlot')`) become `toContain(BookingMachine.transitions.ReserveSlot)` with section 6.

### 3.9 Alternatives weighed for part C

- **A new walker or assertion language beside `Temporal` and `History`** (row 287's rejection; row 277's of `Temporal.graph`). `Claim.check` composes `explore`, `reach`, `History.verify` and `Prove.machine` and adds no walk.
- **Each claim a separate exported constant** (`export const neverDrawn = Claim.never(Game, …)`). It repeats the machine on every line and gives no place for the assumed claims or for `describeClaims` to find them all.
- **An exported zero-argument boolean read as a claim by convention** (row 276's rejection): an ordinary export would become an obligation.
- **`describeClaims` taking `describe` and `it` as arguments** so `/vitest` need not import Vitest. It keeps no dependency the entry exists to avoid, and costs every caller two arguments.
- **Running the prover by default.** It makes every claim test take seconds for evidence most tests do not ask for; the requirement is stated per claim instead.
- **Passing on `Unknown` with a warning.** A test that passes when nothing was shown is the hole rule 2 closes.
- **`Claim.never(phase.Drawn)` taking a phase directly.** A second spelling of `never(Machine.inPhase(phase.Drawn))`; one helper that builds the term serves claims, invariants and Schema refinements alike.

---

## 4. Part D, in brief: mutants from terms

The project's mutation specs (`test/<area>.mutations.ts`, run by `pnpm mutate`) find their target by exact text and edit the file in memory; a refactor that moves the text breaks the spec (twelve went stale on 2026-12-19). Where the code under test is a MetaKit definition, the mutation can be made from the definition instead, with nothing to go stale.

- **What a term-mutant spec names.** The definition by typed reference (the arm, `Game.transitions.Play`, or a rule of a policy), optionally the kinds (`'drop-conjunct'`, …, a closed list today) and a location inside the term, and what must kill it: a claims declaration (section 3) or a list of histories. A renamed arm is then a compile error in the spec, not a stale anchor. The location is today a `nodePath` of numbers (`MutantLocation`); naming a node by reference rather than by position is the question for D's own review.
- **How it composes.** `Conformance.checkMachineMutants` already verifies histories against each mutant and reports killed, survived, equivalent and invalid. D adds claims as killers: a mutant is killed by a claim whose answer is `Refuted` on the mutant, and the report names that claim, not an index (`MutantKiller.History.index` becomes the history or the claim, section 6). The term mutants run inside the test process, where the definition is a value, so `pnpm mutate` runs no edit for them; its `--check` lists them with the text specs, and for text specs it suggests where a moved anchor's text now is.
- **Evidence it would pay.** On the 2×2 machine, "never Drawn" with the state Schema's own rules kills 198 of 512 mutants (all through the Schema) and lets 314 survive: one claim is a weak suite, and the survivors name the behaviour nobody tested. That is row 210 B's use, available from the claims declaration with no extra writing.

The rest (equivalent mutants under a claim set, the cost per mutant of one walk each, and whether a survivor's report proposes a claim) is D's review's.

---

## 5. Where it lives and what it imports

| Entry | Holds | May import | Must not import |
|---|---|---|---|
| `@doeixd/metakit/history` | `History.pretty` (new, a reader module) | as today | as today |
| `@doeixd/metakit/temporal` | `Temporal.pretty` | `/history`'s printer | as today |
| `@doeixd/metakit/prove` | `Prove.pretty`; the `invariants` option of `Prove.machine` | as today | as today |
| `@doeixd/metakit/machine` | `Machine.inPhase` (a helper: builds a term), `Machine.phaseOf` (a reader) | as today | readers (rule 26: `inPhase` builds from `Eq.is` and a path) |
| `@doeixd/metakit/claim` (new) | `Claim.about`, the four constructors, `Claim.established`, `Claim.tested`, `Claim.check`, `Claim.pretty`, the `Answer` type | `/history`, `/temporal`, `/prove` (z3 dynamic only), item 70's evidence combiner | `vitest`, SQL, Drizzle, `node:*` |
| `@doeixd/metakit/vitest` (new, test-only) | `matchers`, `describeClaims`, the `vitest` augmentation | `vitest`, `/claim` and the printers | SQL, Drizzle, `node:*` |

Inside `/claim`, the constructors are value modules (`claim.ts`) that import no reader, and `Claim.check` is a reader module (`claimCheck.ts`), so the tooling's browser-safe index can import the claim values without the walk (rule 26), as it imports a machine without `dispatch`. The tooling entries of row 263 are unchanged: `/tooling` indexes claims as values, `/tooling/verify` runs `Claim.check`.

---

## 6. Typed results: what names a member by string today

Rule 22: a thing is named by a string once, where it is defined; everywhere else by the value. Strings remain at a definition, on the wire and in a report for people. The census below is of results that code reads (tests compare them), found by searching `examples/metakit/test` and `packages/metakit/test` for comparisons of tags, phase names and indexes.

| Result | Field today | Becomes | Callers that change |
|---|---|---|---|
| `Temporal.EdgeCoverage` | `message: Tag` | `arm` (the arm value) | the 2×2 test; the phase-coverage tests |
| `Temporal.ExploreResult.StartDefect` | `invariantIndex: number` | `invariant` (the predicate the caller passed) | `temporal-scenarios.test.ts:584` |
| `Temporal.ExploreResult.Defect` | the witness's claim (`Ensures.arm` is a tag; `Predicate.expr` the built term) | gains `violated`: the arm, the caller's predicate or the state Schema, resolved from the witness | none (additive); the witness stays history data with the tag |
| `Temporal.ArmInputSummary` | `tag` | `arm` | the input-coverage tests |
| `History.Difference.Predicate`, `Invariant` | `index` | `predicate` (2.5); `index` removed at the gate | history tests that read `index` |
| `Prove.MachineProofEntry` | `tag` | `arm` | prove tests; the tooling's verify |
| `Prove.MachineProofReport.obligations`, `Temporal.WalkObligation.name` | `'ReserveSlot/RescheduleSlot'` | the pair of arms | `dogfood-booking.test.ts:353` and the discharge tests |
| `Machine.affordances` | `available`, `disabled`, `pending` as tags | arms | four example tests (`dogfood-booking:338-339`, `dogfood-opaque:207`, `techtree:109`) and `packages/agent` |
| `Prove.PolicyConsistencyReport.unreachable` | rule names | the rules | `booking.test.ts:138` |
| `Conformance.MutantLocation.MachineArm.arm`, `MutantKiller.Proof.arm`, `MutantKiller.History.index` | tag, tag, index | arm, arm, the history or claim | part D |
| `Machine.Reachability`, `EdgeCoverage.phase` and `.to` | already phase references | unchanged | tests that compare `.name` (`dogfood-workflow.test.ts:78`, `tictactoe2x2.test.ts:72`) compare the references instead |
| a state's phase (`end.state.phase`) | the literal the state holds (data) | read with `Machine.phaseOf(machine, state)` where a test wants the reference | `tictactoe2x2.test.ts:81`, `temporal-scenarios.test.ts:593` |

The rule this applies: **a list or a single field that names a member holds the member; a record keyed by the definition's own keys stays** (`report.verdicts.fullRefund` is a property access a rename reaches, as `machine.transitions.Play` is). This reopens row 55's "Reports stay keyed by tag (output)" for in-process results: row 55 read a report as output for people, but tests and the claim front door read these values as data, and a tag there is the string rule 22 removes. What row 55 got right stays: printed text, histories and evidence records keep the tag.

**It is a change to `Temporal`'s existing result types**, and it breaks every reader of `EdgeCoverage.message`, `StartDefect.invariantIndex` and `ArmInputSummary.tag`. Rows 276 and 277 already change the same types (a *complete* variant on `ExploreResult` and `ReachResult`, a captured graph and what cut it on `ExploreStats`), and row 277 put them in one design review "so the result type is written once". These changes join that review and that build. The phase reference gaining its field's path (for `Machine.inPhase`) is additive.

---

## 7. What it breaks, moves and costs; its stage

**Breaks.** Part B: nothing (a new entry; History's result gains fields). The `format()` closures moving to `pretty`, at the gate: 49 test calls. Section 6, with rows 276 and 277's build: the fields in its table, about 20 test sites and `packages/agent`'s read of `affordances`. Part C: nothing existing; new entries.

**Moves.** The example tests in 3.7 and 3.8, and the other hand-written dispatch loops row 287 A counts, onto claims where that is shorter and says more (part A moves them onto `History` and `Temporal` first, with no new surface; part C moves them again onto claims).

**Size.** B: two printers and the proof printer over existing reports, five matchers, the entry, the two History fields, golden-text tests of each failure shape on the two fixtures, and a mutation spec: two bouts. Section 6: about ten source files and twenty test sites, in the rows 276 and 277 build. C: claim values and `about` (small), `Claim.check` over four readers (the bulk), `describeClaims`, `Prove.machine`'s `invariants` option, `Machine.inPhase` and `phaseOf`, type tests and the composition table's rows: three bouts after item 70.

**Stage.** Every part is stage 1: MetaKit's own testing tools (W9), which stage 2 takes as it takes `Prove.machine`. So `docs/direction.md`'s "The order" ("Work on a later stage before its gate is allowed where it is research, a design note or a probe. It is not allowed where it adds public surface that the earlier stage would have to carry") does not by itself hold any of it back: it governs work for a *later* stage. What holds C is the plan's §7 rule for stage 1 itself: "Do not start new surface … until W1, W2 and W4 are done". Row 287 calls that "stage 1's gate"; it is the W1, W2 and W4 gate.

B is admitted before that gate for the reason row 287 gives, and the note confirms it against the source: the matchers produce no answer, so no corpus records them and no reader relies on them (§3.4's lesson is about surface built on answers not yet held). The two History fields are surface on `/history`; they are admitted with B because they carry values the reference already computed, change no answer, and break no caller. If the design review reads §7 as covering them, B ships printing without the values (the lines marked *needs 2.5* print "is false" with no value) and the fields wait for the gate.

C is new surface that rests on answers (`Established` above all), so it waits for the gate, for item 70's claim value and combiner, and for item 16's owed reader review, which rows 276 and 277 also wait on.

---

## 8. Reviews owed

- **A design review by the other model family**, given this note, `historyVerify.ts`, `historyTypes.ts`, `temporalExplore.ts`, `temporalBfs.ts`, `temporalExploreTypes.ts`, `prove/machine.ts` and rows 274, 276 and 277. Asked for: a result on which a matcher's `pass` and the reader's verdict disagree; a claim and a machine on which `Claim.check` answers `Established` or `Tested` and the reference finds a reachable state breaking the claim; a claim whose walk stopped at another claim's defect and was reported as anything but `Unknown`.
- **A security review of the printers** (failure text goes to CI logs): that every value a history, witness or `Difference` holds that is secret is a runtime `Redacted` value by the time a printer sees it; a probe with a `Schema.Redacted` field in a state, an input and an emitted record, each in a failing history and a witness.
- **Jev** on the exports of `/vitest`, `/claim`, the printers, History's two fields and section 6's type changes, split by file.
- **A types review** of `Claim.about`'s inference and of the matchers' declarations, with rows in rule 39's composition table: an `explore` result, an `Effect` of one, a `Verification` and a claim answer each passed to its matcher with no annotation, under `exactOptionalPropertyTypes`.
- **Mutations** (rule 18) on the matchers and printers: each `pass` flipped and each replaced by a judgement of its own (for example `run._tag === 'Agreed'` in place of `History.passed`, which passes a `state-only` run); the printed step number, the expected and actual lines, and the invariant line each dropped or swapped. The golden-text tests on the 2×2 and booking fixtures kill them. For `Claim.check`: the reader order swapped, a `Defect` of another claim read as `Refuted`, `Unreached` read as `Refuted` without *complete*, `Unknown` passed.

---

## 9. Open questions for the design review

1. **Do History's two fields belong to B (before the gate) or to the gate?** Section 7 argues B; the review decides.
2. **`toFindNoDefect` or another name** for a walk that found nothing. It is honest and long; `toHold` was rejected (2.2). Once row 276 lands, should a matcher assert *complete*, or is that only a claim's `requires: Claim.established`?
3. **Should `Claim.check` share one walk among a machine's claims before row 277 B,** by giving `explore` a mode that records the first witness per invariant instead of stopping? It saves walks and adds an option to `explore` that the captured graph later makes unnecessary.
4. **The prover's reading of an `always` claim** as a new `invariants` option on `Prove.machine` (3.4): does the review find a machine where checking the term as a postcondition with the term assumed before differs from the Schema-narrowing the probe used, other than row 276 H's case?
5. **`Machine.phaseOf` and the phase reference carrying its path:** is a reader that maps a state to its phase reference worth an export, or should tests compare `Machine.inPhase(phase.Won)` evaluated on the state?
6. **`affordances` returning arms** reaches `packages/agent`, which sends tags to an agent over the wire: the boundary converts there. Is that the right place, or should `affordances` keep tags because its main reader is a wire?
7. **Claims about a contract** (`History.verifyContract`'s subject) and **step claims** are deferred (3.2, 3.8). Should `Claim.about` accept a transition contract now, since W11's contract-first builds are its first user?

---

## 10. Findings on the way, and what this note rests on

**Findings** (each for its lane, not built here):

- **`Temporal.generate` accepts `invariants` and never checks them.** `GenerateOptions` extends `ExploreOptions`, which has `invariants`; `generate` runs the walk with `stopOnDefect: false` (`temporalGenerate.ts:86`) and nothing else reads them. A caller who passes invariants gets a suite and no defect, silently: a quiet fallback. It should either check them or not accept them (an issue for W9).
- **Four sanitizers answer "print this without a secret"** (2.4), with two different markers. A census for rule 32.
- **`Difference` carries indexes and kinds where a reader needs values** (2.5).
- **The 2×2 claim "never Drawn" is provable today** (section 1), while row 286 B treats it as waiting on row 276's *complete*. Both are right for the walk; the claim's answer can be `Established` now, through the prover.

**Probes** (throwaway Vitest files under `packages/metakit/test`, named `zz-probe-testing-*.test.ts`, run with `npx vitest run <file>` from the repository root on 2026-12-19, and deleted):

- `explore` and `reach` on the 2×2 machine: `Unknown`, 29 states, 116 steps, depth 3, exhausted, inputs enumerated; `reach` to `Drawn` `Unreached`, to `Won` at depth 3; `EdgeCoverage` phases are identical to `phase.Playing` and `phase.Drawn`, `message` is `'Play'`.
- `explore` with "never Drawn" on all 512 mutants of the 2×2 machine: 198 `StateInvariant` defects, 314 `Unknown`, none a `Predicate` defect.
- The rows-only 2×2 machine: `Defect` on "never Drawn", a 4-step witness from the start, 29 states, 72 steps; `reach` to `Drawn` at depth 4. `Prove.machine` on the real machine: `ok`, `Play` proved by z3; `Prove.transition` over the Schema narrowed by "never Drawn": `True` (z3).
- `History.verify` of the booking histories against the booking machine's mutants: the three failure shapes of section 1.
- A prototype of the printers and two matchers, registered with `expect.extend`, run on the two fixtures: the texts of 2.3 (the lines marked *needs 2.5* are the proposal; the prototype printed "refused" and "predicate 1 is not true").
- A type sketch of `Claim.about`, `Claim.check` and the `toHold` declaration, compiled with `pnpm typecheck:fast packages/metakit` (it reported errors in the file before it was fixed, so the file is checked; the final run reported none in it, with every `@ts-expect-error` used).
- `Formatter.format` and `Schema.toFormatter` from Effect 4.2.0 on a struct holding a `Redacted` string: both print `<redacted>`.

**Read:** `history.ts`, `historyTypes.ts`, `historyExpect.ts`, `historyAuthor.ts`, `historyVerify.ts` (the signature), `historyWitness.ts`, `historyEncode.ts`; `temporal.ts`, `temporalExplore.ts`, `temporalExploreTypes.ts`, `temporalBfs.ts` (the defect order), `temporalGenerate.ts`, `temporalShrink.ts`; `conformance.ts`, `mutantKinds.ts`, `mutantMachine.ts`, `mutantReport.ts`, `mutantReportFormat.ts`; `prove.ts`, `prove/machine.ts`; `machine.ts`, `machinePhaseTypes.ts`, `machinePhaseGraph.ts` (reachability), `can.ts` (affordances); `exprShow.ts`; `toolingFormat.ts`; `entry-closures.test.ts`; `scripts/mutate.mjs`'s header; the 2×2 example and test, the booking example and test; rows 55, 69, 210, 263, 274, 276, 277, 286 and 287; the plan's §4 and §7; `docs/direction.md`; `metakit-tooling-cli-DESIGN.md` §2 and §3. Not read: the 3×3 tic-tac-toe test beyond its grep hits, `temporalDiagnose*.ts` beyond its exports, and Vitest's `annotate` API beyond its exported type name (`TestAnnotationArtifact`), which the build checks.
