import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Key from '@doeixd/metakit/key'
import { specializingFront } from '../src/passes/specialize.js'

const Item = Schema.Struct({
  id: Schema.Int,
  group: Schema.Int,
  text: Schema.String,
  count: Schema.Int,
})
const Items = Arr.keyed(
  Item,
  Key.by(x => [x.group, x.id]),
)
const base = {
  state: Schema.Struct({ items: Items }),
  input: Schema.Struct({ key: Schema.Tuple([Schema.Int, Schema.Int]), row: Item }),
}
const first = { id: 1, group: 4, text: '\ud801', count: 1 }
const last = { id: 2, group: 4, text: '\ud802', count: 2 }
const items = [first, last]
const state = { items: Keyed.make(Items, items) }

const input = { key: [4, 2] as const, row: { id: 2, group: 4, text: '\ud803', count: 7 } }
const edits = [
  {
    name: 'move',
    step: Transition.make({
      ...base,
      apply: ({ state, input }) => [Transition.move(state.items, input.key, 0)],
    }),
    expected: [last, first],
  },
  {
    name: 'setAt',
    step: Transition.make({
      ...base,
      apply: ({ state, input }) => [Transition.setAt(state.items, 1, input.row)],
    }),
    expected: [first, { ...input.row, text: '\ufffd' }],
  },
  {
    name: 'patch count',
    step: Transition.make({
      ...base,
      apply: ({ state, input }) => [
        Transition.patch(state.items, input.key, () => ({ count: input.row.count })),
      ],
    }),
    expected: [first, { ...last, count: 7 }],
  },
  {
    name: 'patch text',
    step: Transition.make({
      ...base,
      apply: ({ state, input }) => [
        Transition.patch(state.items, input.key, () => ({ text: input.row.text })),
      ],
    }),
    expected: [first, { ...last, text: '\ufffd' }],
  },
]
for (const { name, step, expected } of edits) {
  for (const [mode, front] of [
    ['plain', undefined],
    ['input', specializingFront({ partial: { input } })],
    ['all', specializingFront({ partial: { state, input } })],
  ] as const) {
    it(name + ' source ' + mode, () => {
      const edit = front ? Compile.Front.transition(front, step) : step
      const after = Result.getOrThrow(Transition.step(edit, state, input))
      expect(Keyed.toArray(after.state.items)).toStrictEqual(expected)
    })
    it(name + ' compiled ' + mode, () => {
      const after = Compile.transition(step, front ? { front } : {})(state, input)
      if (!after.ok) throw after.why
      expect(Keyed.toArray(after.state.items)).toStrictEqual(expected)
    })
  }
}
