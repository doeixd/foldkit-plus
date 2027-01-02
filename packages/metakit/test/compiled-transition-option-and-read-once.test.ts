/**
 * The compiled reader against the reference where the cross-reader review of
 * 2026-12-18 found them apart: an Effect `Option` in a compiled step's state,
 * which `Compile.Held` admits; a caller's value read more than once by an
 * expression reader; and a refusal whose reason differs where both refuse.
 */
import { rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { testFolder } from './support/testFolder.js'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Num, Opt, Ord, Path, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import * as Structured from '@doeixd/metakit/lowered/structured'
import { reading } from '../src/copyWalk.js'
import { comparisonOf, copyRead } from '../src/readOnce.js'

const AnyEnv = Schema.Struct({ a: Schema.Any, b: Schema.Any })
const Any = Path.from(AnyEnv)

/** The reason each reader refuses with, or `answered`. */
const reasons = (goal: Expr.Expr<typeof AnyEnv.Type, unknown>, env: typeof AnyEnv.Type) => {
  const evaluated = Expr.evalResult(goal, env)
  const compiled = Compile.expr(goal)(env)
  return {
    evaluated: Result.isFailure(evaluated) ? evaluated.failure.reason : 'answered',
    compiled: compiled.ok ? 'answered' : compiled.refusal.reason,
  }
}

describe('Compile.transition reads an Effect Option it is handed, as Transition.step does', () => {
  const S = Schema.Struct({ o: Schema.Option(Schema.Number), a: Schema.Any, n: Schema.Number })
  const I = Schema.Struct({ v: Schema.Option(Schema.Number) })
  const reads = Transition.make({
    state: S,
    input: I,
    apply: ({ state, input }) => [
      Transition.set(state.n, Num.add(Opt.getOrElse(state.o, 0), Opt.getOrElse(input.v, 0))),
    ],
  })
  const compiled = Compile.transition(reads)

  /** Each step's next state, or that it refused. */
  const both = (state: typeof S.Type, input: typeof I.Type) => {
    const stepped = Transition.step(reads, state, input)
    const outcome = compiled(state, input)
    return {
      step: Result.isSuccess(stepped) ? stepped.success.state : 'refused',
      compiled: outcome.ok ? outcome.state : 'refused',
    }
  }

  it.each([
    ['Some in state, None in input', Option.some(2), Option.none(), 2],
    ['None in state, Some in input', Option.none(), Option.some(3), 3],
    ['Some in both', Option.some(2), Option.some(3), 5],
  ])('%s: both step, and the next state holds Effect Options', (_, o, v, n) => {
    const state = { o, a: Option.some('x'), n: 0 }
    const { step, compiled } = both(state, { v })
    expect(step).toStrictEqual({ ...state, n })
    expect(compiled).toStrictEqual(step)
  })

  it('a Some with an own key beside its value: both refuse', () => {
    const o = Object.assign(Option.some(1), { extra: 1 })
    expect(both({ o, a: 0, n: 0 }, { v: Option.none() })).toEqual({
      step: 'refused',
      compiled: 'refused',
    })
  })

  it('the printed module, which runs where Effect is not, refuses an Effect Option and reads the plain form', async () => {
    const folder = testFolder('.compiled-option-')
    const file = join(folder, 'step.mjs')
    writeFileSync(file, Compile.source(compiled))
    try {
      const { default: printed }: { readonly default: typeof compiled } = await import(
        pathToFileURL(file).href
      )
      const effect = printed({ o: Option.some(2), a: 0, n: 0 }, { v: { _tag: 'None' } })
      expect(effect.ok ? 'answered' : effect.why).toEqual({
        _tag: 'Unreadable',
        stage: 'State',
        at: [{ _tag: 'Field', name: 'o' }],
        kind: 'an object of a kind no copy rebuilds',
      })
      const plain = printed({ o: { _tag: 'Some', value: 2 }, a: 0, n: 0 }, { v: { _tag: 'None' } })
      expect(plain.ok ? plain.state : 'refused').toEqual({
        o: { _tag: 'Some', value: 2 },
        a: 0,
        n: 2,
      })
    } finally {
      unlinkSync(file)
      rmdirSync(folder)
    }
  })
})

describe('both expression readers read a caller value once', () => {
  const NEnv = Schema.Struct({ a: Schema.Number, b: Schema.Number })
  const N = Path.from(NEnv)
  const L = Path.from(Schema.Struct({ xs: Schema.Array(Schema.Number) }))

  /** An environment whose `a` is a getter that reads 1, 2, ... and counts its readings. */
  const getterEnv = () => {
    const counted = { reads: 0 }
    const env = {
      get a() {
        counted.reads++
        return counted.reads
      },
      b: 0,
    }
    return { env, counted }
  }

  /** A list behind a proxy that counts how often each trap is asked of each key. */
  const proxied = (items: ReadonlyArray<number>) => {
    const asked = new Map<string, number>()
    const ask = (trap: string, key: PropertyKey = '') => {
      const at = `${trap} ${String(key)}`
      asked.set(at, (asked.get(at) ?? 0) + 1)
    }
    const handler: ProxyHandler<Array<number>> = {
      get: (target, key, receiver) => (ask('get', key), Reflect.get(target, key, receiver)),
      has: (target, key) => (ask('has', key), Reflect.has(target, key)),
      ownKeys: target => (ask('ownKeys'), Reflect.ownKeys(target)),
      getOwnPropertyDescriptor: (target, key) => (
        ask('getOwnPropertyDescriptor', key),
        Reflect.getOwnPropertyDescriptor(target, key)
      ),
    }
    return { list: new Proxy([...items], handler), asked }
  }

  /**
   * The most times any one data key's descriptor (or the keys) was asked, by which the walk reads a
   * value once; a symbol is a brand an operator tests (is this a keyed list?), not data.
   */
  const most = (asked: ReadonlyMap<string, number>) =>
    Math.max(
      0,
      ...[...asked]
        .filter(
          ([at]) =>
            (at.startsWith('getOwnPropertyDescriptor ') && !at.includes('Symbol(')) ||
            at.startsWith('ownKeys'),
        )
        .map(([, count]) => count),
    )

  it('a whole operand read twice shares one detached comparison copy', () => {
    const reads = reading(true)
    const value = { n: 1 }
    const first = comparisonOf(value, reads)
    expect(first).toEqual(value)
    expect(first).not.toBe(value)
    expect(comparisonOf(value, reads)).toBe(first)
  })

  it('a second whole read reuses the prototype check', () => {
    let walks = 0
    const value = new Proxy(
      { n: 1 },
      {
        getPrototypeOf(target) {
          walks++
          return Reflect.getPrototypeOf(target)
        },
      },
    )
    const reads = reading(true)
    expect(copyRead(value, reads)).toBe(value)
    const first = walks
    expect(first).toBeGreaterThan(0)
    expect(copyRead(value, reads)).toBe(value)
    expect(walks).toBe(first)
  })

  it('residualize reads a changing descriptor once across both operands', () => {
    let reads = 0
    const env = new Proxy(
      { a: 1, b: 0 },
      {
        getOwnPropertyDescriptor(target, key) {
          if (key === 'a') return { value: ++reads, configurable: true, enumerable: true }
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      },
    )
    const residual = Expr.residualize(Num.add(N.a, N.a), env)
    expect(Expr.evaluate(residual, { a: 9, b: 0 })).toBe(2)
    expect(reads).toBe(1)
  })

  it.each<readonly [string, Expr.Expr<typeof NEnv.Type, unknown>]>([
    ['Eq.is(a, a)', Eq.is(N.a, N.a)],
    ['a + a', Num.add(N.a, N.a)],
  ])('%s over a getter: both refuse it unread', (_, goal) => {
    const evaluated = getterEnv()
    const result = Expr.evalResult(goal, evaluated.env)
    const compiled = getterEnv()
    const outcome = Compile.expr(goal)(compiled.env)
    expect({
      evaluated: Result.isFailure(result) ? result.failure.reason : 'answered',
      compiled: outcome.ok ? 'answered' : outcome.refusal.reason,
      reads: [evaluated.counted.reads, compiled.counted.reads],
    }).toEqual({ evaluated: 'unsupported', compiled: 'unsupported', reads: [0, 0] })
  })

  // The list is plain data, so the walk gives back the caller's own list (structural sharing is a
  // contract); the operators then read its elements as any array's, which a proxy sees as `get`.
  it('a list behind a proxy, folded against itself: each reader walks it once', () => {
    const goal = Arr.count(L.xs, x => Arr.any(L.xs, y => Eq.is(x, y)))
    const evaluated = proxied([1, 2, 3])
    const compiled = proxied([1, 2, 3])
    expect(Expr.evalResult(goal, { xs: evaluated.list })).toEqual(Result.succeed(3))
    expect(Compile.expr(goal)({ xs: compiled.list })).toEqual({ ok: true, value: 3 })
    expect([most(evaluated.asked), most(compiled.asked)]).toEqual([1, 1])
  })

  it.each([
    ['at the root', false],
    ['inside a record', true],
  ])(
    'residualize over a getter %s leaves the read for evaluation, which refuses it unread',
    (_, nested) => {
      const O = Path.from(Schema.Struct({ o: NEnv }))
      const { env, counted } = getterEnv()
      const result = nested
        ? Expr.evalResult(Expr.residualize(Eq.is(O.o.a, O.o.a), { o: env }), { o: env })
        : Expr.evalResult(Expr.residualize(Eq.is(N.a, N.a), env), env)
      expect(Result.isFailure(result) ? result.failure.reason : 'answered').toBe('unsupported')
      expect(counted.reads).toBe(0)
    },
  )

  it('a class instance, which no copy rebuilds, is read in place and refused by equality', () => {
    class P {
      constructor(readonly x: number) {}
    }
    const A = Path.from(Schema.Struct({ a: Schema.Any }))
    const p = new P(1)
    const result = Expr.evalResult(Eq.is(A.a, A.a), { a: p })
    expect(Result.isFailure(result) ? result.failure.reason : 'answered').toBe('unsupported')
  })
})

describe('where both refuse, the compiled reader gives the reference reason', () => {
  // An undeclared Option is refused earlier by a path. Ask each screen directly.
  const bad = Option.some(NaN)
  it.each<readonly [string, () => unknown]>([
    ['num.add', () => Lowered.add(bad, null)],
    ['ord.lt', () => Lowered.lt(null, bad)],
    ['arr.with', () => Structured.setAt(null, 'id', bad, null)],
    ['arr.move', () => Structured.move(null, { field: 'id' }, null, bad)],
  ])('%s screens a held NaN before null decides', (at, run) => {
    expect(run).toThrow(expect.objectContaining({ at, reason: 'non-finite' }))
  })

  it.each([
    ['Ord.lt(a, 2)', Ord.lt(Any.a, 2)],
    ['Num.add(a, 1)', Num.add(Any.a, 1)],
  ])(
    '%s at an Any place: NaN non-finite, an Option it does not declare unsupported, from both',
    (_, goal) => {
      expect(reasons(goal, { a: NaN, b: 0 })).toEqual({
        evaluated: 'non-finite',
        compiled: 'non-finite',
      })
      // The declared form decides: an Option where the Schema declares none is refused at the read.
      expect(reasons(goal, { a: Option.some(NaN), b: 0 })).toEqual({
        evaluated: 'unsupported',
        compiled: 'unsupported',
      })
    },
  )

  const Stock = Schema.Struct({ tenant: Text.wellFormed, product: Schema.Int, qty: Schema.Int })
  const Rows = Arr.keyed(
    Stock,
    Key.by(each => [each.tenant, each.product]),
  )
  const rows = Keyed.make(Rows, [{ tenant: 'a', product: 1, qty: 0 }])

  it.each([
    [NaN, 'non-finite'],
    [Infinity, 'non-finite'],
    [Option.some(NaN), 'unsupported'],
  ] as const)('Arr.with over a structured keyed list at index %s: %s from both', (at, reason) => {
    const $ = Path.forSchema(Schema.Struct({ rows: Rows, at: Schema.Any, row: Stock }))
    const goal = Arr.with($.rows, $.at, $.row)
    const env = { rows, at, row: { tenant: 'a', product: 1, qty: 2 } }
    const evaluated = Expr.evalResult(goal, env)
    const compiled = Compile.expr(goal)(env)
    expect({
      evaluated: Result.isFailure(evaluated) ? evaluated.failure.reason : 'answered',
      compiled: compiled.ok ? 'answered' : compiled.refusal.reason,
    }).toEqual({ evaluated: reason, compiled: reason })
  })

  const move = Transition.make({
    state: Schema.Struct({ rows: Rows }),
    input: Schema.Struct({ key: Schema.Any, at: Schema.Any }),
    apply: ({ state, input }) => [Transition.move(state.rows, input.key, input.at)],
  })
  const compiledMove = Compile.transition(move)

  it.each([
    ['index NaN', ['a', 1], NaN, 'non-finite', 'arr.move'],
    ['index Infinity', ['a', 1], Infinity, 'non-finite', 'arr.move'],
    ['key [a, NaN]', ['a', NaN], 0, 'non-finite', 'arr.move'],
    ['key [a, Some(NaN)]', ['a', Option.some(NaN)], 0, 'unsupported', 'arr.move'],
    ['key [a, Some(NUL)]', ['a', Option.some('b\u0000')], 0, 'unsupported', 'arr.move'],
    // An Option where the input's Schema declares none (`Any`) is refused where it is read.
    ['index Some(NaN)', ['a', 1], Option.some(NaN), 'unsupported', 'path'],
    ['key Some([a, NaN])', Option.some(['a', NaN]), 0, 'unsupported', 'path'],
  ])('Transition.move, %s: both refuse %s at %s', (_, key, at, reason, where) => {
    const why = { _tag: 'Evaluation', refusal: { reason, at: where } }
    const stepped = Transition.step(move, { rows }, { key, at })
    expect(Result.isFailure(stepped) ? stepped.failure.why : 'answered').toMatchObject(why)
    expect(compiledMove({ rows }, { key, at })).toMatchObject({ ok: false, why })
  })
})
