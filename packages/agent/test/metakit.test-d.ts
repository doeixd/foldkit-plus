/**
 * Compile-time expectations for `foldkit-agent/metakit`: tools are keyed and
 * named by the machine, take the agent's Model and Principal, and a variant
 * whose Message does not fit the transition's input does not compile.
 */
import { Context, Effect, Schema, SchemaGetter } from 'effect'
import { Arr, Path, Transition } from '@doeixd/metakit'
import type { Money } from '@doeixd/metakit/domain'
import * as Machine from '@doeixd/metakit/machine'
import { expectTypeOf, test } from 'vitest'
import { Agent } from '../src/index.js'
import { machineTools } from '../src/metakit.js'
import { Account, AccountMachine, type Caller, Message, type Model } from './bankApp.js'

const BankAgent = Agent.forModel<Model, Caller>()
const Tools = machineTools({
  agent: BankAgent,
  machine: AccountMachine,
  state: model => model.account,
})

test('tools are keyed by the machine', () => {
  expectTypeOf(Tools).toHaveProperty('Withdraw')
  // @ts-expect-error the machine has no `Withdrw` transition.
  void Tools.Withdrw
})

test('state must give the machine its state', () => {
  // @ts-expect-error the Model is not an account.
  machineTools({ agent: BankAgent, machine: AccountMachine, state: model => model })
})

test('names default to the transition key and follow an override', () => {
  const messages = BankAgent.expose(Message, {
    Withdraw: Tools.Withdraw('Withdraw'),
    Freeze: Tools.Freeze({ name: 'lock', description: 'Freeze' }),
  })
  const definition = BankAgent.make({ messages })
  type Names = keyof NonNullable<(typeof definition.messages)['~capabilities']>['byName']
  expectTypeOf<Names>().toEqualTypeOf<'withdraw' | 'lock'>()
})

test("dispatching takes the transition's input", () => {
  const messages = BankAgent.expose(Message, { Withdraw: Tools.Withdraw('Withdraw') })
  type Capabilities = NonNullable<(typeof messages)['~capabilities']>
  expectTypeOf<Capabilities['byTag']['Withdraw']['input']>().toEqualTypeOf<{
    readonly amount: Money.MoneyValue<'USD', 2>
    readonly memo?: string | undefined
  }>()
})

test('authorize sees the agent principal', () => {
  Tools.Withdraw({
    description: 'Pay',
    toMessage: ({ amount }) => ({ amount, source: 'Agent' as const }),
    authorize: ({ principal }) => {
      expectTypeOf(principal).toEqualTypeOf<Caller>()
      return principal.canPay
    },
  })
})

test('a transition whose input Schema needs a service makes no tool', () => {
  class Rates extends Context.Service<Rates, { readonly cents: (text: string) => number }>()(
    'test/Rates',
  ) {}
  const Priced = Schema.String.pipe(
    Schema.decodeTo(Schema.Number, {
      decode: SchemaGetter.transformEffect((text: string) =>
        Effect.gen(function* () {
          const rates = yield* Rates
          return rates.cents(text)
        }),
      ),
      encode: SchemaGetter.transform((cents: number) => String(cents)),
    }),
  )
  const Pricing = Machine.make({
    state: Account,
    transitions: {
      Price: Transition.make({
        state: Account,
        input: Schema.Struct({ price: Priced }),
        apply: ({ state }) => [Transition.set(state.status, 'open')],
      }),
    },
  })
  // @ts-expect-error `Price`'s input needs `Rates` to decode, and `expose` provides none.
  machineTools({ agent: BankAgent, machine: Pricing, state: model => model.account })
})

test('a Message that does not fit the input does not compile', () => {
  BankAgent.expose(Message, {
    // @ts-expect-error `Paid` needs a `source` the input does not have.
    Paid: Tools.Withdraw('Pay'),
  })
  BankAgent.expose(Message, {
    // @ts-expect-error `toMessage` must make a `Paid` payload.
    Paid: Tools.Withdraw({ description: 'Pay', toMessage: ({ amount }) => ({ amount }) }),
  })
})

test('a machine built with Machine.each makes tools', () => {
  const Item = Schema.Struct({ id: Schema.String, title: Schema.String })
  const Cart = Schema.Struct({ items: Arr.keyed(Item, each => each.id) })
  const ItemMachine = Machine.make({
    state: Item,
    transitions: {
      Rename: Transition.make({
        state: Item,
        input: Schema.Struct({ title: Schema.String }),
        apply: ({ state, input }) => [Transition.set(state.title, input.title)],
      }),
    },
  })
  const CartMachine = Machine.compose({
    state: Cart,
    transitions: {},
    children: { '': Machine.each(Path.from(Cart).items, ItemMachine) },
  })
  const CartTools = machineTools({
    agent: Agent.forModel<typeof Cart.Type, Caller>(),
    machine: CartMachine,
    state: model => model,
  })
  expectTypeOf(CartTools).toHaveProperty('Rename')
})
