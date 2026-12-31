import { Num, Ord, Transition } from '@doeixd/metakit'
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { specStep } from './spec/step.js'

const nullable = Schema.NullOr(Schema.Int)
const state = Schema.Struct({ a: Schema.Int })
const input = Schema.Struct({ gate: Schema.Int, later: Schema.Int, n: nullable })
const max = Number.MAX_SAFE_INTEGER

// One field per record keeps the question of competing placements (329) out.
for (const [name, field] of [
  ['no absence', Schema.Int],
  ['ambiguous absence', Schema.Option(nullable)],
] as const) {
  const send = Transition.contract({ state, input })
    .emits(Schema.TaggedStruct('Sent', { n: field }))
    .implement({
      apply: $ => [Transition.set($.state.a, Num.add($.state.a, 1))],
      emits: $ => [
        Transition.emit('Sent', { n: $.input.n }, { when: Ord.gte(Num.mul($.input.gate, 2), 0) }),
        Transition.emit('Sent', { n: Num.sub($.input.later, -1) }),
      ],
    })

  const refusals = (given: typeof input.Type, a = 0) => {
    const start = { a }
    const spec = Result.getOrThrow(Result.flip(specStep(send, start, given, {})))
    const { why } = Result.getOrThrow(Result.flip(Transition.step(send, start, given)))
    if (spec._tag !== 'Evaluation' || why._tag !== 'Evaluation')
      throw new Error('expected both steps to refuse during evaluation')
    const { reason, at } = why.refusal
    return [spec.refusal, { reason, at }]
  }

  describe(`a declared emit with ${name}`, () => {
    const alone = { n: null, gate: 1, later: 0 }
    const competing = { ...alone, later: max }

    it('keeps the placement refusal ahead of a later field overflow', () => {
      // §6 orders separate emits but does not name a failed placement.
      const placement = refusals(alone)
      expect(placement[0]).toMatchObject({ _tag: 'Unstated' })
      expect(refusals(competing)).toEqual(placement)
      expect(placement[1]).not.toEqual({ reason: 'unsafe-integer', at: 'num.sub' })
    })

    it.each([
      ['an earlier write', max, 1, 'num.add'],
      ['a refused condition', 0, max, 'num.mul'],
      ['a skipped first emit', 0, -1, 'num.sub'],
    ] as const)('selects the overflow with %s', (_, a, gate, at) => {
      for (const refusal of refusals({ ...competing, gate }, a))
        expect(refusal).toMatchObject({ reason: 'unsafe-integer', at })
    })
  })
}
