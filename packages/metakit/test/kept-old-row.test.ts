/** Every view retracts its held contribution, even if the caller changed the old row. */
import { Arr, Path } from '@doeixd/metakit'
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Ord from '@doeixd/metakit/ord'
import * as Operation from '@doeixd/metakit/operation'
import * as Kept from '@doeixd/metakit/kept'
import * as Relation from '@doeixd/metakit/relation'

const Row = Schema.Struct({ id: Schema.String, group: Schema.String, n: Schema.Int })
type Row = typeof Row.Type
const Rows = Schema.Array(Row)

const plus = Operation.define({
  id: 'test.oldRowPlus',
  version: 1,
  args: [Schema.Int, Schema.Int],
  returns: Schema.Int,
  claims: { commutative: true, associative: true, identity: { value: 0, side: 'both' } },
})
const implementations = Operation.implementations(
  'test-old-row',
  Operation.implement(plus, (a, b) => a + b),
)

const a: Row = { id: 'a', group: 'x', n: 1 }
const b: Row = { id: 'b', group: 'x', n: 2 }
const c: Row = { id: 'c', group: 'y', n: 3 }
const entries = [
  ['a', a],
  ['b', b],
  ['c', c],
] as const

const revoked = (): Row => {
  const { proxy, revoke } = Proxy.revocable({ ...a }, {})
  revoke()
  return proxy
}
const olds: Readonly<Record<string, (held: Row) => Row>> = {
  'a revoked proxy': () => revoked(),
  'a throwing getter': held => ({
    ...held,
    get n(): number {
      throw new Error('the old row was read')
    },
  }),
  'a row changed since it was taken in': () => ({ id: 'z', group: 'nowhere', n: 100 }),
}

// Each change takes back or replaces a held row: within its group, to another group, and away.
const changes = (old: (held: Row) => Row) => [
  [Kept.updatedDelta('a', old(a), { id: 'a', group: 'x', n: 5 })],
  [Kept.updatedDelta('b', old(b), { id: 'b', group: 'y', n: 0 })],
  [Kept.removedDelta('c', old(c))],
]
const honest = changes(held => held)

/** What `start` answers after each change in turn. */
const run = <State>(
  start: () => State,
  step: (state: State, deltas: (typeof honest)[number]) => State,
  read: (state: State) => unknown,
  deltas: typeof honest,
): ReadonlyArray<unknown> => {
  let state = start()
  return deltas.map(change => {
    state = step(state, change)
    return read(state)
  })
}

const operator =
  <Out>(op: Kept.CollectionOp<Row, Out>) =>
  (deltas: typeof honest) => {
    const emitted: Array<unknown> = []
    const read = run(
      () => Kept.initOperator(Rows, op, entries),
      (state, change) => {
        const next = Kept.stepOperator(state, change)
        emitted.push(next.deltas)
        return next.state
      },
      Kept.operatorOutcome,
      deltas,
    )
    return [read, emitted]
  }
const fold =
  <Out>(spec: Kept.FoldSpec<Row, Out>) =>
  (deltas: typeof honest) =>
    run(() => Kept.initFold(spec, entries), Kept.stepFold, Kept.foldOutcome, deltas)
const ChildrenOf = Relation.define({
  name: 'Row.group',
  parent: Row,
  child: Row,
  foreignKey: row => row.group,
  parentKey: row => row.id,
})
const parents = [
  ['x', { id: 'x', group: '', n: 0 }],
  ['y', { id: 'y', group: '', n: 0 }],
] as const
const join =
  <Out>(spec: Kept.JoinOp<Row, Row, Out>) =>
  (deltas: typeof honest) =>
    run(
      () => Kept.initJoin(spec, parents, entries),
      (state, change) => Kept.stepJoin(state, [], change).state,
      Kept.joinEntries,
      deltas,
    )
// The parent side: a join holds its parents too.
const joinParents = (old: (held: Row) => Row) => {
  const state = Kept.initJoin(Kept.join<Row, Row>(ChildrenOf), parents, entries)
  const x = parents[0][1]
  const moved = Kept.stepJoin(state, [Kept.updatedDelta('x', old(x), { ...x, n: 1 })], []).state
  const gone = Kept.stepJoin(moved, [Kept.removedDelta('y', old(parents[1][1]))], []).state
  return [Kept.joinEntries(moved), Kept.joinEntries(gone)]
}
const pipeline = (
  spec: Parameters<typeof Kept.initPipeline<Row, unknown>>[0],
  deltas: typeof honest,
) =>
  run(
    () => Kept.initPipeline(spec, entries),
    (state, change) => Kept.stepPipeline(state, change).state,
    Kept.pipelineOutcome,
    deltas,
  )

const sum = Kept.sum(Row, $ => $.n)
const lines = Path.forSchema(Schema.Struct({ lines: Rows })).lines
const total = Kept.fromExpr(Arr.sum(lines, row => row.n))
const views: Readonly<Record<string, (deltas: typeof honest) => unknown>> = {
  filter: operator(Kept.filter(Row, $ => Ord.gt($.n, 0))),
  map: operator(Kept.map(Row, $ => $.n)),
  sort: operator(Kept.sort(Row, [{ by: $ => $.n }])),
  distinct: operator(Kept.distinct(Row, $ => $.group)),
  group: operator(Kept.group(Row, $ => $.group)),
  'group and sum': operator(Kept.group(Row, $ => $.group, sum)),
  join: join(Kept.join<Row, Row>(ChildrenOf)),
  'join and sum': join(Kept.join<Row, Row, typeof sum>(ChildrenOf, sum)),
  sum: fold(sum),
  count: fold(Kept.count(Row, $ => Ord.gt($.n, 0))),
  any: fold(Kept.any(Row, $ => Ord.gt($.n, 2))),
  every: fold(Kept.every(Row, $ => Ord.lt($.n, 3))),
  'a pipeline that sums directly': deltas => pipeline(total.pipeline, deltas),
  the: fold(Kept.the(Row, $ => $.group)),
  'count distinct': fold(Kept.countDistinct(Row, $ => $.group)),
  min: fold(Kept.min(Row, $ => $.n)),
  max: fold(Kept.max(Row, $ => $.n)),
  reduce: fold(Kept.reduce(Row, plus, $ => $.n, implementations)),
  'a pipeline that filters, then sums': deltas =>
    pipeline(
      Kept.pipeFold(
        Kept.pipe(
          Rows,
          Kept.filter(Row, () => true),
        ),
        sum,
      ),
      deltas,
    ),
}

describe.each(Object.entries(views))('%s', (_, view) => {
  const expected = view(honest)
  it.each(Object.entries(olds))('answers as for an honest old row with %s', (_, old) => {
    expect(view(changes(old))).toStrictEqual(expected)
  })
})

it.each(Object.entries(views))('%s does not touch the old row', (_, view) => {
  const touched: Array<string> = []
  const watched = (held: Row): Row =>
    new Proxy({ ...held }, new Proxy({}, { get: (_, trap) => void touched.push(String(trap)) }))
  view(changes(watched))
  expect(touched).toEqual([])
})

it.each(Object.entries(olds))('takes back a parent the join holds, not %s', (_, old) => {
  expect(joinParents(old)).toStrictEqual(joinParents(held => held))
})

it('reads each incoming row once from the change', () => {
  const seen: string[] = []
  const added = {
    ...Kept.addedDelta('a', a),
    get row() {
      seen.push('added')
      return a
    },
  }
  const updated = {
    ...Kept.updatedDelta('a', a, b),
    get after() {
      seen.push('updated')
      return b
    },
  }
  Kept.stepFold(Kept.initFold(sum, []), [added, updated])
  expect(seen).toEqual(['added', 'updated'])
})
