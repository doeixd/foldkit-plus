/**
 * A value known when a term is built stands in place of a read (`Fn.partial`,
 * an argument a call decodes, an argument that is a literal). The term then
 * answers as the function does run whole over the same values: the read takes
 * the value by its own forms, whatever kind of place it reads.
 */
import { Arr, Bool, Eq, Expr, Node, Opt, Path, Sets } from '@doeixd/metakit'
import * as Fn from '@doeixd/metakit/fn'
import { Effect, Option, Redacted, Schema } from 'effect'
import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import { fnHashes } from '../src/definitionHash.js'
import { HELD_READS } from '../src/heldRead.js'
import * as Keyed from '../src/keyedList.js'

const some = Option.some
const none = Option.none()
const { Int, String: Text, Struct, NullOr } = Schema
const MaybeInt = Schema.Option(Int)
const Held = Struct({ v: MaybeInt })
const Rows = Arr.keyed(Struct({ id: Text, v: MaybeInt }), row => row.id)
const rows = Keyed.make(Rows, [
  { id: 'a', v: some(1) },
  { id: 'b', v: none },
])

interface Kind {
  readonly field: Schema.Codec<any, any>
  readonly values: ReadonlyArray<unknown>
  /** Places inside the value, read beside the value whole. */
  readonly inside?: ReadonlyArray<ReadonlyArray<string>>
  /** More to ask of a typed read of it. */
  readonly asks?: Readonly<
    Record<string, (read: Expr.Expr<any, ReadonlyArray<any>>) => Expr.Expr<any, any>>
  >
}
const kinds: Readonly<Record<string, Kind>> = {
  'an Option': { field: MaybeInt, values: [none, some(1)] },
  'null or an Option': { field: NullOr(MaybeInt), values: [null, none, some(1)] },
  'undefined or null': {
    field: Schema.UndefinedOr(NullOr(Int)),
    values: [undefined, null, 1],
  },
  'a list of numbers': { field: Schema.Array(Int), values: [[], [1]] },
  'a list of Options': {
    field: Schema.Array(MaybeInt),
    values: [[], [some(1)], [none, some(2)]],
    asks: {
      empty: read => Arr.count(read, (each: any) => Opt.isNone(each)),
      total: read => Arr.sum(read, (each: any) => Opt.getOrElse(each, 5)),
    },
  },
  'a list of records': {
    field: Schema.Array(Held),
    values: [[], [{ v: none }, { v: some(3) }]],
    asks: { empty: read => Arr.any(read, (each: any) => Opt.isNone(each.v)) },
  },
  'a keyed list': {
    field: Rows,
    values: [rows],
    asks: {
      empty: read => Arr.count(read, (row: any) => Opt.isNone(row.v)),
      found: read =>
        Arr.any(read, (row: any) => Bool.and(Eq.is(row.id, 'b'), Opt.isNone(row.v)) as any),
    },
  },
  'a set of numbers': {
    field: Sets.of(Int),
    values: [new Set([2, 1])],
    asks: { count: read => Arr.count(read) },
  },
  'a set of text': { field: Sets.of(Text), values: [new Set(['a'])] },
  'a record': { field: Held, values: [{ v: none }, { v: some(1) }], inside: [['v']] },
  'a record in a record': {
    field: Struct({ r: Struct({ v: MaybeInt, l: Schema.Array(MaybeInt) }) }),
    values: [{ r: { v: some(1), l: [some(1)] } }, { r: { v: none, l: [] } }],
    inside: [['r'], ['r', 'v'], ['r', 'l']],
  },
  'any value': { field: Schema.Unknown, values: [null, 1, { a: some(1) }] },
  'a tuple': {
    field: Schema.Tuple([MaybeInt, Int]),
    values: [
      [some(1), 1],
      [none, 2],
    ],
    inside: [['0'], ['1']],
  },
  'an Option of a record': {
    field: Schema.Option(Struct({ v: Int })),
    values: [none, some({ v: 1 })],
    inside: [['v']],
  },
  'an Option of a record that holds one': {
    field: Schema.Option(Held),
    values: [none, some({ v: some(1) })],
    inside: [['v']],
  },
  text: { field: Text, values: ['a', '', '\uD800'] },
  'a number': { field: Int, values: [0, -0, 1] },
}

interface Read {
  readonly name: string
  readonly at: (field: Schema.Top, inside: ReadonlyArray<string>) => Expr.Expr<any, any>
}
const down = (from: any, segments: ReadonlyArray<string>): any =>
  segments.reduce((at, segment) => at[segment], from)
const typed: Read = {
  name: 'typed',
  at: (field, inside) => down(Path.from(Struct({ b: field })), ['b', ...inside]),
}
const reads: ReadonlyArray<Read> = [
  typed,
  { name: 'with no Schema', at: (_, inside) => down(Path.of(), ['b', ...inside]) },
  ...HELD_READS.flatMap(position =>
    (['declared', 'logical'] as const).map((terminal): Read => ({
      name: `${position}, ${terminal}`,
      at: (_, inside) => {
        const segments = ['b', ...inside]
        const positions = [...segments.map((): Node.HeldRead => 'storage'), position]
        const forms = { positions, terminal }
        return Expr.fromNode(Node.Path({ segments, ast: Option.none(), forms }))
      },
    })),
  ),
]

/** What `ask` gives, as text two answers are compared by. */
const answer = (ask: () => unknown): string => {
  try {
    const given = ask()
    return Keyed.isKeyed(given) ? answer(() => Keyed.toArray(given)) : inspect(given, { depth: 9 })
  } catch {
    return 'refused'
  }
}

const whole = (read: any) => read
const isNone = (read: any) => Opt.isNone(read)

/** Each function of `b` over `kind`, and what it is asked of. */
const functionsOver = ({ field, inside = [], asks = {} }: Kind) => [
  ...reads.flatMap(read =>
    [[], ...inside].flatMap(segments =>
      Object.entries({ whole, isNone }).map(([asked, ask]) => ({
        name: `${asked} of b${segments.map(each => `.${each}`).join('')}, ${read.name}`,
        body: () => ask(read.at(field, segments)),
        read: () => read.at(field, segments),
      })),
    ),
  ),
  ...Object.entries(asks).map(([name, ask]) => ({
    name,
    body: () => ask(typed.at(field, [])),
    read: () => typed.at(field, []),
  })),
]

describe('a value fixed by Fn.partial is read as the parameter was', () => {
  it('rejects a fixed accessor before it can pass the check and supply another value', () => {
    const identity = Fn.make({ b: Int, c: Int }, ({ b }) => b)
    let reads = 0
    const fixed = {
      get b() {
        return ++reads === 1 ? 1 : 1.5
      },
    }
    expect(() => identity.partial(fixed)).toThrow(/data property for "b"/)
    expect(reads).toBe(0)
  })

  it('checks shared fixed arguments separately and substitutes the one admitted snapshot', () => {
    const same = Fn.make(
      { a: Struct({ n: Schema.Number }), b: Struct({ n: Int }), c: Int },
      ({ a, b }) => Eq.is(a.n, b.n),
    )
    let reads = 0
    const shared = new Proxy(
      { n: 1 },
      {
        getOwnPropertyDescriptor(target, key) {
          if (key === 'n') return { configurable: true, enumerable: true, value: ++reads }
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      },
    )
    expect(Fn.run(Fn.partial(same, { a: shared, b: shared }), { c: 0 })).toBe(true)
    expect(reads).toBe(1)
    const fraction = { n: 1.5 }
    expect(() => same.partial({ a: fraction, b: fraction })).toThrow(/"b" does not satisfy/)
  })

  it.each(Object.entries(kinds))('%s', (_, kind) => {
    const wrong: Array<string> = []
    let answered = 0
    for (const { name, body, read } of functionsOver(kind)) {
      const both = Fn.make({ b: kind.field, c: Int }, body)
      const inEnsures = Fn.make({ b: kind.field, c: Int }, ({ c }) => c).ensures(
        ({ params }: any) => Eq.is(Opt.isNone(params.b), Opt.isNone(params.b)),
      )
      for (const b of kind.values) {
        const encoded = Schema.encodeUnknownSync(kind.field)(b)
        // A read that carries no Schema may leave an Option as it is held, and no literal is one.
        const leaves = Option.exists(
          Option.liftThrowable(() =>
            Fn.run(Fn.make({ b: kind.field, c: Int }, read), { b: encoded, c: 1 }),
          )(),
          Option.isOption,
        )
        const parts = leaves ? 'refused' : answer(() => Fn.run(both, { b: encoded, c: 1 }))
        if (parts !== 'refused') answered++
        const fixed = answer(() => Fn.run(Fn.partial(both, { b }) as any, { c: 1 }))
        if (fixed !== parts) wrong.push(`${name} of ${inspect(b)}: ${fixed}, not ${parts}`)
        expect(Fn.run(Fn.partial(inEnsures, { b }) as any, { c: 1 })).toBe(1)
      }
    }
    expect(wrong).toEqual([])
    expect(answered).toBeGreaterThan(kind.values.length)
  })

  it('is refused at the call where the read refuses it, by the place', () => {
    const asValue = reads.find(read => read.name === 'value, declared')!
    const fn = Fn.make({ b: MaybeInt, c: Int }, () => asValue.at(MaybeInt, []))
    expect(() => Fn.run(fn, { b: none, c: 1 })).toThrow()
    expect(() => Fn.partial(fn, { b: none })).toThrow(/the read of "b" cannot read the value given/)
  })

  it('is not left out of the parameters a clause reads whole', () => {
    const fn = Fn.make({ b: Int, c: Int }, ({ c }) => c).ensures(({ params }) =>
      Eq.is(params, { b: 2, c: 1 }),
    )
    expect(Fn.run(fn, { b: 2, c: 1 })).toBe(1)
    expect(() => Fn.partial(fn, { b: 2 })).toThrow(
      /ensures clause 1 reads all of params.*Name each field.*: params\.b$/,
    )
    expect(Fn.run(Fn.partial(fn, {}), { b: 2, c: 1 })).toBe(1)
    expect(() =>
      Fn.partial(
        Fn.compose(
          fn,
          Fn.make({ r: Int }, ({ r }) => r),
        ),
        { b: 2 },
      ),
    ).toThrow(/ensures clause 1 of "compose\.first" reads all of params/)
    const from = Fn.make({ x: Int }, ({ x }) => x)
    const add = Fn.make({ b: Int }, ({ b }) => b).ensures(({ params }) => Eq.is(params, { b: 1 }))
    expect(() => Fn.compose(from, add)).toThrow(/reads all of params/)
    expect(() => Fn.contramap(add, { x: Int }, ({ x }) => ({ b: x }))).toThrow(
      /reads all of params/,
    )
  })

  it('is held as data where it is a keyed list, so the function has a hash', async () => {
    const Plain = Arr.keyed(Struct({ id: Text, v: Int }), row => row.id)
    const fn = Fn.make({ b: Plain, c: Int }, ({ b }) => Arr.sum(b, row => row.v))
    const hashOf = (v: number) =>
      Effect.runPromise(fnHashes(Fn.partial(fn, { b: Keyed.make(Plain, [{ id: 'a', v }]) })))
    expect(await hashOf(1)).toEqual(await hashOf(1))
    expect(await hashOf(2)).not.toEqual(await hashOf(1))
  })

  it('is in the hash as what is read of it', async () => {
    const orZero = Fn.make({ b: MaybeInt, c: Int }, ({ b }) => Opt.getOrElse(b, 0))
    const read = Expr.show(Fn.partial(orZero, { b: some(1) }).body)
    expect(read).toBe(Expr.show(Opt.getOrElse(Expr.lit<number | null>(1), 0)))
  })
})

describe('an argument of a call that is a value is read as the parameter is', () => {
  const Decoded = Schema.OptionFromNullOr(Int)
  it.each([null, 1])('one the call decodes: %s', given => {
    const isEmpty = Fn.make({ b: Decoded }, ({ b }) => Opt.isNone(b))
    const orSeven = Fn.make({ b: Decoded }, ({ b }) => Opt.getOrElse(b, 7))
    for (const fn of [isEmpty, orSeven] as ReadonlyArray<any>) {
      expect(Expr.eval(fn({ b: given }), {})).toBe(Fn.run(fn, { b: given }))
    }
  })

  it('one a clause reads among all the parameters', () => {
    const read = Expr.fromNode<any, any>(
      Node.Path({ segments: ['params'], ast: Option.none(), forms: undefined }),
    )
    const fn: any = Fn.make({ b: Decoded }, ({ b }) => Opt.getOrElse(b, 0)).ensures(() =>
      Eq.is(read, { b: 1 }),
    )
    expect(Fn.run(fn, { b: 1 })).toBe(1)
    expect(Expr.eval(fn({ b: 1 }), {})).toBe(1)
  })

  it('one with a key its Schema does not declare, which a clause that reads all of them is not given', () => {
    const fn = Fn.make({ b: Struct({ a: Int }) }, ({ b }) => b.a).ensures(({ params }) =>
      Eq.is(params, { b: { a: 1 } }),
    )
    const given = { a: 1, more: 2 }
    expect(Fn.run(fn, { b: given })).toBe(1)
    expect(Expr.eval(fn({ b: given }), {})).toBe(1)
  })

  it('one a key left out decodes to', () => {
    const Defaulted = MaybeInt.pipe(Schema.withDecodingDefaultKey(Effect.succeed(none)))
    const isEmpty: any = Fn.make({ b: Defaulted as any }, ({ b }: any) => Opt.isNone(b))
    expect(Expr.eval(isEmpty({}), {})).toBe(Fn.run(isEmpty, {}))
  })
})

describe('a secret fixed by Fn.partial', () => {
  const secret = 'hunter2'
  const Secret = Schema.Redacted(Text)
  it.each<readonly [string, Schema.Top, unknown, (b: any) => any]>([
    ['whole', Secret, Redacted.make(secret), b => b],
    ['asked about', Secret, Redacted.make(secret), b => Opt.isNone(b)],
    ['in a record', Struct({ t: Secret }), { t: Redacted.make(secret) }, b => b],
    ['in an Option', Schema.Option(Secret), some(Redacted.make(secret)), b => b],
    [
      'beside what is read',
      Struct({ t: Secret, n: Int }),
      { t: Redacted.make(secret), n: 1 },
      b => b.n,
    ],
  ])('is in no text of the function: %s', async (_, field, b, body) => {
    const fixed: any = Fn.partial(
      Fn.make({ b: field as any, c: Int }, ({ b }: any) => body(b)),
      { b },
    )
    const node = Path.nodeOf(fixed.body)
    const hashes = await Effect.runPromise(Effect.exit(fnHashes(fixed)))
    const texts = [
      Expr.show(fixed.body),
      JSON.stringify(node),
      inspect(node, { depth: 12 }),
      Node.termKey(node),
      inspect(hashes, { depth: 12 }),
    ]
    for (const text of texts) expect(text).not.toContain(secret)
  })
})
