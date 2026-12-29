import { Transition } from '@doeixd/metakit'
import * as Prove from '@doeixd/metakit/prove'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'

const Metrics = Schema.StructWithRest(Schema.TaggedStruct('Metrics', { name: Schema.String }), [
  Schema.Record(Schema.TemplateLiteral(['label_', Schema.String]), Schema.String),
  Schema.Record(Schema.TemplateLiteral(['count_', Schema.String]), Schema.Int),
])
const config = { state: Schema.Struct({}), input: Schema.Struct({}) }
const contract = Transition.contract(config).emits(Metrics)
const apply = () => []
const extra = Transition.emit('Metrics', { name: 'batch', count_rows: 2, rows: 2 })

it('admits a named field and keys from either index signature', () => {
  const fields = { name: 'batch', label_run: 'morning', count_rows: 2 }
  const step = contract.implement({ apply, emits: () => [Transition.emit('Metrics', fields)] })
  expect(Result.getOrThrow(Transition.step(step, {}, {})).emitted).toStrictEqual([
    { _tag: 'Metrics', ...fields },
  ])
})

it('rejects a field outside all declared key patterns', () => {
  expect(() =>
    contract.implement({
      apply,
      // @ts-expect-error rows matches neither declared pattern
      emits: () => [extra],
    }),
  ).toThrow(/undeclared field "rows"/)
})

it('refutes an ordinary step emitting an unmatched key with a replayed witness', async () => {
  const step = Transition.make({ ...config, apply, emits: () => [extra] })
  const proof = await Effect.runPromise(Prove.implements(contract, step))
  expect(proof._tag).toBe('False')
  if (proof._tag === 'False') expect(Option.isSome(proof.witness)).toBe(true)
})

it('does not count a string spelling as a required symbol field', () => {
  const key = Symbol('count')
  const event = Schema.TaggedStruct('Counted', { [key]: Schema.Int })
  const counted = Transition.contract(config).emits(event)
  expect(() =>
    counted.implement({
      apply,
      // @ts-expect-error the field is a string, not the required symbol
      emits: () => [Transition.emit('Counted', { 'Symbol(count)': 1 })],
    }),
  ).toThrow(/missing required field "Symbol\(count\)"/)
})
