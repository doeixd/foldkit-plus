/**
 * One writer per part of the model: a transition may write inside a placed
 * child's part only if it is that child's own transition, lifted. A parent's
 * write there is refused where the machine is built, naming the child and
 * the place; replacing a child whole and adding or removing rows stay the
 * parent's.
 */
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Num, Path, Transition } from '../src/index.js'
import * as Machine from '../src/machine.js'

const LineState = Schema.Struct({ id: Schema.String, qty: Schema.Int })
const Lines = Arr.keyed(LineState, each => each.id)
const Line = Machine.make({
  state: LineState,
  transitions: {
    Add: Transition.make({
      state: LineState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))],
    }),
  },
})

// The sketch's probe: a checkout with edges Idle -> Paying -> Done, placed under a parent.
const Checkout = Schema.Struct({ step: Schema.Literals(['Idle', 'Paying', 'Done']) })
const { phase, from } = Machine.phases(Checkout, state => state.step)
const CheckoutMachine = Machine.make({
  state: Checkout,
  start: { step: 'Idle' },
  transitions: { Pay: from(phase.Idle).to(phase.Paying), Paid: from(phase.Paying).to(phase.Done) },
})
const App = Schema.Struct({ checkout: Checkout, visits: Schema.Int })
const app = Path.from(App)
const placed = Machine.lift(app.checkout, CheckoutMachine).transitions

const Cart = Schema.Struct({ lines: Lines })
const cart = Path.from(Cart)
const rows = Machine.each(cart.lines, Line).transitions

describe("a child's transition has one name in the machine that places it", () => {
  const refused = (first: string, second: string, tag: string, at: string) =>
    `Machine.make: "${first}" and "${second}" are both the transition "${tag}" of the child at "${at}"`

  it('is refused beside that child, attached to a machine that holds it, and with no child beside it', () => {
    const child = Machine.lift(app.checkout, CheckoutMachine)
    expect(() =>
      Machine.compose({
        state: App,
        transitions: { Again: placed.Pay },
        children: { Checkout: child },
      }),
    ).toThrow(refused('Again', 'CheckoutPay', 'Pay', 'checkout'))
    expect(() =>
      Machine.attach(
        Machine.make({ state: App, transitions: { Again: placed.Pay } }),
        'Checkout',
        child,
      ),
    ).toThrow('the child "Checkout" places a machine at "checkout"')
    expect(() =>
      Machine.make({ state: App, transitions: { ...placed, Again: Machine.internal(placed.Pay) } }),
    ).toThrow(refused('Pay', 'Again', 'Pay', 'checkout'))
    expect(() =>
      Machine.make({ state: Cart, transitions: { One: rows.Add, Two: rows.Add } }),
    ).toThrow(refused('One', 'Two', 'Add', 'lines'))
  })

  it('is kept under a name of its own, and one child placed twice keeps both', () => {
    const Two = Schema.Struct({ left: Checkout, right: Checkout })
    const two = Path.from(Two)
    const both = Machine.make({
      state: Two,
      transitions: {
        L: Machine.lift(two.left, CheckoutMachine).transitions.Pay,
        R: Machine.lift(two.right, CheckoutMachine).transitions.Pay,
      },
    })
    expect(Object.keys(both.transitions)).toEqual(['L', 'R'])
  })
})

describe('one writer per part of the model', () => {
  it("refuses a parent's write of a placed child's field, naming the child and the place", () => {
    const Skip = Transition.make({
      state: App,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.checkout.step, 'Done')],
    })
    expect(() => Machine.make({ state: App, transitions: { ...placed, Skip } })).toThrow(
      /transition "Skip" writes "checkout\.step", inside the child "checkout", which only that child's own transitions write/,
    )
  })

  it("keeps the parent's own fields and resetting a child to its start the parent's, while refusing arbitrary whole-child overwrites", () => {
    const Visit = Transition.make({
      state: App,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.visits, Num.add(state.visits, 1))],
    })
    const Reset = Transition.make({
      state: App,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.checkout, { step: 'Idle' })],
    })
    expect(() =>
      Machine.make({ state: App, transitions: { ...placed, Visit, Reset } }),
    ).not.toThrow()
    const Bypass = Transition.make({
      state: App,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.checkout, { step: 'Done' })],
    })
    expect(() => Machine.make({ state: App, transitions: { ...placed, Bypass } })).toThrow(
      /transition "Bypass" writes "checkout", inside the child "checkout", which only that child's own transitions write/,
    )
  })

  it("refuses a parent's patch of the rows a row machine owns, and lets it add and remove rows", () => {
    const Clamp = Transition.make({
      state: Cart,
      input: Schema.Struct({ id: Schema.String }),
      apply: ({ state, input }) => [Transition.patch(state.lines, input.id, () => ({ qty: 1 }))],
    })
    expect(() => Machine.make({ state: Cart, transitions: { ...rows, Clamp } })).toThrow(
      /transition "Clamp" writes "lines", inside the child "lines"/,
    )
    const Remove = Transition.make({
      state: Cart,
      input: Schema.Struct({ id: Schema.String }),
      apply: ({ state, input }) => [Transition.remove(state.lines, input.id)],
    })
    const Insert = Transition.make({
      state: Cart,
      input: LineState,
      apply: ({ state, input }) => [Transition.insert(state.lines, input)],
    })
    expect(() =>
      Machine.make({ state: Cart, transitions: { ...rows, Remove, Insert } }),
    ).not.toThrow()
  })

  it('lets a child placed twice write only its own place', () => {
    const Two = Schema.Struct({ left: Checkout, right: Checkout })
    const two = Path.from(Two)
    const left = Machine.lift(two.left, CheckoutMachine).transitions
    const right = Machine.lift(two.right, CheckoutMachine).transitions
    expect(() =>
      Machine.make({
        state: Two,
        transitions: { LeftPay: left.Pay, RightPay: right.Pay, LeftPaid: left.Paid },
      }),
    ).not.toThrow()
  })

  it('refuses one child placed at one part under two names, which are two writers', () => {
    const Two = Schema.Struct({ left: Checkout, right: Checkout })
    const two = Path.from(Two)
    expect(() =>
      Machine.compose({
        state: Two,
        transitions: {},
        children: {
          A: Machine.lift(two.left, CheckoutMachine),
          B: Machine.lift(two.left, CheckoutMachine),
        },
      }),
    ).toThrow('the children "A" and "B" both place one machine at "left"; one part has one writer')
    // The same machine at two parts is two children, each the one writer of its part.
    expect(() =>
      Machine.compose({
        state: Two,
        transitions: {},
        children: {
          A: Machine.lift(two.left, CheckoutMachine),
          B: Machine.lift(two.right, CheckoutMachine),
        },
      }),
    ).not.toThrow()
  })
})
