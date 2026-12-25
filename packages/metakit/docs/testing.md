# Test a machine you wrote

You wrote the rules of a small state machine (a game, an order, a booking: a state, and a list of named moves that each change it when a condition holds) and want to know you wrote the rules you meant. Playing a few moves in a test checks only the runs you thought of, and a loop that plays moves and compares the result checks them one at a time. When such a test fails, the message says only that something was false, not which move broke or why.

This guide answers six questions about a machine, each with a different tool: does this run behave as I expect, does something never happen, what is the shortest way to a state, what runs did I not think of, would my tests notice a wrong rule, and when should I prove a rule instead of testing it. The running example is tic-tac-toe on a 2×2 board, small enough that every game can be played out: [the machine](../../../examples/metakit/src/tictactoe2x2/index.ts) and [its tests](../../../examples/metakit/test/tictactoe2x2.test.ts).

Install `@doeixd/metakit` and `effect`, and put the snippets, in order, in one test file or script that allows top-level `await`: later snippets use names from earlier ones. The machine is a `Machine` from MetaKit: one Effect Schema for the state, and named moves, which MetaKit calls arms, each with a `when` condition and the writes it makes ([Write a rule once and run it in JS, SQL, forms and proofs](./getting-started.md) builds one). The 2×2 machine has one arm, `Play`, which takes a cell from 0 to 3, puts the current player's mark there, and moves the game to `Won`, `Drawn` or `Playing`. On a 2×2 board any two cells share a line, so X wins on the third move of every game. The snippets below call the machine `Game`; `phase.Won.name` is its phase's name, the string `'Won'`. Both come from the example file linked above.

<!-- docs-check define game
import { Schema } from 'effect'
import { Arr, Bool, Eq, Expr, For, Num, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

const Cell = Schema.Literals(['empty', 'X', 'O'])
const Player = Schema.Literals(['X', 'O'])
const Fields = Schema.Struct({
  board: Schema.Tuple([Cell, Cell, Cell, Cell]),
  turn: Player,
  winner: Schema.Literals(['none', 'X', 'O']),
  phase: Schema.Literals(['Playing', 'Won', 'Drawn']),
})
const { phase, from } = Machine.phases(Fields, state => state.phase)
const LINES = [[0, 1], [2, 3], [0, 2], [1, 3], [0, 3], [1, 2]] as const
const State = Fields.pipe(
  Expr.refine($ => Eq.is(Eq.is($.phase, phase.Won.name), Bool.not(Eq.is($.winner, 'none'))), {
    message: 'a game has a winner exactly when it is won',
  }),
  Expr.refine(
    $ => {
      const held = (player: 'X' | 'O') => Arr.count($.board, cell => Eq.is(cell, player))
      return Bool.and(
        Expr.implies(Eq.is($.turn, 'X'), Eq.is(held('X'), held('O'))),
        Expr.implies(Eq.is($.turn, 'O'), Eq.is(held('X'), Num.add(held('O'), 1))),
      )
    },
    { message: 'the counts of X and O do not match whose turn it is' },
  ),
)
const Play = from(phase.Playing)
  .input(Schema.Struct({ cell: Schema.Literals([0, 1, 2, 3]) }))
  .choose(({ state, input }) => {
    const emptyCell = Eq.is(Arr.at(state.board, input.cell), 'empty')
    const after = Arr.with(state.board, input.cell, state.turn)
    const hasWon = For.any(For.table('lines', LINES), ({ each: line }) =>
      For.every(line, ({ each: i }) => Eq.is(Arr.at(after, i), state.turn)),
    )
    const isFull = Arr.every(after, cell => Bool.not(Eq.is(cell, 'empty')))
    const place = Transition.setAt(state.board, input.cell, state.turn)
    const flip = Transition.set(state.turn, Expr.when(Eq.is(state.turn, 'X'), { then: 'O', else: 'X' }))
    return [
      { when: Bool.and(emptyCell, hasWon), to: phase.Won, writes: [place, Transition.set(state.winner, state.turn), flip] },
      { when: Bool.and(emptyCell, isFull), to: phase.Drawn, writes: [place, flip] },
      { when: emptyCell, to: phase.Playing, writes: [place, flip] },
    ]
  })
const Game = Machine.make({
  state: State,
  start: { board: ['empty', 'empty', 'empty', 'empty'], turn: 'X', winner: 'none', phase: 'Playing' },
  transitions: { Play },
})
-->

## Check a run you expect

Write the moves and what should happen to each, as data. `History.author` starts a history (a recorded run of a machine: each step's input and its expected outcome) from a state; `.send` adds one step with the arm it plays, its input, and what you expect. `History.verify` then plays the history through the machine and compares every step. A step that should be accepted takes `History.Expect.admitted`, which can also test the state after the step. A step that should be refused takes `History.Expect.refused`, naming why: `'Guard'` means the arm's `when` condition was false.

This history plays X on cell 0, O on cell 1 and X on cell 2, then tries a fourth move on a finished game:

```ts
import { Effect, Option } from 'effect'
import { Eq } from '@doeixd/metakit'
import * as History from '@doeixd/metakit/history'

const firstWin = History.author(Game, Option.getOrThrow(Game.start))
  .send(Game.transitions.Play, { cell: 0 }, History.Expect.admitted())
  .send(Game.transitions.Play, { cell: 1 }, History.Expect.admitted())
  .send(
    Game.transitions.Play,
    { cell: 2 },
    History.Expect.admitted($ => Eq.is($.next.phase, phase.Won.name)),
  )
  .send(Game.transitions.Play, { cell: 3 }, History.Expect.refused('Guard'))
  .done()

const run = await Effect.runPromise(History.verify(Game, firstWin, History.runner))
console.log(History.passed(run))
// true
```

What happened: `verify` stepped the real machine four times and found each outcome as written, so `passed` is `true`. Arms are named by reference (`Game.transitions.Play`), so a misspelt arm is a type error, and in `admitted`, `$` is the step and `$.next` is the state after it. `History.runner` plays each step on the machine as written. A run is capped at `History.DEFAULT_BUDGET` (10,000 steps and 1,000,000 expression evaluations) unless you pass `{ budget }`; a run past its cap answers `Exceeded`, which never passes. The machine's start state is an `Option` because a machine may have none, so `Option.getOrThrow` takes it out.

When a step goes differently, `verify` says which. Here is a history that expects the first move to be refused:

```ts
const wrong = History.author(Game, Option.getOrThrow(Game.start))
  .send(Game.transitions.Play, { cell: 0 }, History.Expect.refused('Guard'))
  .done()
const failed = await Effect.runPromise(History.verify(Game, wrong, History.runner))
console.log(History.passed(failed))
// false
console.log(History.pretty(failed))
// History.verify: the history did not pass.
//   Step 1 differs.
//
//   expected   refused
//   actual     admitted
```

`History.passed` is only a yes or no; `History.pretty` prints which step differed and how (`failed.run` holds the same as data: `{ _tag: 'Differs', entry: 0, fields: [...] }`). If `run` is `Incomparable`, the step answered a value that nothing can look into, such as the bytes one of your own operations made. The history does not pass, altered or not. Give that operation a result of a kind a history can hold, such as text or a record.

In a Vitest test, let the assertion print it. Install MetaKit's matchers once, in a setup file or at the top of the test file:

```ts
import { expect } from 'vitest'
import { matchers } from '@doeixd/metakit/vitest'

expect.extend(matchers)
```

Then a history is held with `toPass`, which takes the `verify` Effect itself (await it), and a failure prints the text above instead of "expected false to be true":

<!-- docs-check
import { expect } from 'vitest'
import { matchers } from '@doeixd/metakit/vitest'
expect.extend(matchers)
-->

```ts
await expect(History.verify(Game, firstWin, History.runner)).toPass()
await expect(History.verify(Game, wrong, History.runner)).toDiffer()
```

`toDiffer` is how you assert a history fails. The matchers cannot be negated (`.not.toPass()` throws): a run that was not judged, such as one past its budget, is neither a pass nor a difference, and `.not` would pass on it. If the `Effect` itself fails, the matcher throws with the failure.

To pin the exact writes of a step instead of testing the new state, use `History.Expect.exact`; to refuse for a reason other than `'Guard'`, name that reason (`'Input'` when the input fails its Schema, `'Invalid'` when the step would leave a state that breaks a rule of the state). `History.Expect.admitted()` with no predicate checks only that the step was accepted: add a predicate on `$.next` for whatever the step must change.

## Check that something never happens in any reachable state

A history checks one run. To check a claim about every run, walk the machine: `Temporal.explore` starts at the start state, plays every arm with every input it can list (for a cell from 0 to 3, all four; for an unbounded number, a sample), and visits every state those reach, breadth first (every state one move from the start, then every state two moves away), so the first break it finds is the shortest. An invariant is a rule that must hold in each state it visits; you write it over `$`, the state being checked.

To claim that no game ends in a draw:

```ts
import { Bool } from '@doeixd/metakit'
import * as Temporal from '@doeixd/metakit/temporal'

const noDraw = await Effect.runPromise(
  Temporal.explore(Game, { invariants: [$ => Bool.not(Eq.is($.phase, phase.Drawn.name))] }),
)
console.log(noDraw._tag, noDraw._tag === 'Unknown' && noDraw.stats.statesVisited)
// Unknown 29
```

What happened: the walk visited 29 states, found none in `Drawn`, and answered `Unknown`. A walk answers `Unknown` rather than `True` because it states only what it visited, and `Unknown` here means "no break found". Whether it visited everything is in two fields of its `stats` (print those two and `statesVisited`; the rest of `stats` is long): `exhausted` is `true` when the walk ran out of states before reaching a bound (`bounds.maxDepth`, `maxStates` or `maxSteps`; the defaults are 8 levels, 500 states and 5,000 steps, and `explore` takes `bounds` to change them), and `exhaustiveInputs` is `true` when every input of every arm was tried, not a sample. With both `true`, as here, the walk visited every reachable state with every input, so no reachable state breaks the claim: read `Unknown` as "holds". If either is `false`, the walk was cut short and a break may lie beyond it.

Without `invariants`, `explore` still checks the Schema's own rules on every step, so `Temporal.explore(Game)` answers "does any move produce a state that breaks a rule of the state?": `Unknown` with both flags `true` means none does, and a `Defect` names the shortest run that does.

When a claim is false, the answer is a `Defect` with the shortest run that breaks it. Claim that no game is ever won:

```ts
const neverWon = await Effect.runPromise(
  Temporal.explore(Game, { invariants: [$ => Bool.not(Eq.is($.phase, phase.Won.name))] }),
)
console.log(Temporal.pretty(neverWon, Game))
// Temporal.explore found a defect: a run of 3 steps from the machine's start breaks the invariant !(phase == "Won").
//
//   start      {"board":["empty","empty","empty","empty"],"turn":"X","winner":"none","phase":"Playing"}
//   step 1     Play {"cell":0}   admitted   board := ["X","empty","empty","empty"]; turn := "O"
//   step 2     Play {"cell":1}   admitted   board := ["X","O","empty","empty"]; turn := "X"
//   step 3     Play {"cell":2}   admitted   phase := "Won"; board := ["X","O","X","empty"]; winner := "X"; turn := "O"
//              the invariant !(phase == "Won") is broken after step 3
//
//   The walk is breadth first, so no shorter run among the inputs it tried breaks it.
//   It visited 17 states and evaluated 23 steps to depth 2 (seed 1).
//   The walk stopped at this defect.
//   Inputs: every input of Play was enumerated (4).
//   Phase edges: 2 of 3 declared taken; not taken: Playing → Drawn (Play).
```

`Temporal.pretty` prints the answer: the run that breaks the claim (`neverWon.witness`), and a summary of the walk. Given the machine, it prints values through the machine's Schemas, so a `Schema.Redacted` field prints as `{"_id":"metakit/Redacted"}`; without it, every value prints as `(withheld: pass the machine to print values)`. In a test, `expect(neverWon).toFindDefect(Game)` passes on a `Defect` and fails with this text on anything else, and `expect(toWin).toReach(Game)` does the same for `Temporal.reach`. There is no matcher for "found no defect" yet: an `Unknown` walk may have been cut short, so read `stats.exhausted` and `stats.exhaustiveInputs` as above.

The witness is itself a history: pass it to `History.verify` to replay it, or keep it as a regression test.

A `Defect` is not the only answer: `StartDefect` means the start state already breaks the claim. A walk also lists `stats.deadEnds`, states with no move out. On this machine they are won boards, which are finished games; a game that is stuck would be listed the same way, so read them before you call one a bug.

## Find the shortest way to a state

`Temporal.reach` walks the same way and stops at the first state where a condition is true, returning the history that gets there:

```ts
const toWin = await Effect.runPromise(
  Temporal.reach(Game, $ => Eq.is($.phase, phase.Won.name)),
)
console.log(toWin._tag, toWin._tag === 'Reached' && toWin.depth)
// Reached 3
```

`Reached` carries the `history` (three `Play` moves), the `state` it ended in and its `depth`. `Unreached` means the walk found none, with the same `stats` to say whether it looked everywhere. Use it for a goal you expect to be possible: "a draw is reachable", "an order can be paid after a refund".

## Find runs you did not think of

`Temporal.generate` builds a suite of histories for you: one that plays each move between phases the walk finds (for example `Playing` to `Won`), plus seeded random runs that mix accepted and refused steps. The same `seed` gives the same suite. `generate` takes no `invariants` (a suite has nowhere to report a broken one, and passing one throws); put the rule in `Temporal.explore`, or check each history you generate.

```ts
const suite = await Effect.runPromise(
  Temporal.generate(Game, { scenarios: 20, maxLength: 8, seed: 7 }),
)
for (const history of suite.histories) {
  const run = await Effect.runPromise(History.verify(Game, history, History.runner))
  if (!History.passed(run)) throw new Error(JSON.stringify(run.run))
}
```

A generated history records what the machine did, so it can never tell you the rules are right. It is useful for the next section, where many histories test whether your tests notice a change, and for checking another implementation of the same machine (a server, a store) against this one.

When a check on a generated history fails, shrink it. `Temporal.shrink` drops steps and simplifies inputs for as long as a test you give it still fails, and returns the smallest history it found. Here the test is "the history contains a win":

```ts
const reachesWin = (history: History.Generated<typeof Game>) =>
  history.entries.some(
    ({ outcome }) =>
      outcome._tag === 'Admitted' &&
      outcome.writes.some(
        write => write.kind === 'path' && write.path[0] === 'phase' && write.value === 'Won',
      ),
  )
const longest = suite.histories.filter(reachesWin).sort((a, b) => b.entries.length - a.entries.length)[0]
if (longest !== undefined) {
  const small = await Effect.runPromise(
    Temporal.shrink(Game, longest, history => Effect.succeed(reachesWin(history))),
  )
  console.log(small.originalEntries, small.shrunkEntries)
}
// 8 3
```

What happened: the longest generated run that wins had 8 steps, most of them refused; `shrink` returned a run of 3 steps, the three moves that win. A shrunk history is a history again, so it can go straight into a test.

## Check your tests would notice a wrong rule

Passing tests prove nothing if they would pass on a broken machine too. `Conformance.checkMachineMutants` makes small wrong copies of your machine (a mutant: a condition replaced by `true`, a test negated, an `and` turned into an `or`), runs your histories against each, and reports which mutant a history caught (killed) and which none did (survived).

```ts
import * as Conformance from '@doeixd/metakit/conformance'

const report = await Effect.runPromise(
  Conformance.checkMachineMutants(Game, { histories: [firstWin, ...suite.histories], maxMutants: 30 }),
)
console.log(report.summary.killed, report.summary.survived, report.summary.seed)
console.log(report.format())
```

`maxMutants: 30` keeps 30 of the machine's 523 mutants, drawn at random but spread over its arms and the kinds of change, so the killed count is a sample, not the machine's score. `report.summary.seed` is the seed of the draw (set it with `seed`, default 1): the same seed draws the same 30, and the `Summary:` line of `report.format()` says it was capped and how many of how many were kept. A `choose` arm's cases are changed one at a time, and each mutant is named for its case (`Play:case[0:Won]:`), so a survivor tells you which case no history exercised. `report.format()` lists each mutant with the history that killed it, or `SURVIVED` and what was changed. `INCOMPARABLE` means that no history killed it and one stopped at an answer it could not compare, so the mutant counts neither as killed nor as survived. Each line names the arm, the part of it that was changed and the change. A survivor means no history of yours would notice that wrong rule. Write a history that sends an input where the original and the mutant differ, and assert the difference (a `refused`, or an `admitted` predicate on `$.next`; a bare `admitted()` notices only a refusal). Some mutants change nothing a caller can see; those stay survivors. Each mutant is checked against every history, and the 2×2 machine has 523 of them, so the full run takes about 25 seconds: cap them with `maxMutants`, choose arms with `arms`, and give the test a long timeout.

## Check a migration that says it commutes

You changed your machine's state and moves, and wrote a [migration](./entries.md) from the old machine to the new one. An arm marked `commutes: true` says it does not matter whether a move happens before or after the migration. Nothing checks that where you write it. `Conformance.checkMachineMigration` tries it: it runs both orders on values drawn from your Schemas.

```ts
import { Option, Schema } from 'effect'
import { Num, Rec, Transition } from '@doeixd/metakit'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'

const Small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 }))
const Before = Schema.Struct({ count: Small })
const After = Schema.Struct({ total: Small })
const By = Schema.Struct({ by: Small })

const Inc = Transition.make({
  state: Before,
  input: By,
  apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.by))],
})
const Grow = Transition.make({
  state: After,
  input: By,
  apply: ({ state, input }) => [Transition.set(state.total, Num.add(state.total, input.by))],
})
const Counter = Machine.make({ state: Before, transitions: { Inc } })

const toTotal = Migration.machine({
  from: Counter,
  to: Machine.make({ state: After, transitions: { Grow } }),
  state: Migration.make({
    from: Before,
    to: After,
    transform: ({ from }) => Rec.make(After, { total: from.count }),
  }),
  commands: ({ from, to }) => [
    Migration.upcast(from.Inc, to.Grow, {
      // The mistake: the new move adds twice what the old one did.
      input: ({ input }) => Rec.make(By, { by: Num.mul(input.by, 2) }),
      commutes: true,
    }),
  ],
})

const checked = Conformance.checkMachineMigration(toTotal)
const inc = checked.arms.find(each => each.arm === Counter.transitions.Inc)
console.log(checked.ok, Option.isSome(inc!.counterexample)) // false true
```

The counterexample holds the old state, the input, the supplied values and where each order ended. The two orders agree where both refuse, or both accept and leave the same stored state and the same emitted records. One accepting what the other refuses is a counterexample. Why each refused is not compared.

A passing report is evidence from the cases drawn, not a proof: `samples` caps the cases of each arm (default 200) and `seed` draws them again. An arm no case of which both orders accepted is `untested` and the report is not `ok`, and neither is a migration with no arm marked. Where a guard needs values that random draws rarely give, put them in the Schema's `examples`. Give `foreign` where a machine or the migration calls your own operations.

## Prove a rule instead of testing it

A walk visits states and answers for those. When the machine is too large to walk, or you want the answer for every state the Schema allows, ask the prover. `Prove.machine` shows that no transition can leave a state that breaks a rule of the state, or returns the input that does. It is a different tool and a different guide: [Verify a state machine in CI](./proving-transitions.md). In a test, `expect(report).toBeProved(Game)` passes only when every arm is proved, none vacuously (true only because no step can commit), and the start was checked; `toBeRefuted` passes when some arm is refuted. A failure prints `Prove.pretty(report, Game)`, whose counterexample values pass through the machine's Schemas.

## Next

- How do I write a transition and prove it keeps my rules? [Write a rule once and run it in JS, SQL, forms and proofs](./getting-started.md).
- How do I prove a rule over every state, not walk the reachable ones? [Verify a state machine in CI](./proving-transitions.md).
- Why does `explore` say `Unknown` when it has visited everything? Read `stats.exhausted` and `stats.exhaustiveInputs`, [above](#check-that-something-never-happens-in-any-reachable-state).
