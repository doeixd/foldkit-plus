import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Visible from '@doeixd/metakit/journal/visible'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Operation from '@doeixd/metakit/operation'
import { outcomeOf, referenceOutcome } from './support/holdLaw.js'

const Line = Schema.Struct({ id: Schema.Int, qty: Schema.Int })
const Lines = Arr.keyed(Line, row => row.id)
const state = Schema.Struct({ lines: Lines, n: Schema.Int, open: Schema.Boolean })
const machine = Machine.make({
  state,
  transitions: {
    Close: Transition.make({
      state,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.open, false)],
    }),
    Patch: Transition.make({
      state,
      input: Line,
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
      ],
    }),
  },
})
const scale = Operation.define({
  id: 'scale',
  version: 1,
  args: [Schema.Int] as const,
  returns: Schema.Int,
})
const table = (factor: number) =>
  Operation.implementations(
    'memory',
    Operation.implement(scale, n => n * factor),
  )
const twice = { foreign: table(2) }
const triple = { foreign: table(3) }
const path = Path.from(state)
const direct = scale(path.n)
const largest = Arr.max(path.lines, line => scale(line.qty))
const derived = { direct: { expr: direct }, largest: { expr: largest } }
const base = {
  open: true,
  n: 5,
  lines: Keyed.make(Lines, [
    { id: 1, qty: 3 },
    { id: 2, qty: 7 },
  ]),
}
const close = {
  id: 'close',
  command: { _tag: 'Sent', arm: 'Close', input: {}, supplied: {} },
} as const
const patch = {
  id: 'patch',
  command: { _tag: 'Sent', arm: 'Patch', input: { id: 2, qty: 1 }, supplied: {} },
} as const
const make = () => Visible.make(machine, base, { derived, ...twice })

const check = (model: ReturnType<typeof make>, options?: typeof twice) => {
  expect([outcomeOf(model.derived.direct), outcomeOf(model.derived.largest)]).toEqual([
    referenceOutcome(direct, model.state, options),
    referenceOutcome(largest, model.state, options),
  ])
}

describe.each([
  { name: 'changes', options: triple },
  { name: 'is omitted', options: undefined },
])('when the operation table $name', ({ options }) => {
  it('refreshes derived values even when a command writes an unrelated field', () => {
    const initial = make()
    expect(initial.derived).toEqual({ direct: 10, largest: 14 })
    const next = Result.getOrThrow(Visible.enqueue(initial, close, options))
    expect(next.state.open).toBe(false)
    check(next, options)
  })

  it('recomputes the contribution of an untouched row when the largest row shrinks', () => {
    const next = Result.getOrThrow(Visible.enqueue(make(), patch, options))
    expect(next.pending).toHaveLength(1)
    check(next, options)
  })

  it('refreshes the confirmed values when dropping the last pending command', () => {
    const pending = Result.getOrThrow(Visible.enqueue(make(), patch, twice))
    expect(pending.derived.largest).toBe(6)
    const dropped = Visible.drop(pending, patch.id, options)
    expect(dropped.pending).toHaveLength(0)
    check(dropped, options)
  })

  it('refreshes a pending state independently of its base', () => {
    const pending = Result.getOrThrow(Visible.enqueue(make(), patch, twice))
    const next = Result.getOrThrow(Visible.enqueue(pending, close, options))
    expect(next.pending).toHaveLength(2)
    check(next, options)
    check(Visible.drop(next, patch.id, options), options)
  })

  it('uses the new table for both the confirmed state and the replayed row change', () => {
    const pending = Result.getOrThrow(Visible.enqueue(make(), patch, twice))
    const rebased = Visible.rebase(pending, { ...base, n: 8 }, 1, options)
    expect(rebased.pending).toHaveLength(1)
    check(rebased, options)
  })
})
