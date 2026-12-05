// What `keyed-step-time.test.ts` bundles and runs with `node`: the median time of
// one `Transition.step` of each of the cart's keyed writes at 1,000 and 100,000
// rows, in microseconds, as JSON on stdout. Not a test file itself.
import { Result, Schema } from 'effect'
import { Arr, Bool, Eq, Num, Ord, Transition } from '../src/index.js'
import * as Keyed from '../src/keyed.js'

const Line = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  price: Schema.Int,
  qty: Schema.Int,
  stock: Schema.Int,
})
const Lines = Arr.keyed(Line, each => each.id)
const State = Schema.Struct({ total: Schema.Int, lines: Lines })
const ById = Schema.Struct({ id: Schema.String })

const transitions = {
  SetQty: Transition.make({
    state: State,
    input: Schema.Struct({ id: Schema.String, qty: Schema.Int }),
    apply: ({ state, input }) => [
      Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
    ],
  }),
  Add: Transition.make({
    state: State,
    input: ById,
    when: ({ state, input }) =>
      Arr.any(state.lines, row => Bool.and(Eq.is(row.id, input.id), Ord.lt(row.qty, row.stock))),
    apply: ({ state, input }) => [
      Transition.patch(state.lines, input.id, row => ({ qty: Num.add(row.qty, 1) })),
    ],
  }),
  Remove: Transition.make({
    state: State,
    input: ById,
    apply: ({ state, input }) => [Transition.remove(state.lines, input.id)],
  }),
  Insert: Transition.make({
    state: State,
    input: Line,
    apply: ({ state, input }) => [Transition.insert(state.lines, input)],
  }),
}

/** `step` timed, once it is seen to succeed. */
const succeeding =
  (name: string, step: (i: number) => Result.Result<unknown, unknown>) =>
  (i: number): void => {
    if (i === 0 && Result.isFailure(step(i))) throw new Error(`${name} was refused`)
    step(i)
  }

const median = (xs: ReadonlyArray<number>): number => [...xs].sort((a, b) => a - b)[xs.length >> 1]!

const timed = (run: (i: number) => void): number => {
  for (let i = 0; i < 500; i++) run(i)
  const rounds: Array<number> = []
  for (let round = 0; round < 21; round++) {
    const start = process.hrtime.bigint()
    for (let i = 0; i < 200; i++) run(round * 200 + i)
    rounds.push(Number(process.hrtime.bigint() - start) / 1000 / 200)
  }
  return median(rounds)
}

const out: Record<string, Record<string, number>> = {}
for (const n of [1_000, 100_000]) {
  const state = {
    total: 0,
    lines: Keyed.make(
      Lines,
      Array.from({ length: n }, (_, i) => ({
        id: `id${i}`,
        name: `item ${i}`,
        price: 10 + (i % 7),
        qty: 1 + (i % 50),
        stock: 100,
      })),
    ),
  }
  const mid = `id${n >> 1}`
  out[n] = {
    SetQty: timed(
      succeeding('SetQty', i =>
        Transition.step(transitions.SetQty, state, { id: mid, qty: 2 + (i % 90) }),
      ),
    ),
    Add: timed(succeeding('Add', () => Transition.step(transitions.Add, state, { id: mid }))),
    Remove: timed(
      succeeding('Remove', () => Transition.step(transitions.Remove, state, { id: mid })),
    ),
    Insert: timed(
      succeeding('Insert', i =>
        Transition.step(transitions.Insert, state, {
          id: `new${i}`,
          name: 'new',
          price: 1,
          qty: 1,
          stock: 5,
        }),
      ),
    ),
  }
}
console.log(JSON.stringify(out))
