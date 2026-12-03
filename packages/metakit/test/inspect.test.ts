import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Expr, Num, Ord, Str } from '@doeixd/metakit'
import { CalendarDay, Money } from '@doeixd/metakit/domain'
import * as Fn from '@doeixd/metakit/fn'
import * as Inspect from '@doeixd/metakit/inspect'
import { valuesForSchema } from '../src/conformanceValues.js'

const object = (
  properties: Readonly<Record<string, unknown>>,
  required: ReadonlyArray<string>,
) => ({ type: 'object', properties, required, additionalProperties: false })

const { isGreaterThan: gt, isGreaterThanOrEqualTo: gte, isLessThan: lt } = Schema
const { isLessThanOrEqualTo: lte } = Schema

describe('Inspect bounds keep the tightest of two on a side', () => {
  const cases = [
    { checks: [gt(0), gt(5)], json: { exclusiveMinimum: 5 } },
    { checks: [gt(5), gt(0)], json: { exclusiveMinimum: 5 } },
    { checks: [gte(5), gt(3)], json: { minimum: 5 } },
    { checks: [gt(3), gte(5)], json: { minimum: 5 } },
    { checks: [gte(3), gt(5)], json: { exclusiveMinimum: 5 } },
    { checks: [gte(5), gt(5)], json: { exclusiveMinimum: 5 } },
    { checks: [lt(10), lt(4)], json: { exclusiveMaximum: 4 } },
    { checks: [lt(4), lt(10)], json: { exclusiveMaximum: 4 } },
    { checks: [lte(4), lt(10)], json: { maximum: 4 } },
    { checks: [lt(4), lte(10)], json: { exclusiveMaximum: 4 } },
    { checks: [lte(4), lt(4)], json: { exclusiveMaximum: 4 } },
  ] as const

  it.each(cases)('$checks.0.annotations.expected, $checks.1.annotations.expected', c => {
    const n = Schema.Finite.check(...c.checks)
    const json = { type: 'number', ...c.json }
    expect(Inspect.toJsonSchema(Schema.Struct({ x: n }))).toEqual(object({ x: json }, ['x']))
    expect(Inspect.toJsonSchema(Schema.Struct({ x: Schema.NullOr(n) }))).toEqual(
      object({ x: { anyOf: [json, { type: 'null' }] } }, ['x']),
    )
    const [spec] = Inspect.fieldSpecs(n)
    expect(spec).toMatchObject({
      min: Option.fromUndefinedOr('minimum' in c.json ? c.json.minimum : undefined),
      exclusiveMin: Option.fromUndefinedOr(
        'exclusiveMinimum' in c.json ? c.json.exclusiveMinimum : undefined,
      ),
      max: Option.fromUndefinedOr('maximum' in c.json ? c.json.maximum : undefined),
      exclusiveMax: Option.fromUndefinedOr(
        'exclusiveMaximum' in c.json ? c.json.exclusiveMaximum : undefined,
      ),
    })
    const [nullableSpec] = Inspect.fieldSpecs(Schema.Struct({ x: Schema.NullOr(n) }))
    expect(nullableSpec).toMatchObject({
      nullable: true,
      min: Option.fromUndefinedOr('minimum' in c.json ? c.json.minimum : undefined),
      exclusiveMin: Option.fromUndefinedOr(
        'exclusiveMinimum' in c.json ? c.json.exclusiveMinimum : undefined,
      ),
      max: Option.fromUndefinedOr('maximum' in c.json ? c.json.maximum : undefined),
      exclusiveMax: Option.fromUndefinedOr(
        'exclusiveMaximum' in c.json ? c.json.exclusiveMaximum : undefined,
      ),
    })
  })
})

describe('Inspect.toJsonSchema', () => {
  it('describes an array by its items and a nested struct by its properties', () => {
    const Order = Schema.Struct({
      tags: Schema.Array(Schema.String),
      scores: Schema.NullOr(Schema.Array(Schema.Finite.check(gte(0)))),
      address: Schema.Struct({
        zip: Schema.Int.check(gte(1000)),
        line2: Schema.optionalKey(Schema.String),
      }),
    })
    expect(Inspect.toJsonSchema(Order)).toEqual(
      object(
        {
          tags: { type: 'array', items: { type: 'string' } },
          scores: {
            anyOf: [{ type: 'array', items: { type: 'number', minimum: 0 } }, { type: 'null' }],
          },
          address: object(
            {
              zip: { type: 'integer', minimum: 1000, maximum: Number.MAX_SAFE_INTEGER },
              line2: { type: 'string' },
            },
            ['zip'],
          ),
        },
        ['tags', 'scores', 'address'],
      ),
    )
  })

  it('emits anyOf for unions and TaggedUnion, prefixItems for Tuple, and $defs for named schemas', () => {
    const Row = Schema.Struct({
      value: Schema.Union([Schema.String, Schema.Finite]),
      pair: Schema.Tuple([Schema.Int, Schema.String]),
      event: Schema.Union([
        Schema.TaggedStruct('Created', { id: Schema.String }),
        Schema.TaggedStruct('Deleted', { reason: Schema.String }),
      ]),
    })
    expect(Inspect.fieldSpecs(Row)[0]).toMatchObject({ name: 'value', kind: 'unknown' })
    expect(Inspect.toJsonSchema(Row)).toEqual(
      object(
        {
          value: { anyOf: [{ type: 'string' }, { type: 'number' }] },
          pair: {
            type: 'array',
            prefixItems: [
              {
                type: 'integer',
                minimum: Number.MIN_SAFE_INTEGER,
                maximum: Number.MAX_SAFE_INTEGER,
              },
              { type: 'string' },
            ],
            minItems: 2,
            maxItems: 2,
          },
          event: {
            anyOf: [
              object({ _tag: { type: 'string', enum: ['Created'] }, id: { type: 'string' } }, [
                '_tag',
                'id',
              ]),
              object({ _tag: { type: 'string', enum: ['Deleted'] }, reason: { type: 'string' } }, [
                '_tag',
                'reason',
              ]),
            ],
          },
        },
        ['value', 'pair', 'event'],
      ),
    )

    const Named = Schema.Struct({ name: Schema.String }).annotate({ identifier: 'NamedRecord' })
    expect(Inspect.toJsonSchema(Named)).toEqual({
      $ref: '#/$defs/NamedRecord',
      $defs: {
        NamedRecord: object({ name: { type: 'string' } }, ['name']),
      },
    })
  })

  it('requires only the keys that may not be left out', () => {
    const Row = Schema.Struct({
      id: Schema.String,
      note: Schema.optional(Schema.Finite),
      tag: Schema.optionalKey(Schema.String),
    })
    expect(Inspect.fieldSpecs(Row)).toMatchObject([
      { name: 'id', kind: 'string', optional: false },
      { name: 'note', kind: 'number', optional: true, nullable: false },
      { name: 'tag', kind: 'string', optional: true },
    ])
    expect(Inspect.toJsonSchema(Row)).toEqual(
      object(
        {
          id: { type: 'string' },
          note: { anyOf: [{ type: 'number' }, { type: 'null' }] },
          tag: { type: 'string' },
        },
        ['id'],
      ),
    )
  })

  it('gives a CalendarDay x-metakit-domain and no date format, since it travels as an integer', () => {
    const Booking = Schema.Struct({ day: CalendarDay.schema })
    const json = Inspect.toJsonSchema(Booking) as {
      readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>
    }
    expect(json.properties['day']!['type']).toBe('integer')
    expect(json.properties['day']!['x-metakit-domain']).toEqual({ kind: 'calendarDay' })
    expect(json.properties['day']!['format']).toBeUndefined()
  })

  it('carries title, description, and examples into FieldSpec and JSON Schema across shapes and refine orders', () => {
    const Before = Schema.String.annotate({
      title: 'Name',
      description: 'Display name',
      examples: ['Ada'],
    }).pipe(Expr.refine($ => Num.gt(Str.len($), 0)))
    const After = Schema.String.pipe(
      Expr.refine($ => Num.gt(Str.len($), 0)),
      Schema.annotate({ title: 'Code', description: 'Short code', examples: ['AB', 'CD'] }),
    )
    const Bounded = Schema.Int.pipe(
      Expr.refine($ => Bool.and(Ord.gte($, 1), Ord.lte($, 10))),
      Schema.annotate({ title: 'Priority', description: '1 to 10', examples: [5, 1] }),
    )
    const Item = Schema.Struct({
      before: Before,
      after: After,
      priority: Bounded,
      note: Schema.optional(Schema.String.annotate({ title: 'Note', examples: [] })),
      tags: Schema.Array(Schema.String.annotate({ title: 'Tag' })).annotate({
        title: 'Tags',
        description: 'Labels',
      }),
      plain: Schema.Finite,
    }).annotate({ title: 'Item', description: 'One catalog item' })

    const specs = Inspect.fieldSpecs(Item)
    expect(specs.map(s => [s.name, s.title, s.description, s.examples])).toEqual([
      ['before', Option.some('Name'), Option.some('Display name'), Option.some(['Ada'])],
      ['after', Option.some('Code'), Option.some('Short code'), Option.some(['AB', 'CD'])],
      ['priority', Option.some('Priority'), Option.some('1 to 10'), Option.some([5, 1])],
      ['note', Option.some('Note'), Option.none(), Option.none()],
      ['tags', Option.some('Tags'), Option.some('Labels'), Option.none()],
      ['plain', Option.none(), Option.none(), Option.none()],
    ])

    expect(Inspect.toJsonSchema(Item)).toMatchObject({
      ...object(
        {
          before: {
            type: 'string',
            title: 'Name',
            description: 'Display name',
            examples: ['Ada'],
          },
          after: {
            type: 'string',
            title: 'Code',
            description: 'Short code',
            examples: ['AB', 'CD'],
          },
          priority: {
            type: 'integer',
            minimum: 1,
            maximum: 10,
            title: 'Priority',
            description: '1 to 10',
            examples: [5, 1],
          },
          note: { anyOf: [{ type: 'string', title: 'Note', examples: [] }, { type: 'null' }] },
          tags: {
            type: 'array',
            title: 'Tags',
            description: 'Labels',
            items: { type: 'string', title: 'Tag' },
          },
          plain: { type: 'number' },
        },
        ['before', 'after', 'priority', 'tags', 'plain'],
      ),
      title: 'Item',
      description: 'One catalog item',
    })
  })

  it('surfaces one annotated field across Inspect.fieldSpecs, Inspect.toJsonSchema, Inspect.fn, and valuesForSchema', () => {
    const RetryCount = Schema.Int.pipe(
      Expr.refine($ => Bool.and(Ord.gte($, 0), Ord.lte($, 10))),
      Schema.annotate({
        title: 'Retry count',
        description: 'Maximum retry attempts',
        examples: [3, 7],
      }),
    )
    const Config = Schema.Struct({
      retries: RetryCount,
      label: Schema.String,
    })

    const [retrySpec] = Inspect.fieldSpecs(Config)
    expect(retrySpec).toMatchObject({
      name: 'retries',
      title: Option.some('Retry count'),
      description: Option.some('Maximum retry attempts'),
      examples: Option.some([3, 7]),
    })

    const schemaJson = Inspect.toJsonSchema(Config) as {
      readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>
    }
    expect(schemaJson.properties['retries']).toMatchObject({
      type: 'integer',
      minimum: 0,
      maximum: 10,
      title: 'Retry count',
      description: 'Maximum retry attempts',
      examples: [3, 7],
    })

    const fnInfo = Inspect.fn(
      Fn.params({ retries: RetryCount })
        .returns(RetryCount)
        .body(({ retries }) => retries),
    )
    expect(fnInfo.params[0]).toMatchObject({
      title: Option.some('Retry count'),
      description: Option.some('Maximum retry attempts'),
      examples: Option.some([3, 7]),
    })
    expect(fnInfo.returnsJsonSchema).toMatchObject(
      Option.some({
        type: 'integer',
        minimum: 0,
        maximum: 10,
        title: 'Retry count',
        description: 'Maximum retry attempts',
        examples: [3, 7],
      }),
    )

    // Field examples are drawn first for both the standalone field schema and its enclosing struct.
    const fieldValues = valuesForSchema(RetryCount, { seed: 1, count: 6 })
    expect(fieldValues.values.slice(0, 2)).toEqual([3, 7])

    const structValues = valuesForSchema(Config, { seed: 1, count: 6 })
    expect(structValues.values.slice(0, 2).map(v => v.retries)).toEqual([3, 7])
  })

  it('preserves property names and data keywords named metakit/domain while normalizing schema annotations', () => {
    const LiteralKey = Schema.Struct({
      'metakit/domain': Schema.String,
    }).annotate({
      examples: [{ 'metakit/domain': 'keep-me' }],
    })
    const json = Inspect.toJsonSchema(LiteralKey) as {
      readonly properties: Readonly<Record<string, unknown>>
      readonly required: ReadonlyArray<string>
      readonly examples: ReadonlyArray<Readonly<Record<string, unknown>>>
    }
    expect(Object.hasOwn(json.properties, 'metakit/domain')).toBe(true)
    expect(Object.hasOwn(json.properties, 'x-metakit-domain')).toBe(false)
    expect(json.required).toEqual(['metakit/domain'])
    expect(json.examples).toEqual([{ 'metakit/domain': 'keep-me' }])
  })

  it('tightens struct-level Expr.refine bounds onto Money and nullable fields without loosening Effect bounds', () => {
    const Usd = Money.make('USD')
    const Withdraw = Schema.Struct({
      amount: Usd,
      cap: Schema.NullOr(Schema.Int),
      loose: Schema.Int,
    }).pipe(
      Expr.refine($ =>
        Bool.and(
          Bool.and(
            Money.gt($.amount, Money.minor(Usd, 0)),
            Money.lte($.amount, Money.minor(Usd, 100_000)),
          ),
          Ord.lte($.loose, 1e20),
        ),
      ),
    )

    const json = Inspect.toJsonSchema(Withdraw) as {
      readonly properties: Readonly<Record<string, Readonly<Record<string, unknown>>>>
    }
    expect(json.properties['amount']).toMatchObject({
      type: 'integer',
      exclusiveMinimum: 0,
      maximum: 100_000,
      'x-metakit-domain': { kind: 'money', currency: 'USD', scale: 2 },
    })
    expect(json.properties['loose']).toMatchObject({
      type: 'integer',
      maximum: Number.MAX_SAFE_INTEGER,
    })
  })
})
