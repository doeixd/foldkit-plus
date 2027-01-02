/**
 * Type tests for `@doeixd/metakit/migration`: zero-cast type inference across
 * `make`, `carry`, `compose`, `chain`, `reversible`, `run`, `rollback`, and
 * typed arm refs in `machine` (`keep`, `upcast`, `retire`).
 */
import { Result, Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import * as Machine from '../src/machine.js'
import * as Migration from '../src/migration.js'
import * as Eq from '../src/ops/eq.js'
import * as Num from '../src/ops/num.js'
import * as Rec from '../src/ops/rec.js'
import * as Transition from '../src/transition.js'

const V1 = Schema.Struct({
  id: Schema.String,
  dollars: Schema.Int,
  note: Schema.optionalKey(Schema.String),
})

const V2 = Schema.Struct({
  id: Schema.String,
  cents: Schema.Int,
  currency: Schema.Literals(['USD', 'EUR']),
  note: Schema.optionalKey(Schema.String),
})

const V3 = Schema.Struct({
  id: Schema.String,
  cents: Schema.Int,
  currency: Schema.Literals(['USD', 'EUR']),
  vip: Schema.Boolean,
})

describe('Migration type inference', () => {
  it('infers From, To, and Supplied without casts or annotations', () => {
    const m1 = Migration.make({
      from: V1,
      to: V2,
      supplied: { defaultCurrency: Schema.Literals(['USD', 'EUR']) },
      transform: ({ from, supplied }) =>
        Migration.carry(from, V2, {
          cents: Num.mul(from.dollars, 100),
          currency: supplied.defaultCurrency,
        }),
      ensures: ({ from, to }) => Eq.is(to.cents, Num.mul(from.dollars, 100)),
    })

    const r1 = Migration.run(m1, { id: 'a1', dollars: 5 }, { defaultCurrency: 'USD' })
    expectTypeOf(r1).toEqualTypeOf<Result.Result<typeof V2.Type, Migration.MigrationRefused>>()

    const m2 = Migration.make({
      from: V2,
      to: V3,
      transform: ({ from }) => Migration.carry(from, V3, { vip: false }),
    })

    const composed = Migration.compose(m1, m2)
    const rComposed = Migration.run(composed, { id: 'a1', dollars: 5 }, { defaultCurrency: 'EUR' })
    expectTypeOf(rComposed).toEqualTypeOf<
      Result.Result<typeof V3.Type, Migration.MigrationRefused>
    >()

    const chained = Migration.chain(m1, m2)
    const rChained = Migration.runChain(
      chained,
      { id: 'a1', dollars: 5 },
      { defaultCurrency: 'USD' },
    )
    expectTypeOf(rChained).toEqualTypeOf<
      Result.Result<typeof V3.Type, Migration.MigrationRefused>
    >()

    const mNoSup = Migration.make({
      from: V2,
      to: V1,
      transform: ({ from }) =>
        Migration.carry(from, V1, {
          dollars: Num.div(from.cents, 100, { rounding: 'toward-zero' }),
        }),
    })
    const rev = Migration.reversible({ up: m1, down: mNoSup })
    const rUp = Migration.runReversible(rev, { id: 'a1', dollars: 5 }, { defaultCurrency: 'USD' })
    expectTypeOf(rUp).toEqualTypeOf<Result.Result<typeof V2.Type, Migration.MigrationRefused>>()
    const rDown = Migration.rollback(rev, { id: 'a1', cents: 500, currency: 'USD' })
    expectTypeOf(rDown).toEqualTypeOf<Result.Result<typeof V1.Type, Migration.MigrationRefused>>()
  })

  it('rejects missing required fields in carry and missing supplied args in run', () => {
    Migration.make({
      from: V1,
      to: V2,
      // @ts-expect-error missing required `cents` and `currency` overrides
      transform: ({ from }) => Migration.carry(from, V2, {}),
    })

    const withSup = Migration.make({
      from: V1,
      to: V2,
      supplied: { defaultCurrency: Schema.Literals(['USD', 'EUR']) },
      transform: ({ from, supplied }) =>
        Migration.carry(from, V2, {
          cents: Num.mul(from.dollars, 100),
          currency: supplied.defaultCurrency,
        }),
    })

    // @ts-expect-error missing required `supplied` argument
    Migration.run(withSup, { id: 'a1', dollars: 5 })
  })

  it('types Migration.machine arm refs and enforces exhaustiveness and keep compatibility', () => {
    const S1 = Schema.Struct({ n: Schema.Int })
    const S2 = Schema.Struct({ total: Schema.Int })
    const stateMig = Migration.make({
      from: S1,
      to: S2,
      transform: ({ from }) => Rec.make(S2, { total: from.n }),
    })

    const M1 = Machine.make({
      state: S1,
      transitions: {
        Inc: Transition.make({
          state: S1,
          input: Schema.Struct({ by: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.n, Num.add(state.n, input.by))],
        }),
        Reset: Transition.make({
          state: S1,
          input: Schema.Struct({}),
          apply: ({ state }) => [Transition.set(state.n, 0)],
        }),
      },
    })

    const M2 = Machine.make({
      state: S2,
      transitions: {
        Add: Transition.make({
          state: S2,
          input: Schema.Struct({ by: Schema.Int }),
          apply: ({ state, input }) => [
            Transition.set(state.total, Num.add(state.total, input.by)),
          ],
        }),
        Set: Transition.make({
          state: S2,
          input: Schema.Struct({ value: Schema.String }),
          apply: () => [],
        }),
      },
    })

    const mm = Migration.machine({
      from: M1,
      to: M2,
      state: stateMig,
      commands: ({ from, to }) => [
        Migration.keep(from.Inc, to.Add),
        Migration.retire(from.Reset, 'removed'),
      ],
    })
    expectTypeOf(mm.from).toEqualTypeOf<typeof M1>()
    expectTypeOf(mm.to).toEqualTypeOf<typeof M2>()

    // @ts-expect-error missing disposition for `Reset` arm
    Migration.machine({
      from: M1,
      to: M2,
      state: stateMig,
      commands: ({ from, to }) => [Migration.keep(from.Inc, to.Add)],
    })

    // @ts-expect-error incompatible input shapes for `keep` (`{ by: number }` vs `{ value: string }`)
    Migration.keep(M1.transitions.Inc, M2.transitions.Set)
  })
})
