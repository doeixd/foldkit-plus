// Area 4: Compile.transition, Compile.machine, Compile.Held<State>, keyed('id', rows).
import { Schema } from 'effect'
import { Arr, Num, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import { keyed, type KeyedTable } from '@doeixd/metakit/lowered'
import * as Machine from '@doeixd/metakit/machine'
import { expectTypeOf } from 'vitest'
import { CartMachine, idle } from './head/test/support/messagesCart.js'
import { Cart as StatesCart } from './head/test/support/statesCart.js'

// --- A page holding the cart: built with keyed('id', rows), stepped, read. ---
const step = Compile.machine(CartMachine)
type CartState = typeof idle
type HeldCart = Compile.Held<
  Machine.ArmOf<typeof CartMachine.transitions> extends Transition.Transition<
    infer S,
    never,
    never,
    never
  >
    ? S
    : never
>
const page = {
  lines: keyed('id', [
    { id: 'a', qty: 1, stock: 3 },
    { id: 'b', qty: 2, stock: 2 },
  ]),
  checkout: { step: { _tag: 'Idle' as const } },
}
const out = step(page, { _tag: 'Add', input: { id: 'a' } })
if (out.ok) {
  expectTypeOf(out.state.lines).toEqualTypeOf<
    KeyedTable<{ readonly id: string; readonly qty: number; readonly stock: number }, 'id'>
  >()
  // the page reads a row by key, with no cast
  // @ts-expect-error a page's table has no read by key (Keyed has `get`, through Effect's Option)
  out.state.lines.get('a')
  const row = Keyed.fromTable(out.state.lines).get(1234) // the key is typed `unknown`: a number for a string key compiles
  expectTypeOf(row).not.toBeAny()
  // and steps again with the state it was given back
  step(out.state, { _tag: 'Remove', input: { id: 'b' } })
}
// The interpreter's own state (Keyed lists) is a page's state too.
step(idle, { _tag: 'Add', input: { id: 'a' } })

// A literal union field in a row: keyed('id', rows) infers it without `as const`?
const Task = Schema.Struct({ id: Schema.String, status: Schema.Literals(['open', 'done']) })
const Tasks = Arr.keyed(Task, each => each.id)
const Board = Schema.Struct({ tasks: Tasks })
const Close = Transition.make({
  state: Board,
  input: Schema.Struct({ id: Schema.String }),
  apply: ({ state, input }) => [
    Transition.patch(state.tasks, input.id, row => ({ status: 'done' as const })),
  ],
})
const close = Compile.transition(Close)
close({ tasks: keyed('id', [{ id: 't', status: 'open' }]) }, { id: 't' })
const tasksRows = [{ id: 't', status: 'open' }]
// @ts-expect-error a hoisted row array widens `status` to string (a page needs `as const` or an annotation)
close({ tasks: keyed('id', tasksRows) }, { id: 't' })

// keyed's key must be a field of the row
// @ts-expect-error no field `sku`
keyed('sku', [{ id: 'a' }])
// keyed over a non-scalar key: the types allow it, the runtime refuses
keyed('meta', [{ meta: { x: 1 } }])

// --- Compile.machine over a machine that declares states ------------------
const statesStep = Compile.machine(StatesCart)
const empty = StatesCart.states.Empty()
const opened = statesStep(empty, { _tag: 'AddLine', input: { category: 'tea' } })
if (opened.ok && opened.state._tag === 'Open') {
  expectTypeOf(opened.state.lines).toMatchTypeOf<KeyedTable<{ readonly id: string }, 'id'>>()
}

// Held over a state with a nested keyed list inside a row: the inner list stays Keyed.
const Inner = Arr.keyed(Schema.Struct({ k: Schema.String }), each => each.k)
const Outer = Schema.Struct({
  rows: Arr.keyed(Schema.Struct({ id: Schema.String, inner: Inner }), each => each.id),
})
type HeldOuter = Compile.Held<typeof Outer.Type>
type InnerHeld =
  HeldOuter['rows'] extends KeyedTable<infer Row, string>
    ? Row extends { readonly inner: infer I }
      ? I
      : never
    : never
expectTypeOf<InnerHeld>().toEqualTypeOf<Keyed.Keyed<{ readonly k: string }, 'k'>>()
void Num
