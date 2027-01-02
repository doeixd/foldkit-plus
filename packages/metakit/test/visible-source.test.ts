import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Change from '@doeixd/metakit/change'
import * as Visible from '@doeixd/metakit/journal/visible'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { outcomeOf, referenceOutcome, refused } from './support/holdLaw.js'

const Lines = Arr.keyed(Schema.Struct({ id: Schema.Int, qty: Schema.Int }), line => line.id)
const State = Schema.Struct({ lines: Lines })
const machine = Machine.make({
  state: State,
  transitions: {
    Patch: Transition.make({
      state: State,
      input: Schema.Struct({ id: Schema.Int, qty: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
      ],
    }),
  },
})
const rows = [
  { id: 7, qty: 2 },
  { id: 3, qty: 5 },
]
const lines = Keyed.make(Lines, rows)
const partial = Keyed.partial(Lines, rows)
const total = Arr.sum(Path.from(State).lines, line => line.qty)
const options = { derived: { total: { expr: total } } }

it('refuses a partial source, then updates a complete replacement by row', () => {
  const plans = Effect.runSync(
    Change.plans({ transitions: [machine.transitions.Patch], values: { total } }),
  )
  expect(plans.rows[0]!.plans.total.plan).toMatchObject({
    _tag: 'Update',
    change: { _tag: 'Rows', list: ['lines'] },
  })
  const base = { lines: partial }
  const first = Visible.make(machine, base, options)
  expect(referenceOutcome(total, base)).toEqual(refused('unsupported'))
  expect(outcomeOf(first.derived.total)).toEqual(refused('unsupported'))
  const whole = Visible.rebase(first, { lines }, 1)
  expect(whole.derived.total).toBe(7)
  const next = Result.getOrThrow(
    Visible.enqueue(whole, {
      id: 'patch',
      command: { _tag: 'Sent', arm: 'Patch', input: { id: 3, qty: 11 }, supplied: {} },
    }),
  )
  expect(next.derived.total).toBe(13)
  expect(outcomeOf(next.derived.total)).toEqual(referenceOutcome(total, next.state))
})

it('distinguishes a missing parent from an empty keyed source across rebases', () => {
  const state = Schema.Struct({ box: Schema.Option(State) })
  const idle = Machine.make({
    state,
    transitions: { Idle: Transition.make({ state, input: Schema.Struct({}), apply: () => [] }) },
  })
  const expr = Arr.count(Path.from(state).box.lines)
  const first = Visible.make(idle, { box: Option.some({ lines }) }, { derived: { size: { expr } } })
  expect(first.derived.size).toBe(2)
  const absent = Visible.rebase(first, { box: Option.none() }, 1)
  expect(absent.derived.size).toBeNull()
  const empty = Visible.rebase(absent, { box: Option.some({ lines: Keyed.empty(Lines) }) }, 2)
  expect(empty.derived.size).toBe(0)
})

it('never runs a getter to initialize a kept source', () => {
  let calls = 0
  const base = {
    get lines() {
      calls++
      return lines
    },
  }
  const model = Visible.make(machine, base, options)
  expect(calls).toBe(0)
  expect(outcomeOf(model.derived.total)).toEqual(refused('unsupported'))
})

it('shares the first source read with fresh evaluation when a partial table prevents keeping', () => {
  let reads = 0
  const base = new Proxy(
    { lines },
    {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'lines' && ++reads === 1)
          return { configurable: true, enumerable: true, value: partial }
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    },
  )
  const model = Visible.make(machine, base, options)
  expect(outcomeOf(model.derived.total)).toEqual(refused('unsupported'))
  expect(reads).toBe(1)
})
