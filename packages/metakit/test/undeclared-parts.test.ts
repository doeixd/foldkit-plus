/**
 * Below a place whose Schema says nothing (`Unknown`, `Any`, `Json`) a value is read, stored and
 * emitted as it is held, but for its text and its numbers (`docs/semantics.md`, "What a path reads").
 * Each value states what is expected of it here, on its own: two readers that agree may both be wrong.
 *
 * What the rule changes, and nothing else may:
 * - a number that is -0 is 0, and a lone surrogate is U+FFFD (`part`);
 * - the value a term reads itself, not a part of one, holds nothing as null and a set as its list (`term`);
 * - an array with a gap or a property of its own, a getter and a hidden key are refused by every reader.
 */
import { Effect, Duration, HashSet, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Fn from '@doeixd/metakit/fn'
import * as Interpreter from '@doeixd/metakit/interpreter'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Migration from '@doeixd/metakit/migration'

const { Int, Struct } = Schema

class Point {
  readonly a = 1
}
const mark = Symbol('mark')
const Row = Struct({ id: Schema.String })
const Rows = Arr.keyed(Row, row => row.id)

/** What a value is, in full: its kind, its own keys (symbols too), and those that are hidden or read by a getter. */
const text = (value: unknown): string => {
  if (Object.is(value, -0)) return '-0'
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value !== 'object' || value === null) return String(value)
  const all = (items: Iterable<unknown>): string => [...items].map(text).join(', ')
  if (Option.isOption(value))
    return Option.match(value, { onNone: () => 'None', onSome: held => `Some(${text(held)})` })
  if (value instanceof Set) return `Set{${all(value)}}`
  if (value instanceof Map) return `Map{${all(value)}}`
  if (value instanceof Date) return `Date(${value.getTime()})`
  if (value instanceof RegExp) return String(value)
  if (value instanceof Uint8Array) return `Bytes(${value.join()})`
  if (HashSet.isHashSet(value)) return `HashSet{${all(value)}}`
  if (Duration.isDuration(value)) return `Duration(${Duration.toMillis(value)})`
  if (Keyed.isKeyed(value)) return `Keyed[${all(Keyed.toArray(value))}]`
  const own = Reflect.ownKeys(value)
    .filter(key => !(Array.isArray(value) && key === 'length'))
    .map(key => {
      const held = Object.getOwnPropertyDescriptor(value, key)
      const shown = held?.get === undefined ? text(held?.value) : 'a getter'
      return `${held?.enumerable === true ? '' : 'hidden '}${String(key)}: ${shown}`
    })
  if (Array.isArray(value)) return `[${own.join(', ')}]`
  const proto: unknown = Object.getPrototypeOf(value)
  const kind = proto === Object.prototype || proto === null ? '' : value.constructor.name
  return `${kind}{${own.join(', ')}}`
}

interface Held {
  readonly name: string
  readonly make: () => unknown
  /** What a part that holds it reads as, and is stored as. */
  readonly part: string
  /** What a term that reads it alone gives, where that is not `part`; none where it is refused. */
  readonly term?: Option.Option<string>
  /** Whether a step's state may hold it: one no copy makes again is only read. */
  readonly isStored: boolean
  /** Whether an equality of two of it answers `true`; else it refuses. */
  readonly isCompared: boolean
  /** Set where a set that holds it has no order, so that an equality of two such sets refuses (#989). */
  readonly hasNoOrder?: true
  /** What a step stores of a part it passes on alone, where that is not `part`. */
  readonly passedOn?: string
}
const stored = { isStored: true, isCompared: true }
const passed = { isStored: true, isCompared: false }
const onlyRead = { isStored: false, isCompared: false }

const values: ReadonlyArray<Held> = [
  {
    name: 'a set',
    make: () => new Set([2, 1]),
    part: 'Set{2, 1}',
    term: Option.some('[0: 1, 1: 2]'),
    ...stored,
  },
  {
    name: 'a set of two records alike',
    make: () => new Set([{ id: 1 }, { id: 1 }]),
    part: 'Set{{id: 1}, {id: 1}}',
    term: Option.some('[0: {id: 1}]'),
    ...stored,
  },
  {
    name: 'a set of what a term reads otherwise',
    make: () => new Set([-0, '\ud800']),
    part: 'Set{0, "\ufffd"}',
    term: Option.some('[0: 0, 1: "\ufffd"]'),
    ...stored,
  },
  {
    name: 'a HashSet',
    make: () => HashSet.make(1),
    part: 'HashSet{1}',
    isStored: false,
    isCompared: true,
    hasNoOrder: true,
  },
  {
    name: 'a keyed list',
    make: () => Keyed.make(Rows, [{ id: 'b' }, { id: 'a' }]),
    part: 'Keyed[{id: "b"}, {id: "a"}]',
    ...stored,
  },
  {
    name: 'undefined',
    make: () => undefined,
    part: 'undefined',
    term: Option.some('null'),
    ...stored,
  },
  { name: 'null', make: () => null, part: 'null', ...stored },
  { name: 'a some', make: () => Option.some(1), part: 'Some(1)', term: Option.none(), ...passed },
  {
    name: 'a some of text no database holds',
    make: () => Option.some('\ud800'),
    part: 'Some("\ufffd")',
    term: Option.none(),
    ...passed,
  },
  {
    name: 'a some of what a term reads otherwise',
    make: () => Option.some({ a: '\ud800', c: new Set(['\ud800']) }),
    part: 'Some({a: "\ufffd", c: Set{"\ufffd"}})',
    term: Option.none(),
    ...passed,
  },
  { name: 'a none', make: () => Option.none(), part: 'None', term: Option.none(), ...passed },
  { name: 'a map', make: () => new Map([['b', 1]]), part: 'Map{[0: "b", 1: 1]}', ...passed },
  { name: 'a date', make: () => new Date(5), part: 'Date(5)', ...stored },
  { name: 'a pattern', make: () => /a/g, part: '/a/g', ...stored, hasNoOrder: true },
  { name: 'bytes', make: () => new Uint8Array([1, 2]), part: 'Bytes(1,2)', ...passed },
  {
    name: 'a duration',
    make: () => Duration.millis(3),
    part: 'Duration(3)',
    isStored: false,
    isCompared: true,
  },
  { name: 'an instance', make: () => new Point(), part: 'Point{a: 1}', ...onlyRead },
  {
    name: 'a record with a symbol',
    make: () => ({ n: 1, [mark]: 7 }),
    part: '{n: 1, Symbol(mark): 7}',
    ...stored,
  },
  {
    name: 'a list of nothing',
    make: () => [undefined, null],
    part: '[0: undefined, 1: null]',
    ...stored,
  },
  // A place that declares nothing keeps the sign of a zero passed on whole; a read of it gives 0.
  { name: 'minus zero', make: () => -0, part: '0', ...stored, passedOn: '-0' },
  {
    name: 'text no database holds',
    make: () => ({ '\ud800': '\ud800' }),
    part: '{\ufffd: "\ufffd"}',
    ...stored,
  },
]

const refused: ReadonlyArray<readonly [string, () => unknown]> = [
  ['an array with a gap', () => Object.assign([1], { 2: 3 })],
  ['an array with a property', () => Object.assign([1, 2], { total: 3 })],
  ['a match of a pattern', () => /a/.exec('cat')],
  [
    'a getter',
    () => ({
      get g() {
        return 2
      },
    }),
  ],
  ['a hidden key', () => Object.defineProperty({ n: 1 }, 'h', { value: 2, enumerable: false })],
]

const REFUSED = 'refused'
/** What `run` gives, or that it is refused: a reader throws, a step and a page answer. */
const answer = (run: () => unknown): string =>
  Result.match(Result.try(run), { onFailure: () => REFUSED, onSuccess: text })

const Told = <S extends Schema.Top>(Place: S) => Schema.TaggedStruct('Told', { x: Place })
const told = ([record]: ReadonlyArray<object>): unknown =>
  record === undefined ? undefined : Reflect.get(record, 'x')
const nothing = Struct({})

/** Every reader of a place that declares nothing, each asked of a value that stands there. */
const readersOf = (Place: typeof Schema.Unknown | typeof Schema.Any) => {
  const Box = Struct({ x: Place })
  const State = Struct({
    x: Place,
    y: Place,
    row: Box,
    other: Box,
    list: Schema.Array(Place),
    rows: Schema.Array(Box),
  })
  type State = typeof State.Type
  const holds = (make: () => unknown): State => ({
    x: make(),
    y: 0,
    row: { x: make() },
    other: { x: 0 },
    list: [],
    rows: [{ x: make() }],
  })
  const $ = Path.forSchema(State)
  const whole = Fn.make({ from: Box }, ({ from }) => from).returns(Box)
  const moves = Migration.make({
    from: Box,
    to: Struct({ z: Box }),
    transform: ({ from }) => Rec.make(Struct({ z: Box }), { z: from }),
  })
  const step = (
    name: string,
    spec: Pick<Parameters<typeof Transition.make<typeof State, typeof nothing>>[0], 'apply'>,
    at: (state: State) => unknown,
  ) => {
    const made = Transition.make({ state: State, input: nothing, ...spec })
    return [
      [
        name,
        (make: () => unknown) =>
          at(Result.getOrThrow(Transition.step(made, holds(make), {})).state),
      ],
      [
        `${name}, on a page`,
        (make: () => unknown) => {
          const page = Compile.transition(made)(holds(make), {})
          if (!page.ok) throw new Error(REFUSED)
          return at(page.state)
        },
      ],
    ] as const
  }
  const emits = [
    [
      'an emitted field',
      Transition.make({
        state: State,
        input: nothing,
        apply: () => [],
        emits: ({ state }) => [Transition.emit('Told', { x: state.x })],
      }),
    ],
    [
      'an emitted field, declared',
      Transition.contract({ state: State, input: nothing })
        .emits(Told(Place))
        .implement({
          apply: () => [],
          emits: ({ state }) => [Transition.emit('Told', { x: state.x })],
        }),
    ],
  ] as const
  /** Those that read the value alone, as what a term stands for. */
  const alone = [
    ['Path.get', (make: () => unknown) => Option.getOrThrow(Path.get($.x, holds(make)))],
    ['evaluation', (make: () => unknown) => Expr.evaluate($.x, holds(make))],
  ] as const
  const aloneStored = [
    ...step(
      'a field set',
      { apply: ({ state }) => [Transition.set(state.y, state.x)] },
      state => state.y,
    ),
    ...step(
      'an arm set',
      {
        apply: ({ state }) => [
          Transition.set(state.y, Expr.when(Expr.lit(true), { then: state.x, else: state.y })),
        ],
      },
      state => state.y,
    ),
    ...step(
      'an item appended',
      { apply: ({ state }) => [Transition.append(state.list, state.x)] },
      state => state.list[0],
    ),
    ...step(
      'a field of a record made',
      { apply: ({ state }) => [Transition.set(state.other, Rec.make(Box, { x: state.x }))] },
      state => state.other.x,
    ),
  ]
  const emitted = [
    ...emits.flatMap(
      ([name, made]) =>
        [
          [
            name,
            (make: () => unknown) =>
              told(Result.getOrThrow(Transition.step(made, holds(make), {})).emitted),
          ],
          [
            `${name}, on a page`,
            (make: () => unknown) => {
              const page = Compile.transition(made)(holds(make), {})
              if (!page.ok) throw new Error(REFUSED)
              return told(page.emitted)
            },
          ],
        ] as const,
    ),
  ]
  /** Those that read the record it stands in. */
  const inside = [
    [
      'Path.get of the record',
      (make: () => unknown) => Option.getOrThrow(Path.get($.row, holds(make))).x,
    ],
    ['evaluation of the record', (make: () => unknown) => Expr.evaluate($.row, holds(make)).x],
    [
      'a function that gives the record',
      (make: () => unknown) => Fn.run(whole, { from: { x: make() } }).x,
    ],
  ] as const
  const insideStored = [
    ...step(
      'a record set',
      { apply: ({ state }) => [Transition.set(state.other, state.row)] },
      state => state.other.x,
    ),
    [
      'a migration of the record',
      (make: () => unknown) => Result.getOrThrow(Migration.run(moves, { x: make() })).z.x,
    ],
    // The term holds the value then, and not a read of it.
    [
      'a list of records, partly evaluated',
      (make: () => unknown) => {
        const made = Transition.make({
          state: State,
          input: nothing,
          apply: ({ state }) => [
            Transition.set(state.rows, Expr.residualize(state.rows, { state: holds(make) })),
          ],
        })
        return Result.getOrThrow(Transition.step(made, holds(make), {})).state.rows[0]?.x
      },
    ],
  ] as const
  return { $, holds, alone, aloneStored, emitted, inside, insideStored }
}

const nested = [
  ['itself', (make: () => unknown) => make, (part: string) => part],
  ['in a record', (make: () => unknown) => () => ({ v: make() }), (part: string) => `{v: ${part}}`],
  ['in a list', (make: () => unknown) => () => [make()], (part: string) => `[0: ${part}]`],
  [
    'in a set in a record',
    (make: () => unknown) => () => ({ v: new Set([make()]) }),
    (part: string) => `{v: Set{${part}}}`,
  ],
] as const

describe.each([
  ['Unknown', Schema.Unknown],
  ['Any', Schema.Any],
] as const)('under %s', (_, Place) => {
  const { $, holds, alone, aloneStored, emitted, inside, insideStored } = readersOf(Place)

  describe.each(values)(
    '$name',
    ({ make, part, term, isStored, isCompared, hasNoOrder, passedOn }) => {
      it.each(nested)('%s is as it is held, to every reader', (where, held, shown) => {
        const it = held(make)
        const asPart = shown(part)
        const passed =
          passedOn === undefined || !['in a record', 'in a list'].includes(where)
            ? undefined
            : shown(passedOn)
        const asTerm =
          where === 'itself' && term !== undefined ? Option.getOrElse(term, () => REFUSED) : asPart
        const ask = (readers: ReadonlyArray<readonly [string, (make: () => unknown) => unknown]>) =>
          Object.fromEntries(readers.map(([name, read]) => [name, answer(() => read(it))]))
        const all = (readers: ReadonlyArray<readonly [string, unknown]>, want: string) =>
          Object.fromEntries(readers.map(([name]) => [name, want]))
        expect(ask(alone)).toStrictEqual(all(alone, asTerm))
        expect(ask(inside)).toStrictEqual(all(inside, asPart))
        expect(ask(insideStored)).toStrictEqual(all(insideStored, isStored ? asPart : REFUSED))
        expect(ask(emitted)).toStrictEqual(all(emitted, isStored ? asTerm : REFUSED))
        expect(ask(aloneStored)).toStrictEqual(
          all(aloneStored, !isStored ? REFUSED : passed === undefined ? asTerm : passed),
        )
        expect(answer(() => Expr.evaluate(Eq.is($.x, $.y), { ...holds(it), y: it() }))).toBe(
          isCompared && !(hasNoOrder && where.startsWith('in a set')) ? 'true' : REFUSED,
        )
      })
    },
  )

  it.each(refused)('%s is refused by every reader', (_, make) => {
    // A set is not looked into where it only passes through.
    for (const [, held] of nested.filter(([where]) => !where.startsWith('in a set')))
      for (const [name, read] of [...alone, ...aloneStored, ...emitted, ...inside, ...insideStored])
        expect([name, answer(() => read(held(make)))]).toStrictEqual([name, REFUSED])
  })
})

it.each(values)('$name is read as it is held under Json too', ({ make, part }) => {
  const State = Struct({ x: Schema.Json })
  // cast: Json declares no parts to a reader, and a caller outside the types may hold anything there
  const held = { x: { v: make() } } as never
  const $ = Path.forSchema(State)
  expect(answer(() => Option.getOrThrow(Path.get($.x, held)))).toBe(`{v: ${part}}`)
  expect(answer(() => Expr.evaluate($.x, held))).toBe(`{v: ${part}}`)
})

it.each(values)(
  '$name is read as it is held in an `object`, which says no more',
  ({ make, part }) => {
    const $ = Path.forSchema(Struct({ x: Schema.ObjectKeyword }))
    const held = { x: { v: make() } }
    expect(answer(() => Option.getOrThrow(Path.get($.x, held)))).toBe(`{v: ${part}}`)
    expect(answer(() => Expr.evaluate($.x, held))).toBe(`{v: ${part}}`)
  },
)

describe('a union with a member that says nothing', () => {
  const Place = Schema.Union([Struct({ n: Int }), Schema.Unknown])
  const State = Struct({ x: Place, y: Place })
  const $ = Path.forSchema(State)
  const moves = Transition.make({
    state: State,
    input: nothing,
    apply: ({ state }) => [Transition.set(state.y, state.x)],
  })
  it.each(values.filter(({ isStored }) => isStored))(
    'gives and stores $name as it is held',
    ({ make, part }) => {
      const state = { x: { v: make() }, y: 0 }
      const want = `{v: ${part}}`
      expect(text(Expr.evaluate($.x, state))).toBe(want)
      expect(text(Result.getOrThrow(Transition.step(moves, state, {})).state.y)).toBe(want)
      const page = Compile.transition(moves)(state, {})
      expect(page.ok && text(page.state.y)).toBe(want)
    },
  )
  it('gives an undefined as one where it is a part, and as null where it is the value', () => {
    expect(Expr.evaluate($, { x: undefined, y: 0 })).toStrictEqual({ x: undefined, y: 0 })
    expect(Expr.evaluate($.x, { x: undefined, y: 0 })).toBeNull()
  })
})

describe('a symbol a Schema declares as a key', () => {
  const other = Symbol('other')
  const Field = Struct({
    text: Schema.Option(Int),
    [mark]: Schema.Option(Int),
    [other]: Schema.optionalKey(Int),
  })
  const Keys = Schema.Record(Schema.Symbol, Schema.Option(Int))
  const State = Struct({ field: Field, keys: Keys, to: Field, toKeys: Keys })
  const $ = Path.forSchema(State)
  const stray = Symbol('stray')
  const state = {
    field: { text: Option.some(1), [mark]: Option.some(1), [stray]: 3 },
    keys: { [mark]: Option.some(7), [other]: Option.none() },
    to: { text: Option.none(), [mark]: Option.none() },
    toKeys: {},
  }
  it('is read by its own Schema, as a field named by text is, and as null where it is missing', () => {
    const field = { text: 1, [mark]: 1, [other]: null }
    const keys = { [mark]: 7, [other]: null }
    expect(Expr.evaluate($.field, state)).toStrictEqual(field)
    expect(Option.getOrThrow(Path.get($.field, state))).toStrictEqual(field)
    expect(Expr.evaluate($.keys, state)).toStrictEqual(keys)
    expect(Option.getOrThrow(Path.get($.keys, state))).toStrictEqual(keys)
  })
  it('is stored as it was held, and one no field declares is not', () => {
    const moves = Transition.make({
      state: State,
      input: nothing,
      apply: ({ state: s }) => [Transition.set(s.to, s.field), Transition.set(s.toKeys, s.keys)],
    })
    const next = Result.getOrThrow(Transition.step(moves, state, {})).state
    expect(next.to).toStrictEqual({ text: Option.some(1), [mark]: Option.some(1) })
    expect(next.toKeys).toStrictEqual(state.keys)
    // A page is sent its guide as data, and no data names a symbol.
    expect(() => Compile.transition(moves)).toThrow('declares a symbol')
  })
  it('has what it holds stored by its own Schema, as a field named by text has', () => {
    const Inner = Struct({ s: Schema.String })
    const Both = Struct({ text: Inner, [mark]: Inner })
    const Of = Struct({ from: Both, to: Both })
    const moves = Transition.make({
      state: Of,
      input: nothing,
      apply: ({ state: s }) => [Transition.set(s.to, s.from)],
    })
    const loose = { s: '\ud800', stray: 1 }
    const plain = { text: { s: '' }, [mark]: { s: '' } }
    const next = Result.getOrThrow(
      Transition.step(moves, { from: { text: loose, [mark]: loose }, to: plain }, {}),
    ).state
    expect(next.to).toStrictEqual({ text: { s: '\ufffd' }, [mark]: { s: '\ufffd' } })
  })
  it('is none of a list, which every reader refuses by name', () => {
    const Lists = Struct({ from: Schema.Array(Int), to: Schema.Array(Int) })
    const at = Path.forSchema(Lists)
    const held = { from: Object.assign([1], { [mark]: 2 }), to: [] }
    const moves = Transition.make({
      state: Lists,
      input: nothing,
      apply: ({ state: s }) => [Transition.set(s.to, s.from)],
    })
    expect(() => Path.get(at.from, held)).toThrow('symbol-keyed')
    expect(Expr.evalResult(at.from, held)).toMatchObject({ failure: { reason: 'unsupported' } })
    expect(Transition.step(moves, held, {})).toMatchObject({ _tag: 'Failure' })
    expect(Compile.transition(moves)(held, {})).toMatchObject({ ok: false })
  })
  it('compares only declared symbols even on records shared between two guides', async () => {
    const Line = Struct({ x: Int, [mark]: Schema.String })
    const p = Path.forSchema(
      Struct({ a: Line, b: Line, u: Schema.Unknown, v: Schema.Unknown, pick: Schema.Boolean }),
    )
    const a = { x: 1, [mark]: 'a' }
    const b = { x: 1, [mark]: 'b' }
    const input = { a, b, u: a, v: b, pick: true }
    expect(Expr.evaluate(p.a, input)).toBe(a)
    const plain = Eq.is(p.u, p.v)
    const declared = Eq.is(Expr.when(p.pick, { then: p.a, else: p.b }), p.b)
    const Both = Struct({ plain: Schema.Boolean, declared: Schema.Boolean })
    for (const terms of [
      { plain, declared },
      { declared, plain },
    ]) {
      expect(Expr.evaluate(Rec.make(Both, terms), input)).toEqual({ plain: true, declared: false })
    }
    const plan = await Effect.runPromise(Interpreter.prepare(declared))
    expect(plan.evaluateSync(input)).toBe(false)
    expect(Expr.evaluate(declared, { ...input, pick: false })).toBe(true)
    expect(Expr.evaluate(Eq.equals(p.a, p.b), input)).toBe(false)
    expect(Expr.evaluate(declared, { ...input, b: { ...a, [stray]: 1 } })).toBe(true)
    const nested = Struct({ detail: Line, rest: Schema.Unknown })
    const pair = Path.forSchema(Struct({ left: nested, right: nested }))
    expect(
      Expr.evaluate(Eq.is(pair.left, pair.right), {
        left: { detail: a, rest: a },
        right: { detail: b, rest: b },
      }),
    ).toBe(false)
    let calls = 0
    const hostile = new Proxy(a, {
      getOwnPropertyDescriptor(target, key) {
        if (key === mark && ++calls > 1) throw new Error('symbol read twice')
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
      get() {
        throw new Error('must use descriptors')
      },
    })
    expect(Expr.evaluate(declared, { ...input, a: hostile })).toBe(false)
    expect(calls).toBe(1)
    expect(() => Compile.expr(declared)).toThrow('declares a symbol')
    const bad = { ...a, [mark]: 'a\0' }
    expect(Expr.evaluate(plain, { ...input, u: bad })).toBe(true)
    for (const term of [declared, Eq.in(p.a, []), Eq.among(p.a, [null])]) {
      expect(Expr.evalResult(term, { ...input, a: bad })).toMatchObject({
        failure: { reason: 'unportable' },
      })
    }
  })

  it('compares a symbol index by identity, independent of the order of the keys', () => {
    const sameName = Symbol('mark')
    const p = Path.forSchema(Struct({ a: Keys, b: Keys }))
    const a = { [mark]: Option.some(1), [other]: Option.some(2) }
    const compare = Eq.is(p.a, p.b)
    expect(
      Expr.evaluate(compare, { a, b: { [other]: Option.some(2), [mark]: Option.some(1) } }),
    ).toBe(true)
    expect(
      Expr.evaluate(compare, { a, b: { [other]: Option.some(2), [sameName]: Option.some(1) } }),
    ).toBe(false)
  })

  it('orders a set by the fields its members declare', () => {
    const p = Path.forSchema(Struct({ xs: Sets.of(Struct({ [mark]: Int })) }))
    const one = { [mark]: 1 }
    const two = { [mark]: 2 }
    expect(Expr.evaluate(p.xs, { xs: new Set([two, one, { ...two }]) })).toStrictEqual([one, two])
    const sameName = Symbol('mark')
    const byKey = Path.forSchema(Struct({ xs: Sets.of(Schema.Record(Schema.Symbol, Int)) }))
    const ambiguous = { [sameName]: 1 }
    for (const xs of [new Set([one, ambiguous]), new Set([ambiguous, one])]) {
      expect(Expr.evalResult(byKey.xs, { xs })).toMatchObject({
        failure: { reason: 'unsupported' },
      })
    }
  })

  it('tells apart two members of a union', () => {
    const Either = Schema.Union([Struct({ n: Int }), Struct({ n: Int, [mark]: Int })])
    const at = Path.forSchema(Struct({ x: Either })).x
    expect(Expr.evaluate(at, { x: { n: 1, [mark]: 7 } })).toStrictEqual({ n: 1, [mark]: 7 })
    expect(Expr.evaluate(at, { x: { n: 1 } })).toStrictEqual({ n: 1 })
  })
})

it.each([
  ['a field', { a: undefined }, { a: null }, true],
  ['an item', [undefined], [null], true],
  ['a member', { v: new Set([undefined]) }, { v: new Set([null]) }, true],
  ['a field left out', { a: undefined }, {}, false],
])('an equality calls an undefined and a null one where each is %s', (_, a, b, want) => {
  const Pair = Struct({ a: Schema.Unknown, b: Schema.Unknown })
  const $ = Path.forSchema(Pair)
  expect(Expr.evaluate(Eq.is($.a, $.b), { a, b })).toBe(want)
  expect(Compile.expr(Eq.is($.a, $.b))({ a, b })).toStrictEqual({ ok: true, value: want })
})

it.each([
  ['first', Schema.Union([Struct({ v: Schema.optional(Int) }), Struct({ v: Schema.Unknown })])],
  ['last', Schema.Union([Struct({ v: Schema.Unknown }), Struct({ v: Schema.optional(Int) })])],
])('a union that declares an undefined %s, and holds any value too, reads one', (_, Place) => {
  const $ = Path.forSchema(Struct({ x: Place, y: Place }))
  const state = { x: { v: undefined }, y: { v: null } }
  expect(Expr.evaluate(Eq.is($.x, $.y), state)).toBe(true)
  expect(Compile.expr(Eq.is($.x, $.y))(state)).toStrictEqual({ ok: true, value: true })
})

/** No read gives a key its Schema does not declare, so a place that takes any key is not given it either. */
describe('a key its Schema does not declare, passed on to a place that takes any', () => {
  const Line = Struct({ k: Int })
  const line = { k: 1, more: 2 }
  const cases: ReadonlyArray<
    readonly [name: string, From: Schema.Top, held: unknown, kept: string, hasPage: boolean]
  > = [
    ['of a record', Line, line, '{k: 1}', true],
    ['that is a symbol', Line, { k: 1, [mark]: 2 }, '{k: 1}', true],
    ['in a list', Schema.Array(Line), [line], '[0: {k: 1}]', true],
    ['in a record in one', Struct({ r: Line }), { r: line }, '{r: {k: 1}}', true],
    [
      'in a list in a record',
      Struct({ r: Schema.Array(Line) }),
      { r: [line] },
      '{r: [0: {k: 1}]}',
      true,
    ],
    [
      'beside a part that says nothing, which keeps all of its own',
      Struct({ u: Schema.Unknown }),
      { u: line, more: 2 },
      '{u: {k: 1, more: 2}}',
      true,
    ],
    [
      'beside a symbol it does declare',
      Struct({ k: Int, [mark]: Int }),
      { ...line, [mark]: 5 },
      '{k: 1, Symbol(mark): 5}',
      false,
    ],
    [
      'that its signature does not take',
      Schema.Record(Schema.TemplateLiteral(['n_', Schema.String]), Int),
      { n_a: 1, more: 2 },
      '{n_a: 1}',
      false,
    ],
  ]
  it.each(cases)('%s', (_, From, held, kept, hasPage) => {
    const State = Struct({
      from: From,
      deep: Struct({ from: From }),
      to: Schema.Unknown,
      box: Struct({ v: Schema.Unknown }),
      joint: From,
    })
    const state = { from: held, deep: { from: held }, to: 0, box: { v: 0 }, joint: held }
    const moves = Transition.make({
      state: State,
      input: nothing,
      apply: ({ state: s }) => [
        Transition.set(s.to, s.from),
        Transition.set(s.box.v, s.deep.from),
        Transition.set(s.joint, s.from),
      ],
    })
    const shown = (next: typeof State.Type) => [next.to, next.box.v, next.joint].map(text)
    expect(shown(Result.getOrThrow(Transition.step(moves, state, {})).state)).toEqual([
      kept,
      kept,
      kept,
    ])
    const moved = Migration.make({
      from: Struct({ a: From }),
      to: Struct({ b: Schema.Unknown }),
      transform: ({ from }) => Rec.make(Struct({ b: Schema.Unknown }), { b: from.a }),
    })
    expect(text(Result.getOrThrow(Migration.run(moved, { a: held })).b)).toBe(kept)
    if (!hasPage) {
      expect(() => Compile.transition(moves)).toThrow('lowerTransition')
      return
    }
    const page = Compile.transition(moves)(state, {})
    expect(page.ok && shown(page.state)).toEqual([kept, kept, kept])
    const migrated = Compile.migration(moved)({ a: held })
    expect(migrated.ok && text(migrated.value.b)).toBe(kept)
  })

  it('of a record, to Json', () => {
    const moves = Transition.make({
      state: Struct({ from: Line, to: Schema.Json }),
      input: nothing,
      apply: ({ state: s }) => [Transition.set(s.to, s.from)],
    })
    const next = Result.getOrThrow(Transition.step(moves, { from: line, to: 0 }, {})).state
    expect(next.to).toStrictEqual({ k: 1 })
  })
})

it('gives a declared field that is hidden to Path.get as to evaluation', () => {
  const $ = Path.forSchema(Struct({ id: Int }))
  const held = Object.defineProperty({ id: 7 }, 'id', { enumerable: false })
  expect(Path.get($.id, held)).toStrictEqual(Option.some(7))
  expect(Expr.evaluate($.id, held)).toBe(7)
  expect(() => Path.get($, held)).toThrow('non-enumerable')
})

it('a field of a literal record has one zero, as any number a term reads', () => {
  const field = Rec.get(Expr.lit({ z: -0 }), at => at.z)
  expect(Expr.evaluate(field, {})).toBe(0)
})
