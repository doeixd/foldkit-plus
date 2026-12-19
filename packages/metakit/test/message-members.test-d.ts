import { Schema } from 'effect'
import * as Machine from '@doeixd/metakit/machine'
import { expectTypeOf } from 'vitest'
import { CartMachine } from './support/messagesCart.js'
import { Reserve } from './support/stockRecords.js'

type Transitions = typeof CartMachine.transitions
const messages = Machine.messages(CartMachine)

// One arm's Schema types exactly that arm's member, with no annotation.
expectTypeOf(Schema.decodeUnknownSync(messages.cases.Add)).returns.toEqualTypeOf<
  Extract<Machine.MessageOf<Transitions>, { readonly _tag: 'Add' }>
>()
expectTypeOf(messages.cases.Pay.Type).toEqualTypeOf<{
  readonly _tag: 'Pay'
  readonly input: { readonly orderId: string }
}>()
expectTypeOf<keyof typeof messages.cases>().toEqualTypeOf<'Add' | 'Pay' | 'Settled' | 'Remove'>()
// @ts-expect-error a name no arm has
messages.cases.Missing

// The union stays the Messages `dispatch` takes.
expectTypeOf(messages.Type).toEqualTypeOf<Machine.MessageOf<Transitions>>()

// A record's Schema types the record a step emits.
const records = Machine.records(Reserve)
type Emitted = Machine.EmitOf<{ readonly Reserve: typeof Reserve }>
expectTypeOf(records.Type).toEqualTypeOf<Emitted>()
expectTypeOf(records.cases.Reserved.Type).toEqualTypeOf<
  Extract<Emitted, { readonly _tag: 'Reserved' }>
>()
expectTypeOf(records.cases.Reserved.Type.left).toEqualTypeOf<number>()
expectTypeOf(records.cases.LowStock.Type._tag).toEqualTypeOf<'LowStock'>()
expectTypeOf(records.Type._tag).toEqualTypeOf<'Reserved' | 'LowStock'>()
// @ts-expect-error a tag the transition does not emit
records.cases.Missing
