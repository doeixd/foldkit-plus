/**
 * One Option recogniser for the compiled and lowered readers (#850): an Effect
 * `Option` is known as Effect's `Option.isOption`/`isSome` know it, whatever
 * other own keys it carries, and a page's plain Option is the form
 * `Schema.toCodecJson(Schema.Option(A))` writes. A held value that is an
 * accessor is refused by name and never run.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Opt, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { checkOf } from '../src/checkOf.js'
import { copying } from '../src/copyWalk.js'
import { effectOptions } from '../src/effectOptions.js'
import { copyChecked, copyGuide } from '../src/loweredCopy.js'
import { effectOption } from '../src/loweredOption.js'
import { jsonOption, plainOption } from '../src/plainOption.js'
import { portableCheck } from '../src/valueCheck.js'

type Outcome = { readonly ok: true; readonly value: unknown } | { readonly ok: false }

/** Evaluation's result and `Compile.expr`'s answer for one goal and environment, side by side. */
const both = (
  result: Result.Result<unknown, unknown>,
  answer: { readonly ok: true; readonly value: unknown } | { readonly ok: false },
): { readonly evaluated: Outcome; readonly compiled: Outcome } => ({
  evaluated: Result.isSuccess(result) ? { ok: true, value: result.success } : { ok: false },
  compiled: answer.ok ? { ok: true, value: answer.value } : { ok: false },
})

const someExtra = <A>(value: A): Option.Option<A> => Object.assign(Option.some(value), { extra: 1 })

/** A `Some` whose `value` is a getter, counting how often it ran. */
const getterSome = <A>(held: A) => {
  const reads = { count: 0 }
  const some: Option.Option<A> = Object.create(Object.getPrototypeOf(Option.some(held)))
  Object.defineProperty(some, 'value', {
    get: () => {
      reads.count++
      return held
    },
    enumerable: true,
  })
  return { some, reads }
}

const Any = Path.from(Schema.Struct({ a: Schema.Any, b: Schema.Any }))
const List = Path.from(Schema.Struct({ a: Schema.Any, b: Schema.Array(Schema.Any) }))
const O = Path.from(Schema.Struct({ o: Schema.Option(Schema.Number) }))

describe('Compile.expr agrees with evaluation on an Effect Option with an extra own key (#850 H1)', () => {
  it.each([
    ['Some(NUL)+extra vs itself', someExtra<unknown>('a\u0000b'), someExtra<unknown>('a\u0000b')],
    ['Some(NUL)+extra vs Some(x)', someExtra<unknown>('a\u0000b'), Option.some<unknown>('x')],
    ['Some(NaN)+extra vs Some(1)', someExtra<unknown>(NaN), Option.some<unknown>(1)],
  ])('Eq.is, %s: both refuse', (_, a, b) => {
    const goal = Eq.is(Any.a, Any.b)
    const env = { a, b }
    const { evaluated, compiled } = both(Expr.evalResult(goal, env), Compile.expr(goal)(env))
    expect(evaluated.ok).toBe(false)
    expect(compiled).toEqual(evaluated)
  })

  it('a list holding Some(NUL)+extra, each element compared: both refuse', () => {
    const goal = Arr.any(List.b, x => Eq.is(x, List.a))
    const env = { a: 1, b: [someExtra('a\u0000b')] }
    const { evaluated, compiled } = both(Expr.evalResult(goal, env), Compile.expr(goal)(env))
    expect(evaluated.ok).toBe(false)
    expect(compiled).toEqual(evaluated)
  })

  it('a path read at an Option place holding Some(1)+extra: both read 1', () => {
    const env = { o: someExtra(1) }
    expect(both(Expr.evalResult(O.o, env), Compile.expr(O.o)(env))).toEqual({
      evaluated: { ok: true, value: 1 },
      compiled: { ok: true, value: 1 },
    })
  })

  it('getOrElse + 1 at an Option place holding Some(1)+extra: both give 2', () => {
    const goal = Num.add(Opt.getOrElse(O.o, 0), 1)
    const env = { o: someExtra(1) }
    expect(both(Expr.evalResult(goal, env), Compile.expr(goal)(env))).toEqual({
      evaluated: { ok: true, value: 2 },
      compiled: { ok: true, value: 2 },
    })
  })
})

describe('an Effect Some whose value is an accessor is refused, never run (#850 H1)', () => {
  it('in an equality screen', () => {
    const { some, reads } = getterSome('a\u0000b')
    const outcome = Compile.expr(Eq.is(Any.a, Any.b))({ a: some, b: Option.some('x') })
    expect(outcome.ok ? 'answered' : outcome.refusal.reason).toBe('unsupported')
    expect(reads.count).toBe(0)
  })

  it('at a place declared Option', () => {
    const { some, reads } = getterSome(1)
    const outcome = Compile.expr(O.o)({ o: some })
    expect(outcome.ok ? 'answered' : outcome.refusal.reason).toBe('unsupported')
    expect(reads.count).toBe(0)
  })

  it("in a compiled step's state, named by the copy", () => {
    const S = Schema.Struct({ o: Schema.Option(Schema.Number), n: Schema.Number })
    const step = Compile.transition(
      Transition.make({
        state: S,
        input: Schema.Struct({}),
        apply: ({ state }) => [Transition.set(state.n, 1)],
      }),
    )
    const { some, reads } = getterSome(1)
    const outcome = step({ o: some, n: 0 }, {})
    expect(outcome.ok ? 'answered' : outcome.why).toEqual({
      _tag: 'Unreadable',
      stage: 'State',
      at: [{ _tag: 'Field', name: 'o' }],
      kind: 'an Option whose tag or value is an accessor',
    })
    expect(reads.count).toBe(0)
  })
})

describe("a copy of an Effect Some whose value is an accessor names it, whether or not a host hands it Effect's Option", () => {
  const OptionCheck = Option.getOrThrow(portableCheck(checkOf(Schema.Option(Schema.Number))))
  it.each([
    ['a page, handed none', undefined],
    ['a host', effectOptions],
  ])('%s', (_, effect) => {
    const { some, reads } = getterSome(1)
    const stop = copyChecked(OptionCheck, some, undefined, copying(), copyGuide(effect))
    expect(stop).toMatchObject({ kind: 'an Option whose tag or value is an accessor' })
    expect(reads.count).toBe(0)
  })
})

describe('Compile.expr and Compile.transition know one plain Option form (#850 M3)', () => {
  const S = Schema.Struct({ o: Schema.Option(Schema.Number), n: Schema.Number })
  const P = Path.from(S)
  const read = Compile.expr(Num.add(Opt.getOrElse(P.o, 0), 1))
  const step = Compile.transition(
    Transition.make({
      state: S,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, Opt.getOrElse(state.o, 0))],
    }),
  )
  /** Whether each compiled reader answers over `o`, a value its type may not admit (as from the wire). */
  const answers = (o: unknown) => ({
    expr: read({ o, n: 0 } as never).ok,
    step: step({ o, n: 0 } as never, {}).ok,
  })

  it.each([
    ['plain Some', { _tag: 'Some', value: 1 }],
    ['plain None', { _tag: 'None' }],
  ])('%s: both answer', (_, o) => {
    expect(answers(o)).toEqual({ expr: true, step: true })
  })

  it.each([
    ['Some with _id', { _id: 'Option', _tag: 'Some', value: 1 }],
    ['None with _id', { _id: 'Option', _tag: 'None' }],
    ['Some with a symbol key', { _tag: 'Some', value: 1, [Symbol('s')]: 1 }],
    ['Some with an extra key', { _tag: 'Some', value: 1, extra: 1 }],
  ])('%s, not the form toCodecJson writes: both refuse', (_, o) => {
    expect(answers(o)).toEqual({ expr: false, step: false })
  })
})

describe("the lowered recogniser agrees with Effect's guards on every Option Effect makes", () => {
  const noneExtra: Option.Option<never> = Object.assign(
    Object.create(Object.getPrototypeOf(Option.none())),
    { extra: 1 },
  )
  it.each([
    ['Some(1)', Option.some(1)],
    ['None', Option.none()],
    ['Some(undefined)', Option.some(undefined)],
    ['Some(null)', Option.some(null)],
    ['Some(Some(1))', Option.some(Option.some(1))],
    ['Some(1)+extra', someExtra(1)],
    ['None+extra', noneExtra],
    ['Some(1)+symbol', Object.assign(Option.some(1), { [Symbol('s')]: 1 })],
  ])('%s', (_, option: Option.Option<unknown>) => {
    expect(Option.isOption(option)).toBe(true)
    expect(effectOption(option)).toEqual(
      Option.isSome(option) ? { read: 'some', held: option.value } : { read: 'none' },
    )
  })

  it('reads an accessor as an accessor, running nothing', () => {
    const { some, reads } = getterSome(1)
    expect(effectOption(some)).toEqual({ read: 'accessor' })
    expect(
      plainOption({
        _tag: 'Some',
        get value() {
          reads.count++
          return 1
        },
      }),
    ).toEqual({
      read: 'accessor',
    })
    expect(reads.count).toBe(0)
  })

  it('takes each form for itself alone', () => {
    expect(effectOption({ _tag: 'Some', value: 1 })).toBeUndefined()
    expect(plainOption(Option.some(1))).toBeUndefined()
    expect(plainOption({ _tag: 'Some', value: 1 })).toEqual({ read: 'some', held: 1 })
    expect(plainOption({ _tag: 'None' })).toEqual({ read: 'none' })
    expect(plainOption({ _id: 'Option', _tag: 'None' })).toBeUndefined()
    expect(jsonOption({ _id: 'Option', _tag: 'Some', value: 1 })).toEqual({ read: 'some', held: 1 })
    expect(jsonOption({ _tag: 'None' })).toBeUndefined()
  })
})
