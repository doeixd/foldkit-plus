import { Option, Result, Schema } from 'effect'
import { Eq, Num, Ord } from '@doeixd/metakit'
import * as Aggregates from '@doeixd/metakit/aggregates'
import * as AggregatesSql from '@doeixd/metakit/aggregates/sql'
import * as Machine from '@doeixd/metakit/machine'
import * as Sql from '@doeixd/metakit/sql'
import * as Transition from '@doeixd/metakit/transition'
import { expectTypeOf } from 'vitest'
import { Checkout } from './support/statesCart.js'

// ---------------------------------------------------------------------------
// 1. Dialect-narrowed SqlParam<D> on Sql.toUpdate and AggregatesSql.toSql
// ---------------------------------------------------------------------------

type NodeSqliteParam = number | string | Uint8Array | null

const Row = Schema.Struct({ id: Schema.String, count: Schema.Int })
const bump = Transition.make({
  state: Row,
  input: Schema.Struct({ delta: Schema.Int }),
  when: ({ state }) => Ord.gte(state.count, 0),
  apply: ({ state, input }) => [Transition.set(state.count, Num.add(state.count, input.delta))],
})

const sqliteUpdate = Sql.toUpdate('rows', bump, { delta: 1 }, { dialect: 'sqlite' })
if (Result.isSuccess(sqliteUpdate)) {
  expectTypeOf(sqliteUpdate.success.params).toEqualTypeOf<ReadonlyArray<string | number>>()
  expectTypeOf(sqliteUpdate.success.params).toExtend<ReadonlyArray<NodeSqliteParam>>()
}

const sqliteUpdateById = Sql.toUpdate(
  'rows',
  bump,
  { delta: 1 },
  { dialect: 'sqlite', whereId: { field: s => s.id, value: 'r1' } },
)
if (Result.isSuccess(sqliteUpdateById)) {
  expectTypeOf(sqliteUpdateById.success.params).toEqualTypeOf<ReadonlyArray<string | number>>()
  expectTypeOf(sqliteUpdateById.success.params).toExtend<ReadonlyArray<NodeSqliteParam>>()
}

const pgUpdate = Sql.toUpdate('rows', bump, { delta: 1 }, { dialect: 'postgres' })
if (Result.isSuccess(pgUpdate)) {
  expectTypeOf(pgUpdate.success.params).toEqualTypeOf<ReadonlyArray<Sql.SqlParam<'postgres'>>>()
}

const defaultUpdate = Sql.toUpdate('rows', bump, { delta: 1 })
if (Result.isSuccess(defaultUpdate)) {
  expectTypeOf(defaultUpdate.success.params).toEqualTypeOf<
    ReadonlyArray<Sql.SqlParam<'postgres'>>
  >()
}

const totalCount = Aggregates.sum(Row, row => row.count)

const sqliteAgg = AggregatesSql.toSql(totalCount, {
  dialect: 'sqlite',
  sqliteSum: { maxRows: 1000, maxAbsContribution: 1000 },
})
if (Result.isSuccess(sqliteAgg)) {
  expectTypeOf(sqliteAgg.success.value.params).toEqualTypeOf<ReadonlyArray<string | number>>()
  expectTypeOf(sqliteAgg.success.value.params).toExtend<ReadonlyArray<NodeSqliteParam>>()
  if (Option.isSome(sqliteAgg.success.refused)) {
    expectTypeOf(sqliteAgg.success.refused.value.params).toEqualTypeOf<
      ReadonlyArray<string | number>
    >()
    expectTypeOf(sqliteAgg.success.refused.value.params).toExtend<ReadonlyArray<NodeSqliteParam>>()
  }
}

const pgAgg = AggregatesSql.toSql(totalCount, { dialect: 'postgres' })
if (Result.isSuccess(pgAgg)) {
  expectTypeOf(pgAgg.success.value.params).toEqualTypeOf<ReadonlyArray<Sql.SqlParam<'postgres'>>>()
  if (Option.isSome(pgAgg.success.refused)) {
    expectTypeOf(pgAgg.success.refused.value.params).toEqualTypeOf<
      ReadonlyArray<Sql.SqlParam<'postgres'>>
    >()
  }
}

const defaultAgg = AggregatesSql.toSql(totalCount)
if (Result.isSuccess(defaultAgg)) {
  expectTypeOf(defaultAgg.success.value.params).toEqualTypeOf<
    ReadonlyArray<Sql.SqlParam<'postgres'>>
  >()
}

// ---------------------------------------------------------------------------
// 2. Machine.states choose refuses extra keys and child keys in `with`
// ---------------------------------------------------------------------------

Machine.make({
  states: Machine.states({
    Empty: {},
    Open: { checkout: Checkout, note: Schema.String, tag: Schema.String },
  }),
  transitions: ({ state, from }) => ({
    // Valid choose: entering and staying with zero annotations.
    ValidEnter: from(state.Empty).choose(() => [
      { when: true, to: state.Open, with: { note: 'a', tag: 'b' } },
      { otherwise: true, to: state.Empty },
    ]),
    ValidStay: from(state.Open).choose(({ state: s }) => [
      { when: Eq.is(s.note, ''), to: state.Open, with: { note: 'updated' } },
      { otherwise: true, to: state.Open },
    ]),

    // (a) Extra misspelled field beside valid fields when entering a state.
    EnterExtra: from(state.Empty).choose(() => [
      {
        when: true,
        to: state.Open,
        with: {
          note: 'a',
          tag: 'b',
          // @ts-expect-error extra misspelled field beside valid fields in choose.with
          nte: 'typo',
        },
      },
    ]),

    // (b) Child key in `with` when entering a state.
    EnterChild: from(state.Empty).choose(() => [
      {
        when: true,
        to: state.Open,
        with: {
          note: 'a',
          tag: 'b',
          // @ts-expect-error child key in choose.with when entering a state
          checkout: Checkout.states.Paying({ orderId: 'o1' }),
        },
      },
    ]),

    // (c) Extra key in `with` when staying in a state.
    StayExtra: from(state.Open).choose(() => [
      {
        when: true,
        to: state.Open,
        with: {
          note: 'x',
          // @ts-expect-error extra misspelled field in choose.with when staying
          nte: 'typo',
        },
      },
    ]),

    // (d) Child key in `with` when staying in a state.
    StayChild: from(state.Open).choose(() => [
      {
        when: true,
        to: state.Open,
        with: {
          note: 'x',
          // @ts-expect-error child key in choose.with when staying
          checkout: Checkout.states.Idle(),
        },
      },
    ]),

    // (e) Extra key and child key in `otherwise` `with`.
    OtherwiseExtra: from(state.Empty).choose(() => [
      { when: false, to: state.Empty },
      {
        otherwise: true,
        to: state.Open,
        with: {
          note: 'a',
          tag: 'b',
          // @ts-expect-error extra key in otherwise.with
          extra: 1,
        },
      },
    ]),
  }),
})
