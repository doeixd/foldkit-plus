/**
 * The third-party fixture of W5 step 4 (#597): an operator declared outside
 * the package, through its public API, used in a child transition's guard and
 * lifted into a parent. Nothing here imports a private module of metakit.
 */
import { Schema } from 'effect'
import { Num, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import { lowering, lowerings, piece } from '@doeixd/metakit/operation/sql'

const Units = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000 }))

/** The vendor's operator: whether `amount` more units fit under a limit. */
export const fits = Operation.define({
  id: 'quota.fits',
  args: [Units, Units, Units],
  returns: Schema.Boolean,
})

export const Meter = Schema.Struct({ used: Units, limit: Units })

/** The child: spend from one meter, if the vendor's operator says it fits. */
export const Spend = Transition.make({
  state: Meter,
  input: Schema.Struct({ amount: Units }),
  when: ({ state, input }) => fits(state.used, input.amount, state.limit),
  apply: ({ state, input }) => [Transition.set(state.used, Num.add(state.used, input.amount))],
})

export const MeterMachine = Machine.make({ state: Meter, transitions: { Spend } })

export const Account = Schema.Struct({ id: Schema.String, api: Meter, storage: Meter })

/** The parent: each meter's `Spend`, lifted to run inside the account (`ApiSpend`, `StorageSpend`). */
export const AccountMachine = Machine.compose({
  state: Account,
  transitions: {},
  children: {
    Api: Machine.lift(Path.from(Account).api, MeterMachine),
    Storage: Machine.lift(Path.from(Account).storage, MeterMachine),
  },
})

export const js = Operation.implementations(
  'js',
  Operation.implement(fits, (used, amount, limit) => used + amount <= limit),
)

export const sql = lowerings(
  lowering(fits, {
    sqlite: (used, amount, limit) => piece`((${used} + ${amount}) <= ${limit})`,
  }),
)

/** The vendor's high-water mark of two readings: declared commutative and associative, so an `Absorb` pair is order-free. */
export const merge = Operation.define({
  id: 'quota.merge',
  args: [Units, Units],
  returns: Units,
  claims: { commutative: true, associative: true, total: true },
})

/** The child that folds a reading into a meter through `merge`. */
export const Absorb = Transition.make({
  state: Meter,
  input: Schema.Struct({ amount: Units }),
  apply: ({ state, input }) => [Transition.combine(state.used, merge, input.amount)],
})

/** The implementation the claims are true of: the larger reading. */
export const honest = Operation.implementations(
  'honest',
  Operation.implement(merge, (a, b) => Math.max(a, b)),
)

/** Signature-compatible and wrong: the running value counts double, so the order matters. */
export const weighted = Operation.implementations(
  'weighted',
  Operation.implement(merge, (a, b) => Math.min(1_000_000, 2 * a + b)),
)
