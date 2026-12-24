import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Kept from '@doeixd/metakit/kept'
import * as Lowered from '@doeixd/metakit/lowered'
import * as Keyed from '@doeixd/metakit/keyed'
import { fieldSpec } from '../src/ops/recSchema.js'
import { Arr, Sets } from '@doeixd/metakit'
import { makeOp } from '../src/ops/rec.js'
import { TableId } from '../src/loweredTable.js'
import { appendOp } from '../src/ops/arrOps.js'

const table = (rows: ReadonlyArray<unknown>) =>
  Kept.tableFromEntries(
    'position',
    rows.map((row, index) => [index, row] as const),
  )

it('reads both levels of a field list in position order', () => {
  const pair = ['n', false]
  for (const fields of [table([pair]), [table(pair)], table([table(pair)])]) {
    expect(makeOp.evaluate([fields, 7])).toEqual({ n: 7 })
    expect(Lowered.record(fields, 7)).toEqual({ n: 7 })
    expect(appendOp.evaluate([[], fields, 7])).toEqual([{ n: 7 }])
    expect(Lowered.append([], fields, 7)).toEqual([{ n: 7 }])
  }
})

it('preserves option and omission semantics and refuses triples in append', () => {
  const fields = table([
    ['n', true],
    ['extra', false, true],
  ])
  expect(makeOp.evaluate([fields, 7, null])).toEqual({ n: Option.some(7) })
  expect(Lowered.record(fields, 7, null)).toEqual({ n: 7 })
  const triple = [['extra', false, true]]
  expect(appendOp.evaluate([[], triple, null])).toMatchObject({ reason: 'ill-typed' })
  expect(() => Lowered.append([], triple, null)).toThrow(Lowered.Refusal)
})

it('only the original declaration tuple carries a field hold', () => {
  const field = fieldSpec('tags', Sets.of(Schema.String).ast)
  expect(makeOp.evaluate([table([field]), ['a']])).toEqual({ tags: new Set(['a']) })
  expect(makeOp.evaluate([table([[...field]]), ['a']])).toEqual({ tags: ['a'] })
})

it('refuses partial fields even where the count of known rows fits', () => {
  const fields = Keyed.partial(
    Arr.keyed(Schema.Struct({ id: Schema.Int }), row => row.id),
    [],
  )
  expect(makeOp.evaluate([fields])).toMatchObject({ reason: 'unsupported' })
  expect(() => Lowered.record(fields)).toThrow(expect.objectContaining({ reason: 'unsupported' }))
})

it('translates a throwing field descriptor into an operator refusal', () => {
  const fields = new Proxy([['n', false]], {
    getOwnPropertyDescriptor() {
      throw new Error('field')
    },
  })
  expect(makeOp.evaluate([fields, 7])).toMatchObject({ reason: 'ill-typed' })
  expect(() => Lowered.record(fields, 7)).toThrow(Lowered.Refusal)
})

it('rejects sparse or accessor-backed field lists without a read', () => {
  let reads = 0
  const spec = [false, false]
  Object.defineProperty(spec, 0, {
    get() {
      reads++
      return 'x'
    },
  })
  for (const fields of [new Array(1), [spec]]) {
    expect(makeOp.evaluate([fields, 1])).toMatchObject({ reason: 'ill-typed' })
    expect(() => Lowered.record(fields, 1)).toThrow(Lowered.Refusal)
  }
  expect(reads).toBe(0)
})

it('refuses a foreign list claim at either level and at a fold', () => {
  const tuple = ['n', false]
  const marked = Object.assign([tuple], { [TableId]: true })
  const inner = Object.assign([...tuple], { [TableId]: true })
  for (const fields of [marked, [inner]]) {
    expect(makeOp.evaluate([fields, 1])).toMatchObject({ reason: 'unsupported' })
    expect(() => Lowered.record(fields, 1)).toThrow(
      expect.objectContaining({ reason: 'unsupported' }),
    )
  }
  expect(() => Lowered.rows('count', marked)).toThrow(
    expect.objectContaining({ reason: 'unsupported' }),
  )
})
