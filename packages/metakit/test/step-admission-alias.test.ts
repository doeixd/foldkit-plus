import { Expr, Transition, Verdict } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { checkOf } from '../src/checkOf.js'
import { copiedRoot, taken } from '../src/loweredWritten.js'
import { portableCheck } from '../src/valueCheck.js'

const empty = Schema.Struct({})
const fields = { a: Schema.Array(Schema.Int), b: Schema.Array(Schema.Number) }
const Pair = Schema.Struct(fields)
const State = Schema.Struct({ ...fields, n: Schema.Int })
const seed = Transition.make({
  state: State,
  input: empty,
  apply: ({ state }) => [Transition.set(state.n, 1)],
})

it.each([true, false])(
  'preview and execution agree when a guard expects sharing to be %s',
  same => {
    const T = Transition.make({
      state: State,
      input: empty,
      when: ({ state }) =>
        Expr.opaque({ reads: [state.a, state.b] }, env => (env.state.a === env.state.b) === same),
      apply: () => [],
    })
    const machine = Machine.make({ state: State, transitions: { T } })
    const list = [1]
    const fresh = { a: list, b: list, n: 0 }
    const frozen = Object.freeze([1])
    const stepped = Result.getOrThrow(Transition.step(seed, fresh, {})).state
    expect(stepped.a).toBe(stepped.b)
    expect(stepped.a).not.toBe(list)
    for (const state of [
      fresh,
      Object.freeze({ a: frozen, b: frozen, n: 0 }),
      stepped,
      { ...fresh, b: [1] },
    ]) {
      const expected = (state.a === state.b) === same
      const env = { state, input: {} }
      const agrees = expected ? Verdict.isTrue : Verdict.isFalse
      expect(agrees(Transition.can(T, env))).toBe(true)
      expect(agrees(Machine.intent(machine.transitions.T).can(env))).toBe(true)
      expect(Machine.affordances(machine, state)).toEqual({
        available: expected ? ['T'] : [],
        disabled: expected ? [] : ['T'],
        pending: [],
      })
      const step = Transition.step(T, state, {})
      expect(Result.isSuccess(step)).toBe(expected)
      if (Result.isFailure(step)) expect(step.failure.why).toEqual({ _tag: 'Guard', answer: false })
      else if (state === stepped) expect(step.success.state).toBe(stepped)
    }
  },
)

it('shares within input and supplied values without retaining them between calls', () => {
  const T = Transition.make({
    state: empty,
    input: Pair,
    supplied: fields,
    when: ({ input, supplied }) =>
      Expr.opaque(
        { reads: [input.a, input.b, supplied.a, supplied.b] },
        env =>
          env.input.a === env.input.b && env.supplied.a === env.supplied.b && env.input.a[0] === 1,
      ),
    apply: () => [],
  })
  const list = [1]
  const fee = [2]
  const run = () => Transition.step(T, {}, { a: list, b: list }, { a: fee, b: fee })
  expect(Result.isSuccess(run())).toBe(true)
  list[0] = 2
  expect(run()).toMatchObject({ failure: { why: { _tag: 'Guard', answer: false } } })
})

it('reads the list once across distinct guides, in a live step and in lowered admission', () => {
  const check = Option.getOrThrow(portableCheck(checkOf(State)))
  let reads = 0
  const list = new Proxy([1], {
    getOwnPropertyDescriptor(target, key) {
      if (key === '0') reads++
      return Reflect.getOwnPropertyDescriptor(target, key)
    },
  })
  const state = { a: list, b: list, n: 0 }
  const stepped = Result.getOrThrow(Transition.step(seed, state, {})).state
  expect(reads).toBe(1)
  const copied = copiedRoot(check, state)
  expect(reads).toBe(2)
  const input = taken(check, state, 'Input')
  expect(reads).toBe(3)
  if (!copied.ok || !input.ok) throw Error('expected admission')
  for (const value of [stepped, copied.state, input.value]) {
    if (!Schema.is(State)(value)) throw Error('missing fields')
    expect(value.a).toBe(value.b)
    expect(value.a).not.toBe(list)
  }
})

it('refuses the undeclared class under the other guide in either order', () => {
  class Row extends Schema.Class<Row>('Row')({ id: Schema.Int }) {}
  const S = Schema.Struct({ declared: Schema.Struct({ row: Row }), other: Schema.Unknown })
  const asState = Transition.make({ state: S, input: empty, apply: () => [] })
  const asInput = Transition.make({ state: empty, input: S, apply: () => [] })
  const box = { row: new Row({ id: 1 }) }
  for (const state of [
    { declared: box, other: box },
    { other: box, declared: box },
  ]) {
    for (const [stage, result] of [
      ['State', Transition.step(asState, state, {})],
      ['Input', Transition.step(asInput, {}, state)],
    ] as const) {
      expect(result).toMatchObject({
        failure: {
          why: {
            _tag: 'Unreadable',
            stage,
            at: [
              { _tag: 'Field', name: 'other' },
              { _tag: 'Key', key: 'row' },
            ],
          },
        },
      })
    }
  }
})
