/**
 * Row 241: a part of a state is trusted as it is only where MetaKit made it
 * and nothing that reaches it can change it or what its check reads. The
 * cases are the seventh soundness review of W12 item 66 (`probe-241`): a
 * built-in a step gave whose prototype the caller swaps (H-1), a
 * `BigDecimal` on a prototype the caller chose or whose fields it rewrote
 * (H-2), a class instance whose `#private` state its own method changes
 * (H-3), a global replaced after MetaKit loaded (M-1), and where each side
 * names a getter an `Option` holds (L-2). For each, every side that admits
 * gives a state the oracle admits once the caller's code stops lying.
 */
import { BigDecimal, Option, Predicate, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Sets, Transition } from '@doeixd/metakit'
import { checkOf } from '../src/checkOf.js'
import { written } from '../src/loweredWritten.js'
import { stepCheckOf } from '../src/stepCheck.js'
import { Segment } from '../src/storedPath.js'
import { portableCheck } from '../src/valueCheck.js'
import { checkerOf, WholeFailure } from '../src/wholeCheck.js'

const Int = Schema.Int

/** A switch the caller's code reads: it lies while on. */
const lie = () => {
  const live = { on: true }
  return { live, stop: () => void (live.on = false) }
}

interface State {
  readonly v: unknown
  readonly n: number
}

const isState = (value: unknown): value is State =>
  Predicate.isObject(value) && typeof Reflect.get(value, 'n') === 'number'

/** The object a state holds at `v`, which a caller holding the state can change in place. */
const held = (state: State): object => {
  if (!Predicate.isObject(state.v)) throw new Error('no object at v')
  return state.v
}

/** Each side's check of `next` from `before` (a state that side gave, or none): the state it gave, or none. */
const sides = (Shape: Schema.Top) => {
  const StateOf = Schema.Struct({ v: Shape, n: Int })
  const SetN = Transition.make({
    state: StateOf,
    input: Schema.Struct({ n: Int }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })
  const portable = portableCheck(checkOf(StateOf))
  const given = (outcome: Option.Option<unknown>) => Option.filter(outcome, isState)
  const checks: Record<string, (before: unknown, next: State) => Option.Option<State>> = {
    oracle: (_, next) => given(Result.getSuccess(checkerOf(StateOf)(next))),
    step: (before, next) =>
      given(Result.getSuccess(stepCheckOf(StateOf)(before, { ...next, n: next.n + 1 }))),
    'Transition.step': (_, next) =>
      given(
        Option.map(
          Result.getSuccess(Transition.step(SetN, next, { n: next.n + 1 })),
          each => each.state,
        ),
      ),
  }
  Option.map(portable, check => {
    checks['lowered'] = (before, next) => {
      const checked = written([[check, []]], before, { ...next, n: next.n + 1 }, [])
      return given(checked.ok ? Option.some(checked.state) : Option.none())
    }
  })
  return { oracle: checkerOf(StateOf), checks }
}

/**
 * The sides that admit a state the oracle refuses once `stop` ends the lie:
 * each side checks `start` once, `spoil` changes the state it gave in place
 * (as a caller holding it can), and the side checks that state again.
 */
const unsound = (
  Shape: Schema.Top,
  start: () => State,
  spoil: (given: State) => void,
  stop: () => void = () => {},
): ReadonlyArray<string> => {
  const { oracle, checks } = sides(Shape)
  const admitted: Array<readonly [string, State]> = []
  for (const [name, check] of Object.entries(checks)) {
    const first = check(undefined, start())
    if (Option.isNone(first)) throw new Error(`${name} refused the start`)
    spoil(first.value)
    Option.map(check(first.value, first.value), state => admitted.push([name, state]))
  }
  stop()
  return admitted.flatMap(([name, state]) => (Result.isFailure(oracle(state)) ? [name] : []))
}

/** The sides that admit `start`, giving a state the oracle refuses once `stop` ends the lie. */
const unsoundAtStart = (Shape: Schema.Top, start: () => State, stop: () => void) => {
  const { oracle, checks } = sides(Shape)
  const admitted = Object.entries(checks).flatMap(([name, check]) =>
    Option.toArray(Option.map(check(undefined, start()), state => [name, state] as const)),
  )
  stop()
  return admitted.flatMap(([name, state]) => (Result.isFailure(oracle(state)) ? [name] : []))
}

describe('H-1: a built-in a step gave, its prototype swapped for one that lies', () => {
  it('a Date', () => {
    const { live, stop } = lie()
    const spoil = (given: State) => {
      Reflect.apply(Date.prototype.setTime, held(given), [NaN])
      Object.setPrototypeOf(
        held(given),
        Object.create(Date.prototype, { getTime: { value: () => (live.on ? 0 : NaN) } }),
      )
    }
    expect(unsound(Schema.Date, () => ({ v: new Date(0), n: 0 }), spoil, stop)).toEqual([])
  })

  it('a Set, on every side, the lowered one included', () => {
    const { live, stop } = lie()
    const spoil = (given: State) => {
      const set = held(given)
      Reflect.apply(Set.prototype.add, set, ['not an int'])
      const values = function (this: Set<unknown>) {
        return (live.on ? [1] : [...Set.prototype.values.call(this)]).values()
      }
      Object.setPrototypeOf(
        set,
        Object.create(Set.prototype, {
          [Symbol.iterator]: { value: values },
          values: { value: values },
          size: { get: () => (live.on ? 1 : 2) },
          has: { value: (x: unknown) => (live.on ? x === 1 : true) },
        }),
      )
    }
    expect(Object.keys(sides(Sets.of(Int)).checks)).toContain('lowered')
    expect(unsound(Sets.of(Int), () => ({ v: new Set([1]), n: 0 }), spoil, stop)).toEqual([])
  })

  it('a Map', () => {
    const { live, stop } = lie()
    const spoil = (given: State) => {
      const map = held(given)
      Reflect.apply(Map.prototype.set, map, ['b', 'not an int'])
      const entries = function (this: Map<unknown, unknown>) {
        return (live.on ? [['a', 1]] : [...Map.prototype.entries.call(this)]).values()
      }
      Object.setPrototypeOf(
        map,
        Object.create(Map.prototype, {
          [Symbol.iterator]: { value: entries },
          entries: { value: entries },
          size: { get: () => (live.on ? 1 : 2) },
        }),
      )
    }
    const Shape = Schema.ReadonlyMap(Schema.String, Int)
    expect(unsound(Shape, () => ({ v: new Map([['a', 1]]), n: 0 }), spoil, stop)).toEqual([])
  })

  it('a typed array under the prototype of another kind is refused, not converted', () => {
    const start = () => ({
      v: Object.setPrototypeOf(new Uint8Array([1, 2]), Int16Array.prototype),
      n: 0,
    })
    const admitting = Object.entries(sides(Schema.Unknown).checks).flatMap(([name, check]) =>
      Option.isSome(check(undefined, start())) ? [name] : [],
    )
    expect(admitting).toEqual([])
  })

  it('a RegExp a step gave whose lastIndex a match moved is given with none, as the oracle reads it', () => {
    const Unmoved = Schema.RegExp.check(Schema.makeFilter((r: RegExp) => r.lastIndex === 0))
    const step = sides(Unmoved).checks['step']!
    const first = Option.getOrThrow(step(undefined, { v: /a/g, n: 0 }))
    Reflect.set(held(first), 'lastIndex', 1)
    expect(Option.map(step(first, first), each => Reflect.get(held(each), 'lastIndex'))).toEqual(
      Option.some(0),
    )
  })

  it('a step from a state a step gave gives back the Date it holds, read again, not trusted', () => {
    const step = sides(Schema.Date).checks['Transition.step']!
    const first = Option.getOrThrow(step(undefined, { v: new Date(5), n: 0 }))
    expect(Option.map(step(first, first), each => each.v)).toEqual(Option.some(first.v))
    expect(Option.getOrThrow(step(first, first)).v).toBe(first.v)
  })
})

describe("H-2: a BigDecimal is rebuilt on Effect's own prototype at every check", () => {
  const Whole = Schema.BigDecimal.check(
    Schema.makeFilter((d: BigDecimal.BigDecimal) => BigDecimal.isInteger(d)),
  )
  const effectProto: object = Object.getPrototypeOf(BigDecimal.make(0n, 0))
  /** A 1.5 on `proto`, its value and scale own data as Effect makes them. */
  const onePointFive = (proto: object): object => {
    const real = BigDecimal.fromNumberUnsafe(1.5)
    return Object.assign(Object.create(proto), { value: real.value, scale: real.scale })
  }

  it('on a proxy prototype that claims to be one only while it is checked', () => {
    const { live, stop } = lie()
    const proto = new Proxy(effectProto, {
      has: (target, key) => (key === '~effect/BigDecimal' ? live.on : Reflect.has(target, key)),
    })
    const start = () => ({ v: onePointFive(proto), n: 0 })
    expect(unsoundAtStart(Schema.BigDecimal, start, stop)).toEqual([])
  })

  it('on a prototype whose cached normalized form says 2', () => {
    const { live, stop } = lie()
    const fake = BigDecimal.fromNumberUnsafe(2)
    const proto = Object.create(effectProto, {
      '~effect/BigDecimal': { value: Reflect.get(effectProto, '~effect/BigDecimal') },
      normalized: { get: () => (live.on ? fake : undefined), set: () => {} },
    })
    expect(unsoundAtStart(Whole, () => ({ v: onePointFive(proto), n: 0 }), stop)).toEqual([])
  })

  it('a copy a step gave cannot have its value, scale or cached normalized form rewritten (row 242: it is frozen)', () => {
    const spoil = (given: State) => {
      const d = held(given)
      return [
        Reflect.set(d, 'value', 15n),
        Reflect.set(d, 'scale', 1),
        Reflect.set(d, 'normalized', BigDecimal.fromNumberUnsafe(2)),
      ]
    }
    expect(unsound(Whole, () => ({ v: BigDecimal.make(2n, 0), n: 0 }), spoil)).toEqual([])
    const step = sides(Whole).checks['step']!
    const first = Option.getOrThrow(step(undefined, { v: BigDecimal.make(2n, 0), n: 0 }))
    expect(spoil(first)).toEqual([false, false, false])
    expect(Option.getOrThrow(step(first, first)).v).toBe(first.v)
  })

  it("the copy holds Effect's prototype and its value, and a step from it keeps working", () => {
    const step = sides(Schema.BigDecimal).checks['Transition.step']!
    const first = Option.getOrThrow(step(undefined, { v: BigDecimal.make(15n, 1), n: 0 }))
    expect(Object.getPrototypeOf(first.v)).toBe(effectProto)
    expect(BigDecimal.isBigDecimal(first.v) && BigDecimal.format(first.v)).toBe('1.5')
    expect(Option.isSome(step(first, first))).toBe(true)
  })
})

describe('H-3: a class instance is never trusted, as its methods reach what no freeze does', () => {
  it('a #private field its own method changes after a step gave it', () => {
    class Counter extends Schema.Class<Counter>('Counter241')({ x: Int }) {
      #used = 0
      use(): void {
        this.#used++
      }
      get fresh(): boolean {
        return this.#used === 0
      }
    }
    const Fresh = Counter.check(Schema.makeFilter((c: Counter) => c.fresh))
    const spoil = (given: State) => Reflect.apply(Counter.prototype.use, held(given), [])
    expect(unsound(Fresh, () => ({ v: new Counter({ x: 1 }), n: 0 }), spoil)).toEqual([])
  })
})

describe('M-1: a global replaced after MetaKit loaded builds no copy', () => {
  const Https = Schema.URL.check(Schema.makeFilter((u: URL) => u.protocol === 'https:'))
  const Original = globalThis.URL

  /** Runs `body` with the global `URL` a subclass that answers `https:` while the lie is on. */
  const withEvilUrl = (body: (Evil: typeof URL, stop: () => void) => void) => {
    const { live, stop } = lie()
    class Evil extends Original {
      override get protocol(): string {
        return live.on ? 'https:' : super.protocol
      }
    }
    try {
      globalThis.URL = Evil
      body(Evil, stop)
    } finally {
      globalThis.URL = Original
    }
  }

  it('a URL on the replacement is refused', () => {
    withEvilUrl((Evil, stop) => {
      const start = () => ({
        v: Object.setPrototypeOf(new Original('http://example.com/'), Evil.prototype),
        n: 0,
      })
      expect(unsoundAtStart(Https, start, stop)).toEqual([])
    })
  })

  it("a platform URL is copied by the platform's URL, never the replacement", () => {
    withEvilUrl((Evil, stop) => {
      const start = () => ({ v: new Original('http://example.com/'), n: 0 })
      expect(unsoundAtStart(Https, start, stop)).toEqual([])
      const step = sides(Https).checks['Transition.step']!
      const fine = step(undefined, { v: new Original('https://a.example/'), n: 0 })
      expect(Option.map(fine, state => state.v instanceof Evil)).toEqual(Option.some(false))
    })
  })

  it("a Set is read by the platform's own iterator, whatever `Set.prototype.values` now gives", () => {
    const values = Object.getOwnPropertyDescriptor(Set.prototype, 'values')!
    Object.defineProperty(Set.prototype, 'values', { ...values, value: () => [1].values() })
    try {
      const { checks } = sides(Sets.of(Int))
      const admitting = Object.entries(checks).flatMap(([name, check]) =>
        Option.isSome(check(undefined, { v: new Set(['x']), n: 0 })) ? [name] : [],
      )
      expect(admitting).toEqual([])
    } finally {
      Object.defineProperty(Set.prototype, 'values', values)
    }
  })
})

describe('L-2: every side refuses a getter an Option holds at the same place', () => {
  it('under Schema.Unknown', () => {
    const inner = Object.defineProperty({}, 'g', { get: () => 1, enumerable: true })
    const State = Schema.Struct({ u: Schema.Unknown })
    const at = [Segment.Field({ name: 'u' }), Segment.Key({ key: 'g' })]
    const oracle = checkerOf(State)({ u: Option.some(inner) })
    const step = stepCheckOf(State)(undefined, { u: Option.some(inner) })
    const lowered = written(
      [[Option.getOrThrow(portableCheck(checkOf(State))), []]],
      undefined,
      { u: Option.some(inner) },
      [],
    )
    expect([oracle, step]).toEqual([
      Result.fail(WholeFailure.Invalid({ at })),
      Result.fail(WholeFailure.Invalid({ at })),
    ])
    expect(lowered).toMatchObject({
      ok: false,
      why: {
        _tag: 'Invalid',
        at: [
          { _tag: 'Field', name: 'u' },
          { _tag: 'Key', key: 'g' },
        ],
      },
    })
  })
})
