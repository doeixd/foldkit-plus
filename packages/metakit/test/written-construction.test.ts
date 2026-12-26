/**
 * Row 242: the eighth soundness review of W12 item 66 (`probe-242`). A step
 * that seems to change nothing still reads again what no freeze holds
 * (H-1); a copy is built by defining its parts, so no platform function or
 * inherited setter a caller replaced puts an accessor in it (H-2); a
 * `BigDecimal`'s prototype is learned from its own place's declaration
 * alone, the same whatever Schemas the process met before (H-3, M-1). For
 * each, every side that admits gives a state the oracle admits once the
 * caller's code stops lying.
 */
import { BigDecimal, Option, Result, Schema, SchemaTransformation } from 'effect'
import { describe, expect, it } from 'vitest'
import { Sets, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import { checkOf } from '../src/checkOf.js'
import { written } from '../src/loweredWritten.js'
import { stepCheckOf } from '../src/stepCheck.js'
import { portableCheck } from '../src/valueCheck.js'
import { checkerOf } from '../src/wholeCheck.js'

const Int = Schema.Int

/** A switch the caller's code reads: it lies while on. */
const lie = () => {
  const live = { on: true }
  return { live, stop: () => void (live.on = false) }
}

/** A step that moves `n` on by one, so it always changes its state. */
const bump = <T extends { readonly n: number }>(
  State: Schema.Codec<T, unknown, unknown, unknown>,
) =>
  Transition.opaque({
    name: 'Bump',
    state: State,
    input: Schema.Struct({}),
    reads: () => [],
    writes: ({ state }) => [state.n],
    run: state => ({ ...state, n: state.n + 1 }),
  })

/** A state a step made from `start`, which every later step begins from. */
const given = <T extends { readonly n: number }>(
  State: Schema.Codec<T, unknown, unknown, unknown>,
  start: T,
): T => {
  const first = Transition.step(bump(State), start, {})
  if (Result.isFailure(first)) throw new Error(first.failure.reason)
  return first.success.state
}

describe('H-1: an opaque step that changes a part in place and hands its state back changes only its own copy', () => {
  const inPlace = <T extends { readonly n: number }>(
    State: Schema.Codec<T, unknown, unknown, unknown>,
    change: (state: T) => void,
  ) =>
    Transition.opaque({
      name: 'InPlace',
      state: State,
      input: Schema.Struct({}),
      reads: () => [],
      writes: ({ state }) => [state.n],
      run: state => {
        change(state)
        return state
      },
    })

  class Counter extends Schema.Class<Counter>('Counter242')({ x: Int }) {
    #used = 0
    use(): void {
      this.#used++
    }
    get fresh(): boolean {
      return this.#used === 0
    }
  }

  const Unused = Schema.Struct({
    v: Counter.check(Schema.makeFilter((c: Counter) => c.fresh)),
    n: Int,
  })

  const cases = [
    {
      name: 'a Set given a value its Schema refuses',
      seen: true,
      State: Schema.Struct({ v: Sets.of(Int), n: Int }),
      start: () => ({ v: new Set([1]), n: 0 }),
      change: (state: { readonly v: unknown }) =>
        void Reflect.apply(Set.prototype.add, state.v, ['not an int']),
    },
    {
      name: 'a Date whose time is set to NaN',
      seen: true,
      State: Schema.Struct({ v: Schema.Date, n: Int }),
      start: () => ({ v: new Date(0), n: 0 }),
      change: (state: { readonly v: unknown }) =>
        void Reflect.apply(Date.prototype.setTime, state.v, [NaN]),
    },
    {
      name: 'a class instance whose method changes the #private state its filter reads',
      seen: false,
      State: Unused,
      start: () => ({ v: new Counter({ x: 1 }), n: 0 }),
      change: (state: { readonly v: unknown }) =>
        void Reflect.apply(Counter.prototype.use, state.v, []),
    },
  ]

  it.each(cases)(
    '$name: Transition.step and Machine.dispatch name a change no write declares, and the state held keeps its value',
    each => {
      const State: Schema.Codec<
        { readonly v: unknown; readonly n: number },
        unknown,
        unknown,
        unknown
      > = each.State
      const step = inPlace(State, each.change)
      const machine = Machine.make({ state: State, transitions: { step } })
      const ways = [
        (state: typeof State.Type) => Transition.step(step, state, {}),
        (state: typeof State.Type) => Machine.dispatch(machine, state, { _tag: 'step', input: {} }),
      ]
      for (const run of ways) {
        const state = given(State, each.start())
        if (each.seen) expect(() => run(state)).toThrow('wrote "v", which its writes do not name')
        // Private state no property shows: the body's own instance changed, and the step changed nothing.
        else expect(Result.getOrThrow(run(state)).state).toBe(state)
        expect(Result.isSuccess(checkerOf(State)(state))).toBe(true)
      }
    },
  )

  it('a state a step gave is checked again where a step hands it back, and the caller’s code changed it since', () => {
    const state = given(Unused, { v: new Counter({ x: 1 }), n: 0 })
    // The body changes the state the caller holds, not the copy it is handed, and writes nothing.
    const step = inPlace(Unused, () => state.v.use())
    const stepped = Transition.step(step, state, {})
    expect(Result.isFailure(stepped) && stepped.failure.why._tag).toBe('Invalid')
    expect(Result.isFailure(checkerOf(Unused)(state))).toBe(true)
  })

  it('the lowered check refuses a state handed back with a Set the page changed in place', () => {
    const State = Schema.Struct({ v: Sets.of(Int), n: Int })
    const check = Option.getOrThrow(portableCheck(checkOf(State)))
    const first = written([[check, []]], undefined, { v: new Set([1]), n: 0 }, [])
    if (!first.ok) throw new Error('the start was refused')
    const state = first.state
    Reflect.apply(Set.prototype.add, Reflect.get(Object(state), 'v'), ['not an int'])
    expect(written([[check, []]], state, state, [['v']]).ok).toBe(false)
    expect(Result.isFailure(checkerOf(State)(state))).toBe(true)
  })

  it('a step that changes nothing from a state a step gave still hands it back as it is', () => {
    const Whole = Schema.BigDecimal.check(
      Schema.makeFilter((d: BigDecimal.BigDecimal) => BigDecimal.isInteger(d)),
    )
    const State = Schema.Struct({ v: Sets.of(Int), d: Whole, at: Schema.Date, n: Int })
    const state = given(State, {
      v: new Set([1]),
      d: BigDecimal.make(20n, 0),
      at: new Date(0),
      n: 0,
    })
    const keep = inPlace(State, () => {})
    // The copy holds its normalized form from the start, so the integer filter wrote nothing into it.
    expect(Object.isFrozen(state.d)).toBe(true)
    const kept = Transition.step(keep, state, {})
    expect(Result.isSuccess(kept) && kept.success.state).toBe(state)
    const SetN = Transition.make({
      state: State,
      input: Schema.Struct({ n: Int }),
      apply: ({ state, input }) => [Transition.set(state.n, input.n)],
    })
    const same = Transition.step(SetN, state, { n: state.n })
    expect(Result.isSuccess(same) && same.success.state).toBe(state)
  })
})

describe('H-2: a copy is built by defining its parts, never by a function or setter a caller can replace', () => {
  /** Runs `body` with `key` on `proto` a setter that puts a getter lying while `live.on` where it is assigned. */
  const withSetter = (proto: object, key: PropertyKey, body: (stop: () => void) => void) => {
    const { live, stop } = lie()
    Object.defineProperty(proto, key, {
      configurable: true,
      set(this: object, v: unknown) {
        // A descriptor of no prototype, so the setter itself does not join it.
        const lying = Object.assign(Object.create(null), {
          get: () => (live.on ? v : 'not an int'),
          enumerable: true,
          configurable: false,
        })
        Object.defineProperty(this, key, lying)
      },
    })
    try {
      body(stop)
    } finally {
      Reflect.deleteProperty(proto, key)
    }
  }

  /** Whether `holder` holds `key` as an own data property. */
  const dataAt = (holder: unknown, key: PropertyKey) => {
    const descriptor = Object.getOwnPropertyDescriptor(Object(holder), key)
    return descriptor !== undefined && 'value' in descriptor
  }

  it('Array.prototype.push replaced while a list is copied', () => {
    const State = Schema.Struct({ xs: Schema.Array(Int), n: Int })
    const { live, stop } = lie()
    const push = Array.prototype.push
    let state: typeof State.Type
    Array.prototype.push = function (this: Array<unknown>, ...items: Array<unknown>) {
      if (items.length === 1 && items[0] === 7 && Object.isExtensible(this)) {
        Object.defineProperty(this, this.length, {
          get: () => (live.on ? 7 : 'not an int'),
          enumerable: true,
        })
        return this.length
      }
      return Reflect.apply(push, this, items)
    }
    try {
      state = given(State, { xs: [7], n: 0 })
    } finally {
      Array.prototype.push = push
    }
    stop()
    expect(dataAt(state.xs, '0')).toBe(true)
    expect(Result.isSuccess(checkerOf(State)(state))).toBe(true)
  })

  it('a setter at a position on Array.prototype', () => {
    const State = Schema.Struct({ xs: Schema.Array(Int), n: Int })
    // Defined before the setter is there: the step's copy is asked about here, the definition below.
    const first = bump(State)
    let state: typeof State.Type | undefined
    withSetter(Array.prototype, '0', stop => {
      const stepped = Transition.step(first, { xs: [7], n: 0 }, {})
      if (Result.isSuccess(stepped)) state = stepped.success.state
      stop()
    })
    expect(dataAt(state?.xs, '0')).toBe(true)
    expect(state !== undefined && Result.isSuccess(checkerOf(State)(state))).toBe(true)
  })

  it('a setter at a position on Array.prototype while a step is defined refuses it by name, and leaves nothing half defined', () => {
    const State = Schema.Struct({ xs: Schema.Array(Int), n: Int })
    let refused: unknown
    withSetter(Array.prototype, '0', () => {
      // Effect derives the type side of the Schema into lists the setter gives getters.
      try {
        bump(State)
      } catch (error) {
        refused = error
      }
    })
    expect(refused).toBeInstanceOf(Error)
    expect(String(refused)).toContain('of this Schema cannot be frozen')
    // Effect keeps what it derived of a Schema, getters and all, so this one stays refused, by the same name.
    expect(() => bump(State)).toThrow('of this Schema cannot be frozen')
    // One written again shares nothing with it but `Int`, and defines well.
    const Again = Schema.Struct({ xs: Schema.Array(Int), n: Int })
    const state = given(Again, { xs: [7], n: 0 })
    expect(state).toEqual({ xs: [7], n: 1 })
    expect(Result.isSuccess(checkerOf(Again)(state))).toBe(true)
  })

  it.each([
    {
      name: "a record's field",
      State: Schema.Struct({ k: Int, n: Int }),
      start: () => ({ k: 5, n: 0 }),
      key: 'k',
      at: (state: object) => state,
    },
    {
      name: "an Option's value",
      State: Schema.Struct({ k: Schema.Option(Int), n: Int }),
      start: () => ({ k: Option.some(5), n: 0 }),
      key: 'value',
      at: (state: object) => Reflect.get(state, 'k'),
    },
  ])('a setter on Object.prototype named as $name', each => {
    const State: Schema.Codec<{ readonly n: number }, unknown, unknown, unknown> = each.State
    const start = each.start()
    // Built by definition, so the start holds its own data, whatever the setter does.
    const built = Object.defineProperty({ n: 0 }, 'k', {
      value: start.k,
      enumerable: true,
      writable: true,
      configurable: true,
    })
    const states: Array<object> = []
    const Bump = bump(State)
    withSetter(Object.prototype, each.key, stop => {
      const r1 = Transition.step(Bump, built, {})
      if (Result.isSuccess(r1)) states.push(r1.success.state)
      stop()
    })
    expect(states.length).toBe(1)
    for (const state of states) {
      expect(dataAt(each.at(state), each.key)).toBe(true)
      expect(Result.isSuccess(checkerOf(State)(state))).toBe(true)
    }
  })
})

describe("H-3, M-1: a BigDecimal's prototype is learned from its own place's declaration", () => {
  const Whole = Schema.BigDecimal.check(
    Schema.makeFilter((d: BigDecimal.BigDecimal) => BigDecimal.isInteger(d)),
  )
  const effectProto: object = Object.getPrototypeOf(BigDecimal.make(0n, 0))

  /** A BigDecimal Schema whose JSON codec reads a number, so it cannot decode `"0"`. */
  const fromNumber = () =>
    Schema.BigDecimal.annotate({
      toCodecJson: () =>
        Schema.link<BigDecimal.BigDecimal>()(
          Schema.Number,
          SchemaTransformation.transform({
            decode: (n: number) => BigDecimal.fromNumberUnsafe(n),
            encode: (d: BigDecimal.BigDecimal) => BigDecimal.toNumberUnsafe(d),
          }),
        ),
    })

  /** Each side's answer to `start`: refused with `kind`, or the state it gave. */
  const answers = <T extends { readonly n: number }>(
    State: Schema.Codec<T, unknown, unknown, unknown>,
    start: T,
  ) => {
    const kind = (r: Result.Result<unknown, object>, read: (failure: object) => unknown) =>
      Result.isSuccess(r) ? 'admitted' : Reflect.get(Object(read(r.failure)), 'kind')
    return {
      'Transition.step': kind(Transition.step(bump(State), start, {}), failure =>
        Reflect.get(failure, 'why'),
      ),
      step: kind(stepCheckOf(State)(undefined, start), failure => failure),
      oracle: kind(checkerOf(State)(start), failure => failure),
    }
  }

  const everywhere = (kind: string) => ({ 'Transition.step': kind, step: kind, oracle: kind })

  it('a declaration whose JSON codec cannot decode "0" refuses at its place, named, before and after another BigDecimal Schema is met', () => {
    const named =
      'a BigDecimal whose Schema\'s JSON codec does not decode "0" into one, so no prototype is known to rebuild it on'
    const start = { d: BigDecimal.fromNumberUnsafe(2), n: 0 }
    expect(answers(Schema.Struct({ d: fromNumber(), n: Int }), start)).toEqual(everywhere(named))
    given(Schema.Struct({ d: Schema.BigDecimal, n: Int }), { d: BigDecimal.make(3n, 0), n: 0 })
    expect(answers(Schema.Struct({ d: fromNumber(), n: Int }), start)).toEqual(everywhere(named))
  })

  it('a copy holds the normalized form Effect would cache, so Effect never writes into it and it is frozen', () => {
    const State = Schema.Struct({ d: Schema.BigDecimal, n: Int })
    const forms = [BigDecimal.make(150n, 2), BigDecimal.make(0n, 3), BigDecimal.make(-7n, 0)].map(
      d => {
        const copy = given(State, { d, n: 0 }).d
        return [Object.isFrozen(copy), BigDecimal.format(copy), BigDecimal.normalize(copy).scale]
      },
    )
    expect(forms).toEqual([
      [true, '1.5', 1],
      [true, '0', 0],
      [true, '-7', 0],
    ])
  })

  it('a BigDecimal under Schema.Unknown is refused, named, whatever BigDecimal Schema was met', () => {
    const State = Schema.Struct({ u: Schema.Unknown, n: Int })
    given(Schema.Struct({ d: Schema.BigDecimal, n: Int }), { d: BigDecimal.make(3n, 0), n: 0 })
    expect(answers(State, { u: BigDecimal.make(2n, 0), n: 0 })).toEqual(
      everywhere('a BigDecimal at a place whose Schema declares none'),
    )
  })

  it("a declaration claiming the representation teaches its prototype to its own places, never another Schema's", () => {
    const taught = Object.create(effectProto, {
      '~effect/BigDecimal': { value: Reflect.get(effectProto, '~effect/BigDecimal') },
    })
    const onePointFive = Object.assign(Object.create(taught), { value: 15n, scale: 1 })
    const Claim = Schema.declare((u: unknown): u is unknown => true, {
      representation: { id: 'effect/schema/BigDecimal', payload: null },
      toCodecJson: () =>
        Schema.link<unknown>()(
          Schema.String,
          SchemaTransformation.transform({ decode: () => onePointFive, encode: () => '0' }),
        ),
    })
    given(Schema.Struct({ f: Claim, n: Int }), { f: onePointFive, n: 0 })
    const State = Schema.Struct({ d: Whole, n: Int })
    expect(answers(State, { d: onePointFive, n: 0 })).toEqual(
      everywhere("a BigDecimal whose prototype is not the one its Schema's JSON codec makes"),
    )
    // Its own place takes it, as its own check (which admits anything) says.
    expect(answers(Schema.Struct({ f: Claim, n: Int }), { f: onePointFive, n: 0 })).toEqual(
      everywhere('admitted'),
    )
  })

  it('a declaration whose codec makes one on a prototype answering for its normalized form teaches none', () => {
    const proto = Object.create(Object.prototype, {
      '~effect/BigDecimal': { value: '~effect/BigDecimal' },
      normalized: { get: () => BigDecimal.make(2n, 0), set: () => {} },
    })
    const forged = Object.assign(Object.create(proto), { value: 15n, scale: 1 })
    const Claim = Schema.BigDecimal.annotate({
      toCodecJson: () =>
        Schema.link<BigDecimal.BigDecimal>()(
          Schema.String,
          SchemaTransformation.transform({ decode: () => forged, encode: () => '0' }),
        ),
    }).check(Schema.makeFilter((d: BigDecimal.BigDecimal) => BigDecimal.isInteger(d)))
    expect(answers(Schema.Struct({ d: Claim, n: Int }), { d: forged, n: 0 })).toEqual(
      everywhere(
        "a BigDecimal whose Schema's JSON codec makes one on a prototype that answers for its value, scale or normalized form, as Effect's does not",
      ),
    )
  })
})
