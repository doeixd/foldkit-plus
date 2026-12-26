import { HashSet, Option } from 'effect'
import { expect, it } from 'vitest'
import { relationRef } from '../src/foldMade.js'
import { toLogicalValue } from '../src/logicalDomain.js'
import { reads } from '../src/loweredCopy.js'
import { readLogical } from '../src/loweredLogical.js'
import { isRefusal } from '../src/loweredRefusal.js'
import { keyed } from '../src/loweredRows.js'
import { isTable, tableRows, TableId } from '../src/loweredTable.js'

const readers = [
  readLogical,
  (value: unknown) => toLogicalValue(value, 'path', { allowNonFinite: true }),
]
it('a terminal opens genuine Options and orders logical set members', () => {
  const slot = relationRef('related').slot
  const held = {
    items: new Set([Option.some(2), Option.some(1), Option.some(2)]),
    other: HashSet.make(2, 1),
    plain: { _tag: 'Some', value: undefined },
    [slot]: [Option.none()],
    raw: [-0, NaN, '\ud800'],
  }
  for (const read of readers)
    expect(read(held)).toStrictEqual({
      items: [1, 2],
      other: [1, 2],
      plain: { _tag: 'Some', value: null },
      [slot]: [null],
      raw: [0, NaN, '\ufffd'],
    })
})
it('a printed table retains its index across a logical row conversion', () => {
  const unchanged = keyed('id', [{ id: 1, item: 2 }])
  const changed = keyed('id', [{ id: 1, item: Option.some(2) }])
  for (const read of readers) {
    expect(read(unchanged)).toBe(unchanged)
    const list = read(changed)
    expect(isTable(list)).toBe(true)
    expect(tableRows(list)).toStrictEqual([{ id: 1, item: 2 }])
  }
})
it('the logical visitor reuses the descriptor already read at a path', () => {
  let count = 0
  const owner = new Proxy(
    { x: 3 },
    {
      getOwnPropertyDescriptor(target, key) {
        if (key === 'x' && ++count > 1) throw new Error('repeated descriptor')
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    },
  )
  const operation = reads(owner)
  expect(operation.at(operation.root, 'x')).toBe(3)
  expect(readLogical(owner, operation)).toBe(owner)
  expect(count).toBe(1)
})
it('a page throws the same named refusal without invoking an accessor', () => {
  let calls = 0
  const accessor = {
    get x() {
      calls++
      return 1
    },
  }
  for (const held of [
    accessor,
    { [TableId]: true },
    [1, , 3],
    { [Symbol('related')]: 1 },
    { '\ud800': 1, '\ufffd': 2 },
  ]) {
    const expected = toLogicalValue(held, 'path')
    expect(expected).toMatchObject({ reason: 'unsupported', at: 'path' })
    let refusal: unknown
    try {
      readLogical(held)
    } catch (error) {
      refusal = error
    }
    if (!isRefusal(refusal)) throw new Error('missing lowered refusal')
    const { reason, at, detail } = refusal
    expect(expected).toMatchObject({ reason, at, detail })
  }
  expect(calls).toBe(0)
})
