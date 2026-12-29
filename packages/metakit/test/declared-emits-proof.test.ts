import { Transition } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Result, Schema } from 'effect'
import { beforeAll, describe, expect, it } from 'vitest'

const Int = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))
const state = Schema.Struct({ at: Schema.NullOr(Int), n: Int })
const input = Schema.Struct({})
type Paths = Transition.TransitionPaths<typeof state.Type, typeof input.Type, Transition.NoSupplied>
const move = {
  apply: ({ state }: Paths) => [Transition.set(state.n, 1)],
  emits: ({ state }: Paths) => [Transition.emit('Moved', { at: state.at })],
}
const ordinary = Transition.make({ state, input, ...move })
const numeric = Transition.make({
  state,
  input,
  apply: move.apply,
  emits: ({ state }) => [Transition.emit('Moved', { at: state.n })],
})
const base = Transition.contract({ state, input })
const nullable = Schema.TaggedStruct('Moved', { at: Schema.NullOr(Int) })

it('proves the ordinary step where the declaration accepts null', async () => {
  const proof = await Effect.runPromise(Prove.implements(base.emits(nullable), ordinary))
  expect(proof._tag).toBe('True')
})

for (const [name, destination] of [
  ['optional', Schema.TaggedStruct('Moved', { at: Schema.optionalKey(Int) })],
  ['undefined', Schema.TaggedStruct('Moved', { at: Schema.UndefinedOr(Int) })],
] as const) {
  describe(name, () => {
    const contract = base.emits(destination)
    // @ts-expect-error #985: declared emits still require the stored type.
    const declared = contract.implement(move)

    it('proves the ordinary step when the read is always a number', async () => {
      const proof = await Effect.runPromise(Prove.implements(contract, numeric))
      expect(proof._tag).toBe('True')
    })

    it('refutes the ordinary step at a null read, even under this contract', async () => {
      // @ts-expect-error A JavaScript caller can ask about an incompatible step.
      const proof = await Effect.runPromise(Prove.implements(contract, ordinary))
      expect(proof._tag).toBe('False')
      if (proof._tag === 'False') {
        const witness = Option.getOrThrow(proof.witness)
        const at = Schema.decodeUnknownSync(state.fields.at)(witness['state.at'])
        expect(at).toBeNull()
        const record = Result.getOrThrow(Transition.step(ordinary, { at, n: 0 }, {})).emitted
        expect(record).toStrictEqual([{ _tag: 'Moved', at: null }])
        expect(record.map(Schema.is(destination))).toEqual([false])
      }
    })

    const prove = () => Effect.runPromise(Prove.implements(contract, declared))
    let proof: Awaited<ReturnType<typeof prove>>
    beforeAll(async () => {
      proof = await prove()
    })

    it('agrees with the declared step at a null read', () => {
      const record = Result.getOrThrow(Transition.step(declared, { at: null, n: 0 }, {})).emitted
      expect(proof._tag).toBe(Schema.is(destination)(record[0]) ? 'True' : 'False')
    })
    it.fails('proves the declared step after placement (#985)', () => {
      expect(proof._tag).toBe('True')
    })
  })
}
