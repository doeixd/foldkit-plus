import { HashSet, Option } from 'effect'
import { expect, it } from 'vitest'
import { Path } from '@doeixd/metakit'
import { evalNode } from '@doeixd/metakit/build'
import { toLogicalValue } from '../src/logicalDomain.js'
import { reading } from '../src/copyWalk.js'
import { readSegments } from '../src/pathRead.js'
import { TableId, LIST_NOT_MADE_HERE } from '../src/loweredTable.js'

const path = Path.nodeOf(Path.of<{ item: unknown }>().item)
const read = (item: unknown) => evalNode(path, { item })

const once = <T extends object>(target: T) => {
  let keys = 0
  const seen = new Set<PropertyKey>()
  const value = new Proxy(target, {
    ownKeys(owner) {
      if (++keys > 1) throw Error('keys twice')
      return Reflect.ownKeys(owner)
    },
    getOwnPropertyDescriptor(owner, key) {
      if (seen.has(key)) throw Error('descriptor twice')
      seen.add(key)
      return Reflect.getOwnPropertyDescriptor(owner, key)
    },
  })
  return { value, seen, keys: () => keys }
}

it('uses one snapshot for aliased results without an enclosing path read', () => {
  const child = once({ value: '\ud800' })
  const pair = once([child.value, child.value])
  expect(toLogicalValue(pair.value, 'result')).toStrictEqual([
    { value: '\ufffd' },
    { value: '\ufffd' },
  ])
  expect([child.keys(), pair.keys()]).toStrictEqual([1, 1])
})

it('converts the descriptor snapshot already checked, once per operation', () => {
  let n = 0
  const item = new Proxy(
    { v: 0 },
    {
      getOwnPropertyDescriptor(owner, key) {
        const part = Reflect.getOwnPropertyDescriptor(owner, key)
        if (part && key === 'v') return { ...part, value: ++n === 1 ? undefined : '\ud800' }
        return part
      },
    },
  )
  expect(read(item)).toStrictEqual({ v: null })
  expect(n).toBe(1)
  expect(read(item)).toStrictEqual({ v: '\ufffd' })
  expect(n).toBe(2)
})

it('walks nested aliases through arrays and real Options without opening a plain Some', () => {
  const child = once({ v: '\ud800' })
  const some = once(Option.some(child.value))
  const list = once([some.value, { _tag: 'Some', value: child.value }])
  const expected = { v: '\ufffd' }
  expect(read(list.value)).toStrictEqual([expected, { _tag: 'Some', value: expected }])
  expect([child.keys(), list.keys()]).toEqual([1, 1])
  expect(some.seen.has('value')).toBe(true)
})

it('never invokes an array get trap to discover length or an element', () => {
  const item = new Proxy(['\ud800'], {
    get() {
      throw Error('get')
    },
  })
  expect(read(item)).toStrictEqual(['\ufffd'])
})

it('shares a checked unmodified record by identity', () => {
  const record = once({ v: 1 })
  expect(read(record.value)).toBe(record.value)
  expect(record.keys()).toBe(1)
})

it('retains the descriptor of a HashSet mark while screening its own properties', () => {
  const set = once(HashSet.make(3, 1))
  expect(read(set.value)).toStrictEqual([1, 3])
  expect(set.seen.has('~effect/HashSet')).toBe(true)
})

it('checks an impostor list on the same view that screened its own properties', () => {
  const fake = once(Object.assign(new Date(0), { [TableId]: true }))
  expect(read(fake.value)).toMatchObject({
    reason: 'unsupported',
    at: 'path',
    detail: LIST_NOT_MADE_HERE,
  })
  expect(fake.seen.has(TableId)).toBe(true)
})

it('a throw during the first traversal stays refused for the entire operation', () => {
  const operation = reading()
  let attempts = 0
  const item = new Proxy(
    { v: 4 },
    {
      getOwnPropertyDescriptor(owner, key) {
        if (key === 'v' && ++attempts === 1) throw Error('first')
        return Reflect.getOwnPropertyDescriptor(owner, key)
      },
    },
  )
  const attempt = () => readSegments({ item }, path.segments, operation)
  expect(attempt()).toMatchObject({ reason: 'unsupported', at: 'path' })
  expect(attempt()).toMatchObject({ reason: 'unsupported', at: 'path' })
  expect(attempts).toBe(1)
})

it('never invokes an own accessor', () => {
  let calls = 0
  const item = {
    get v() {
      calls++
      return 4
    },
  }
  expect(read(item)).toMatchObject({ reason: 'unsupported', at: 'path' })
  expect(calls).toBe(0)
})
