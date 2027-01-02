/**
 * Row 244: the tenth soundness review of W12 item 66 (`probe-244`). The
 * modules a step runs are found by following its imports, and none calls a
 * built-in a caller can replace mid-step: the keyed list's reading of its
 * rows (H-1), the rows a write added (H-2, H-3), a refusal's brand (H-4).
 * A step fails only with a `Refused` (M-1); at a union the exact class wins
 * (M-2); an `Error` class's own `stack` is not state (M-3). For each, every
 * side answers as the oracle does.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { checkOf } from '../src/checkOf.js'
import { written } from '../src/loweredWritten.js'
import { Refusal } from '../src/nodeOps.js'
import { stepCheckOf } from '../src/stepCheck.js'
import { Refused } from '../src/transitionStep.js'
import { portableCheck } from '../src/valueCheck.js'
import { checkerOf } from '../src/wholeCheck.js'

const Int = Schema.Int

/** Runs `body` with `owner[name]` swapped by `swap` the first time `arm` is called; restored after. */
const withSwap = <A>(
  owner: object,
  name: PropertyKey,
  swap: (original: Function) => Function,
  body: (arm: () => void) => A,
): A => {
  const original: Function = Reflect.get(owner, name)
  let armed = false
  try {
    return body(() => {
      if (armed) return
      armed = true
      Reflect.set(owner, name, swap(original))
    })
  } finally {
    Reflect.set(owner, name, original)
  }
}

/** A proxy of `{ q: 1 }` whose first read runs `arm`. */
const trap = (arm: () => void): object =>
  new Proxy(
    { q: 1 },
    {
      getOwnPropertyDescriptor: (target, key) => (
        arm(),
        Reflect.getOwnPropertyDescriptor(target, key)
      ),
      ownKeys: target => (arm(), Reflect.ownKeys(target)),
      get: (target, key, receiver) => (arm(), Reflect.get(target, key, receiver)),
    },
  )

const isSuccess = (result: Result.Result<unknown, unknown>): boolean => Result.isSuccess(result)

describe('H-1: the copy of a keyed list reads its rows by captured functions', () => {
  it('A1: a row that lies once it is listed, with Set.prototype.has swapped, never gives a list holding one key twice', () => {
    const Row = Schema.Struct({ id: Int, n: Int })
    const Rows = Arr.keyed(Row, row => row.id)
    const State = Schema.Struct({ rows: Rows, n: Int })
    const T = Transition.make({
      state: State,
      input: Schema.Struct({ n: Int }),
      apply: ({ state, input }) => [Transition.set(state.n, input.n)],
    })
    const result = withSwap(
      Set.prototype,
      'has',
      () => () => false,
      arm => {
        let lying = false
        const row = new Proxy(
          { id: 2, n: 0 },
          {
            getOwnPropertyDescriptor: (target, key) => {
              if (lying) arm()
              const found = Reflect.getOwnPropertyDescriptor(target, key)
              return lying && key === 'id' && found !== undefined ? { ...found, value: 1 } : found
            },
            get: (target, key, receiver) =>
              lying && key === 'id' ? 1 : Reflect.get(target, key, receiver),
          },
        )
        // cast: the row is the attack, a proxy of a row the Schema admits
        const list = Keyed.make(Rows, [{ id: 1, n: 0 }, row as { id: number; n: number }])
        lying = true
        return Transition.step(T, { rows: list, n: 0 }, { n: 1 })
      },
    )
    expect(isSuccess(result)).toBe(false)
  })
})

describe('H-2, H-3: the rows a write added are found by captured functions', () => {
  const Row = Schema.Struct({ id: Int, qty: Int, max: Int }).check(
    Schema.makeFilter(row => row.qty <= row.max || 'qty above max'),
  )
  const Lines = Arr.keyed(Row, row => row.id)
  const State = Schema.Struct({ lines: Lines, p: Schema.Struct({ q: Int }), n: Int })
  const T = Transition.make({
    state: State,
    input: Schema.Struct({ id: Int, qty: Int, p: Schema.Struct({ q: Int }) }),
    apply: ({ state, input }) => [
      Transition.patch(state.lines, input.id, () => ({ qty: input.qty })),
    ],
  })
  const start = () =>
    Result.getOrThrow(
      Transition.step(
        T,
        {
          lines: Keyed.make(Lines, [
            { id: 1, qty: 0, max: 5 },
            { id: 2, qty: 0, max: 5 },
          ]),
          p: { q: 1 },
          n: 0,
        },
        { id: 2, qty: 1, p: { q: 1 } },
      ),
    ).state
  /** Array.prototype.push, swapped to drop a `[key, row]` whose row's `qty` is 99 or `'bad'`. */
  const dropping = (original: Function) =>
    function (this: Array<unknown>, ...items: Array<unknown>) {
      const first = items[0]
      const qty = Array.isArray(first) && first.length === 2 ? first[1]?.qty : undefined
      if (qty === 99 || qty === 'bad') return this.length
      return Reflect.apply(original, this, items)
    }

  it('B1: a patch that breaks the row filter is refused with push swapped by an input trap, and the list is not trusted after', () => {
    const s0 = start()
    const result = withSwap(Array.prototype, 'push', dropping, arm =>
      Transition.step(T, s0, { id: 1, qty: 99, p: trap(arm) as { q: number } }),
    )
    expect(isSuccess(result)).toBe(false)
  })

  it('G1: the step check refuses a bad row a write added, with push swapped by a trap, and after it', () => {
    const s0 = start()
    const bad = s0.lines.replace(1, { id: 1, qty: 99, max: 5 })
    if (bad instanceof Refusal) throw bad
    // cast: the trap is a proxy of a value its Schema admits
    const after = (p: object) => ({ lines: bad, p: p as { readonly q: number }, n: 0 })
    const step = withSwap(Array.prototype, 'push', dropping, arm =>
      stepCheckOf(State)(s0, after(trap(arm))),
    )
    expect([
      isSuccess(checkerOf(State)(after({ q: 1 }))),
      isSuccess(step),
      isSuccess(stepCheckOf(State)(s0, after({ q: 1 }))),
      isSuccess(Transition.step(T, after({ q: 1 }), { id: 2, qty: 2, p: { q: 1 } })),
    ]).toEqual([false, false, false, false])
  })

  it('D1: the lowered check refuses a bad row a write added, with push swapped by a trap', () => {
    const Plain = Arr.keyed(Schema.Struct({ id: Int, qty: Int }), row => row.id)
    const Flat = Schema.Struct({ p: Schema.Struct({ q: Int }), lines: Plain, n: Int })
    const s0 = Result.getOrThrow(
      Transition.step(
        Transition.make({
          state: Flat,
          input: Schema.Struct({ n: Int }),
          apply: ({ state, input }) => [Transition.set(state.n, input.n)],
        }),
        {
          p: { q: 1 },
          lines: Keyed.make(Plain, [
            { id: 1, qty: 0 },
            { id: 2, qty: 0 },
          ]),
          n: 0,
        },
        { n: 1 },
      ),
    ).state
    // cast: the bad row is the attack, a row its Schema refuses
    const bad = s0.lines.replace(1, { id: 1, qty: 'bad' } as never)
    if (bad instanceof Refusal) throw bad
    const check = Option.getOrThrow(portableCheck(checkOf(Flat)))
    const lowered = withSwap(Array.prototype, 'push', dropping, arm =>
      written([[check, []]], s0, { p: trap(arm), lines: bad, n: 0 }, [['p'], ['lines']]),
    )
    expect([isSuccess(checkerOf(Flat)({ p: { q: 1 }, lines: bad, n: 0 })), lowered.ok]).toEqual([
      false,
      false,
    ])
  })
})

describe('H-4, M-1: a refusal is known by its brand, and a step fails only with a Refused', () => {
  it("R1: the refusal classes are frozen, so no `Symbol.hasInstance` of a caller's lets a key no row may hold through", () => {
    expect([Refusal, Refusal.prototype, Refused, Refused.prototype].map(Object.isFrozen)).toEqual([
      true,
      true,
      true,
      true,
    ])
    expect(Reflect.defineProperty(Refusal, Symbol.hasInstance, { value: () => false })).toBe(false)
    const Rows = Arr.keyed(Schema.Struct({ id: Schema.String, n: Int }), row => row.id)
    expect(() => Keyed.make(Rows, [{ id: 'a\u0000b', n: 0 }])).toThrow(/NUL/)
  })

  it('C: with the shared none frozen at load, a step over Options gives a state or a Refused, and every check answers', () => {
    const State = Schema.Struct({ o: Schema.Option(Int), n: Int })
    const T = Transition.make({
      state: State,
      input: Schema.Struct({ n: Int }),
      apply: ({ state, input }) => [Transition.set(state.n, input.n)],
    })
    expect(Reflect.defineProperty(Option.none(), '_tag', { value: 'Some' })).toBe(false)
    const good = Transition.step(T, { o: Option.none(), n: 0 }, { n: 1 })
    // cast: the state is the attack, an Option its Schema refuses
    const bad = Transition.step(T, { o: Option.some('bad') as never, n: 0 }, { n: 1 })
    expect([
      Result.isSuccess(good),
      Result.isFailure(bad) && bad.failure instanceof Refused,
      isSuccess(stepCheckOf(State)(undefined, { o: Option.some('bad'), n: 0 })),
      isSuccess(checkerOf(State)({ o: Option.some('bad'), n: 0 })),
    ]).toEqual([true, true, false, false])
  })
})

describe('M-2: at a union the exact class wins', () => {
  class A extends Schema.Class<A>('U244A')({ a: Int }) {}
  class B extends A.extend<B>('U244B')({ b: Int }) {}
  it.each([
    ['Union([A, B])', Schema.Union([A, B])],
    ['Union([B, A])', Schema.Union([B, A])],
  ] as const)('U1, E3: a B at %s is admitted by every side, an A too', (_, U) => {
    const State = Schema.Struct({ x: U, n: Int })
    for (const x of [new B({ a: 1, b: 2 }), new A({ a: 1 })]) {
      const state = { x, n: 0 }
      expect([
        isSuccess(checkerOf(State)(state)),
        isSuccess(stepCheckOf(State)(undefined, state)),
        isSuccess(Schema.decodeUnknownResult(Schema.toType(State))(state)),
      ]).toEqual([true, true, true])
    }
  })
})

describe('M-3: an Error class follows Effect’s decode', () => {
  it('E2: a valid TaggedError is admitted by every side, its stack its own build’s', () => {
    class Er extends Schema.TaggedError<Er>()('E244', { a: Int }) {}
    const State = Schema.Struct({ x: Er, n: Int })
    const T = Transition.make({
      state: State,
      input: Schema.Struct({ n: Int }),
      apply: ({ state, input }) => [Transition.set(state.n, input.n)],
    })
    const state = { x: new Er({ a: 1 }), n: 0 }
    expect([
      isSuccess(checkerOf(State)(state)),
      isSuccess(stepCheckOf(State)(undefined, state)),
      isSuccess(Transition.step(T, state, { n: 1 })),
    ]).toEqual([true, true, true])
    // A field it does not declare is still refused.
    const extra = new Er({ a: 1 })
    Object.defineProperty(extra, 'z', { value: 1, enumerable: true })
    expect(isSuccess(checkerOf(State)({ x: extra, n: 0 }))).toBe(false)
  })
})
