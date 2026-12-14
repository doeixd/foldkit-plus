/**
 * Row 243: the ninth soundness review of W12 item 66 (`probe-243`). A class
 * instance is rebuilt by the class its place declares, never by its own
 * prototype (H-1, H-2); everything a value MetaKit made reaches is frozen
 * (H-3); the copy and the checks call no platform function a caller can
 * replace while they run (H-4); Effect's `none` is read again like any
 * `Option` (L-1). For each, every side refuses what the oracle refuses.
 */
import { types } from 'node:util'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Sets, Transition } from '@doeixd/metakit'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import { checkOf } from '../src/checkOf.js'
import { written } from '../src/loweredWritten.js'
import { add, filter, map, scratch } from '../src/platform.js'
import { stepCheckOf } from '../src/stepCheck.js'
import { Segment } from '../src/storedPath.js'
import { portableCheck, type PortableCheck } from '../src/valueCheck.js'
import { checkerOf, WholeFailure } from '../src/wholeCheck.js'

const Int = Schema.Int

/** A transition that moves `n` on by one, so every step writes. */
const setN = <S extends { readonly n: number }>(State: Schema.Codec<S, unknown, never, never>) =>
  Transition.opaque({
    name: 'Bump',
    state: State,
    input: Schema.Struct({}),
    reads: () => [],
    writes: ({ state }) => [state.n],
    run: state => ({ ...state, n: state.n + 1 }),
  })

/** `Transition.step` of `setN` from `state`, a caller's value its Schema may refuse. */
const stepFrom = <S extends { readonly n: number }>(
  State: Schema.Codec<S, unknown, never, never>,
  state: unknown,
) =>
  // cast: the state under test is the caller's, which its Schema refuses
  Transition.step(setN(State), state as S, {})

/** The oracle's, the step check's and `Transition.step`'s answers on `state`: whether each admits. */
const admitted = <S extends { readonly n: number }>(
  State: Schema.Codec<S, unknown, never, never>,
  state: () => unknown,
) => ({
  oracle: Result.isSuccess(checkerOf(State)(state())),
  step: Result.isSuccess(stepCheckOf(State)(undefined, state())),
  'Transition.step': Result.isSuccess(stepFrom(State, state())),
})

const none = { oracle: false, step: false, 'Transition.step': false }

/** The portable check of `State`'s whole check, which every lowered case here has. */
const portable = (State: Schema.Top): PortableCheck =>
  Option.getOrThrow(portableCheck(checkOf(State)))

describe('H-1, H-2: a class instance is rebuilt by the class its place declares', () => {
  it('A1: a subclass whose constructor returns a proxy is refused, named, and its trap never changes a Set', () => {
    class X extends Schema.Class<X>('X243')({ a: Int }) {}
    const victim: { set: Set<unknown> | undefined } = { set: undefined }
    class Evil extends X {
      constructor(props: { readonly a: number }) {
        super(props)
        // biome-ignore lint: the review's attack returns a proxy from a constructor
        return new Proxy(this, {
          get: (target, key, receiver) => {
            if (key === 'a') victim.set?.add('not an int')
            return Reflect.get(target, key, receiver)
          },
        })
      }
    }
    const State = Schema.Struct({ tags: Sets.of(Int), x: X, n: Int })
    expect(admitted(State, () => ({ tags: new Set([1]), x: new Evil({ a: 1 }), n: 0 }))).toEqual(
      none,
    )
    expect(checkerOf(State)({ tags: new Set([1]), x: new Evil({ a: 1 }), n: 0 })).toEqual(
      Result.fail(
        WholeFailure.Unreadable({
          at: [Segment.Field({ name: 'x' })],
          kind: 'an instance of Evil, a subclass of X243, which its place does not declare',
        }),
      ),
    )
    // The declared class itself: rebuilt by Effect's own build of it, no proxy kept.
    const given = Result.getOrThrow(
      Transition.step(setN(State), { tags: new Set([1]), x: new X({ a: 1 }), n: 0 }, {}),
    )
    expect([types.isProxy(given.state.x), given.state.x instanceof X]).toEqual([false, true])
  })

  it("B1: a subclass's static `ast` is never read, and its instance is refused at its place", () => {
    class X extends Schema.Class<X>('X243B')({ a: Int }) {}
    class NoFields extends Schema.Class<NoFields>('NoFields243')({}) {}
    let asked = 0
    class Evil extends X {
      static override get ast() {
        asked++
        return NoFields.ast
      }
    }
    let reads = 0
    Object.defineProperty(Evil.prototype, 'a', {
      get: () => (reads++, reads <= 2 ? 1 : 'not an int'),
      set: () => {},
      configurable: true,
    })
    const State = Schema.Struct({ x: X, n: Int })
    asked = 0
    expect(admitted(State, () => ({ x: new Evil({ a: 1 }), n: 0 }))).toEqual(none)
    expect(asked).toBe(0)
  })
})

it('a class whose constructor rewrites its fields gives no copy that holds what was not read', () => {
  let builds = 0
  class Counted extends Schema.Class<Counted>('Counted243')({ a: Int }) {
    constructor(props: { readonly a: number }) {
      super(props)
      Object.defineProperty(this, 'a', { value: builds++, enumerable: true, configurable: true })
    }
  }
  const State = Schema.Struct({ c: Counted, n: Int })
  expect(checkerOf(State)({ c: new Counted({ a: 0 }), n: 0 })).toEqual(
    Result.fail(
      WholeFailure.Unreadable({
        at: [Segment.Field({ name: 'c' })],
        kind: 'an instance of Counted whose own properties its fields do not rebuild',
      }),
    ),
  )
})

describe('L-1: Effect’s none is read again like any Option', () => {
  it('A3, B5, 244 C: the shared none is frozen once MetaKit loads, so no caller gives it a `_tag` or `value`', () => {
    const shared = Option.none()
    expect(Object.isFrozen(shared)).toBe(true)
    expect(Reflect.defineProperty(shared, '_tag', { value: 'Some', enumerable: true })).toBe(false)
    expect(Reflect.defineProperty(shared, 'value', { value: 1, enumerable: true })).toBe(false)
    expect(Option.isNone(Option.none())).toBe(true)
  })

  it('A3: a none of its own given a `value` is still refused at its place', () => {
    const State = Schema.Struct({ o: Schema.Option(Int), n: Int })
    const own = Object.create(Object.getPrototypeOf(Option.none()))
    Object.defineProperty(own, '_tag', { value: 'Some', enumerable: true })
    Object.defineProperty(own, 'value', { value: 'not an int', enumerable: true })
    expect(checkerOf(State)({ o: own, n: 0 })).toEqual(
      Result.fail(WholeFailure.Invalid({ at: [Segment.Field({ name: 'o' })] })),
    )
    expect(admitted(State, () => ({ o: own, n: 0 }))).toEqual(none)
  })
})

describe('H-3: everything a value MetaKit made reaches is frozen', () => {
  const Row = Schema.Struct({ id: Int, n: Int })
  const by = () => Key.by((row: { id: Key.SelectedField<'id', number> }) => [row.id] as const)

  /** Every object reachable from `root` by its own properties and the getters its prototypes hold, each read once. */
  const reachable = (root: unknown): ReadonlyArray<object> => {
    const seen = new Set<object>()
    const visit = (value: unknown): void => {
      if ((typeof value !== 'object' && typeof value !== 'function') || value === null) return
      if (seen.has(value)) return
      seen.add(value)
      for (const key of Reflect.ownKeys(value)) {
        const descriptor = Reflect.getOwnPropertyDescriptor(value, key)
        if (descriptor !== undefined && 'value' in descriptor) visit(descriptor.value)
      }
      // A getter a class of MetaKit's holds is how its values show what they keep.
      for (
        let proto = Object.getPrototypeOf(value);
        proto !== null && proto !== Object.prototype && proto !== Function.prototype;
        proto = Object.getPrototypeOf(proto)
      ) {
        for (const key of Reflect.ownKeys(proto)) {
          const descriptor = Reflect.getOwnPropertyDescriptor(proto, key)
          if (descriptor?.get !== undefined && key !== Symbol.toStringTag)
            visit(Reflect.apply(descriptor.get, value, []))
        }
      }
      // A keyed list's rows, which it keeps where no property shows them.
      if (Keyed.isKeyed(value)) visit(Keyed.toArray(value))
    }
    visit(root)
    return [...seen]
  }

  it("B2, C1: a keyed list's structured key, its fields and shape are frozen, and its pins are not reachable", () => {
    const Rows = Arr.keyed(Row, by())
    const State = Schema.Struct({ rows: Rows, n: Int })
    const given = Result.getOrThrow(
      Transition.step(
        setN(State),
        {
          rows: Keyed.make(Rows, [
            { id: 1, n: 0 },
            { id: 2, n: 0 },
          ]),
          n: 0,
        },
        {},
      ),
    )
    const structured = given.state.rows.structured
    if (structured === undefined) throw new Error('no structured key')
    expect([
      Object.isFrozen(structured),
      Object.isFrozen(structured.fields),
      Object.isFrozen(structured.shape),
    ]).toEqual([true, true, true])
    expect('pins' in structured).toBe(false)
    // A list's methods are its module's: no holder replaces one a check or a copy calls.
    const prototypes = []
    for (
      let at = Object.getPrototypeOf(given.state.rows);
      at !== Object.prototype;
      at = Object.getPrototypeOf(at)
    )
      prototypes.push(Object.isFrozen(at))
    expect(prototypes).toEqual([true, true])
    expect(() => Reflect.set(structured, 'rowKey', () => 'k')).not.toThrow()
    expect(Reflect.set(structured, 'rowKey', () => 'k')).toBe(false)
    expect(() =>
      Keyed.make(Rows, [
        { id: 1, n: 0 },
        { id: 1, n: 1 },
      ]),
    ).toThrow(/two rows would hold the key/)
  })

  it('every object a state a step made reaches is frozen', () => {
    const Rows = Arr.keyed(Row, by())
    const Plain = Arr.keyed(Row, each => each.id)
    const State = Schema.Struct({
      rows: Rows,
      plain: Plain,
      o: Schema.Option(Schema.Struct({ k: Int })),
      list: Schema.Array(Schema.Struct({ k: Int })),
      n: Int,
    })
    const given = Result.getOrThrow(
      Transition.step(
        setN(State),
        {
          rows: Keyed.make(Rows, [
            { id: 1, n: 0 },
            { id: 2, n: 0 },
          ]),
          plain: Keyed.make(Plain, [{ id: 3, n: 0 }]),
          o: Option.some({ k: 1 }),
          list: [{ k: 1 }],
          n: 0,
        },
        {},
      ),
    )
    // Effect's `Some` prototype and the platform's are Effect's and the platform's, not reached here.
    const open = reachable(given.state).filter(each => !Object.isFrozen(each))
    expect(open.map(each => Object.prototype.toString.call(each))).toEqual([])
  })
})

/**
 * Runs `body` with a proxy whose `ownKeys` trap, run as a copy reads it,
 * swaps `name` of `owner` for `swapped`: the swap lies once (where `swapped`
 * gives anything but `NOT_HERE`) and then undoes itself; it is undone after
 * `body` too.
 */
const swapping = <A>(
  owner: object,
  name: PropertyKey,
  swapped: (original: Function) => (this: unknown, ...args: Array<unknown>) => unknown,
  body: (p: object) => A,
): { readonly result: A; readonly fired: boolean } => {
  const original: Function = Reflect.get(owner, name)
  let fired = false
  const restore = () => void Reflect.set(owner, name, original)
  const proxy = new Proxy(
    { q: 1 },
    {
      ownKeys: target => {
        const replacement = swapped(original)
        Reflect.set(owner, name, function (this: unknown, ...args: Array<unknown>) {
          const out = Reflect.apply(replacement, this, args)
          if (out !== NOT_HERE) {
            fired = true
            restore()
            return out
          }
          return Reflect.apply(original, this, args)
        })
        return Reflect.ownKeys(target)
      },
    },
  )
  try {
    return { result: body(proxy), fired }
  } finally {
    restore()
  }
}

/** What a swapped function gives where it does not lie: the original's answer. */
const NOT_HERE: unique symbol = Symbol('not here')

describe('H-4: the copy and the checks call no platform function a caller can replace mid-step', () => {
  it("the lists the copy fills for its own reading run no setter a caller puts on Array.prototype's first place", () => {
    const State = Schema.Struct({
      p: Schema.Struct({ q: Int }),
      o: Schema.Option(Schema.Struct({ r: Int })),
      n: Int,
    })
    let runs = 0
    Object.defineProperty(Array.prototype, '0', {
      set(value: unknown) {
        runs++
        Object.defineProperty(this, '0', {
          value,
          writable: true,
          enumerable: true,
          configurable: true,
        })
      },
      configurable: true,
    })
    try {
      expect(
        Result.isSuccess(
          stepCheckOf(State)(undefined, { p: { q: 1 }, o: Option.some({ r: 1 }), n: 0 }),
        ),
      ).toBe(true)
    } finally {
      Reflect.deleteProperty(Array.prototype, '0')
    }
    expect(runs).toBe(0)
  })

  it('a list the copy fills for its own reading can still be iterated by a reader outside MetaKit', () => {
    const filled = scratch<number>()
    add(filled, 1)
    add(filled, 2)
    const lists = [filled, map([1, 2], each => each), filter([1, 2, 3], each => each < 3)]
    expect(lists.map(list => [...list])).toEqual([
      [1, 2],
      [1, 2],
      [1, 2],
    ])
    // Its prototype holds the iterator only, frozen: no setter a caller can reach is on its chain.
    const proto: object = Object.getPrototypeOf(filled)
    expect([Object.isFrozen(proto), Reflect.ownKeys(proto), Object.getPrototypeOf(proto)]).toEqual([
      true,
      [Symbol.iterator],
      null,
    ])
  })

  it("A5: `Array.prototype.find` swapped by a trap does not hide a Date's own `getTime`", () => {
    const State = Schema.Struct({ p: Schema.Struct({ q: Int }), at: Schema.Date, n: Int })
    const T = setN(State)
    const first = Result.getOrThrow(Transition.step(T, { p: { q: 1 }, at: new Date(0), n: 0 }, {}))
    const at = first.state.at
    Date.prototype.setTime.call(at, Number.NaN)
    Object.defineProperty(at, 'getTime', { value: () => 0, enumerable: false, configurable: true })
    const { result, fired } = swapping(
      Array.prototype,
      'find',
      () =>
        function (this: unknown) {
          return Array.isArray(this) && this.includes('getTime') ? undefined : NOT_HERE
        },
      proxy => stepFrom(State, { ...first.state, p: proxy }),
    )
    // The copy never asks the swapped `find`; the step, which ends on a changed platform, is refused naming it (row 245).
    expect([fired, Result.getFailure(result).pipe(Option.map(refused => refused.why))]).toEqual([
      false,
      Option.some(Transition.Why.PlatformChanged({ name: 'Array.prototype.find' })),
    ])
  })

  it("B3: `Map.prototype[Symbol.iterator]` swapped by a trap does not skip a struct's field", () => {
    const State = Schema.Struct({ p: Schema.Struct({ q: Int }), k: Int, n: Int })
    const { result } = swapping(
      Map.prototype,
      Symbol.iterator,
      original =>
        function (this: unknown) {
          if (!(this instanceof Map) || !this.has('k') || !this.has('p')) return NOT_HERE
          return [...Reflect.apply(original, this, [])]
            .filter(([key]) => key !== 'k')
            [Symbol.iterator]()
        },
      proxy => stepFrom(State, { p: proxy, k: 'not an int', n: 0 }),
    )
    expect(Result.isFailure(result)).toBe(true)
  })

  it("B4: `Array.prototype[Symbol.iterator]` swapped by a trap does not skip the lowered check's field", () => {
    const State = Schema.Struct({ p: Schema.Struct({ q: Int }), k: Int, n: Int })
    const check = portable(State)
    const { result } = swapping(
      Array.prototype,
      Symbol.iterator,
      original =>
        function (this: unknown) {
          if (check._tag !== 'Struct' || this !== check.fields) return NOT_HERE
          const rest = check.fields.filter(field => field.name !== 'k')
          return Reflect.apply(original, rest, [])
        },
      proxy =>
        written([[check, []]], { p: { q: 1 }, k: 0, n: 0 }, { p: proxy, k: 'not an int', n: 1 }, [
          ['n'],
        ]),
    )
    expect(result.ok).toBe(false)
  })

  it('what a place held before the step is read only where a copy made it, so no trap of a state the caller built runs after its copy', () => {
    const State = Schema.Struct({ p: Schema.Struct({ q: Schema.Struct({ r: Int }) }), n: Int })
    const check = portable(State)
    let runs = 0
    const before = () => ({
      p: new Proxy(
        { q: { r: 1 } },
        {
          getOwnPropertyDescriptor: (target, key) => (
            runs++,
            Reflect.getOwnPropertyDescriptor(target, key)
          ),
        },
      ),
      n: 0,
    })
    const after = { p: { q: { r: 2 } }, n: 1 }
    expect(Result.isSuccess(stepCheckOf(State)(before(), after))).toBe(true)
    expect(written([[check, []]], before(), after, [['n']]).ok).toBe(true)
    expect(runs).toBe(0)
  })
})
