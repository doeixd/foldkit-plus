/**
 * `Conformance.checkMachineMigration`'s report is typed by the migration it
 * checks, with no annotation or cast.
 */
import { Option, Result, Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Num, Rec, Transition } from '@doeixd/metakit'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Machine from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'

const Old = Schema.Struct({ count: Schema.Int })
const New = Schema.Struct({ total: Schema.Int })
const Delta = Schema.Struct({ delta: Schema.Int })
const Inc = Transition.make({
  state: Old,
  input: Delta,
  apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.delta))],
})
const Add = Transition.make({
  state: New,
  input: Delta,
  apply: ({ state, input }) => [Transition.set(state.total, Num.add(state.total, input.delta))],
})
const M1 = Machine.make({ state: Old, transitions: { Inc } })
const M2 = Machine.make({ state: New, transitions: { Add } })
const migration = Migration.machine({
  from: M1,
  to: M2,
  state: Migration.make({
    from: Old,
    to: New,
    supplied: { offset: Schema.Int },
    transform: ({ from }) => Rec.make(New, { total: from.count }),
  }),
  commands: ({ from, to }) => [Migration.keep(from.Inc, to.Add, { commutes: true })],
})

const report = Conformance.checkMachineMigration(migration)
const [arm] = report.arms
expectTypeOf(arm!.arm).toEqualTypeOf(M1.transitions.Inc)
const found = Option.getOrThrow(arm!.counterexample)
expectTypeOf(found.state).toEqualTypeOf<{ readonly count: number }>()
expectTypeOf(found.migrationSupplied).toEqualTypeOf<{ readonly offset: number }>()
expectTypeOf(Result.getOrThrow(found.stepThenMigrate).state).toEqualTypeOf<{
  readonly total: number
}>()

// @ts-expect-error: a machine is not a migration of one
Conformance.checkMachineMigration(M1)
// @ts-expect-error: the old state has no `total`
found.state.total
