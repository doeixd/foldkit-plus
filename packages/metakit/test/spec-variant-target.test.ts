import { Path, Transition } from '@doeixd/metakit'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { specStep } from './support/specStep.js'

const optional = Schema.optionalKey(Schema.Int)
const nullable = Schema.NullOr(Schema.Int)
const a = Schema.TaggedStruct('A', { a: optional })
const b = Schema.TaggedStruct('B', { a: nullable })
const input = Schema.Struct({})

it('a shared parent cannot admit a child declared only by another variant', () => {
  const detail = Path.of<{ readonly x?: number; readonly y?: number }>()
  const change = Transition.make({
    state: Schema.Struct({
      phase: Schema.Union([
        Schema.TaggedStruct('A', { detail: Schema.Struct({ x: Schema.Int }) }),
        Schema.TaggedStruct('B', { detail: Schema.Struct({ y: Schema.Int }) }),
      ]),
    }),
    input,
    apply: ({ state }) => [Transition.set(Path.compose(state.phase.detail, detail.y), 2)],
  })
  const start = { phase: { _tag: 'A', detail: { x: 1 } } } as const
  const why = { _tag: 'Unwritable', target: ['phase', 'detail', 'y'] }
  expect(Transition.step(change, start, {})).toMatchObject({ failure: { why } })
  const other = { phase: { _tag: 'B', detail: { y: 1 } } } as const
  expect(specStep(change, start, {}, {})).toMatchObject({ failure: why })
  const updated = { phase: { _tag: 'B', detail: { y: 2 } } }
  expect(Result.getOrThrow(Transition.step(change, other, {})).state).toStrictEqual(updated)
  expect(Result.getOrThrow(specStep(change, other, {}, {})).state).toStrictEqual(updated)
})

it.each([Schema.Union([a, b]), Schema.Union([b, a])])(
  'the held tag chooses the absence for a shared field in member order %#',
  phase => {
    const change = Transition.make({
      state: Schema.Struct({ phase }),
      input,
      apply: ({ state }) => [Transition.set(state.phase.a, null)],
    })
    for (const expected of [{ _tag: 'A' }, { _tag: 'B', a: null }] as const) {
      const start = { phase: { _tag: expected._tag, a: 1 } }
      expect(Result.getOrThrow(specStep(change, start, {}, {})).state).toStrictEqual({
        phase: expected,
      })
      expect(Result.getOrThrow(Transition.step(change, start, {})).state).toStrictEqual({
        phase: expected,
      })
    }
  },
)

const phase = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('A'), detail: Schema.Struct({ a: optional, b: nullable }) }),
  Schema.Struct({ kind: Schema.Literal('B'), detail: Schema.Struct({ a: nullable, b: optional }) }),
])
const state = Schema.Struct({ phase })

it('a shared ancestor retains the selected member for both sibling writes', () => {
  const change = Transition.make({
    state,
    input,
    apply: ({ state }) => [
      Transition.set(state.phase.detail.a, null),
      Transition.set(state.phase.detail.b, null),
    ],
  })
  for (const expected of [
    { kind: 'A', detail: { b: null } },
    { kind: 'B', detail: { a: null } },
  ] as const) {
    const start = { phase: { kind: expected.kind, detail: { a: 1, b: 2 } } }
    expect(Result.getOrThrow(specStep(change, start, {}, {})).state).toStrictEqual({
      phase: expected,
    })
    expect(Result.getOrThrow(Transition.step(change, start, {})).state).toStrictEqual({
      phase: expected,
    })
  }
})

it('a tag write cannot move a sibling onto another member', () => {
  const change = Transition.make({
    state,
    input,
    apply: ({ state }) => [
      Transition.set(state.phase.detail.a, null),
      Transition.set(state.phase.kind, 'B'),
    ],
  })
  const start = { phase: { kind: 'A', detail: { a: 1, b: 2 } } }
  expect(specStep(change, start, {}, {})).toMatchObject({
    failure: { _tag: 'Unwritable', target: ['phase', 'kind'] },
  })
})
