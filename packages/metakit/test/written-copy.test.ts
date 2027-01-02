/**
 * Row 240: a check reads a copy it made of the caller's value, each part
 * once, and the copy is the state. The cases are the sixth soundness review
 * of W12 item 66 (`probe-240`): inherited getters at an `Option`, a union and
 * a list position (H-A), a frozen proxy that answers for a field its target
 * lacks (H-B), state kept where no property shows it (H-C), a value changed
 * and changed back within one check (H-D), a change during a later owner's
 * check (H-E), and values the freeze of row 239 broke (M-1, M-2). For each,
 * every side that admits gives a state the oracle admits, read again once
 * the check is done, and the caller's value is never frozen.
 */
import { BigDecimal, Chunk, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import { checkOf } from '../src/checkOf.js'
import { written } from '../src/loweredWritten.js'
import { stepCheckOf, stepCopyOf } from '../src/stepCheck.js'
import { Segment } from '../src/storedPath.js'
import { portableCheck } from '../src/valueCheck.js'
import { checkerOf, WholeFailure } from '../src/wholeCheck.js'
import { writtenStage } from '../src/writtenStage.js'

const Int = Schema.Int
const Positive = Int.check(Schema.isGreaterThan(0))

/** What each side gives of a state `make` builds afresh for it: the state it admitted, or none. */
const sides = (State: Schema.Top, make: () => unknown) => {
  const SetN = Transition.make({
    // cast: the Schemas here all hold `n`; the values are built at run time, as no type stands for them
    state: State as Schema.Codec<{ readonly n: number }>,
    input: Schema.Struct({ n: Int }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })
  const given: Record<string, Option.Option<unknown>> = {
    oracle: Result.getSuccess(checkerOf(State)(make())),
    step: Result.getSuccess(stepCheckOf(State)(undefined, make())),
    'Transition.step': Option.map(
      Result.getSuccess(Transition.step(SetN, make() as { readonly n: number }, { n: 1 })),
      ({ state }) => state,
    ),
  }
  Option.map(portableCheck(checkOf(State)), check => {
    const checked = written([[check, []]], undefined, make(), [])
    given['lowered'] = checked.ok ? Option.some(checked.state) : Option.none()
  })
  return given
}

/** The sides whose admitted state the oracle refuses, read again once every check is done. */
const unsound = (State: Schema.Top, make: () => unknown): ReadonlyArray<string> =>
  Object.entries(sides(State, make)).flatMap(([side, state]) =>
    Option.isSome(state) && Result.isFailure(checkerOf(State)(state.value)) ? [side] : [],
  )

/** Which sides admit. */
const admitting = (State: Schema.Top, make: () => unknown): ReadonlyArray<string> =>
  Object.entries(sides(State, make)).flatMap(([side, state]) =>
    Option.isSome(state) ? [side] : [],
  )

/** A getter that answers `good` for its first `n` runs, then `bad`. */
const flipping = (n: number, good: unknown, bad: unknown) => {
  let runs = 0
  return { get: () => (runs++ < n ? good : bad), runs: () => runs }
}

describe('H-A: a getter a value inherits at a declared position is refused, never run', () => {
  const fakeSome = (n: number) => {
    const { get, runs } = flipping(n, 1, -1)
    const middle = Object.create(Object.getPrototypeOf(Option.some(0)), {
      value: { get, enumerable: true },
    })
    return { value: Object.create(middle), runs }
  }

  it.each([
    ['an Option', Schema.Option(Positive), (v: unknown) => v],
    ['an Option in a union', Schema.NullOr(Schema.Option(Positive)), (v: unknown) => v],
    ['an Option in a list', Schema.Array(Schema.Option(Positive)), (v: unknown) => [v]],
  ] as const)('%s whose value is a prototype getter', (_, schema, place) => {
    for (const n of [1, 3]) {
      const State = Schema.Struct({ v: schema, n: Int })
      const made: Array<{ runs: () => number }> = []
      const make = () => {
        const some = fakeSome(n)
        made.push(some)
        return { v: place(some.value), n: 0 }
      }
      expect(admitting(State, make)).toEqual([])
      expect(made.every(each => each.runs() === 0)).toBe(true)
    }
  })

  it('a Schema.Class field a value under a union inherits from a getter', () => {
    class Item extends Schema.Class<Item>('Item240A')({ qty: Positive }) {}
    for (const schema of [Schema.NullOr(Item), Schema.Union([Item, Schema.String])]) {
      const State = Schema.Struct({ v: schema, n: Int })
      let runs = 0
      const make = () => {
        const { get } = flipping(4, 1, -1)
        const middle = Object.create(Item.prototype, {
          qty: { get: () => (runs++, get()), enumerable: true },
        })
        return { v: Object.create(middle), n: 0 }
      }
      expect(admitting(State, make)).toEqual([])
      expect(runs).toBe(0)
    }
  })

  it('an Option whose `_tag` is a getter that turns None into Some', () => {
    const State = Schema.Struct({ v: Schema.Option(Positive), n: Int })
    const make = () => {
      const { get } = flipping(2, 'None', 'Some')
      const middle = Object.create(Object.getPrototypeOf(Option.some(0)), {
        _tag: { get, enumerable: true },
        value: { value: -1, enumerable: true },
      })
      return { v: Object.create(middle), n: 0 }
    }
    expect(unsound(State, make)).toEqual([])
  })
})

describe('what a copy reads of an Option, a class instance and a polluted prototype', () => {
  it('an Option whose own `value` is a getter is refused, never run', () => {
    const State = Schema.Struct({ v: Schema.Option(Positive), n: Int })
    let runs = 0
    const make = () => ({
      v: Object.create(Object.getPrototypeOf(Option.some(0)), {
        value: { get: () => (runs++, 1), enumerable: true },
      }),
      n: 0,
    })
    expect(admitting(State, make)).toEqual([])
    expect(runs).toBe(0)
  })

  it('a Schema.Class instance is rebuilt through the class its place declares; a subclass there, or one under Schema.Unknown, is refused (row 243)', () => {
    class Base extends Schema.Class<Base>('Base240')({ qty: Positive }) {}
    class Sub extends Base.extend<Sub>('Sub240')({ label: Schema.String }) {}
    const State = Schema.Struct({ c: Base, u: Schema.Unknown, n: Int })
    const checked = checkerOf(State)({ c: new Base({ qty: 1 }), u: 0, n: 0 })
    if (Result.isFailure(checked)) throw new Error('the oracle refused')
    expect((checked.success as { readonly c: Base }).c instanceof Base).toBe(true)
    const refused = (state: unknown) => Result.getFailure(checkerOf(State)(state))
    expect(refused({ c: new Sub({ qty: 1, label: 'a' }), u: 0, n: 0 })).toEqual(
      Option.some(
        WholeFailure.Unreadable({
          at: [Segment.Field({ name: 'c' })],
          kind: 'an instance of Sub, a subclass of Base240, which its place does not declare',
        }),
      ),
    )
    expect(refused({ c: new Base({ qty: 1 }), u: new Base({ qty: 1 }), n: 0 })).toEqual(
      Option.some(
        WholeFailure.Unreadable({
          at: [Segment.Field({ name: 'u' })],
          kind: 'an instance of Base, which no copy rebuilds',
        }),
      ),
    )
  })

  it('a Schema.Class instance holding an own property its fields do not give is refused, named', () => {
    class Item extends Schema.Class<Item>('Item240M')({ qty: Positive }) {}
    const State = Schema.Struct({ c: Item, n: Int })
    const odd = Object.assign(new Item({ qty: 1 }), { extra: 1 })
    expect(checkerOf(State)({ c: odd, n: 0 })).toEqual(
      Result.fail(
        WholeFailure.Unreadable({
          at: [Segment.Field({ name: 'c' })],
          kind: 'an instance of Item whose own properties its fields do not rebuild',
        }),
      ),
    )
  })

  it('a declared field a copy would read through a getter on Object.prototype is refused, never run', () => {
    const State = Schema.Struct({
      v: Schema.Struct({ zz240: Schema.optionalKey(Positive) }),
      n: Int,
    })
    let runs = 0
    Object.defineProperty(Object.prototype, 'zz240', {
      get: () => (runs++, -1),
      configurable: true,
    })
    try {
      expect(checkerOf(State)({ v: {}, n: 0 })).toEqual(
        Result.fail(
          WholeFailure.Invalid({
            at: [Segment.Field({ name: 'v' }), Segment.Field({ name: 'zz240' })],
          }),
        ),
      )
      expect(runs).toBe(0)
    } finally {
      Reflect.deleteProperty(Object.prototype, 'zz240')
    }
  })
})

describe('H-B: a frozen proxy that answers for a field its target lacks', () => {
  const absent = (n: number) => {
    const { get } = flipping(n, 1, -1)
    return new Proxy(Object.freeze({}), {
      has: (target, key) => key === 'x' || Reflect.has(target, key),
      get: (target, key, receiver) => (key === 'x' ? get() : Reflect.get(target, key, receiver)),
    })
  }

  it('is read by its own properties: a required field it only claims is absent', () => {
    for (const n of [1, 4]) {
      const State = Schema.Struct({ v: Schema.Struct({ x: Positive }), n: Int })
      expect(admitting(State, () => ({ v: absent(n), n: 0 }))).toEqual([])
    }
  })

  it('an optional field it only claims is absent from the copy, which every side admits alike', () => {
    const State = Schema.Struct({ v: Schema.Struct({ x: Schema.optionalKey(Positive) }), n: Int })
    const given = sides(State, () => ({ v: absent(1), n: 0 }))
    for (const state of Object.values(given)) {
      expect(Option.map(state, each => (each as { readonly v: object }).v)).toEqual(Option.some({}))
    }
    expect(unsound(State, () => ({ v: absent(1), n: 0 }))).toEqual([])
  })
})

describe('H-C, H-D: state no freeze holds, changed (and changed back) while the value is read', () => {
  /** A frozen `{ x: 1 }` whose every trap counts, and runs `acts` at the counts they are set for. */
  const trapping = (acts: ReadonlyMap<number, () => void>) => {
    let hits = 0
    const tick = () => acts.get(++hits)?.()
    return new Proxy(Object.freeze({ x: 1 }), {
      get: (target, key, receiver) => (tick(), Reflect.get(target, key, receiver)),
      getOwnPropertyDescriptor: (target, key) => (
        tick(),
        Reflect.getOwnPropertyDescriptor(target, key)
      ),
      ownKeys: target => (tick(), Reflect.ownKeys(target)),
      has: (target, key) => (tick(), Reflect.has(target, key)),
      getPrototypeOf: target => (tick(), Reflect.getPrototypeOf(target)),
      isExtensible: target => (tick(), Reflect.isExtensible(target)),
    })
  }

  /** Every schedule of one change, or of a change and a change back, at trap runs up to 20. */
  const sweep = <V>(
    schema: Schema.Top,
    make: () => V,
    change: (v: V) => void,
    back?: (v: V) => void,
  ) => {
    const State = Schema.Struct({ v: schema, p: Schema.Struct({ x: Int }), n: Int })
    const found: Array<string> = []
    for (let a = 1; a <= 20; a++) {
      for (let b = back === undefined ? 0 : a + 1; b <= (back === undefined ? 0 : 20); b++) {
        const shown = unsound(State, () => {
          const v = make()
          const acts = new Map<number, () => void>([[a, () => change(v)]])
          if (back !== undefined) acts.set(b, () => back(v))
          return { v, p: trapping(acts), n: 0 }
        })
        if (shown.length > 0) found.push(`${a},${b}: ${shown.join(' ')}`)
      }
    }
    return found
  }
  const AfterEpoch = Schema.Date.check(Schema.isGreaterThanDate(new Date(0)))

  it('a Date changed once, and one changed to pass and back', () => {
    expect(
      sweep(
        AfterEpoch,
        () => new Date(1000),
        d => d.setTime(-1000),
      ),
    ).toEqual([])
    expect(
      sweep(
        AfterEpoch,
        () => new Date(-1000),
        d => d.setTime(1000),
        d => d.setTime(-1000),
      ),
    ).toEqual([])
  })

  it("a typed array's bytes changed to pass and back", () => {
    const FirstPositive = Schema.Uint8Array.check(
      Schema.makeFilter(bytes => (bytes[0]! > 0 ? undefined : 'first byte not positive')),
    )
    const bytes = (v: Uint8Array, to: number) => {
      v[0] = to
    }
    expect(
      sweep(
        FirstPositive,
        () => new Uint8Array([0]),
        v => bytes(v, 1),
        v => bytes(v, 0),
      ),
    ).toEqual([])
  })

  it('a URL, search parameters and a #private field', () => {
    const Https = Schema.URL.check(
      Schema.makeFilter(url => (url.protocol === 'https:' ? undefined : 'not https')),
    )
    expect(
      sweep(
        Https,
        () => new URL('https://a.example/'),
        url => (url.href = 'http://a.example/'),
      ),
    ).toEqual([])
    const HasQ = Schema.URLSearchParams.check(
      Schema.makeFilter(params => (params.has('q') ? undefined : 'no q')),
    )
    expect(
      sweep(
        HasQ,
        () => new URLSearchParams('q=1'),
        params => params.delete('q'),
      ),
    ).toEqual([])
    class Counter extends Schema.Class<Counter>('Counter240C')({ x: Int }) {
      #bumps = 0
      bump(): void {
        this.#bumps++
      }
      fresh(): boolean {
        return this.#bumps === 0
      }
    }
    const Fresh = Counter.check(
      Schema.makeFilter(counter => (counter.fresh() ? undefined : 'not fresh')),
    )
    expect(
      sweep(
        Fresh,
        () => new Counter({ x: 1 }),
        counter => counter.bump(),
      ),
    ).toEqual([])
  })
})

describe('a value of a kind a state does not hold is refused at its place, named', () => {
  it('a Date with an own `getTime`', () => {
    const State = Schema.Struct({ v: Schema.Date, n: Int })
    const make = () => ({ v: Object.assign(new Date(1000), { getTime: () => 1000 }), n: 0 })
    expect(admitting(State, make)).toEqual([])
    expect(checkerOf(State)(make())).toEqual(
      Result.fail(
        WholeFailure.Invalid({
          at: [Segment.Field({ name: 'v' }), Segment.Key({ key: 'getTime' })],
        }),
      ),
    )
  })

  it('an Error under Schema.Unknown (decided: refused, as no copy rebuilds its stack)', () => {
    const State = Schema.Struct({ e: Schema.Unknown, n: Int })
    expect(checkerOf(State)({ e: new Error('x'), n: 0 })).toEqual(
      Result.fail(
        WholeFailure.Unreadable({ at: [Segment.Field({ name: 'e' })], kind: 'an Error' }),
      ),
    )
  })

  it('an instance of a class its Schema does not declare', () => {
    class Thing {}
    const State = Schema.Struct({ u: Schema.Unknown, n: Int })
    const checked = checkerOf(State)({ u: new Thing(), n: 0 })
    expect(Result.isFailure(checked) && checked.failure._tag).toBe('Unreadable')
  })
})

describe('M-1, M-2: values the check does not own are never frozen, so they keep working', () => {
  it('a BigDecimal and a global RegExp, and a concatenated Chunk, refused unread as no copy rebuilds it', () => {
    const State = Schema.Struct({ d: Schema.BigDecimal, u: Schema.Unknown, n: Int })
    const SetN = Transition.make({
      state: State,
      input: Schema.Struct({ n: Int }),
      apply: ({ state, input }) => [Transition.set(state.n, input.n)],
    })
    const d = BigDecimal.fromStringUnsafe('1.50')
    const pattern = /a/g
    const chunk = Chunk.appendAll(Chunk.make(1), Chunk.make(2))
    const refused = Transition.step(SetN, { d, u: { pattern, chunk }, n: 0 }, { n: 1 })
    expect(Result.isFailure(refused) && refused.failure.why._tag).toBe('Unreadable')
    const stepped = Transition.step(SetN, { d, u: { pattern }, n: 0 }, { n: 1 })
    if (Result.isFailure(stepped)) throw new Error(stepped.failure.reason)
    expect([Object.isFrozen(d), Object.isFrozen(pattern), Object.isFrozen(chunk)]).toEqual([
      false,
      false,
      false,
    ])
    expect(BigDecimal.format(BigDecimal.normalize(stepped.success.state.d))).toBe('1.5')
    expect(pattern.test('a') && pattern.lastIndex).toBe(1)
    expect(Chunk.toReadonlyArray(chunk)).toEqual([1, 2])
    const again = Transition.step(SetN, stepped.success.state, { n: 2 })
    expect(Result.isSuccess(again)).toBe(true)
  })
})

describe('H-E: a later owner checks the copy an earlier owner made', () => {
  it("a trap that runs during the first owner's read reaches neither owner", () => {
    const Child = Schema.Struct({ q: Positive, p: Schema.Struct({ x: Int }) })
    const Root = Schema.Struct({
      c: Schema.Struct({ q: Int, p: Schema.Struct({ x: Int }) }),
      n: Int,
    })
    const stage = writtenStage([
      { at: [], check: stepCheckOf(Root), copy: stepCopyOf(Root) },
      { at: ['c'], check: stepCheckOf(Child), copy: stepCopyOf(Child) },
    ])
    for (let k = 1; k <= 12; k++) {
      let hits = 0
      const c = { q: 1, p: {} as object }
      c.p = new Proxy(Object.freeze({ x: 1 }), {
        getOwnPropertyDescriptor: (target, key) => {
          if (++hits === k) c.q = -1
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      })
      const checked = stage.check(undefined, { c, n: 0 }, [])
      if (Result.isFailure(checked)) continue
      const state = checked.success as { readonly c: unknown }
      expect(Result.isSuccess(checkerOf(Root)(state))).toBe(true)
      expect(Result.isSuccess(checkerOf(Child)(state.c))).toBe(true)
    }
  })

  it('the lowered check of two owners checks one copy', () => {
    const Child = Schema.Struct({ q: Positive })
    const Root = Schema.Struct({ c: Schema.Struct({ q: Int }), n: Int })
    const owners = [
      [Option.getOrThrow(portableCheck(checkOf(Root))), []],
      [Option.getOrThrow(portableCheck(checkOf(Child))), ['c']],
    ] as const
    const c = { q: 1 }
    const checked = written(owners, undefined, { c, n: 0 }, [])
    if (!checked.ok) throw new Error('the lowered check refused')
    c.q = -1
    expect(checked.state).toEqual({ c: { q: 1 }, n: 0 })
  })
})
