import { holdInterp } from '../src/transitionObservePlan.js'
import { Arr } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import * as Kept from '@doeixd/metakit/kept'
import * as Lowered from '@doeixd/metakit/lowered'
import * as Observed from '@doeixd/metakit/lowered/observed'
import { normalizeOptions, decodeWire } from '../src/loweredObservedTable.js'
import { isTable } from '../src/loweredTable.js'

const row = { id: 10, flag: Option.some(true) }
const entries = Kept.tableFromEntries('id', [[1, row]])

it('retains supplied keys when converting options inside rows', () => {
  for (const convert of [normalizeOptions, decodeWire]) {
    const result = convert(entries)
    if (!isTable(result)) throw new Error('expected a table')
    expect(Kept.tableGet(result, 1)).toEqual(
      Option.some({ id: 10, flag: { _tag: 'Some', value: true } }),
    )
    expect(Kept.tableGet(result, 10)).toEqual(Option.none())
  }
})

it('does not apply a field-addressed removal to an entry key', () => {
  expect(() =>
    Observed.applyObserved({ items: entries }, [
      { kind: 'keyed-remove', path: ['items'], key: { field: 'id', value: 1 } },
    ]),
  ).toThrow(/declared key/)
})

it('builds a field index for an explicit table under a field plan', () => {
  const result = Lowered.holdKeyed(entries, { _tag: 'Keyed', field: 'id' })
  if (!isTable(result)) throw new Error('expected a table')
  expect(Kept.tableGet(result, 10)).toEqual(Option.some(row))
  expect(Kept.tableGet(result, 1)).toEqual(Option.none())
})

it('reuses only the requested index when holding observed rows', () => {
  const field = { _tag: 'Keyed', field: 'id' } as const
  const tuple = { _tag: 'KeyedStructured', selector: { tuple: ['id'] } } as const
  const first = Observed.hold(entries, field)
  const second = Observed.hold(entries, tuple)
  if (!isTable(first) || !isTable(second)) throw new Error('expected tables')
  expect(Kept.tableGet(first, 10)).toEqual(Option.some(row))
  expect(Kept.tableGet(second, '[10]')).toEqual(Option.some(row))
  expect(Observed.hold(first, field)).toBe(first)
  expect(Observed.hold(second, tuple)).toBe(second)
  const other = Observed.hold(second, {
    _tag: 'KeyedStructured',
    selector: { struct: [['n', 'id']] },
  })
  if (!isTable(other)) throw new Error('expected a table')
  expect(Kept.tableGet(other, '{"n":10}')).toEqual(Option.some(row))
})

const Lines = Arr.keyed(
  Schema.Struct({ id: Schema.Int, other: Schema.Int, flag: Schema.Unknown }),
  line => line.id,
)
const line = { ...row, other: 20 }
const partial = Keyed.partial(Lines, [line])
const fieldPlan = { _tag: 'Fields', fields: [['flag', { _tag: 'Option' }]] } as const

for (const [name, hold, input] of [
  ['page', Lowered.holdKeyed, Keyed.partial(Lines, [{ ...line, flag: true }])],
  ['observed', Observed.hold, partial],
] as const) {
  it(
    name + ' preserves incomplete lists when holding a row and refuses to change their index',
    () => {
      const result = hold(input, { _tag: 'Keyed', field: 'id', row: fieldPlan })
      expect(result).toMatchObject({ whole: false })
      if (!isTable(result)) throw new Error('expected a table')
      expect(result.toArray()).toEqual([{ ...line, flag: { _tag: 'Some', value: true } }])
      expect(() => hold(partial, { _tag: 'Keyed', field: 'other' })).toThrow(
        expect.objectContaining({ reason: 'unsupported' }),
      )
    },
  )
}

const plainRows = [{ ...row, flag: { _tag: 'Some', value: true } }]
for (const [plan, expected] of [
  [{ _tag: 'Array', element: fieldPlan }, plainRows],
  [{ _tag: 'Tuple', elements: [[0, fieldPlan]] }, plainRows],
  [{ _tag: 'Set', element: fieldPlan }, new Set(plainRows)],
] as const) {
  it('holds table rows at an observed ' + plan._tag + ' destination only when complete', () => {
    expect(Observed.hold(entries, plan)).toEqual(expected)
    expect(() => holdInterp(partial, plan)).toThrow(
      expect.objectContaining({ reason: 'unsupported' }),
    )
    expect(() => Observed.hold(partial, plan)).toThrow(
      expect.objectContaining({ reason: 'unsupported' }),
    )
  })
}

it('reindexes a whole held list under the observed destination declaration', () => {
  const source = Keyed.make(Lines, [line])
  for (const hold of [Observed.hold, holdInterp]) {
    const result = hold(source, { _tag: 'Keyed', field: 'other' })
    if (!isTable(result)) throw new Error('expected a table')
    expect(Kept.tableGet(result, 20)).toEqual(Option.some(line))
    expect(Kept.tableGet(result, 10)).toEqual(Option.none())
    expect(() => hold(partial, { _tag: 'Keyed', field: 'other' })).toThrow(
      expect.objectContaining({ reason: 'unsupported' }),
    )
  }
})
