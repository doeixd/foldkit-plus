import { Schema, Result, Option } from 'effect'
import { it, expect } from 'vitest'
import { Arr, Path, Rec, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import * as Compile from '@doeixd/metakit/compile'
import { specializingFront } from '../src/passes/specialize.js'
const Items = Schema.Array(Schema.String)
const Box = Schema.Struct({ items: Items, spare: Schema.String })
const Mid = Schema.Struct({ box: Box, untouched: Items, kept: Schema.Option(Schema.String) })
const Row = Schema.Struct({ id: Schema.Int, mid: Mid })
const Rows = Arr.keyed(Row, r => r.id)
const Root = Schema.Struct({ rows: Rows })
const base = { state: Row, input: Schema.Struct({ text: Schema.String }) }
const append = Transition.make({
  ...base,
  apply: ({ state, input }) => [Transition.append(state.mid.box.items, input.text)],
})
const copy = Transition.make({
  ...base,
  apply: ({ state }) => [
    Transition.set(
      state.mid.box,
      Rec.make(Box, { items: state.mid.box.items, spare: state.mid.box.spare }),
    ),
  ],
})
const wholeAppend = Transition.make({
  ...base,
  apply: ({ state, input }) => [
    Transition.set(
      state.mid.box,
      Rec.make(Box, {
        items: Transition.append(state.mid.box.items, input.text).value,
        spare: state.mid.box.spare,
      }),
    ),
  ],
})
const other = Transition.make({
  ...base,
  apply: ({ state, input }) => [
    Transition.set(state.mid.box.items, Transition.append(state.mid.untouched, input.text).value),
  ],
})
const multi = Transition.make({
  ...base,
  apply: ({ state, input }) => [
    Transition.append(state.mid.box.items, input.text),
    Transition.set(state.mid.box.spare, input.text),
  ],
})
const patch = Transition.make({
  ...base,
  apply: ({ state, input }) => [Transition.set(state.mid.box.spare, input.text)],
})
const complete = Transition.make({
  ...base,
  apply: ({ state }) => [Transition.set(state.mid, state.mid)],
})
const row = {
  id: 4,
  mid: {
    box: { items: ['\ud801'], spare: '\ud802' },
    untouched: ['\ud803'],
    kept: Option.some('\ud805'),
  },
}
const state = { rows: Keyed.make(Rows, [row]) }
const input = { id: 4, text: '\ud804' }
const child = Machine.make({
  state: Row,
  transitions: { append, copy, patch, complete, wholeAppend, other, multi },
})
const parent = Machine.make({
  state: Root,
  transitions: Machine.each(Path.from(Root).rows, child).transitions,
})
for (const name of [
  'append',
  'copy',
  'patch',
  'complete',
  'wholeAppend',
  'other',
  'multi',
] as const) {
  const placed = parent.transitions[name]
  const expected = Result.getOrThrow(
    Transition.step(child.transitions[name], row, { text: input.text }),
  ).state
  for (const [mode, front] of [
    ['normal', undefined],
    ['input', specializingFront({ partial: { input } })],
    ['all', specializingFront({ partial: { state, input } })],
  ] as const) {
    it(name + ' source ' + mode, () => {
      const out = Result.getOrThrow(
        Transition.step(front ? Compile.Front.transition(front, placed) : placed, state, input),
      )
      const actual = Array.from(out.state.rows)[0]!
      expect(actual.mid.box).toStrictEqual(expected.mid.box)
      expect(actual.mid.untouched).toStrictEqual(expected.mid.untouched)
      expect(actual.mid.kept).toMatchObject({
        _tag: 'Some',
        value: Option.getOrThrow(expected.mid.kept),
      })
    })
    it(name + ' compiled ' + mode, () => {
      const out = Compile.transition(placed, front ? { front } : {})(state, input)
      if (!out.ok) throw out.why
      const actual = Array.from(out.state.rows)[0]!
      expect(actual.mid.box).toStrictEqual(expected.mid.box)
      expect(actual.mid.untouched).toStrictEqual(expected.mid.untouched)
      expect(actual.mid.kept).toMatchObject({
        _tag: 'Some',
        value: Option.getOrThrow(expected.mid.kept),
      })
    })
  }
}
