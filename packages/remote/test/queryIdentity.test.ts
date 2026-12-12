import { describe, expect, it } from 'vitest'
import { QueryInputNotEncodable, queryIdentity, stableStringify } from '../src/queryIdentity.js'

describe('queryIdentity is injective over what an encoded input can hold', () => {
  const distinct: ReadonlyArray<readonly [string, unknown, unknown]> = [
    ['NaN and null', NaN, null],
    ['Infinity and null', Infinity, null],
    ['-Infinity and null', -Infinity, null],
    ['Infinity and -Infinity', Infinity, -Infinity],
    ['an undefined element and a null element', [undefined], [null]],
    ['-0 and 0', -0, 0],
    ['a bigint and the number', 1n, 1],
    ['a bigint and the string', 1n, '1n'],
    ['NaN and the string', NaN, 'NaN'],
    ['an undefined element and the string', [undefined], ['undefined']],
  ]
  it.each(distinct)('%s get distinct identities', (_name, a, b) => {
    expect(queryIdentity('Q', { x: a })).not.toBe(queryIdentity('Q', { x: b }))
    expect(queryIdentity('Q', [a])).not.toBe(queryIdentity('Q', [b]))
  })

  it('writes ordinary JSON exactly as JSON.stringify does', () => {
    const input = { b: [1, 'two', true, null, { z: 0.5, a: 'x\u0000y' }], a: -3 }
    expect(stableStringify(input)).toBe(
      '{"a":-3,"b":[1,"two",true,null,{"a":"x\\u0000y","z":0.5}]}',
    )
  })

  it('gives equal inputs one identity whatever the key order', () => {
    expect(queryIdentity('Q', { a: 1, b: { c: 2n, d: NaN } })).toBe(
      queryIdentity('Q', { b: { d: NaN, c: 2n }, a: 1 }),
    )
  })

  it('writes a bigint without throwing', () => {
    expect(() => stableStringify({ n: 10n ** 30n })).not.toThrow()
  })

  it('still drops an undefined-valued key and writes a bare undefined as null', () => {
    expect(stableStringify({ a: 1, gone: undefined })).toBe('{"a":1}')
    expect(stableStringify(undefined)).toBe('null')
  })

  const refused: ReadonlyArray<readonly [string, () => unknown]> = [
    ['a function', () => ({ f: () => 1 })],
    ['a symbol', () => [Symbol('s')]],
    [
      'a cycle',
      () => {
        const loop: Record<string, unknown> = {}
        loop['self'] = loop
        return loop
      },
    ],
    ['a Date', () => ({ at: new Date(0) })],
  ]
  it.each(refused)('refuses %s with a typed error', (_name, make) => {
    expect(() => queryIdentity('Q', make())).toThrow(QueryInputNotEncodable)
  })

  it('stableStringify, the memo key of structures holding Schemas, writes a function as undefined but still refuses a cycle', () => {
    expect(stableStringify({ Input: () => 1, a: 1 })).toBe('{"Input":undefined,"a":1}')
    const loop: Record<string, unknown> = {}
    loop['self'] = loop
    expect(() => stableStringify(loop)).toThrow(QueryInputNotEncodable)
  })

  it('does not call a shared, acyclic value a cycle', () => {
    const shared = { a: 1 }
    expect(stableStringify([shared, shared])).toBe('[{"a":1},{"a":1}]')
  })
})
