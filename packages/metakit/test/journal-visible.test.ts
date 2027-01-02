import { Option, Redacted, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Arr from '../src/ops/arr.js'
import * as Num from '../src/ops/num.js'
import * as Path from '../src/path.js'
import * as Kept from '../src/kept.js'
import * as Machine from '../src/machine.js'
import * as Transition from '../src/transition.js'
import * as Visible from '../src/journalVisible.js'
import { keyedFromRows } from '../src/keyedList.js'
import * as Node from '../src/node.js'
import { asInternal } from '../src/machineTypes.js'

const keyed = <R extends { readonly id: string }>(rows: ReadonlyArray<R>) => {
  const k = keyedFromRows({ keyField: 'id', whole: true }, rows)
  if (Node.isRefusal(k)) throw new Error('unexpected keyed refusal')
  return k
}

const SENTINEL = 'SENTINEL_VISIBLE_SECRET_77'

const LineSchema = Schema.Struct({
  id: Schema.String,
  price: Schema.Int,
  qty: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})
type Line = typeof LineSchema.Type

const OrderState = Schema.Struct({
  lines: Arr.keyed(LineSchema, r => r.id),
  open: Schema.Boolean,
  secret: Schema.Option(Schema.Redacted(Schema.String)),
})
type OrderState = typeof OrderState.Type

const LineMachine = Machine.make({
  state: LineSchema,
  transitions: {
    SetQty: Transition.make({
      state: LineSchema,
      input: Schema.Struct({ qty: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
      apply: ({ state, input }) => [Transition.set(state.qty, input.qty)],
    }),
  },
})

const $order = Path.from(OrderState)
const eachLine = Machine.each($order.lines, LineMachine)

const CloseOrder = Transition.make({
  state: OrderState,
  input: Schema.Struct({}),
  when: ({ state }) => state.open,
  apply: ({ state }) => [Transition.set(state.open, false)],
})

const SetSecret = Transition.make({
  state: OrderState,
  input: Schema.Struct({ token: Schema.Option(Schema.Redacted(Schema.String)) }),
  apply: ({ state, input }) => [Transition.set(state.secret, input.token)],
})

const InternalReset = asInternal(
  Transition.make({
    state: OrderState,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.open, true)],
  }),
)

const OrderMachine = Machine.make({
  state: OrderState,
  start: {
    lines: keyed([
      { id: 'r1', price: 10, qty: 2 },
      { id: 'r2', price: 25, qty: 1 },
    ]),
    open: true,
    secret: Option.none(),
  },
  transitions: {
    ...eachLine.transitions,
    Close: CloseOrder,
    SetSecret,
    InternalReset,
  },
})

const ResettableOrderMachine = Machine.make({
  state: OrderState,
  transitions: {
    PatchQty: Transition.make({
      state: OrderState,
      input: Schema.Struct({
        id: Schema.String,
        qty: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      }),
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
      ],
    }),
    ResetAll: Transition.make({
      state: OrderState,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.lines, [{ id: 'r1', price: 50, qty: 2 }] as any)],
    }),
  },
})

const totalExpr = Arr.sum($order.lines, r => Num.mul(r.price, r.qty))

const baseOrder: OrderState = {
  lines: keyed([
    { id: 'r1', price: 10, qty: 2 },
    { id: 'r2', price: 25, qty: 1 },
  ]),
  open: true,
  secret: Option.none(),
}

describe('VisibleModel: make, enqueue, drop, rebase & soundness', () => {
  it('folds pending intents with incremental Kept derived values, handles drop and rebase', () => {
    const v0 = Visible.make(OrderMachine, baseOrder, {
      baseRevision: 1,
      derived: { total: { expr: totalExpr } },
    })
    expect(v0.derived.total).toBe(45)
    expect(v0.pending).toHaveLength(0)

    const r1 = Visible.enqueue(v0, {
      id: 'i1',
      command: { _tag: 'Sent', arm: 'SetQty', input: { id: 'r1', qty: 5 }, supplied: {} },
    })
    expect(Result.isSuccess(r1)).toBe(true)
    const v1 = Result.getOrThrow(r1)
    expect(v1.derived.total).toBe(75)
    expect(v1.pending).toHaveLength(1)

    const dup = Visible.enqueue(v1, {
      id: 'i1',
      command: { _tag: 'Sent', arm: 'SetQty', input: { id: 'r2', qty: 2 }, supplied: {} },
    })
    expect(Result.isFailure(dup)).toBe(true)
    if (Result.isFailure(dup)) expect(dup.failure).toBeInstanceOf(Visible.DuplicateIntentError)
    expect(() =>
      Visible.enqueue(v1, {
        id: '',
        command: { _tag: 'Sent', arm: 'SetQty', input: { id: 'r2', qty: 2 }, supplied: {} },
      }),
    ).toThrow(/non-empty/)

    const v2 = Result.getOrThrow(
      Visible.enqueue(v1, {
        id: 'i2',
        command: { _tag: 'Sent', arm: 'SetQty', input: { id: 'r2', qty: 3 }, supplied: {} },
      }),
    )
    expect(v2.derived.total).toBe(125)

    const vDropped = Visible.drop(v2, 'i1')
    expect(vDropped.pending.map(p => p.id)).toEqual(['i2'])
    expect(vDropped.derived.total).toBe(95)

    const nextBase: OrderState = {
      ...baseOrder,
      lines: keyed([
        { id: 'r1', price: 10, qty: 5 },
        { id: 'r2', price: 25, qty: 1 },
      ]),
    }
    const vRebased = Visible.rebase(v2, nextBase, 2, {
      confirmedIds: new Set(['i1']),
    })
    expect(vRebased.baseRevision).toBe(2)
    expect(vRebased.pending.map(p => p.id)).toEqual(['i2'])
    expect(vRebased.derived.total).toBe(125)
  })

  it('derives from the confirmed state alone, however much of it is new (#929)', () => {
    const row = (id: string, price: number, qty: number) => ({ id, price, qty })
    const v0 = Visible.make(OrderMachine, baseOrder, { derived: { total: { expr: totalExpr } } })
    for (const [lines, total] of [
      [[row('r1', 10, 50), row('r2', 25, 60)], 2000],
      [[row('r2', 25, 60)], 1500],
      [[row('r3', 1, 1), row('r1', 10, 2)], 21],
      [[], 0],
    ] as const) {
      const next = { ...baseOrder, lines: keyed(lines) }
      expect(Visible.rebase(v0, next, 1).derived.total).toBe(total)
    }
  })

  it('drops refused intents with redacted-stopped WhyWire and enforces client mode', () => {
    const v0 = Visible.make(OrderMachine, baseOrder, { mode: 'client' })
    const nonClient = Result.getOrThrow(
      Visible.enqueue(v0, {
        id: 'int-1',
        command: { _tag: 'Sent', arm: 'InternalReset', input: {}, supplied: {} },
      }),
    )
    expect(nonClient.pending).toHaveLength(0)
    expect(nonClient.rejected).toHaveLength(1)
    expect(nonClient.rejected[0]!.why._tag).toBe('UnknownMessage')

    const closed = Result.getOrThrow(
      Visible.enqueue(v0, {
        id: 'c1',
        command: { _tag: 'Sent', arm: 'Close', input: {}, supplied: {} },
      }),
    )
    const refused = Result.getOrThrow(
      Visible.enqueue(closed, {
        id: 'c2',
        command: { _tag: 'Sent', arm: 'Close', input: {}, supplied: {} },
      }),
    )
    expect(refused.pending.map(p => p.id)).toEqual(['c1'])
    expect(refused.rejected).toHaveLength(1)
    expect(refused.rejected[0]!.why._tag).toBe('Guard')
  })

  it('handles Schema.Redacted writes via Unobservable fallback without losing parity', () => {
    const v0 = Visible.make(OrderMachine, baseOrder)
    const v1 = Result.getOrThrow(
      Visible.enqueue(v0, {
        id: 'sec1',
        command: {
          _tag: 'Sent',
          arm: 'SetSecret',
          input: { token: Option.some(Redacted.make(SENTINEL)) },
          supplied: {},
        },
      }),
    )
    expect(v1.pending).toHaveLength(1)
    expect(Option.isSome(v1.state.secret)).toBe(true)
  })

  it('re-initializes Kept PipelineState after Evaluate so subsequent Update(Rows) never goes stale', () => {
    const v0 = Visible.make(ResettableOrderMachine, baseOrder, {
      derived: { total: { expr: totalExpr } },
    })
    const v1 = Result.getOrThrow(
      Visible.enqueue(v0, {
        id: 'reset',
        command: { _tag: 'Sent', arm: 'ResetAll', input: {}, supplied: {} },
      }),
    )
    expect(v1.derived.total).toBe(100)

    const v2 = Result.getOrThrow(
      Visible.enqueue(v1, {
        id: 'bump',
        command: { _tag: 'Sent', arm: 'PatchQty', input: { id: 'r1', qty: 4 }, supplied: {} },
      }),
    )
    expect(v2.derived.total).toBe(200)
  })

  it('keeps the derived count when supplied an incomplete sort as a hint', () => {
    const incompletePipe = Kept.pipe(
      Arr.keyed(LineSchema, r => r.id),
      Kept.sort(LineSchema, [{ by: $ => $.price, direction: 'desc' }], {
        limit: 1,
        complete: false,
      }),
    )
    const countExpr = Arr.count($order.lines)
    const v0 = Visible.make(OrderMachine, baseOrder, {
      derived: { count: { expr: countExpr, kept: incompletePipe as any } },
    })
    expect(v0.derived.count).toBe(2)

    const v1 = Result.getOrThrow(
      Visible.enqueue(v0, {
        id: 'q1',
        command: { _tag: 'Sent', arm: 'SetQty', input: { id: 'r1', qty: 9 }, supplied: {} },
      }),
    )
    expect(v1.derived.count).toBe(2)
  })

  it('maintains derived sum incrementally over a large KeyedTable with untouched rows preserving identity', () => {
    const rows: Array<Line> = []
    let expectedTotal = 0
    for (let i = 0; i < 5_000; i++) {
      const price = (i % 10) + 1
      rows.push({ id: `row-${i}`, price, qty: 1 })
      expectedTotal += price
    }
    const bigBase: OrderState = {
      lines: keyed(rows),
      open: true,
      secret: Option.none(),
    }
    let v = Visible.make(OrderMachine, bigBase, {
      derived: { total: { expr: totalExpr } },
    })
    expect(v.derived.total).toBe(expectedTotal)

    for (let k = 0; k < 10; k++) {
      const price = (k % 10) + 1
      expectedTotal += price * 2
      v = Result.getOrThrow(
        Visible.enqueue(v, {
          id: `bulk-${k}`,
          command: { _tag: 'Sent', arm: 'SetQty', input: { id: `row-${k}`, qty: 3 }, supplied: {} },
        }),
      )
    }
    expect(v.derived.total).toBe(expectedTotal)
    expect(v.pending).toHaveLength(10)
    expect(Option.getOrThrow(v.state.lines.at(4999))).toEqual(
      Option.getOrThrow(bigBase.lines.at(4999)),
    )
  })
})
