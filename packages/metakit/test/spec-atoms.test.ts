import { BigDecimal, DateTime, Duration, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Expr, Path, Transition } from '@doeixd/metakit'
import { valueKey } from '../src/conformanceValues.js'
import { same } from '../src/nodeText.js'
import { regExpText } from '../src/platform.js'
import { canonicalStateKey } from '../src/temporalExploreTypes.js'
import { evaluate, NotSpecified } from './spec/evaluate.js'
import { converted } from './spec/held.js'
import { specStep } from './support/specStep.js'

it('uses the same pattern slots for equality, printing and state keys', () => {
  const pattern = /a\/b/gi
  for (const key of ['source', 'flags', 'global', 'ignoreCase', 'unicodeSets']) {
    Object.defineProperty(pattern, key, {
      get() {
        throw new Error('shadowed pattern property')
      },
    })
  }
  expect(same(pattern, /a\/b/gi)).toBe(true)
  expect(same(pattern, /a\/b/g)).toBe(false)
  expect(regExpText(pattern)).toBe('/a\\/b/gi')
  expect(valueKey(pattern)).toBe('re:a\\/b/gi')
  expect(canonicalStateKey(pattern, new Map())).toBe(valueKey(pattern))
})

const stored = {
  date: Schema.Date,
  pattern: Schema.RegExp,
  amount: Schema.BigDecimal,
  at: Schema.DateTimeUtc,
}
const atoms = Schema.Struct(stored)
const model = Schema.Struct({ row: atoms, n: Schema.Int })
const row = (flags = 'gi') => ({
  date: new Date(17),
  pattern: new RegExp('x', flags),
  amount: BigDecimal.fromStringUnsafe('1.20'),
  at: DateTime.makeUnsafe(39),
})

it('reads a record of declared atomic values without projecting their internals', () => {
  const shape = Schema.Struct({ row: Schema.Struct({ ...stored, elapsed: Schema.Duration }) })
  const env = { row: { ...row(), elapsed: Duration.nanos(123456789123n) } }
  const path = Path.forSchema(shape).row
  expect(Expr.evalResult(path, env)).toStrictEqual(Result.succeed(env.row))
  expect(evaluate(Path.nodeOf(path), shape, env)).toStrictEqual(Result.succeed(env.row))
})

it.each(['dgimsuy', 'gv'])(
  'copies pattern flags %s and decimal scale but drops the cursor',
  flags => {
    const change = Transition.make({
      state: model,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.n, 1)],
    })
    const start = { row: row(flags), n: 0 }
    start.row.pattern.lastIndex = 4
    for (const state of [
      Result.getOrThrow(Transition.step(change, start, {})).state,
      Result.getOrThrow(specStep(change, start, {}, {})).state,
    ]) {
      if (!Schema.is(model)(state)) throw new Error('wrong stored form')
      expect(state.n).toBe(1)
      const expected = row(flags)
      BigDecimal.normalize(expected.amount)
      expect(state.row).toStrictEqual(expected)
      expect(state.row.pattern.flags).toBe(flags)
      expect(state.row.pattern.lastIndex).toBe(0)
      expect(state.row.amount.scale).toBe(2)
      for (const key of ['date', 'amount', 'pattern', 'at'] as const)
        expect(state.row[key]).not.toBe(start.row[key])
      state.row.date.setTime(42)
      expect(start.row.date.getTime()).toBe(17)
    }
    expect(start.row.pattern.lastIndex).toBe(4)
  },
)

it('leaves a record spelling the Option marker intact, even beside a real Option', () => {
  const state = Schema.Struct({
    pair: Schema.Struct({ plain: Schema.Unknown, opt: Schema.Option(Schema.Int) }),
  })
  const pair = Path.forSchema(state).pair
  const plain = { '~effect/Option': 1, _tag: 'Some', value: 7 }
  const input = { pair: { plain, opt: Option.some(3) } }
  const expected = Result.succeed({ plain, opt: 3 })
  expect(Expr.evalResult(pair, input)).toStrictEqual(expected)
  expect(evaluate(Path.nodeOf(pair), state, input)).toStrictEqual(expected)
})

it('shares a copied date within one step and never across steps', () => {
  const state = Schema.Struct({ a: Schema.Date, b: Schema.Date, n: Schema.Int })
  const change = Transition.make({
    state,
    input: Schema.Struct({ at: Schema.Date }),
    apply: ({ state, input }) => [Transition.set(state.b, input.at), Transition.set(state.n, 2)],
  })
  const a = new Date(123)
  const start = { a, b: new Date(0), n: 0 }
  const input = { at: a }
  const run = () => Result.getOrThrow(specStep(change, start, input, {})).state
  for (const next of [Result.getOrThrow(Transition.step(change, start, input)).state, run()]) {
    if (!Schema.is(state)(next)) throw new Error('wrong stored form')
    expect(next.a).toBe(next.b)
    expect(next.a).not.toBe(a)
    const again = run()
    if (!Schema.is(state)(again)) throw new Error('wrong stored form')
    expect(again.a).not.toBe(next.a)
  }
})

it('checks earlier roots before trying to copy an unsupported later root', () => {
  const change = Transition.make({
    state: Schema.Struct({ n: Schema.Int }),
    input: Schema.Struct({ n: Schema.Int }),
    apply: ({ state, input }) => [Transition.set(state.n, input.n)],
  })
  const cycle: Record<string, unknown> = {}
  cycle['next'] = cycle
  expect(specStep(change, cycle, {}, cycle)).toEqual(Result.fail({ _tag: 'Input' }))
  expect(() => specStep(change, cycle, { n: 1 }, {})).toThrow(NotSpecified)
})

const shape = Schema.Struct({ part: Schema.Unknown })
const check = Transition.make({
  state: shape,
  input: shape,
  supplied: shape.fields,
  apply: () => [],
})

it.each([
  ['Date', () => new Date(3)],
  ['Set', () => new Set([3])],
  ['RegExp', () => /x/g],
] as const)('refuses own properties of a %s at the first extra key', (_, make) => {
  let reads = 0
  const good = { part: 1 }
  for (const [key, part] of [
    ['z', Object.assign(make(), { z: 1, a: 2 })],
    ['extra', Object.defineProperty(make(), 'extra', { value: 1 })],
    ['0', Object.defineProperty(make(), '0', { value: 1 })],
    [
      'global',
      Object.defineProperty(make(), 'global', {
        get() {
          reads++
          throw new Error('a flag override ran')
        },
      }),
    ],
    [
      Symbol.iterator,
      Object.defineProperty(make(), Symbol.iterator, {
        enumerable: true,
        get() {
          reads++
          return 1
        },
      }),
    ],
  ] as const) {
    const bad = { part }
    const at = [
      { _tag: 'Field', name: 'part' },
      { _tag: 'Key', key },
    ]
    for (const [state, input, supplied, why] of [
      [bad, good, good, { _tag: 'State', at }],
      [good, bad, good, { _tag: 'Input' }],
      [good, good, bad, { _tag: 'Supplied' }],
    ] as const) {
      expect(Transition.step(check, state, input, supplied)).toMatchObject({ failure: { why } })
      expect(specStep(check, state, input, supplied)).toMatchObject({ failure: why })
    }
  }
  expect(reads).toBe(0)
})

it('does not invoke accessors when copying records, collections or atomic values', () => {
  const change = Transition.make({
    state: Schema.Struct({ n: Schema.Int, part: Schema.Unknown }),
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.n, 2)],
  })
  let reads = 0
  const accessor = {
    enumerable: true,
    get() {
      reads++
      return 1
    },
  }
  const shadowed = Object.defineProperty(Option.some(1), '_tag', accessor)
  expect(() => converted(shadowed)).toThrow(NotSpecified)
  expect(() => converted(Object.defineProperty(Option.some(1), 'value', accessor))).toThrow(
    NotSpecified,
  )
  for (const part of [
    shadowed,
    Object.defineProperty({}, 'n', accessor),
    Object.defineProperty({}, 'n', { get: accessor.get }),
    Object.defineProperty([], '0', accessor),
    Object.defineProperty([], 'extra', accessor),
    Object.defineProperty(/x/, 'flags', accessor),
  ]) {
    expect(specStep(change, { n: 1, part }, {}, {})).toMatchObject({ failure: { _tag: 'State' } })
  }
  for (const part of [
    Object.defineProperty(BigDecimal.make(1n, 0), 'value', accessor),
    Object.defineProperty(DateTime.makeUnsafe(1), 'epochMilliseconds', accessor),
    Object.defineProperty(DateTime.makeUnsafe(1), '_tag', accessor),
  ]) {
    expect(() => specStep(change, { n: 1, part }, {}, {})).toThrow(NotSpecified)
  }
  expect(reads).toBe(0)
})
