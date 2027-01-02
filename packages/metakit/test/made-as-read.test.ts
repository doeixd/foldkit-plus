/**
 * A record or a list built by a Schema gives what a read of that Schema gives:
 * a set in it is its members once each, in order, whatever list it was given.
 * `pnpm mutate packages/metakit/test/made-as-read.mutations.ts`
 */
import { Arr, Eq, Expr, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const { Int, String: Str } = Schema
const Tags = Sets.of(Str)
const P = Schema.Struct({ tags: Tags, a: Schema.Option(Int) })
const Deep = Schema.Struct({
  many: Schema.Array(Schema.Struct({ of: Schema.NullOr(Tags), n: Int })),
})
const List = Schema.Array(Str)
const State = Schema.Struct({
  p: P,
  rows: Schema.Array(P),
  deep: Deep,
  open: Schema.Struct({ many: Schema.Array(Schema.Struct({ of: Schema.NullOr(List), n: Int })) }),
  l: List,
  both: Schema.Array(Tags),
  yes: Schema.Boolean,
})
const $ = Path.from(State)

const given = { p: { tags: ['a', 'b'], a: 1 } }
const held: typeof P.Type = { tags: new Set(['b', 'a']), a: Option.some(1) }
const state = (l: ReadonlyArray<string>): typeof State.Type => ({
  p: held,
  rows: [held],
  deep: { many: [{ of: new Set(['b', 'a']), n: 1 }] },
  open: { many: [{ of: l, n: 1 }] },
  l,
  both: [new Set(['b', 'a'])],
  yes: true,
})

const lists = [
  ['a', 'b'],
  ['b', 'a'],
  ['a', 'b', 'a'],
  ['b', 'b', 'a'],
]

/** Each equal to what is stored, whichever list stands in `l`, in evaluation and on a page. */
const agree: Readonly<Record<string, Expr.Expr<typeof State.Type, boolean>>> = {
  'Rec.make of a term': Eq.is($.p, Rec.make(P, { tags: $.l, a: 1 })),
  'Rec.make of a choice': Eq.is(
    $.p,
    Rec.make(P, { tags: Expr.when($.yes, { then: $.l, else: ['b', 'a'] }), a: 1 }),
  ),
  'Rec.with of a term': Eq.is($.p, Rec.with($.p, { tags: $.l })),
  'Rec.make of a set deep inside': Eq.is($.deep, Rec.make(Deep, { many: $.open.many })),
  'Arr.with of a term': Eq.is($.both, Arr.with($.both, 0, $.l)),
  'Arr.make of a term': Eq.is($.both, Arr.make(Schema.Array(Tags), [$.l])),
  'a record in a list': Eq.is(
    $.rows,
    Arr.make(Schema.Array(P), [Rec.make(P, { tags: $.l, a: 1 })]),
  ),
}

describe.each(Object.entries(agree))('%s gives a set as a read does', (name, term) => {
  it.each(lists)('from %j %j %j', (...items) => {
    const l = items.filter(each => each !== undefined)
    expect(Expr.evaluate(term, state(l))).toBe(true)
    if (name === 'Arr.with of a term')
      expect(() => Compile.expr(term)).toThrow('arr.with has no lowering')
    else expect(Compile.expr(term)(state(l))).toEqual({ ok: true, value: true })
  })
})

it.each(lists)('a literal is the same, and so are two records of one set: %j %j %j', (...items) => {
  const l = items.filter(each => each !== undefined)
  const made = Rec.make(P, { tags: l, a: 1 })
  expect(Expr.evaluate(made, state([]))).toStrictEqual(given.p)
  expect(Expr.evaluate(Eq.is($.p, made), state([]))).toBe(true)
  expect(Expr.evaluate(Eq.is(made, Rec.make(P, { tags: ['b', 'a'], a: 1 })), state([]))).toBe(true)
})

it('a term read from such a place, or made by set operations, is asked for no second reading', () => {
  const again = (term: Expr.Expr<never, unknown>): boolean =>
    JSON.stringify(Path.nodeOf(term)).includes('value.as')
  expect(again(Rec.make(P, { tags: $.p.tags, a: $.p.a }))).toBe(false)
  expect(again(Rec.make(P, { tags: Sets.union($.l, ['x']), a: 1 }))).toBe(false)
  expect(again(Rec.with($.p, { a: 2 }))).toBe(false)
  expect(again(Arr.make(Schema.Array(P), [Rec.make(P, { tags: $.p.tags, a: 1 })]))).toBe(false)
  expect(again(Rec.make(P, { tags: $.l, a: 1 }))).toBe(true)
})

it('members that are equal only once read are one member', () => {
  const Owner = Schema.Struct({ of: Sets.of(Schema.Struct({ id: Int, o: Schema.Option(Int) })) })
  const Wide = Schema.Struct({ id: Int, o: Schema.NullOr(Int), more: Str })
  const Env = Schema.Struct({ owner: Owner, wide: Schema.Array(Wide) })
  const at = Path.from(Env)
  const made = Rec.make(Owner, { of: at.wide })
  const env: typeof Env.Type = {
    owner: {
      of: new Set([
        { id: 1, o: Option.some(1) },
        { id: 2, o: Option.none() },
      ]),
    },
    wide: [
      { id: 2, o: null, more: 'x' },
      { id: 1, o: 1, more: 'y' },
      { id: 2, o: null, more: 'z' },
    ],
  }
  const read = {
    of: [
      { id: 1, o: 1 },
      { id: 2, o: null },
    ],
  }
  expect(Expr.evaluate(made, env)).toStrictEqual(read)
  expect(Compile.expr(made)(env)).toEqual({ ok: true, value: read })
  expect(Expr.evaluate(Eq.is(at.owner, made), env)).toBe(true)
  expect(Compile.expr(Eq.is(at.owner, made))(env)).toEqual({ ok: true, value: true })
})

describe('a set in a union that no literal field tells apart', () => {
  const Item = Schema.Struct({ a: Int })
  const Either = Schema.Struct({ of: Schema.Union([Tags, Item]) })
  const Lists = Schema.Struct({ of: Schema.Union([Tags, List]) })
  const Open = Schema.Struct({ of: Schema.Union([Tags, Schema.Unknown]) })
  const Env = Schema.Struct({ l: List, r: Item, set: Either, record: Either })
  const at = Path.from(Env)
  const env = (l: ReadonlyArray<string>): typeof Env.Type => ({
    l,
    r: { a: 1 },
    set: { of: new Set(['b', 'a']) },
    record: { of: { a: 1 } },
  })
  const answers = (term: Expr.Expr<typeof Env.Type, unknown>, l: ReadonlyArray<string>) => {
    const value = Expr.evaluate(term, env(l))
    expect(Compile.expr(term)(env(l))).toEqual({ ok: true, value })
    return value
  }

  it.each(lists)('beside a record, a list is the set: %j %j %j', (...items) => {
    const l = items.filter(each => each !== undefined)
    expect(answers(Rec.make(Either, { of: at.l }), l)).toStrictEqual({ of: ['a', 'b'] })
    expect(answers(Eq.is(at.set, Rec.make(Either, { of: at.l })), l)).toBe(true)
  })
  it('beside a record, a record is the record', () => {
    expect(answers(Rec.make(Either, { of: at.r }), [])).toStrictEqual({ of: { a: 1 } })
    expect(answers(Eq.is(at.record, Rec.make(Either, { of: at.r })), [])).toBe(true)
  })
  it.each(['a list', 'any value'] as const)(
    'beside %s, a list the two read alike is given, and one they read apart is refused by name',
    beside => {
      const made =
        beside === 'a list' ? Rec.make(Lists, { of: at.l }) : Rec.make(Open, { of: at.l })
      expect(answers(made, ['a', 'b'])).toStrictEqual({ of: ['a', 'b'] })
      expect(answers(made, [])).toStrictEqual({ of: [] })
      for (const l of [
        ['b', 'a'],
        ['a', 'a'],
      ]) {
        expect(Result.getOrThrow(Result.flip(Expr.evalResult(made, env(l))))).toMatchObject({
          reason: 'unsupported',
          detail: 'two alternatives of a union take it and read it apart',
        })
        expect(Compile.expr(made)(env(l))).toMatchObject({ ok: false })
      }
    },
  )
  it('one a function alone tells apart is refused as the term is built', () => {
    const Even = Schema.Struct({ s: Tags }).check(Schema.makeFilter(({ s }) => s.size % 2 === 0))
    const Odd = Schema.Struct({ of: Schema.Union([Even, Item]) })
    expect(() => Rec.make(Odd, { of: at.r })).toThrow('only a function of the value held')
  })
})

it('a step stores the set, and a page refuses to by name', () => {
  const step = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state: at }) => [Transition.set(at.p, Rec.make(P, { tags: at.l, a: 1 }))],
  })
  const from = state(['b', 'a', 'b'])
  const after = Result.getOrThrow(Transition.step(step, from, {})).state
  expect(after.p).toStrictEqual(held)
  expect(() => Compile.transition(step)).toThrow('a write to a declared set')
})
