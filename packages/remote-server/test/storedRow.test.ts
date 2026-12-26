/** A row as stored: what it holds, what it does not, and that no answer carries it. */
import { inspect } from 'node:util'
import { describe, expect, it } from 'vitest'
import { StoredRow } from '../src/index.js'

describe('StoredRow', () => {
  const asked = ['title', 'owner', 'team', 'toString']

  it('holds each member it was read for that was given, and does not know the rest', () => {
    const values = { id: 'd', title: 'x', owner: null, team: undefined, spare: 1 }
    const row = StoredRow.read(values, asked)
    expect([row.get('title'), row.get('owner')]).toEqual(['x', null])
    const names = [...asked, 'spare', 'id', 'constructor']
    expect(names.filter(key => row.has(key))).toEqual(['title', 'owner'])
  })

  it('of a store that leaves nulls out, holds null for what the row lacks', () => {
    const row = StoredRow.whole({ id: 'd', title: 'x', owner: undefined, spare: 1 }, asked)
    expect(asked.map(key => row.get(key))).toEqual(['x', null, null, null])
    expect(['spare', 'id'].filter(key => row.has(key))).toEqual([])
  })

  it('given whole, holds what was given and says nothing of the rest', () => {
    const row = StoredRow.of({ owner: null, team: undefined })
    expect(asked.filter(key => row.has(key))).toEqual(['owner'])
  })

  it('does not know a member a write sets to undefined, nor keep what it held', () => {
    const row = StoredRow.of({ title: 'x', owner: 'User:a' }).with({ owner: undefined })
    expect([row.has('title'), row.has('owner'), row.get('owner')]).toEqual([true, false, undefined])
  })

  it('is changed by a write into another row, and one change undone by a third', () => {
    const before = StoredRow.of({ title: 'x', owner: 'User:a' })
    const after = before.with({ title: 'y', owner: null, stock: 1 })
    const held = (row: StoredRow) => ['title', 'owner', 'stock'].map(key => row.get(key))
    expect(held(before)).toEqual(['x', 'User:a', undefined])
    expect(held(after)).toEqual(['y', null, 1])
    expect(held(after.withFrom(before, 'owner'))).toEqual(['y', 'User:a', 1])
    // Not read before, it is not known after the undoing either.
    expect(after.withFrom(before, 'stock').has('stock')).toBe(false)
  })

  it('is worked into the row a write computes, which hands out no value either', () => {
    const row = StoredRow.read({ stock: 2, owner: null }, ['stock', 'owner'], ['owner'])
    const left = row.worked(({ stock }) => ({ stock: Number(stock) + 1 }))
    expect([left.get('stock'), left.get('owner'), left.unsure('owner')]).toEqual([3, null, true])
    expect(row.get('stock')).toBe(2)
  })

  it('says which links its reader cannot be told of', () => {
    const row = StoredRow.read({ owner: 'User:a', team: null }, ['owner', 'team'], ['owner'])
    expect([row.unsure('owner'), row.unsure('team')]).toEqual([true, false])
  })

  it('is sent, copied and printed as nothing', () => {
    const row = StoredRow.of({ secret: 'kept' })
    expect(JSON.stringify({ row })).toBe('{"row":{}}')
    expect({ ...row }).toEqual({})
    expect(inspect(row, { showHidden: true, depth: 5 })).not.toContain('kept')
  })
})
