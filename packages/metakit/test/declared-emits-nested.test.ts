import { Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

// The two places read alike, but copying the source cannot produce the destination.
const key = Schema.optionalKey(Schema.Int)
const option = Schema.Option(Schema.Int)
const Row = Schema.Struct({ a: key, b: option })
const Source = Schema.Tuple([Schema.Int, Schema.Array(Row)])
const Delivered = Schema.Tuple([Schema.Int, Schema.Array(Schema.Struct({ a: option, b: key }))])
const Listed = Schema.TaggedStruct('Listed', { batch: Delivered })
const state = Schema.Struct({ source: Source, delivered: Delivered })
const input = Schema.Struct({})
type Paths = Transition.TransitionPaths<typeof state.Type, typeof input.Type, Transition.NoSupplied>
const body = {
  // @ts-expect-error The write accepts this logical tuple at runtime but asks for stored rows.
  apply: ({ state }: Paths) => [Transition.set(state.delivered, state.source)],
  emits: ({ state }: Paths) => [Transition.emit('Listed', { batch: state.source })],
}
const ordinary = Transition.make({ state, input, ...body })
// @ts-expect-error #985 declared emits still require the stored representation.
const declared = Transition.contract({ state, input }).emits(Listed).implement(body)

const start: typeof state.Type = {
  source: [7, [{ b: Option.some(3) }, { a: 5, b: Option.none() }]],
  delivered: [0, []],
}
const stored = [7, [{ a: Option.none(), b: 3 }, { a: Option.some(5) }]]
const logical = [
  7,
  [
    { a: null, b: 3 },
    { a: 5, b: null },
  ],
]

// All three source Schemas have the same Type. Only the structural one tells
// the reader to supply a null for the missing key before writing the Option.
it.each([
  ['tuple', Schema.declare(Schema.is(Source))],
  ['row', Schema.Tuple([Schema.Int, Schema.Array(Schema.declare(Schema.is(Row)))])],
] as const)('an opaque %s leaves the required destination key missing', (_, source) => {
  const step = Transition.make({
    state: Schema.Struct({ source, delivered: Delivered }),
    input,
    ...body,
  })
  const refusal = Result.getOrThrow(Result.flip(Transition.step(step, start, {})))
  expect(refusal.why).toMatchObject({
    _tag: 'Invalid',
    origin: { _tag: 'Write', target: ['delivered'] },
    at: [
      { _tag: 'Field', name: 'delivered' },
      { _tag: 'Index', index: 1 },
      { _tag: 'Index', index: 0 },
      { _tag: 'Field', name: 'a' },
    ],
  })
})

for (const [name, transition, batch] of [
  ['ordinary', ordinary, logical],
  ['declared', declared, stored],
] as const) {
  describe(name, () => {
    const step: Transition.Transition<
      typeof state.Type,
      typeof input.Type,
      { readonly _tag: 'Listed' }
    > = transition
    const compiled = Compile.transition(step)
    const live = () => Result.getOrThrow(Transition.step(step, start, {}))
    it('writes the nested rows and agrees with the compiled step on the emitted tuple', () => {
      const result = live()
      expect(result.state).toStrictEqual({ ...start, delivered: stored })
      expect(result.emitted).toMatchObject([{ _tag: 'Listed' }])
      const answer = compiled(start, {})
      expect(answer.ok).toBe(true)
      if (answer.ok) {
        expect(answer.state).toStrictEqual(result.state)
        expect(answer.emitted).toStrictEqual(result.emitted)
      }
    })

    it('emits the nested rows in the required form (#985)', { fails: name === 'declared' }, () => {
      expect(live().emitted).toStrictEqual([{ _tag: 'Listed', batch }])
    })
  })
}
