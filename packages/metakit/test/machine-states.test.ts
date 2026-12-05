/**
 * A machine that declares its states (`Machine.make({ states })`), as the
 * MetaKit UI design writes its checkout and cart: the state Schema is the
 * tagged union of the states, each state is reached by value, a request in
 * flight is a state's field, and a child placed in a state exists only while
 * the parent is in it.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Transition } from '../src/index.js'
import * as Keyed from '../src/keyed.js'
import * as Machine from '../src/machine.js'
import { Cart, Checkout, Lines } from './support/statesCart.js'

const { step } = Transition

describe('a machine that declares its states', () => {
  it('derives its state Schema and starts in the state its start names', () => {
    expect(Checkout.start).toEqual(Option.some({ _tag: 'Idle' }))
    expect(Schema.is(Checkout.stateSchema)({ _tag: 'Paying', orderId: 'o' })).toBe(true)
    expect(Schema.is(Checkout.stateSchema)({ _tag: 'Paying' })).toBe(false)
    expect(Checkout.states.Paying.name).toBe('Paying')
    expect(Checkout.states.Paying({ orderId: 'o-1' })).toEqual({ _tag: 'Paying', orderId: 'o-1' })
  })

  it('moves between its states, and refuses an answer for a request it no longer waits on', () => {
    const paying = Result.getOrThrow(
      step(Checkout.transitions.Pay, { _tag: 'Idle' }, { orderId: 'o-2' }),
    )
    expect(paying.state).toEqual({ _tag: 'Paying', orderId: 'o-2' })
    const late = step(Checkout.transitions.Settled, paying.state, {
      orderId: 'o-1',
      receipt: 'r-1',
    })
    expect(Result.isFailure(late)).toBe(true)
    const paid = step(Checkout.transitions.Settled, paying.state, {
      orderId: 'o-2',
      receipt: 'r-2',
    })
    expect(Result.getOrThrow(paid).state).toEqual({ _tag: 'Paid', receipt: 'r-2' })
  })

  it('draws its diagram from the edges its transitions record', () => {
    const drawn = Machine.diagram(Checkout)
    expect(drawn).toContain('[*] --> Idle')
    expect(drawn).toContain('Idle --> Paying: Pay')
    expect(drawn).toMatch(/Paying --> Paid: Settled when/)
  })

  it('enters a state holding children at their starts, and changes its own fields in place', () => {
    const open = Result.getOrThrow(
      step(Cart.transitions.AddLine, { _tag: 'Empty' }, { category: 'tea' }),
    )
    expect(open.state._tag).toBe('Open')
    if (open.state._tag !== 'Open') return
    expect(open.state.checkout).toEqual({ _tag: 'Idle' })
    // The list entered empty is held by its key, as a start's would be.
    expect(Keyed.isKeyed(open.state.lines)).toBe(true)
    expect(Keyed.toArray(open.state.lines)).toEqual([])
    const renamed = Result.getOrThrow(
      step(Cart.transitions.Rename, open.state, { category: 'cups' }),
    )
    expect(renamed.state).toEqual({ ...open.state, category: 'cups' })
  })

  it("runs a child's transitions at its place, and refuses them while the parent is in another state", () => {
    const open = {
      _tag: 'Open' as const,
      lines: Keyed.make(Lines, [{ id: 'a', name: 'Tea', price: 4, qty: 1, stock: 3 }]),
      checkout: { _tag: 'Idle' as const },
      category: 'tea',
    }
    const paying = Result.getOrThrow(step(Cart.transitions.Pay, open, { orderId: 'o-1' }))
    expect(paying.state).toEqual({ ...open, checkout: { _tag: 'Paying', orderId: 'o-1' } })
    const added = Result.getOrThrow(step(Cart.transitions.Add, open, { id: 'a' }))
    expect(added.state._tag === 'Open' && Keyed.toArray(added.state.lines)[0]!.qty).toBe(2)
    expect(
      Result.isFailure(step(Cart.transitions.Pay, { _tag: 'Empty' }, { orderId: 'o-1' })),
    ).toBe(true)
    expect(Result.isFailure(step(Cart.transitions.Add, { _tag: 'Empty' }, { id: 'a' }))).toBe(true)
  })

  it('changes only the fields a transition that stays in its state gives', () => {
    const Light = Machine.make({
      states: Machine.states({ On: { level: Schema.Int, label: Schema.String } }),
      transitions: ({ state, on }) => ({
        Dim: on(Schema.Struct({ level: Schema.Int }))
          .from(state.On)
          .to(state.On, ({ input }) => ({ level: input.level })),
      }),
    })
    const dimmed = step(Light.transitions.Dim, Light.states.On({ level: 5, label: 'desk' }), {
      level: 2,
    })
    expect(Result.getOrThrow(dimmed).state).toEqual({ _tag: 'On', level: 2, label: 'desk' })
  })

  it('names the state a child lives in when its transition is refused elsewhere', () => {
    const named = [['(state._tag == "Open")', Option.some(false)]]
    const pay = Transition.explain(Cart.transitions.Pay, {
      state: { _tag: 'Empty' },
      input: { orderId: 'o-1' },
    })
    expect(pay.parts.map(part => [Expr.show(part.term), part.value])).toEqual(named)
    const add = Transition.explain(Cart.transitions.Add, {
      state: { _tag: 'Empty' },
      input: { id: 'a' },
    })
    expect(add.parts.map(part => [Expr.show(part.term), part.value])).toEqual(named)
  })

  it('refuses two transitions that share a tag, naming both', () => {
    expect(() =>
      Machine.make({
        states: Machine.states({ On: { checkout: Checkout } }),
        transitions: ({ state, from }) => ({ Pay: from(state.On).to(state.On) }),
      }),
    ).toThrow(/the transitions and the child "checkout" of state On both name a transition "Pay"/)
  })

  it('refuses where it is made a transition that gives a member its state does not hold, or a child', () => {
    const states = Machine.states({ Empty: {}, Open: { checkout: Checkout, note: Schema.String } })
    expect(() =>
      Machine.make({
        states,
        transitions: ({ state, from }) => ({
          // @ts-expect-error a field Open does not hold
          Typo: from(state.Open).to(state.Open, () => ({ note: 'n', nte: 'typo' })),
        }),
      }),
    ).toThrow(/the transition into Open gives "nte", which is not a field of state Open/)
    expect(() =>
      Machine.make({
        states,
        transitions: ({ state, from }) => ({
          // @ts-expect-error a field Open does not hold
          Typo: from(state.Empty).to(state.Open, () => ({ note: 'n', nte: 'typo' })),
        }),
      }),
    ).toThrow(/the transition into Open gives "nte", which is not a field of state Open/)
    expect(() =>
      Machine.make({
        states,
        transitions: ({ state, from }) => ({
          Given: from(state.Empty).to(state.Open, () => ({
            note: 'n',
            // @ts-expect-error a child starts at its own start
            checkout: Checkout.states.Paying({ orderId: 'given' }),
          })),
        }),
      }),
    ).toThrow(/gives its child "checkout", which only the child's own transitions write/)
  })
})
