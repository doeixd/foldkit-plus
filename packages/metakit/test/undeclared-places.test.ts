/**
 * A place that declares nothing (`Schema.Unknown`) stores a value passed on to it as it was held: an
 * Option inside it stays an Option, a set a set. An Option or a set that is itself the value is
 * written as a term reads it. A value a term makes says neither, so storing one there is refused by
 * name where the Schema it was made by declares an Option or a set, or a field that holds nothing by
 * no null and is given what may be nothing: a key nobody wrote is never stored.
 *
 * `pnpm mutate packages/metakit/test/undeclared-places.mutations.ts`.
 */
import { Arr, Expr, Num, Opt, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Fn from '@doeixd/metakit/fn'
import * as Migration from '@doeixd/metakit/migration'
import * as Sql from '@doeixd/metakit/sql'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const { Array: List, Int, NullOr, Struct, Unknown } = Schema
const Keyed = Schema.Record(Schema.String, Unknown)
const One = Struct({ n: Schema.Option(Int) })
const Both = Struct({ v: Sets.of(Int), o: Schema.Option(Int) })
const Open = Struct({ a: Unknown })
const Part = Struct({ n: Unknown })
const Absent = Struct({ k: Schema.UndefinedOr(Int), n: Schema.Option(Int) })
const Loose = Struct({ a: Schema.optionalKey(Int), k: Int })
const State = Struct({
  absent: Absent,
  loose: Loose,
  parts: Struct({ k: Unknown, n: Unknown }),
  yes: Schema.Boolean,
  one: One,
  ones: List(One),
  both: Both,
  whole: Unknown,
  open: Open,
  list: List(Unknown),
  opens: List(Open),
})
const some = Option.some(2)
const one = { n: some }
const both = { v: new Set([2, 1]), o: some }
const start: typeof State.Type = {
  absent: { k: undefined, n: some },
  loose: { k: 1 },
  parts: { k: 0, n: 0 },
  yes: true,
  one,
  ones: [one, { n: Option.none() }],
  both,
  whole: 0,
  open: { a: 0 },
  list: [],
  opens: [],
}

type To = 'parts' | 'whole' | 'open' | 'list' | 'opens'
const writing = (to: To, value: (state: any) => unknown) =>
  Transition.make({
    state: State,
    input: Struct({}),
    // cast: any term goes to a place that declares nothing, whichever of the four it is
    apply: ({ state }) => [Transition.set((state as any)[to], value(state) as never)],
  })
/** What the step stores, and the page: both, or the test fails. */
const stored = (to: To, value: (state: any) => unknown): unknown => {
  const step = writing(to, value)
  const after = Result.getOrThrow(Transition.step(step, start, {})).state
  const page = Compile.transition(step)(start as never, {})
  expect(page).toMatchObject({ ok: true, state: after })
  return after[to]
}
const made =
  /made by a Schema that declares "[\w.*]+" of it (?:an Option|a set|a key that may be left out|a value that may be undefined), and the place it goes to declares nothing there/

describe('a value passed on to a place that declares nothing', () => {
  const same = (schema: Schema.Top) => Fn.make({ b: schema } as any, ({ b }: any) => b) as any
  it.each<[string, To, (state: any) => unknown, unknown]>([
    ['a record', 'whole', s => s.both, both],
    ['a record, in a field', 'open', s => Rec.make(Open, { a: s.both }), { a: both }],
    ['a record, in a list', 'list', s => Arr.make(List(Unknown), [s.one]), [one]],
    [
      'a record, in a record of a list',
      'opens',
      s => Arr.make(List(Open), [Rec.make(Open, { a: s.one })]),
      [{ a: one }],
    ],
    ['a record beside an undefined', 'parts', s => s.absent, start.absent],
    ['a record with a key left out', 'whole', s => s.loose, { k: 1 }],
    ['a key left out, in a list', 'list', s => Arr.make(List(Unknown), [s.loose]), [{ k: 1 }]],
    ['a list', 'whole', s => s.ones, start.ones],
    [
      'the second row of a parameter that says nothing of a part',
      'list',
      s => Arr.keep(same(List(Part)).bare({ b: s.ones }), (row: any) => Opt.isNone(row.n)),
      [start.ones[1]],
    ],
    ['a list, to a list', 'list', s => s.ones, start.ones],
    [
      'a list, by a parameter that says nothing',
      'list',
      s => same(List(Unknown)).bare({ b: s.ones }),
      start.ones,
    ],
    [
      'rows of a parameter that says nothing of a part',
      'list',
      s => Arr.keep(same(List(Part)).bare({ b: s.ones }), () => s.yes),
      start.ones,
    ],
    ['a branch', 'whole', s => Expr.when(s.yes, { then: s.one, else: s.both } as any), one],
    ['a parameter', 'whole', s => same(One).bare({ b: s.one }), one],
  ])('keeps what %s holds as it is held', (_, to, value, want) => {
    expect(stored(to, value)).toEqual(want)
  })

  it('keeps what one row of a parameter that says nothing of a part holds', () => {
    // `Arr.at` has no compiled form.
    const row = writing('whole', s =>
      Opt.getOrElse(Arr.at(same(List(Part)).bare({ b: s.ones }), 0) as any, s.one),
    )
    expect(Result.getOrThrow(Transition.step(row, start, {})).state.whole).toEqual(one)
  })

  it.each<[string, (state: any) => unknown, unknown]>([
    ['an Option is what it holds', s => s.one.n, 2],
    ['a set is its list', s => s.both.v, [1, 2]],
  ])('is given the value itself as a term reads it: %s', (_, value, want) => {
    expect(stored('whole', value)).toEqual(want)
  })
})

describe('a value a term makes, to a place that declares nothing, is refused', () => {
  const Outer = Struct({ r: One })
  it.each<[string, To, (state: any) => unknown]>([
    ['a record of an Option', 'whole', s => Rec.make(One, { n: s.one.n })],
    ['a record of a set', 'whole', s => Rec.make(Both, { v: s.both.v, o: s.one.n })],
    ['a record in a field', 'open', s => Rec.make(Open, { a: Rec.make(One, { n: s.one.n }) })],
    [
      'a record a function makes',
      'whole',
      s =>
        (Fn.make({ b: Schema.Option(Int) }, ({ b }) => Rec.make(One, { n: b })) as any).bare({
          b: s.one.n,
        }),
    ],
    ['a record around a value read', 'whole', s => Rec.make(Outer, { r: s.one })],
    ['a record that says nothing of a value read', 'whole', s => Rec.make(Open, { a: s.one })],
    ['a list around a value read', 'whole', s => Arr.make(List(One), [s.one])],
    [
      'a branch',
      'whole',
      s => Expr.when(s.yes, { then: Rec.make(One, { n: s.one.n }), else: s.one }),
    ],
    ['Rec.with of a record made', 'whole', s => Rec.with(Rec.make(One, { n: s.one.n }), { n: 3 })],
  ])('%s', (_, to, value) => {
    expect(() => writing(to, value)).toThrow(made)
  })

  const Lost = Struct({ k: Schema.UndefinedOr(Int) })
  it.each<[string, (state: any) => unknown]>([
    ['a key left out, given a field that is', s => Rec.make(Loose, { a: s.loose.a, k: 1 })],
    ['a key left out, given a null', s => Rec.make(Loose, { a: null, k: s.loose.k } as never)],
    ['an undefined', s => Rec.make(Lost, { k: s.absent.k })],
    ['a key left out of a value read, in a list', s => Arr.make(List(Loose), [s.loose])],
    ['a key left out of a value read, in a record', s => Rec.make(Open, { a: s.loose })],
    [
      'a key left out, by a branch',
      s => Rec.make(Loose, { a: Expr.when(s.yes, { then: s.loose.a, else: 3 }), k: 1 }),
    ],
  ])('where it would hold a null nobody wrote: %s', (_, value) => {
    expect(() => writing('whole', value)).toThrow(made)
  })

  const Nulls = Struct({ a: Schema.optionalKey(NullOr(Int)), k: Int })
  it.each<[string, (state: any) => unknown, unknown]>([
    ['a key its author left out', s => Rec.make(Loose, { k: s.loose.k }), { k: 1 }],
    ['a key given a value', s => Rec.make(Loose, { a: 7, k: s.loose.k }), { a: 7, k: 1 }],
    [
      'a key given a number a term counts',
      s => Rec.make(Loose, { a: Num.add(s.loose.k, 1), k: 1 }),
      { a: 2, k: 1 },
    ],
    [
      'a key given another value for nothing',
      s => Rec.make(Loose, { a: Opt.getOrElse(s.loose.a, s.loose.k), k: 1 }),
      { a: 1, k: 1 },
    ],
    ['a key that takes a null', s => Rec.make(Nulls, { a: s.loose.a, k: 1 }), { a: null, k: 1 }],
  ])('and not where it holds what was given: %s', (_, value, want) => {
    expect(stored('whole', value)).toEqual(want)
  })

  it.each<[string, To, (state: any) => unknown]>([
    ['a record', 'whole', s => s.both],
    ['a record in a field', 'open', s => Rec.make(Open, { a: s.one })],
    ['a list', 'list', s => s.ones],
    ['a row found', 'whole', s => Opt.getOrElse(Arr.at(s.ones, 0) as any, s.one)],
  ])('and so is the literal a residual makes of %s', (_, to, value) => {
    const left = (state: any) => Expr.residualize(value(state) as any, { state: start } as never)
    expect(() => writing(to, left)).toThrow(made)
  })
})

describe('two migrations composed store what they store one after the other', () => {
  const run = (migration: any, value: unknown): unknown =>
    Result.getOrThrow(Migration.run(migration, value as never))
  const move = (from: any, to: any, transform: (from: any) => unknown): any =>
    Migration.make({ from, to, transform: ({ from }: any) => transform(from) } as any)
  const From = Struct({ a: One })
  const End = Struct({ c: Unknown })

  it.each<[string, Schema.Top, unknown]>([
    ['the place between declares the Option too', Struct({ b: One }), { c: one }],
    [
      'the place between declares a nullable value',
      Struct({ b: Struct({ n: NullOr(Int) }) }),
      { c: { n: 2 } },
    ],
    ['the place between says nothing', Struct({ b: Unknown }), { c: one }],
  ])('%s', (_, Between, want) => {
    const first = move(From, Between, from => Rec.make(Between as any, { b: from.a } as any))
    const second = move(Between, End, from => Rec.make(End, { c: from.b }))
    expect(run(second, run(first, { a: one }))).toEqual(want)
    expect(run(Migration.compose(first, second), { a: one })).toEqual(want)
  })

  it('leaves a key out that no member but one that declares nothing takes left out', () => {
    const Held = Struct({ v: Schema.optionalKey(Unknown) })
    const Either = Schema.Union([Struct({ v: Schema.Option(Int) }), Unknown])
    const [A, B, C] = [Struct({ a: Held }), Struct({ b: Either }), Struct({ c: Either })]
    const first = move(A, B, from => Rec.make(B, { b: from.a }))
    const second = move(B, C, from => Rec.make(C, { c: from.b }))
    expect(run(second, run(first, { a: {} }))).toEqual({ c: {} })
    expect(run(Migration.compose(first, second), { a: {} })).toEqual({ c: {} })
  })

  it('keeps what a record moved to one of any key holds', () => {
    const To = Struct({ b: Keyed })
    const moving = move(Struct({ a: Both }), To, from => Rec.make(To, { b: from.a }))
    expect(run(moving, { a: both })).toEqual({ b: both })
  })

  it('refuses a value the first makes, which stored alone is held as its own place declares', () => {
    const Between = Struct({ b: One })
    const first = move(From, Between, from =>
      Rec.make(Between, { b: Rec.make(One, { n: from.a.n }) } as any),
    )
    const second = move(Between, End, from => Rec.make(End, { c: from.b }))
    expect(run(second, run(first, { a: one }))).toEqual({ c: one })
    expect(() => Migration.compose(first, second)).toThrow(made)
  })
})

describe('an UPDATE', () => {
  const Row = Struct({ id: Int, u: Unknown, ur: Part, ul: List(Unknown) })
  const Input = Struct({ o: Schema.Option(Int), r: One, l: List(Schema.Option(Int)) })
  const update = (value: (state: any, input: any) => unknown) =>
    Sql.toUpdate(
      't',
      Transition.make({
        state: Row,
        input: Input,
        apply: ({ state, input }: any) => [value(state, input)],
      } as any) as any,
      { o: some, r: one, l: [Option.none(), some] } as never,
      { dialect: 'sqlite' },
    )

  it.each<[string, (state: any, input: any) => unknown]>([
    ['a record', (s, i) => Transition.set(s.u, i.r)],
    ['a record, to a part that says nothing', (s, i) => Transition.set(s.ur, i.r)],
    ['a list', (s, i) => Transition.set(s.ul, i.l)],
  ])('refuses to bind %s of the input the step stores as it is held', (_, value) => {
    expect(String(Result.getOrThrow(Result.flip(update(value))))).toMatch(made)
  })

  it('binds an Option itself as the step stores it', () => {
    expect(Result.getOrThrow(update((s, i) => Transition.set(s.u, i.o)))).toMatchObject({
      params: expect.arrayContaining([2]),
    })
  })
})
