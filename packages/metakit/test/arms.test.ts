import { Schema } from 'effect'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { describe, expect, it } from 'vitest'

const Counter = Schema.Struct({ id: Schema.String, total: Schema.Int })
const Add = Transition.make({
  state: Counter,
  input: Schema.Struct({ amount: Schema.Int }),
  apply: ({ state, input }) => [Transition.add(state.total, input.amount)],
})

describe('a machine names its arms', () => {
  it('gives one transition under two tags two arms, each with its own name', () => {
    const machine = Machine.make({ state: Counter, transitions: { Add, More: Add } })
    expect(machine.transitions.Add.name).toBe('Add')
    expect(machine.transitions.More.name).toBe('More')
    expect(machine.transitions.Add).not.toBe(machine.transitions.More)
    expect(Machine.intent(machine.transitions.More).message({ amount: 1 })).toEqual({
      _tag: 'More',
      input: { amount: 1 },
    })
  })

  it('leaves the transition it was given without a name, and copies its prototype and fields', () => {
    const machine = Machine.make({ state: Counter, transitions: { Add } })
    expect('name' in Add).toBe(false)
    expect(Object.getPrototypeOf(machine.transitions.Add)).toBe(Object.getPrototypeOf(Add))
    expect(machine.transitions.Add.when).toBe(Add.when)
    expect(machine.transitions.Add.writes).toBe(Add.writes)
  })

  it('names a composed arm by its prefixed tag, and the child keeps its own', () => {
    const child = Machine.make({ state: Counter, transitions: { Add } })
    const Board = Schema.Struct({ left: Counter, items: Arr.keyed(Counter, each => each.id) })
    const $ = Path.from(Board)
    const lifted = Machine.lift($.left, child)
    const each = Machine.each($.items, child)
    expect(lifted.transitions.Add.name).toBe('Add')
    expect(each.transitions.Add.name).toBe('Add')
    const board = Machine.compose({
      state: Board,
      transitions: {},
      children: { Left: lifted, Item: each },
    })
    expect(board.transitions.LeftAdd.name).toBe('LeftAdd')
    expect(board.transitions.ItemAdd.name).toBe('ItemAdd')
    expect(lifted.transitions.Add.name).toBe('Add')
    expect(child.transitions.Add.name).toBe('Add')
  })

  it('names an attached child arm by its prefixed tag', () => {
    const child = Machine.make({ state: Counter, transitions: { Add } })
    const host = Machine.make({ state: Counter, transitions: {} })
    const attached = Machine.attach(host, 'Lazy', child)
    expect(attached.transitions.LazyAdd.name).toBe('LazyAdd')
  })
})
