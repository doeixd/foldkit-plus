import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import * as Machine from '../src/machine.js'
import * as Arr from '../src/ops/arr.js'
import * as Path from '../src/path.js'
import * as Transition from '../src/transition.js'

const Item = Schema.Struct({ id: Schema.String, qty: Schema.Int })
const Bump = Transition.make({
  state: Item,
  input: Schema.Struct({ by: Schema.Int }),
  apply: () => [],
})
const ItemMachine = Machine.make({ state: Item, transitions: { Bump } })
const Mid = Schema.Struct({ id: Schema.String, items: Arr.keyed(Item, each => each.id) })
const MidMachine = Machine.make({
  state: Mid,
  transitions: Machine.each(Path.from(Mid).items, ItemMachine).transitions,
})
const Root = Schema.Struct({ mids: Arr.keyed(Mid, each => each.id) })
const placed = Machine.each(Path.from(Root).mids, MidMachine).transitions.Bump

// Beside a child input with no field of the key's name, the key is one of its fields.
expectTypeOf<Machine.InputOf<typeof MidMachine.transitions.Bump>>().toEqualTypeOf<{
  readonly by: number
  readonly id: string
}>()

// Two placements keyed by `id`: the outer key beside the inner placement's whole input.
expectTypeOf<Machine.InputOf<typeof placed>>().toEqualTypeOf<{
  readonly id: string
  readonly input: { readonly by: number; readonly id: string }
}>()
declare const root: typeof Root.Type
Transition.step(placed, root, { id: 'o', input: { id: 'p', by: 1 } })
// @ts-expect-error one `id` cannot address both rows: the inner key goes under `input`
Transition.step(placed, root, { id: 'o', by: 1 })

// Alternating keys (id -> code -> id) still nest the inner input when `id` repeats.
const CodeMid = Schema.Struct({
  code: Schema.String,
  items: Arr.keyed(Item, each => each.id),
})
const CodeMidMachine = Machine.make({
  state: CodeMid,
  transitions: Machine.each(Path.from(CodeMid).items, ItemMachine).transitions,
})
const AltTop = Schema.Struct({ id: Schema.String, mids: Arr.keyed(CodeMid, each => each.code) })
const AltTopMachine = Machine.make({
  state: AltTop,
  transitions: Machine.each(Path.from(AltTop).mids, CodeMidMachine).transitions,
})
const AltRoot = Schema.Struct({ tops: Arr.keyed(AltTop, each => each.id) })
const altPlaced = Machine.each(Path.from(AltRoot).tops, AltTopMachine).transitions.Bump
expectTypeOf<Machine.InputOf<typeof altPlaced>>().toEqualTypeOf<{
  readonly id: string
  readonly input: { readonly by: number; readonly id: string; readonly code: string }
}>()

// A child's own input field sharing the key name nests under `input` keeping its own type.
const Collide = Transition.make({
  state: Item,
  input: Schema.Struct({ id: Schema.Int }),
  apply: () => [],
})
const CollidePlaced = Machine.each(
  Path.from(Mid).items,
  Machine.make({ state: Item, transitions: { Collide } }),
).transitions.Collide
expectTypeOf<Machine.InputOf<typeof CollidePlaced>>().toEqualTypeOf<{
  readonly id: string
  readonly input: { readonly id: number }
}>()
