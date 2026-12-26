import { describe, it, expect } from 'vitest'
import { Option, Result, Schema } from 'effect'
import { Path, Expr, Arr, Sets, Transition } from '../src/index.js'
import * as Compile from '../src/compile.js'
const Row = Schema.Struct({
  x: Schema.Struct({ v: Schema.Option(Schema.Int) }),
  n: Schema.Option(Schema.Int),
  raw: Schema.Unknown,
})
const Env = Schema.Struct({ row: Row })
const place = Path.from(Env).row
const inner = Path.of<typeof Row.Type>()
const some = { _tag: 'Some', value: 3 } as const
const input = { row: { x: { v: Option.some(3) }, n: Option.some(3), raw: some } }
const plain = { row: { x: { v: some }, n: some, raw: some } }

const sameRead = <A>(name: string, term: Expr.Expr<typeof Env.Type, A>) => {
  it(name, () => {
    const reader = Compile.expr(term)
    const value = Expr.evaluate(term, input)
    expect(reader(input)).toStrictEqual({ ok: true, value })
    expect(reader(plain)).toStrictEqual({ ok: true, value })
  })
}
sameRead('composition opens a declared child of the result', Path.compose(place, inner.x))
sameRead('lifting opens a declared child of the result', Expr.lift(place, inner.x))
sameRead('a direct Option opens once', Expr.lift(place, inner.n))
sameRead('an Unknown result leaves a plain Some intact', Expr.lift(place, inner.raw))
sameRead(
  'a lifted root keeps its declaration for its descendants',
  Expr.lift(place, Path.root<typeof Row.Type>()),
)
const Tagged = Schema.Union([
  Schema.TaggedStruct('typed', { v: Schema.Option(Schema.Int) }),
  Schema.TaggedStruct('raw', { v: Schema.Unknown }),
])
const Compound = Schema.Struct({
  pair: Schema.Tuple([Schema.Unknown, Schema.Option(Schema.Int)]),
  variants: Schema.Array(Tagged),
  nested: Schema.Option(Schema.Option(Schema.Int)),
  record: Schema.Record(Schema.String, Schema.Option(Schema.Int)),
})
const family = Path.from(Schema.Struct({ box: Compound })).box
const readCompound = Expr.lift(family, Path.root<typeof Compound.Type>())
it('retains plain Some records at raw siblings and opens only declared positions', () => {
  const typed = {
    box: {
      pair: [some, Option.some(3)] as const,
      variants: [
        { _tag: 'typed', v: Option.none() },
        { _tag: 'raw', v: some },
      ] as const,
      nested: Option.some(Option.some(3)),
      record: { a: Option.some(3) },
    },
  }
  const untyped = {
    box: {
      pair: [some, some] as const,
      variants: [
        { _tag: 'typed', v: { _tag: 'None' } },
        { _tag: 'raw', v: some },
      ] as const,
      nested: { _tag: 'Some', value: some } as const,
      record: { a: some },
    },
  }
  const expected = {
    pair: [some, 3],
    variants: [
      { _tag: 'typed', v: null },
      { _tag: 'raw', v: some },
    ],
    nested: 3,
    record: { a: 3 },
  }
  expect(Expr.evaluate(readCompound, typed)).toStrictEqual(expected)
  const read = Compile.expr(readCompound)
  expect(read(typed)).toStrictEqual({ ok: true, value: expected })
  expect(read(untyped)).toStrictEqual({ ok: true, value: expected })
})
it('rejects a tag accessor without running it', () => {
  let calls = 0
  const read = Compile.expr(readCompound)
  const answer = read({
    box: {
      pair: [some, some],
      variants: [
        {
          get _tag() {
            calls++
            return 'typed' as const
          },
          v: some,
        },
      ],
      nested: { _tag: 'None' },
      record: {},
    },
  })
  expect(calls).toBe(0)
  expect(answer).toMatchObject({ ok: false, refusal: { reason: 'unsupported' } })
})
it('supports leaves where the outer Option is opened by the path', () => {
  const env = Schema.Struct({ outer: Schema.Option(Compound) })
  const read = Compile.expr(
    Expr.lift(Path.from(env).outer, Path.root<typeof Compound.Type | null>()),
  )
  expect(
    read({
      outer: {
        _tag: 'Some',
        value: { pair: [some, some], variants: [], nested: { _tag: 'None' }, record: {} },
      },
    }),
  ).toStrictEqual({ ok: true, value: { pair: [some, 3], variants: [], nested: null, record: {} } })
})
import { keyed } from '../src/loweredRows.js'
import { isTable, tableRows } from '../src/loweredTable.js'
it('guides Set elements and actual keyed table rows', () => {
  const Element = Schema.Struct({
    id: Schema.Int,
    item: Schema.Option(Schema.Int),
    raw: Schema.Unknown,
  })
  const Group = Schema.Struct({
    items: Sets.of(Schema.Option(Schema.Int)),
    rows: Arr.keyed(Element, x => x.id),
  })
  const expr = Expr.lift(
    Path.from(Schema.Struct({ group: Group })).group,
    Path.root<typeof Group.Type>(),
  )
  const page = Compile.expr(expr)
  const result = page({
    group: {
      items: new Set([some, { _tag: 'Some', value: 1 } as const]),
      rows: keyed('id', [{ id: 1, item: some, raw: some }]),
    },
  })
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error(result.refusal.detail)
  if (result.value === null) throw new Error('missing group')
  expect(result.value.items).toStrictEqual([1, 3])
  expect(isTable(result.value.rows)).toBe(true)
  expect(tableRows(result.value.rows)).toStrictEqual([{ id: 1, item: 3, raw: some }])
})

/** A read of the whole of a place that `schema` describes, by a path that carries no Schema of its own. */
const wholeOf = (schema: Schema.Top) =>
  Compile.expr(Expr.lift(Path.from(Schema.Struct({ outer: schema })).outer, Path.root<unknown>()))
const plainNone = { _tag: 'None' } as const

interface Tree {
  readonly v: Option.Option<number>
  readonly raw: unknown
  readonly kids: ReadonlyArray<Tree>
}
const Tree: Schema.Codec<Tree> = Schema.Struct({
  v: Schema.Option(Schema.Int),
  raw: Schema.Unknown,
  kids: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree)),
})
it('opens the Options of a Schema that holds itself, at every depth', () => {
  const kid = { v: some, raw: some, kids: [] }
  expect(wholeOf(Tree)({ outer: { v: plainNone, raw: some, kids: [kid] } })).toStrictEqual({
    ok: true,
    value: { v: null, raw: some, kids: [{ v: 3, raw: some, kids: [] }] },
  })
})
it('keeps an Option beside a tagged record apart from the record', () => {
  const Either = Schema.Union([
    Schema.Option(Schema.Struct({ n: Schema.Option(Schema.Int) })),
    Schema.TaggedStruct('row', { n: Schema.Option(Schema.Int), raw: Schema.Unknown }),
  ])
  const read = wholeOf(Schema.Struct({ it: Either }))
  expect(read({ outer: { it: { _tag: 'Some', value: { n: some } } } })).toStrictEqual({
    ok: true,
    value: { it: { n: 3 } },
  })
  expect(read({ outer: { it: { _tag: 'row', n: some, raw: some } } })).toStrictEqual({
    ok: true,
    value: { it: { _tag: 'row', n: 3, raw: some } },
  })
})
const settled: ReadonlyArray<readonly [string, Schema.Top, unknown, unknown]> = [
  [
    'alternatives with no tag that agree on the field',
    Schema.Union([
      Schema.Struct({ a: Schema.Option(Schema.Int) }),
      Schema.Struct({ b: Schema.Int }),
    ]),
    { a: some },
    { a: 3 },
  ],
  [
    'a scalar beside a record',
    Schema.Union([Schema.String, Schema.Struct({ a: Schema.Option(Schema.Int) })]),
    { a: some },
    { a: 3 },
  ],
  [
    'an element after a variable part',
    Schema.TupleWithRest(Schema.Tuple([Schema.Int]), [Schema.Option(Schema.Int), Schema.String]),
    [1, some, plainNone, 'z'],
    [1, 3, null, 'z'],
  ],
]
it.each(settled)('settles %s', (_, schema, held, value) => {
  expect(wholeOf(schema)({ outer: held })).toStrictEqual({ ok: true, value })
})
const undecided: ReadonlyArray<readonly [string, Schema.Top, unknown, unknown, unknown]> = [
  [
    'alternatives with no tag that disagree',
    Schema.Union([
      Schema.Struct({ a: Schema.Option(Schema.Int) }),
      Schema.Struct({ a: Schema.Unknown }),
    ]),
    { a: some },
    { a: Option.some(3) },
    { a: 3 },
  ],
  [
    'an Option beside any other value, in a list',
    Schema.Array(Schema.Union([Schema.Option(Schema.Int), Schema.Unknown])),
    [some],
    [Option.some(3)],
    [3],
  ],
  [
    'a key only a pattern admits',
    Schema.Record(Schema.TemplateLiteral(['opt_', Schema.String]), Schema.Option(Schema.Int)),
    { other: some },
    { opt_a: Option.some(3) },
    { opt_a: 3 },
  ],
]
it.each(undecided)(
  'compiles %s, and refuses only a plain Option there',
  (_, schema, either, held, value) => {
    const read = wholeOf(schema)
    expect(read({ outer: held })).toStrictEqual({ ok: true, value })
    expect(read({ outer: either })).toMatchObject({
      ok: false,
      refusal: { reason: 'unsupported', detail: expect.stringContaining('a plain Option where') },
    })
  },
)

/** The places whose Schema admits an Option and a record of that shape: what each reader answers of both. */
const both: ReadonlyArray<readonly [string, Schema.Top]> = [
  ['a value nothing describes', Schema.Unknown],
  ['a record tagged Some', Schema.TaggedStruct('Some', { value: Schema.Int })],
]
it.each(both)('an Option beside %s: known by its class, and by nothing else', (_, other) => {
  const outer = Schema.Union([
    Schema.Struct({ a: Schema.Option(Schema.Int) }),
    Schema.Struct({ a: other }),
  ])
  const { outer: place } = Path.from(Schema.Struct({ outer }))
  const whole = Expr.lift(place, Path.root<typeof outer.Type>())
  const made = { outer: { a: Option.some(3) } }
  const data = { outer: { a: { _tag: 'Some', value: 3 } } }
  expect(Expr.evaluate(whole, made)).toEqual({ a: 3 })
  expect(Compile.expr(whole)(made)).toEqual({ ok: true, value: { a: 3 } })
  // Only Effect's own class says which it is where values are held as Effect makes them.
  expect(Expr.evaluate(whole, data)).toEqual(data.outer)
  // A page may hold an Option as this very data, so it answers neither.
  expect(Compile.expr(whole)(data)).toMatchObject({ ok: false, refusal: { reason: 'unsupported' } })
  // The place asked for by name is refused for the same doubt, while it compiles.
  const field = Expr.lift(place, Path.of<typeof outer.Type>().a)
  expect(() => Compile.expr(field)).toThrow(/a union mixing Option with/)
})

/** One field `a` as each place may declare it, and the key it stands under. */
const Opted = Schema.Option(Schema.Int)
const Patterned = Schema.Record(Schema.TemplateLiteral(['opt_', Schema.String]), Opted)
const orElse = (other: Schema.Top) =>
  Schema.Union([Schema.Struct({ a: Opted }), Schema.Struct({ a: other })])
const fields: ReadonlyArray<readonly [string, Schema.Top, string]> = [
  ['an Option', Schema.Struct({ a: Opted }), 'a'],
  ['an Option or a value nothing describes', orElse(Schema.Unknown), 'a'],
  [
    'an Option or a record tagged Some',
    orElse(Schema.TaggedStruct('Some', { value: Schema.Int })),
    'a',
  ],
  ['an Option by a pattern', Patterned, 'opt_a'],
  ['nothing, beside a pattern', Patterned, 'a'],
  ['a value nothing describes', Schema.Struct({ a: Schema.Unknown }), 'a'],
]

it('a page answers as evaluation does, or declines by its own name, at every place', () => {
  const answers = fields.flatMap(([name, schema, key]) => {
    const term = Expr.lift(Path.from(Schema.Struct({ outer: schema })).outer, Path.root<unknown>())
    const compiled = Compile.expr(term)
    return [
      ['made by Effect', Option.some(3), Option.some(3)],
      // A page's plain form of an Option: evaluation holds the Option itself where one is declared.
      [
        'plain',
        { _tag: 'Some', value: 3 },
        name === 'an Option' || key === 'opt_a' ? Option.some(3) : { _tag: 'Some', value: 3 },
      ],
    ].map(([how, held, stands]) => {
      const answer = compiled({ outer: { [String(key)]: held } })
      if (!answer.ok) {
        expect(answer.refusal.detail).toContain('a plain Option where its Schema does not say')
        return [name, how, 'declined']
      }
      expect(answer.value).toEqual(Expr.evaluate(term, { outer: { [String(key)]: stands } }))
      return [name, how, 'agrees']
    })
  })
  expect(answers.filter(([, , what]) => what === 'declined')).toEqual([
    ['an Option or a value nothing describes', 'plain', 'declined'],
    ['an Option or a record tagged Some', 'plain', 'declined'],
    ['an Option by a pattern', 'plain', 'declined'],
    ['nothing, beside a pattern', 'plain', 'declined'],
  ])
  expect(answers).toHaveLength(12)
})

it('known entry: a page declines data at a key no pattern admits, which it carries no pattern to tell', () => {
  const term = Expr.lift(Path.from(Schema.Struct({ outer: Patterned })).outer, Path.root<unknown>())
  const env = { outer: { a: { _tag: 'Some', value: 3 } } }
  expect(Expr.evaluate(term, env)).toEqual(env.outer)
  // Once a page tells the keys apart, this is the answer above: assert it, and drop this entry.
  expect(Compile.expr(term)(env)).toMatchObject({ ok: false, refusal: { reason: 'unsupported' } })
})

describe('a compiled step carries the conversion only where it changes a value', () => {
  const State = Schema.Struct({ kept: Schema.Unknown })
  const Input = Schema.Struct({
    flat: Schema.Struct({ s: Schema.String, n: Schema.NullOr(Schema.Int) }),
    deep: Schema.Struct({ v: Schema.Option(Schema.Int) }),
    list: Schema.Array(Schema.Struct({ v: Schema.Option(Schema.Int) })),
  })
  const sent = { flat: { s: 'a', n: null }, deep: { v: some }, list: [{ v: some }] }
  const held = { ...sent, deep: { v: Option.some(3) }, list: [{ v: Option.some(3) }] }
  it.each([
    ['flat', false],
    ['deep', true],
    ['list', true],
  ] as const)('%s', (name, converts) => {
    const Keep = Transition.make({
      state: State,
      input: Input,
      apply: ({ state, input }) => [
        Transition.set(state.kept, Expr.lift(input[name], Path.root<unknown>())),
      ],
    })
    const compiled = Compile.transition(Keep)
    expect(Compile.source(compiled).includes('readLogical')).toBe(converts)
    const { state } = Result.getOrThrow(Transition.step(Keep, { kept: null }, held))
    expect(state.kept).toEqual(
      { flat: { s: 'a', n: null }, deep: { v: 3 }, list: [{ v: 3 }] }[name],
    )
    expect(compiled({ kept: null }, held)).toMatchObject({ state })
  })

  it('and a compiled expression, which checks nothing first, converts what it is handed', () => {
    const read = Expr.lift(
      Path.from(Schema.Struct({ flat: Input.fields.flat })).flat,
      Path.root<unknown>(),
    )
    const outside: unknown = { flat: { s: Option.some('a'), n: null } }
    expect(Reflect.apply(Compile.expr(read), undefined, [outside])).toEqual({
      ok: true,
      value: { s: 'a', n: null },
    })
  })
})
