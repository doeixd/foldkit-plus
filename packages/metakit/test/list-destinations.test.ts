import { Effect, Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Expr, Node, patchFold, Path, Rec, Sets, Transition } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { evalNode, wrap } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import * as Kept from '@doeixd/metakit/kept'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import { NothingStood } from '../src/placeBefore.js'
import { compileHoldPlan, writePlanOf } from '../src/writeHoldsOf.js'

const Row = Schema.Struct({ id: Schema.Int })
const Rows = Arr.keyed(Row, row => row.id)
const rows = [{ id: 8 }, { id: 3 }]
const held = Keyed.make(Rows, rows)
const entries = Kept.tableFromEntries('id', [
  [10, rows[0]!],
  [20, rows[1]!],
])
const page = Lowered.keyed('id', rows)
const store = (schema: Schema.Top, value: unknown) =>
  Option.getOrThrow(writePlanOf(schema.ast, [])).writeHolds.hold(value, NothingStood)

it('writes the source rows in order into plain and set destinations', () => {
  const assign = Transition.make({
    state: Schema.Struct({ src: Rows, plain: Schema.Array(Row), tags: Sets.of(Row) }),
    input: Schema.Struct({}),
    apply: ({ state }) => [
      Transition.set(state.plain, state.src),
      Transition.set(state.tags, state.src),
    ],
  })
  const initial = { src: held, plain: [], tags: new Set<typeof Row.Type>() }
  const { state } = Result.getOrThrow(Transition.step(assign, initial, {}))
  expect(state.plain).toEqual(rows)
  expect([...state.tags]).toEqual(rows)
})

it('holds plain rows on the compiled page before checking the written state', () => {
  const assign = Transition.make({
    state: Schema.Struct({ src: Rows, plain: Schema.Array(Row) }),
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.plain, state.src)],
  })
  const answer = Compile.transition(assign)({ src: page, plain: [] }, {})
  if (!answer.ok) throw new Error(JSON.stringify(answer.why))
  expect(answer.state.plain).toEqual(rows)
})

it('uses the destination index and leaves an open destination alone', () => {
  for (const source of [held, entries, page]) {
    expect(store(Schema.Unknown, source)).toBe(source)
    expect(store(Schema.Array(Row), source)).toEqual(rows)
    expect(store(Sets.of(Row), source)).toEqual(new Set(rows))
    const indexed = store(Rows, source)
    if (!Schema.is(Rows)(indexed)) throw new Error('expected a held list')
    expect(Keyed.get(indexed, 8)).toEqual(Option.some(rows[0]))
    expect(Keyed.get(indexed, 10)).toEqual(Option.none())
  }
})

it('projects lists even without element holds, leaving term metadata unchanged', () => {
  const item = Schema.NullOr(Schema.String)
  const list = Schema.Array(item)
  const source = Kept.tableFromEntries('k', [
    [1, 'x'],
    [2, null],
    [3, 'x'],
  ])
  expect(compileHoldPlan(list.ast, [])).toEqual(Option.none())
  expect(store(list, source)).toEqual(['x', null, 'x'])
  expect(store(Sets.of(item), source)).toEqual(new Set(['x', null]))
  expect(Lowered.hold(source, { _tag: 'Array' })).toEqual(['x', null, 'x'])
  expect(store(Schema.Tuple([]), Keyed.make(Rows, []))).toEqual([])
})

it('round-trips a record field without encoding a destination-only array hold', async () => {
  const Target = Schema.Struct({ values: Schema.Array(Schema.NullOr(Schema.String)) })
  const record = Rec.make(Target, { values: Expr.lit(['a', null]) })
  const encoded = await Effect.runPromise(Artifact.encodeExpr(record))
  const decoded = await Effect.runPromise(Artifact.decodeExpr(encoded, { env: {}, result: Target }))
  expect(Expr.evaluate(decoded, {})).toEqual({ values: ['a', null] })
  expect(await Effect.runPromise(Artifact.encodeExpr(decoded))).toEqual(encoded)
})

it('holds elements after projection and refuses partial lists before projection', () => {
  const tags = Schema.Option(Schema.String)
  const source = Kept.tableFromEntries('k', [[1, 'one']])
  expect(store(Schema.Array(tags), source)).toEqual([Option.some('one')])
  expect(store(Sets.of(tags), source)).toEqual(new Set([Option.some('one')]))
  const partial = Keyed.partial(Rows, rows)
  for (const target of [Schema.Array(Row), Sets.of(Row)]) {
    expect(store(target, partial)).toMatchObject({ reason: 'unsupported' })
  }
  expect(() => Lowered.hold(partial, { _tag: 'Array' })).toThrow(Lowered.Refusal)
})

it('a patch writes a field no Schema describes, though an Option that reads as the value stood there', () => {
  const State = Schema.Struct({ rows: Schema.Array(Schema.Struct({ tags: Schema.Unknown })) })
  const same = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => {
      const patch = Node.Rows({
        fold: patchFold,
        over: Node.RowsOver.List({ list: Path.nodeOf(state.rows) }),
        where: Option.none(),
        value: Option.none(),
        set: [['tags', Path.nodeOf(Expr.lit(1))]],
        binder: Node.binder(),
      })
      return [Transition.set(state.rows, Expr.fromNode(patch))]
    },
  })
  const start = { rows: [{ tags: Option.some(1) }] }
  const { state } = Result.getOrThrow(Transition.step(same, start, {}))
  expect(state.rows).toStrictEqual([{ tags: 1 }])
  const page = Compile.transition(same)(start, {})
  expect(page.ok && page.state.rows).toStrictEqual([{ tags: 1 }])
})

it.each([
  { name: 'an undeclared field', row: Schema.Unknown },
  { name: 'an explicitly open field', row: Schema.Struct({ tags: Schema.Unknown }) },
])('a patch gives the list it was given in $name, whatever stood there', ({ row }) => {
  const Env = Schema.Struct({ rows: Schema.Array(row), src: Schema.Unknown })
  const paths = Path.from(Env)
  const patch = Node.Rows({
    fold: patchFold,
    over: Node.RowsOver.List({ list: Path.nodeOf(paths.rows) }),
    where: Option.none(),
    value: Option.none(),
    set: [['tags', Path.nodeOf(paths.src)]],
    binder: Node.binder(),
  })
  const run = Compile.expr(wrap<typeof Env.Type, unknown>(patch))
  const check = (prior: unknown, src: unknown) => {
    const env = { rows: [{ tags: prior }], src }
    // `src` declares nothing, so a path to it gives a list as it is held: a table stays that table.
    const expected = [{ tags: src }]
    expect(evalNode(patch, env)).toEqual(expected)
    expect(run(env)).toEqual({ ok: true, value: expected })
  }
  const empty = Keyed.make(Rows, [])
  for (const prior of [new Set(), Option.some(new Set()), Option.none(), empty, [], 1]) {
    for (const src of [rows, held, entries, page]) check(prior, src)
    check(prior, [rows[1], rows[1]])
    check(prior, 2)
    check(prior, null)
  }
})
