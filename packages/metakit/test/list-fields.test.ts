import { Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Kept from '@doeixd/metakit/kept'
import * as Lowered from '@doeixd/metakit/lowered'
import * as Keyed from '@doeixd/metakit/keyed'
import { Arr } from '@doeixd/metakit'
import { makeOp } from '../src/ops/rec.js'
import { TableId } from '../src/loweredTable.js'
import { appendOp } from '../src/ops/arrOps.js'

const table = (rows: ReadonlyArray<unknown>) =>
  Kept.tableFromEntries(
    'position',
    rows.map((row, index) => [index, row] as const),
  )

it('reads a field list in position order', () => {
  for (const fields of [['n'], table(['n'])]) {
    expect(makeOp.evaluate([fields, 7])).toEqual({ n: 7 })
    expect(Lowered.record(fields, 7)).toEqual({ n: 7 })
    expect(appendOp.evaluate([[], fields, 7])).toEqual([{ n: 7 }])
    expect(Lowered.append([], fields, 7)).toEqual([{ n: 7 }])
  }
})

it('holds a null as a null, and refuses the list an older version wrote', () => {
  expect(makeOp.evaluate([['n', 'extra'], 7, null])).toEqual({ n: 7, extra: null })
  expect(Lowered.record(['n', 'extra'], 7, null)).toEqual({ n: 7, extra: null })
  for (const older of [[['n', true]], [['n', false, true]]]) {
    expect(makeOp.evaluate([older, null])).toMatchObject({ reason: 'ill-typed' })
    expect(appendOp.evaluate([[], older, null])).toMatchObject({ reason: 'ill-typed' })
    expect(() => Lowered.record(older, null)).toThrow(Lowered.Refusal)
    expect(() => Lowered.append([], older, null)).toThrow(Lowered.Refusal)
  }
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
  const fields = new Proxy(['n'], {
    getOwnPropertyDescriptor() {
      throw new Error('field')
    },
  })
  expect(makeOp.evaluate([fields, 7])).toMatchObject({ reason: 'ill-typed' })
  expect(() => Lowered.record(fields, 7)).toThrow(Lowered.Refusal)
})

it('rejects sparse or accessor-backed field lists without a read', () => {
  let reads = 0
  const read = ['n']
  Object.defineProperty(read, 0, {
    get() {
      reads++
      return 'x'
    },
  })
  for (const fields of [new Array(1), read]) {
    expect(makeOp.evaluate([fields, 1])).toMatchObject({ reason: 'ill-typed' })
    expect(() => Lowered.record(fields, 1)).toThrow(Lowered.Refusal)
  }
  expect(reads).toBe(0)
})

it('refuses a foreign list claim, as a field list and at a fold', () => {
  const marked = Object.assign(['n'], { [TableId]: true })
  expect(makeOp.evaluate([marked, 1])).toMatchObject({ reason: 'unsupported' })
  expect(() => Lowered.record(marked, 1)).toThrow(
    expect.objectContaining({ reason: 'unsupported' }),
  )
  expect(() => Lowered.rows('count', marked)).toThrow(
    expect.objectContaining({ reason: 'unsupported' }),
  )
})
