import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Path, Transition } from '@doeixd/metakit'
import { evaluate } from './spec/evaluate.js'
import { specStep } from './support/specStep.js'

const state = Schema.Struct({
  row: Schema.Struct({ part: Schema.Unknown }),
  parts: Schema.Array(Schema.Unknown),
})
const { row, parts } = Path.forSchema(state)

it('takes set membership before a member can extend the set', () => {
  const input = Schema.Struct({ part: Schema.Unknown }).check(
    Schema.makeFilter(({ part }) => part instanceof Set && part.size === 1),
  )
  const change = Transition.make({ state: Schema.Struct({}), input, apply: () => [] })
  const fresh = () => {
    const part = new Set<{ n: number }>()
    part.add(
      new Proxy(
        { n: 1 },
        {
          ownKeys(target) {
            part.add({ n: 2 })
            return Reflect.ownKeys(target)
          },
        },
      ),
    )
    return { part }
  }
  const live = fresh()
  const model = fresh()
  expect(Result.isSuccess(Transition.step(change, {}, live))).toBe(true)
  expect(Result.isSuccess(specStep(change, {}, model, {}))).toBe(true)
  expect([live.part.size, model.part.size]).toEqual([2, 2])
})

it('changing a sibling copies the stored set and its mutable members', () => {
  const model = Schema.Struct({ row: Schema.Struct({ part: Schema.Unknown }), n: Schema.Int })
  const change = Transition.contract({ state: model, input: Schema.Struct({}) }).implement({
    apply: ({ state }) => [Transition.set(state.n, 2)],
  })
  const member = { id: 1 }
  const part = new Set([member, { id: 2 }])
  const after = Result.getOrThrow(specStep(change, { row: { part }, n: 1 }, {}, {})).state
  if (!Schema.is(model)(after)) throw new Error('step returned a state outside its Schema')
  expect(after.n).toBe(2)
  expect(after.row.part).toBeInstanceOf(Set)
  expect(after.row.part).not.toBe(part)
  member.id = 3
  expect(after.row.part).toStrictEqual(new Set([{ id: 1 }, { id: 2 }]))
})

it('an open field keeps a set and its Options while repairing their text', () => {
  const part = new Set([Option.some('\ud800'), Option.none()])
  const env = { row: { part }, parts: [part] }
  const expected = new Set([Option.some('\ufffd'), Option.none()])
  expect(Result.getOrThrow(evaluate(Path.nodeOf(row), state, env))).toStrictEqual({
    part: expected,
  })
  expect(Result.getOrThrow(evaluate(Path.nodeOf(parts), state, env))).toStrictEqual([expected])
})

it('a present undefined stays in an open part but reads as null at its own path', () => {
  const env = { row: { part: undefined }, parts: [undefined] }
  expect(Result.getOrThrow(evaluate(Path.nodeOf(row), state, env))).toStrictEqual({
    part: undefined,
  })
  expect(Result.getOrThrow(evaluate(Path.nodeOf(parts), state, env))).toStrictEqual([undefined])
  expect(Result.getOrThrow(evaluate(Path.nodeOf(row.part), state, env))).toBeNull()
})
