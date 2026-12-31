/**
 * What `Compile` reads of a place that holds a class or a union. A page has no
 * application's functions, so it asks a class by its fields and leaves out a
 * filter only a function answers. It may then not know which of two members a
 * value is: that value is refused by name, where the two read it apart. All
 * else compiles, and a page answers as the evaluator does.
 *
 * `pnpm mutate packages/metakit/test/page-union-choice.mutations.ts`.
 */
import {
  BigDecimal,
  DateTime,
  Duration,
  HashMap,
  HashSet,
  Option,
  Redacted,
  Result,
  Schema,
} from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Opt, Path, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '../src/compile.js'

const Int = Schema.Int
class A extends Schema.Class<A>('A')({ a: Schema.Option(Int) }) {}
class B extends Schema.Class<B>('B')({ b: Schema.String }) {}
class First extends Schema.TaggedClass<First>()('First', { v: Schema.Option(Int) }) {}
class Second extends Schema.TaggedClass<Second>()('Second', { v: Sets.of(Int) }) {}
const positive = Schema.makeFilter((held: { readonly n: number }) => held.n > 0)

/** What evaluation and a page give for the value `x`, declared as `schema`. */
const both = (schema: Schema.Top, x: unknown): readonly [unknown, unknown] => {
  const term = Path.from(Schema.Struct({ x: schema })).x
  const page = Compile.expr(term)({ x })
  return [
    Result.match(Expr.evalResult(term, { x }), {
      onFailure: ({ reason, detail }) => ({ reason, detail }),
      onSuccess: value => ({ value }),
    }),
    page.ok ? { value: page.value } : { reason: page.refusal.reason, detail: page.refusal.detail },
  ]
}

const some = Option.some(1)
describe('a page reads as evaluation does', () => {
  it.each<readonly [string, Schema.Top, ReadonlyArray<readonly [unknown, unknown]>]>([
    ['a class', A, [[new A({ a: some }), { a: 1 }]]],
    [
      'a class or null',
      Schema.NullOr(A),
      [
        [new A({ a: some }), { a: 1 }],
        [null, null],
      ],
    ],
    [
      'a class or undefined',
      Schema.UndefinedOr(A),
      [
        [new A({ a: some }), { a: 1 }],
        [undefined, null],
      ],
    ],
    [
      'an Option of a class',
      Schema.Option(A),
      [
        [Option.some(new A({ a: some })), { a: 1 }],
        [Option.none(), null],
      ],
    ],
    [
      'tagged classes',
      Schema.Union([First, Second]),
      [
        [new First({ v: some }), { _tag: 'First', v: 1 }],
        [new Second({ v: new Set([2, 1]) }), { _tag: 'Second', v: [1, 2] }],
      ],
    ],
    [
      'classes with fields of their own',
      Schema.Union([A, B]),
      [
        [new A({ a: some }), { a: 1 }],
        [new B({ b: 'q' }), { b: 'q' }],
      ],
    ],
    [
      'members told apart by a literal beside a filter',
      Schema.Union([
        Schema.Struct({ k: Schema.Literal('x'), n: Int, o: Schema.Option(Int) }).check(positive),
        Schema.Struct({ k: Schema.Literal('y'), n: Int, o: Int }),
      ]),
      [
        [
          { k: 'x', n: 1, o: some },
          { k: 'x', n: 1, o: 1 },
        ],
        [
          { k: 'y', n: 1, o: 2 },
          { k: 'y', n: 1, o: 2 },
        ],
      ],
    ],
    [
      'members told apart by a type',
      Schema.Union([Schema.Struct({ v: Schema.Option(Int) }), Schema.Struct({ v: Sets.of(Int) })]),
      [
        [{ v: some }, { v: 1 }],
        [{ v: new Set([2, 1]) }, { v: [1, 2] }],
      ],
    ],
    [
      'members told apart by a key only one requires, beside a filter',
      Schema.Union([
        Schema.Struct({ n: Int }).check(positive),
        Schema.Struct({ m: Schema.Option(Int) }),
      ]),
      [
        [{ n: 1 }, { n: 1 }],
        [{ m: some }, { m: 1 }],
      ],
    ],
    [
      'a dictionary or a list',
      Schema.Union([Schema.Record(Schema.String, Schema.Option(Int)), Schema.Array(Int)]),
      [
        [{ k: some }, { k: 1 }],
        [[1], [1]],
      ],
    ],
  ])('%s', (_, schema, cases) => {
    for (const [held, read] of cases) {
      expect(Schema.is(schema)(held)).toBe(true)
      const [evaluated, page] = both(schema, held)
      expect(evaluated).toStrictEqual({ value: read })
      expect(page).toStrictEqual(evaluated)
    }
  })
})

/** Two records told apart only by a key one may leave out, the first holding a filter too. */
const Filtered = Schema.Struct({ n: Int, o: Schema.optionalKey(Int) }).check(positive)
const Bare = Schema.Struct({ n: Int })

it('refuses only a value whose member a function alone tells, and names the two', () => {
  const [evaluated, page] = both(Schema.Union([Filtered, Bare]), { n: -1, o: 1 })
  expect(evaluated).toStrictEqual({ value: { n: -1, o: 1 } })
  expect(page).toStrictEqual({
    reason: 'unsupported',
    detail:
      'two alternatives of a union take it and read it apart: { n, o? } and { n }; give each a literal field of its own',
  })
})

it('asks a check of a member that data can say, a bound of a number say', () => {
  const Above = Schema.Struct({
    n: Int.check(Schema.isGreaterThan(0)),
    o: Schema.optionalKey(Int),
  })
  // The bound excludes Above for n = -1. Its supplied o still belongs to
  // the projection, but its absent optional field contributes no default.
  for (const held of [{ n: -1 }, { n: -1, o: 1 }, { n: 2, o: 1 }])
    expect(both(Schema.Union([Above, Bare]), held)).toStrictEqual([
      { value: held },
      { value: held },
    ])
})

it('reads a key by the index signature it falls under', () => {
  const Two = Schema.StructWithRest(Schema.Struct({}), [
    Schema.Record(Schema.TemplateLiteral(['s', Schema.String]), Sets.of(Int)),
    Schema.Record(Schema.TemplateLiteral(['r', Schema.String]), Bare),
  ])
  const held = { s1: new Set([1]), r1: { n: 1, more: 2 } }
  const read = { value: { s1: [1], r1: { n: 1 } } }
  expect(both(Two, held)).toStrictEqual([read, read])
})

it('a value two members read apart is refused in the same words by each reader', () => {
  const pair = Schema.Union([Schema.Struct({ n: Int, o: Schema.optionalKey(Int) }), Bare])
  // What one member alone declares tells it.
  expect(both(pair, { n: 1, o: 2 })).toStrictEqual([
    { value: { n: 1, o: 2 } },
    { value: { n: 1, o: 2 } },
  ])
  const [evaluated, page] = both(pair, { n: 1 })
  expect(evaluated).toStrictEqual({
    reason: 'unsupported',
    detail:
      'two alternatives of a union take it and read it apart: { n, o? } and { n }; give each a literal field of its own',
  })
  expect(page).toStrictEqual(evaluated)
  // Whether a record that holds it is there asks nothing inside the record.
  const there = Opt.isSome(Path.from(Schema.Struct({ r: Schema.Struct({ x: pair }) })).r)
  expect(Expr.eval(there, { r: { x: { n: 1 } } })).toBe(true)
  expect(Compile.expr(there)({ r: { x: { n: 1 } } })).toMatchObject({ ok: true, value: true })
})

/** Every kind of object a value may hold that a Schema which says nothing of it takes. */
const kinds: Readonly<Record<string, unknown>> = {
  'a HashSet': HashSet.make(2, 1),
  'a Set': new Set([2, 1]),
  'a HashMap': HashMap.make(['k', 1]),
  'a Map': new Map([['k', 1]]),
  'an Option': some,
  'a Redacted': Redacted.make(1),
  'an instance': new B({ b: 'b' }),
  'a BigDecimal': BigDecimal.fromBigInt(1n),
  'a DateTime': DateTime.makeUnsafe(0),
  'a Duration': Duration.millis(1),
  'a Date': new Date(0),
  'a URL': new URL('http://a.b/'),
  'a function': () => 1,
  'a list': [2, 1],
}

/** The unions it may stand in: where a member says nothing of it, beside members that say what is there. */
const around: Readonly<Record<string, Schema.Top>> = {
  'one member says nothing of it': Schema.Union([
    Schema.Struct({ a: Schema.Unknown }),
    Schema.Struct({ b: Int }),
  ]),
  'told by a tag': Schema.Union([
    Schema.Struct({ k: Schema.Literal('x'), a: Schema.Unknown }),
    Schema.Struct({ k: Schema.Literal('y'), b: Int }),
  ]),
  'beside a set': Schema.Union([
    Schema.Struct({ a: Schema.Unknown }),
    Schema.Struct({ a: Sets.of(Int) }),
  ]),
  'beside a record': Schema.Union([
    Schema.Struct({ a: Schema.Struct({ n: Int }) }),
    Schema.Struct({ a: Schema.Unknown }),
  ]),
  'at the union itself': Schema.Struct({ a: Schema.Union([Int, Schema.Unknown]) }),
  'where no member takes it': Schema.Union([
    Schema.Struct({ a: Sets.of(Schema.String) }),
    Schema.Struct({ a: Int }),
  ]),
  'at a key no member declares': Schema.Union([
    Schema.Struct({ k: Schema.optionalKey(Schema.String) }),
    Schema.Struct({ b: Int }),
  ]),
}

it.each(Object.keys(around))('every kind of value is read or refused alike: %s', name => {
  const apart = Object.keys(kinds).filter(kind => {
    const [evaluated, page] = both(around[name]!, { k: 'x', a: kinds[kind] })
    try {
      expect(page).toStrictEqual(evaluated)
      return false
    } catch {
      return true
    }
  })
  expect(apart).toEqual([])
})

it('gives a HashSet no Schema declares as it is held, in a union as outside one', () => {
  const held = { a: HashSet.make(2, 1) }
  for (const place of [
    around['one member says nothing of it']!,
    Schema.Struct({ a: Schema.Unknown }),
  ])
    for (const answer of both(place, held)) expect(answer).toStrictEqual({ value: held })
})

describe('a key that is a symbol, under a Schema that says nothing', () => {
  const mark = Symbol('mark')
  const State = Schema.Struct({ x: Schema.Unknown, y: Schema.Unknown })
  const moves = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.x, state.y)],
  })
  const page = Compile.transition(moves)

  it('is stored with a value a step moves, which is the same value', () => {
    const y = { a: 1, [mark]: 2 }
    const moved = Result.getOrThrow(Transition.step(moves, { x: null, y }, {})).state
    expect(moved.x).toBe(moved.y)
    expect(moved.x).toStrictEqual(y)
  })

  it('stays where the value has to be copied, in a step and on a page', () => {
    const y = { a: '\ud800', [mark]: 2 }
    const wanted = { a: '\ufffd', [mark]: 2 }
    expect(Result.getOrThrow(Transition.step(moves, { x: null, y }, {})).state.x).toStrictEqual(
      wanted,
    )
    const ran = page({ x: null, y }, {})
    expect(ran.ok && ran.state.x).toStrictEqual(wanted)
  })

  it.each([
    ['a Set inside, in the order it holds', { a: new Set([3, 1]) }],
    ['a Map inside', { a: [1, new Map([[1, 2]])] }],
    ['a zero below none', { a: -0 }],
    ['a missing value', { a: undefined }],
  ])('is moved as it is held: %s', (_name, y) => {
    expect(Result.getOrThrow(Transition.step(moves, { x: null, y }, {})).state.x).toStrictEqual(y)
    const ran = page({ x: null, y }, {})
    expect(ran.ok && ran.state.x).toStrictEqual(y)
  })
})

it('stores a record in the member that declares it, before one that takes any value', () => {
  const Put = Transition.make({
    state: Schema.Struct({
      v: Schema.Union([Schema.Unknown, Schema.Struct({ n: Int, u: Schema.optionalKey(Int) })]),
    }),
    input: Schema.Struct({ given: Schema.Struct({ n: Int, u: Schema.NullOr(Int) }) }),
    apply: ({ state, input }) => [Transition.set(state.v, input.given)],
  })
  const input = { given: { n: 1, u: null } }
  // Only the member that declares `u` says that a null there is the key left out.
  expect(Result.getOrThrow(Transition.step(Put, { v: 0 }, input)).state).toStrictEqual({
    v: { n: 1 },
  })
  const ran = Compile.transition(Put)({ v: 0 }, input)
  expect(ran.ok && ran.state).toStrictEqual({ v: { n: 1 } })
})
