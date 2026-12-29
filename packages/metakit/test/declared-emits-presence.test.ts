import { Rec, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

// Both spellings pass the event Schema. Opening the record before placement
// loses which key Rec.make omitted, even if a hold plan runs afterwards.
const field = Schema.optionalKey(Schema.NullOr(Schema.Int))
const Detail = Schema.Struct({ omitted: field, explicit: field })
const Sent = Schema.TaggedStruct('Sent', { detail: Detail })
const state = Schema.Struct({ detail: Detail })
const input = Schema.Struct({})
const detail = Rec.make(Detail, { explicit: null })
type Paths = Transition.TransitionPaths<typeof state.Type, typeof input.Type, Transition.NoSupplied>
const body = {
  apply: ({ state }: Paths) => [Transition.set(state.detail, detail)],
  emits: () => [Transition.emit('Sent', { detail })],
}
const base = Transition.contract({ state, input })
const start = { detail: { omitted: 1, explicit: 2 } }

for (const [name, step] of [
  ['ordinary', base.implement(body)],
  ['declared', base.emits(Sent).implement(body)],
] as const) {
  describe(name, () => {
    const compiled = Compile.transition(step)
    const live = () => Result.getOrThrow(Transition.step(step, start, {}))

    it('writes only the given key and agrees with the compiled step', () => {
      const { state, emitted } = live()
      expect(state.detail).toStrictEqual({ explicit: null })
      expect(emitted.map(Schema.is(Sent))).toEqual([true])
      const answer = compiled(start, {})
      expect(answer.ok).toBe(true)
      if (answer.ok) {
        expect(answer.state).toStrictEqual(state)
        expect(answer.emitted).toStrictEqual(emitted)
      }
    })

    it(
      'distinguishes omission from explicit null only at a declared place (#985)',
      { fails: name === 'declared' },
      () => {
        const { state, emitted } = live()
        const expected = name === 'declared' ? state.detail : { omitted: null, explicit: null }
        expect(emitted).toStrictEqual([{ _tag: 'Sent', detail: expected }])
      },
    )
  })
}
