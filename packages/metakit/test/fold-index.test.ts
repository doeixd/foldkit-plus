import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Kept from '@doeixd/metakit/kept'
import * as Lowered from '@doeixd/metakit/lowered'

const Row = Schema.Struct({ id: Schema.Int })
const State = Schema.Struct({ items: Arr.keyed(Row, row => row.id) })
const items = Path.from(State).items
const a = { id: 10 }
const b = { id: 20 }

it('pins a field only when it is the source of the stored key', () => {
  const count = Compile.expr(Arr.count(items, row => Eq.is(row.id, 10)))
  const explicit = Kept.tableFromEntries('id', [
    [1, a],
    [2, b],
  ])
  const derived = Lowered.keyed('id', [a, b])
  for (const table of [derived, explicit])
    expect(count({ items: table })).toEqual({ ok: true, value: 1 })
})

it('indexes array input when writing a field-keyed state', () => {
  const set = Transition.make({
    state: State,
    input: Schema.Struct({ items: Schema.Array(Row) }),
    apply: ({ state, input }) => [Transition.set(state.items, input.items)],
  })
  const answer = Compile.transition(set)({ items: Lowered.keyed('id', [a]) }, { items: [b] })
  if (!answer.ok) throw new Error(JSON.stringify(answer.why))
  expect(Lowered.rowOf(answer.state.items, 20)).toEqual(b)
})
