# Test a machine you wrote

Your game passes a few tests, but could someone still play after a win? MetaKit can replay a game, search for the shortest route to a state and check whether your tests notice a broken rule.

Try it on [2×2 tic-tac-toe](../../../examples/metakit/src/tictactoe2x2/index.ts) or read [the game's tests](../../../examples/metakit/test/tictactoe2x2.test.ts). Any two cells share a line, so X wins on the third legal move.

## Check a run you expect

Run `pnpm install` in the repository root. The script uses the source directly, so you can skip the build. Paste the snippets in order into `packages/metakit/docs/play.ts`, skipping the optional Vitest section. From the root, run `pnpm exec tsx --tsconfig examples/metakit/tsconfig.json packages/metakit/docs/play.ts`.

The game is a state machine. An Effect Schema describes which states are valid. A named move (an *arm*) specifies when it can change state and what it changes (its *writes*). `Play` marks an empty cell (0–3) while the game is in progress.

The game's phase tells us whether play continues (`Playing`) or ended in a win (`Won`) or draw (`Drawn`). This *history* records our expectations for four moves. X wins on the third, so the game should refuse the fourth.

```ts
import { Effect, Option } from 'effect'
import { Eq } from '@doeixd/metakit'
import * as History from '@doeixd/metakit/history'
import { TicTacToe2x2Machine as Game, phase } from '../../../examples/metakit/src/tictactoe2x2/index.js'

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

The script prints `true` because all four steps matched.

- `History.author` starts at the state you give it. A machine can lack a start state, so `Option.getOrThrow` unwraps this game's start or throws if absent.
- Each `.send` names an arm by reference, so TypeScript catches misspellings. `admitted()` checks acceptance alone. In its optional condition, `$` represents the step and `$.next` the resulting state. `Eq.is` builds a comparison to evaluate during replay. JavaScript's `===` would compare immediately.
- `refused('Guard')` expects the move's condition to fail. Use `'Input'` for invalid input or `'Invalid'` for a resulting state that would break a Schema rule. Use `History.Expect.exact` to check the writes themselves.
- `History.verify` describes the replay as an Effect. `Effect.runPromise` runs it with `History.runner`, which plays the machine's moves, and returns a promise for the result.

Now expect a refusal on the empty board.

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

`History.pretty` prints the difference. `failed.run` gives it as data, with entries numbered from zero. Two other outcomes also fail the check.

- `Incomparable` means replay couldn't inspect a result, such as raw bytes from a function you supply to the machine. Return text or a record instead.
- `Exceeded` means replay ran past its budget. `History.DEFAULT_BUDGET` allows 10,000 steps and 1,000,000 expression evaluations. Pass `{ budget }` to `verify` to change those limits.

### Assert the result in Vitest (optional)

Register the matchers once in a test file with both histories.

```ts
import { expect, it } from 'vitest'
import { matchers } from '@doeixd/metakit/vitest'

expect.extend(matchers)

it('accepts the winning sequence and spots the wrong expectation', async () => {
  await expect(History.verify(Game, firstWin, History.runner)).toPass()
  await expect(History.verify(Game, wrong, History.runner)).toDiffer()
})
```

`toPass` prints the difference on failure. Use `toDiffer` for a mismatch. A run past its budget proves neither outcome, so the matchers reject `.not`. An Effect failure throws.

## Check that restoring the current board makes no writes

Suppose you save a board and restore it later. Comparing the cells alone would miss a replacement with an identical board. Run a compiled transition to check both the state reference and the writes it reports.

```ts
import { Schema } from 'effect'
import { Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { BoardSchema } from '../../../examples/metakit/src/tictactoe2x2/index.js'

const Save = Schema.Struct({ board: BoardSchema })
const restore = Compile.transition(Transition.make({
  state: Save,
  input: Save,
  apply: ({ state, input }) => [Transition.set(state.board, input.board)],
}))

const current = { board: Option.getOrThrow(Game.start).board }
for (const board of [current.board, [...current.board]] as const) {
  const result = restore(current, { board })
  if (!result.ok) throw result.why
  console.log(result.state === current, result.writes.length)
}
// true 0
// false 1
```

The first input shares the board with the state, so the step returns the original state. The second input holds a fresh tuple with the same cells. Replacing the board counts as one write.

## Check that something never happens in any reachable state

`Temporal.explore` searches breadth first, visiting states one move away, then two, and so on. It finds the shortest failure among the inputs tried. It tries all four cells here and samples unbounded inputs.

An *invariant* must hold in every state (`$`). Here we claim no game ends in a draw.

```ts
import { Bool } from '@doeixd/metakit'
import * as Temporal from '@doeixd/metakit/temporal'

const noDraw = await Effect.runPromise(
  Temporal.explore(Game, { invariants: [$ => Bool.not(Eq.is($.phase, phase.Drawn.name))] }),
)
console.log(noDraw._tag, noDraw.stats.statesVisited, noDraw.stats.exhausted, noDraw.stats.exhaustiveInputs)
// Unknown 29 true true
```

`Unknown` means the search found no violation. Check both flags before concluding the rule holds.

- `exhausted` means the search ran out of states before hitting a limit. Set `bounds.maxDepth`, `bounds.maxStates` or `bounds.maxSteps` to change the defaults of 8 levels, 500 states and 5,000 steps.
- `exhaustiveInputs` means the search enumerated every arm's inputs.

Both are true here, so none of the 29 reachable states is a draw. If either is false, the search may have missed a violation. Without `invariants`, `Temporal.explore(Game)` still checks the state's Schema rules.

Try a false claim that nobody can win.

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

A phase edge is a move from one phase to another. The machine allows a draw, but no run in this search reached one.

`Defect` gives a shortest failing run. Replay its `witness` with `History.verify` or save it as a regression test. `Temporal.pretty` hides `Schema.Redacted` fields. Without the machine it hides all values.

`StartDefect` means the initial state already breaks the invariant. `stats.deadEnds` lists states without legal moves, here the finished games.

## Find the shortest way to a state

Give `Temporal.reach` a goal. It searches breadth first and stops at the first match.

```ts
const toWin = await Effect.runPromise(
  Temporal.reach(Game, $ => Eq.is($.phase, phase.Won.name)),
)
console.log(toWin._tag, toWin._tag === 'Reached' && toWin.depth)
// Reached 3
```

`Reached` gives you the final `state`, the `depth` and a replayable `history` of three moves. With sampled inputs a shorter route might exist. For `Unreached`, check the same two flags before ruling out the goal.

In Vitest, `expect(toWin).toReach(Game)` checks for `Reached` and `expect(neverWon).toFindDefect(Game)` checks for `Defect`.

## Find runs you did not think of

`Temporal.generate` records a run for each transition between phases it finds, then adds random runs mixing accepted and refused steps. Reuse the seed to reproduce the suite. Put invariants in `explore` because `generate` rejects them.

```ts
const suite = await Effect.runPromise(
  Temporal.generate(Game, { scenarios: 20, maxLength: 8, seed: 7 }),
)
for (const history of suite.histories) {
  const run = await Effect.runPromise(History.verify(Game, history, History.runner))
  if (!History.passed(run)) throw new Error(JSON.stringify(run.run))
}
```

Replay detects changes or differences between implementations. It cannot establish whether the recorded rules were right.

`Temporal.shrink` drops steps and simplifies inputs while preserving a property you choose, here the win.

```ts
// A path write names the field that changed and gives its new value.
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

Replay the shortened three-move win in a test.

## Check your tests would notice a wrong rule

`Conformance.checkMachineMutants` changes one rule at a time, for example replacing `and` with `or`. Each changed machine is a *mutant*. A history that detects the change *kills* the mutant.

```ts
import * as Conformance from '@doeixd/metakit/conformance'

const report = await Effect.runPromise(
  Conformance.checkMachineMutants(Game, { histories: [firstWin, ...suite.histories], maxMutants: 30 }),
)
console.log(report.summary.killed, report.summary.survived, report.summary.seed)
console.log(report.format())
```

`maxMutants` caps the sample. Reuse `report.summary.seed` with `seed` to repeat it, or restrict `arms` to specific moves. The game's `choose` selects among cases for winning, drawing and continuing. For case changes the report names the case and any history that caught it.

- `SURVIVED` means the histories missed the change. Try an input where the two machines differ and check the refusal or the resulting state. Some changes have no observable effect.
- `INCOMPARABLE` means no history caught the change and at least one result couldn't be compared. It counts as neither killed nor survived.

## Check a migration that says it commutes

A [migration](./entries.md) translates old states and moves to a new machine. Marking a move `commutes: true` claims both orders agree. `Conformance.checkMachineMigration` samples cases and tries moving before and after migration.

Here `Migration.upcast` converts `Inc` to `Grow` but doubles its input by mistake.

```ts
import { Num, Rec } from '@doeixd/metakit'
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

The counterexample includes the old state, input, extra values supplied to either operation and both outcomes. Both routes must refuse (for any reason) or both accept with identical stored state and output records.

`samples` defaults to 200 per arm. Reuse `seed` to repeat a run. A report fails if no arm is marked or if a marked arm has no jointly accepted case. For rare inputs add Schema `examples`. Provide implementations of custom operations through `foreign`.

## Prove a rule instead of testing it

For rules over every state the Schema permits, including unreachable ones, see [Verify a state machine in CI](./proving-transitions.md). `Prove.machine` checks whether each transition preserves those rules. In Vitest, `toBeProved` requires a checked start and a proof for each arm with a possible accepted step. `toBeRefuted` requires a refuted arm.

## Next

- How do I write a transition and prove it keeps my rules? [Write a rule once and run it in JS, SQL, forms and proofs](./getting-started.md).
- How do I prove a rule over every state, not walk the reachable ones? [Verify a state machine in CI](./proving-transitions.md).
- Why does `explore` say `Unknown` when it has visited everything? Read `stats.exhausted` and `stats.exhaustiveInputs`, [above](#check-that-something-never-happens-in-any-reachable-state).
