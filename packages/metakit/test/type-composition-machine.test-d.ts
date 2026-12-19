/**
 * The type composition table for `Machine` and the arms it takes (W12 item 69
 * phase 1, design §3; rows D8 and D12). The marker `OPEN(<shape key>)` above a
 * positive row says the answer is decided but not built; when the fix lands
 * the directive is unused and the row fails until the marker is removed.
 */
import { Schema } from 'effect'
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Key from '@doeixd/metakit/key'
import * as Machine from '@doeixd/metakit/machine'
import { made, row } from './support/typeRows.js'

// D8: a list keyed by a composite key, placed by its Path, lifts each child step with the key's fields.
const Line = Schema.Struct({ tenant: Schema.String, sku: Schema.String, qty: Schema.Int })
const Cart = Schema.Struct({
  lines: Arr.keyed(
    Line,
    Key.by(each => [each.tenant, each.sku]),
  ),
})
const Bump = Transition.make({
  state: Line,
  input: Schema.Struct({ by: Schema.Int }),
  apply: ({ state, input }) => [Transition.set(state.qty, input.by)],
})
const LineMachine = Machine.make({ state: Line, transitions: { Bump } })

row(Machine.each, () => {
  // @ts-expect-error OPEN(compositeKeyEach): the Path form refuses a composite key, and the Schema form is refused at definition time
  Machine.each(Path.from(Cart).lines, LineMachine)
})

// D12 (type rows): an arm over a wider state is admitted under a machine over a narrower one; an
// arm over a narrower state is refused under a wider one. The runtime row (the step is refused by
// the machine's Schema, #873) is a Vitest row beside this table.
const Narrow = Schema.Struct({ id: Schema.String, a: Schema.Literal(1) })
const Wide = Schema.Struct({ id: Schema.String, a: Schema.Int })
const overWide = Transition.make({
  state: Wide,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.a, 5)],
})
const overNarrow = Transition.make({
  state: Narrow,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.a, 1)],
})

made(Transition.make, () => {
  Transition.make({
    state: Wide,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.a, 5)],
  })
})

row(Machine.make, () => {
  Machine.make({ state: Narrow, start: { id: 'x', a: 1 }, transitions: { overWide } })
  Machine.make({
    state: Wide,
    start: { id: 'x', a: 1 },
    // @ts-expect-error an arm over a state narrower than the machine's is refused
    transitions: { overNarrow },
  })
})
