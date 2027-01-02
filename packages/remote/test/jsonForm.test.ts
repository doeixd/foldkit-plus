import { Exit, HashMap, Option, Redacted, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { jsonForm } from 'foldkit-surface/json-form'

class Money extends Schema.Class<Money>('Money')({ cents: Schema.BigInt, at: Schema.Date }) {}

interface Tree {
  readonly note?: string | null | undefined
  readonly children: ReadonlyArray<Tree>
}
const Tree: Schema.Codec<Tree> = Schema.Struct({
  note: Schema.optional(Schema.NullOr(Schema.String)),
  children: Schema.Array(Schema.suspend((): Schema.Codec<Tree> => Tree)),
})

const at = new Date('2026-01-02T03:04:05.000Z')
const Patch = Schema.Struct({
  id: Schema.String,
  note: Schema.optional(Schema.NullOr(Schema.String)),
})

/** A Schema, a value of it, what JSON holds, and what is read back when that is not the value. */
const cases: ReadonlyArray<
  readonly [string, Schema.Codec<any, any>, value: unknown, json: unknown, back?: unknown]
> = [
  ['nothing', Schema.Void, undefined, null],
  ['a date', Schema.Struct({ at: Schema.Date }), { at }, { at: at.toISOString() }],
  ['a date over a string', Schema.DateFromString, at, at.toISOString()],
  ['a bigint', Schema.BigInt, 12345678901234567890n, '12345678901234567890'],
  ['a number that is not finite', Schema.Number, Infinity, 'Infinity'],
  ['a key left as undefined', Patch, { id: 'a', note: undefined }, { id: 'a' }, { id: 'a' }],
  ['a key left out', Patch, { id: 'a' }, { id: 'a' }],
  ['a key set to null', Patch, { id: 'a', note: null }, { id: 'a', note: null }],
  [
    'a key left as undefined, deeper',
    Tree,
    {
      children: [
        { note: undefined, children: [] },
        { note: null, children: [] },
      ],
    },
    { children: [{ children: [] }, { note: null, children: [] }] },
    { children: [{ children: [] }, { note: null, children: [] }] },
  ],
  [
    'an Option',
    Schema.Option(Schema.Date),
    Option.some(at),
    { _tag: 'Some', value: at.toISOString() },
  ],
  ['a class', Money, new Money({ cents: 3n, at }), { cents: '3', at: at.toISOString() }],
  ['a map', Schema.ReadonlyMap(Schema.String, Schema.BigInt), new Map([['a', 1n]]), [['a', '1']]],
  [
    'a HashMap',
    Schema.HashMap(Schema.String, Schema.Date),
    HashMap.make(['a', at]),
    [['a', at.toISOString()]],
  ],
  ['a set', Schema.ReadonlySet(Schema.Date), new Set([at]), [at.toISOString()]],
  ['bytes', Schema.Uint8Array, new Uint8Array([1, 2]), 'AQI='],
  ['any JSON', Schema.Json, { a: [1, null] }, { a: [1, null] }],
  [
    'undefined in a list',
    Schema.Array(Schema.UndefinedOr(Schema.String)),
    ['a', undefined],
    ['a', null],
  ],
]

describe('jsonForm', () => {
  for (const [name, schema, value, json, back = value] of cases) {
    it(`${name} crosses as JSON and comes back`, () => {
      const codec = jsonForm('Mutation "M" Input', schema)
      const written = Schema.encodeUnknownSync(codec)(value)
      expect(written).toStrictEqual(json)
      expect(Schema.decodeUnknownSync(codec)(JSON.parse(JSON.stringify(written)))).toStrictEqual(
        back,
      )
    })
  }

  it('keeps the checks and the errors of the Schema it writes', () => {
    const codec = jsonForm('M', Schema.Struct({ n: Schema.Finite.check(Schema.isGreaterThan(3)) }))
    expect(Exit.isFailure(Schema.decodeUnknownExit(codec)({ n: 2 }))).toBe(true)
    expect(Exit.isFailure(Schema.decodeUnknownExit(codec)({}))).toBe(true)
    expect(Exit.isFailure(Schema.encodeUnknownExit(codec)({ n: 2 }))).toBe(true)
  })

  it('sends a secret, which a plain encode would replace', () => {
    const codec = jsonForm('M', Schema.Struct({ key: Schema.Redacted(Schema.String) }))
    expect(Schema.encodeUnknownSync(codec)({ key: Redacted.make('s') })).toEqual({ key: 's' })
  })

  class Opaque {
    readonly secret = 1
  }
  it.each([
    ['unknown', Schema.Struct({ a: Schema.Unknown }), '"a": it may hold anything'],
    [
      'any, in a list',
      Schema.Struct({ a: Schema.Array(Schema.Any) }),
      '"a[]": it may hold anything',
    ],
    ['an object', Schema.ObjectKeyword, 'it may hold anything'],
    ['an instance', Schema.instanceOf(Opaque), 'does not say how JSON writes it'],
    [
      'an instance in an Option',
      Schema.Option(Schema.instanceOf(Opaque)),
      'does not say how JSON writes it',
    ],
    [
      'undefined beside null',
      Schema.Struct({ a: Schema.UndefinedOr(Schema.NullOr(Schema.String)) }),
      '"a": it may be `undefined` or `null`',
    ],
    [
      'a key in a map left as undefined',
      Schema.ReadonlyMap(Schema.String, Patch),
      '"note": it may be `undefined` or `null`',
    ],
    [
      'the same in a map',
      Schema.ReadonlyMap(Schema.String, Schema.UndefinedOr(Schema.Null)),
      'it may be `undefined` or `null`',
    ],
  ] as ReadonlyArray<readonly [string, Schema.Codec<any, any>, string]>)(
    'refuses %s where it is declared, by name',
    (_name, schema, why) => {
      expect(() => jsonForm('Mutation "Save" Input', schema)).toThrow(
        'Mutation "Save" Input has no JSON form',
      )
      expect(() => jsonForm('Mutation "Save" Input', schema)).toThrow(why)
    },
  )
})
