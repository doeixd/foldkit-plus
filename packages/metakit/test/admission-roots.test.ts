import { Expr, Transition, Verdict } from '@doeixd/metakit'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'

const numbers = Schema.Struct({ a: Schema.Array(Schema.Number) })
const integers = Schema.Struct({ a: Schema.Array(Schema.Int) })
const shared = Transition.make({
  state: integers,
  input: numbers,
  supplied: numbers.fields,
  when: ({ state, input, supplied }) =>
    Expr.opaque(
      { reads: [state.a, input.a, supplied.a] },
      env => env.state.a === env.input.a && env.input.a === env.supplied.a && env.state.a[0] === 1,
    ),
  apply: () => [],
})

it('preview and a no-op step agree on sharing across all three roots', () => {
  const a = [1]
  const other = [1]
  const state = { a }
  for (const [input, supplied, expected] of [
    [{ a }, { a }, true],
    [{ a }, { a: [1] }, false],
    [{ a: [1] }, { a }, false],
    [{ a: other }, { a: other }, false],
    [{ a: [1] }, { a: [1] }, false],
  ] as const) {
    const preview = Transition.can(shared, { state, input, supplied })
    expect(expected ? Verdict.isTrue(preview) : Verdict.isFalse(preview)).toBe(true)
    const step = Transition.step(shared, state, input, supplied)
    if (expected) expect(Result.getOrThrow(step).state).toBe(state)
    else expect(step).toMatchObject({ failure: { why: { _tag: 'Guard', answer: false } } })
  }
})

it('checks the later integer guide even when the first two guides admit a fraction', () => {
  const a = [1.5]
  expect(Transition.step(shared, { a }, { a }, { a })).toMatchObject({
    failure: { why: { _tag: 'State' } },
  })
})

it('takes one snapshot per step, even when another step runs during admission', () => {
  let reads = 0
  const target = [1]
  const a = new Proxy(target, {
    getOwnPropertyDescriptor(list, key) {
      if (key === '0') reads++
      return Reflect.getOwnPropertyDescriptor(list, key)
    },
  })
  const run = () => Transition.step(shared, { a }, { a }, { a })
  const nested: Array<ReturnType<typeof run>> = []
  const supplied = new Proxy(
    { a },
    {
      getOwnPropertyDescriptor(box, key) {
        if (key === 'a') {
          target[0] = 2
          nested.push(run())
        }
        return Reflect.getOwnPropertyDescriptor(box, key)
      },
    },
  )
  const outer = Transition.step(shared, { a }, { a }, supplied)
  expect(nested).toMatchObject([{ failure: { why: { _tag: 'Guard', answer: false } } }])
  expect(reads).toBe(2)
  expect(Result.isSuccess(outer)).toBe(true)
  expect(run()).toMatchObject({ failure: { why: { _tag: 'Guard', answer: false } } })
  expect(reads).toBe(3)
})

it('the state check keeps the mutable copy already detached for the input', () => {
  const root = Schema.Struct({ at: Schema.Date })
  const same = Transition.make({
    state: root,
    input: root,
    when: ({ state, input }) =>
      Expr.opaque({ reads: [state.at, input.at] }, env => env.state.at === env.input.at),
    apply: () => [],
  })
  const at = new Date(0)
  expect(Result.isSuccess(Transition.step(same, { at }, { at }))).toBe(true)
  expect(Transition.step(same, { at }, { at: new Date(0) })).toMatchObject({
    failure: { why: { _tag: 'Guard', answer: false } },
  })
})

it('does not let a caller supply the snapshot of a kept check', () => {
  const fake = new Proxy(
    {},
    {
      get: () => {
        throw Error('read a caller-provided session')
      },
    },
  )
  const input = Option.getOrThrow(shared.keeps.input)
  const written = Option.getOrThrow(shared.keeps.written)
  for (const check of [input, written.copy]) {
    const source = { a: [1] }
    const ask = (): unknown => Reflect.apply(check, undefined, [source, fake])
    const first = ask()
    source.a[0] = 2
    expect(first).toMatchObject({ success: { a: [1] } })
    expect(ask()).toMatchObject({ success: { a: [2] } })
  }
})
