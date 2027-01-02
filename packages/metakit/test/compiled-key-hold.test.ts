import { Option, Schema } from 'effect'
import { Arr } from '@doeixd/metakit'
import * as Structured from '@doeixd/metakit/lowered/structured'
import * as Keyed from '@doeixd/metakit/keyed'
import { NothingStood } from '../src/placeBefore.js'
import { writePlanOf } from '../src/writeHoldsOf.js'
import * as Key from '@doeixd/metakit/key'
import { checkOf } from '../src/checkOf.js'
import { portableCheck } from '../src/valueCheck.js'
import { written } from '../src/loweredWritten.js'
import { partsOf, tableFromParts } from '../src/keyedTable.js'
import { readerOf } from '../src/loweredTable.js'
import { expect, it } from 'vitest'
import { holdFieldKeyed, holdKeyed, isTable, type Plan } from '../src/lowered.js'
import { indexedBy, keyedStructured } from '../src/loweredSelector.js'

const field = { tuple: ['tenant', 'product'] } as const
const row = {
  _tag: 'Fields',
  fields: [['price', { _tag: 'Option' }]],
} as const
const selected = {
  selector: field,
  admission: Option.getOrThrow(portableCheck(checkOf(Schema.Tuple([Schema.String, Schema.Int])))),
}
const plan = { _tag: 'Keyed', field: selected, row } as const satisfies Plan

it('reuses the Option at the prior key across a reorder', () => {
  const first = { _tag: 'Some', value: 3 } as const
  const second = { _tag: 'Some', value: 3 } as const
  const a = { tenant: 'north', product: 1 }
  const b = { tenant: 'south', product: 1 }
  const previous = keyedStructured(field, [
    { ...a, price: first },
    { ...b, price: second },
  ])
  const answer = holdKeyed(
    [
      { ...b, price: 3 },
      { ...a, price: 3 },
    ],
    plan,
    previous,
  )
  if (!isTable(answer)) throw Error('Expected a table')
  const rows = answer.toArray()
  expect(rows).toEqual([
    { ...b, price: second },
    { ...a, price: first },
  ])
  expect(Object.getOwnPropertyDescriptor(rows[0], 'price')?.value).toBe(second)
  expect(Object.getOwnPropertyDescriptor(rows[1], 'price')?.value).toBe(first)
})

it('uses the destination selector without an earlier table', () => {
  const answer = holdKeyed([{ tenant: 'north', product: 1, price: null }], plan, null)
  if (!isTable(answer)) throw Error('Expected a table')
  expect(indexedBy(answer, field)).toBe(true)
  expect(answer.toArray()).toEqual([{ tenant: 'north', product: 1, price: { _tag: 'None' } }])
})

it('holds every row before requiring an index', () => {
  const previous = keyedStructured(field, [])
  const strict = {
    ...plan,
    row: { _tag: 'Fields', fields: [['price', { _tag: 'Absence', write: 'refused', forms: [] }]] },
  } as const
  const invalid = { tenant: 'north', product: NaN, price: null }
  expect(() => holdKeyed([invalid], strict, previous)).toThrow(
    expect.objectContaining({ at: 'write', reason: 'ill-typed' }),
  )
  const valid = { tenant: 'north', product: 1, price: 3 }
  expect(() => holdKeyed([valid, valid], strict, previous)).toThrow(
    expect.objectContaining({ at: 'keyed', reason: 'duplicate-key' }),
  )
})

it('holds rows but lets a nested term lose an invalid index', () => {
  const raw = { tenant: 'north', product: 1, price: 3 }
  const held = { ...raw, price: { _tag: 'Some', value: 3 } }
  const nested = { _tag: 'Fields', fields: [['items', plan]] } as const
  expect(holdKeyed({ items: [raw, raw] }, nested, undefined, undefined, undefined, 'term')).toEqual(
    { items: [held, held] },
  )
})

it('Written checks the selector even if another index claims its field', () => {
  const Line = Schema.Struct({ tenant: Schema.Int, product: Schema.Int })
  const Lines = Arr.keyed(
    Line,
    Key.by(each => [each.tenant, each.product]),
  )
  const check = Option.getOrThrow(portableCheck(checkOf(Schema.Struct({ items: Lines }))))
  const a = { tenant: 2, product: 1 }
  const b = { tenant: 3, product: 1 }
  const items = keyedStructured(field, [a, b])
  const first = written([[check, []]], undefined, { items }, [])
  expect(first.ok).toBe(true)
  if (!first.ok) throw Error('a page selector should pass')
  const other = keyedStructured({ tuple: ['product', 'tenant'] }, [a, b])
  const reader = readerOf(other)
  if (reader?.kind !== 'selector') throw Error('expected a selector')
  const aliased = tableFromParts(items.keyField, ...partsOf(['[1,2]', '[1,3]'], [a, b]), reader)
  for (const before of [undefined, first.state]) {
    expect(written([[check, []]], before, { items: aliased }, []).ok).toBe(false)
  }
})

it('moves a repeated key as a stable block after an append loses the index', () => {
  const a = { tenant: 'north', product: 1, price: 3 }
  const b = { tenant: 'south', product: 1, price: 5 }
  const c = { ...a, price: 7 }
  const table = keyedStructured(field, [a, b])
  const id = table.keyField
  const key = [a.tenant, a.product]
  const repeated = Structured.append(table, id, c)
  const moved = Structured.move(repeated, field, key, 1)
  expect(Structured.rows(moved, id)).toEqual([b, a, c])
  expect(Structured.setAt(moved, id, 0, c)).toEqual([c, a, c])
  expect(Structured.rekeyed(table, id, [a, c])).toEqual([a, c])
  expect(Structured.append(repeated, id, b)).toEqual([a, b, c, b])
  const indexed = Structured.move(table, field, key, 1)
  expect(isTable(indexed)).toBe(true)
  expect(Structured.rows(indexed, id)).toEqual([b, a])
  const pin = Structured.pin(indexed, id, () => key)
  expect(Structured.replace(indexed, id, pin, b)).toEqual([b, b])
  expect(Structured.rows(Structured.remove(indexed, id, pin), id)).toEqual([b])
  expect(() => Structured.move(table, { tuple: ['product', 'tenant'] }, key, 1)).toThrow(
    expect.objectContaining({ reason: 'ill-typed' }),
  )
})

it('cannot establish declaration identity from a partial list with the same selector', () => {
  const byProduct = () =>
    Arr.keyed(
      Schema.Struct({ tenant: Schema.Int, product: Schema.Int }),
      Key.by(row => [row.tenant, row.product]),
    )
  const target = byProduct()
  const source = Keyed.partial(byProduct(), [{ tenant: 2, product: 1 }])
  const reference = Option.getOrThrow(writePlanOf(target.ast, [])).writeHolds
  expect(reference.hold(source, NothingStood)).toMatchObject({ reason: 'unsupported' })
  const unsupported = expect.objectContaining({
    reason: 'unsupported',
    detail: expect.stringContaining('Key.by'),
  })
  expect(() => holdKeyed(source, { _tag: 'Keyed', field: selected })).toThrow(unsupported)
  expect(() => holdKeyed([{ tenant: 2, product: 1, price: 4 }], plan, source)).toThrow(unsupported)
})

it('the field-only page rejects a nested structured declaration', () => {
  const outer = {
    _tag: 'Keyed',
    field: 'id',
    row: { _tag: 'Fields', fields: [['items', plan]] },
  } as const
  const rows = [{ id: 10, items: [{ tenant: 'north', product: 1, price: 4 }] }]
  // @ts-expect-error Every keyed leaf of a field-only plan must name a scalar field.
  expect(() => holdFieldKeyed(rows, outer)).toThrow(
    expect.objectContaining({ reason: 'ill-typed' }),
  )
  const result = holdKeyed(rows, outer)
  if (!isTable(result)) throw Error('expected an indexed outer list')
  expect(isTable(Object.getOwnPropertyDescriptor(result.toArray()[0], 'items')?.value)).toBe(true)
})
