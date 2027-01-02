/**
 * Every operation whose result the kernel gives a Schema, asked what it gives by each reader of that
 * Schema: a value there, none, a null inside it, and a set operand. The expected values are stated
 * here, not read off a second reader.
 *
 * `pnpm mutate packages/metakit/test/term-result-schema.mutations.ts`
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Opt, Path, Rec, Sets } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Kept from '@doeixd/metakit/kept'

const Int = Schema.Int
const Item = Schema.Struct({ n: Schema.Option(Int), m: Schema.NullOr(Int) })
const Other = Schema.Struct({ n: Schema.Option(Int), extra: Int })
const Row = Schema.Struct({
  xs: Schema.Array(Int),
  items: Schema.Array(Item),
  others: Schema.Array(Other),
  o: Schema.Option(Int),
  p: Schema.Option(Int),
  one: Schema.NullOr(Item),
  s: Sets.of(Int),
  flag: Schema.Boolean,
})
type Value = typeof Row.Type

const full: Value = {
  xs: [1, 2],
  items: [{ n: Option.some(7), m: null }],
  others: [{ n: Option.some(7), extra: 1 }],
  o: Option.some(3),
  p: Option.none(),
  one: { n: Option.some(9), m: 4 },
  s: new Set([1, 2]),
  flag: true,
}
const empty: Value = {
  xs: [],
  items: [],
  others: [],
  o: Option.none(),
  p: Option.some(5),
  one: null,
  s: new Set(),
  flag: false,
}
const holed: Value = { ...full, items: [{ n: Option.none(), m: null }] }

const $: any = Path.forSchema(Row)
const A: any = Arr
const any = () => true

/** A term over a row, with what each row's read gives. */
interface Case {
  readonly term: (r: any) => any
  readonly reads: ReadonlyArray<readonly [Value, unknown]>
  /** What a last map keeps of each row, where it is not what is read: the term holds a place. */
  readonly keeps?: ReadonlyArray<unknown>
  /** A page has no lowering for the operation, and says so. */
  readonly evaluated?: 'only'
}

const item = (n: number | null, m: number | null) => ({ n, m })

const cases: Readonly<Record<string, Case>> = {
  'at, of numbers': {
    evaluated: 'only',
    term: r => A.at(r.xs, 0),
    reads: [
      [full, 1],
      [empty, null],
    ],
  },
  'at, of records': {
    evaluated: 'only',
    term: r => A.at(r.items, 0),
    reads: [
      [full, item(7, null)],
      [empty, null],
      [holed, item(null, null)],
    ],
  },
  'find, a field': {
    term: r => A.find(r.items, any, (each: any) => each.n),
    reads: [
      [full, 7],
      [empty, null],
      [holed, null],
    ],
  },
  'find, a number': {
    term: r => A.find(r.xs, any),
    reads: [
      [full, 1],
      [empty, null],
    ],
  },
  'find, a record': {
    term: r => A.find(r.items, any),
    reads: [
      [full, item(7, null)],
      [empty, null],
      [holed, item(null, null)],
    ],
  },
  'keep, of records': {
    term: r => A.keep(r.items, any),
    reads: [
      [full, [item(7, null)]],
      [empty, []],
      [holed, [item(null, null)]],
    ],
    // A map keeps whole rows of a list as they are held, at HEAD too.
    keeps: [[{ n: Option.some(7), m: null }], [], [{ n: Option.none(), m: null }]],
  },
  'keep, of a set': {
    term: r => A.keep(r.s, any),
    reads: [
      [full, [1, 2]],
      [empty, []],
    ],
  },
  'at, of a set': {
    evaluated: 'only',
    term: r => A.at(r.s, 0),
    reads: [
      [full, 1],
      [empty, null],
    ],
  },
  'with, of a set': { evaluated: 'only', term: r => A.with(r.s, 0, 2), reads: [[full, [2, 2]]] },
  'with, of records': {
    evaluated: 'only',
    term: r => A.with(r.items, 0, A.at(r.items, 0)),
    reads: [
      [full, [item(7, null)]],
      [holed, [item(null, null)]],
    ],
  },
  'a field of a record that may be none': {
    evaluated: 'only',
    term: () => Rec.get(Path.forSchema(Row).one, one => one.n),
    reads: [
      [full, 9],
      [empty, null],
    ],
  },
  'coalesce of a find': {
    term: r => Opt.getOrElse(A.find(r.xs, any), 0),
    reads: [
      [full, 1],
      [empty, 0],
    ],
  },
  'coalesce of two places': {
    term: r => Opt.getOrElse(r.o, r.p),
    reads: [
      [full, 3],
      [empty, 5],
    ],
    keeps: [Option.some(3), Option.some(5)],
  },
  'a choice of two places': {
    term: r => Expr.when(r.flag, { then: r.o, else: r.p }),
    reads: [
      [full, 3],
      [empty, 5],
    ],
    keeps: [Option.some(3), Option.some(5)],
  },
  'a choice of a place and a find': {
    term: r => Expr.when(r.flag, { then: r.o, else: A.find(r.xs, any) }),
    reads: [
      [full, 3],
      [empty, null],
    ],
  },
}

const kept = (term: (r: any) => any, row: Value): unknown =>
  Kept.evaluatePipeline(
    Kept.pipe(Schema.Array(Row), Kept.map(Row, term as never)) as never,
    [['a', row]] as never,
  )

describe.each(Object.entries(cases))('%s', (_, { term, reads, keeps, evaluated }) => {
  it.each(reads.map(([row, read], at) => [at, row, read] as const))('row %i', (at, row, read) => {
    expect(Expr.evaluate(term($) as never, row as never)).toStrictEqual(read)
    if (evaluated === 'only')
      expect(() => (Compile as any).expr(term($))).toThrow('has no lowering')
    else expect((Compile as any).expr(term($))(row)).toStrictEqual({ ok: true, value: read })
    expect(kept(term, row)).toStrictEqual(Kept.keptValue([keeps === undefined ? read : keeps[at]]))
    expect(Expr.evaluate((Eq as any).is(term($), read), row as never)).toBe(true)
    expect(Expr.evaluate((Eq as any).is(term($), term($)), row as never)).toBe(true)
  })
})

describe('two sides of unlike records', () => {
  const ask = (left: any, right: any, row: Value) =>
    Expr.evaluate((Eq as any).is(left, right), row as never)

  it.each([
    ['at', () => A.at($.items, 0), () => A.at($.others, 0)],
    ['find', () => A.find($.items, any), () => A.find($.others, any)],
  ])('are compared where both may give nothing (%s)', (_, left, right) => {
    expect(ask(left(), right(), empty)).toBe(true)
    expect(ask(left(), right(), full)).toBe(false)
  })

  it('are refused where one must give a record', () => {
    expect(() => ask(A.at($.items, 0), Rec.make(Other, { n: 1, extra: 1 }), empty)).toThrow(
      'can never be equal',
    )
  })
})

it('a list made from a set is compared as a list', () => {
  const edited = A.with($.s, 0, 2)
  expect(Expr.evaluate((Eq as any).is(edited, [2, 2]), full as never)).toBe(true)
  expect(Expr.evaluate((Eq as any).is(edited, [2]), full as never)).toBe(false)
  // The set itself is still compared as a set.
  expect(Expr.evaluate((Eq as any).is($.s, [2, 1, 1]), full as never)).toBe(true)
})

it('presence of a literal built by hand is one answer on every reader', () => {
  const lit = (value: unknown) => (Expr as any).fromNode((Node as any).Lit({ value }))
  const asked = [
    [Opt.isSome(lit([Option.some(1)])), true],
    [Opt.isNone(lit([Option.some(1)])), false],
    [Opt.isNone(lit(Option.none())), true],
  ] as const
  for (const [term, expected] of asked) {
    expect(Expr.evaluate(term as never, {} as never)).toBe(expected)
    expect((Compile as any).expr(term)({})).toStrictEqual({ ok: true, value: expected })
  }
})
