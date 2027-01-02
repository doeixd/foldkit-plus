/**
 * A value wrapped as its place does not declare: an Effect `Option` where the Schema declares none, a
 * set where it declares a list, a list where it declares a record. Most Schemas admit none, so no
 * agreement over admitted values sees how one is read; a record's own check may take an `Option` as an
 * object with its fields, and an `Option` is not that record. It is refused by name wherever a read
 * meets it, at the end of a path or on its way (`docs/semantics.md`, "What a reader's answer covers");
 * what else is read is written here, so that it changes only on purpose. Evaluation, a compiled term,
 * the judge and, for an `Option`, the specification are asked each row.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Path, Sets, Transition, Verdict } from '@doeixd/metakit'
import { coreOps } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import { UNDECLARED_OPTION } from '../src/portable.js'
import { evaluate } from './spec/evaluate.js'
import { pathAt } from './support/smallEquality.js'
import { rowReads, undeclared } from './support/undeclaredRows.js'

const { Array: List, Int, Literal, NullOr, Record, String: Text, Struct, Union } = Schema
const { some } = Option
const none = Option.none()

const NO_ALTERNATIVE = 'no alternative of the union takes it'
const LIST_AT_RECORD = 'it is a list, where its Schema declares a record'

const Rec = Struct({ x: Int, in: Struct({ y: Int }) })
const rec = { x: 1, in: { y: 2 } }
const Tagged = Union([Struct({ k: Literal('a'), v: Int }), Struct({ k: Literal('b') })])
const Untagged = Union([Struct({ p: Int }), Struct({ q: Int })])
/** Records that name what an Effect `Option` has too: a step into one finds it. */
const Spelled = Struct({ _tag: Literal('Some'), value: Int })
const Beside = Struct({ _tag: Text, value: Int, w: Int })

/** What each reader gives of the place `segments` leads to in `{ a: held }`, and of its equality with itself. */
const ask = (declared: Schema.Top, segments: ReadonlyArray<string>, held: unknown) => {
  const schema = Struct({ a: declared })
  const env: unknown = { a: held }
  const node = Path.nodeOf(pathAt(Path.forSchema(schema), ['a', ...segments]))
  const same = Node.Call({ op: coreOps['eq.is'], args: [node, node] })
  const readers = (asked: Node.Node) => {
    const term = Expr.fromNode<unknown, unknown>(asked)
    const compiled = Compile.expr(term)(env)
    return [
      Expr.evalResult(term, env),
      compiled.ok ? { success: compiled.value } : { failure: compiled.refusal },
    ]
  }
  return {
    read: readers(node),
    // An equality reads the value, and a test for nothing asks only whether there is one.
    compared: readers(same),
    present: readers(Node.Call({ op: coreOps['null.isNull'], args: [node] })),
    judged: Expr.judge(Expr.fromNode<unknown, boolean>(same), env),
    specified: evaluate(node, schema, env),
  }
}

type Row = readonly [
  name: string,
  declared: Schema.Top,
  held: unknown,
  segments?: ReadonlyArray<string>,
]

const named = (rows: ReadonlyArray<Row>) => rows.map(row => [row[0], row] as const)

const expectRefused = ([, declared, held, segments = []]: Row, detail: string): void => {
  const { read, compared, present, judged, specified } = ask(declared, segments, held)
  const failure = { reason: 'unsupported', at: 'path', detail }
  for (const answer of [...read, ...compared]) expect(answer).toMatchObject({ failure })
  // Whether a list or a record is there may be answered with no look inside it.
  const isAsked = Option.isOption(held) || segments.length > 0
  for (const answer of present)
    if (isAsked || 'failure' in answer) expect(answer).toMatchObject({ failure })
    else expect(answer).toMatchObject({ success: false })
  // The judge may leave open what evaluation refuses. It never proves it.
  expect(Verdict.isTrue(judged)).toBe(false)
  if (detail === UNDECLARED_OPTION) expect(Result.isFailure(specified)).toBe(true)
}

describe('an Option its place declares none at is refused by name', () => {
  const atTheEnd: ReadonlyArray<Row> = [
    ['a Some of a number', Int, some(0)],
    ['a None at a number', Int, none],
    ['a Some of text', Text, some('a')],
    ['a Some at a number or null', NullOr(Int), some(0)],
    ['a None at a number or null', NullOr(Int), none],
    ['a Some in the Some a place declares', Schema.Option(Int), some(some(0))],
    ['a None in the Some a place declares', Schema.Option(Int), some(none)],
    ['a Some in a list', List(Int), [some(0)]],
    ['a Some in a list that a number stands for', Int, [some(0)]],
    ['a None in a list', List(Int), [none]],
    ['a Some of a list', List(Int), some([0])],
    ['a Some under an index signature', Record(Text, Int), { k: some(0) }],
    ['a Some in a field', Rec, { ...rec, x: some(0) }],
    ['a Some in a field of a field', Rec, { ...rec, in: { y: some(0) } }],
    ['a Some of a record', Rec, some(rec)],
    ['a Some in a record that a number stands for', Int, { y: some(0) }],
    ['a Some two records in where a number stands', Int, { y: { z: some(0) } }],
    ['a Some in a record in a list where a number stands', Int, [{ y: some(0) }]],
    ['a Some in a record that a list stands for', List(Schema.Option(Int)), { y: some(0) }],
    ['a Some whose field a record declares', Struct({ value: Int }), some(0)],
    ['a Some at a record of no fields', Struct({}), some(0)],
    ['a Some at a union of scalars', Union([Int, Text]), some(0)],
    ['a Some in a set', Sets.of(Int), new Set([some(0)])],
    ['a Some of a set', Sets.of(Int), some(new Set([0]))],
    ['a Some at Unknown', Schema.Unknown, some(0)],
    ['a Some at a date', Schema.Date, some(new Date(0))],
  ]
  it.each(named(atTheEnd))('%s', (_, row) => expectRefused(row, UNDECLARED_OPTION))

  const onTheWay: ReadonlyArray<Row> = [
    ['a Some of a record, under a field', Rec, some(rec), ['x']],
    ['a None at a record, under a field', Rec, none, ['x']],
    ['a Some of a record, two fields down', Rec, some(rec), ['in', 'y']],
    ['a Some in a field, under it', Rec, { ...rec, in: some({ y: 2 }) }, ['in', 'y']],
    ['a Some in the Some a place declares', Schema.Option(Rec), some(some(rec)), ['x']],
    ['a Some under a key', Record(Text, Rec), { k: some(rec) }, ['k', 'x']],
    ['`value` of a record that is spelled as a Some', Spelled, some(1), ['value']],
    ['`_tag` of a record that is spelled as a Some', Spelled, some(1), ['_tag']],
    ['`value` of a record that has one', Beside, some(1), ['value']],
    ['`_tag` of a record that has one', Beside, some(1), ['_tag']],
    ['another field of that record', Beside, some(1), ['w']],
    ['a field an Option was given as its own', Rec, Object.assign(some(1), rec), ['in', 'y']],
  ]
  it.each(named(onTheWay))('on the way: %s', (_, row) => expectRefused(row, UNDECLARED_OPTION))
})

// A Schema's own check admits an Option that has the declared fields. No later stage of a step meets one.
it('and so is one in a state, before a step reads it', () => {
  const State = Struct({ rec: Rec, n: Int })
  const transition = Transition.make({
    state: State,
    input: Struct({}),
    apply: ({ state }) => [Transition.set(state.n, state.rec.x)],
  })
  const held = { rec: Object.assign(some(1), rec), n: 0 }
  expect(Schema.is(State)(held)).toBe(true)
  const why = { _tag: 'State' }
  expect(Transition.step(transition, held, {})).toMatchObject({ failure: { why } })
  expect(Compile.transition(transition)(held, {})).toMatchObject({ ok: false, why })
})

it('and so is one that is a row of a fold', () => {
  const Env = Struct({ rows: List(Rec) })
  const { rows } = Path.forSchema(Env)
  const env: unknown = { rows: [rec, some(rec)] }
  for (const [term, isRead] of [
    [Arr.any(rows, row => Eq.is(row.x, 5)), true],
    [Arr.any(rows, row => Eq.is(row.in.y, 5)), true],
    [Arr.any(rows, row => Eq.is(row.x, 1)), false],
  ] as const) {
    const asked = Expr.fromNode<unknown, boolean>(Path.nodeOf(term))
    const compiled = Compile.expr(asked)(env)
    const answer = Expr.evalResult(asked, env)
    const refused = { reason: 'unsupported', detail: UNDECLARED_OPTION }
    // A fold that its first row settles reads no other.
    if (isRead) {
      expect(answer).toMatchObject({ failure: refused })
      expect(compiled).toMatchObject({ refusal: refused })
      expect(Verdict.isTrue(Expr.judge(asked, env))).toBe(false)
    } else {
      expect(answer).toEqual(Result.succeed(true))
      expect(compiled).toMatchObject({ value: true })
    }
  }
})

describe('a row is read by its own place', () => {
  const tuple = Path.from(Struct({ rows: Schema.Tuple([Int]), index: Int }))
  const mixed = Path.from(
    Struct({ rows: Schema.Tuple([Schema.Option(Int), Schema.Unknown]), index: Int }),
  )

  const answers = (node: Node.Node, env: unknown) => {
    const term = Expr.fromNode<unknown, unknown>(node)
    return [Expr.evalResult(term, env), Expr.evalResult(Expr.residualize(term, env), env)]
  }
  const refused = { failure: { reason: 'unsupported', at: 'path', detail: UNDECLARED_OPTION } }

  it.each(rowReads)('residualizes $label', ({ node, env, expected }) => {
    const left = Expr.residualize(Expr.fromNode<unknown, unknown>(node), env)
    const answer = Expr.evalResult(left, env)
    if (expected === undeclared) expect(answer).toMatchObject(refused)
    else expect(answer).toEqual(Result.succeed(expected))
  })

  it.each([
    ['a dynamic tuple index', Arr.at(tuple.rows, tuple.index)],
    ['a tuple predicate', Arr.any(tuple.rows, row => Eq.is(row, 4))],
    [
      'a tuple projection',
      Arr.find(
        tuple.rows,
        () => Eq.is(tuple.index, 0),
        row => row,
      ),
    ],
  ] as const)('refuses an undeclared Some and None at %s', (_, term) => {
    for (const row of [some(4), none])
      for (const answer of answers(Path.nodeOf(term), { rows: [row], index: 0 }))
        expect(answer).toMatchObject(refused)
  })

  it('reads the same object by its position, including inside a fold', () => {
    const shared = some(4)
    const env = { rows: [shared, shared], index: 1 }
    const selected = Arr.at(mixed.rows, mixed.index)
    const all = Arr.every(mixed.rows, row => Eq.is(row, 4))
    const first = Arr.any(mixed.rows, row => Eq.is(row, 4))
    for (const answer of answers(Path.nodeOf(selected), { ...env, index: 0 }))
      expect(answer).toEqual(Result.succeed(4))
    for (const answer of answers(Path.nodeOf(first), env))
      expect(answer).toEqual(Result.succeed(true))
    for (const term of [selected, all])
      for (const answer of answers(Path.nodeOf(term), env)) expect(answer).toMatchObject(refused)
    expect(Verdict.isTrue(Expr.judge(Expr.fromNode<unknown, boolean>(Path.nodeOf(all)), env))).toBe(
      false,
    )
  })

  it('reads a tuple field by the outer binder inside another fold', () => {
    const $ = Path.from(
      Struct({
        rows: Schema.Tuple([Struct({ x: Schema.Option(Int) }), Struct({ x: Int })]),
        numbers: List(Int),
      }),
    )
    const all = Arr.every($.rows, row => Arr.any($.numbers, n => Eq.is(row.x, n)))
    const shared = { x: some(4) }
    for (const answer of answers(Path.nodeOf(all), { rows: [shared, shared], numbers: [4] }))
      expect(answer).toMatchObject(refused)
    for (const answer of answers(Path.nodeOf(all), { rows: [shared, { x: 4 }], numbers: [4] }))
      expect(answer).toEqual(Result.succeed(true))
  })

  it('passes a projected tuple record to a write with its Some(null) intact', () => {
    const item = Struct({ x: Schema.Option(NullOr(Int)) })
    const move = Transition.make({
      state: Struct({ rows: Schema.Tuple([item]), target: NullOr(item) }),
      input: Struct({}),
      apply: ({ state }) => [
        Transition.set(
          state.target,
          Arr.find(
            state.rows,
            () => true,
            row => row,
          ),
        ),
      ],
    })
    const given = { x: some(null) }
    const before = { rows: [given], target: null } as const
    const result = Transition.step(move, before, {})
    expect(Result.getOrThrow(result).state.target).toEqual(given)
    expect(Compile.transition(move)(before, {})).toMatchObject({
      ok: true,
      state: { target: given },
    })
  })

  it('reads the deciding row once and leaves the next row’s getter untouched', () => {
    const seen: Array<string> = []
    const held = new Proxy(
      [
        some(4),
        {
          get x() {
            seen.push('getter')
            return 0
          },
        },
      ],
      {
        getOwnPropertyDescriptor(target, key) {
          if (key === '0') seen.push(key)
          return Reflect.getOwnPropertyDescriptor(target, key)
        },
      },
    )
    const first = Arr.any(mixed.rows, row => Eq.is(row, 4))
    expect(
      Expr.evalResult(Expr.fromNode<unknown, boolean>(Path.nodeOf(first)), { rows: held }),
    ).toEqual(Result.succeed(true))
    expect(seen).toEqual(['0'])
  })
})

it.each(
  named([
    ['of a tagged union', Tagged, some({ k: 'a', v: 0 })],
    ['of an untagged union', Untagged, some({ p: 0 })],
  ]),
)('a Some of a member %s is no alternative of it', (_, row) => expectRefused(row, NO_ALTERNATIVE))

it('a Some in a field of a member of a union is refused by every reader', () => {
  const { read, compared } = ask(Tagged, [], { k: 'a', v: some(0) })
  // Evaluation finds no member that admits the record; a page chooses by the tag and meets the Option.
  for (const answer of [...read, ...compared])
    expect(answer).toMatchObject({ failure: { reason: 'unsupported', at: 'path' } })
})

it('a list where a record is declared is refused by name', () =>
  expectRefused(['a list', Rec, [0]], LIST_AT_RECORD))

it.each<readonly [...Required<Row>, gives: unknown]>([
  ['`value` of a plain record', Beside, { _tag: 'Some', value: 1, w: 2 }, ['value'], 1],
  ['`_tag` of a plain record', Beside, { _tag: 'Some', value: 1, w: 2 }, ['_tag'], 'Some'],
  ['`value` of a record spelled as a Some', Spelled, { _tag: 'Some', value: 1 }, ['value'], 1],
  ['what a declared Some holds', Schema.Option(Rec), some(rec), ['in', 'y'], 2],
  ['a declared None, under a field', Schema.Option(Rec), none, ['x'], null],
  ['a set where a list is declared', List(Int), new Set([2, 1]), [], [1, 2]],
  ['a list where a set is declared', Sets.of(Int), [0], [], [0]],
  ['a set where a number is declared', Int, new Set([0]), [], [0]],
  ['a set where a record is declared', Rec, new Set([0]), [], [0]],
  ['a record where a list is declared', List(Rec), { k: rec }, [], { k: rec }],
  ['a record where a number is declared', Int, { x: 0 }, [], { x: 0 }],
])('%s is read', (_, declared, held, segments, gives) => {
  const { read, compared } = ask(declared, segments, held)
  for (const answer of read) expect(answer).toEqual(Result.succeed(gives))
  for (const answer of compared) expect(answer).toEqual(Result.succeed(true))
})
