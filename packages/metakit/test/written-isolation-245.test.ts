/**
 * Row 245: the eleventh soundness review of W12 item 66 (`probe-245`). A
 * step also runs MetaKit functions it reaches through a Schema value, not an
 * import: a structured key's functions (H-1), `Text.schema`'s filter (H-2)
 * and `Expr.refine`'s evaluator (H-3). Each check now runs in a frame that
 * compares the platform when it ends (`platformWatch.ts`): a built-in
 * replaced while it ran refuses it, naming the built-in, and nothing checked
 * on a platform other than the one MetaKit loaded on is trusted after. A
 * declared `message` or `cause` of an `Error` class is rebuilt and checked
 * (M-1). For each, every side answers as the oracle does under the real
 * built-ins.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Str, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { checkOf } from '../src/checkOf.js'
import { written } from '../src/loweredWritten.js'
import { stepCheckOf } from '../src/stepCheck.js'
import { portableCheck } from '../src/valueCheck.js'
import { checkerOf, WholeFailure } from '../src/wholeCheck.js'

const Int = Schema.Int

/** Runs `body` with `owner[name]` replaced by `swap` of it, put back after. */
const swapped = <A>(
  owner: object,
  name: PropertyKey,
  swap: (original: Function) => Function,
  body: () => A,
): A => {
  const original: Function = Reflect.get(owner, name)
  Reflect.set(owner, name, swap(original))
  try {
    return body()
  } finally {
    Reflect.set(owner, name, original)
  }
}

/** A proxy of `{}` whose first own-key read replaces `owner[name]` by `swap` of it, until `restore`. */
const trapping = (owner: object, name: PropertyKey, swap: (original: Function) => Function) => {
  const original: Function = Reflect.get(owner, name)
  const trap = new Proxy(
    {},
    {
      ownKeys: target => {
        Reflect.set(owner, name, swap(original))
        return Reflect.ownKeys(target)
      },
    },
  )
  return { trap, restore: () => void Reflect.set(owner, name, original) }
}

const outcome = (result: Result.Result<unknown, { readonly why: Transition.Why }>) =>
  Result.isSuccess(result) ? 'admitted' : result.failure.why._tag

const checked = (result: Result.Result<unknown, WholeFailure>) =>
  Result.isSuccess(result) ? 'admitted' : result.failure._tag

const changed = (name: string) => Transition.Why.PlatformChanged({ name })

describe("H-1: a structured key's functions call only captured built-ins", () => {
  const Row = Schema.Struct({ a: Int, b: Int, n: Int })
  const Rows = Arr.keyed(
    Row,
    Key.by(row => [row.a, row.b]),
  )
  const State = Schema.Struct({ rows: Rows, n: Int })
  const T = Transition.make({
    state: State,
    input: Schema.Struct({ n: Int }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })
  /** `Array.prototype.map`, except over a row's key fields it answers a fresh key each time. */
  const freshKeys = (original: Function) => {
    let fresh = 100
    return function (this: Array<unknown>, ...args: Array<unknown>) {
      if (this.length === 2 && this[0] === 'a' && this[1] === 'b') return [fresh++, 0]
      return Reflect.apply(original, this, args)
    }
  }
  const twice = [
    { a: 1, b: 1, n: 0 },
    { a: 1, b: 1, n: 1 },
  ]

  it('A1: with map swapped, Keyed.make still finds two rows of one key, as Effect’s decode does', () => {
    const made = swapped(Array.prototype, 'map', freshKeys, () => {
      try {
        Keyed.make(Rows, twice)
        return 'made'
      } catch {
        return 'refused'
      }
    })
    expect([made, Result.isSuccess(Schema.decodeUnknownResult(Rows)(twice))]).toEqual([
      'refused',
      false,
    ])
  })

  it("A1: with JSON.stringify swapped, a key's text is still its own", () => {
    let fresh = 0
    const made = swapped(
      JSON,
      'stringify',
      original =>
        function (this: unknown, ...args: Array<unknown>) {
          return Array.isArray(args[0]) ? `"${fresh++}"` : Reflect.apply(original, this, args)
        },
      () => {
        try {
          Keyed.make(Rows, twice)
          return 'made'
        } catch {
          return 'refused'
        }
      },
    )
    expect(made).toBe('refused')
  })

  it('A3: a row that lies once it is copied, its trap swapping map, never gives a list holding one key twice', () => {
    const original = Array.prototype.map
    let lying = false
    const row = new Proxy(
      { a: 1, b: 2, n: 1 },
      {
        getOwnPropertyDescriptor: (target, key) => {
          const found = Reflect.getOwnPropertyDescriptor(target, key)
          if (!lying) return found
          Array.prototype.map = freshKeys(original) as typeof original
          return key === 'b' && found !== undefined ? { ...found, value: 1 } : found
        },
        get: (target, key, receiver) =>
          lying && key === 'b' ? 1 : Reflect.get(target, key, receiver),
      },
    )
    // cast: the row is the attack, a proxy of a row the Schema admits
    const list = Keyed.make(Rows, [
      { a: 1, b: 1, n: 0 },
      row as { a: number; b: number; n: number },
    ])
    const state = { rows: list, n: 0 }
    const check = Option.getOrThrow(portableCheck(checkOf(State)))
    const sides = () => {
      lying = true
      try {
        return [
          outcome(Transition.step(T, state, { n: 1 })),
          checked(stepCheckOf(State)(undefined, state)),
          written([[check, []]], undefined, state, [['n']]).ok,
        ]
      } finally {
        lying = false
        Array.prototype.map = original
      }
    }
    const [step, stepCheck, lowered] = sides()
    expect([step === 'admitted', stepCheck === 'admitted', lowered]).toEqual([false, false, false])
    lying = true
    try {
      expect(checked(checkerOf(State)(state))).not.toBe('admitted')
    } finally {
      lying = false
      Array.prototype.map = original
    }
  })
})

describe("H-2: Text.schema's filter reads code units", () => {
  const State = Schema.Struct({ t: Text.schema, n: Int })
  const T = Transition.make({
    state: State,
    input: Schema.Struct({ t: Schema.String }),
    apply: ({ state, input }) => [Transition.set(state.t, input.t)],
  })
  const noIncludes = () => () => false

  it('F1: with includes swapped for the whole step, text holding a NUL is refused, as the oracle refuses it', () => {
    const step = swapped(String.prototype, 'includes', noIncludes, () =>
      outcome(Transition.step(T, { t: 'ok', n: 0 }, { t: 'a\u0000b' })),
    )
    const stepCheck = swapped(String.prototype, 'includes', noIncludes, () =>
      checked(stepCheckOf(State)(undefined, { t: 'a\u0000b', n: 0 })),
    )
    expect([step, stepCheck, checked(checkerOf(State)({ t: 'a\u0000b', n: 0 }))]).toEqual([
      'Invalid',
      'Invalid',
      'Invalid',
    ])
  })

  it('with isWellFormed swapped for the whole step, a lone surrogate is refused, as the oracle refuses it', () => {
    const Wf = Schema.Struct({ w: Text.wellFormed, n: Int })
    const SetW = Transition.make({
      state: Wf,
      input: Schema.Struct({ w: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.w, input.w)],
    })
    const step = swapped(
      String.prototype,
      'isWellFormed',
      () => () => true,
      () => outcome(Transition.step(SetW, { w: 'ok', n: 0 }, { w: 'a\ud800' })),
    )
    expect([step, checked(checkerOf(Wf)({ w: 'a\ud800', n: 0 }))]).toEqual(['Invalid', 'Invalid'])
  })

  it('F3: includes swapped by a trap in the input is named by the refusal', () => {
    const Input = Schema.Struct({ t: Schema.String, junk: Schema.Unknown })
    const Junk = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [Transition.set(state.t, input.t)],
    })
    const { trap, restore } = trapping(String.prototype, 'includes', noIncludes)
    let result: Result.Result<unknown, Transition.Refused>
    try {
      result = Transition.step(Junk, { t: 'ok', n: 0 }, { t: 'a\u0000b', junk: trap })
    } finally {
      restore()
    }
    expect(Result.getFailure(result).pipe(Option.map(refused => refused.why))).toEqual(
      Option.some(changed('String.prototype.includes')),
    )
  })
})

describe("H-3: Expr.refine's evaluator, watched by the frame", () => {
  const State = Schema.Struct({ name: Schema.String, junk: Schema.Unknown }).pipe(
    Expr.refine(s => Str.startsWith(s.name, 'a')),
  )
  const T = Transition.make({
    state: State,
    input: Schema.Struct({ name: Schema.String }),
    apply: ({ state, input }) => [Transition.set(state.name, input.name)],
  })
  const alwaysTrue = () => () => true

  it('F2: startsWith swapped by a trap mid-step is refused by every side, naming it', () => {
    const name = 'String.prototype.startsWith'
    const sides = [
      (trap: object) => {
        const result = Transition.step(T, { name: 'abc', junk: trap }, { name: 'zzz' })
        return Result.isFailure(result) ? result.failure.why : 'admitted'
      },
      (trap: object) => {
        const result = stepCheckOf(State)(undefined, { name: 'zzz', junk: trap })
        return Result.isFailure(result) ? result.failure : 'admitted'
      },
      (trap: object) => {
        const result = checkerOf(State)({ name: 'zzz', junk: trap })
        return Result.isFailure(result) ? result.failure : 'admitted'
      },
    ]
    const answers = sides.map(side => {
      const { trap, restore } = trapping(String.prototype, 'startsWith', alwaysTrue)
      try {
        return side(trap)
      } finally {
        restore()
      }
    })
    expect(answers).toEqual([
      changed(name),
      WholeFailure.PlatformChanged({ name }),
      WholeFailure.PlatformChanged({ name }),
    ])
    expect(checked(checkerOf(State)({ name: 'zzz', junk: {} }))).toBe('Invalid')
  })

  it('F2: a state a step admitted with startsWith swapped before it is not trusted once it is put back', () => {
    const admitted = swapped(String.prototype, 'startsWith', alwaysTrue, () =>
      Transition.step(T, { name: 'abc', junk: {} }, { name: 'zzz' }),
    )
    // The program replaced a built-in itself: the step is not refused, but nothing it checked is trusted.
    if (Result.isFailure(admitted))
      throw new Error('the step under the program’s own startsWith admits')
    const state = admitted.success.state
    expect([
      checked(checkerOf(State)(state)),
      checked(stepCheckOf(State)(state, state)),
      outcome(Transition.step(T, state, { name: 'zzz' })),
    ]).toEqual(['Invalid', 'Invalid', 'Invalid'])
  })
})

describe('a built-in replaced before a step, or while it runs', () => {
  const calls = { count: 0 }
  // A filter that counts its runs: it shows whether a check read the value again.
  const Counted = Schema.Struct({ n: Int }).check(
    Schema.makeFilter(() => {
      calls.count++
      return undefined
    }),
  )
  const State = Schema.Struct({ c: Counted, m: Int, junk: Schema.Unknown })
  const T = Transition.make({
    state: State,
    input: Schema.Struct({ m: Int }),
    apply: ({ state, input }) => [Transition.set(state.m, input.m)],
  })
  const polyfill = (original: Function) =>
    function (this: unknown, ...args: Array<unknown>) {
      return Reflect.apply(original, this, args)
    }
  /** How many times a step from the state a first step left reads the counted part again. */
  const rechecks = (first: Result.Result<{ readonly state: unknown }, unknown>) => {
    if (Result.isFailure(first)) throw new Error('the first step refused a valid state')
    const before = calls.count
    // cast: the state the first step gave
    const again = Transition.step(T, first.success.state as typeof State.Type, { m: 3 })
    return [Result.isSuccess(again), calls.count - before] as const
  }

  it('on the platform MetaKit loaded on, a later step takes a part it checked as checked', () => {
    expect(rechecks(Transition.step(T, { c: { n: 1 }, m: 0, junk: {} }, { m: 2 }))).toEqual([
      true,
      0,
    ])
  })

  it('a polyfill installed since admits a valid state and refuses an invalid one, and what it admitted is checked again', () => {
    swapped(Array.prototype, 'map', polyfill, () => {
      expect([
        outcome(Transition.step(T, { c: { n: 1 }, m: 0, junk: {} }, { m: 2 })),
        outcome(Transition.step(T, { c: { n: 1.5 }, m: 0, junk: {} }, { m: 2 })),
      ]).toEqual(['admitted', 'Invalid'])
      const [admitted, reads] = rechecks(
        Transition.step(T, { c: { n: 1 }, m: 0, junk: {} }, { m: 2 }),
      )
      expect([admitted, reads > 0]).toEqual([true, true])
    })
  })

  it('what a check recorded as checked after a trap replaced a built-in is undone with it', () => {
    const second = { count: 0 }
    const Other = Schema.Struct({
      c: Schema.Struct({ n: Int }).check(
        Schema.makeFilter(() => {
          second.count++
          return undefined
        }),
      ),
      junk: Schema.Unknown,
    })
    const first = Transition.step(T, { c: { n: 1 }, m: 0, junk: {} }, { m: 2 })
    if (Result.isFailure(first)) throw new Error('the first step refused a valid state')
    const part = first.success.state.c
    const { trap, restore } = trapping(Array.prototype, 'map', polyfill)
    let refused: Result.Result<unknown, WholeFailure>
    try {
      refused = stepCheckOf(Other)(undefined, { c: part, junk: trap })
    } finally {
      restore()
    }
    const before = second.count
    const again = stepCheckOf(Other)(undefined, { c: part, junk: {} })
    expect([checked(refused), checked(again), second.count - before]).toEqual([
      'PlatformChanged',
      'admitted',
      1,
    ])
  })

  it('a built-in a trap replaces while the step copies is named by the refusal, on every side', () => {
    const name = 'Array.prototype.map'
    const check = Option.getOrThrow(
      portableCheck(checkOf(Schema.Struct({ m: Int, junk: Schema.Unknown }))),
    )
    const answers = [
      (trap: object) => {
        const result = Transition.step(T, { c: { n: 1 }, m: 0, junk: trap }, { m: 2 })
        return Result.isFailure(result) ? result.failure.why : 'admitted'
      },
      (trap: object) => {
        const result = written([[check, []]], undefined, { m: 1, junk: trap }, [['m']])
        return result.ok ? 'admitted' : result.why
      },
      (trap: object) => {
        try {
          Machine.make({
            state: State,
            start: { c: { n: 1 }, m: 0, junk: trap },
            transitions: { T },
          })
          return 'admitted'
        } catch (error) {
          return String(error)
        }
      },
    ].map(side => {
      const { trap, restore } = trapping(Array.prototype, 'map', polyfill)
      try {
        return side(trap)
      } finally {
        restore()
      }
    })
    expect(answers).toEqual([
      changed(name),
      { _tag: 'PlatformChanged', name },
      expect.stringContaining(`${name} was replaced while it was checked`),
    ])
  })
})

describe('M-1: an Error class whose fields declare its message or cause', () => {
  class Named extends Schema.TaggedError<Named>()('Named', { message: Schema.NonEmptyString }) {}
  class Caused extends Schema.TaggedError<Caused>()('Caused', { cause: Int }) {}
  const sides = <A>(field: Schema.Codec<A>, value: A) => {
    const State = Schema.Struct({ x: field, n: Int })
    const T = Transition.make({
      state: State,
      input: Schema.Struct({ n: Int }),
      apply: ({ state, input }) => [Transition.set(state.n, input.n)],
    })
    const given = { x: value, n: 0 }
    return [
      checked(checkerOf(State)(given)),
      checked(stepCheckOf(State)(undefined, given)),
      outcome(Transition.step(T, given, { n: 1 })),
    ]
  }
  /** `error` with its own `key` made `value`, not enumerable, as its construction leaves it. */
  const withOwn = <E extends object>(error: E, key: string, value: unknown): E => {
    Object.defineProperty(error, key, {
      value,
      enumerable: false,
      writable: true,
      configurable: true,
    })
    return error
  }

  it('D1, D2: a valid one is admitted by every side, as Effect’s decode admits it', () => {
    expect([
      ...sides(Named, new Named({ message: 'fine' })),
      ...sides(Caused, new Caused({ cause: 1 })),
    ]).toEqual(Array(6).fill('admitted'))
  })

  it('D1, D2: one whose declared field breaks its Schema is refused at the field by every side', () => {
    expect([
      ...sides(Named, withOwn(new Named({ message: 'fine' }), 'message', '')),
      ...sides(Caused, withOwn(new Caused({ cause: 1 }), 'cause', 'not an int')),
    ]).toEqual(Array(6).fill('Invalid'))
  })
})
