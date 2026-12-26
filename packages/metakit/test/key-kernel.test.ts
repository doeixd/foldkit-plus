/**
 * One answer to key identity (#900): a scalar key, a structured key's text
 * and the refusal of two rows holding one key are computed in the kernel
 * (`keyRow.ts`, Effect-free) and read by every reader. This differential law
 * holds the compiled step's runtime (`loweredScreen`, `loweredRows`,
 * `loweredObservedTable`, `loweredStep`) and the readers that kept their own
 * copy (`machineEachFold`, `writeHoldsCodec`) to evaluation's answer
 * (`keyedList`), over every key kind, each drawn shape named.
 */
import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr } from '@doeixd/metakit'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Lowered from '@doeixd/metakit/lowered'
import { keyedFromRows, rowKey as referenceRowKey } from '../src/keyedList.js'
import { duplicateKey } from '../src/keyRow.js'
import { eachGuard } from '../src/loweredStep.js'
import { canonicalKey, keyedStructured } from '../src/loweredObservedTable.js'
import { rowKey as loweredRowKey } from '../src/loweredKey.js'
import { duplicateKeyRefusal } from '../src/machineEachFold.js'
import { isRefusal } from '../src/nodeOps.js'
import { hydrateHoldPlan } from '../src/writeHoldsCodec.js'

class Point {
  constructor(readonly x: number) {}
}

/** What a reader gives for a key: the key, or the reason it refused. */
const answer = (key: unknown): unknown =>
  typeof key === 'object' && key !== null && 'reason' in key
    ? { refused: (key as { readonly reason: string }).reason }
    : { key }

/** What a reader threw or gave, as the refusal's parts. */
const parts = (run: () => unknown): unknown => {
  const of = (refusal: unknown) => {
    const { reason, at, detail } = refusal as { reason: string; at: string; detail: string }
    return { reason, at, detail }
  }
  try {
    const given = run()
    return isRefusal(given) ? of(given) : 'kept'
  } catch (error) {
    return of(error)
  }
}

const scalarShapes: ReadonlyArray<readonly [string, unknown]> = [
  ['text', 'a'],
  ['text holding a NUL', 'a\u0000b'],
  ['lone surrogate', '\uD800'],
  ['U+FFFD', '�'],
  ['zero', 0],
  ['negative zero', -0],
  ['NaN', NaN],
  ['infinity', Infinity],
  ['boolean', true],
  ['null', null],
  ['absent', undefined],
  ['effect some', Option.some(1)],
  ['effect some of NUL text', Option.some('a\u0000')],
  ['effect none', Option.none()],
  ['plain some', { _tag: 'Some', value: 1 }],
  ['list', [1]],
  ['list holding NaN', [NaN]],
  ['record', { x: 1 }],
  ['map', new Map()],
  ['class instance', new Point(1)],
]

describe('a scalar key: the compiled step reads it as evaluation does', () => {
  it.each(scalarShapes)('%s', (_, value) => {
    expect(answer(loweredRowKey({ id: value }, 'id'))).toEqual(
      answer(referenceRowKey({ id: value }, 'id')),
    )
  })
})

/** Rows whose keys collide only as a keyed list compares them. */
const collisions: ReadonlyArray<readonly [string, ReadonlyArray<unknown>]> = [
  ['one text', [{ id: 'a' }, { id: 'a' }]],
  ['-0 and 0', [{ id: -0 }, { id: 0 }]],
  ['a lone surrogate and U+FFFD', [{ id: '\uD800' }, { id: '�' }]],
  ['an Option and its value', [{ id: Option.some(2) }, { id: 2 }]],
  ['none and null', [{ id: Option.none() }, { id: null }]],
  ['distinct keys', [{ id: 'a' }, { id: 'b' }]],
  ['infinity, distinct', [{ id: Infinity }, { id: 1 }]],
  ['a NUL', [{ id: 'a\u0000' }]],
  ['a row that is no record', [7]],
]

describe('two rows holding one key: every reader refuses as evaluation does', () => {
  it.each(collisions)('%s', (_, rows) => {
    const reference = parts(() => keyedFromRows({ keyField: 'id', whole: true }, rows))
    // cast: rows a page may hand at runtime, outside the type `keyed` declares
    const page = rows as ReadonlyArray<{ readonly id: string }>
    expect(parts(() => Lowered.keyed('id', page))).toEqual(reference)
    const hydrated = Option.getOrThrow(
      hydrateHoldPlan({ _tag: 'Keyed', field: 'id', structured: false, row: null }, new Map()),
    ) as unknown as { readonly keyed: (rows: ReadonlyArray<unknown>) => unknown }
    expect(parts(() => hydrated.keyed(rows))).toEqual(reference)
  })

  it('Machine.each refuses a second matching row by the kernel, in both runtimes', () => {
    // The second row holds its key in an Option: the refusal names the key, as a keyed list reads it.
    const rows = [{ id: 'a' }, { id: Option.some('a') }]
    const expected = { ...duplicateKey('id', 'a') }
    expect(parts(() => duplicateKeyRefusal(rows[1], 'id'))).toEqual(expected)
    expect(
      parts(() =>
        eachGuard(
          rows,
          'id',
          () => true,
          () => true,
        ),
      ),
    ).toEqual(expected)
  })
})

describe('a structured key: the compiled step writes the text Key.encode writes', () => {
  const Tuple = Schema.Tuple([Text.wellFormed, Schema.Int])
  const Struct = Schema.Struct({ zeta: Text.wellFormed, alpha: Schema.Int, ok: Schema.Boolean })
  const Nested = Schema.Tuple([Schema.Struct({ b: Schema.Int, a: Text.wellFormed }), Schema.Int])
  it.each<readonly [string, Schema.Top, unknown]>([
    ['tuple', Tuple, ['x', 1]],
    ['tuple with -0', Tuple, ['x', -0]],
    ['tuple with U+FFFD', Tuple, ['�', 2]],
    ['struct, fields out of order', Struct, { zeta: 'z', alpha: 3, ok: false }],
    ['nested struct', Nested, [{ b: 1, a: 'é' }, 4]],
  ])('%s', (_, schema, value) => {
    // cast: each case's value is one its Schema admits
    expect(canonicalKey(value)).toBe(Key.encode(schema as never)(value as never))
  })

  it.each<readonly [string, unknown]>([
    ['text holding a NUL', ['a\u0000', 1]],
    ['a lone surrogate', ['\uD800', 1]],
    ['infinity', ['a', Infinity]],
    ['a class instance', [new Point(1)]],
  ])('gives no text for %s, which no admitted key Schema gives', (_, value) => {
    expect(canonicalKey(value)).toBeUndefined()
  })

  it('gives no text for a key that holds itself', () => {
    const list: Array<unknown> = ['a']
    list.push(list)
    const record: Record<string, unknown> = { a: 1 }
    record['b'] = record
    for (const key of [list, record]) expect(canonicalKey(key)).toBeUndefined()
    const Rows = Arr.keyed(
      Schema.Struct({ a: Text.wellFormed, b: Schema.Int }),
      Key.by(each => [each.a, each.b]),
    )
    const held = Keyed.make(Rows, [{ a: 'a', b: 1 }])
    // cast: what no caller with types can give
    expect(Keyed.get(held, list as never)).toEqual(Option.none())
    expect(Keyed.has(held, ['a', 1])).toBe(true)
  })

  it('writes the text of the reading it admitted, not of a later one', () => {
    let reads = 0
    const turning = new Proxy(['a', 1], {
      get: (given, name) => (name === '0' && ++reads > 1 ? 'a\u0000' : Reflect.get(given, name)),
    })
    expect(canonicalKey(turning)).toBe('["a",1]')
    expect(reads).toBe(1)
  })

  it('refuses two rows of one structured key by the kernel', () => {
    const rows = [
      { a: 'x', b: -0 },
      { a: 'x', b: 0 },
    ]
    expect(parts(() => keyedStructured({ tuple: ['a', 'b'] }, rows))).toEqual({
      ...duplicateKey(JSON.stringify({ tuple: ['a', 'b'] }), '["x",0]'),
    })
  })
})
