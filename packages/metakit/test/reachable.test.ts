import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { reachable } from '../src/graph/reachable.js'

const State = Schema.Struct({ phase: Schema.Literals(['Closed', 'Open']), count: Schema.Number })
const { phase, from } = Machine.phases(State, state => state.phase)
const start = State.make({ phase: 'Closed', count: 1 })
const notify = Transition.make({
  state: State,
  input: Schema.Struct({}),
  apply: () => [],
  emits: ({ state }) => [Transition.emit('Request', { count: state.count })],
})
const machine = Machine.make({
  state: State,
  transitions: {
    Open: from(phase.Closed).to(phase.Open),
    Confirm: from(phase.Open).to(phase.Closed),
    Begin: notify,
    Follow: Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: () => [],
      emits: () => [Transition.emit('Request', {})],
    }),
    Other: Transition.make({ state: State, input: Schema.Struct({}), apply: () => [] }),
  },
})
const { Open, Confirm, Begin, Follow, Other } = machine.transitions
const first = { emit: Begin.emits[0]!, answers: [Follow] }

it('revisits a closed gate after a reply to a reply, even in a cycle', () => {
  const messages = [Confirm, Begin]
  const run = (answers: ReadonlyArray<typeof Open | typeof Begin>) =>
    reachable(machine, start, {
      messages,
      replies: [first, { emit: Follow.emits[0]!, answers }],
    }).arms
  expect(run([])).toEqual(new Set([Begin, Follow]))
  expect(run([Open, Begin])).toEqual(new Set([Begin, Follow, Open, Confirm]))
  expect(reachable(machine, start, { messages, replies: [first] }).arms.has(Other)).toBe(true)
  expect(reachable(machine, start, { messages: [Begin] }).arms.has(Confirm)).toBe(true)
  expect(reachable(machine, start, {}).arms.size).toBe(5)
  expect(reachable(machine, start, { messages: [] }).arms.size).toBe(0)
})

it('checks arm and emit identity even when the declaration is unreachable', () => {
  const other = Machine.make({ state: State, transitions: { Begin: notify } })
  expect(() => reachable(machine, start, { messages: [other.transitions.Begin] })).toThrow(/member/)
  expect(() => reachable(machine, start, { replies: [first, first] })).toThrow(/once/)
  expect(() =>
    reachable(machine, start, { replies: [{ ...first, emit: { ...first.emit } }] }),
  ).toThrow(/emit/)
})

it('follows running work even when entering the state emits nothing', () => {
  const work = Machine.make({
    states: Machine.states({ Idle: {}, Waiting: {} }),
    start: ({ state }) => state.Idle(),
    transitions: ({ state, from }) => ({
      Start: from(state.Idle).to(state.Waiting),
      Done: from(state.Waiting).to(state.Idle),
    }),
    answers: ({ state, transitions }) => [state.Waiting.answers(transitions.Done)],
  })
  const { Start, Done } = work.transitions
  expect(reachable(work, { _tag: 'Idle' }, { messages: [Start] }).arms.has(Done)).toBe(true)
})

it('widens through an ordinary write to the phase outside the recorded edges', () => {
  const mixed = Machine.make({
    state: State,
    transitions: {
      Confirm,
      Force: Transition.make({
        state: State,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.phase, phase.Open.name)],
      }),
    },
  })
  expect(reachable(mixed, start, { messages: [mixed.transitions.Force] }).arms.size).toBe(2)
})
