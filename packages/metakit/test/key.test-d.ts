import { Brand, Equal, Hash, PrimaryKey, Result, Schema } from 'effect'
import type { Effect, Equivalence, Order } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import { Eq, Path } from '@doeixd/metakit'
import * as Address from '@doeixd/metakit/address'
import * as Artifact from '@doeixd/metakit/artifact'
import { Id, Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'

const TenantId = Id.make('Tenant')
const WarehouseId = Id.make('Warehouse')
const Stock = Id.make(
  'Stock',
  Schema.Struct({ tenant: TenantId, warehouse: WarehouseId, sku: Text.wellFormed }),
)
const Pair = Schema.Tuple([Text.wellFormed, Schema.Int])

type TenantIdValue = typeof TenantId.Type
type StockValue = typeof Stock.Type

describe('a key Schema', () => {
  it('infers every function of a key from its Schema, with no annotation', () => {
    expectTypeOf(Key.equivalence(Pair)).toEqualTypeOf<
      Equivalence.Equivalence<readonly [string, number]>
    >()
    expectTypeOf(Key.order(Stock)).toEqualTypeOf<Order.Order<StockValue>>()
    expectTypeOf(Key.encode(Pair)).toEqualTypeOf<(key: readonly [string, number]) => string>()
    expectTypeOf(Key.decode(Pair)).returns.toEqualTypeOf<
      Result.Result<readonly [string, number], Key.InvalidKey>
    >()
    expectTypeOf(Key.decodeSegments(Stock)).returns.toEqualTypeOf<
      Result.Result<StockValue, Key.InvalidKey>
    >()
    expectTypeOf(Key.admit(Pair)).toEqualTypeOf<Result.Result<typeof Pair, Key.NotAKey>>()
  })

  it('refuses at its definition a Schema whose type is not a key', () => {
    // @ts-expect-error a part that may be null names no row
    Key.encode(Schema.Tuple([Text.wellFormed, Schema.NullOr(Schema.Int)]))
    // @ts-expect-error a bigint is not written by the canonical form
    Key.equivalence(Schema.BigInt)
    // @ts-expect-error a list of any length is not a key of fixed parts
    Key.order(Schema.Array(Schema.Int))
    // @ts-expect-error an optional field may be absent
    Key.hash(Schema.Struct({ a: Text.wellFormed, b: Schema.optionalKey(Schema.Int) }))
    // @ts-expect-error a Redacted value is never a key
    Key.encode(Schema.Redacted(Text.wellFormed))
    // @ts-expect-error an Option may hold nothing
    Key.encode(Schema.Option(Schema.Int))
  })
})

describe('Id with a structured key', () => {
  it('keeps the scalar case as short as it was, branded by Effect', () => {
    expectTypeOf<TenantIdValue>().toEqualTypeOf<string & Brand.Brand<'Tenant'>>()
    expectTypeOf(Id.value(TenantId, 't1')).toEqualTypeOf<TenantIdValue>()
  })

  it('reads a part by a path and infers its type, another entity id, with no annotation', () => {
    const $ = Path.forSchema(Schema.Struct({ at: Stock, t: TenantId, w: WarehouseId }))
    expectTypeOf<StockValue['warehouse']>().toEqualTypeOf<typeof WarehouseId.Type>()
    Eq.is($.at.tenant, $.t)
    // @ts-expect-error the key's tenant part is a tenant id, not a warehouse id
    Eq.is($.at.tenant, $.w)
  })

  it("refuses one entity's key where another's is expected", () => {
    const Other = Id.make(
      'Other',
      Schema.Struct({ tenant: TenantId, warehouse: WarehouseId, sku: Text.wellFormed }),
    )
    const $ = Path.forSchema(Schema.Struct({ a: Stock, b: Other, t: TenantId, w: WarehouseId }))
    const stock = Id.value(Stock, { tenant: 't', warehouse: 'w', sku: 's' })
    // @ts-expect-error a Stock key is not an Other key, though their parts agree
    const other: typeof Other.Type = stock
    void other
    // @ts-expect-error a tenant id is not a warehouse id
    Eq.is($.t, $.w)
  })

  it('refuses at its definition a structured key whose type is not a key', () => {
    // @ts-expect-error a part that may be null
    Id.make('Bad', Schema.Struct({ a: Schema.NullOr(Text.wellFormed) }))
    // @ts-expect-error a list of any length
    Id.make('Bad', Schema.Array(Text.wellFormed))
  })
})

describe('an address', () => {
  const StockQty = Address.define('inventory', Stock, 'qty')

  it('infers its keys from its shape', () => {
    const at = Address.make(StockQty, Id.value(Stock, { tenant: 't', warehouse: 'w', sku: 's' }))
    expectTypeOf(at.keys).toEqualTypeOf<readonly [StockValue]>()
    expectTypeOf(Address.text(at)).toEqualTypeOf<Address.AddressText>()
    expectTypeOf(at).toExtend<Equal.Equal>()
    expectTypeOf(at).toExtend<PrimaryKey.PrimaryKey>()
    expectTypeOf(Hash.hash(at)).toBeNumber()
    // @ts-expect-error a key of another Schema
    Address.make(StockQty, ['t', 1])
    // @ts-expect-error one key is missing
    Address.make(StockQty)
  })

  it('is never a digest, and a digest is never one', () => {
    const at = Address.make(StockQty, Id.value(Stock, { tenant: 't', warehouse: 'w', sku: 's' }))
    const digest = Artifact.schemaFingerprint(Stock)
    type Digest = Effect.Success<typeof digest>
    // @ts-expect-error an address is not a digest
    const asDigest: Digest = Address.text(at)
    // @ts-expect-error a digest is not an address's text
    const asText: Address.AddressText = asDigest
    // @ts-expect-error a digest is not an address
    const asAddress: Address.Address = asDigest
    void asText
    void asAddress
  })

  it('refuses at its definition a step that is not a key', () => {
    // @ts-expect-error a keyed step that may be null
    Address.define('r', Schema.NullOr(Text.wellFormed))
  })
})
