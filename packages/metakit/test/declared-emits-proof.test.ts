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
const nullable = base.emits(Schema.TaggedStruct('Moved', { at: Schema.NullOr(Int) }))
const emitsNull = nullable.implement(move)

it('proves the ordinary step where the declaration accepts null', async () => {
  const proof = await Effect.runPromise(Prove.implements(nullable, ordinary))
  expect(proof._tag).toBe('True')
})

it('refutes an undeclared nested key retained by an ordinary emit', async () => {
  const contract = base.emits(Schema.TaggedStruct('Moved', { at: Schema.Struct({ id: Int }) }))
  const at = { id: 1, extra: 2 }
  const body = { apply: move.apply, emits: () => [Transition.emit('Moved', { at })] }
  const step = Transition.make({ state, input, ...body })
  const before = { at: null, n: 0 }
  expect(Result.getOrThrow(Transition.step(step, before, {})).emitted).toStrictEqual([
    { _tag: 'Moved', at },
  ])
  const placed = contract.implement(body)
  expect(Result.getOrThrow(Transition.step(placed, before, {})).emitted).toStrictEqual([
    { _tag: 'Moved', at: { id: 1 } },
  ])
  expect((await Effect.runPromise(Prove.implements(contract, step)))._tag).toBe('False')
  expect((await Effect.runPromise(Prove.implements(contract, placed)))._tag).toBe('True')
})

for (const [name, destination] of [
  ['optional', Schema.TaggedStruct('Moved', { at: Schema.optionalKey(Int) })],
  ['undefined', Schema.TaggedStruct('Moved', { at: Schema.UndefinedOr(Int) })],
] as const) {
  describe(name, () => {
    const contract = base.emits(destination)
    const declared = contract.implement(move)

    it('proves the ordinary step when the read is always a number', async () => {
      const proof = await Effect.runPromise(Prove.implements(contract, numeric))
      expect(proof._tag).toBe('True')
    })

    it.each([
      ['ordinary', ordinary],
      ['declared nullable', emitsNull],
    ] as const)('refutes the %s step at a null read under this contract', async (_, step) => {
      // @ts-expect-error A JavaScript caller can ask about an incompatible step.
      const proof = await Effect.runPromise(Prove.implements(contract, step))
      expect(proof._tag).toBe('False')
      if (proof._tag === 'False') {
        const witness = Option.getOrThrow(proof.witness)
        const at = Schema.decodeUnknownSync(state.fields.at)(witness['state.at'])
        expect(at).toBeNull()
        const record = Result.getOrThrow(Transition.step(step, { at, n: 0 }, {})).emitted
        expect(record).toStrictEqual([{ _tag: 'Moved', at: null }])
        expect(record.map(Schema.is(destination))).toEqual([false])
      }
    })

    it('checks the actual stored result against a different same-tag declaration', async () => {
      const constant = contract.implement({
        apply: move.apply,
        emits: () => [Transition.emit('Moved', { at: null })],
      })
      for (const step of [declared, constant]) {
        // @ts-expect-error A different same-tag contract need not accept this stored record.
        const proof = await Effect.runPromise(Prove.implements(nullable, step))
        expect(proof._tag).toBe('False')
        if (proof._tag === 'False') {
          const witness = Option.getOrThrow(proof.witness)
          const at = Schema.decodeUnknownSync(state.fields.at)(witness['state.at'])
          const [record] = Result.getOrThrow(Transition.step(step, { at, n: 0 }, {})).emitted
          expect(Schema.is(destination)(record)).toBe(true)
          expect(Schema.is(Schema.NullOr(Int))(record!.at)).toBe(false)
        }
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
    it('proves the declared step after placement (#985)', () => {
      expect(proof._tag).toBe('True')
    })
  })
}
