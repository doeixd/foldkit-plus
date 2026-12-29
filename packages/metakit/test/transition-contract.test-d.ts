import { Schema } from 'effect'
import { Eq, Expr, Num, Ord, Transition } from '@doeixd/metakit'
import type { NoSupplied, TransitionDef } from '@doeixd/metakit'
import * as History from '@doeixd/metakit/history'
import type { MachineStateOf } from '@doeixd/metakit/migration'
import * as Machine from '@doeixd/metakit/machine'
import { expectTypeOf } from 'vitest'

const Account = Schema.Struct({
  balance: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
const Amount = Schema.Struct({
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
})
const Withdrawn = Schema.TaggedStruct('Withdrawn', {
  amount: Schema.Int.check(Schema.isGreaterThan(0)),
})

const DepositContract = Transition.contract({ state: Account, input: Amount }).ensures(
  ({ state, input, next }) => Eq.is(next.balance, Num.add(state.balance, input.amount)),
)

const WithdrawContract = Transition.contract({
  state: Account,
  input: Amount,
  supplied: { now: Schema.Int },
})
  .requires(({ state, input }) => Ord.lte(input.amount, state.balance))
  .emits(Withdrawn)
  .ensures(({ state, input, next }) => Eq.is(next.balance, Num.sub(state.balance, input.amount)))

const NoEmitContract = Transition.contract({ state: Account, input: Amount }).emits()

// Positive inference: .implement produces an ordinary Transition with inferred types
const Deposit = DepositContract.implement({
  apply: ({ state, input }) => [Transition.add(state.balance, input.amount)],
})
expectTypeOf(Deposit).toExtend<
  TransitionDef<{ readonly balance: number }, { readonly amount: number }, never, NoSupplied>
>()

const Withdraw = WithdrawContract.implement({
  apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
  emits: ({ input }) => [Transition.emit('Withdrawn', { amount: input.amount })],
})
expectTypeOf(Withdraw).toExtend<
  TransitionDef<
    { readonly balance: number },
    { readonly amount: number },
    { readonly _tag: 'Withdrawn'; readonly amount: number },
    { readonly now: number }
  >
>()

// Unconstrained contract can emit freely and infers emit union from entries
const FreeEmit = DepositContract.implement({
  apply: ({ state, input }) => [Transition.add(state.balance, input.amount)],
  emits: ({ input }) => [Transition.emit('Deposited', { amount: input.amount })],
})
expectTypeOf(FreeEmit).toExtend<
  TransitionDef<
    { readonly balance: number },
    { readonly amount: number },
    { readonly _tag: 'Deposited'; readonly amount: number },
    NoSupplied
  >
>()

// A literal can itself have a field called node. Only the term carries an expression.
const literal = Transition.emit('Recorded', { row: { node: 1 } })
const term = Expr.lit({ node: 1 })
const computed = Transition.emit('Recorded', { row: term })
type Inputs<A> = A extends Transition.Emitted<never, unknown, infer F> ? F : never
expectTypeOf<Inputs<typeof literal>>().toEqualTypeOf<{ readonly row: { readonly node: 1 } }>()
expectTypeOf<Inputs<typeof computed>>().toEqualTypeOf<{ readonly row: typeof term }>()
expectTypeOf<Transition.EmitOfEntries<[typeof computed]>>().toEqualTypeOf<
  Transition.EmitOfEntries<[typeof literal]>
>()
const Recorded = DepositContract.implement({ apply: () => [], emits: () => [computed] })
expectTypeOf(Recorded).toExtend<
  TransitionDef<
    { readonly balance: number },
    { readonly amount: number },
    { readonly _tag: 'Recorded'; readonly row: { readonly node: 1 } },
    NoSupplied
  >
>()

const Refunded = Schema.TaggedStruct('Refunded', { reason: Schema.optionalKey(Schema.String) })
const Events = Transition.contract({ state: Account, input: Amount }).emits(Withdrawn, Refunded)
Events.implement({
  apply: () => [],
  emits: ({ input }) => [
    Transition.emit('Withdrawn', { amount: input.amount }),
    Transition.emit('Refunded', {}),
  ],
})
const wrongTagFields = Transition.emit('Refunded', { reason: 'duplicate', amount: 2 })
Events.implement({
  apply: () => [],
  // @ts-expect-error amount belongs to Withdrawn, even when both tags are emitted
  emits: ({ input }) => [Transition.emit('Withdrawn', { amount: input.amount }), wrongTagFields],
})

const Metrics = Schema.StructWithRest(Schema.TaggedStruct('Metrics', {}), [
  Schema.Record(Schema.TemplateLiteral(['m_', Schema.String]), Schema.Int),
])
Transition.contract({ state: Account, input: Amount })
  .emits(Metrics)
  .implement({
    apply: () => [],
    emits: () => [Transition.emit('Metrics', { m_total: 1 })],
  })

Transition.contract({ state: Account, input: Amount })
  .emits(Schema.TaggedStruct('Position', { '1': Schema.Int }))
  .implement({ apply: () => [], emits: () => [Transition.emit('Position', { 1: 2 })] })

// Negative: body-less TransitionContract cannot be stepped, run, judged, or put in Machine.make
// @ts-expect-error Transition.step rejects a body-less TransitionContract
Transition.step(DepositContract, { balance: 10 }, { amount: 5 })
// @ts-expect-error Transition.run rejects a body-less TransitionContract
Transition.run(DepositContract, { balance: 10 }, { amount: 5 })
// @ts-expect-error Transition.can rejects a body-less TransitionContract
Transition.can(DepositContract, { state: { balance: 10 }, input: { amount: 5 } })
// @ts-expect-error Machine.make rejects a body-less TransitionContract arm
Machine.make({ state: Account, transitions: { Deposit: DepositContract } })

// Negative: declared .emits(...) rejects undeclared tag and wrong payload type
WithdrawContract.implement({
  apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
  // @ts-expect-error undeclared emit tag
  emits: ({ input }) => [Transition.emit('Other', { amount: input.amount })],
})
WithdrawContract.implement({
  apply: ({ state, input }) => [Transition.add(state.balance, Num.neg(input.amount))],
  // @ts-expect-error wrong emit field type
  emits: () => [Transition.emit('Withdrawn', { amount: 'ten' })],
})
NoEmitContract.implement({
  apply: ({ state, input }) => [Transition.add(state.balance, input.amount)],
  // @ts-expect-error explicit .emits() forbids emitting any record
  emits: ({ input }) => [Transition.emit('Withdrawn', { amount: input.amount })],
})

// Positive & Negative: History authoring against MachineSignature vs History.verify
const AccountSpec = {
  stateSchema: Account,
  transitions: { Deposit: DepositContract, Withdraw: WithdrawContract },
} as const

expectTypeOf<MachineStateOf<typeof AccountSpec>>().toEqualTypeOf<typeof Account.Type>()
expectTypeOf<MachineStateOf<typeof AccountSpec>>().toEqualTypeOf<
  History.StateOf<typeof AccountSpec>
>()
expectTypeOf<MachineStateOf<{ stateSchema: typeof Account }>>().toBeNever()

const scenario = History.author(AccountSpec, { balance: 100 })
  .send(AccountSpec.transitions.Deposit, { amount: 20 }, History.Expect.admitted())
  .send(
    AccountSpec.transitions.Withdraw,
    { amount: 10 },
    History.Expect.admitted({ emitted: [{ _tag: 'Withdrawn', amount: 10 }] }),
    { supplied: { now: 1 } },
  )
  .done()

const AccountMachine = Machine.make({
  state: Account,
  transitions: { Deposit, Withdraw },
})

// Zero-cast History.verify accepts contract-authored scenario for implemented machine
History.verify(AccountMachine, scenario, History.runner, {
  budget: { steps: 10, evaluations: 100 },
})

// @ts-expect-error History.verify rejects a body-less MachineSignature
History.verify(AccountSpec, scenario, History.runner, {
  budget: { steps: 10, evaluations: 100 },
})
