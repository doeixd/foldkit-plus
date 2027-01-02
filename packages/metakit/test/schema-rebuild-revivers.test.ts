/**
 * Parity between Effect's own `SchemaRepresentation` check revivers and
 * `schemaRebuild.ts`. `schemaRebuild.ts` avoids importing
 * `effect/SchemaRepresentation` (which pulls ~38 kB minified of unused
 * JSON-Schema / representation machinery onto every Schema page), so this test
 * reads Effect's reviver table as the source of truth and fails when any check
 * id is missing, extra, or behaves differently on valid/invalid payloads or
 * accepted/rejected values.
 */
import { readFileSync } from 'node:fs'
import { Result, Schema, SchemaAST, SchemaParser, SchemaRepresentation as R } from 'effect'
import { describe, expect, it } from 'vitest'
import { Id, Ordinal, Text } from '@doeixd/metakit/domain'
import { rebuilt, reviverIds } from '../src/schemaRebuild.js'

interface ReviverCase {
  readonly base: Schema.Decoder<any>
  readonly validPayload: Schema.Json
  readonly invalidPayload: Schema.Json
  readonly accept: unknown
  readonly reject: unknown
  readonly schemas?: ReadonlyArray<SchemaAST.AST>
  readonly extra?: ReadonlyArray<{
    readonly label: string
    readonly payload: Schema.Json
    readonly accept?: ReadonlyArray<unknown>
    readonly reject?: ReadonlyArray<unknown>
    readonly invalid?: boolean
  }>
}

const isReviverObject = (
  value: unknown,
): value is {
  readonly id: string
  readonly payloadSchema: Schema.Decoder<unknown>
  readonly revive: (args: {
    readonly payload: unknown
    readonly schemas: ReadonlyArray<Schema.Top>
    readonly annotations: Schema.Annotations.Filter | undefined
  }) => SchemaAST.Check<any>
} =>
  typeof value === 'object' &&
  value !== null &&
  'id' in value &&
  typeof (value as { readonly id: unknown }).id === 'string' &&
  'payloadSchema' in value &&
  'revive' in value &&
  typeof (value as { readonly revive: unknown }).revive === 'function'

/**
 * Every check reviver exported by Effect's `SchemaRepresentation`.
 * Effect names declaration revivers after capitalized type names (`effect/schema/Date`)
 * and check revivers after camelCase predicates (`effect/schema/isInt`); any other
 * non-capitalized id is treated as a check reviver so a future Effect addition cannot
 * silently escape this table.
 */
const allEffectRevivers = Object.entries(R).flatMap(([name, value]) =>
  isReviverObject(value) ? [[name, value] as const] : [],
)
const effectCheckRevivers = new Map(
  allEffectRevivers
    .filter(([, reviver]) => !/^effect\/schema\/[A-Z]/.test(reviver.id))
    .map(([, reviver]) => [reviver.id, reviver] as const),
)
const effectDeclarationRevivers = allEffectRevivers.filter(([, reviver]) =>
  /^effect\/schema\/[A-Z]/.test(reviver.id),
)

const cases: Readonly<Record<string, ReviverCase>> = {
  'effect/schema/isTrimmed': {
    base: Schema.String,
    validPayload: null,
    invalidPayload: 123,
    accept: 'abc',
    reject: ' abc ',
  },
  'effect/schema/isPattern': {
    base: Schema.String,
    validPayload: { source: '^[a-z]+$', flags: 'i' },
    invalidPayload: { source: '[', flags: '' },
    accept: 'Abc',
    reject: '123',
    extra: [
      {
        label: 'non-canonical flag order is rejected as invalid payload',
        payload: { source: 'a', flags: 'ig' },
        invalid: true,
      },
    ],
  },
  'effect/schema/isStringFinite': {
    base: Schema.String,
    validPayload: null,
    invalidPayload: 'bad',
    accept: '3.14',
    reject: 'Infinity',
  },
  'effect/schema/isStringBigInt': {
    base: Schema.String,
    validPayload: null,
    invalidPayload: 0,
    accept: '42',
    reject: '3.14',
  },
  'effect/schema/isStringSymbol': {
    base: Schema.String,
    validPayload: null,
    invalidPayload: true,
    accept: 'Symbol(a)',
    reject: 'plain',
  },
  'effect/schema/isUUID': {
    base: Schema.String,
    validPayload: { version: 4 },
    invalidPayload: { version: 9 },
    accept: '550e8400-e29b-41d4-a716-446655440000',
    reject: '550e8400-e29b-11d4-a716-446655440000',
    extra: [
      {
        label: 'version null accepts any UUID version',
        payload: { version: null },
        accept: ['550e8400-e29b-41d4-a716-446655440000', '550e8400-e29b-11d4-a716-446655440000'],
        reject: ['not-a-uuid'],
      },
    ],
  },
  'effect/schema/isGUID': {
    base: Schema.String,
    validPayload: null,
    invalidPayload: {},
    accept: '12345678-1234-1234-1234-1234567890ab',
    reject: 'not-a-guid',
  },
  'effect/schema/isULID': {
    base: Schema.String,
    validPayload: null,
    invalidPayload: [],
    accept: '01ARZ3NDEKTSV4RRFFQ69G5FAV',
    reject: 'not-a-ulid',
  },
  'effect/schema/isAscii': {
    base: Schema.String,
    validPayload: null,
    invalidPayload: 1,
    accept: 'hello',
    reject: 'h\u00e9llo',
  },
  'effect/schema/isBase64': {
    base: Schema.String,
    validPayload: null,
    invalidPayload: 'x',
    accept: 'SGVsbG8=',
    reject: '!!!',
  },
  'effect/schema/isBase64Url': {
    base: Schema.String,
    validPayload: null,
    invalidPayload: false,
    accept: 'SGVsbG8',
    reject: 'a+b/c=',
  },
  'effect/schema/isStartingWith': {
    base: Schema.String,
    validPayload: { startsWith: 'pre_' },
    invalidPayload: { startsWith: 1 },
    accept: 'pre_ok',
    reject: 'no_pre',
  },
  'effect/schema/isEndingWith': {
    base: Schema.String,
    validPayload: { endsWith: '_end' },
    invalidPayload: { endsWith: 1 },
    accept: 'ok_end',
    reject: 'end_no',
  },
  'effect/schema/isIncluding': {
    base: Schema.String,
    validPayload: { includes: 'mid' },
    invalidPayload: { includes: null },
    accept: 'a_mid_b',
    reject: 'a_other_b',
  },
  'effect/schema/isUppercased': {
    base: Schema.String,
    validPayload: null,
    invalidPayload: 1,
    accept: 'ABC',
    reject: 'Abc',
  },
  'effect/schema/isLowercased': {
    base: Schema.String,
    validPayload: null,
    invalidPayload: 1,
    accept: 'abc',
    reject: 'Abc',
  },
  'effect/schema/isCapitalized': {
    base: Schema.String,
    validPayload: null,
    invalidPayload: 1,
    accept: 'Abc',
    reject: 'abc',
  },
  'effect/schema/isUncapitalized': {
    base: Schema.String,
    validPayload: null,
    invalidPayload: 1,
    accept: 'abc',
    reject: 'Abc',
  },
  'effect/schema/isFinite': {
    base: Schema.Number,
    validPayload: null,
    invalidPayload: 0,
    accept: 42,
    reject: Infinity,
  },
  'effect/schema/isGreaterThan': {
    base: Schema.Number,
    validPayload: { exclusiveMinimum: 5 },
    invalidPayload: { exclusiveMinimum: 'five' },
    accept: 6,
    reject: 5,
  },
  'effect/schema/isGreaterThanOrEqualTo': {
    base: Schema.Number,
    validPayload: { minimum: 5 },
    invalidPayload: { minimum: null },
    accept: 5,
    reject: 4,
  },
  'effect/schema/isLessThan': {
    base: Schema.Number,
    validPayload: { exclusiveMaximum: 5 },
    invalidPayload: { exclusiveMaximum: 'five' },
    accept: 4,
    reject: 5,
  },
  'effect/schema/isLessThanOrEqualTo': {
    base: Schema.Number,
    validPayload: { maximum: 5 },
    invalidPayload: { maximum: false },
    accept: 5,
    reject: 6,
  },
  'effect/schema/isBetween': {
    base: Schema.Number,
    validPayload: { minimum: 1, maximum: 5 },
    invalidPayload: { minimum: 'a', maximum: 5 },
    accept: 3,
    reject: 6,
    extra: [
      {
        label: 'exclusive bounds reject endpoints',
        payload: { minimum: 1, maximum: 5, exclusiveMinimum: true, exclusiveMaximum: true },
        accept: [2, 4],
        reject: [1, 5],
      },
    ],
  },
  'effect/schema/isMultipleOf': {
    base: Schema.Number,
    validPayload: { divisor: 3 },
    invalidPayload: { divisor: '3' },
    accept: 9,
    reject: 10,
  },
  'effect/schema/isInt': {
    base: Schema.Number,
    validPayload: null,
    invalidPayload: 1,
    accept: 7,
    reject: 7.5,
  },
  'effect/schema/isMinLength': {
    base: Schema.String,
    validPayload: { minLength: 3 },
    invalidPayload: { minLength: -1 },
    accept: 'abc',
    reject: 'ab',
  },
  'effect/schema/isMaxLength': {
    base: Schema.String,
    validPayload: { maxLength: 3 },
    invalidPayload: { maxLength: 1.5 },
    accept: 'abc',
    reject: 'abcd',
  },
  'effect/schema/isBetweenLength': {
    base: Schema.String,
    validPayload: { minimum: 2, maximum: 4 },
    invalidPayload: { minimum: -1, maximum: 4 },
    accept: 'abc',
    reject: 'a',
  },
  'effect/schema/isMinCodePoints': {
    base: Schema.String,
    validPayload: { minCodePoints: 2 },
    invalidPayload: { minCodePoints: -1 },
    accept: '\uD83D\uDE00a',
    reject: '\uD83D\uDE00',
  },
  'effect/schema/isMaxCodePoints': {
    base: Schema.String,
    validPayload: { maxCodePoints: 2 },
    invalidPayload: { maxCodePoints: '2' },
    accept: '\uD83D\uDE00a',
    reject: '\uD83D\uDE00ab',
  },
  'effect/schema/isBetweenCodePoints': {
    base: Schema.String,
    validPayload: { minimum: 2, maximum: 3 },
    invalidPayload: { minimum: 2, maximum: -1 },
    accept: '\uD83D\uDE00a',
    reject: '\uD83D\uDE00',
  },
  'effect/schema/isMinSize': {
    base: Schema.ReadonlySet(Schema.String),
    validPayload: { minSize: 2 },
    invalidPayload: { minSize: -1 },
    accept: new Set(['a', 'b']),
    reject: new Set(['a']),
  },
  'effect/schema/isMaxSize': {
    base: Schema.ReadonlySet(Schema.String),
    validPayload: { maxSize: 1 },
    invalidPayload: { maxSize: 1.5 },
    accept: new Set(['a']),
    reject: new Set(['a', 'b']),
  },
  'effect/schema/isBetweenSize': {
    base: Schema.ReadonlySet(Schema.String),
    validPayload: { minimum: 1, maximum: 2 },
    invalidPayload: { minimum: 'a', maximum: 2 },
    accept: new Set(['a', 'b']),
    reject: new Set(),
  },
  'effect/schema/isMinProperties': {
    base: Schema.Record(Schema.String, Schema.Number),
    validPayload: { minProperties: 2 },
    invalidPayload: { minProperties: -1 },
    accept: { a: 1, b: 2 },
    reject: { a: 1 },
  },
  'effect/schema/isMaxProperties': {
    base: Schema.Record(Schema.String, Schema.Number),
    validPayload: { maxProperties: 1 },
    invalidPayload: { maxProperties: '1' },
    accept: { a: 1 },
    reject: { a: 1, b: 2 },
  },
  'effect/schema/isBetweenProperties': {
    base: Schema.Record(Schema.String, Schema.Number),
    validPayload: { minimum: 1, maximum: 2 },
    invalidPayload: { minimum: 1, maximum: -2 },
    accept: { a: 1 },
    reject: {},
  },
  'effect/schema/isPropertyNames': {
    base: Schema.Record(Schema.String, Schema.Number),
    validPayload: null,
    invalidPayload: 1,
    accept: { ab: 1 },
    reject: { a: 1 },
    schemas: [Schema.String.check(Schema.isMinLength(2)).ast],
  },
  'effect/schema/isUnique': {
    base: Schema.Array(Schema.String),
    validPayload: null,
    invalidPayload: 1,
    accept: ['a', 'b'],
    reject: ['a', 'a'],
  },
  'effect/schema/isUniqueKey': {
    base: Schema.Array(Schema.Tuple([Schema.String, Schema.Number])),
    validPayload: null,
    invalidPayload: 1,
    accept: [
      ['a', 1],
      ['b', 2],
    ],
    reject: [
      ['a', 1],
      ['a', 2],
    ],
  },
  'effect/schema/isGreaterThanDate': {
    base: Schema.Date,
    validPayload: { exclusiveMinimum: '2020-01-02T00:00:00.000Z' },
    invalidPayload: { exclusiveMinimum: 'not-a-date' },
    accept: new Date('2020-01-03T00:00:00.000Z'),
    reject: new Date('2020-01-02T00:00:00.000Z'),
  },
  'effect/schema/isGreaterThanOrEqualToDate': {
    base: Schema.Date,
    validPayload: { minimum: '2020-01-02T00:00:00.000Z' },
    invalidPayload: { minimum: 123 },
    accept: new Date('2020-01-02T00:00:00.000Z'),
    reject: new Date('2020-01-01T00:00:00.000Z'),
  },
  'effect/schema/isLessThanDate': {
    base: Schema.Date,
    validPayload: { exclusiveMaximum: '2020-01-02T00:00:00.000Z' },
    invalidPayload: { exclusiveMaximum: 'bad' },
    accept: new Date('2020-01-01T00:00:00.000Z'),
    reject: new Date('2020-01-02T00:00:00.000Z'),
  },
  'effect/schema/isLessThanOrEqualToDate': {
    base: Schema.Date,
    validPayload: { maximum: '2020-01-02T00:00:00.000Z' },
    invalidPayload: { maximum: null },
    accept: new Date('2020-01-02T00:00:00.000Z'),
    reject: new Date('2020-01-03T00:00:00.000Z'),
  },
  'effect/schema/isBetweenDate': {
    base: Schema.Date,
    validPayload: {
      minimum: '2020-01-01T00:00:00.000Z',
      maximum: '2020-01-03T00:00:00.000Z',
    },
    invalidPayload: {
      minimum: 'bad',
      maximum: '2020-01-03T00:00:00.000Z',
    },
    accept: new Date('2020-01-02T00:00:00.000Z'),
    reject: new Date('2020-01-04T00:00:00.000Z'),
    extra: [
      {
        label: 'exclusive date bounds reject endpoints',
        payload: {
          minimum: '2020-01-01T00:00:00.000Z',
          maximum: '2020-01-03T00:00:00.000Z',
          exclusiveMinimum: true,
          exclusiveMaximum: true,
        },
        accept: [new Date('2020-01-02T00:00:00.000Z')],
        reject: [new Date('2020-01-01T00:00:00.000Z'), new Date('2020-01-03T00:00:00.000Z')],
      },
    ],
  },
  'effect/schema/isGreaterThanBigInt': {
    base: Schema.BigInt,
    validPayload: { exclusiveMinimum: '5' },
    invalidPayload: { exclusiveMinimum: 'nope' },
    accept: 6n,
    reject: 5n,
  },
  'effect/schema/isGreaterThanOrEqualToBigInt': {
    base: Schema.BigInt,
    validPayload: { minimum: '5' },
    invalidPayload: { minimum: 5 },
    accept: 5n,
    reject: 4n,
  },
  'effect/schema/isLessThanBigInt': {
    base: Schema.BigInt,
    validPayload: { exclusiveMaximum: '5' },
    invalidPayload: { exclusiveMaximum: null },
    accept: 4n,
    reject: 5n,
  },
  'effect/schema/isLessThanOrEqualToBigInt': {
    base: Schema.BigInt,
    validPayload: { maximum: '5' },
    invalidPayload: { maximum: '5.5' },
    accept: 5n,
    reject: 6n,
  },
  'effect/schema/isBetweenBigInt': {
    base: Schema.BigInt,
    validPayload: { minimum: '1', maximum: '5' },
    invalidPayload: { minimum: '1', maximum: 'bad' },
    accept: 3n,
    reject: 6n,
    extra: [
      {
        label: 'exclusive bigint bounds reject endpoints',
        payload: { minimum: '1', maximum: '5', exclusiveMinimum: true, exclusiveMaximum: true },
        accept: [2n, 4n],
        reject: [1n, 5n],
      },
    ],
  },
}

const checkOf = (
  base: Schema.Decoder<any>,
  representation: {
    readonly id: string
    readonly payload: Schema.Json
    readonly schemas?: ReadonlyArray<SchemaAST.AST>
  },
): { readonly schema: Schema.Decoder<any>; readonly calls: { count: number } } => {
  const calls = { count: 0 }
  const forged = Schema.makeFilter(
    () => {
      calls.count++
      return true
    },
    { representation },
  )
  return {
    schema: base.check(forged),
    calls,
  }
}

const effectRevivedSchema = (
  base: Schema.Decoder<any>,
  id: string,
  payload: Schema.Json,
  schemas?: ReadonlyArray<SchemaAST.AST>,
): Schema.Decoder<any> => {
  const reviver = effectCheckRevivers.get(id)!
  const decoded = SchemaParser.decodeUnknownResult(Schema.toCodecJson(reviver.payloadSchema))(
    payload,
  )
  if (Result.isFailure(decoded)) {
    throw new Error(`Effect reviver for ${id} unexpectedly refused valid payload`)
  }
  const check = reviver.revive({
    payload: decoded.success,
    schemas: (schemas ?? []).map(ast => Schema.make<Schema.Top>(ast)),
    annotations: undefined,
  })
  return base.check(check)
}

const admits = (schema: Schema.Top, value: unknown): boolean =>
  Result.isSuccess(
    SchemaParser.decodeUnknownResult(Schema.make<Schema.Decoder<unknown>>(schema.ast))(value),
  )

const ownId = (schema: Schema.Top): string => {
  const checks = SchemaAST.toType(schema.ast).checks ?? []
  const last = checks[checks.length - 1]
  return String(
    (last?.annotations as { readonly representation?: { readonly id?: unknown } })?.representation
      ?.id,
  )
}

describe('schemaRebuild reviver parity with Effect SchemaRepresentation', () => {
  it('schemaRebuild.ts does not import effect/SchemaRepresentation', () => {
    const source = readFileSync(new URL('../src/schemaRebuild.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/SchemaRepresentation/)
  })

  it('every non-check reviver exported by Effect is a capitalized declaration reviver', () => {
    expect(effectDeclarationRevivers.length).toBeGreaterThan(0)
    for (const [name] of effectDeclarationRevivers) {
      expect(name).toMatch(/^[A-Z].*Reviver$/)
    }
  })

  it('schemaRebuild revivers match Effect check revivers with none missing and none extra', () => {
    const metakitIds = [
      ownId(Text.schema),
      ownId(Text.wellFormed),
      ownId(Ordinal.schema),
      ownId(Id.make('_')),
    ].sort()
    const ours = reviverIds()
    const oursMetakit = ours.filter(id => id.startsWith('metakit/')).sort()
    const oursEffect = ours.filter(id => !id.startsWith('metakit/')).sort()
    const effectIds = [...effectCheckRevivers.keys()].sort()
    expect(oursMetakit).toEqual(metakitIds)
    expect(oursEffect).toEqual(effectIds)
    expect(Object.keys(cases).sort()).toEqual(effectIds)
  })

  it.each([...effectCheckRevivers.keys()])(
    '%s matches Effect on valid payload, invalid payload, and values on both sides',
    id => {
      const fixture = cases[id]!
      const effectReviver = effectCheckRevivers.get(id)!
      const effectDecoder = SchemaParser.decodeUnknownResult(
        Schema.toCodecJson(effectReviver.payloadSchema),
      )

      // Valid payload: both Effect's reviver and ours accept `accept` and refuse `reject`.
      const reference = effectRevivedSchema(fixture.base, id, fixture.validPayload, fixture.schemas)
      const { schema: forged, calls } = checkOf(fixture.base, {
        id,
        payload: fixture.validPayload,
        ...(fixture.schemas === undefined ? {} : { schemas: fixture.schemas }),
      })
      const ours = rebuilt(forged)
      expect(admits(reference, fixture.accept)).toBe(true)
      expect(admits(ours, fixture.accept)).toBe(true)
      expect(admits(reference, fixture.reject)).toBe(false)
      expect(admits(ours, fixture.reject)).toBe(false)
      expect(calls.count).toBe(0)

      // Invalid payload: both Effect's reviver and ours refuse with the exact error text.
      expect(Result.isFailure(effectDecoder(fixture.invalidPayload))).toBe(true)
      const bad = checkOf(fixture.base, {
        id,
        payload: fixture.invalidPayload,
        ...(fixture.schemas === undefined ? {} : { schemas: fixture.schemas }),
      })
      expect(() => rebuilt(bad.schema)).toThrow(
        `[metakit] the check ${id} holds a payload its reviver refuses`,
      )
      expect(bad.calls.count).toBe(0)

      for (const extra of fixture.extra ?? []) {
        if (extra.invalid === true) {
          expect(Result.isFailure(effectDecoder(extra.payload)), extra.label).toBe(true)
          const extraBad = checkOf(fixture.base, { id, payload: extra.payload })
          expect(() => rebuilt(extraBad.schema), extra.label).toThrow(
            `[metakit] the check ${id} holds a payload its reviver refuses`,
          )
        } else {
          const extraRef = effectRevivedSchema(fixture.base, id, extra.payload, fixture.schemas)
          const extraForged = checkOf(fixture.base, {
            id,
            payload: extra.payload,
            ...(fixture.schemas === undefined ? {} : { schemas: fixture.schemas }),
          })
          const extraOurs = rebuilt(extraForged.schema)
          for (const value of extra.accept ?? []) {
            expect(admits(extraRef, value), `${extra.label} ref accepts`).toBe(true)
            expect(admits(extraOurs, value), `${extra.label} ours accepts`).toBe(true)
          }
          for (const value of extra.reject ?? []) {
            expect(admits(extraRef, value), `${extra.label} ref rejects`).toBe(false)
            expect(admits(extraOurs, value), `${extra.label} ours rejects`).toBe(false)
          }
          expect(extraForged.calls.count).toBe(0)
        }
      }
    },
  )

  it('refuses an unknown check id with the exact expected message', () => {
    const unknown = checkOf(Schema.String, { id: 'app/customCheck', payload: null })
    expect(() => rebuilt(unknown.schema)).toThrow(
      "[metakit] the check app/customCheck cannot be rebuilt: a check runs as the check its identity names, and MetaKit rebuilds Effect's standard checks and its own",
    )
    expect(unknown.calls.count).toBe(0)
  })
})
