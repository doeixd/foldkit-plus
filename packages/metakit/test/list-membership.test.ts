import { Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Path } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Kept from '@doeixd/metakit/kept'
import * as Lowered from '@doeixd/metakit/lowered'
import { amongOp, inOp, isOp } from '../src/ops/eq.js'
import { evalNode } from '../src/ops/eval.js'
import { sameAnswer } from '../src/ops/sameAnswer.js'

const p = Path.from(Schema.Struct({ items: Schema.Array(Schema.String) }))
const table = <A>(items: ReadonlyArray<A>) =>
  Kept.tableFromEntries(
    'position',
    items.map((item, index) => [index, item] as const),
  )

it('compares a table by rows and screens the scalars of arr.has', () => {
  for (const rows of [[], ['a', 'b'], ['b']]) {
    const items = table(rows)
    // A path opens a table before equality sees it. Also pass the held table directly.
    expect(isOp.evaluate([items, rows])).toBe(true)
    expect(sameAnswer(items, rows)).toBe(true)
    expect(sameAnswer(items, [...rows, 'extra'])).toBe(false)
    expect(evalNode(Path.nodeOf(Eq.is(p.items, rows)), { items })).toBe(true)
    expect(evalNode(Path.nodeOf(Arr.has(p.items, 'a')), { items })).toBe(rows.includes('a'))
  }
})

it.each([
  { rows: [], needle: null, inside: false, among: false },
  { rows: [null, 'b'], needle: 'b', inside: true, among: true },
  { rows: [null, 'b'], needle: 'a', inside: false, among: null },
  { rows: [null, 'b'], needle: null, inside: true, among: null },
])('compares $needle against every row of $rows', ({ rows, needle, inside, among }) => {
  const items = table(rows)
  expect(inOp.evaluate([needle, items])).toBe(inside)
  expect(Lowered.isIn(needle, items)).toBe(inside)
  expect(amongOp.evaluate([needle, items])).toBe(among)
  expect(Lowered.among(needle, items)).toBe(among)
})

it('does not infer a miss from an empty partial list', () => {
  const partial = Keyed.partial(
    Arr.keyed(Schema.Struct({ id: Schema.Int }), row => row.id),
    [],
  )
  for (const op of [inOp, amongOp])
    expect(op.evaluate([1, partial])).toMatchObject({ reason: 'unsupported' })
  for (const run of [Lowered.isIn, Lowered.among])
    expect(() => run(1, partial)).toThrow(expect.objectContaining({ reason: 'unsupported' }))
})

it('screens the whole candidate list before accepting an earlier match', () => {
  const items = table([1, NaN])
  for (const op of [inOp, amongOp])
    expect(op.evaluate([1, items])).toMatchObject({ reason: 'non-finite' })
  for (const run of [Lowered.isIn, Lowered.among])
    expect(() => run(1, items)).toThrow(expect.objectContaining({ reason: 'non-finite' }))
})
