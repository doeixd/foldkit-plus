/**
 * `sameData`, the one answer to whether two plain values are the same data.
 * JSON text is none: it writes `-0` as `0`, and `Infinity` as `null`.
 *
 * `pnpm mutate packages/metakit/test/same-data.mutations.ts`.
 */
import { describe, expect, it } from 'vitest'
import { sameData } from '../src/sameData.js'

describe('sameData', () => {
  it.each<readonly [unknown, unknown]>([
    [-0, 0],
    [{ a: -0 }, { a: 0 }],
    [Infinity, null],
    [NaN, null],
    [[undefined], [null]],
    [{ a: undefined }, {}],
    [{ a: 1 }, { b: 1 }],
    [{ a: undefined }, { b: undefined }],
    [[1], [1, 2]],
    [{ 0: 1 }, [1]],
    [Array(1), [1]],
    [Array(1), [undefined]],
    [Object.assign([1], { extra: 1 }), [1]],
    [{ [Symbol.for('a')]: 1 }, { [Symbol.for('a')]: 2 }],
    [Object.defineProperty({}, 'a', { value: 1 }), {}],
    [new Set([1]), new Set([1])],
    [new Date(0), new Date(0).toJSON()],
  ])('%o is not %o', (a, b) => {
    expect([sameData(a, b), sameData(b, a)]).toEqual([false, false])
  })

  it('and a cycle is not another', () => {
    const looped = () => {
      const loop: Record<string, unknown> = {}
      loop.self = loop
      return loop
    }
    expect(sameData(looped(), looped())).toBe(false)
  })

  it('and lists, records in any key order and NaN are', () => {
    expect(sameData({ a: [NaN, -0], b: 'x' }, { b: 'x', a: [NaN, -0] })).toBe(true)
  })
})
