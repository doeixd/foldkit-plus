import { Option } from 'effect'
import { describe, expect, it } from 'vitest'
import {
  parseCanonical,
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
      for (const fn of [() => strictStringify(dag), () => queryIdentity('Q', dag)]) {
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
        for (const fn of [() => strictStringify(input), () => queryIdentity('Q', input)]) {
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
        for (const fn of [() => strictStringify(input), () => queryIdentity('Q', input)]) {
          const start = performance.now()
          expect(fn).toThrow(QueryInputNotEncodable)
          expect(performance.now() - start).toBeLessThan(50)
        }
      }
    })

    // The bounds hold what crosses the wire. stableStringify keys the process's
    // own values: a page of 2,500 rows asks for more than 16,384 nodes (#354).
    it('stableStringify keys a page’s whole ask, past the limits a query input is held to', () => {
      const ask = Array.from({ length: 2_500 }, (_, index) => ({
        entity: 'Price',
        fields: ['cents'],
        id: `name${index}`,
      }))
      const long = 'x'.repeat(1_100_000)
      expect(() => strictStringify(ask)).toThrow(QueryInputNotEncodable)
      expect(stableStringify(ask)).toBe(JSON.stringify(ask))
      expect(stableStringify([long])).toBe(JSON.stringify([long]))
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

  describe('Medium 2.1: parseCanonical bounds input length, node count, and BigInt digits', () => {
    it('rejects oversized input text, 50k-node arrays, 100k-hole sparse arrays, and oversized BigInts fast', () => {
      const cases: ReadonlyArray<readonly [string, string]> = [
        ['oversized string (> MAX_OUTPUT_CHARS)', `"${'a'.repeat(1_048_577)}"`],
        ['50k-node dense array', `[${'1,'.repeat(50_000)}1]`],
        ['100k-hole sparse array', `[${'hole,'.repeat(100_000)}hole]`],
        ['200k-digit BigInt', `${'9'.repeat(200_000)}n`],
        ['1025-digit positive BigInt', `${'9'.repeat(1_025)}n`],
        ['1025-digit negative BigInt', `-${'9'.repeat(1_025)}n`],
      ]
      for (const [, text] of cases) {
        const start = performance.now()
        expect(Option.isNone(parseCanonical(text))).toBe(true)
        expect(performance.now() - start).toBeLessThan(50)
      }
    })

    it('still parses valid 1024-digit BigInts and normal sparse arrays', () => {
      const maxPos = `${'9'.repeat(1_024)}n`
      const maxNeg = `-${'9'.repeat(1_024)}n`
      expect(parseCanonical(maxPos)).toEqual(Option.some(BigInt('9'.repeat(1_024))))
      expect(parseCanonical(maxNeg)).toEqual(Option.some(BigInt(`-${'9'.repeat(1_024)}`)))
      const parsed = parseCanonical('[1,hole,3]')
      expect(Option.isSome(parsed)).toBe(true)
      if (Option.isSome(parsed)) {
        const arr = parsed.value as unknown[]
        expect(arr.length).toBe(3)
        expect(0 in arr).toBe(true)
        expect(1 in arr).toBe(false)
        expect(arr[2]).toBe(3)
      }
    })
  })
})
