import { Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Expr from '../src/expr.js'
import * as Kept from '../src/kept.js'
import * as Node from '../src/node.js'
import { isOp } from '../src/ops/eq.js'
import { canonicalDistinctKey } from '../src/ops/rows.js'

const Row = Schema.Struct({ val: Schema.Unknown })
const Rows = Schema.Array(Row)
const projection = Kept.distinct(Row, () => Expr.opaque({}, (row: typeof Row.Type) => row.val))
const scalars = [
  null,
  false,
  true,
  -0,
  0,
  1,
  -1.25,
  '',
  '1',
  'false',
  '[]',
  'a|b',
  'a',
  '\ud800',
  '\ufffd',
  '😀',
]

const projectedKey = (val: unknown) => {
  const state = Kept.initOperator(Rows, projection, [['row', { val }]])
  const keys = Kept.operatorEntries(state)
  if (keys._tag !== 'Value') throw new Error(JSON.stringify(keys))
  expect(keys.value).toHaveLength(1)
  return keys.value[0]![0]
}

it('preserves scalar, tuple and record keys for downstream stages', () => {
  expect([null, -0, '1', ['1', true], { z: null, a: 2 }].map(projectedKey)).toEqual([
    's:null',
    's:0',
    's:"1"',
    't:["1",true]',
    'r:[["a",2],["z",null]]',
  ])
})

it('the key of every admitted projection agrees with Eq.is', () => {
  const pool = [
    ...scalars,
    [],
    {},
    ['a', 'b'],
    ['a|b'],
    ['a', 'b|c'],
    ['a|b', 'c'],
    ...scalars.flatMap(value => [
      [value],
      [1, value],
      [value, 1],
      { x: value, y: 1 },
      { y: 1, x: value },
      { ['__proto__']: value },
      { constructor: value },
    ]),
  ]
  const entries = pool.map(val => ({ val, key: projectedKey(val) }))
  for (const a of entries)
    for (const b of entries) {
      const equal = Node.apply(isOp, [a.val, b.val])
      if (equal !== (a.key === b.key)) throw new Error(JSON.stringify({ a, b, equal }))
    }
})

it('countDistinct preserves the public scalar tags and the equality classes of non-null keys', () => {
  expect(scalars.slice(0, 6).map(value => canonicalDistinctKey(value, 'test'))).toEqual([
    null,
    'b:0',
    'b:1',
    'n:0',
    'n:0',
    'n:1',
  ])
  const keys = scalars.slice(1).map(value => ({ value, key: canonicalDistinctKey(value, 'test') }))
  for (const a of keys)
    for (const b of keys) {
      expect(a.key === b.key).toBe(Node.apply(isOp, [a.value, b.value]))
    }
})

it('reports the first invalid key field in canonical order even for a builder', () => {
  const val = { z: { text: 2 }, a: [3] }
  const state = Kept.initOperator(Rows, projection, [['row', { val }]])
  expect(Kept.operatorOutcome(state)).toMatchObject({
    _tag: 'Refused',
    refusal: {
      reason: 'ill-typed',
      at: 'kept.distinct',
      detail: expect.stringMatching(/got an array$/),
    },
  })
})
