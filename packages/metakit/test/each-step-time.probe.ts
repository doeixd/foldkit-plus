// What `each-step-time.test.ts` bundles and runs with `node`: the median time of
// one `Transition.step` of each row transition placed by `Machine.each` over a
// keyed list at two sizes (`support/stepTime.ts`), in microseconds, as JSON on stdout.
// Not a test file itself.
import { Result, Schema } from 'effect'
import { Arr, Num, Ord, Transition } from '../src/index.js'
import * as Keyed from '../src/keyed.js'
import * as Machine from '../src/machine.js'
import { cart, Line, LineMachine, Lines } from './support/eachRows.js'
import { growth, growthRounds, sizes } from './support/stepTime.js'

const lifted = Machine.each(cart.lines, LineMachine).transitions

/** A guard that reads a list of the row's own, so the lifted guard holds rows. */
const Tagged = Machine.each(
  cart.lines,
  Machine.make({
    state: Line,
    transitions: {
      Tag: Transition.make({
        state: Line,
        input: Schema.Struct({}),
        when: ({ state }) => Arr.any(state.tags, tag => Ord.lt(Num.add(tag, 0), state.stock)),
        apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))],
      }),
    },
  }),
).transitions.Tag

/** `step` timed, once it is seen to succeed. */
const succeeding =
  (name: string, step: (i: number) => Result.Result<unknown, unknown>) =>
  (i: number): void => {
    if (i === 0 && Result.isFailure(step(i))) throw new Error(`${name} was refused`)
    step(i)
  }

const median = (xs: ReadonlyArray<number>): number => [...xs].sort((a, b) => a - b)[xs.length >> 1]!

const { warm, count, steps } = growth ? growthRounds : { warm: 200, count: 15, steps: 40 }

const timed = (run: (i: number) => void): number => {
  for (let i = 0; i < warm; i++) run(i)
  const rounds: Array<number> = []
  for (let round = 0; round < count; round++) {
    const start = process.hrtime.bigint()
    for (let i = 0; i < steps; i++) run(round * steps + i)
    rounds.push(Number(process.hrtime.bigint() - start) / 1000 / steps)
  }
  return median(rounds)
}

const out: Record<string, Record<string, number>> = {}
for (const n of sizes) {
  // A caller steps on from the state a step gave: the start is copied once (row 240), by this first step.
  const start = {
    lines: Keyed.make(
      Lines,
      Array.from({ length: n }, (_, i) => ({
        id: `id${i}`,
        name: `item ${i}`,
        qty: 1 + (i % 50),
        stock: 100,
        tags: [i % 3],
        meta: { note: '' },
      })),
    ),
  }
  const id = `id${n >> 1}`
  const state = Result.getOrThrow(
    Transition.step(lifted.Rename, start, { id, name: 'start' }),
  ).state
  out[n] = {
    Add: timed(succeeding('Add', () => Transition.step(lifted.Add, state, { id }))),
    Rename: timed(
      succeeding('Rename', i => Transition.step(lifted.Rename, state, { id, name: `n${i}` })),
    ),
    Note: timed(succeeding('Note', i => Transition.step(lifted.Note, state, { id, note: `${i}` }))),
    Tag: timed(succeeding('Tag', () => Transition.step(Tagged, state, { id }))),
  }
}
console.log(JSON.stringify(out))
