/**
 * A read by a Schema gives the fields it declares and no other, so a term put
 * where such a read was gives them too, whatever kind of term it is: what a
 * composed function, policy or migration answers is what its parts answer when
 * they are run one after the other.
 */
import { Arr, Eq, Expr, Node, Opt, Ord, Path, Rec } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'
import * as Policy from '@doeixd/metakit/policy'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { enter } from '../src/enter.js'

const { Int, String: Text, Struct } = Schema
type Term = Expr.Expr<any, any>

const Wide = Struct({ a: Int, c: Int, o: Schema.Option(Struct({ v: Int, w: Int })) })
const Env = Struct({
  row: Wide,
  other: Wide,
  rows: Schema.Array(Wide),
  pick: Schema.Boolean,
  n: Int,
})
const wide = (a: number, v?: number) => ({
  a,
  c: a * 10,
  o: v === undefined ? Option.none() : Option.some({ v, w: 9 }),
})
/** Each key no Schema of its place declares is one a read must not see. */
const envs = [
  {
    row: { ...wide(1, 2), x: 9 },
    other: wide(3),
    rows: [wide(1), { ...wide(4, 5), x: 9 }],
    pick: true,
    n: 1,
  },
  { row: wide(1), other: wide(3, 7), rows: [], pick: false, n: 0 },
]
const $ = Path.from(Env) as any
const free: any = Path.of()

const Echo = Operation.define({
  id: 'test.widen',
  version: 1,
  args: [Int] as const,
  returns: Wide,
  nulls: 'strict',
  claims: { total: true },
})
const foreign = Operation.implementations(
  'js',
  Operation.implement(Echo, n => wide(n, 6)),
)

/** A term of each kind that may give a record, and one that may give a list of them. */
const records: Readonly<Record<string, any>> = {
  'a typed read': $.row,
  'a free read': free.row,
  'a record built': Rec.make(Wide, { a: $.n, c: 5, o: $.row.o } as any),
  'a literal': Expr.lit({ a: 1, c: 2, o: { v: 3, w: 4 } }),
  'a row found': Arr.find($.rows, (each: any) => Ord.gt(each.a, 1)),
  'an element': Expr.fromNode(
    Node.Call({ op: Arr.atOp, args: [Path.nodeOf($.rows), Path.nodeOf($.n)] }),
  ),
  'one of two': Expr.fromNode(
    Node.If({
      cond: Path.nodeOf($.pick),
      then: Path.nodeOf($.row),
      otherwise: Path.nodeOf($.other),
    }),
  ),
  'the first there': Opt.getOrElse(
    Arr.find($.rows, (each: any) => Ord.gt(each.a, 99)) as any,
    $.other,
  ),
  'a result of a foreign operation': (Echo as any)($.n),
}
const lists: Readonly<Record<string, Term>> = {
  'a typed list': $.rows,
  'a free list': free.rows,
  'a filtered list': Arr.keep($.rows, (each: any) => Ord.gt(each.a, 1)),
  'a filtered free list': Arr.keep(free.rows, (each: any) => Ord.gt(each.a, 1)),
  'a list with one more': Expr.fromNode(
    Node.Call({ op: Arr.appendOp, args: [Path.nodeOf($.rows), Path.nodeOf($.row)] }),
  ),
  'a list with one more that keeps a key no Schema declares': Expr.fromNode(
    Node.Call({ op: Arr.appendOp, args: [Path.nodeOf($.rows), Path.nodeOf(free.row)] }),
  ),
  'a list with one replaced': Arr.with($.rows, 0, $.row),
}

/** What a parameter may declare of such a record: fewer fields, the same, one more, and fewer at a depth. */
const places: Readonly<Record<string, Schema.Codec<any, any>>> = {
  fewer: Struct({ a: Int }),
  same: Wide,
  more: Struct({ a: Int, x: Schema.optionalKey(Int) }),
  'fewer inside': Struct({ o: Schema.Option(Struct({ v: Int })) }),
  'any value': Schema.Unknown,
  'a dictionary': Schema.Record(Text, Schema.Unknown),
  'a union told by its fields': Schema.Union([Struct({ a: Text }), Struct({ a: Int })]),
}

const within = (term: Term, slice: string): Term =>
  Expr.fromNode(Node.inSlice(Path.nodeOf(term), [slice]))
const evaluate = (term: Term, env: unknown) => Expr.evalResult(term, env, { foreign })
/** An answer, or that there is none; the words of a refusal are asked elsewhere. */
const said = (ask: () => unknown) => {
  try {
    const given = ask()
    if (!Result.isResult(given)) return given
    return Result.isSuccess(given) ? given.success : 'refused'
  } catch {
    return 'refused'
  }
}

/** The places that declare no Option, which hold what a term gives as it gives it. */
const undeclared = /any value$|a dictionary$/
/** What a place that declares `o` holds for the value a term gives: the parts store it before they read it again. */
const held = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(held)
    : typeof value === 'object' && value !== null && 'o' in value
      ? { ...value, o: Option.fromNullOr(value.o) }
      : value

type Place = Schema.Codec<any, any>
type Door = (place: Place, first: Term, second: (read: any) => any) => (env: unknown) => unknown
const doors: Readonly<Record<string, Door>> = {
  'f.bare': (place, first, second) => {
    const term = (Fn.make({ b: place }, ({ b }: any) => second(b)) as any).bare({ b: first })
    return env => evaluate(term, env)
  },
  'Policy.substituteNext': (place, first, second) => {
    const next = (Path.from(Struct({ next: Struct({ b: place }) })) as any).next.b
    const term = Policy.substituteNext(second(next), { b: within(first, 'row') } as any) as Term
    return env => evaluate(term, { row: env })
  },
}

const asked: Readonly<Record<string, (read: any) => any>> = {
  whole: read => read,
  equal: read => Eq.is(read, read),
  isNull: read => Opt.isNone(read),
}

describe.each(Object.entries(doors))('%s gives the fields declared, and no other', (_, door) => {
  it.each(
    Object.entries(places).flatMap(([name, place]) => [
      ...Object.entries(records).map(([kind, term]) => [name, kind, place, term] as const),
      ...Object.entries(lists).map(
        ([kind, term]) => [`a list of ${name}`, kind, Schema.Array(place), term] as const,
      ),
    ]),
  )('%s, given %s', (name, _kind, place, first) => {
    let answered = 0
    const stored = (value: unknown) => (undeclared.test(name) ? value : held(value))
    for (const ask of Object.values(asked)) {
      const composed = said(() => door(place, first, ask)) as (env: unknown) => unknown
      expect(typeof composed).toBe('function')
      const read = (Path.from(Struct({ b: place })) as any).b
      for (const env of envs) {
        const parts = said(() =>
          Result.flatMap(evaluate(first, env), b => evaluate(ask(read), { b: stored(b) })),
        )
        if (parts !== 'refused') answered++
        expect(said(() => composed(env))).toEqual(parts)
      }
    }
    expect(answered).toBeGreaterThan(0)
  })
})

describe('entering a place', () => {
  const cases = Object.entries(places).flatMap(([name, place]) =>
    Object.entries(records).map(([kind, term]) => [name, kind, place, term] as const),
  )
  it.each(cases)('%s twice is entering it once, given %s', (_name, _kind, place, term) => {
    const once = Result.getOrThrow(enter(Path.nodeOf(term), place.ast))
    const twice = Result.getOrThrow(enter(once, place.ast))
    for (const env of envs)
      expect(said(() => evaluate(Expr.fromNode(twice), env))).toEqual(
        said(() => evaluate(Expr.fromNode(once), env)),
      )
  })

  it('leaves out the conversion where the term is known to give those fields', () => {
    for (const kind of ['a typed read', 'a row found', 'an element']) {
      const node = Path.nodeOf(records[kind]!)
      expect(Result.getOrThrow(enter(node, Wide.ast))).toBe(node)
    }
    const list = Path.nodeOf(lists['a filtered list']!)
    expect(Result.getOrThrow(enter(list, Schema.Array(Wide).ast))).toBe(list)
    // What is added to a list may hold more than the list declares.
    const added = Path.nodeOf(lists['a list with one more']!)
    expect(Result.getOrThrow(enter(added, Schema.Array(Wide).ast))).not.toBe(added)
  })

  it('reads a union its stored form tells apart as running it does, and refuses one a function tells apart', () => {
    const row = Arr.find($.rows, () => Expr.lit(true))
    const taking = (b: any) => Fn.make({ b }, ({ b }: any) => b) as any
    const Told = Schema.Union([
      Struct({ a: Schema.Option(Int), c: Int }),
      Struct({ a: Int, c: Int }),
    ])
    expect(Fn.run(taking(Told), { b: { a: 1, c: 2 } })).toEqual({ a: 1, c: 2 })
    expect(Expr.evaluate(taking(Told).bare({ b: row }), envs[0])).toEqual({ a: 1, c: 10 })
    const small = Schema.makeFilter((value: { readonly c: number }) => value.c < 99)
    const Asked = Schema.Union([
      Struct({ a: Schema.Option(Int), c: Int }).check(small),
      Struct({ a: Int, c: Int }),
    ])
    expect(() => taking(Asked).bare({ b: row })).toThrow(
      /only a function of the value held tells apart.*literal field of its own/,
    )
  })
})

describe('Migration.compose', () => {
  it('gives the last version the fields the middle one stores', () => {
    const From = Struct({ row: Wide, n: Int })
    const Middle = Struct({ b: Struct({ a: Int }) })
    const To = Struct({ c: Schema.Unknown })
    const one = Migration.make({
      from: From,
      to: Middle,
      transform: ({ from }: any) => Rec.make(Middle, { b: from.row } as any),
    } as any) as any
    const two = Migration.make({
      from: Middle,
      to: To,
      transform: ({ from }: any) => Rec.make(To, { c: from.b } as any),
    } as any) as any
    const start = { row: wide(1, 2), n: 1 }
    const run = (m: any, v: unknown) => Result.getOrThrow(Migration.run(m, v as never) as any)
    expect(run(Migration.compose(one, two), start)).toEqual(run(two, run(one, start)))
    expect(run(Migration.compose(one, two), start)).toEqual({ c: { a: 1 } })
  })
})
