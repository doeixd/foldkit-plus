/**
 * An Effect `Option` where no Schema declares one: under `Schema.Unknown`
 * nothing says whether a none is null, a missing field or a value of its own.
 * So every reader that must know the value refuses it by one name, at any
 * depth, and every reader that only passes it on keeps it as it was.
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, Opt, Path, Transition } from '@doeixd/metakit'
import { coreOps } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Kept from '@doeixd/metakit/kept'
import * as Prove from '@doeixd/metakit/prove'
import * as Relation from '@doeixd/metakit/relation'
import * as Sql from '@doeixd/metakit/sql'
import { folds } from '../src/ops/folds.js'
import { UNDECLARED_OPTION } from '../src/portable.js'

const { some, none } = Option
const refusal = { reason: 'unsupported', detail: UNDECLARED_OPTION }

/** A value that holds an Option, and the one it was read as when a read opened it. */
const held: ReadonlyArray<readonly [name: string, value: unknown, opened: unknown]> = [
  ['a some in a list', [some(1)], [1]],
  ['a none in a list', [none()], [null]],
  ['a none in a record', { x: none() }, { x: null }],
  ['a some in a set', new Set([some(1)]), [1]],
  ['a none three deep', { a: [{ b: new Set([{ c: none() }]) }] }, { a: [{ b: [{ c: null }] }] }],
  ['a some in a some in a list', [some(some(1))], [1]],
  ['after another member', [1, 'a', some(null)], [1, 'a', null]],
]
/** The Option itself, at the top of the place. */
const top: typeof held = [
  ['a some', some(1), 1],
  ['a none', none(), null],
]

const Pair = Schema.Struct({ a: Schema.Unknown, b: Schema.Unknown })
const pair = Path.forSchema(Pair)
const equal = Eq.is(pair.a, pair.b)
const Many = Schema.Struct({ a: Schema.Unknown, list: Schema.Array(Schema.Unknown) })
const many = Path.forSchema(Many)
const Row = Schema.Struct({ id: Schema.Int, k: Schema.Unknown })
const Rows = Arr.keyed(Row, row => row.id)
const rowsOf = Path.forSchema(Schema.Struct({ a: Schema.Unknown, rows: Schema.Array(Row) }))

describe.each([...held, ...top])('%s', (_, value, opened) => {
  it('is refused by each equality, in evaluation and on a page', () => {
    for (const env of [
      { a: value, b: opened },
      { a: opened, b: value },
      { a: value, b: value },
    ]) {
      expect(Expr.evalResult(equal, env)).toMatchObject({ failure: refusal })
      expect(Compile.expr(equal)(env)).toMatchObject({ ok: false, refusal })
      const partly = Expr.residualize(equal, { a: env.a })
      expect(Expr.evalResult(partly, env)).toMatchObject({ failure: refusal })
    }
  })

  it('is refused as a member, a candidate and what a fold compares', () => {
    const asked = [
      ['eq.in', { a: value, list: [opened] }],
      ['eq.in', { a: opened, list: [value] }],
      ['eq.among', { a: opened, list: [value] }],
    ] as const
    for (const [id, env] of asked) {
      const args = [Path.nodeOf(many.a), Path.nodeOf(many.list)]
      const term = Expr.fromNode<typeof Many.Type, boolean>(Node.Call({ op: coreOps[id], args }))
      expect(Expr.evalResult(term, env)).toMatchObject({ failure: refusal })
      expect(Compile.expr(term)(env)).toMatchObject({ ok: false, refusal })
    }
    const inRow = Arr.any(rowsOf.rows, row => Eq.is(row.k, rowsOf.a))
    const env = { a: opened, rows: [{ id: 1, k: value }] }
    expect(Expr.evalResult(inRow, env)).toMatchObject({ failure: refusal })
    expect(Compile.expr(inRow)(env)).toMatchObject({ ok: false, refusal })
  })

  it('is refused as a key of a kept distinct and of a kept join (a group takes a scalar by its type)', () => {
    const entries = [[1, { id: 1, k: value }]] as const
    const distinct = Kept.distinct(Row, row => row.k)
    expect(Kept.evaluateOperator(Rows, distinct, entries)).toMatchObject({ refusal })
    const { state } = Kept.stepOperator(Kept.initOperator(Rows, distinct, []), [
      Kept.addedDelta(1, { id: 1, k: value }, 0),
    ])
    expect(Kept.operatorOutcome(state)).toMatchObject({ refusal })
    const join = Kept.join(
      Relation.define({
        name: 'children',
        from: Schema.Struct({ id: Schema.Int, fk: Schema.Unknown }),
        to: Row,
        by: child => child.fk,
        key: parent => parent.k,
      }),
    )
    expect(Kept.evaluateJoin(join, entries, [[1, { id: 1, fk: opened }]])).toMatchObject({
      refusal,
    })
  })
})

// A list known early is a literal of the term; a record waits for the environment.
it.each(held.filter(([, value]) => Array.isArray(value)))(
  '%s in a term partly evaluated has no page',
  (_, value) => {
    const partly = Expr.residualize(equal, { a: value })
    expect(() => Compile.expr(partly)).toThrow(UNDECLARED_OPTION)
  },
)

it.each(held)('%s in a term partly evaluated is no answer of a page', (_, value, opened) => {
  const answered = Result.try(() =>
    Compile.expr(Expr.residualize(equal, { a: value }))({ a: value, b: opened }),
  )
  expect(Result.isSuccess(answered) && answered.success.ok).toBe(false)
})

describe('where only its presence or its place is asked', () => {
  const list = Path.forSchema(Many).list
  const first = Arr.find(list, () => Expr.lit(true))

  it.each(top)('%s that is an element is refused, as at the top of any place', (_, value) => {
    const env = { a: 0, list: [value] }
    for (const term of [Arr.at(list, 0), Opt.isNone(Arr.at(list, 0)), first, Opt.isNone(first)])
      expect(Expr.evalResult(term, env)).toMatchObject({ failure: refusal })
    expect(Compile.expr(first)(env)).toMatchObject({ ok: false, refusal })
  })

  it.each(held)('%s is there, and is counted', (_, value) => {
    const env = { a: value, list: [value, 1] }
    expect(Expr.evalResult(Opt.isNone(many.a), env)).toEqual(Result.succeed(false))
    expect(Compile.expr(Opt.isNone(many.a))(env)).toEqual({ ok: true, value: false })
    expect(Expr.evalResult(Arr.count(list), env)).toEqual(Result.succeed(2))
  })
})

describe('a step that only passes it on', () => {
  const State = Schema.Struct({ kept: Schema.Unknown, inOption: Schema.Option(Schema.Unknown) })
  const copy = Transition.make({
    state: State,
    input: Schema.Struct({ given: Schema.Unknown }),
    apply: ({ state, input }) => [
      Transition.set(state.kept, input.given),
      Transition.set(state.inOption, input.given),
    ],
    emits: ({ input }) => [Transition.emit('Saw', { given: input.given })],
  })

  // A set is stored in an `Unknown` place as the list it is read as, whatever it holds.
  it.each(held.filter(([, value]) => !(value instanceof Set)))(
    'stores and emits %s as it was, on a page too',
    (_, value) => {
      const start = { kept: 0, inOption: none() }
      const { state, emitted } = Result.getOrThrow(Transition.step(copy, start, { given: value }))
      expect(state).toStrictEqual({ kept: value, inOption: some(value) })
      expect(Compile.transition(copy)(start, { given: value })).toMatchObject({
        ok: true,
        state,
        emitted,
      })
    },
  )
})

describe('a literal that holds one', () => {
  const State = Schema.Struct({
    kept: Schema.Unknown,
    rows: Schema.Array(Schema.Unknown),
    pick: Schema.Boolean,
  })
  const start = { kept: 0, rows: [1], pick: true }
  const lit = Node.Lit({ value: { id: some('a'), kids: [none(), { v: some(some(1)) }] } })
  const nothing = Node.Lit({ value: null })
  interface Paths {
    readonly rows: Node.Node
    readonly pick: Node.Node
  }
  const folded =
    (fold: Node.Fold) =>
    ({ rows }: Paths): Node.Node =>
      Node.Rows({
        fold,
        over: Node.RowsOver.List({ list: rows }),
        where: none(),
        value: some(lit),
        set: [],
        binder: Node.binder(),
      })
  const call = (op: Node.Op, ...args: ReadonlyArray<Node.Node>) => Node.Call({ op, args })

  it.each<readonly [string, (paths: Paths) => Node.Node]>([
    ['whole', () => lit],
    ['as an arm', ({ pick }) => Node.If({ cond: pick, then: lit, otherwise: nothing })],
    ['as the first that is there', () => call(coreOps['null.coalesce'], nothing, lit)],
    ['as a row added', ({ rows }) => call(coreOps['arr.append'], rows, lit)],
    ['as what a found row gives', folded(folds.find)],
  ])('is stored and emitted %s, on a page as in a step', (_, make) => {
    const passes = Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [
        Transition.set(
          state.kept,
          Expr.fromNode(make({ rows: Path.nodeOf(state.rows), pick: Path.nodeOf(state.pick) })),
        ),
      ],
      emits: ({ state }) => [
        Transition.emit('Saw', {
          given: Expr.fromNode(
            make({ rows: Path.nodeOf(state.rows), pick: Path.nodeOf(state.pick) }),
          ),
        }),
      ],
    })
    const step = Result.getOrThrow(Transition.step(passes, start, {}))
    const page = Compile.transition(passes)(start, {})
    expect(page).toMatchObject({ ok: true })
    expect(page.ok && [page.state, page.emitted]).toStrictEqual([step.state, step.emitted])
  })

  it('is refused by what must know it, and there is no page of it', () => {
    const state = Path.forSchema(State)
    const paths = { rows: Path.nodeOf(state.rows), pick: Path.nodeOf(state.pick) }
    const is = (node: Node.Node) => Expr.fromNode<typeof State.Type, unknown>(node)
    for (const node of [
      call(coreOps['eq.is'], Path.nodeOf(state.kept), lit),
      call(coreOps['eq.in'], lit, Path.nodeOf(state.rows)),
      folded(folds.sum)(paths),
    ]) {
      expect(Result.isFailure(Expr.evalResult(is(node), start))).toBe(true)
      expect(() => Compile.expr(is(node))).toThrow(UNDECLARED_OPTION)
    }
    const absent = is(call(coreOps['null.isNull'], lit))
    expect(Expr.evalResult(absent, start)).toEqual(Result.succeed(false))
    expect(Compile.expr(absent)(start)).toEqual({ ok: true, value: false })
  })
})

describe('a value with no undeclared Option', () => {
  const Declared = Schema.Struct({
    o: Schema.Option(Schema.Int),
    list: Schema.Array(Schema.Option(Schema.Int)),
  })
  const Env = Schema.Struct({ a: Declared, b: Declared })
  const both = Path.forSchema(Env)

  it('compares a declared Option by what it holds, as before', () => {
    const term = Eq.is(both.a, both.b)
    const one = { o: some(1), list: [none(), some(2)] }
    const other = { o: some(1), list: [none(), some(3)] }
    for (const [b, answer] of [
      [{ ...one }, true],
      [other, false],
    ] as const) {
      expect(Expr.evalResult(term, { a: one, b })).toEqual(Result.succeed(answer))
      expect(Compile.expr(term)({ a: one, b })).toEqual({ ok: true, value: answer })
    }
    const nothing = Opt.isNone(Arr.at(both.a.list, 0))
    expect(Expr.evalResult(nothing, { a: one, b: one })).toEqual(Result.succeed(true))
  })

  it('compares a plain record spelled like one as the data it is', () => {
    const plain = [{ _tag: 'Some', value: 1 }, { _tag: 'None' }]
    const env = { a: plain, b: structuredClone(plain) }
    expect(Expr.evalResult(equal, env)).toEqual(Result.succeed(true))
    expect(Compile.expr(equal)(env)).toEqual({ ok: true, value: true })
    expect(Expr.evalResult(equal, { a: plain, b: [1, null] })).toEqual(Result.succeed(false))
  })
})

it('no prover calls an equality of such values true, and SQL states none', async () => {
  for (const goal of [equal, Eq.is(pair.a, pair.a)]) {
    const verdict = await Effect.runPromise(Prove.invariant(Pair, goal))
    expect(verdict._tag).toBe('Unknown')
    for (const dialect of ['sqlite', 'postgres'] as const) {
      const lowered = Sql.lowerNode(Path.nodeOf(goal), { dialect, rowPrefix: pair })
      expect(lowered).toMatchObject({ _tag: 'Failure' })
    }
  }
}, 60_000)
