// A tree of machines ten states deep, each holding the one below it in its
// `On` state: the fixture whose check cost `state-tree-budget.test.ts` holds.
// Each machine is typed against its own states; only the member that places
// a child names the child's type.
import { Schema } from 'effect'
import * as Machine from '../../src/machine.js'

const L0 = Machine.make({
  states: Machine.states({ Off: {}, On: { n: Schema.Int } }),
  start: ({ state }) => state.Off(),
  transitions: ({ state, from }) => ({
    Open0: from(state.Off).to(state.On, () => ({ n: 0 })),
    Close0: from(state.On).to(state.Off),
  }),
})
const L1 = Machine.make({
  states: Machine.states({ Off: {}, On: { inner: L0, n: Schema.Int } }),
  start: ({ state }) => state.Off(),
  transitions: ({ state, from }) => ({
    Open1: from(state.Off).to(state.On, () => ({ n: 1 })),
    Close1: from(state.On).to(state.Off),
  }),
})
const L2 = Machine.make({
  states: Machine.states({ Off: {}, On: { inner: L1, n: Schema.Int } }),
  start: ({ state }) => state.Off(),
  transitions: ({ state, from }) => ({
    Open2: from(state.Off).to(state.On, () => ({ n: 2 })),
    Close2: from(state.On).to(state.Off),
  }),
})
const L3 = Machine.make({
  states: Machine.states({ Off: {}, On: { inner: L2, n: Schema.Int } }),
  start: ({ state }) => state.Off(),
  transitions: ({ state, from }) => ({
    Open3: from(state.Off).to(state.On, () => ({ n: 3 })),
    Close3: from(state.On).to(state.Off),
  }),
})
const L4 = Machine.make({
  states: Machine.states({ Off: {}, On: { inner: L3, n: Schema.Int } }),
  start: ({ state }) => state.Off(),
  transitions: ({ state, from }) => ({
    Open4: from(state.Off).to(state.On, () => ({ n: 4 })),
    Close4: from(state.On).to(state.Off),
  }),
})
const L5 = Machine.make({
  states: Machine.states({ Off: {}, On: { inner: L4, n: Schema.Int } }),
  start: ({ state }) => state.Off(),
  transitions: ({ state, from }) => ({
    Open5: from(state.Off).to(state.On, () => ({ n: 5 })),
    Close5: from(state.On).to(state.Off),
  }),
})
const L6 = Machine.make({
  states: Machine.states({ Off: {}, On: { inner: L5, n: Schema.Int } }),
  start: ({ state }) => state.Off(),
  transitions: ({ state, from }) => ({
    Open6: from(state.Off).to(state.On, () => ({ n: 6 })),
    Close6: from(state.On).to(state.Off),
  }),
})
const L7 = Machine.make({
  states: Machine.states({ Off: {}, On: { inner: L6, n: Schema.Int } }),
  start: ({ state }) => state.Off(),
  transitions: ({ state, from }) => ({
    Open7: from(state.Off).to(state.On, () => ({ n: 7 })),
    Close7: from(state.On).to(state.Off),
  }),
})
const L8 = Machine.make({
  states: Machine.states({ Off: {}, On: { inner: L7, n: Schema.Int } }),
  start: ({ state }) => state.Off(),
  transitions: ({ state, from }) => ({
    Open8: from(state.Off).to(state.On, () => ({ n: 8 })),
    Close8: from(state.On).to(state.Off),
  }),
})
// The root is exported, so its type must print in a declaration (no TS7056): each arm's type
// names the machine's state, and a child's state type, never the child's whole machine type.
export const L9 = Machine.make({
  states: Machine.states({ Off: {}, On: { inner: L8, n: Schema.Int } }),
  start: ({ state }) => state.Off(),
  transitions: ({ state, from }) => ({
    Open9: from(state.Off).to(state.On, () => ({ n: 9 })),
    Close9: from(state.On).to(state.Off),
  }),
})

// The deepest child's transition, reached through the root, and the root's start.
const deepest: Machine.InputOf<typeof L9.transitions.Open0> = {}
export const deepestFields: number = Object.keys(deepest).length
export const deepestTag: string = L9.transitions.Open0.name
export const rootStart: boolean = L9.start._tag === 'Some'
