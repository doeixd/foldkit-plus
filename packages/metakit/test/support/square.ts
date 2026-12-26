/**
 * Row 238 part C's probe (W12 item 61 (f)): MetaKit's laws of the shape "a
 * map between two states commutes with a step on each side", written as one
 * function. Not exported from the package: whether it becomes `Conformance`
 * surface is decided in row 238 after a design review.
 *
 * From a case `(b, m)` there are two ways round the square:
 *
 *   b ──stepB(b, m)──► b2 ──bottom──► c
 *   │                                  ═
 *   top            translate(b, m)     │
 *   ▼                                  │
 *   a ──────────stepA(a, n)──────────► c
 *
 * `top` and `translate` failing declines the case (the map says nothing
 * there); a step's refusal is part of its answer, so a refusal on one way
 * round must be a refusal on the other.
 */
import { Result } from 'effect'

export interface Square<B, M, A, N, B2, C> {
  readonly cases: Iterable<readonly [B, M]>
  readonly top: (b: B) => Result.Result<A, unknown>
  readonly translate: (b: B, m: M) => Result.Result<N, unknown>
  readonly stepB: (b: B, m: M) => B2
  readonly bottom: (b2: B2) => C
  readonly stepA: (a: A, n: N) => C
  readonly equal?: (left: C, right: C) => boolean
}

/** How many cases were checked, and how many the maps declined. */
export interface SquareChecked {
  readonly checked: number
  readonly declined: number
}

export interface SquareBroken<B, M, C> {
  readonly b: B
  readonly m: M
  /** Step, then map. */
  readonly left: C
  /** Map, then step. */
  readonly right: C
}

/** Object.is on leaves (NaN is NaN, -0 is not 0); arrays by element, objects by own keys. */
export const agree = (x: unknown, y: unknown): boolean => {
  if (Object.is(x, y)) return true
  if (x === null || y === null || typeof x !== 'object' || typeof y !== 'object') return false
  if (Array.isArray(x) !== Array.isArray(y)) return false
  const keys = Object.keys(x)
  return (
    keys.length === Object.keys(y).length &&
    keys.every(key => Object.hasOwn(y, key) && agree(Reflect.get(x, key), Reflect.get(y, key)))
  )
}

export const commutes = <B, M, A, N, B2, C>(
  square: Square<B, M, A, N, B2, C>,
): Result.Result<SquareChecked, SquareBroken<B, M, C>> => {
  const equal = square.equal ?? agree
  let checked = 0
  let declined = 0
  for (const [b, m] of square.cases) {
    const a = square.top(b)
    const n = square.translate(b, m)
    if (Result.isFailure(a) || Result.isFailure(n)) {
      declined++
      continue
    }
    checked++
    const left = square.bottom(square.stepB(b, m))
    const right = square.stepA(a.success, n.success)
    if (!equal(left, right)) return Result.fail({ b, m, left, right })
  }
  return Result.succeed({ checked, declined })
}

/** A step's outcome as plain data: its value, or that it refused. */
export type Outcome<S> = { readonly ok: true; readonly value: S } | { readonly ok: false }

export const outcomeOf = <S>(result: Result.Result<S, unknown>): Outcome<S> =>
  Result.match(result, {
    onSuccess: value => ({ ok: true, value }) as const,
    onFailure: () => ({ ok: false }) as const,
  })

/** `f` over an outcome's value; a refusal of `f` is a refusal. */
export const mapOutcome = <S, T>(
  outcome: Outcome<S>,
  f: (s: S) => Result.Result<T, unknown>,
): Outcome<T> => (outcome.ok ? outcomeOf(f(outcome.value)) : outcome)
