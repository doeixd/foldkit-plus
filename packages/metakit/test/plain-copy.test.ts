/**
 * The copy of a row of plain data against the walk, over drawn values: where it makes a copy it
 * makes the walk's (the same prototypes, keys in the same order, frozen and recorded), and where it
 * does not, it says nothing and the walk answers. Values no plain copy may take are each checked.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { copying, isStop } from '../src/copyWalk.js'
import { plainCopy } from '../src/plainCopy.js'
import { copyUnder } from '../src/stateCopyForms.js'
import { made } from '../src/stateCopyMarks.js'

const Money = Schema.Class<{ readonly amount: number }>('plain-copy/Money')({ amount: Schema.Int })
const Row = Schema.Struct({
  a: Schema.Unknown,
  list: Schema.Array(Schema.Unknown),
  deep: Schema.Struct({ b: Schema.Unknown, pair: Schema.Tuple([Schema.Unknown, Schema.Unknown]) }),
  planted: Schema.optionalKey(Schema.String),
  money: Schema.optionalKey(Money),
  maybe: Schema.optionalKey(Schema.Option(Schema.Int)),
})

/** What a copy holds: each object's prototype, records, and every own property. */
const shape = (value: unknown): unknown =>
  typeof value !== 'object' || value === null
    ? [typeof value, Object.is(value, -0) ? '-0' : String(value)]
    : {
        proto:
          Object.getPrototypeOf(value) === Array.prototype
            ? 'array'
            : Object.getPrototypeOf(value) === Object.prototype
              ? 'object'
              : Object.getPrototypeOf(value) === null
                ? 'null'
                : 'other',
        frozen: Object.isFrozen(value),
        made: made.has(value),
        own: Reflect.ownKeys(value).map(key => {
          const found = Object.getOwnPropertyDescriptor(value, key)!
          return [String(key), found.enumerable, shape(found.value)]
        }),
      }

const walked = (value: object) => copyUnder(Row.ast, value, undefined, copying())

const draws = (seed: number) => {
  let state = seed
  return (below: number): number => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    return (state >>> 8) % below
  }
}

const drawValue = (draw: (below: number) => number, depth: number, odd: boolean): unknown => {
  const scalar = () => [0, -0, Number.NaN, 'x', '', true, null, undefined, 7n][draw(9)]
  const kind = odd && draw(14) === 0 ? 4 + draw(5) : depth > 3 ? 0 : draw(4)
  const below = () => drawValue(draw, depth + 1, odd)
  if (kind === 1) return Array.from({ length: draw(3) }, below)
  if (kind === 2 || kind === 3) {
    const out: Record<PropertyKey, unknown> = kind === 3 ? Object.create(null) : {}
    for (let i = draw(3); i > 0; i--) out[['q', 'r', 's', '1'][draw(4)]!] = below()
    return out
  }
  if (kind === 4) return Object.defineProperty({}, 'g', { get: () => 1, enumerable: true })
  if (kind === 5) return Object.defineProperty({}, 'h', { value: 1, enumerable: false })
  if (kind === 6) return [new Date(0), new Set([1]), () => 1, Option.some(1)][draw(4)]
  if (kind === 7) return draw(2) === 0 ? Object.assign([1], { extra: 2 }) : new Array(2)
  if (kind === 8) return { [Symbol.for('s')]: below() }
  return scalar()
}

const drawRow = (draw: (below: number) => number, odd: boolean): object => ({
  a: drawValue(draw, 0, odd),
  list: Array.from({ length: draw(4) }, () => drawValue(draw, 1, odd)),
  deep: { b: drawValue(draw, 1, odd), pair: [drawValue(draw, 2, odd), drawValue(draw, 2, odd)] },
})

describe('the copy of a row of plain data', () => {
  it('is the walk’s copy, over drawn rows', () => {
    const draw = draws(5)
    for (let i = 0; i < 300; i++) {
      const row = drawRow(draw, false)
      const plain = plainCopy(Row.ast, row)
      expect(plain).toBeDefined()
      expect(shape(plain)).toStrictEqual(shape(walked(row)))
    }
  })

  it('is the walk’s copy or none, over drawn rows that hold what is not plain', () => {
    const draw = draws(11)
    let taken = 0
    let left = 0
    for (let i = 0; i < 2000; i++) {
      const row = drawRow(draw, true)
      const plain = plainCopy(Row.ast, row)
      if (plain === undefined) left++
      else {
        taken++
        const walk = walked(row)
        expect(isStop(walk)).toBe(false)
        expect(shape(plain)).toStrictEqual(shape(walk))
      }
    }
    expect(taken).toBeGreaterThan(200)
    expect(left).toBeGreaterThan(200)
  })

  const base = () => ({ a: 1, list: [] as Array<unknown>, deep: { b: 1, pair: [1, 2] } })
  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    return proxy
  }
  const cycle = () => {
    const out: Record<string, unknown> = {}
    out['self'] = out
    return out
  }
  const nested = (depth: number): unknown => (depth === 0 ? 1 : [nested(depth - 1)])

  it.each<[string, () => object]>([
    ['an accessor', () => Object.defineProperty(base(), 'a', { get: () => 1, enumerable: true })],
    ['a property not enumerable', () => Object.defineProperty(base(), 'a', { enumerable: false })],
    ['a hole', () => ({ ...base(), list: new Array(1) })],
    ['a list with a key of its own', () => ({ ...base(), list: Object.assign([1], { k: 1 }) })],
    ['a list of a class of its own', () => ({ ...base(), list: new (class extends Array {})() })],
    ['an instance', () => ({ ...base(), a: new (class Own {})() })],
    ['a class its place declares', () => ({ ...base(), money: new Money({ amount: 1 }) })],
    ['a record where a class is declared', () => ({ ...base(), money: { amount: 1 } })],
    ['an Option', () => ({ ...base(), maybe: Option.some(1) })],
    ['a function', () => ({ ...base(), a: () => 1 })],
    ['a revoked proxy', () => ({ ...base(), a: revoked() })],
    ['a value that holds itself', () => ({ ...base(), a: cycle() })],
    ['a value deeper than it reads', () => ({ ...base(), a: nested(40) })],
  ])('says nothing of %s', (_, row) => {
    expect(plainCopy(Row.ast, row())).toBeUndefined()
  })

  it('says nothing of a row that holds a declared field only by inheritance', () => {
    Object.defineProperty(Object.prototype, 'planted', { configurable: true, value: 'x' })
    try {
      expect(plainCopy(Row.ast, base())).toBeUndefined()
      expect(isStop(walked(base()))).toBe(true)
    } finally {
      Reflect.deleteProperty(Object.prototype, 'planted')
    }
  })
})
