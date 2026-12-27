/**
 * Row 246 (the twelfth soundness review of W12 item 66, `probe-246`): a
 * step fails only with a `Refused`, inside the claim. Code a caller supplies
 * that runs during a check and throws (a proxy's trap, a getter, a Schema
 * filter) refuses the check on every side, never throws out of it. And a key
 * `Object.prototype` holds is never read as one of Effect's parse options or
 * as an annotation of a Schema MetaKit reads.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Num, Transition } from '@doeixd/metakit'
import { checkOf } from '../src/checkOf.js'
import { written } from '../src/loweredWritten.js'
import { storedPlace } from '../src/storedPlace.js'
import { stepCheckOf } from '../src/stepCheck.js'
import { portableCheck } from '../src/valueCheck.js'
import { checkerOf } from '../src/wholeCheck.js'
import { unwalkable } from '../src/wholeCheckWalkable.js'

const Int = Schema.Int

/** What a side gave: `admitted`, the tag of its refusal, or `threw` where it threw. */
const answer = (side: () => Result.Result<unknown, unknown> | { readonly ok: boolean }) => {
  try {
    const result = side()
    if ('ok' in result) return result.ok ? 'admitted' : 'refused'
    return Result.isSuccess(result) ? 'admitted' : 'refused'
  } catch {
    return 'threw'
  }
}

/** A proxy of `target` whose every trap throws. */
const throwing = (target: object): object =>
  new Proxy(target, {
    getOwnPropertyDescriptor: () => {
      throw new Error('trap')
    },
    ownKeys: () => {
      throw new Error('trap')
    },
    get: () => {
      throw new Error('trap')
    },
    has: () => {
      throw new Error('trap')
    },
    getPrototypeOf: () => {
      throw new Error('trap')
    },
  })

/** `{ ...fields }` with a getter at `name` that throws. */
const withThrowingGetter = (fields: object, name: string): object =>
  Object.defineProperty({ ...fields }, name, {
    get: () => {
      throw new Error('getter')
    },
    enumerable: true,
  })

describe('M-1: a check that meets a throw refuses, on every side', () => {
  const State = Schema.Struct({ v: Schema.Unknown, n: Int })
  const T = Transition.make({
    state: State,
    input: Schema.Struct({ n: Int }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })
  const W = Transition.make({
    state: State,
    input: Schema.Struct({ v: Schema.Unknown }),
    apply: ({ state, input }) => [Transition.set(state.v, input.v)],
  })
  const check = Option.getOrThrow(portableCheck(checkOf(State)))

  const sides = (state: object) => [
    answer(() => Transition.step(T, state as never, { n: 1 })),
    answer(() => stepCheckOf(State)(undefined, state)),
    answer(() => checkerOf(State)(state)),
    answer(() => written([[check, []]], undefined, state, [['n']])),
  ]

  it.each([
    ['a proxy whose traps throw', { v: throwing({ a: 1 }), n: 0 }],
    ['a getter that throws', { v: withThrowingGetter({ a: 1 }, 'a'), n: 0 }],
    ['a state that is itself such a proxy', throwing({ v: 1, n: 0 })],
  ])('the state holds %s', (_, state) => {
    expect(sides(state)).toEqual(['refused', 'refused', 'refused', 'refused'])
  })

  it.each([
    ['a proxy whose traps throw', throwing({ v: 1 })],
    ['a getter that throws', withThrowingGetter({ v: 1 }, 'v')],
  ])('the input is %s', (_, input) => {
    expect(answer(() => Transition.step(W, { v: 0, n: 0 }, input as never))).toBe('refused')
  })

  it('a place written beneath a getter that throws is named without running it', () => {
    const state = withThrowingGetter({ n: 0 }, 'v')
    expect(answer(() => written([[check, []]], undefined, state, [['v', 'a']]))).toBe('refused')
    expect(storedPlace(state, ['v', 'a'])).toHaveLength(2)
  })

  it('the input holds a proxy whose traps throw, the step writes it', () => {
    expect(answer(() => Transition.step(W, { v: 0, n: 0 }, { v: throwing({ a: 1 }) }))).toBe(
      'refused',
    )
  })

  it('a state whose getter the step reads names the getter, refused as no state', () => {
    const Count = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, Num.add(state.n, 1))],
    })
    const state = withThrowingGetter({ v: 0 }, 'n')
    const result = Transition.step(Count, state as never, {})
    expect(Result.getFailure(result).pipe(Option.map(refused => refused.why._tag))).toEqual(
      Option.some('State'),
    )
  })

  it('over a valid state, a throw that is not the state’s is thrown on: an opaque writing past its writes', () => {
    const Sneaky = Transition.opaque({
      name: 'sneaky',
      state: State,
      input: Schema.Struct({}),
      reads: ({ state }) => [state.n],
      writes: ({ state }) => [state.n],
      run: state => ({ ...state, v: 'changed' }),
    })
    expect(() => Transition.step(Sneaky, { v: 0, n: 0 }, {})).toThrow(
      /which its writes do not name/,
    )
  })

  it('checks declared opaque writes by literal field paths', () => {
    const Star = Schema.Struct({ '*': Schema.Int, named: Schema.Int })
    const start = { '*': 0, named: 0 }
    const change = Transition.opaque({
      name: 'literal field',
      state: Star,
      input: Schema.Struct({}),
      reads: ({ state }) => [state['*']],
      writes: ({ state }) => [state['*']],
      run: state => ({ ...state, '*': 1 }),
    })
    expect(Result.getOrThrow(Transition.step(change, start, {})).state).toEqual({
      '*': 1,
      named: 0,
    })
    const outside = Transition.opaque({
      name: 'outside literal field',
      state: Star,
      input: Schema.Struct({}),
      reads: ({ state }) => [state['*']],
      writes: ({ state }) => [state['*']],
      run: state => ({ ...state, named: 1 }),
    })
    expect(() => Transition.step(outside, start, {})).toThrow(/which its writes do not name/)
  })

  describe('a Schema filter that throws', () => {
    const Boom = Schema.Number.check(
      Schema.makeFilter((n: number) => {
        if (n === 13) throw new Error('filter')
        return undefined
      }),
    )
    const Filtered = Schema.Struct({ v: Boom, n: Int })
    const SetV = Transition.make({
      state: Filtered,
      input: Schema.Struct({ v: Schema.Number }),
      apply: ({ state, input }) => [Transition.set(state.v, input.v)],
    })
    const Takes = Transition.make({
      state: Filtered,
      input: Schema.Struct({ v: Boom }),
      apply: ({ state, input }) => [Transition.set(state.v, input.v)],
    })

    it('on the state a step leaves, the input it is given, and in each check', () => {
      expect([
        answer(() => Transition.step(SetV, { v: 1, n: 0 }, { v: 13 })),
        answer(() => Transition.step(Takes, { v: 1, n: 0 }, { v: 13 })),
        answer(() => stepCheckOf(Filtered)(undefined, { v: 13, n: 0 })),
        answer(() => checkerOf(Filtered)({ v: 13, n: 0 })),
      ]).toEqual(['refused', 'refused', 'refused', 'refused'])
    })

    it('names the place it ran at and what it threw', () => {
      const result = Transition.step(SetV, { v: 1, n: 0 }, { v: 13 })
      expect(Result.getFailure(result).pipe(Option.map(refused => refused.why))).toEqual(
        Option.some(
          Transition.Why.Unreadable({
            stage: 'Written',
            at: [],
            kind: 'a value whose check threw (Error: filter)',
          }),
        ),
      )
    })

    it('a value it does not throw on passes as before', () => {
      expect(answer(() => Transition.step(SetV, { v: 1, n: 0 }, { v: 2 }))).toBe('admitted')
    })
  })
})

describe("a key Object.prototype holds is not one of the check's", () => {
  /** Runs `body` with `Object.prototype[key]` defined as `value`, removed after. */
  const inherited = <A>(key: string, value: unknown, body: () => A): A => {
    Object.defineProperty(Object.prototype, key, { value, configurable: true, writable: true })
    try {
      return body()
    } finally {
      Reflect.deleteProperty(Object.prototype, key)
    }
  }

  it('disableChecks: a value its checks refuse is refused by each side', () => {
    const State = Schema.Struct({ i: Int, n: Int })
    const SetI = Transition.make({
      state: State,
      input: Schema.Struct({ i: Schema.Number }),
      apply: ({ state, input }) => [Transition.set(state.i, input.i)],
    })
    expect(
      inherited('disableChecks', true, () => [
        answer(() => Transition.step(SetI, { i: 1, n: 0 }, { i: 1.5 })),
        answer(() => stepCheckOf(State)(undefined, { i: 1.5, n: 0 })),
        answer(() => checkerOf(State)({ i: 1.5, n: 0 })),
      ]),
    ).toEqual(['refused', 'refused', 'refused'])
  })

  it('disableChecks: an instance of a class whose field breaks its check is refused', () => {
    class C extends Schema.Class<C>('C246')({ a: Int }) {}
    const State = Schema.Struct({ c: C, n: Int })
    const forged = Object.create(C.prototype, {
      a: { value: 1.5, enumerable: true, writable: true, configurable: true },
    })
    expect(
      inherited('disableChecks', true, () => answer(() => checkerOf(State)({ c: forged, n: 0 }))),
    ).toBe('refused')
  })

  // A declaration the whole check cannot walk is declined where it is bound; one an inherited key
  // made a class, a Redacted or a map would be walked as one. Effect's own declarations name their
  // representation themselves, so these declare an identifier alone.
  const opaque = <const P extends ReadonlyArray<Schema.Top>>(parameters: P) =>
    Schema.declareConstructor<unknown>()(parameters, () => u => Effect.succeed(u), {
      identifier: 'Opaque',
    })
  it.each([
    ['~constructor', () => ({}), opaque([Int])],
    ['representation', { id: 'effect/schema/Redacted' }, opaque([Int])],
    ['representation', { id: 'effect/schema/ReadonlyMap' }, opaque([Int, Int])],
  ])('%s: a declaration whose own annotations do not hold it is declined', (key, value, Held) => {
    expect(
      inherited(key, value, () => Option.isSome(unwalkable(Schema.Struct({ h: Held }).ast))),
    ).toBe(true)
  })
})
