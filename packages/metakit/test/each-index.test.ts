import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Num, Ord, Path, Transition } from '@doeixd/metakit'
import { evalNode, Settled, settleNode } from '@doeixd/metakit/build'
import { evaluateWith } from '../src/ops/eval.js'
import * as Lowered from '@doeixd/metakit/lowered'
import * as Kept from '@doeixd/metakit/kept'
import * as Machine from '@doeixd/metakit/machine'

const Row = Schema.Struct({
  id: Schema.String,
  n: Schema.Int,
  meta: Schema.NullOr(Schema.Struct({ seen: Schema.Boolean })),
})
const Rows = Arr.keyed(Row, each => each.id)
const State = Schema.Struct({ rows: Rows })
const bump = Transition.make({
  state: Row,
  input: Schema.Struct({}),
  when: ({ state }) => Ord.gt(state.n, 0),
  apply: ({ state }) => [
    Transition.set(state.n, Num.add(state.n, 1)),
    Transition.set(state.meta.seen, true),
  ],
})
const placed = Machine.each(
  Path.from(State).rows,
  Machine.make({ state: Row, transitions: { bump } }),
).transitions.bump
const a = Row.make({ id: 'a', n: 2, meta: { seen: false } })
const b = Row.make({ id: 'b', n: 0, meta: null })
const input = { id: 'a' }

it('reads a placed guard by row even when its stored key differs', () => {
  for (const rows of [
    Lowered.keyed('id', [b, a]),
    Kept.tableFromEntries('id', [
      ['a', b],
      ['b', a],
    ]),
  ]) {
    const env = { state: { rows }, input }
    expect(evalNode(Path.nodeOf(placed.when), env)).toBe(true)
    expect(settleNode(Path.nodeOf(placed.when), env)).toEqual(Settled.Known({ value: true }))
  }
})

it('keeps the index when a placed patch edits a field-keyed page row', () => {
  const rows = Lowered.keyed('id', [b, a])
  // As a step evaluates a write: any other reader is given the list a term reads.
  const next = evaluateWith()(
    Path.nodeOf(placed.writes[0]!.value),
    { state: { rows }, input },
    'state',
  )
  if (!Lowered.isTable(next)) throw new Error('expected an indexed patch')
  expect(Lowered.pinned(next, 'a')).toEqual([{ id: 'a', n: 3, meta: { seen: true } }])
  expect(next.toArray()).toEqual([b, { id: 'a', n: 3, meta: { seen: true } }])
})

it('refuses two addressed rows even when their supplied entry keys differ', () => {
  const rows = Kept.tableFromEntries('id', [
    ['a', a],
    ['b', { ...a, n: 0 }],
  ])
  expect(evalNode(Path.nodeOf(placed.when), { state: { rows }, input })).toMatchObject({
    reason: 'duplicate-key',
  })
})
