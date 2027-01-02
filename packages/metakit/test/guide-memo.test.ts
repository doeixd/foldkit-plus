import { Schema as S } from 'effect'
import { it, expect } from 'vitest'
import { Node } from '../src/index.js'
import { receiverOf } from '../src/receiver.js'
import { fieldOnce, reading } from '../src/copyWalk.js'
import { aliases, copying, isStop } from '../src/stateCopy.js'
import { copyUnder } from '../src/stateCopyForms.js'

class Row extends S.Class<Row>('SharedRow')({ id: S.Int }) {}

it('preserves earlier and later aliases when the receiver meets the lists in reverse order', () => {
  const schema = S.Struct({
    forward: S.Array(S.Array(S.Int)),
    reverse: S.Array(S.Array(S.Number)),
  })
  const forward = [[1], [2], [3], [4]]
  const received = receiverOf(schema.ast)({ forward, reverse: forward.slice().reverse() })
  if (!S.is(schema)(received)) throw Error('expected two lists')
  expect(received.forward).toStrictEqual(forward)
  for (const [i, list] of received.forward.entries()) {
    expect(list).not.toBe(forward[i])
    expect(list).toBe(received.reverse.at(-1 - i))
  }
})

it('does not read a caller-provided list of additional guides', () => {
  const schema = S.Struct({ a: S.Unknown, b: S.Struct({ id: S.Int }) })
  const item = { id: 1 }
  const state = copying()
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, 'more')
  let calls = 0
  Object.defineProperty(Object.prototype, 'more', {
    configurable: true,
    get() {
      calls++
      return []
    },
  })
  let result: unknown
  try {
    result = copyUnder(schema.ast, { a: item, b: item }, undefined, state, aliases(state))
  } finally {
    if (previous) Object.defineProperty(Object.prototype, 'more', previous)
    else Reflect.deleteProperty(Object.prototype, 'more')
  }
  expect(calls).toBe(0)
  expect(result).toStrictEqual({ a: item, b: item })
})

it('requires a class declaration at every alias, through nested containers in either order', () => {
  const row = new Row({ id: 1 })
  const direct = receiverOf(S.Struct({ row: Row }).ast)
  const nested = receiverOf(S.Struct({ row: S.Array(S.Struct({ x: Row })) }).ast)
  const list = [{ x: row }]
  for (const [read, source] of [
    [direct, row],
    [nested, list],
  ] as const) {
    for (const value of [
      { row: source, extra: source },
      { extra: source, row: source },
    ]) {
      const received = read(value)
      expect(Node.isRefusal(received)).toBe(true)
      expect(received).toMatchObject({
        reason: 'unsupported',
        at: 'receiver',
        detail: expect.stringContaining('no copy rebuilds'),
      })
    }
  }
})

it.each(['receiver', 'copy'] as const)(
  '%s shares one snapshot across guides without rereading the caller',
  mode => {
    let descriptors = 0,
      keys = 0,
      prototypes = 0
    const count = {
      getPrototypeOf(target: object) {
        prototypes++
        return Reflect.getPrototypeOf(target)
      },
      ownKeys(target: object) {
        keys++
        return Reflect.ownKeys(target)
      },
      getOwnPropertyDescriptor(target: object, key: PropertyKey) {
        descriptors++
        return Reflect.getOwnPropertyDescriptor(target, key)
      },
    }
    const row = new Proxy(new Row({ id: 1 }), count)
    const outer = new Proxy({ row }, count)
    const pair = S.Struct({
      a: S.Struct({ row: Row }),
      b: S.Struct({ row: Row, optional: S.optionalKey(S.Int) }),
    })
    const source = { a: outer, b: outer }
    const copy = () => {
      // The receiver's descriptor cache can mask a second visit to the caller.
      if (mode === 'copy') {
        const state = copying()
        return copyUnder(pair.ast, source, undefined, state, aliases(state))
      }
      const prior = reading()
      fieldOnce(row, 'id', prior)
      fieldOnce(outer, 'row', prior)
      return receiverOf(pair.ast)(source, prior)
    }
    const value = copy()
    expect([keys, descriptors, prototypes]).toEqual([2, 2, 2])
    if (!S.is(pair)(value)) throw Error('expected a copied pair')
    expect(value.a).toBe(value.b)
    expect(value.a).not.toBe(outer)
    expect(value.a.row).toBe(value.b.row)
    expect(value.a.row).not.toBe(row)
    expect(value.b.row.id).toBe(1)
  },
)

it('checks a shared descendant reached under separate parent guides', () => {
  const row = new Row({ id: 3 })
  const box = { row }
  const schema = S.Struct({
    one: S.Struct({ box: S.Struct({ row: Row }) }),
    two: S.Struct({ box: S.Unknown }),
  })
  const receive = receiverOf(schema.ast)
  expect(Node.isRefusal(receive({ one: { box }, two: { box } }))).toBe(true)
  expect(Node.isRefusal(receive({ two: { box }, one: { box } }))).toBe(true)
})

it('walks each guide over one detached built-in, and never preserves a live source reference', () => {
  const bag = new Set([1])
  const schema = S.Struct({ a: S.Unknown, b: S.Unknown })
  const out = receiverOf(schema.ast)({ a: bag, b: bag })
  if (!S.is(schema)(out)) throw Error('expected a record')
  expect(out.a).toBe(out.b)
  expect(out.a).not.toBe(bag)
  bag.add(2)
  expect(out.a).toEqual(new Set([1]))
})
it('checks an inherited field declared only by the second guide without reading its getter', () => {
  const obj = {}
  const key = Symbol('inherited')
  let calls = 0
  const child = S.Struct({ [key]: S.Unknown })
  const receive = receiverOf(S.Struct({ strict: child, other: S.Unknown }).ast)
  const nested = S.Struct({ loose: S.Struct({ child: S.Unknown }), strict: S.Struct({ child }) })
  Object.defineProperty(Object.prototype, key, {
    get() {
      calls++
      return 2
    },
    configurable: true,
  })
  try {
    for (const start of [
      { other: obj, strict: obj },
      { strict: obj, other: obj },
    ]) {
      expect(Node.isRefusal(receive(start))).toBe(true)
    }
    // Revisiting a box under a new guide reaches its frozen child by snapshot.
    // Exercise each inline slot and the map beyond them.
    const box = { child: obj }
    for (const earlier of [{}, { a: {} }, { a: {}, b: {} }]) {
      const state = copying()
      const row = { ...earlier, loose: box, strict: box }
      const result = copyUnder(nested.ast, row, undefined, state, aliases(state))
      expect(isStop(result)).toBe(true)
      expect(result).toMatchObject({ at: [{ name: 'strict' }, { name: 'child' }, { name: key }] })
    }
    expect(calls).toBe(0)
  } finally {
    Reflect.deleteProperty(Object.prototype, key)
  }
})
