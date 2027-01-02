import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Node, patchFold, Path, Transition } from '@doeixd/metakit'
import { evalNode, wrap } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Machine from '@doeixd/metakit/machine'
import { withoutStateChecks } from '../src/transitionPreserve.js'

const State = Schema.Struct({ slot: Schema.Unknown })
const Input = Schema.Struct({ next: Schema.Unknown })
const assign = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [Transition.set(state.slot, input.next)],
})
const replace = Transition.make({
  state: Schema.Unknown,
  input: Input,
  apply: ({ state, input }) => [Transition.set(state, input.next)],
})
const raw = Transition.lift(Path.make<typeof State.Type, unknown>(['slot']), replace)
const rebound = Machine.make({ state: State, transitions: { Assign: raw } }).transitions.Assign
const initial = { slot: Option.some(1) }

it.each([{ next: 2 }, { next: null }, { next: [3] }])(
  'an open destination stores $next without a prior wrapper',
  ({ next }) => {
    const input = { next }
    const expected = { slot: next }
    for (const transition of [assign, rebound]) {
      expect(Result.getOrThrow(Transition.step(transition, initial, input)).state).toEqual(expected)
      const answer = Compile.transition(transition)(initial, input)
      if (!answer.ok) throw new Error(JSON.stringify(answer.why))
      expect(answer.state).toEqual(expected)
      const witness = withoutStateChecks(transition)
      expect(Result.getOrThrow(Transition.step(witness, initial, input)).state).toEqual(expected)
    }
    expect(Result.getOrThrow(Transition.step(replace, initial.slot, input)).state).toEqual(next)
  },
)

it('a raw lift preserves only the wrapper outside its own root', () => {
  const path = Path.make<{ child: typeof State.Type }, typeof State.Type>(['child'])
  const input = { next: 2 }
  const wrapped = { slot: Option.some(2) }
  expect(Result.getOrThrow(Transition.step(raw, initial, input)).state).toEqual(wrapped)
  for (const [child, expected] of [
    [raw, wrapped],
    [assign, { slot: 2 }],
    [rebound, { slot: 2 }],
  ] as const) {
    const nested = Transition.lift(path, child)
    const answer = Transition.step(nested, { child: initial }, input)
    expect(Result.getOrThrow(answer).state).toEqual({ child: expected })
  }
})

it('a declared open patch field stores its input over an Effect Option', () => {
  const Env = Schema.Struct({ rows: Schema.Array(State), next: Schema.Unknown })
  const paths = Path.from(Env)
  const patch = Node.Rows({
    fold: patchFold,
    over: Node.RowsOver.List({ list: Path.nodeOf(paths.rows) }),
    where: Option.none(),
    value: Option.none(),
    set: [['slot', Path.nodeOf(paths.next)]],
    binder: Node.binder(),
  })
  const run = Compile.expr(wrap<typeof Env.Type, unknown>(patch))
  const env = { rows: [initial], next: [2] }
  const expected = [{ slot: [2] }]
  expect(evalNode(patch, env)).toEqual(expected)
  expect(run(env)).toEqual({ ok: true, value: expected })
})
