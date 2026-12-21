/** The account machine `graph.test.ts` and `closure-oracle.test.ts` both read. */
import { Schema } from 'effect'
import { Eq, Expr, Num, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'

export const Account = Schema.Struct({
  id: Schema.String,
  balance: Schema.Int,
  reserved: Schema.Int,
  status: Schema.Literals(['open', 'frozen']),
  featureFlag: Schema.Boolean,
  discount: Schema.NullOr(Schema.Int),
})

export const AccountMachine = Machine.make({
  state: Account,
  transitions: {
    Withdraw: Transition.make({
      state: Account,
      input: Schema.Struct({ amount: Schema.Int }),
      when: ({ state, input }) =>
        Expr.all(
          Eq.is(state.status, 'open'),
          Num.gt(input.amount, 0),
          Num.lte(input.amount, Num.sub(state.balance, state.reserved)),
        ),
      apply: ({ state, input }) => [
        Transition.set(state.balance, Num.sub(state.balance, input.amount)),
      ],
    }),
    Freeze: Transition.make({
      state: Account,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(state.status, 'open'),
      apply: ({ state }) => [Transition.set(state.status, 'frozen')],
    }),
    AuditPing: Transition.make({
      state: Account,
      input: Schema.Struct({}),
      apply: () => [],
    }),
  },
})
