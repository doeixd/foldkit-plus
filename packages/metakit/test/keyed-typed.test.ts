import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Kept from '@doeixd/metakit/kept'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import { keyedStructured } from '@doeixd/metakit/lowered/observed'
import type { KeyedTable } from '../src/keyedTable.js'
import { readerOf, isHeldList } from '../src/loweredTable.js'
import { CartMachine } from './support/messagesCart.js'

const Item = Schema.Struct({ sku: Schema.String, qty: Schema.Int })
type ItemType = typeof Item.Type
const Items = Arr.keyed(Item, each => each.sku)

const NumericRow = Schema.Struct({ code: Schema.Number, label: Schema.String })
const NumericRows = Arr.keyed(NumericRow, each => each.code)

const BoolRow = Schema.Struct({ flag: Schema.Boolean, label: Schema.String })
const BoolRows = Arr.keyed(BoolRow, each => each.flag)

const NullableRow = Schema.Struct({ id: Schema.NullOr(Schema.String), label: Schema.String })
const NullableRows = Arr.keyed(NullableRow, each => each.id)

const OptionRow = Schema.Struct({ tag: Schema.Option(Schema.String), label: Schema.String })
const OptionRows = Arr.keyed(OptionRow, each => each.tag)

const OptionalKeyRow = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  label: Schema.String,
})
const OptionalKeyRows = Arr.keyed(OptionalKeyRow, each => each.id)

const assertAgreesWithArray = (
  list: Keyed.Keyed<ItemType, 'sku'>,
  absent: ReadonlyArray<string>,
) => {
  const rows = Keyed.toArray(list)
  expect(Keyed.keys(list)).toEqual(rows.map(row => row.sku))
  for (const [index, row] of rows.entries()) {
    expect(Keyed.has(list, row.sku)).toBe(true)
    expect(Keyed.get(list, row.sku)).toEqual(Option.some(row))
    expect(Option.getOrUndefined(Keyed.get(list, row.sku))).toBe(row)
    expect(Keyed.indexOf(list, row.sku)).toEqual(Option.some(index))
    expect(Lowered.rowOf(list, row.sku)).toBe(row)
  }
  for (const missing of absent) {
    expect(Keyed.has(list, missing)).toBe(false)
    expect(Keyed.get(list, missing)).toEqual(Option.none())
    expect(Keyed.indexOf(list, missing)).toEqual(Option.none())
    expect(Lowered.rowOf(list, missing)).toBeNull()
  }
}

describe('Keyed typed readers (get, has, indexOf, keys)', () => {
  it('reads an empty list as having no rows or keys', () => {
    const empty = Keyed.empty(Items)
    assertAgreesWithArray(empty, ['', 'a'])
  })

  it('agrees with Keyed.toArray across initial rows and persistent edits', () => {
    const a: ItemType = { sku: 'a', qty: 1 }
    const b: ItemType = { sku: 'b', qty: 2 }
    const c: ItemType = { sku: 'c', qty: 3 }
    const initial = Keyed.make(Items, [a, b, c])
    assertAgreesWithArray(initial, ['d', ''])

    const moved = initial.move('c', 0)
    assertAgreesWithArray(moved, ['d'])
    expect(Keyed.keys(moved)).toEqual(['c', 'a', 'b'])

    const removed = moved.remove('a')
    assertAgreesWithArray(removed, ['a', 'd'])
    expect(Keyed.keys(removed)).toEqual(['c', 'b'])

    const b2: ItemType = { sku: 'b', qty: 9 }
    const replaced = removed.replace('b', b2)
    if (!Keyed.isKeyed(replaced)) throw new Error('expected Keyed')
    assertAgreesWithArray(replaced, ['a', 'd'])

    const rekeyedRow: ItemType = { sku: 'z', qty: 4 }
    const rekeyed = replaced.replace('b', rekeyedRow)
    if (!Keyed.isKeyed(rekeyed)) throw new Error('expected Keyed')
    assertAgreesWithArray(rekeyed, ['a', 'b', 'd'])
    expect(Keyed.keys(rekeyed)).toEqual(['c', 'z'])

    // Earlier persistent versions remain unchanged.
    assertAgreesWithArray(initial, ['z'])
  })

  it('normalizes Option, null, -0, and lone-surrogate keys and treats refused keys as absent', () => {
    const untagged = { tag: Option.none<string>(), label: 'none' }
    const tagged = { tag: Option.some('x'), label: 'some' }
    const optList = Keyed.make(OptionRows, [untagged, tagged])
    expect(Keyed.keys(optList)).toEqual([Option.none(), Option.some('x')])
    expect(Keyed.has(optList, Option.none())).toBe(true)
    expect(Option.getOrUndefined(Keyed.get(optList, Option.none()))).toBe(untagged)
    expect(Keyed.indexOf(optList, Option.none())).toEqual(Option.some(0))
    expect(Keyed.has(optList, Option.some('x'))).toBe(true)
    expect(Option.getOrUndefined(Keyed.get(optList, Option.some('x')))).toBe(tagged)
    expect(Keyed.indexOf(optList, Option.some('x'))).toEqual(Option.some(1))
    expect(Keyed.has(optList, Option.some('y'))).toBe(false)
    expect(Keyed.get(optList, Option.some('y'))).toEqual(Option.none())

    const nullRow = { id: null, label: 'null' }
    const strRow = { id: 'a', label: 'a' }
    const nullableList = Keyed.make(NullableRows, [nullRow, strRow])
    expect(Keyed.keys(nullableList)).toEqual([null, 'a'])
    expect(Option.getOrUndefined(Keyed.get(nullableList, null))).toBe(nullRow)
    expect(Keyed.has(nullableList, null)).toBe(true)
    expect(Keyed.indexOf(nullableList, null)).toEqual(Option.some(0))
    expect(Option.getOrUndefined(Keyed.get(nullableList, 'a'))).toBe(strRow)
    expect(Keyed.has(nullableList, 'missing')).toBe(false)

    const zeroRow = { code: 0, label: 'zero' }
    const numList = Keyed.make(NumericRows, [zeroRow, { code: 2, label: 'two' }])
    expect(Keyed.has(numList, -0)).toBe(true)
    expect(Option.getOrUndefined(Keyed.get(numList, -0))).toBe(zeroRow)
    expect(Keyed.indexOf(numList, -0)).toEqual(Option.some(0))
    expect(Keyed.has(numList, Number.NaN)).toBe(false)
    expect(Keyed.get(numList, Number.NaN)).toEqual(Option.none())
    expect(Keyed.indexOf(numList, Number.NaN)).toEqual(Option.none())

    const surrogateRow: ItemType = { sku: '\uD800', qty: 1 }
    const textList = Keyed.make(Items, [surrogateRow])
    expect(Keyed.has(textList, '\uD800')).toBe(true)
    expect(Option.getOrUndefined(Keyed.get(textList, '\uD800'))).toBe(surrogateRow)
    expect(Keyed.has(textList, '\uFFFD')).toBe(true)
    expect(Option.getOrUndefined(Keyed.get(textList, '\uFFFD'))).toBe(surrogateRow)
    expect(Keyed.has(textList, 'a\u0000b')).toBe(false)
    expect(Keyed.get(textList, 'a\u0000b')).toEqual(Option.none())

    const boolList = Keyed.make(BoolRows, [{ flag: true, label: 'yes' }])
    expect(Keyed.keys(boolList)).toEqual([true])
    expect(Keyed.has(boolList, true)).toBe(true)
    expect(Keyed.has(boolList, false)).toBe(false)
    expect(Keyed.get(boolList, false)).toEqual(Option.none())

    const omittedRow = { label: 'omitted' }
    const presentRow = { id: 'p', label: 'present' }
    const optKeyList = Keyed.make(OptionalKeyRows, [omittedRow, presentRow])
    expect(Keyed.keys(optKeyList)).toEqual([undefined, 'p'])
    expect(Keyed.has(optKeyList, undefined)).toBe(true)
    expect(Option.getOrUndefined(Keyed.get(optKeyList, undefined))).toBe(omittedRow)
    expect(Keyed.indexOf(optKeyList, undefined)).toEqual(Option.some(0))
    expect(Option.getOrUndefined(Keyed.get(optKeyList, 'p'))).toBe(presentRow)
    expect(Keyed.has(optKeyList, 'missing')).toBe(false)
  })

  it('does not read other rows on Keyed.get, Keyed.has, Keyed.indexOf or Lowered.rowOf', () => {
    const touched = new Set<number>()
    const rows = Array.from({ length: 100 }, (_, i) => {
      const row = {}
      for (const [field, value] of Object.entries({ sku: `k${i}`, qty: i })) {
        Object.defineProperty(row, field, {
          enumerable: true,
          get: () => {
            touched.add(i)
            return value
          },
        })
      }
      return row as ItemType
    })
    const list = Keyed.make(Items, rows)
    touched.clear()

    expect(Keyed.has(list, 'k50')).toBe(true)
    expect(Option.isSome(Keyed.get(list, 'k50'))).toBe(true)
    expect(Keyed.indexOf(list, 'k50')).toEqual(Option.some(50))
    expect(Lowered.rowOf(list, 'k50')).toBe(rows[50])
    expect(Keyed.has(list, 'missing')).toBe(false)
    expect(Option.isNone(Keyed.get(list, 'missing'))).toBe(true)
    expect(Lowered.rowOf(list, 'missing')).toBeNull()
    expect([...touched]).toEqual([])
  })
})

it('moves by the selected field even when another field is named like its selector', () => {
  const printed = '{"field":"x"}'
  const Row = Schema.Struct({ x: Schema.String, [printed]: Schema.String })
  const Rows = Arr.keyed(Row, row => row[printed])
  const first = { x: 'a', [printed]: 'b' }
  const second = { x: 'b', [printed]: 'a' }
  const list = Keyed.make(Rows, [first, second])
  const moved = Arr.moveOp.evaluate([list, { field: 'x' }, 'a', 1])
  if (!Keyed.isKeyed(moved)) throw new Error('expected a keyed list')
  expect(moved.toArray()).toEqual([second, first])
  expect(Arr.moveOp.evaluate([list, printed, 'a', 1])).toBe(list)
})

describe('moving by a different selector of the same shape', () => {
  const Row = Schema.Struct({ x: Schema.Int, y: Schema.Int })
  const first = { x: 1, y: 2 }
  const second = { x: 2, y: 1 }
  const rows = [first, second]
  const Tuple = Arr.keyed(
    Row,
    Key.by(row => [row.x, row.y]),
  )
  const Struct = Arr.keyed(
    Row,
    Key.by(row => ({ p: row.x, q: row.y })),
  )

  it.each([
    [Keyed.make(Tuple, rows), { tuple: ['y', 'x'] }, [2, 1]],
    [
      Keyed.make(Struct, rows),
      {
        struct: [
          ['p', 'y'],
          ['q', 'x'],
        ],
      },
      { p: 2, q: 1 },
    ],
  ] as const)('scans for the selected row in case %#', (list, selector, key) => {
    const moved = Arr.moveOp.evaluate([list, selector, key, 1])
    if (!Keyed.isKeyed(moved)) throw new Error('expected a keyed list')
    expect(moved.toArray()).toEqual([second, first])
  })

  it('refuses a selector with two incompatible readings', () => {
    const both = { field: 'x', tuple: ['x', 'y'] }
    expect(Arr.moveOp.evaluate([rows, both, 1, 1])).toMatchObject({
      at: 'arr.move',
      reason: 'ill-typed',
    })
  })
})

describe('lowered rowOf', () => {
  it('keeps the original selector when a caller changes its nested fields', () => {
    const pair: [string, string] = ['part', 'x']
    const selector = { struct: [pair] }
    const rows = [
      { x: 1, y: 2 },
      { x: 2, y: 2 },
    ]
    const table = keyedStructured(selector, rows)
    pair[1] = 'y'
    const changed = Kept.applyDelta(table, Kept.removedDelta('{"part":1}', rows[0]!))
    expect(changed.toArray()).toEqual([rows[1]])
    const rebuilt = readerOf(changed)!.rebuild(changed, rows)
    expect(rebuilt.keyField).toBe(table.keyField)
    expect(
      readerOf(rebuilt)!.held(rebuilt, row => JSON.stringify({ part: row === rows[0] ? 1 : 2 })),
    ).toBe(true)
    expect(pair[1]).toBe('y')
  })

  it('rejects accessor selectors without running them', () => {
    let reads = 0
    const selector = {
      get tuple() {
        reads++
        return ['x']
      },
    }
    expect(() => keyedStructured(selector, [{ x: 1 }])).toThrow(Lowered.Refusal)
    expect(reads).toBe(0)
  })

  it('chooses one selector before the rows are read', () => {
    const tuple = ['x']
    const rows = new Proxy([{ x: 1, y: 2 }], {
      get(target, key, receiver) {
        if (key === '0') tuple[0] = 'y'
        return Reflect.get(target, key, receiver)
      },
    })
    const table = keyedStructured({ tuple }, rows)
    expect(readerOf(table)!.held(table, () => '[1]')).toBe(true)
  })

  it.each([
    ['field', (rows: ReadonlyArray<ItemType>) => Lowered.keyed('sku', rows), 'a'],
    [
      'selector',
      (rows: ReadonlyArray<ItemType>) => keyedStructured({ tuple: ['sku'] }, rows),
      '["a"]',
    ],
  ] as const)('indexes and stores the same row by %s', (_, build, key) => {
    const first = { sku: 'a', qty: 2 }
    let reads = 0
    const rows = new Proxy([first], {
      get(target, name, receiver) {
        if (name === '0' && ++reads > 1) return { sku: 'b', qty: 3 }
        return Reflect.get(target, name, receiver)
      },
    })
    const table = build(rows)
    expect(table.toArray()).toEqual([first])
    expect(readerOf(table)!.held(table, () => key)).toBe(true)
    expect(reads).toBe(1)
  })

  it('reads present rows and returns null for absent rows on a lowered table', () => {
    const emptyRows: ReadonlyArray<{ id: string; qty: number }> = []
    const empty = Lowered.keyed('id', emptyRows)
    expect(Lowered.rowOf(empty, 'a')).toBeNull()

    const a = { id: 'a', qty: 1 }
    const b = { id: 'b', qty: 2 }
    const table = Lowered.keyed('id', [a, b])
    expect(Lowered.rowOf(table, 'a')).toBe(a)
    expect(Lowered.rowOf(table, 'b')).toBe(b)
    expect(Lowered.rowOf(table, 'c')).toBeNull()
  })

  it('reads a compiled machine state table after stepping', () => {
    const step = Compile.machine(CartMachine)
    const page = {
      lines: Lowered.keyed('id', [
        { id: 'a', qty: 1, stock: 3 },
        { id: 'b', qty: 2, stock: 2 },
      ]),
      checkout: { step: { _tag: 'Idle' as const } },
    }
    const out = step(page, { _tag: 'Add', input: { id: 'a' } })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(Lowered.rowOf(out.state.lines, 'a')).toEqual({ id: 'a', qty: 2, stock: 3 })
    expect(Lowered.rowOf(out.state.lines, 'b')).toEqual({ id: 'b', qty: 2, stock: 2 })
    expect(Lowered.rowOf(out.state.lines, 'missing')).toBeNull()
    expect(Keyed.get(Keyed.fromTable(out.state.lines), 'a')).toEqual(
      Option.some({ id: 'a', qty: 2, stock: 3 }),
    )
  })

  it('takes a table keyed by a field that has the name a selector prints', () => {
    const name = '{"tuple":["x","y"]}'
    const table = Lowered.keyed(name, [{ [name]: 'a', x: 1, y: 1 }])
    const list = Keyed.fromTable(table)
    expect(isHeldList(table)).toBe(false)
    expect(isHeldList(list)).toBe(true)
    expect(Keyed.get(list, 'a')).toEqual(Option.some({ [name]: 'a', x: 1, y: 1 }))
  })

  it('takes no table a page keyed by a selector, before a write or after one', () => {
    const Cells = Arr.keyed(
      Schema.Struct({ x: Schema.Int, y: Schema.Int }),
      Key.by(cell => [cell.x, cell.y]),
    )
    const table = keyedStructured({ tuple: ['x', 'y'] }, [
      { x: 1, y: 1 },
      { x: 2, y: 2 },
    ])
    const written: KeyedTable = readerOf(table)!.replace(table, '[2,2]', { x: 2, y: 2 })!
    const untyped: KeyedTable = table
    for (const each of [untyped, written]) {
      expect(() => Keyed.fromTable(each)).toThrow('keyed this table by a selector')
    }
    expect(Keyed.get(Keyed.make(Cells, table.toArray()), [2, 2])).toEqual(
      Option.some({ x: 2, y: 2 }),
    )
  })

  it('normalizes null, undefined, -0, and lone surrogates and returns null for refused keys', () => {
    const nullRow: { id: string | null; qty: number } = { id: null, qty: 1 }
    const nullable = Lowered.keyed('id', [nullRow, { id: 'a', qty: 2 }])
    expect(Lowered.rowOf(nullable, null)).toBe(nullRow)
    expect(Lowered.rowOf(nullable, 'missing')).toBeNull()

    const omittedRow: { id?: string; qty: number } = { qty: 1 }
    const optional = Lowered.keyed('id', [omittedRow, { id: 'a', qty: 2 }])
    expect(Lowered.rowOf(optional, undefined)).toBe(omittedRow)
    expect(Lowered.rowOf(optional, 'a')).toEqual({ id: 'a', qty: 2 })

    const zeroRow = { code: 0, label: 'zero' }
    const numeric = Lowered.keyed('code', [zeroRow])
    expect(Lowered.rowOf(numeric, -0)).toBe(zeroRow)
    expect(Lowered.rowOf(numeric, Number.NaN)).toBeNull()

    const surrogateRow = { id: '\uD800', qty: 1 }
    const text = Lowered.keyed('id', [surrogateRow])
    expect(Lowered.rowOf(text, '\uD800')).toBe(surrogateRow)
    expect(Lowered.rowOf(text, '\uFFFD')).toBe(surrogateRow)
    expect(Lowered.rowOf(text, 'a\u0000b')).toBeNull()
  })

  it('still refuses non-scalar keys at runtime', () => {
    // @ts-expect-error deliberate runtime check of a non-scalar key
    expect(() => Lowered.keyed('meta', [{ meta: { x: 1 } }])).toThrow()
  })
})
