import { DateTime, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Ord, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Fn from '@doeixd/metakit/fn'
import * as Operation from '@doeixd/metakit/operation'
import * as OperationSql from '@doeixd/metakit/operation/sql'
import * as Sql from '@doeixd/metakit/sql'

describe('W11 Builds 8–13 fixes (DateTimeUtc, PieceArgs, Sql.toUpdate NoInfer)', () => {
  it('Transition.step accepts and rebuilds Schema.DateTimeUtc in state and input', () => {
    const EventState = Schema.Struct({
      id: Text.schema,
      createdAt: Schema.DateTimeUtc,
      updatedAt: Schema.Option(Schema.DateTimeUtc),
      count: Schema.Int,
    })

    const Touch = Transition.make({
      state: EventState,
      input: Schema.Struct({ at: Schema.DateTimeUtc }),
      when: ({ state }) => Ord.gte(state.count, 0),
      apply: ({ state, input }) => [
        Transition.set(state.updatedAt, input.at),
        Transition.set(state.count, Num.add(state.count, 1)),
      ],
    })

    const t0 = DateTime.makeUnsafe('2026-01-01T00:00:00.000Z')
    const t1 = DateTime.makeUnsafe('2026-06-15T12:30:00.000Z')
    const start = { id: 'evt-1', createdAt: t0, updatedAt: Option.none(), count: 0 }

    const stepped = Transition.step(Touch, start, { at: t1 })
    expect(Result.isSuccess(stepped)).toBe(true)
    if (Result.isSuccess(stepped)) {
      const next = stepped.success.state
      expect(next.count).toBe(1)
      expect(DateTime.isDateTime(next.createdAt)).toBe(true)
      expect(next.createdAt.epochMilliseconds).toBe(t0.epochMilliseconds)
      expect(Option.isSome(next.updatedAt)).toBe(true)
      if (Option.isSome(next.updatedAt)) {
        const updated = next.updatedAt.value
        expect(DateTime.isDateTime(updated)).toBe(true)
        if (DateTime.isDateTime(updated)) {
          expect(updated.epochMilliseconds).toBe(t1.epochMilliseconds)
        }
      }
    }
  })

  it('Transition.step still refuses a DateTime.Utc carrying extra own properties or at an undeclared place', () => {
    const EventState = Schema.Struct({
      createdAt: Schema.DateTimeUtc,
      count: Schema.Int,
    })
    const Bump = Transition.make({
      state: EventState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
    })

    const forged = Object.assign(Object.create(Object.getPrototypeOf(DateTime.makeUnsafe(0))), {
      epochMilliseconds: 1000,
      extra: 'bad',
    })
    const res = Transition.step(Bump, { createdAt: forged, count: 0 }, {})
    expect(Result.isFailure(res)).toBe(true)
    if (Result.isFailure(res)) {
      expect(res.failure.why._tag).toBe('Invalid')
    }

    const PlainState = Schema.Struct({ payload: Schema.Unknown, count: Schema.Int })
    const PlainBump = Transition.make({
      state: PlainState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
    })
    const undeclared = Transition.step(PlainBump, { payload: DateTime.makeUnsafe(0), count: 0 }, {})
    expect(Result.isFailure(undeclared)).toBe(true)
    if (Result.isFailure(undeclared)) {
      expect(undeclared.failure.why._tag).toBe('Unreadable')
    }
  })

  it('OperationSql.lowering accepts named positional params for Operation.derived', () => {
    const addWithFeeFn = Fn.params({ base: Schema.Int, fee: Schema.Int })
      .returns(Schema.Int)
      .body(p => Num.add(p.base, p.fee))
    const addWithFee = Operation.derived({
      id: 'dogfood.addWithFee',
      definition: addWithFeeFn,
      args: p => [p.base, p.fee] as const,
    })

    const sqlLowering = OperationSql.lowering(addWithFee, {
      sqlite: (base, fee) => OperationSql.piece`(${base} + ${fee})`,
      postgres: (base, fee) => OperationSql.piece`(${base} + ${fee})`,
    })
    const table = OperationSql.lowerings(sqlLowering)

    const Row = Schema.Struct({ base: Schema.Int, fee: Schema.Int })
    const expr = Expr.in({ row: Row }, ({ row }) => addWithFee(row.base, row.fee))
    const frag = Result.getOrThrow(Sql.toValue(expr, { dialect: 'sqlite', foreign: table }))
    expect(frag.text).toContain('+')
  })

  it('Sql.toUpdate accepts inline literal-union input without widening', () => {
    const Doc = Schema.Struct({
      id: Text.schema,
      status: Schema.Literals(['open', 'decided', 'closed']),
    })
    const SetStatus = Transition.make({
      state: Doc,
      input: Schema.Struct({ status: Schema.Literals(['open', 'decided', 'closed']) }),
      apply: ({ state, input }) => [Transition.set(state.status, input.status)],
    })

    const sqlRes = Result.getOrThrow(
      Sql.toUpdate('docs', SetStatus, { status: 'decided' }, { dialect: 'sqlite' }),
    )
    expect(sqlRes.text).toContain('UPDATE')
    expect(sqlRes.params).toContain('decided')
  })
})
