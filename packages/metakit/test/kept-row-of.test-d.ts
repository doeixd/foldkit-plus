import { Schema } from 'effect'
import { expectTypeOf, test } from 'vitest'
import { Arr } from '@doeixd/metakit'
import * as Kept from '@doeixd/metakit/kept'

const A = Schema.Struct({ id: Schema.String, a: Schema.Int })
const B = Schema.Struct({ id: Schema.String, b: Schema.Int })
const Keyed = Arr.keyed(A, row => row.id)
const KeyedB = Arr.keyed(B, row => row.id)
declare const flag: boolean

test('the row of a source that is one of several lists is any of their rows', () => {
  type ARow = typeof A.Type
  type Either = ARow | typeof B.Type
  const sameRow = flag ? Keyed : Schema.Array(A)
  const mixed = flag ? Keyed : Schema.Array(B)
  const plain = flag ? Schema.Array(A) : Schema.Array(B)
  const keyed = flag ? Keyed : KeyedB
  expectTypeOf<Kept.RowOf<typeof sameRow>>().toEqualTypeOf<ARow>()
  expectTypeOf<Kept.RowOf<typeof mixed>>().toEqualTypeOf<Either>()
  expectTypeOf<Kept.RowOf<typeof plain>>().toEqualTypeOf<Either>()
  expectTypeOf<Kept.RowOf<typeof keyed>>().toEqualTypeOf<Either>()
})

test('an operator over such a source takes its rows and refuses another', () => {
  const source = flag ? Keyed : Schema.Array(A)
  const all = Kept.filter(A, () => true)
  expectTypeOf(Kept.evaluateOperator(source, all, [['k', { id: 'k', a: 1 }]])).toEqualTypeOf<
    Kept.KeptOutcome<ReadonlyArray<readonly [unknown, typeof A.Type]>>
  >()
  // @ts-expect-error a row no list of the source declares
  Kept.evaluateOperator(source, all, [['k', { id: 'k', a: 'one' }]])
})
