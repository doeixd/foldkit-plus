/**
 * A placed child keeps its named states: `Machine.diagram`, `reachability`
 * and `phaseTable` answer for a parent with each child's states nested
 * where it is placed, its messages named as the parent names them.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Path, Transition } from '../src/index.js'
import * as Machine from '../src/machine.js'
import { Cart } from './support/statesCart.js'

// A child with named phases, placed under a field of a parent with none (the sketch's probe).
const Checkout = Schema.Struct({
  step: Schema.Literals(['Idle', 'Paying', 'Done']),
  attempts: Schema.Int,
})
const { phase, from } = Machine.phases(Checkout, state => state.step)
const CheckoutMachine = Machine.make({
  state: Checkout,
  start: { step: 'Idle', attempts: 0 },
  transitions: {
    Pay: from(phase.Idle).to(phase.Paying, ({ state }) => [
      Transition.set(state.attempts, Num.add(state.attempts, 1)),
    ]),
    Paid: from(phase.Paying).to(phase.Done),
  },
})
const App = Schema.Struct({ checkout: Checkout, visits: Schema.Int })
const AppMachine = Machine.make({
  state: App,
  start: { checkout: { step: 'Idle', attempts: 0 }, visits: 0 },
  transitions: Machine.lift(Path.from(App).checkout, CheckoutMachine).transitions,
})

describe('a parent answers for its children', () => {
  it("nests a child's diagram in the state that holds it", () => {
    const drawn = Machine.diagram(Cart)
    expect(drawn).toContain('  state Open {')
    expect(drawn).toContain('    state "checkout" as place1 {')
    expect(drawn).toContain('      [*] --> place1_Idle')
    expect(drawn).toContain('      place1_Idle --> place1_Paying: Pay')
    // A row machine with no phases of its own is its place alone.
    expect(drawn).toContain('    state "lines[*]" as place0')
    expect(drawn).toContain('  Empty --> Open: AddLine')
  })

  it('draws a child placed under a field of a parent with no phases of its own', () => {
    const drawn = Machine.diagram(AppMachine)
    expect(drawn).toContain('  state "checkout" as place0 {')
    expect(drawn).toContain('    place0_Idle --> place0_Paying: Pay')
  })

  it("tables each child's phases under its place, by the parent's message names", () => {
    const table = Machine.phaseTable(AppMachine)
    expect(table.rows).toEqual([])
    const [child] = table.children
    expect(child?.at).toEqual(['checkout'])
    expect(
      child?.answer.rows.map(row => [
        row.phase.name,
        row.moves.map(move => [move.message, move.to.map(to => to.name)]),
      ]),
    ).toEqual([
      ['Idle', [['Pay', ['Paying']]]],
      ['Paying', [['Paid', ['Done']]]],
      ['Done', []],
    ])
    expect(table.format()).toContain('checkout\n\n| phase | Pay | Paid |')
  })

  it("names a child's messages as the parent renamed them", () => {
    const Composed = Machine.compose({
      state: App,
      transitions: {},
      children: { checkout: Machine.lift(Path.from(App).checkout, CheckoutMachine) },
    })
    const [child] = Machine.phaseTable(Composed).children
    expect(child?.answer.rows[0]?.moves.map(move => move.message)).toEqual(['checkoutPay'])
    expect(Machine.diagram(Composed)).toContain('place0_Idle --> place0_Paying: checkoutPay')
  })

  it("tables the parent's own states, its children's moves where each may be taken", () => {
    const table = Machine.phaseTable(Cart)
    const open = table.rows.find(row => row.phase.name === 'Open')!
    expect(open.moves.map(move => move.message)).toContain('Pay')
    const empty = table.rows.find(row => row.phase.name === 'Empty')!
    expect(empty.refused).toContain('Pay')
    const checkout = table.children.find(child => child.at[0] === 'checkout')!
    expect(checkout.state).toEqual(Option.some('Open'))
    expect(checkout.answer.rows.map(row => row.phase.name)).toEqual([
      'Idle',
      'Paying',
      'Paid',
      'Declined',
    ])
  })

  it("walks each child's states from its own start", () => {
    const found = Machine.reachability(Cart)
    expect(found.unreachable).toEqual([])
    const checkout = found.children.find(child => child.at[0] === 'checkout')!
    expect(checkout.answer.start.map(ref => ref.name)).toEqual(['Idle'])
    expect(checkout.answer.deadEnds.map(ref => ref.name)).toEqual(['Paid', 'Declined'])
  })
})
