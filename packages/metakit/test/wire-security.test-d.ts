/**
 * Type tests for H3 wire security: `Machine.messages` / `Machine.answers`
 * inference with zero annotations, `supplied` refused on the wire and required
 * separately on `Machine.dispatch` / `Machine.update`, and `Transition.refusal`.
 */
import { Schema } from 'effect'
import { Arr, Eq, Num, Ord, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { expectTypeOf } from 'vitest'

// --- P5a: Machine.messages vs Machine.answers inference ----------------------------------

const Checkout = Machine.make({
  states: Machine.states({
    Idle: {},
    Paying: { orderId: Schema.String },
    Paid: { receipt: Schema.String },
    Declined: { reason: Schema.String },
  }),
  start: ({ state }) => state.Idle(),
  transitions: ({ state, on }) => ({
    Pay: on(Schema.Struct({ orderId: Schema.String }))
      .from(state.Idle)
      .to(state.Paying, ({ input }) => input),
    Settled: on(Schema.Struct({ orderId: Schema.String, receipt: Schema.String }))
      .from(state.Paying)
      .when(({ state: s, input }) => Eq.is(s.orderId, input.orderId))
      .to(state.Paid, ({ input }) => ({ receipt: input.receipt })),
    Refused: on(Schema.Struct({ orderId: Schema.String, reason: Schema.String }))
      .from(state.Paying)
      .when(({ state: s, input }) => Eq.is(s.orderId, input.orderId))
      .to(state.Declined, ({ input }) => ({ reason: input.reason })),
  }),
  answers: ({ state, transitions }) => [
    state.Paying.answers(transitions.Settled, transitions.Refused),
  ],
})

const checkoutClient = Machine.messages(Checkout)
const checkoutAnswers = Machine.answers(Checkout)

expectTypeOf<keyof typeof checkoutClient.cases>().toEqualTypeOf<'Pay'>()
expectTypeOf<keyof typeof checkoutAnswers.cases>().toEqualTypeOf<'Settled' | 'Refused'>()
expectTypeOf(Schema.decodeUnknownSync(checkoutClient)).returns.toEqualTypeOf<{
  readonly _tag: 'Pay'
  readonly input: { readonly orderId: string }
}>()
expectTypeOf(Schema.decodeUnknownSync(checkoutAnswers)).returns.toEqualTypeOf<
  | {
      readonly _tag: 'Settled'
      readonly input: { readonly orderId: string; readonly receipt: string }
    }
  | {
      readonly _tag: 'Refused'
      readonly input: { readonly orderId: string; readonly reason: string }
    }
>()

// @ts-expect-error Settled is an answer arm, excluded from Machine.messages
void checkoutClient.cases.Settled
// @ts-expect-error Pay is a client arm, excluded from Machine.answers
void checkoutAnswers.cases.Pay

// Nested placement in Cart preserves client/answer separation with zero annotations.
const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int })
const Lines = Arr.keyed(Line, each => each.id)
const LineMachine = Machine.make({
  state: Line,
  transitions: {
    Add: Transition.make({
      state: Line,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.qty, Num.add(state.qty, 1))],
    }),
  },
})
const Cart = Machine.make({
  states: Machine.states({
    Empty: {},
    Open: { lines: Machine.each(Lines, LineMachine), checkout: Checkout },
  }),
  start: ({ state }) => state.Empty(),
  transitions: ({ state, from }) => ({
    OpenCart: from(state.Empty).to(state.Open),
  }),
})
const cartClient = Machine.messages(Cart)
const cartAnswers = Machine.answers(Cart)
expectTypeOf<keyof typeof cartClient.cases>().toEqualTypeOf<'OpenCart' | 'Add' | 'Pay'>()
expectTypeOf<keyof typeof cartAnswers.cases>().toEqualTypeOf<'Settled' | 'Refused'>()

// Machine.lift also preserves client/answer separation.
const Outer = Schema.Struct({ checkout: Checkout.stateSchema })
const lifted = Machine.make({
  state: Outer,
  transitions: Machine.lift(Path.from(Outer).checkout, Checkout).transitions,
})
expectTypeOf<
  keyof ReturnType<typeof Machine.messages<typeof Outer.Type, typeof lifted.transitions>>['cases']
>().toEqualTypeOf<'Pay'>()
expectTypeOf<
  keyof ReturnType<typeof Machine.answers<typeof Outer.Type, typeof lifted.transitions>>['cases']
>().toEqualTypeOf<'Settled' | 'Refused'>()

// --- P5b: supplied absent from wire Messages, required separately on dispatch/update -----

const OwnerState = Schema.Struct({ owner: Schema.String, secret: Schema.String })
const SuppliedMachine = Machine.make({
  state: OwnerState,
  transitions: {
    Update: Transition.make({
      state: OwnerState,
      input: Schema.Struct({ secret: Schema.String }),
      supplied: { principal: Schema.String },
      when: ({ state, supplied }) => Eq.is(state.owner, supplied.principal),
      apply: ({ state, input }) => [Transition.set(state.secret, input.secret)],
    }),
    Touch: Transition.make({
      state: OwnerState,
      input: Schema.Struct({}),
      apply: () => [],
    }),
  },
})

const suppliedMessages = Machine.messages(SuppliedMachine)
const decodeSupplied = Schema.decodeUnknownSync(suppliedMessages)
expectTypeOf(decodeSupplied).returns.toEqualTypeOf<
  | { readonly _tag: 'Update'; readonly input: { readonly secret: string } }
  | { readonly _tag: 'Touch'; readonly input: {} }
>()

declare const rawBody: unknown
const decoded = decodeSupplied(rawBody)
const ownerState = { owner: 'alice', secret: 'init' }

Machine.dispatch(SuppliedMachine, ownerState, decoded, { supplied: { principal: 'alice' } })
Machine.dispatchClient(SuppliedMachine, ownerState, decoded, { supplied: { principal: 'alice' } })
Machine.update(SuppliedMachine, ownerState, decoded, { supplied: { principal: 'alice' } })
// A narrowed arm with no supplied values dispatches with 3 args.
Machine.dispatch(SuppliedMachine, ownerState, { _tag: 'Touch', input: {} })
Machine.dispatchClient(SuppliedMachine, ownerState, { _tag: 'Touch', input: {} })

// @ts-expect-error wire message union includes Update which needs supplied; host must pass { supplied }
Machine.dispatch(SuppliedMachine, ownerState, decoded)
// @ts-expect-error dispatchClient also requires host { supplied } when any arm in the union needs it
Machine.dispatchClient(SuppliedMachine, ownerState, decoded)
// @ts-expect-error wire message union includes Update which needs supplied; host must pass { supplied }
Machine.update(SuppliedMachine, ownerState, decoded)
// @ts-expect-error wrong type for host-supplied principal
Machine.dispatch(SuppliedMachine, ownerState, decoded, { supplied: { principal: 123 } })
// @ts-expect-error wrong type for host-supplied principal on dispatchClient
Machine.dispatchClient(SuppliedMachine, ownerState, decoded, { supplied: { principal: 123 } })

const forgedMessage = {
  ...decoded,
  supplied: { principal: 'alice' },
}
// @ts-expect-error message carrying supplied is refused at compile time on dispatch
Machine.dispatch(SuppliedMachine, ownerState, forgedMessage, { supplied: { principal: 'alice' } })
// @ts-expect-error message carrying supplied is refused at compile time on dispatchClient
Machine.dispatchClient(SuppliedMachine, ownerState, forgedMessage, {
  supplied: { principal: 'alice' },
})
// @ts-expect-error message carrying supplied is refused at compile time on update
Machine.update(SuppliedMachine, ownerState, forgedMessage, { supplied: { principal: 'alice' } })

// dispatchClient accepts only client arms and refuses answer arms; dispatch accepts both.
const checkoutPay = Schema.decodeUnknownSync(checkoutClient)(rawBody)
const checkoutAnswer = Schema.decodeUnknownSync(checkoutAnswers)(rawBody)
Machine.dispatchClient(Checkout, Checkout.states.Idle(), checkoutPay)
Machine.dispatch(Checkout, Checkout.states.Idle(), checkoutPay)
Machine.dispatch(Checkout, Checkout.states.Idle(), checkoutAnswer)
// @ts-expect-error answer arms are refused by Machine.dispatchClient
Machine.dispatchClient(Checkout, Checkout.states.Idle(), checkoutAnswer)
Machine.dispatchClient(Checkout, Checkout.states.Idle(), {
  // @ts-expect-error literal answer arm tag is refused by Machine.dispatchClient
  _tag: 'Settled',
  input: { orderId: 'o-1' },
})

// --- P6: Transition.refusal & Transition.label inference ---------------------------------

const StockState = Schema.Struct({ stock: Schema.Int })
const Buy = Transition.make({
  state: StockState,
  input: Schema.Struct({ qty: Schema.Int }),
  when: ({ state, input }) =>
    Transition.label(Ord.lte(input.qty, state.stock), 'Not enough in stock'),
  apply: () => [],
})

const pub = Transition.refusal(Buy, { state: { stock: 2 }, input: { qty: 5 } })
expectTypeOf(pub).toEqualTypeOf<Transition.PublicRefusal>()
