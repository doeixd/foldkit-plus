import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Expr, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import * as Machine from '@doeixd/metakit/machine'
import { specializingFront } from '../src/passes/specialize.js'

const Item = Schema.Struct({ id: Schema.Int, text: Schema.String })
const Items = Arr.keyed(Item, item => item.id)
const Row = Schema.Struct({
  name: Schema.String,
  items: Schema.Array(Item),
  other: Schema.Array(Item),
})
const Rows = Arr.keyed(Row, row => row.name)
const State = Schema.Struct({ rows: Rows })
const Input = Schema.Struct({ skip: Schema.Boolean, item: Item })
const stored = { id: 1, text: '\ud801' }
const other = { id: 3, text: '\ud803' }
const fresh = { id: 2, text: '\ud802' }
const read = { id: 2, text: '\ufffd' }
const untouched = { ...stored, extra: 1 }
const row = { name: 'r', items: [untouched], other: [other] }
const state = { rows: Keyed.make(Rows, [row]) }
const page = { rows: Lowered.keyed('name', [row]) }

const change = Transition.make({
  state: Row,
  input: Input,
  apply: ({ state, input }) => [
    Transition.set(
      state.items,
      Expr.when(input.skip, {
        then: state.items,
        else: Transition.append(state.items, input.item).value,
      }),
    ),
  ],
})
const copy = Transition.make({
  state: Row,
  input: Input,
  apply: ({ state, input }) => [
    Transition.set(state.items, Transition.append(state.other, input.item).value),
  ],
})
const child = Machine.make({ state: Row, transitions: { change, copy } })
const parent = Machine.make({
  state: State,
  transitions: Machine.each(Path.from(State).rows, child).transitions,
})

it.each([
  ['change', true, [untouched]],
  ['change', false, [untouched, read]],
  ['copy', false, [{ id: 3, text: '\ufffd' }, read]],
] as const)(
  'Machine.each keeps only the rows the child leaves in place (%s, skip=%s)',
  (tag, skip, expected) => {
    const input = { name: 'r', skip, item: fresh }
    const arm = parent.transitions[tag]
    const direct = Result.getOrThrow(
      Transition.step(child.transitions[tag], row, { skip, item: fresh }),
    )
    expect(direct.state.items).toStrictEqual(expected)
    for (const front of [undefined, specializingFront({ partial: { input } })]) {
      const step = front === undefined ? arm : Compile.Front.transition(front, arm)
      const placed = Result.getOrThrow(Transition.step(step, state, input))
      expect(Keyed.toArray(placed.state.rows)[0]!.items).toStrictEqual(expected)
      const compiled = Compile.machine(parent, front === undefined ? {} : { front })(page, {
        _tag: tag,
        input,
      })
      if (!compiled.ok) throw compiled.why
      expect(Lowered.rows('children', compiled.state.rows)).toStrictEqual([
        { ...row, items: expected },
      ])
    }
  },
)

const Held = Schema.Struct({ name: Schema.String, items: Items })
const Children = Arr.keyed(Held, r => r.name)
const Root = Schema.Struct({ children: Children })
const append = Transition.make({
  state: Held,
  input: Item,
  apply: ({ state, input }) => [Transition.insert(state.items, input)],
})
const inner = Machine.make({ state: Held, transitions: { append } })
const placed = Machine.each(Path.from(Root).children, inner).transitions.append
const initial = {
  children: Keyed.make(Children, [{ name: 'r', items: Keyed.make(Items, [stored]) }]),
}
const message = { name: 'r', ...fresh }
const applied = (step: typeof placed) => {
  const result = Result.getOrThrow(Transition.step(step, initial, message))
  return Keyed.toArray(Keyed.toArray(result.state.children)[0]!.items)
}

it('keeps the existing row of a nested keyed list when inserting', () => {
  expect(applied(placed)).toStrictEqual([stored, read])
})
it('specializes the same inputs in a packed write and its patch', () => {
  const Boxed = Schema.Struct({
    name: Schema.String,
    items: Schema.Array(Item),
    meta: Schema.NullOr(Schema.Struct({ count: Schema.Int })),
  })
  const indexed = Arr.keyed(Boxed, row => row.name)
  const root = Schema.Struct({ rows: indexed })
  const update = Transition.make({
    state: Boxed,
    input: Input,
    apply: ({ state, input }) => [
      Transition.set(
        state.items,
        Expr.when(input.skip, {
          then: state.items,
          else: Transition.append(state.items, input.item).value,
        }),
      ),
      Transition.set(state.meta.count, 1),
    ],
  })
  const inner = Machine.make({ state: Boxed, transitions: { update } })
  const step = Machine.each(Path.from(root).rows, inner).transitions.update
  const input = { name: 'r', skip: true, item: fresh }
  const rewritten = Compile.Front.transition(specializingFront({ partial: { input } }), step)
  const patch = Path.nodeOf(rewritten.writes[0]!.value)
  if (patch._tag !== 'Rows') throw new Error('expected row patch')
  const pack = Option.getOrThrow(patch.value)
  if (pack._tag !== 'Call') throw new Error('expected packed checks')
  const assigned = patch.set.find(([field]) => field === 'items')![1]
  for (const edit of [assigned, pack.args[1]!]) {
    expect(edit._tag).toBe('If')
    if (edit._tag === 'If') expect(edit.cond).toMatchObject({ _tag: 'Lit', value: true })
  }
  const before = { name: 'r', items: [stored], meta: { count: 0 } }
  const result = Result.getOrThrow(
    Transition.step(rewritten, { rows: Keyed.make(indexed, [before]) }, input),
  )
  expect(Keyed.toArray(result.state.rows)).toStrictEqual([{ ...before, meta: { count: 1 } }])
})

it.each([{ state: initial, input: message }, { state: initial }])(
  'Machine.each checks a held child before specializing its guard (%o)',
  partial => {
    const front = specializingFront({ partial })
    const step = Compile.Front.transition(front, placed)
    expect(applied(step)).toStrictEqual([stored, read])
  },
)
