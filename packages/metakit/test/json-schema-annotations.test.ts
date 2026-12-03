import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Ord } from '@doeixd/metakit'
import * as Artifact from '@doeixd/metakit/artifact'
import { CalendarDay, Decimal, Id, Money, OrderedEnum, Ordinal, Text } from '@doeixd/metakit/domain'

const domainJsonSchemaOptions = {
  onExcessProperty: 'error' as const,
  includeAnnotationKey: (key: string) => key === 'metakit/domain' || key === 'x-metakit-domain',
}

/** Recursively find the first `metakit/domain` annotation anywhere in a JSON Schema fragment. */
const findDomainMetadata = (value: unknown): unknown => {
  if (value === null || typeof value !== 'object') return undefined
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findDomainMetadata(item)
      if (found !== undefined) return found
    }
    return undefined
  }
  const record = value as Record<string, unknown>
  if ('metakit/domain' in record) return record['metakit/domain']
  for (const child of Object.values(record)) {
    const found = findDomainMetadata(child)
    if (found !== undefined) return found
  }
  return undefined
}

describe('Schema.toJsonSchemaDocument with Expr.refine and domain schemas', () => {
  it('preserves title, description, and examples both before and after Expr.refine', () => {
    const meta = {
      title: 'Retry count',
      description: 'Maximum retry attempts before giving up',
      examples: [0, 3],
    }

    const beforeRefine = Schema.Int.annotate(meta).pipe(Expr.refine($ => Ord.gte($, 0)))
    const afterRefine = Schema.Int.pipe(
      Expr.refine($ => Ord.gte($, 0)),
      Schema.annotate(meta),
    )

    for (const schema of [beforeRefine, afterRefine]) {
      const doc = Schema.toJsonSchemaDocument(schema).schema
      expect(doc).toMatchObject({
        type: 'integer',
        minimum: 0,
        title: meta.title,
        description: meta.description,
        examples: meta.examples,
      })
    }

    // Struct-level (non-scalar) Expr.refine still preserves trailing annotations.
    const Range = Schema.Struct({ min: Schema.Int, max: Schema.Int }).pipe(
      Expr.refine($ => Ord.lte($.min, $.max)),
      Schema.annotate({
        title: 'Range',
        description: 'Inclusive integer range',
        examples: [{ min: 1, max: 10 }],
      }),
    )
    const rangeDoc = Schema.toJsonSchemaDocument(Range).schema
    expect(rangeDoc).toMatchObject({
      type: 'object',
      title: 'Range',
      description: 'Inclusive integer range',
      examples: [{ min: 1, max: 10 }],
    })
  })

  it('emits scalar numeric bounds from Expr.refine on Schema.Int and Schema.Finite', () => {
    const IntRange = Schema.Int.pipe(Expr.refine($ => Bool.and(Ord.gte($, 0), Ord.lt($, 100))))
    expect(Schema.toJsonSchemaDocument(IntRange).schema).toMatchObject({
      type: 'integer',
      minimum: 0,
      exclusiveMaximum: 100,
    })

    const FiniteRange = Schema.Finite.pipe(
      Expr.refine($ => Bool.and(Ord.gt($, 0), Ord.lte($, 1.5))),
    )
    expect(Schema.toJsonSchemaDocument(FiniteRange).schema).toMatchObject({
      type: 'number',
      exclusiveMinimum: 0,
      maximum: 1.5,
    })

    // Flipped comparisons (literal on the left) produce the matching bounds.
    const Flipped = Schema.Int.pipe(Expr.refine($ => Bool.and(Ord.lte(10, $), Ord.gt(20, $))))
    expect(Schema.toJsonSchemaDocument(Flipped).schema).toMatchObject({
      type: 'integer',
      minimum: 10,
      exclusiveMaximum: 20,
    })

    // Repeated bounds on the same side tighten to the stricter bound.
    const Tightened = Schema.Int.pipe(
      Expr.refine($ =>
        Bool.and(Bool.and(Ord.gte($, 0), Ord.gt($, 5)), Bool.and(Ord.lte($, 100), Ord.lt($, 50))),
      ),
    )
    const tightenedDoc = Schema.toJsonSchemaDocument(Tightened).schema
    expect(tightenedDoc).toMatchObject({
      type: 'integer',
      exclusiveMinimum: 5,
      exclusiveMaximum: 50,
    })
    expect(tightenedDoc).not.toHaveProperty('minimum')
    expect(tightenedDoc).not.toHaveProperty('maximum')
  })

  it('marks exact scalar bounds as exact in oneOf and mixed refinements as approximate', () => {
    const ExactBranch = Schema.Int.pipe(Expr.refine($ => Ord.gte($, 0)))
    const exactUnion = Schema.Union([ExactBranch, Schema.String], { mode: 'oneOf' })
    const exactDoc = Schema.toJsonSchemaDocument(exactUnion).schema
    expect(exactDoc).toHaveProperty('oneOf')
    expect(exactDoc).not.toHaveProperty('anyOf')

    // Mixed conjunction: emits the known numeric bound, but marks the check approximate.
    const MixedBranch = Schema.Int.pipe(Expr.refine($ => Bool.and(Ord.gte($, 0), Eq.isNot($, 13))))
    expect(Schema.toJsonSchemaDocument(MixedBranch).schema).toMatchObject({
      type: 'integer',
      minimum: 0,
    })
    const mixedUnion = Schema.Union([MixedBranch, Schema.String], { mode: 'oneOf' })
    const mixedDoc = Schema.toJsonSchemaDocument(mixedUnion).schema
    expect(mixedDoc).toHaveProperty('anyOf')
    expect(mixedDoc).not.toHaveProperty('oneOf')
  })

  it('surfaces metakit/domain metadata in Schema.toJsonSchemaDocument for all 7 domain schemas', () => {
    const cases: ReadonlyArray<readonly [string, Schema.Top, Record<string, unknown>]> = [
      ['Money.make', Money.make('USD', { scale: 2 }), { kind: 'money', currency: 'USD', scale: 2 }],
      ['Decimal.make', Decimal.make({ scale: 4 }), { kind: 'decimal', scale: 4 }],
      ['CalendarDay.schema', CalendarDay.schema, { kind: 'calendarDay' }],
      [
        'Id.make',
        Id.make('User', { prefix: 'usr_', maxLength: 32 }),
        { kind: 'id', entity: 'User', prefix: 'usr_' },
      ],
      ['Text.schema', Text.schema, { kind: 'text' }],
      ['Ordinal.schema', Ordinal.schema, { kind: 'ordinal' }],
      [
        'OrderedEnum.make',
        OrderedEnum.make(['draft', 'pending', 'paid'] as const).schema,
        { kind: 'orderedEnum', order: ['draft', 'pending', 'paid'] },
      ],
    ]

    for (const [label, schema, expectedMeta] of cases) {
      const doc = Schema.toJsonSchemaDocument(schema, domainJsonSchemaOptions).schema
      expect(findDomainMetadata(doc), `${label} should emit metakit/domain`).toEqual(expectedMeta)
    }

    // Ordinal.schema also emits its exact base-62 pattern.
    expect(Schema.toJsonSchemaDocument(Ordinal.schema).schema).toMatchObject({
      type: 'string',
      minLength: 1,
      pattern: '^[0-9A-Za-z]+$',
    })
  })

  it('keeps Artifact.schemaFingerprint identical for documented vs undocumented schemas', async () => {
    const plain = Schema.Struct({
      count: Schema.Int.pipe(Expr.refine($ => Bool.and(Ord.gte($, 0), Ord.lt($, 100)))),
      id: Id.make('User', { prefix: 'usr_' }),
      bio: Text.schema,
      rank: Ordinal.schema,
    }).pipe(Expr.refine($ => Ord.gte($.count, 0)))

    const documented = Schema.Struct({
      count: Schema.Int.annotate({
        title: 'Count',
        description: 'Before refine',
        examples: [1],
      }).pipe(
        Expr.refine($ => Bool.and(Ord.gte($, 0), Ord.lt($, 100)), {
          message: 'must be in [0, 100)',
        }),
        Schema.annotate({
          title: 'Bounded count',
          description: 'After refine',
          examples: [0, 42],
        }),
      ),
      id: Id.make('User', { prefix: 'usr_' }).pipe(
        Schema.annotate({ title: 'User ID', description: 'Prefixed user identifier' }),
      ),
      bio: Text.schema.pipe(Schema.annotate({ title: 'Bio', examples: ['hello'] })),
      rank: Ordinal.schema.pipe(Schema.annotate({ title: 'Rank', examples: [Ordinal.initial] })),
    }).pipe(
      Expr.refine($ => Ord.gte($.count, 0), { message: 'non-negative count' }),
      Schema.annotate({ title: 'Record', description: 'Documented record' }),
    )

    const plainFp = await Effect.runPromise(Artifact.schemaFingerprint(plain))
    const docFp = await Effect.runPromise(Artifact.schemaFingerprint(documented))
    expect(docFp).toBe(plainFp)
  })
})
