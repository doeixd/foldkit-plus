/**
 * What `Machine.stepObserved` reports carries the values written, so the writes
 * replayed on the state before a step (`Machine.applyObserved`) give the state
 * after it, with no transition run.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition } from '../src/index.js'
import * as Keyed from '../src/keyed.js'
import * as Machine from '../src/machine.js'
import { valuesForSchema } from '../src/conformanceValues.js'
import { isHeldList } from '../src/pathStore.js'
import {
  Bump,
  BumpInner,
  BumpInput,
  Doc,
  Empty,
  Freeze,
  Input,
  Reopen,
  ReopenAndBump,
  State,
  UpdateCounter,
} from './corpus/rules.js'
import { cart, Lines, LineMachine } from './support/eachRows.js'
import { CartMachine, idle } from './support/messagesCart.js'

/** `value` with each held list as its rows, so two states compare by content. */
const plain = (value: unknown): unknown =>
  isHeldList(value)
    ? value.toArray().map(plain)
    : Array.isArray(value)
      ? value.map(plain)
      : typeof value === 'object' &&
          value !== null &&
          Object.getPrototypeOf(value) === Object.prototype
        ? Object.fromEntries(Object.entries(value).map(([key, each]) => [key, plain(each)]))
        : value

type CartState = typeof CartMachine.stateSchema.Type

const replayed = <S, I, E>(
  transition: Transition.Transition<S, I, E>,
  stateSchema: Schema.Codec<S, unknown>,
  inputSchema: Schema.Codec<I, unknown>,
) => {
  const decode = Schema.decodeUnknownOption(stateSchema)
  const encode = Schema.encodeUnknownOption(stateSchema)
  const states = valuesForSchema(stateSchema, { seed: 7, count: 25 }).values.flatMap(raw =>
    Option.toArray(Option.orElse(decode(raw), () => Option.flatMap(encode(raw), decode))),
  )
  const inputs = valuesForSchema(inputSchema, { seed: 11, count: 8 }).values
  let taken = 0
  for (const state of states) {
    for (const input of inputs) {
      const stepped = Machine.stepObserved(transition, state, input)
      if (Result.isFailure(stepped)) continue
      taken++
      const rebuilt = Machine.applyObserved(state, stepped.success.writes)
      expect(plain(rebuilt)).toEqual(plain(stepped.success.state))
      if (stepped.success.writes.length === 0) expect(rebuilt).toBe(state)
    }
  }
  return taken
}

describe('replaying the observed writes on the state before gives the state after', () => {
  it.each([
    ['UpdateCounter', () => replayed(UpdateCounter, State, Input)],
    ['Freeze', () => replayed(Freeze, State, Empty)],
    ['Bump', () => replayed(Bump, State, BumpInput)],
    ['Reopen', () => replayed(Reopen, Doc, Empty)],
    ['BumpInner', () => replayed(BumpInner, Doc, Empty)],
    ['ReopenAndBump', () => replayed(ReopenAndBump, Doc, Empty)],
  ] as const)('over generated states and inputs of %s', (_, run) => {
    expect(run()).toBeGreaterThan(0)
  })

  const seeded = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  it.each([1, 2, 3, 4])(
    'over every prefix of a random Message sequence on the cart (seed %i)',
    seed => {
      const random = seeded(seed)
      const ids = ['a', 'b', 'c']
      const id = () => ({ id: ids[Math.floor(random() * ids.length)]! })
      const { transitions } = CartMachine
      const moves = [
        (at: CartState) => Machine.stepObserved(transitions.Add, at, id()),
        (at: CartState) => Machine.stepObserved(transitions.Remove, at, id()),
        (at: CartState) => Machine.stepObserved(transitions.Pay, at, { orderId: 'o' }),
        (at: CartState) =>
          Machine.stepObserved(transitions.Settled, at, { orderId: 'o', receipt: 'r' }),
      ]
      let state: CartState = idle
      let writesSeen = 0
      for (let n = 0; n < 80; n++) {
        const stepped = moves[Math.floor(random() * moves.length)]!(state)
        if (Result.isFailure(stepped)) continue
        writesSeen += stepped.success.writes.length
        const rebuilt = Machine.applyObserved(state, stepped.success.writes)
        expect(plain(rebuilt), `step ${n}`).toEqual(plain(stepped.success.state))
        state = stepped.success.state
      }
      expect(writesSeen).toBeGreaterThan(0)
    },
  )

  it('over a Machine.each row machine, a row reading only the rows it wrote', () => {
    const placed = Machine.each(cart.lines, LineMachine).transitions
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      id: `r${i}`,
      name: `n${i}`,
      qty: 0,
      stock: 5,
      tags: [],
      meta: { note: '' },
    }))
    const state = { lines: Keyed.make(Lines, rows) }
    const added = Result.getOrThrow(Machine.stepObserved(placed.Add, state, { id: 'r500' }))
    const renamed = Result.getOrThrow(
      Machine.stepObserved(placed.Rename, added.state, { id: 'r7', name: 'seven' }),
    )
    const noted = Result.getOrThrow(
      Machine.stepObserved(placed.Note, renamed.state, { id: 'r999', note: 'x' }),
    )
    expect(added.writes).toEqual([
      expect.objectContaining({ kind: 'keyed-field', field: 'qty', value: 1 }),
    ])
    let current = state
    for (const step of [added, renamed, noted]) {
      current = Machine.applyObserved(current, step.writes)
      expect(plain(current)).toEqual(plain(step.state))
    }
    const before = Keyed.toArray(state.lines)
    const after = Keyed.toArray(current.lines)
    expect(after.filter((row, at) => row !== before[at]).map(row => row.id)).toEqual([
      'r7',
      'r500',
      'r999',
    ])
  })

  it('a write whose reported value is altered gives another state', () => {
    const Set = Transition.make({
      state: Schema.Struct({ count: Schema.Int }),
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.count, 5)],
    })
    const stepped = Result.getOrThrow(Machine.stepObserved(Set, { count: 0 }, {}))
    const altered = stepped.writes.map(write => ({ ...write, value: 6 }))
    expect(Machine.applyObserved({ count: 0 }, stepped.writes)).toEqual(stepped.state)
    expect(Machine.applyObserved({ count: 0 }, altered)).not.toEqual(stepped.state)
  })

  it('replays a field the row no longer holds as absent', () => {
    const rows = [
      { id: 'a', note: 'x' },
      { id: 'b', note: 'y' },
    ]
    const next = Machine.applyObserved({ rows }, [
      {
        kind: 'keyed-field',
        path: ['rows'],
        key: { field: 'id', value: 'a' },
        field: 'note',
        value: undefined,
      },
    ])
    expect(next.rows).toEqual([{ id: 'a' }, { id: 'b', note: 'y' }])
    expect(Object.hasOwn(next.rows[0]!, 'note')).toBe(false)
  })

  it('a membership write carries the list as it stands, order kept', () => {
    const Item = Schema.Struct({ id: Schema.String })
    const List = Schema.Struct({ items: Schema.Array(Item) })
    const Put = Transition.make({
      state: List,
      input: Item,
      apply: ({ state, input }) => [Transition.insert(state.items, input)],
    })
    const state = { items: [{ id: 'a' }] }
    const stepped = Result.getOrThrow(Machine.stepObserved(Put, state, { id: 'b' }))
    expect(stepped.writes).toEqual([
      { kind: 'membership', path: ['items'], value: [{ id: 'a' }, { id: 'b' }] },
    ])
  })
})
