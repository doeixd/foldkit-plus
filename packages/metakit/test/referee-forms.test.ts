import { Option } from 'effect'
import { expect, it } from 'vitest'
import { sameAnswer, sameLawAnswer } from '@doeixd/metakit/build'
import { TableId } from '../src/loweredTable.js'
import { canonicalSetFrom } from '../src/nodeText.js'
import { sameStored } from '../src/storedSame.js'

const forms = [
  { name: 'set', held: () => new Set([1]), plain: () => [1] },
  { name: 'some', held: () => Option.some(1), plain: () => ({ _tag: 'Some', value: 1 }) },
  { name: 'none', held: () => Option.none(), plain: () => ({ _tag: 'None' }) },
]

const agree = (a: unknown, b: unknown, expected: boolean) => {
  for (const compare of [sameAnswer, sameLawAnswer]) {
    expect(compare(a, b)).toBe(expected)
    expect(compare(b, a)).toBe(expected)
  }
}

it.each(forms)('a set retains the form of a $name even when the values tie', ({ held, plain }) => {
  const one = new Set([held()])
  const other = new Set([plain()])
  agree(one, other, false)
  const both = new Set([held(), plain()])
  agree(both, new Set([plain(), held()]), true)
  agree(both, one, false)
  agree(both, other, false)
  agree(new Set([held(), held()]), one, true)
})

it.each(forms)(
  'the $name form belongs to the corresponding member after sorting',
  ({ held, plain }) => {
    const pair = (a: unknown, b: unknown) => [
      { id: 1, value: a },
      { id: 2, value: b },
    ]
    const original = new Set(pair(held(), plain()))
    agree(original, new Set(pair(held(), plain()).reverse()), true)
    agree(original, new Set(pair(plain(), held()).reverse()), false)
  },
)

it('each occurrence of an aliased set keeps its form after canonicalization', () => {
  const inner = new Set([undefined, null, 1])
  const repeated = new Set([[inner, inner]])
  const single = () => new Set([1, null])
  agree(repeated, new Set([[single(), single()]]), true)
  agree(repeated, new Set([[single(), [null, 1]]]), false)
  agree(repeated, new Set([[single(), new Set([2, null])]]), false)
})

it('only stored equality compares related data and the referee never opens a symbol getter', () => {
  const rows = Symbol()
  const stored = (id: number) => ({ id: 1, [rows]: [{ id }] })
  expect(sameStored(stored(2), stored(2))).toBe(true)
  expect(sameStored(stored(2), stored(3))).toBe(false)
  agree(stored(2), stored(3), true)
  let calls = 0
  const get = () => {
    calls++
    return [{ id: 2 }]
  }
  const row = () => Object.defineProperty({ id: 1 }, rows, { enumerable: true, get })
  const first = row()
  agree(first, first, true)
  agree(first, stored(2), true)
  agree(new Set([first, row()]), new Set([row()]), true)
  expect(calls).toBe(0)
})

it('an array proxy cannot substitute an empty length for its own positions', () => {
  const list = new Proxy([1], { get: () => 0 })
  agree(list, [1], true)
  agree(list, [], false)
})

it('refuses unsupported values even on identity and mixed scalar comparisons', () => {
  const cycle: unknown[] = []
  cycle.push(cycle)
  const accessor = Object.defineProperty(Option.some(1), 'value', {
    get() {
      throw new Error('an accessor ran')
    },
  })
  const patterns = new Set([/a/])
  for (const value of [
    new Map(),
    Object.create(Set.prototype),
    { [TableId]: true },
    patterns,
    cycle,
    accessor,
    { set: canonicalSetFrom(patterns) },
  ]) {
    for (const compare of [sameAnswer, sameLawAnswer]) {
      for (const other of [value, 0]) {
        expect(() => compare(value, other)).toThrow(
          expect.objectContaining({ at: 'sameAnswer', reason: 'unsupported' }),
        )
      }
    }
  }
})

it('a rejected Option payload is inspected once', () => {
  let reads = 0
  const value = new Proxy(Object.defineProperty(Option.some(1), 'value', { get: () => 1 }), {
    getOwnPropertyDescriptor(target, key) {
      if (key === 'value') reads++
      return Reflect.getOwnPropertyDescriptor(target, key)
    },
  })
  expect(() => sameAnswer(value, value)).toThrow(expect.objectContaining({ reason: 'unsupported' }))
  expect(reads).toBe(1)
})
