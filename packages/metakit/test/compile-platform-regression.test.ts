import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Lowered from '@doeixd/metakit/lowered'

it('canonical set members keep __proto__ as an own field and normalize its value', () => {
  const member = { ['__proto__']: { n: -0 } }
  const [read] = Lowered.sets.list(new Set([member]))
  expect(Object.getPrototypeOf(read)).toBe(Object.prototype)
  expect(Object.getOwnPropertyDescriptor(read, '__proto__')?.value).toStrictEqual({ n: 0 })
})

it('compiled list admission still accepts arrays after Array.isArray is replaced', () => {
  const step = Compile.transition(
    Transition.make({
      state: Schema.Struct({ items: Schema.Array(Schema.Int) }),
      input: Schema.Struct({ items: Schema.Array(Schema.Int) }),
      apply: ({ state, input }) => [Transition.set(state.items, input.items)],
    }),
  )
  const original = Array.isArray
  let answer
  try {
    Array.isArray = (value: unknown): value is unknown[] => false
    answer = step({ items: [] }, { items: [3] })
  } finally {
    Array.isArray = original
  }
  expect(answer).toMatchObject({ ok: true, state: { items: [3] } })
})
