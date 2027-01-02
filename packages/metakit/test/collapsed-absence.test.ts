/**
 * `Some(null)` and `None` read alike, as null. A term that reads such a field
 * by itself, or compares a value that holds one, is refused when it is built;
 * a term that only passes the place on keeps which of the two was held, stepped
 * and compiled (#977).
 */
import { Arr, Eq, Expr, Opt, Ord, Path, Rec, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Fn from '@doeixd/metakit/fn'
import * as Kept from '@doeixd/metakit/kept'
import * as Migration from '@doeixd/metakit/migration'
import * as Policy from '@doeixd/metakit/policy'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

const { Int, NullOr, Struct } = Schema
const Held = Struct({ n: Schema.Option(NullOr(Int)), k: Int })
const Nested = Struct({ n: Schema.Option(Schema.Option(Int)), k: Int })
const Outer = Struct({ inner: Held, b: Int })
const State = Struct({
  f: Schema.Boolean,
  held: Held,
  to: Held,
  outer: Outer,
  outer2: Outer,
  rows: Schema.Array(Held),
  one: Schema.Array(Held),
  maybe: NullOr(Held),
})
const step = { state: State, input: Struct({}), when: () => Expr.lit(true) }

const some = { n: Option.some(null), k: 1 }
const none = { n: Option.none(), k: 1 }
const start: typeof State.Type = {
  f: true,
  held: some,
  to: none,
  outer: { inner: some, b: 1 },
  outer2: { inner: none, b: 2 },
  rows: [some, none],
  one: [],
  maybe: some,
}

const copy = () =>
  Transition.make({ ...step, apply: ({ state: s }) => [Transition.set(s.to, s.held)] })

/** What a step of `move` leaves, and that the compiled step leaves the same or says it cannot be compiled. */
const stepped = (move: ReturnType<typeof copy>): typeof State.Type => {
  const { state } = Result.getOrThrow(Transition.step(move, start, {}))
  const compiled = Result.try(() => Compile.transition(move))
  if (Result.isSuccess(compiled))
    expect(compiled.success(start, {})).toMatchObject({ ok: true, state })
  else expect(String(compiled.failure)).toContain('LowerUnsupportedError')
  return state
}

const passedOn: Readonly<
  Record<string, readonly [ReturnType<typeof copy>, Partial<typeof State.Type>]>
> = {
  copy: [copy(), { to: some }],
  'copy of a list': [
    Transition.make({ ...step, apply: ({ state: s }) => [Transition.set(s.one, s.rows)] }),
    { one: [some, none] },
  ],
  'Expr.when': [
    Transition.make({
      ...step,
      apply: ({ state: s }) => [Transition.set(s.to, Expr.when(s.f, { then: s.held, else: s.to }))],
    }),
    { to: some },
  ],
  'Opt.getOrElse': [
    Transition.make({
      ...step,
      apply: ({ state: s }) => [Transition.set(s.to, Opt.getOrElse(s.maybe, s.to))],
    }),
    { to: some },
  ],
  'Arr.keep': [
    Transition.make({
      ...step,
      apply: ({ state: s }) => [
        Transition.set(
          s.one,
          Arr.keep(s.rows, row => Ord.gt(row.k, 0)),
        ),
      ],
    }),
    { one: [some, none] },
  ],
  'Arr.at': [
    Transition.make({
      ...step,
      apply: ({ state: s }) => [Transition.set(s.to, Opt.getOrElse(Arr.at(s.rows, 0), s.to))],
    }),
    { to: some },
  ],
  'Arr.find': [
    Transition.make({
      ...step,
      apply: ({ state: s }) => [
        Transition.set(
          s.to,
          Opt.getOrElse(
            Arr.find(
              s.rows,
              row => Eq.is(row.k, 1),
              row => row,
            ),
            s.to,
          ),
        ),
      ],
    }),
    { to: some },
  ],
  append: [
    Transition.make({ ...step, apply: ({ state: s }) => [Transition.append(s.one, s.held)] }),
    { one: [some] },
  ],
  removeWhere: [
    Transition.make({
      ...step,
      apply: ({ state: s }) => [Transition.removeWhere(s.rows, row => Eq.is(row.k, 9))],
    }),
    { rows: [some, none] },
  ],
  'patchWhere of another field': [
    Transition.make({
      ...step,
      apply: ({ state: s }) => [
        Transition.patchWhere(
          s.rows,
          row => Eq.is(row.k, 1),
          () => ({ k: 5 }),
        ),
      ],
    }),
    {
      rows: [
        { ...some, k: 5 },
        { ...none, k: 5 },
      ],
    },
  ],
  'Rec.with around it': [
    Transition.make({
      ...step,
      apply: ({ state: s }) => [Transition.set(s.outer2, Rec.with(s.outer, { b: 5 }))],
    }),
    { outer2: { inner: some, b: 5 } },
  ],
  'Rec.make around it': [
    Transition.make({
      ...step,
      apply: ({ state: s }) => [Transition.set(s.outer2, Rec.make(Outer, { inner: s.held, b: 5 }))],
    }),
    { outer2: { inner: some, b: 5 } },
  ],
  'Rec.get of the record that holds it': [
    Transition.make({
      ...step,
      apply: ({ state: s }) => [
        Transition.set(
          s.to,
          Rec.get(Rec.with(s.outer, { b: 5 }), r => r.inner),
        ),
      ],
    }),
    { to: some },
  ],
  'Rec.get of another field': [
    Transition.make({
      ...step,
      apply: ({ state: s }) => [
        Transition.set(
          s.held.k,
          Rec.get(Rec.with(s.outer, { b: 5 }), r => r.b),
        ),
      ],
    }),
    { held: { ...some, k: 5 } },
  ],
  'Rec.pick of another field, compared': [
    Transition.make({
      ...step,
      apply: ({ state: s }) => [
        Transition.set(
          s.f,
          Eq.is(
            Rec.pick(s.held, r => [r.k]),
            Rec.pick(s.to, r => [r.k]),
          ),
        ),
      ],
    }),
    { f: true },
  ],
}

describe('a place only passed on keeps what it held', () => {
  it.each(Object.entries(passedOn))('%s', (_, [move, changed]) => {
    expect(stepped(move)).toEqual({ ...start, ...changed })
  })

  it('is not asked for by a comparison with null', () => {
    const move = Transition.make({
      ...step,
      apply: ({ state: s }) => [Transition.set(s.f, Eq.is(s.maybe, null))],
    })
    expect(stepped(move)).toEqual({ ...start, f: false })
  })
})

describe('a migration that passes the place on keeps what it held', () => {
  const Doc = Struct({ a: Held })
  const field = Migration.make({
    from: Doc,
    to: Doc,
    transform: ({ from }) => Rec.make(Doc, { a: from.a }),
  })
  const whole = Migration.make({ from: Doc, to: Doc, transform: ({ from }) => from })
  it.each([
    ['a field', field],
    ['the whole', whole],
  ])('%s, run and compiled', (_, migration) => {
    for (const n of [Option.some(null), Option.none()]) {
      const doc = { a: { n, k: 1 } }
      expect(Result.getOrThrow(Migration.run(migration, doc))).toEqual(doc)
      expect(Compile.migration(migration)(doc)).toEqual({ ok: true, value: doc })
    }
  })
})

describe('a term that passes the place on to one read otherwise is refused where it is built', () => {
  const LOST =
    /stored by another Schema than it was read by, and ".*n" of it is an Option of a value that may be null/
  const More = Struct({ n: Schema.Option(NullOr(Int)), k: Int, z: Schema.optionalKey(Int) })
  const Either = Schema.Union([Held, Struct({ q: Int })])
  it.each([
    ['one optional field more', More],
    ['a union that has it as a member', Either],
    ['a part no Schema describes', Schema.Unknown],
  ])('%s', (_, To: any) => {
    const S = Struct({
      f: Schema.Boolean,
      a: Held,
      rows: Schema.Array(Held),
      t: To,
      ts: Schema.Array(To),
      deep: Struct({ t: To }),
      out: Struct({ i: Held, b: Int }),
    })
    const writes: Record<string, (s: any) => any> = {
      set: s => Transition.set(s.t, s.a),
      'a field of a record a term made': s =>
        Transition.set(
          s.t,
          (Rec.get as any)(Rec.with(s.out, { b: 5 } as any), (each: any) => each.i),
        ),
      'a branch': s => Transition.set(s.t, Expr.when(s.f, { then: s.a, else: { n: 1, k: 1 } })),
      'the other branch': s =>
        Transition.set(s.t, Expr.when(s.f, { then: { n: 1, k: 1 }, else: s.a })),
      append: s => Transition.append(s.ts, s.a),
      'the list': s => Transition.set(s.ts, s.rows),
      'inside a record': s =>
        Transition.set(s.deep, (Rec.make as any)(Struct({ t: To }), { t: s.a })),
    }
    for (const [name, write] of Object.entries(writes))
      expect(
        () =>
          Transition.make({
            state: S,
            input: Struct({}),
            apply: ({ state }: any) => [write(state)],
          } as any),
        name,
      ).toThrow(LOST)
    const Out: any = Struct({ a: To })
    expect(() =>
      Migration.make({
        from: Struct({ a: Held }),
        to: Out,
        transform: ({ from }: any) => from,
      } as any),
    ).toThrow(LOST)
    expect(() =>
      Migration.make({
        from: Struct({ a: Held }),
        to: Out,
        transform: ({ from }: any) => Rec.make(Out, { a: from.a } as any),
      } as any),
    ).toThrow(LOST)
  })

  it('is taken by a place that holds nothing one way there, or does not declare the part', () => {
    const S = Struct({
      a: Held,
      told: Struct({ n: NullOr(Int), k: Int }),
      less: Struct({ k: Int }),
    })
    const move: any = Transition.make({
      state: S,
      input: Struct({}),
      apply: ({ state: s }: any) => [Transition.set(s.told, s.a), Transition.set(s.less, s.a)],
    } as any)
    const from = { a: { n: Option.some(null), k: 1 }, told: { n: 4, k: 2 }, less: { k: 2 } }
    const after: any = Result.getOrThrow(Transition.step(move, from as never, {} as never))
    expect(after.state).toEqual({ a: from.a, told: { n: null, k: 1 }, less: { k: 1 } })
  })

  it('is asked of the members of a union that a value of this tag may be', () => {
    const two = Schema.Option(NullOr(Int))
    const one = Schema.Option(Int)
    const From = Schema.Union([
      Struct({ k: Schema.Literal('a'), v: two }),
      Struct({ k: Schema.Literal('b'), v: Int }),
    ])
    const moving = (a: Schema.Struct.Fields) => {
      const To = Schema.Union([
        Struct({ k: Schema.Literal('a'), ...a }),
        Struct({ k: Schema.Literal('b'), v: two }),
      ])
      return () =>
        Transition.make({
          state: Struct({ u: From, w: To }),
          input: Struct({}),
          apply: ({ state }: any) => [Transition.set(state.w, state.u)],
        } as any)
    }
    expect(moving({ v: one })).not.toThrow()
    expect(moving({ v: two, more: Schema.optionalKey(Int) })).toThrow(
      /by another Schema than it was read by, and "v" of it/,
    )
  })

  it('is asked of two members whose tags may both be left out', () => {
    const tag = (name: string) => Schema.optionalKey(Schema.Literal(name))
    const two = Schema.Option(NullOr(Int))
    const From = Struct({ k: tag('a'), v: two })
    const To = Struct({ k: tag('b'), v: two, more: Schema.optionalKey(Int) })
    expect(() =>
      Transition.make({
        state: Struct({ u: From, w: To }),
        input: Struct({}),
        apply: ({ state }: any) => [Transition.set(state.w, state.u)],
      } as any),
    ).toThrow(/by another Schema than it was read by, and "v" of it/)
  })

  it('is taken by a place that reads alike, whatever else differs', () => {
    const Wider = Struct({ k: Schema.Number, n: Schema.Option(NullOr(Schema.Number)) })
    const S = Struct({ a: Held, t: Wider, maybe: Schema.Option(Held) })
    const move = Transition.make({
      state: S,
      input: Struct({}),
      apply: ({ state: s }) => [Transition.set(s.t, s.a), Transition.set(s.maybe, s.a)],
    })
    const a = { n: Option.some(null), k: 1 }
    const from = { a, t: { k: 2, n: Option.none() }, maybe: Option.none() }
    expect(Result.getOrThrow(Transition.step(move, from, {})).state).toEqual({
      a,
      t: a,
      maybe: Option.some(a),
    })
  })
})

describe('a record moved to a place that declares fewer of its fields', () => {
  /** Each write of a wide record, or a list of them, where the place declares `n` and `k` alone. */
  const moves = (part: Schema.Codec<unknown>) => {
    const Few = Struct({ n: part, k: Int })
    const Wide = Struct({ n: part, k: Int, x: Int })
    const Box = Struct({ few: Few })
    const S = Struct({
      wide: Wide,
      wides: Schema.Array(Wide),
      few: Few,
      list: Schema.Array(Few),
      box: Box,
    })
    const asFew = Fn.make({ v: Few }, ({ v }) => v)
    const writes: Record<string, (s: any) => any> = {
      set: s => Transition.set(s.few, s.wide),
      append: s => Transition.append(s.list, s.wide),
      'a list': s => Transition.set(s.list, s.wides),
      'Rec.make': s => Transition.set(s.box, (Rec.make as any)(Box, { few: s.wide })),
      'through a function of the place': s =>
        Transition.set(s.few, (asFew as any).bare({ v: s.wide })),
    }
    const move = (name: string) =>
      Transition.make({
        state: S,
        input: Struct({}),
        apply: ({ state }: any) => [writes[name]!(state)],
      } as any)
    const from = (n: unknown): any => {
      const few = { n: Option.none(), k: 0 }
      const wide = { n, k: 1, x: 9 }
      return { wide, wides: [wide], few, list: [], box: { few } }
    }
    return { move, from }
  }
  const ways = ['set', 'append', 'a list', 'Rec.make']
  const wrote = (state: any) => [state.few, ...state.list, state.box.few].find(({ k }) => k === 1)
  const parts: ReadonlyArray<readonly [string, Schema.Codec<unknown>]> = [
    ['Option(NullOr(Int))', Schema.Option(NullOr(Int))],
    ['Option(Json)', Schema.Option(Schema.Json)],
    ['Option(Unknown)', Schema.Option(Schema.Unknown)],
  ]

  it.each(parts)('is refused where it is built, with %s in both', (_, part) => {
    for (const way of ways)
      expect(() => moves(part).move(way), way).toThrow(
        /"(\*\.)?n" of it is an Option of a value that may be null.*where this place only declares fewer fields, pass the value through a function that takes it by the Schema of this place$/,
      )
  })

  it('is stored with those fields where a read tells what each holds', () => {
    const { move, from } = moves(Schema.Option(Int))
    for (const way of ways)
      for (const n of [Option.none(), Option.some(2)])
        expect(
          wrote(Result.getOrThrow(Transition.step(move(way), from(n), {} as any)).state),
          way,
        ).toEqual({ n, k: 1 })
  })

  it.each(parts)('keeps what %s held through the function the refusal names', (_, part) => {
    const { move, from } = moves(part)
    const through = move('through a function of the place')
    for (const n of [Option.some(null), Option.none(), Option.some(2)])
      expect(wrote(Result.getOrThrow(Transition.step(through, from(n), {} as any)).state)).toEqual({
        n,
        k: 1,
      })
  })
})

const NULLABLE = /n".* is an Option of a value that may be null, which a path cannot tell from none/
const NESTED = /n".* is a nested Option/

/** Each term that reads the field by itself, or compares a value that holds it. */
const reading = <A extends typeof Held | typeof Nested>(field: A) => {
  const In = Struct({ held: field, to: field })
  const s: any = Path.forSchema(Struct({ held: field, to: field, outer: Struct({ inner: field }) }))
  const move = (transform: (from: any) => any) =>
    Migration.make({ from: In, to: In, transform: ({ from }: any) => transform(from) } as any)
  const passes = move(from => Rec.make(In, { held: from.held, to: from.to } as any))
  const record: any = Rec
  const next: any = Path.forSchema(Struct({ next: In })).next
  return {
    'the path itself': () => s.held.n,
    'Rec.with of nothing': () => Rec.with(s.held, {}),
    'Rec.with of another field': () => Rec.with(s.held, { k: 3 } as any),
    'Rec.merge': () => Rec.merge(s.held, s.to),
    'Rec.pick': () => record.pick(s.held, (r: any) => [r.n]),
    'Rec.omit': () => record.omit(s.held, (r: any) => [r.k]),
    'Rec.get': () =>
      record.get(
        record.get(Rec.with(s.outer, {}), (r: any) => r.inner),
        (r: any) => r.n,
      ),
    'Eq.is': () => Eq.is(s.held, s.to),
    'Eq.isNot': () => Eq.isNot(s.held, s.to),
    'Eq.equals': () => Eq.equals(s.held, s.to),
    'Eq.is of a record deeper in': () => Eq.is(s.outer, s.outer),
    'Eq.in': () => Eq.in(s.held, [{ n: null, k: 1 }] as any),
    'Eq.among': () => Eq.among(s.held, [{ n: null, k: 1 }] as any),
    'Kept.distinct': () => Kept.distinct(field, (row: any) => row),
    'Kept.distinct of a record deeper in': () => Kept.distinct(In, (row: any) => row),
    'Fn.make, before f.bare': () =>
      (Fn.make({ r: field }, ({ r }: any) => Rec.with(r, {})) as any).bare({ r: s.held }),
    'Policy.substituteNext': () =>
      Policy.substituteNext(Rec.with(next.held, {}) as any, { held: s.held } as any),
    'Migration.compose': () =>
      Migration.compose(
        passes,
        move(from => Rec.make(In, { held: Rec.with(from.held, {}), to: from.to } as any)) as any,
      ),
  }
}

describe.each([
  { of: 'a nullable value', field: Held, words: NULLABLE },
  { of: 'an Option', field: Nested, words: NESTED },
])('an Option of $of is refused where a term is built', ({ field, words }) => {
  it.each(Object.entries(reading(field)).map(([name, build]) => ({ name, build })))(
    '$name',
    ({ build }) => {
      expect(build).toThrow(words)
    },
  )
})

/** `Held` with the field as a read gives it: nothing in one way only. */
const Told = Struct({ n: NullOr(Int), k: Int })
const Pair = Struct({ b: Told, c: Told })
const Two = Struct({ held: Held, to: Held })
type Body = (b: any, c: any) => any

const bodies: Readonly<Record<string, Body>> = {
  'the whole of it': b => b,
  'its field': b => b.n,
  'Rec.with of nothing': b => Rec.with(b, {}),
  'a comparison with a literal': b => Eq.is(b, { n: null, k: 1 }),
  'a comparison with another': (b, c) => Eq.is(b, c),
}

/** A body composed over two records, and what running it on what was read of them gives. */
const doors: Readonly<Record<string, (body: Body) => (two: typeof Two.Type) => unknown>> = {
  'f.bare': body => {
    const f: any = Fn.make({ b: Told, c: Told }, ({ b, c }: any) => body(b, c))
    const { held, to } = Path.forSchema(Two)
    const term = f.bare({ b: held, c: to })
    return two => Expr.eval(term, two)
  },
  'Policy.substituteNext': body => {
    const next: any = Path.from(Struct({ next: Pair })).next
    const { held, to } = Path.from(Struct({ row: Two })).row
    const term: any = Policy.substituteNext(body(next.b, next.c), { b: held, c: to } as any)
    return two => Expr.eval(term, { row: two })
  },
  'Migration.compose': body => {
    const Out = Struct({ out: Schema.Unknown })
    const one: any = Migration.make({
      from: Two,
      to: Pair,
      transform: ({ from }: any) => Rec.make(Pair, { b: from.held, c: from.to } as any),
    } as any)
    const two: any = Migration.make({
      from: Pair,
      to: Out,
      transform: ({ from }: any) => Rec.make(Out, { out: body(from.b, from.c) }),
    } as any)
    const both = Migration.compose(one, two)
    const run = (migration: any, value: unknown): any =>
      Result.getOrThrow(Migration.run(migration, value as never))
    return value => {
      expect(run(both, value)).toEqual(run(two, run(one, value)))
      return run(both, value).out
    }
  },
}

describe.each(Object.entries(doors))(
  'a body that declares the field nullable, put by %s where an Option of a nullable value is held, answers as it does when it is run',
  (_, door) => {
    it.each(Object.entries(bodies))('%s', (_, body) => {
      const composed = door(body)
      const pair: any = Path.from(Pair)
      const alone: any = body(pair.b, pair.c)
      for (const held of [some, none, { n: Option.some(3), k: 1 }]) {
        const two = { held, to: none }
        const read = { n: Option.getOrNull(held.n), k: held.k }
        expect(composed(two)).toEqual(Expr.eval(alone, { b: read, c: { n: null, k: 1 } }))
      }
    })
  },
)

it('a write of what such a body gives keeps the place it passes on, and is refused where it builds one anew', () => {
  const written = (name: keyof typeof bodies) => {
    const f: any = Fn.make({ b: Told }, ({ b }: any) => bodies[name]!(b, b))
    const move = Transition.make({
      ...step,
      apply: ({ state: s }) => [Transition.set(s.to, f.bare({ b: s.held }))],
    })
    const from = { ...start, to: { n: Option.some(3), k: 1 } }
    return Transition.step(move, from, {})
  }
  expect(Result.getOrThrow(written('the whole of it')).state.to).toEqual(some)
  expect(String(Result.getFailure(written('Rec.with of nothing')))).toMatch(
    /does not say which of the two is meant/,
  )
})
