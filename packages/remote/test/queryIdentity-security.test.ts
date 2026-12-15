import { describe, expect, it } from 'vitest'
import {
  QueryInputNotEncodable,
  queryIdentity,
  stableStringify,
  strictStringify,
} from '../src/queryIdentity.js'

describe('queryIdentity security hardening (Boundary 3)', () => {
  describe('High 3.1: bounded nodes and output size prevent DAG and sparse-array DoS', () => {
    const makeDag = (levels: number): unknown => {
      let node: unknown = { x: 1 }
      for (let i = 0; i < levels; i++) node = [node, node]
      return node
    }

    it('rejects a 20-level shared-reference DAG fast (< 50ms) with QueryInputNotEncodable', () => {
      const dag = makeDag(20)
      for (const fn of [
        () => strictStringify(dag),
        () => queryIdentity('Q', dag),
        () => stableStringify(dag),
      ]) {
        const start = performance.now()
        expect(fn).toThrow(QueryInputNotEncodable)
        expect(performance.now() - start).toBeLessThan(50)
      }
    })

    it('rejects sparse arrays with large indices fast with QueryInputNotEncodable', () => {
      const sparse: unknown[] = []
      sparse[100_000] = 1
      const huge: unknown[] = []
      huge[1e8] = 1

      for (const input of [sparse, huge]) {
        for (const fn of [
          () => strictStringify(input),
          () => queryIdentity('Q', input),
          () => stableStringify(input),
        ]) {
          const start = performance.now()
          expect(fn).toThrow(QueryInputNotEncodable)
          expect(performance.now() - start).toBeLessThan(50)
        }
      }
    })

    it('rejects inputs exceeding the output-character limit fast with QueryInputNotEncodable', () => {
      const oversizedString = 'x'.repeat(1_100_000)
      const manyStrings = Array.from({ length: 2_000 }, () => 'a'.repeat(1_000))

      for (const input of [oversizedString, manyStrings]) {
        for (const fn of [
          () => strictStringify(input),
          () => queryIdentity('Q', input),
          () => stableStringify(input),
        ]) {
          const start = performance.now()
          expect(fn).toThrow(QueryInputNotEncodable)
          expect(performance.now() - start).toBeLessThan(50)
        }
      }
    })
  })

  describe('Medium 3.3: strict mode refuses non-enumerable own properties', () => {
    const cases: ReadonlyArray<readonly [string, () => unknown]> = [
      [
        'plain object with only a non-enumerable property',
        () => Object.defineProperty({}, 'secret', { value: 'admin', enumerable: false }),
      ],
      [
        'plain object with enumerable and non-enumerable properties',
        () => Object.defineProperty({ a: 1 }, 'secret', { value: 'admin', enumerable: false }),
      ],
      [
        'null-prototype object with a non-enumerable property',
        () =>
          Object.defineProperty(Object.create(null), 'secret', {
            value: 'admin',
            enumerable: false,
          }),
      ],
      [
        'nested object with a non-enumerable property',
        () => ({
          inner: Object.defineProperty({}, 'secret', { value: 'admin', enumerable: false }),
        }),
      ],
      [
        'dense array with a non-enumerable property',
        () => Object.defineProperty([1, 2], 'secret', { value: 'admin', enumerable: false }),
      ],
      [
        'sparse array with a non-enumerable property',
        () => Object.defineProperty(new Array(1), 'secret', { value: 'admin', enumerable: false }),
      ],
      [
        'array with a non-enumerable index',
        () => Object.defineProperty([], '0', { value: 1, enumerable: false }),
      ],
    ]

    it.each(cases)('strictStringify and queryIdentity refuse %s', (_label, make) => {
      expect(() => strictStringify(make())).toThrow(QueryInputNotEncodable)
      expect(() => queryIdentity('Q', make())).toThrow(QueryInputNotEncodable)
    })
  })

  describe('normal deep, wide, and small shared inputs still succeed identically', () => {
    it('encodes deep valid nesting identically', () => {
      let deep: Record<string, unknown> = { leaf: 42 }
      for (let i = 0; i < 100; i++) deep = { a: deep }
      const strict = strictStringify(deep)
      const stable = stableStringify(deep)
      expect(strict).toBe(stable)
      expect(strict).toBe(`${'{"a":'.repeat(100)}{"leaf":42}${'}'.repeat(100)}`)
      expect(queryIdentity('Deep', deep)).toBe(`Deep\u0000${strict}`)
    })

    it('encodes wide valid objects and arrays identically', () => {
      const wideObj: Record<string, number> = {}
      for (let i = 2_000; i > 0; i--) wideObj[`k${String(i).padStart(4, '0')}`] = i
      const strictObj = strictStringify(wideObj)
      expect(strictObj).toBe(stableStringify(wideObj))
      expect(strictObj.startsWith('{"k0001":1,"k0002":2,')).toBe(true)

      const wideArr = Array.from({ length: 2_000 }, (_, i) => i)
      const strictArr = strictStringify(wideArr)
      expect(strictArr).toBe(stableStringify(wideArr))
      expect(strictArr).toBe(JSON.stringify(wideArr))
    })

    it('encodes a small shared-reference DAG identically', () => {
      let smallDag: unknown = { x: 1 }
      for (let i = 0; i < 5; i++) smallDag = [smallDag, smallDag]
      const strict = strictStringify(smallDag)
      expect(strict).toBe(stableStringify(smallDag))
      expect(strict.split('{"x":1}').length - 1).toBe(32)
    })
  })
})
