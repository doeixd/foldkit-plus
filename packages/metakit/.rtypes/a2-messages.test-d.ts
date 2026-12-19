// Area 2: Machine.messages, .cases, .members, Machine.records.
import { Schema } from 'effect'
import * as Machine from '@doeixd/metakit/machine'
import { expectTypeOf } from 'vitest'
import { Cart } from './head/test/support/statesCart.js'
import { CartMachine, idle } from './head/test/support/messagesCart.js'
import { Reserve, StockMachine } from './head/test/support/stockRecords.js'

type T = typeof CartMachine.transitions
const messages = Machine.messages(CartMachine)

// A handler written against one case takes the case's decoded value with no narrowing.
const onPay = (message: typeof messages.cases.Pay.Type) => {
  expectTypeOf(message.input.orderId).toEqualTypeOf<string>()
  // and hands it to dispatch, whose parameter is the union, with no cast
  return Machine.dispatch(CartMachine, idle, message)
}
onPay(Schema.decodeUnknownSync(messages.cases.Pay)({}))
// @ts-expect-error a case's handler refuses another case's value
onPay(Schema.decodeUnknownSync(messages.cases.Add)({}))

// `members`: each element is typed as the codec of the whole union, not of its own arm.
type Member = (typeof messages.members)[number]
expectTypeOf<Member['Type']>().toEqualTypeOf<Machine.MessageOf<T>>()

// Over a machine that declares states: cases and services.
const cartMessages = Machine.messages(Cart)
type CT = typeof Cart.transitions
expectTypeOf<Machine.MessageServicesOf<CT>>().toEqualTypeOf<never>()
expectTypeOf(cartMessages.cases.Pay.Type).toEqualTypeOf<{
  readonly _tag: 'Pay'
  readonly input: { readonly orderId: string }
}>()
const decodeAdd = Schema.decodeUnknownSync(cartMessages.cases.Add)
expectTypeOf(decodeAdd).returns.toMatchTypeOf<{
  readonly _tag: 'Add'
  readonly input: { readonly id: string }
}>()

// Records: a step's emitted record and the record Schema agree, case by case.
const records = Machine.records(Reserve)
const onReserved = (record: typeof records.cases.Reserved.Type) => record.left
const r = Machine.dispatch(
  StockMachine,
  { sku: 's', onHand: 9, reserved: 0 },
  { _tag: 'Reserve', input: { qty: 1 } },
)
if (r._tag === 'Success') {
  for (const each of r.success.emitted) {
    if (each._tag === 'Reserved') onReserved(each)
  }
}
// records over an arm of a machine (an Arms copy) types as over the transition
const armRecords = Machine.records(StockMachine.transitions.Reserve)
expectTypeOf(armRecords.Type).toEqualTypeOf(records.Type)
// records over a lifted arm of a states machine: no emits, so no cases
const noRecords = Machine.records(Cart.transitions.Pay)
expectTypeOf(noRecords.Type).toEqualTypeOf<never>()
