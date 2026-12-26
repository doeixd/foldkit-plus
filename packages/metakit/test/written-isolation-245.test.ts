/**
 * Row 245: the eleventh soundness review of W12 item 66 (`probe-245`), as
 * row 246 leaves it. A built-in replaced while a check runs is outside the
 * claim (row 246; `lockdown.test.ts` holds the claim against it), so the
 * frame row 245 added is gone. What stays is cheap and kept: a structured
 * key's functions (H-1) and `Text`'s filters (H-2) call captured built-ins,
 * and a declared `message` or `cause` of an `Error` class is rebuilt and
 * checked (M-1). For each, every side answers as the oracle does.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Transition } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import { stepCheckOf } from '../src/stepCheck.js'
import { checkerOf, type WholeFailure } from '../src/wholeCheck.js'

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

const outcome = (result: Result.Result<unknown, { readonly why: Transition.Why }>) =>
  Result.isSuccess(result) ? 'admitted' : result.failure.why._tag

const checked = (result: Result.Result<unknown, WholeFailure>) =>
  Result.isSuccess(result) ? 'admitted' : result.failure._tag

describe("H-1: a structured key's functions call only captured built-ins", () => {
  const Row = Schema.Struct({ a: Int, b: Int, n: Int })
  const Rows = Arr.keyed(
    Row,
    Key.by(row => [row.a, row.b]),
  )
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

  it('with isWellFormed swapped for the whole step, a lone surrogate is stored as U+FFFD, and a state holding one refused', () => {
    const Wf = Schema.Struct({ w: Text.wellFormed, n: Int })
    const SetW = Transition.make({
      state: Wf,
      input: Schema.Struct({ w: Schema.String }),
      apply: ({ state, input }) => [Transition.set(state.w, input.w)],
    })
    const always = () => () => true
    // Text in a term is well formed (row 296 A), so the write never holds the surrogate.
    const step = swapped(String.prototype, 'isWellFormed', always, () =>
      Transition.step(SetW, { w: 'ok', n: 0 }, { w: 'a\ud800' }),
    )
    expect(Result.getOrThrow(step).state).toEqual({ w: 'a\ufffd', n: 0 })
    const stepCheck = swapped(String.prototype, 'isWellFormed', always, () =>
      checked(stepCheckOf(Wf)(undefined, { w: 'a\ud800', n: 0 })),
    )
    expect([stepCheck, checked(checkerOf(Wf)({ w: 'a\ud800', n: 0 }))]).toEqual([
      'Invalid',
      'Invalid',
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
    ]).toEqual(
      // The checks refuse the value `Invalid`; the step refuses it as its start (row 291).
      ['Invalid', 'Invalid', 'State', 'Invalid', 'Invalid', 'State'],
    )
  })
})
