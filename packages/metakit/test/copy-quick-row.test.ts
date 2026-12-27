/**
 * What the copy of a small row gives. A scalar is stored without a visit and a plain name without a
 * define; none of the answers below may move for that.
 */
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { copying } from '../src/copyWalk.js'
import { copyUnder } from '../src/stateCopyForms.js'
import { isStop } from '../src/stateCopyStop.js'

const Row = Schema.Struct({
  id: Schema.Int,
  name: Schema.String,
  q: Schema.UndefinedOr(Schema.Int),
  tags: Schema.Array(Schema.String),
})
const copy = (value: unknown): any => copyUnder(Row.ast, value, undefined, copying())
const row = () => ({ id: 1, name: 'a', q: undefined, tags: ['x'] })

describe('the copy of a flat row', () => {
  it('keeps each scalar as it is: -0, a lone surrogate, an undefined field, a symbol key', () => {
    const mark = Symbol('mark')
    const out = copy({ ...row(), id: -0, name: '\ud800', [mark]: 2 })
    expect(Object.is(out.id, -0)).toBe(true)
    expect(out.name).toBe('\ud800')
    expect(Object.hasOwn(out, 'q') && out.q === undefined).toBe(true)
    expect(out[mark]).toBe(2)
    expect(Reflect.ownKeys(out)).toEqual(['id', 'name', 'q', 'tags', mark])
    expect(Object.isFrozen(out) && Object.isFrozen(out.tags)).toBe(true)
  })
  it('refuses an accessor and a hidden property, and runs nothing', () => {
    let reads = 0
    const got = copy({
      id: 1,
      q: undefined,
      tags: [],
      get name() {
        reads++
        return 'a'
      },
    })
    expect(isStop(got)).toBe(true)
    expect(reads).toBe(0)
    expect(isStop(copy(Object.defineProperty(row(), 'hidden', { value: 1 })))).toBe(true)
  })
  it('asks a proxy for its keys once and for each property once, and never gets', () => {
    const asked: Array<string> = []
    const out = copy(
      new Proxy(row(), {
        ownKeys: target => (asked.push('keys'), Reflect.ownKeys(target)),
        getOwnPropertyDescriptor: (target, key) => (
          asked.push(String(key)),
          Reflect.getOwnPropertyDescriptor(target, key)
        ),
        get: (target, key) => (asked.push('get'), Reflect.get(target, key)),
      }),
    )
    expect(out).toEqual(row())
    expect(asked).toEqual(['keys', 'id', 'name', 'q', 'tags'])
  })
  it('runs no setter a caller put on the prototype, and keeps __proto__ a field', () => {
    let ran = 0
    Object.defineProperty(Object.prototype, 'name', { configurable: true, set: () => void ran++ })
    try {
      const out = copy(row())
      expect(Object.getOwnPropertyDescriptor(out, 'name')?.value).toBe('a')
    } finally {
      delete (Object.prototype as { name?: unknown }).name
    }
    expect(ran).toBe(0)
    const own = copy(JSON.parse('{"id":1,"name":"a","tags":[],"__proto__":3}'))
    expect(Object.getPrototypeOf(own)).toBe(Object.prototype)
    expect(Object.getOwnPropertyDescriptor(own, '__proto__')?.value).toBe(3)
  })
  it('gives a row with no prototype one with none', () => {
    const out = copy(Object.assign(Object.create(null), row()))
    expect(Object.getPrototypeOf(out)).toBe(null)
    expect(out.name).toBe('a')
  })
})
