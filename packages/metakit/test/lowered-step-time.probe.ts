// What `lowered-step-time.test.ts` bundles and runs with `node`: the median time
// of one step of a keyed cart's writes at two sizes (`support/stepTime.ts`), in
// microseconds, as JSON on stdout, for the step `Compile` printed (imported from
// a file, as a page imports it, with the runtime bundled at the path given as
// the first argument) and for `Transition.step` on `Keyed` state. Not a test file itself.
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { Result, Schema } from 'effect'
import { Arr, Transition } from '../src/index.js'
import * as Compile from '../src/compile.js'
import * as Keyed from '../src/keyed.js'
import * as Machine from '../src/machine.js'
import type * as Lowered from '../src/lowered.js'
import { growth, growthRounds, sizes } from './support/stepTime.js'

const [runtime, folder] = process.argv.slice(2) as [string, string]

const Line = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  qty: Schema.Int,
  stock: Schema.Int,
})
const Lines = Arr.keyed(Line, each => each.id)
const State = Schema.Struct({ total: Schema.Int, lines: Lines })

const transitions = {
  SetQty: Transition.make({
    state: State,
    input: Schema.Struct({ id: Schema.String, qty: Schema.Int }),
    apply: ({ state, input }) => [
      Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
    ],
  }),
  Insert: Transition.make({
    state: State,
    input: Line,
    apply: ({ state, input }) => [Transition.insert(state.lines, input)],
  }),
}
const Cart = Machine.make({ state: State, transitions })

// The printed module, its runtime import pointed at the bundled runtime: the page's two files.
const file = `${folder}/lowered-step-time-step.mjs`
writeFileSync(
  file,
  Compile.source(Compile.machine(Cart)).replace(
    '"@doeixd/metakit/lowered"',
    JSON.stringify(pathToFileURL(runtime).href),
  ),
)
const lowered: (state: unknown, message: unknown) => Lowered.Outcome<unknown, unknown> = (
  await import(pathToFileURL(file).href)
).default
const { keyed }: typeof Lowered = await import(pathToFileURL(runtime).href)

const median = (xs: ReadonlyArray<number>): number => [...xs].sort((a, b) => a - b)[xs.length >> 1]!

const { warm, count, steps } = growth ? growthRounds : { warm: 500, count: 21, steps: 200 }

/** The median of `count` rounds of `steps` steps after `warm` to warm up; `round` starts each round's state. */
const timed = (run: (i: number) => void, round: () => void = () => {}): number => {
  round()
  for (let i = 0; i < warm; i++) run(i)
  const rounds: Array<number> = []
  for (let r = 0; r < count; r++) {
    round()
    const start = process.hrtime.bigint()
    for (let i = 0; i < steps; i++) run(1_000 + r * steps + i)
    rounds.push(Number(process.hrtime.bigint() - start) / 1000 / steps)
  }
  return median(rounds)
}

const line = (id: string) => ({ id, name: 'new', qty: 1, stock: 5 })

/** The three cases, timed for one step function over the state `base` holds the lines in. */
const cases = (
  n: number,
  base: unknown,
  step: (state: unknown, tag: 'SetQty' | 'Insert', input: unknown) => unknown,
) => {
  const mid = `id${n >> 1}`
  const succeeds = (outcome: unknown) => {
    if (!(outcome as { ok: boolean }).ok) throw new Error('the step was refused')
    return (outcome as { state: unknown }).state
  }
  let walking = base
  return {
    'patch at a key': timed(i => {
      succeeds(step(base, 'SetQty', { id: mid, qty: 2 + (i % 90) }))
    }),
    'inserts walking forward': timed(
      i => {
        walking = succeeds(step(walking, 'Insert', line(`walk${i}`)))
      },
      () => {
        walking = base
      },
    ),
    'insert repeated from one state': timed(i => {
      succeeds(step(base, 'Insert', line(`new${i}`)))
    }),
  }
}

const out: Record<string, Record<string, Record<string, number>>> = { lowered: {}, interpreted: {} }
for (const n of sizes) {
  const rows = Array.from({ length: n }, (_, i) => ({
    id: `id${i}`,
    name: `item ${i}`,
    qty: 1 + (i % 50),
    stock: 100,
  }))
  // A page steps on from the state a step gave: the start is copied once (row 240), by a first step
  // that changes it (one that changes nothing hands back the start, row 241).
  const first = (outcome: unknown) => {
    if (!(outcome as { ok: boolean }).ok) throw new Error('the first step was refused')
    return (outcome as { state: unknown }).state
  }
  const at = { id: `id${n >> 1}`, qty: 2 }
  out['lowered']![n] = cases(
    n,
    first(lowered({ total: 0, lines: keyed('id', rows) }, { _tag: 'SetQty', input: at })),
    (state, _tag, input) => lowered(state, { _tag, input }),
  )
  const dispatched = (state: unknown, tag: 'SetQty' | 'Insert', input: unknown) => {
    const stepped = Machine.dispatch(
      Cart,
      state as typeof State.Type,
      { _tag: tag, input } as never,
    )
    return Result.match(stepped, {
      onFailure: () => ({ ok: false }),
      onSuccess: ({ state: next }) => ({ ok: true, state: next }),
    })
  }
  out['interpreted']![n] = cases(
    n,
    first(dispatched({ total: 0, lines: Keyed.make(Lines, rows) }, 'SetQty', at)),
    dispatched,
  )
}
console.log(JSON.stringify(out))
