/**
 * A machine and a lifted child are what this copy of MetaKit recorded (#957).
 * A copy made by hand (a spread, an heir, one rebuilt of its parts) has lost
 * where its children are placed, so each reader of that refuses it by name.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it, vi } from 'vitest'
import * as Machine from '../src/machine.js'
import { Arr, Path, Transition } from '../src/index.js'
import { mutantsOfMachine } from '../src/mutantMachine.js'

const Counter = Schema.Struct({ n: Schema.Int })
const Bump = Transition.make({
  state: Counter,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.n, 1)],
})
const counter = Machine.make({ state: Counter, start: { n: 0 }, transitions: { Bump } })
const idle = Machine.make({ state: Counter, start: { n: 0 }, transitions: {} })
const State = Schema.Struct({ a: Counter })
const lifted = Machine.lift(Path.from(State).a, counter)
const base = Machine.make({ state: State, start: { a: { n: 0 } }, transitions: {} })
const Rows = Arr.keyed(Schema.Struct({ id: Schema.String, n: Schema.Int }), each => each.id)
const rowMachine = Machine.make({
  state: Schema.Struct({ id: Schema.String, n: Schema.Int }),
  transitions: {},
})
const Table = Schema.Struct({ rows: Rows })

/** The ways a caller has of copying a value it was given. */
const copies: ReadonlyArray<readonly [string, <T extends object>(value: T) => T]> = [
  ['a spread', value => ({ ...value })],
  ['an heir', value => Object.create(value)],
  ['a proxy', value => new Proxy(value, {})],
  [
    'every descriptor of it',
    value => Object.create(Object.getPrototypeOf(value), Object.getOwnPropertyDescriptors(value)),
  ],
]

describe.each(copies)('%s of a machine or a lifted child', (_, copy) => {
  const refused = 'is not a machine of this copy of MetaKit'

  it('is refused as a child of compose, whether or not the child has transitions', () => {
    for (const child of [lifted, Machine.lift(Path.from(State).a, idle), base]) {
      expect(() =>
        Machine.compose({ state: State, transitions: {}, children: { X: copy(child) } }),
      ).toThrow(`Machine.compose: the child "X" ${refused}`)
    }
  })

  it('is refused by attach, as the machine and as the child', () => {
    expect(() => Machine.attach(copy(base), 'X', lifted)).toThrow(
      `Machine.attach: the machine ${refused}`,
    )
    expect(() => Machine.attach(base, 'X', copy(lifted))).toThrow(
      `Machine.attach: the child "X" ${refused}`,
    )
  })

  it('is refused by lift and each, which record the machine they place', () => {
    expect(() => Machine.lift(Path.from(State).a, copy(counter))).toThrow(
      `Machine.lift: the machine ${refused}`,
    )
    expect(() => Machine.each(Path.from(Table).rows, copy(rowMachine))).toThrow(
      `Machine.each: the machine ${refused}`,
    )
    expect(() => Machine.each(Rows, copy(rowMachine))).toThrow(
      `Machine.each: the machine ${refused}`,
    )
  })

  it('is refused as a member of a state', () => {
    expect(() =>
      Machine.make({
        states: Machine.states({ On: { a: copy(counter) } }),
        transitions: () => ({}),
      }),
    ).toThrow(`Machine.make: the child "a" of state On ${refused}`)
  })

  it('is refused by mutantsOfMachine', () => {
    expect(() => mutantsOfMachine(copy(counter))).toThrow(
      `mutantsOfMachine: the machine ${refused}`,
    )
  })

  it('is refused by a lazy child, which can load another', async () => {
    const lazy = Machine.compose({
      state: State,
      transitions: {},
      lazyChildren: { X: () => Promise.resolve(copy(lifted)) },
    }).lazyChildren.X
    await expect(lazy.resolve()).rejects.toThrow(`Machine.lazyChild: the child "X" ${refused}`)
    expect(lazy.isLoaded()).toBe(false)
  })

  it('is not a machine to isMachine', () => {
    expect(Machine.isMachine(copy(counter))).toBe(false)
  })
})

it('refuses a child of another copy of the package, given or loaded later', async () => {
  vi.resetModules()
  const other = await import('../src/machine.js')
  expect(other.make).not.toBe(Machine.make)
  const foreign = other.make({ state: State, transitions: {} })
  const refused = 'is not a machine of this copy of MetaKit'
  expect(Machine.isMachine(foreign)).toBe(false)
  expect(() =>
    Machine.compose({ state: State, transitions: {}, children: { X: foreign } }),
  ).toThrow(refused)
  const { X } = Machine.compose({
    state: State,
    transitions: {},
    lazyChildren: { X: () => Promise.resolve(foreign) },
  }).lazyChildren
  await expect(X.resolve()).rejects.toThrow(refused)
})

describe('what this copy made', () => {
  it('is a machine, whoever built it', () => {
    const Placed = Machine.make({
      states: Machine.states({ On: { a: counter } }),
      transitions: () => ({}),
    })
    const composed = Machine.compose({ state: State, transitions: {}, children: { X: lifted } })
    const [mutant] = mutantsOfMachine(counter).mutants
    const made = [
      counter,
      Placed,
      composed,
      Machine.attach(base, 'X', lifted),
      ...(mutant !== undefined && 'definition' in mutant ? [mutant.definition] : []),
    ]
    expect(made).toHaveLength(5)
    for (const machine of made) {
      expect(Machine.isMachine(machine)).toBe(true)
      expect(Object.isFrozen(machine)).toBe(true)
      expect(Object.isFrozen(machine.transitions)).toBe(true)
    }
    for (const other of [lifted, { ...counter }, null, 'machine', Bump])
      expect(Machine.isMachine(other)).toBe(false)
  })

  it('keeps the placements of a child through each builder, so its part has one writer', () => {
    const write = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.a.n, 7)],
    })
    const quiet = Machine.lift(Path.from(State).a, idle)
    const composed = Machine.compose({ state: State, transitions: {}, children: { X: quiet } })
    const attached = Machine.attach(base, 'X', quiet)
    // Neither machine has an arm that says where the child is.
    for (const machine of [composed, attached]) {
      expect(() =>
        Machine.compose({ state: State, transitions: { write }, children: { Y: machine } }),
      ).toThrow('which only that child')
      expect(() =>
        Machine.attach(machine, 'W', Machine.make({ state: State, transitions: { write } })),
      ).toThrow('which only that child')
    }
  })

  it('writes one part under one name, composed or attached', () => {
    expect(() =>
      Machine.compose({ state: State, transitions: {}, children: { X: lifted, Y: lifted } }),
    ).toThrow('one part has one writer')
    const once = Machine.attach(base, 'X', lifted)
    expect(() => Machine.attach(once, 'Y', lifted)).toThrow(
      'Machine.attach: the child "Y" places a machine at "a", where the machine already places it; one part has one writer',
    )
    // The same machine lifted again is the same writer.
    expect(() => Machine.attach(once, 'Y', Machine.lift(Path.from(State).a, counter))).toThrow(
      'one part has one writer',
    )
  })

  it('holds no placement under a symbol a caller can write or lose', () => {
    const composed = Machine.compose({ state: State, transitions: {}, children: { X: lifted } })
    for (const part of [lifted, composed, Machine.each(Path.from(Table).rows, rowMachine)])
      expect(Object.getOwnPropertySymbols(part)).toEqual([])
    const forged = Object.defineProperty(
      { transitions: {} },
      Symbol.for('metakit/Machine.places'),
      { value: [] },
    )
    expect(() =>
      Machine.compose({ state: State, transitions: {}, children: { X: forged } }),
    ).toThrow('is not a machine of this copy of MetaKit')
    expect(Option.isNone(composed.start)).toBe(true)
  })
})
