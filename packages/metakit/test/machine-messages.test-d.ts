import { Schema } from 'effect'
import * as Machine from '@doeixd/metakit/machine'
import { expectTypeOf } from 'vitest'
import { CartMachine, idle } from './support/messagesCart.js'

type Transitions = typeof CartMachine.transitions
const Messages = Machine.messages(CartMachine)

// The decoded value is exactly the Message `dispatch` takes, with no annotation.
const decode = Schema.decodeUnknownSync(Messages)
expectTypeOf(decode).returns.toEqualTypeOf<Machine.MessageOf<Transitions>>()
expectTypeOf<Machine.MessageServicesOf<Transitions>>().toEqualTypeOf<never>()

// The member for a row's transition carries the row's key beside the child's own input.
type AddInput = Extract<Machine.MessageOf<Transitions>, { readonly _tag: 'Add' }>['input']
expectTypeOf<keyof AddInput>().toEqualTypeOf<'id'>()
expectTypeOf<AddInput['id']>().toEqualTypeOf<string>()
// The lifted checkout's arms keep their own inputs.
type PayInput = Extract<Machine.MessageOf<Transitions>, { readonly _tag: 'Pay' }>['input']
expectTypeOf<PayInput>().toEqualTypeOf<{ readonly orderId: string }>()
expectTypeOf<Machine.MessageOf<Transitions>['_tag']>().toEqualTypeOf<
  'Add' | 'Pay' | 'Settled' | 'Remove'
>()

declare const body: unknown
Machine.dispatch(CartMachine, idle, decode(body))
// @ts-expect-error a value of unknown shape is not a Message until it is decoded
Machine.dispatch(CartMachine, idle, body)
