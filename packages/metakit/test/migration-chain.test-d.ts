/**
 * Type tests for `Migration.chain` (D11, #874): a chain whose hops meet infers
 * its `From`, `To` and `Supplied` with no annotation; a hop that does not meet
 * its predecessor is an error on that hop's argument, which sits on a line of
 * its own so the `@ts-expect-error` above it names the hop.
 */
import { Result, Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import * as Migration from '../src/migration.js'
import * as Rec from '../src/ops/rec.js'

const V1 = Schema.Struct({ v: Schema.Literal(1), n: Schema.Int })
const V2 = Schema.Struct({ v: Schema.Literal(2), n: Schema.Int })
const V3 = Schema.Struct({ v: Schema.Literal(3), n: Schema.Int })
const V4 = Schema.Struct({ v: Schema.Literal(4), n: Schema.Int })
const V5 = Schema.Struct({ v: Schema.Literal(5), n: Schema.Int })
const V6 = Schema.Struct({ v: Schema.Literal(6), n: Schema.Int })
const V2Text = Schema.Struct({ v: Schema.Literal(2), n: Schema.String })

const m12 = Migration.make({
  from: V1,
  to: V2,
  transform: ({ from }) => Rec.make(V2, { v: 2, n: from.n }),
})
const m23 = Migration.make({
  from: V2,
  to: V3,
  supplied: { bonus: Schema.Int },
  transform: ({ from }) => Rec.make(V3, { v: 3, n: from.n }),
})
const m34 = Migration.make({
  from: V3,
  to: V4,
  transform: ({ from }) => Rec.make(V4, { v: 4, n: from.n }),
})
const m45 = Migration.make({
  from: V4,
  to: V5,
  supplied: { region: Schema.String },
  transform: ({ from }) => Rec.make(V5, { v: 5, n: from.n }),
})
const m2Text3 = Migration.make({
  from: V2Text,
  to: V3,
  transform: () => Rec.make(V3, { v: 3, n: 0 }),
})

describe('Migration.chain types', () => {
  it('infers a chain of one hop', () => {
    const chained = Migration.chain(m12)
    expectTypeOf(chained).toEqualTypeOf<Migration.MigrationChain<typeof V1.Type, typeof V2.Type>>()
  })

  it('infers a chain of two hops and merges their supplied values', () => {
    const chained = Migration.chain(m12, m23)
    expectTypeOf(Migration.runChain(chained, { v: 1, n: 1 }, { bonus: 1 })).toEqualTypeOf<
      Result.Result<typeof V3.Type, Migration.MigrationRefused>
    >()
  })

  it('infers a chain of three hops', () => {
    const chained = Migration.chain(m12, m23, m34)
    expectTypeOf(chained).toEqualTypeOf<
      Migration.MigrationChain<typeof V1.Type, typeof V4.Type, { readonly bonus: number }>
    >()
  })

  it('infers a chain of five inline hops with no annotation', () => {
    const chained = Migration.chain(
      m12,
      m23,
      m34,
      m45,
      Migration.make({
        from: V5,
        to: V6,
        transform: ({ from }) => Rec.make(V6, { v: 6, n: from.n }),
      }),
    )
    expectTypeOf(chained).toEqualTypeOf<
      Migration.MigrationChain<
        typeof V1.Type,
        typeof V6.Type,
        { readonly bonus: number } & { readonly region: string }
      >
    >()
  })

  it('refuses a hop whose versions do not meet, on that hop', () => {
    Migration.chain(
      m12,
      // @ts-expect-error m34 starts at version 3, but the previous hop ends at version 2
      m34,
    )
    Migration.chain(
      m12,
      m23,
      // @ts-expect-error m12 starts at version 1, but the previous hop ends at version 3
      m12,
      m23,
    )
  })

  it('refuses a hop whose Schema does not meet, on that hop', () => {
    Migration.chain(
      m12,
      // @ts-expect-error m2Text3 reads `n` as a string, but the previous hop writes an Int
      m2Text3,
    )
  })

  it('refuses an empty chain', () => {
    // @ts-expect-error a chain has at least one hop
    Migration.chain()
  })
})
