/**
 * Identity laws 4, 5 and 6 (`docs/design/metakit-identity-DESIGN.md`): the
 * encoding is injective in each of its three forms, round-trips with one
 * text per key, and composes by part so a separator inside a part moves no
 * boundary. The bytes of a fixed table of keys are golden: the same in every
 * process and build. Each sentence of `docs/semantics.md`, "Keys", has its
 * test here.
 */
import { Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Id, Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import { shapeCounts } from './support/shapes.js'
import {
  drawKeys,
  generateKeys,
  keyApplies,
  keyShapes,
  partsOf,
  seeded,
  shapesOfPart,
} from './support/keys.js'

const SEED = 56
const generated = generateKeys(SEED, 40)

const Tenant = Id.make('Tenant')
const Stock = Schema.Tuple([Tenant, Text.wellFormed, Schema.Int])
const Place = Schema.Struct({ warehouse: Text.wellFormed, tenant: Tenant })
const Nested = Schema.Struct({ at: Place, open: Schema.Boolean })

describe('golden bytes', () => {
  const table: ReadonlyArray<
    readonly [
      label: string,
      text: string,
      segments: ReadonlyArray<string>,
      written: () => readonly [string, ReadonlyArray<string>],
    ]
  > = [
    [
      'text',
      '"acme"',
      ['acme'],
      () => [Key.encode(Text.wellFormed)('acme'), Key.encodeSegments(Text.wellFormed)('acme')],
    ],
    ['-0', '0', ['0'], () => [Key.encode(Schema.Int)(-0), Key.encodeSegments(Schema.Int)(-0)]],
    [
      'the safe range’s ends',
      '[-9007199254740991,9007199254740991]',
      ['-9007199254740991', '9007199254740991'],
      () => {
        const Ends = Schema.Tuple([Schema.Int, Schema.Int])
        const ends = [-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER] as const
        return [Key.encode(Ends)(ends), Key.encodeSegments(Ends)(ends)]
      },
    ],
    [
      'a tuple holding text that prints like a number and a separator',
      '["t1","1/2,\\"3\\"",7]',
      ['t1', '1/2,"3"', '7'],
      () => {
        const key = [Id.value(Tenant, 't1'), '1/2,"3"', 7] as const
        return [Key.encode(Stock)(key), Key.encodeSegments(Stock)(key)]
      },
    ],
    [
      'a struct, fields sorted in the text and in declared order in the segments',
      '{"at":{"tenant":"t1","warehouse":"b\\u0001"},"open":false}',
      ['b\u0001', 't1', 'false'],
      () => {
        const key = { at: { warehouse: 'b\u0001', tenant: Id.value(Tenant, 't1') }, open: false }
        return [Key.encode(Nested)(key), Key.encodeSegments(Nested)(key)]
      },
    ],
    [
      'text past the basic plane, written as itself',
      '"\u{1f600}é"',
      ['\u{1f600}é'],
      () => [
        Key.encode(Text.wellFormed)('\u{1f600}é'),
        Key.encodeSegments(Text.wellFormed)('\u{1f600}é'),
      ],
    ],
  ]

  it.each(table)('writes %s as fixed bytes', (_label, text, segments, written) => {
    const [actualText, actualSegments] = written()
    expect(Buffer.from(actualText, 'utf8').toString('hex')).toBe(
      Buffer.from(text, 'utf8').toString('hex'),
    )
    expect(actualSegments).toEqual(segments)
  })
})

describe('law 4: the encoding is injective', () => {
  it('gives two drawn keys the same text, JSON and segments exactly where they are equal', () => {
    const counts = shapeCounts(keyApplies)
    for (const key of generated) {
      const eq = Key.equivalence(key.schema)
      const text = Key.encode(key.schema)
      const json = Key.encodeJson(key.schema)
      const segments = Key.encodeSegments(key.schema)
      const keys = drawKeys(key, seeded(SEED + key.label.length), 12)
      for (const each of keys) counts.drew(...partsOf(each).flatMap(shapesOfPart))
      if (typeof keys[0] === 'object') counts.drew(keyShapes.builtApart)
      for (const a of keys) {
        for (const b of keys) {
          const equal = eq(a, b)
          const label = `${key.label}: ${JSON.stringify([a, b])}`
          expect(text(a) === text(b), label).toBe(equal)
          expect(JSON.stringify(json(a)) === JSON.stringify(json(b)), label).toBe(equal)
          expect(JSON.stringify(segments(a)) === JSON.stringify(segments(b)), label).toBe(equal)
        }
      }
    }
    expect(counts.missing()).toEqual([])
  })

  it('throws InvalidKey for a value its Schema refuses, never writing it', () => {
    expect(() => Key.encode(Schema.Int)(Number.NaN)).toThrow(Key.InvalidKey)
    expect(() => Key.encode(Text.wellFormed)('\u{d800}')).toThrow(Key.InvalidKey)
    expect(() => Key.encodeSegments(Schema.Int)(0.5)).toThrow(Key.InvalidKey)

    // Excess properties on generated struct keys are refused by all three encoders
    for (const key of generated) {
      const sample = drawKeys(key, seeded(SEED + 7), 1)[0]
      if (sample === null || typeof sample !== 'object' || Array.isArray(sample)) continue
      const withExtra = { ...sample, __excessKeyProp: 1 }
      expect(() => Key.encode(key.schema)(withExtra), key.label).toThrow(Key.InvalidKey)
      expect(() => Key.encodeJson(key.schema)(withExtra), key.label).toThrow(Key.InvalidKey)
      expect(() => Key.encodeSegments(key.schema)(withExtra), key.label).toThrow(Key.InvalidKey)
    }
  })
})

describe('law 5: the encoding round-trips, and one key has one text', () => {
  it('decodes every encoded key to an equal key, in each form', () => {
    for (const key of generated) {
      const eq = Key.equivalence(key.schema)
      const [encode, decode] = [Key.encode(key.schema), Key.decode(key.schema)]
      const [json, fromJson] = [Key.encodeJson(key.schema), Key.decodeJson(key.schema)]
      const [segments, fromSegments] = [
        Key.encodeSegments(key.schema),
        Key.decodeSegments(key.schema),
      ]
      for (const value of drawKeys(key, seeded(SEED), 8)) {
        for (const decoded of [
          decode(encode(value)),
          fromJson(json(value)),
          fromSegments(segments(value)),
        ]) {
          expect(Result.isSuccess(decoded) && eq(decoded.success, value), key.label).toBe(true)
        }
        expect(Result.map(decode(encode(value)), encode), key.label).toEqual(
          Result.succeed(encode(value)),
        )
      }
    }
  })

  const near: ReadonlyArray<readonly [label: string, schema: Key.KeySchema, text: string]> = [
    ['spaced', Stock, '["t1", "a", 7]'],
    ['an escape the encoder does not use', Text.wellFormed, '"\\u0061"'],
    ['a number written 1.0', Schema.Int, '1.0'],
    ['a number written 1e0', Schema.Int, '1e0'],
    ['-0', Schema.Int, '-0'],
    ['fields out of order', Place, '{"warehouse":"w","tenant":"t1"}'],
    ['a field the Schema lacks', Place, '{"tenant":"t1","warehouse":"w","x":1}'],
  ]

  it.each(near)(
    'refuses a near-miss text, %s, as not canonical or invalid, never as another key',
    (_label, schema, text) => {
      const decoded = Key.decode(schema)(text)
      expect(Result.isFailure(decoded)).toBe(true)
      if (Result.isFailure(decoded))
        expect(['not-canonical', 'invalid']).toContain(decoded.failure.reason)
    },
  )

  it('refuses near-miss segments: a padded number, an exponent, -0, and a count that is not the Schema’s', () => {
    const decode = Key.decodeSegments(Stock)
    for (const segments of [
      ['t1', 'a', '07'],
      ['t1', 'a', '7e0'],
      ['t1', 'a', '-0'],
      ['t1', 'a'],
      ['t1', 'a', '7', 'x'],
    ]) {
      expect(Result.isFailure(decode(segments)), JSON.stringify(segments)).toBe(true)
    }
    expect(decode(['t1', 'a', '7'])).toEqual(Result.succeed(['t1', 'a', 7]))
  })

  it('refuses JSON with -0 and a text that is not JSON', () => {
    expect(Result.isFailure(Key.decodeJson(Schema.Int)(-0))).toBe(true)
    expect(Result.isFailure(Key.decodeJson(Place)({ tenant: 't1', warehouse: 'w', x: 1 }))).toBe(
      true,
    )
    expect(Key.decodeJson(Place)({ tenant: 't1', warehouse: 'w' })).toEqual(
      Result.succeed({ tenant: 't1', warehouse: 'w' }),
    )
    expect(
      Key.decode(Schema.Int)('{').pipe(
        Result.flip,
        Result.map(error => error.reason),
      ),
    ).toEqual(Result.succeed('malformed'))
  })

  it('generates near misses from every drawn key: each spaced or escaped form of its text is refused', () => {
    for (const key of generated) {
      const [encode, decode] = [Key.encode(key.schema), Key.decode(key.schema)]
      for (const value of drawKeys(key, seeded(SEED + 1), 4)) {
        const text = encode(value)
        const misses = [
          ` ${text}`,
          `${text}\n`,
          text.replace(/^\[/, '[ '),
          text.replace(/^\{/, '{ '),
          text.replace(/"([a-z])/, (_, c: string) => `"\\u00${c.charCodeAt(0).toString(16)}`),
        ].filter(miss => miss !== text)
        for (const miss of misses)
          expect(Result.isFailure(decode(miss)), `${key.label}: ${miss}`).toBe(true)
      }
    }
  })
})

describe('law 6: parts compose, and names separate', () => {
  it('writes a tuple as the list of its parts, so a separator inside one part moves no boundary', () => {
    const Pair = Schema.Tuple([Text.wellFormed, Text.wellFormed])
    const encode = Key.encode(Pair)
    const segments = Key.encodeSegments(Pair)
    expect(encode(['a,b', 'c'])).not.toBe(encode(['a', 'b,c']))
    expect(encode(['a/b', 'c'])).not.toBe(encode(['a', 'b/c']))
    expect(encode(['a","b', ''])).not.toBe(encode(['a', 'b']))
    expect(segments(['a/b', 'c'])).toEqual(['a/b', 'c'])
    expect(Key.encodeJson(Pair)(['a,b', 'c'])).toEqual(['a,b', 'c'])
  })

  it('counts a nested reference’s parts in the segments, one per scalar part', () => {
    expect(Key.segmentCount(Nested)).toBe(3)
    expect(Key.segmentCount(Stock)).toBe(3)
  })
})
