/**
 * W12 item 67 phase 0, Visible's derived values: the reproductions of the
 * issues where a derived value disagrees with fresh evaluation of its
 * expression over the visible state (phase 6). One that still disagrees is held
 * by `stillDisagrees` or `stillBroken`; one that is repaired asserts the law.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Num, Path, Sets, Transition } from '@doeixd/metakit'
import * as Change from '@doeixd/metakit/change'
import * as Visible from '@doeixd/metakit/journal/visible'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { referenceOutcome, stillBroken, stillDisagrees, value } from './support/holdLaw.js'

/** A machine over `state` with one arm that writes nothing. */
const closing = <S extends Schema.Top>(state: S) =>
  Machine.make({
    state,
    transitions: {
      Close: Transition.make({ state, input: Schema.Struct({}), apply: () => [] }),
    },
  })

/** The derived count of `xs` against its fresh count. */
const counted = <S extends Schema.Top>(
  S: S,
  base: S['Type'],
  expr: Expr.Expr<S['Type'], number | null>,
  next: S['Type'],
) => {
  const model = Visible.make(closing(S), base, { derived: { size: { expr } } })
  expect(value(model.derived.size)).toEqual(referenceOutcome(expr, base))
  const rebased = Visible.rebase(model, next, 1)
  expect(value(rebased.derived.size)).toEqual(referenceOutcome(expr, next))
}

describe("W12 item 67: Visible's derived values are fresh evaluation maintained", () => {
  it('#807: the count of a list under an Option, a set or a null is the fresh count', () => {
    const InOption = Schema.Struct({ xs: Schema.Option(Schema.Array(Schema.Int)) })
    counted(InOption, { xs: Option.some([2, 3]) }, Arr.count(Path.from(InOption).xs), {
      xs: Option.none(),
    })
    const InSet = Schema.Struct({ xs: Sets.of(Schema.Int) })
    counted(InSet, { xs: new Set([2, 3]) }, Arr.count(Path.from(InSet).xs), { xs: new Set([4]) })
    const InNull = Schema.Struct({ xs: Schema.NullOr(Schema.Array(Schema.Int)) })
    counted(InNull, { xs: null }, Arr.count(Path.from(InNull).xs), { xs: [] })
  })

  it('#808: an overflowing derived value is a refusal its type says, not a number', () => {
    const S = Schema.Struct({ open: Schema.Boolean })
    const expr = Num.add(Number.MAX_SAFE_INTEGER, 1)
    const base = { open: true }
    expect(referenceOutcome(expr, base)).toEqual({ kind: 'refused', reason: 'unsafe-integer' })
    const total: number = Visible.make(closing(S), base, { derived: { total: { expr } } }).derived
      .total
    stillBroken(808, 'a derived value typed a number holds a number', typeof total === 'number')
  })

  it('#809: a derived Arr.keep of a keyed list is the list of rows evaluation gives', () => {
    const Row = Schema.Struct({ id: Schema.Int, n: Schema.Int })
    const S = Schema.Struct({ xs: Arr.keyed(Row, r => r.id), open: Schema.Boolean })
    const base = {
      xs: Keyed.make(S.fields.xs, [
        { id: 1, n: 1 },
        { id: 2, n: 2 },
        { id: 3, n: 3 },
      ]),
      open: true,
    }
    const expr = Arr.keep(Path.from(S).xs, () => true)
    const kept = Visible.make(closing(S), base, { derived: { kept: { expr } } }).derived.kept
    expect(kept).toEqual(Expr.evaluate(expr, base))
    expect(Keyed.isKeyed(kept)).toBe(false)
  })

  it("#810: a pending command's input is captured when it is enqueued", () => {
    const S = Schema.Struct({ n: Schema.Int })
    const machine = Machine.make({
      state: S,
      transitions: {
        Set: Transition.make({
          state: S,
          input: Schema.Struct({ n: Schema.Int }),
          apply: ({ state, input }) => [Transition.set(state.n, input.n)],
        }),
      },
    })
    const base = { n: 1 }
    const input = { n: 2 }
    const v = Result.getOrThrow(
      Visible.enqueue(Visible.make(machine, base), {
        id: '1',
        command: { _tag: 'Sent', arm: 'Set', input, supplied: {} },
      }),
    )
    expect(v.state.n).toBe(2)
    input.n = 7
    expect(Visible.rebase(v, base, 1).state.n).toBe(2)
  })

  it('#811: a supplied plan made for another expression is not reused for this one', () => {
    const S = Schema.Struct({ n: Schema.Int, m: Schema.Int })
    const p = Path.from(S)
    const Set = Transition.make({
      state: S,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, 2)],
    })
    const machine = Machine.make({ state: S, transitions: { Set } })
    const plans = Effect.runSync(
      Change.plans({ transitions: [machine.transitions.Set], values: { total: p.m } }),
    )
    const base = { n: 1, m: 1 }
    const v = Result.getOrThrow(
      Visible.enqueue(Visible.make(machine, base, { plans, derived: { total: { expr: p.n } } }), {
        id: '1',
        command: { _tag: 'Sent', arm: 'Set', input: {}, supplied: {} },
      }),
    )
    expect(v.state.n).toBe(2)
    stillDisagrees(811, referenceOutcome(p.n, v.state), value(v.derived.total))
  })
})
